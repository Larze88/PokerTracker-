/* eslint-disable @typescript-eslint/no-explicit-any */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { apiClient, createTestApp, removeDir, type Call, type TestApp } from './helpers.js';

let t: TestApp;
let call: Call;
let accId: number;

beforeEach(async () => {
  t = await createTestApp();
  call = await apiClient(t);
  const p = (await call('POST', '/api/platforms', { name: 'bwin', kind: 'online' })).body.id;
  accId = (
    await call('POST', '/api/accounts', {
      name: 'bwin',
      platformId: p,
      openingBalanceCents: 0,
      openingDate: '2026-11-01',
    })
  ).body.id;
});
afterEach(async () => {
  await t.close();
  removeDir(t.dataDir);
});

async function upload(name: string, content: string | Buffer) {
  const res = await t.app.inject({
    method: 'POST',
    url: '/api/import/upload',
    headers: {
      ...(await authHeaders()),
      'content-type': 'application/octet-stream',
      'x-file-name': encodeURIComponent(name),
    },
    payload: typeof content === 'string' ? Buffer.from(content, 'utf8') : content,
  });
  return { status: res.statusCode, body: res.json() };
}

let cachedHeaders: Record<string, string> | null = null;
async function authHeaders(): Promise<Record<string, string>> {
  if (cachedHeaders) return cachedHeaders;
  // apiClient hat bereits eingerichtet → neu anmelden für Header
  const res = await t.app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: 'lars', password: 'ein-sehr-sicheres-passwort' },
  });
  const c = res.cookies.find((x) => x.name.endsWith('pt_session'))!;
  cachedHeaders = { cookie: `${c.name}=${c.value}`, 'x-csrf-token': res.json().csrfToken };
  return cachedHeaders;
}
beforeEach(() => {
  cachedHeaders = null;
});

const total = async () => (await call('GET', '/api/bankroll')).body.total;

const CASH = `Datum;Konto;Plattform;Variante;Small Blind;Big Blind;Buy-in;Cashout;Start;Ende;Hände;ID
20.11.2026;bwin;bwin;NLH;0,05;0,10;10,00;15,50;19:00;21:15;310;C-1
21.11.2026;bwin;;NLH;0,10;0,25;25,00;12,00;23:30;01:10;150;C-2
`;

describe('Import: Vorlagen', () => {
  it('importiert Cashgames, bewahrt das Original unverändert und erkennt Duplikate', async () => {
    const r = await upload('cash.csv', CASH);
    expect(r.status).toBe(200);
    expect(r.body.duplicate).toBe(false);
    expect(r.body.file).toMatchObject({
      status: 'parsed',
      detectedType: 'csv',
      adapterKey: 'vorlage_cashgames',
    });
    expect(r.body.file.stats).toMatchObject({ rows: 2, created: 2, errors: 0 });
    expect((await total()).netPokerCents).toBe(550 - 1300);

    // Original liegt schreibgeschützt und bytegleich vor
    const stored = join(
      t.dataDir,
      'imports',
      'originals',
      r.body.file.sha256.slice(0, 2),
      `${r.body.file.sha256}.csv`,
    );
    expect(readFileSync(stored, 'utf8')).toBe(CASH);
    expect(statSync(stored).mode & 0o222).toBe(0);
    const dl = await t.app.inject({
      method: 'GET',
      url: `/api/import/files/${r.body.file.id}/original`,
      headers: await authHeaders(),
    });
    expect(dl.body).toBe(CASH);

    // gleiche Datei erneut → Duplikat, keine Doppelbuchung
    const again = await upload('cash-kopie.csv', CASH);
    expect(again.body.duplicate).toBe(true);
    expect((await total()).netPokerCents).toBe(-750);

    // Mitternacht: Ende 01:10 liegt am Folgetag
    const sessions = (await call('GET', '/api/sessions')).body.items;
    const detail = (await call('GET', `/api/sessions/${sessions[0].id}`)).body;
    expect(detail.games[0].durationMinutes).toBe(100);
    expect(detail.games[0].source).toBe('import');
  });

  it('gleiche Zeilen in neuer Datei: unverändert; geänderte Zeile: Aktualisierung', async () => {
    await upload('a.csv', CASH);
    const changed = CASH.replace('10,00;15,50', '10,00;20,00') + '\n';
    const r = await upload('b.csv', changed);
    expect(r.body.file.stats).toMatchObject({ created: 0, updated: 1, unchanged: 1 });
    expect((await total()).netPokerCents).toBe(1000 - 1300);
  });

  it('manuell bearbeitete Einträge werden nicht still überschrieben (Konflikt)', async () => {
    await upload('a.csv', CASH);
    const s = (await call('GET', '/api/sessions?limit=50')).body.items.find(
      (x: any) => x.sessionDate === '2026-11-20',
    );
    const game = (await call('GET', `/api/sessions/${s.id}`)).body.games[0];
    const edit = await call('PUT', `/api/cash-games/${game.id}`, {
      parentSessionId: game.parentSessionId,
      version: game.version,
      accountId: game.accountId,
      platformId: game.platformId,
      variantId: game.variantId,
      smallBlindCents: 5,
      bigBlindCents: 10,
      movements: [
        { kind: 'buyin', amountCents: 1000 },
        { kind: 'cashout', amountCents: 1600 },
      ],
      notes: 'manuell korrigiert',
    });
    expect(edit.body.manuallyEdited).toBe(true);

    const r = await upload('b.csv', CASH.replace('10,00;15,50', '10,00;30,00'));
    expect(r.body.file.stats.conflicts).toBe(1);
    expect((await call('GET', `/api/cash-games/${game.id}`)).body.cashedOutCents).toBe(1600);

    const conflicts = (await call('GET', '/api/import/conflicts')).body;
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].current.cashout).toBe('16,00');
    expect(conflicts[0].incoming.cashout).toBe('30,00');
    expect((await call('GET', '/api/dashboard')).body.pendingConflicts).toBe(1);

    expect(
      (await call('POST', `/api/import/conflicts/${conflicts[0].id}`, { action: 'accept_import' })).status,
    ).toBe(200);
    const after = (await call('GET', `/api/cash-games/${game.id}`)).body;
    expect(after).toMatchObject({ cashedOutCents: 3000, manuallyEdited: false });
    expect((await call('GET', '/api/import/conflicts')).body).toHaveLength(0);
  });

  it('Konflikt „manuell behalten“ lässt den Eintrag unverändert', async () => {
    await upload('a.csv', CASH);
    const g = (await call('GET', `/api/sessions/${(await call('GET', '/api/sessions')).body.items[1].id}`))
      .body.games[0];
    await call('PUT', `/api/cash-games/${g.id}`, {
      ...g,
      parentSessionId: g.parentSessionId,
      movements: g.movements,
      notes: 'x',
    });
    await upload('b.csv', CASH.replace('10,00;15,50', '10,00;30,00'));
    const [c] = (await call('GET', '/api/import/conflicts')).body;
    await call('POST', `/api/import/conflicts/${c.id}`, { action: 'keep_manual' });
    expect((await call('GET', `/api/cash-games/${g.id}`)).body.cashedOutCents).toBe(1550);
  });

  it('gelöschte importierte Einträge werden beim erneuten Import nicht wiederhergestellt', async () => {
    await upload('a.csv', CASH);
    const s = (await call('GET', '/api/sessions')).body.items[1];
    const g = (await call('GET', `/api/sessions/${s.id}`)).body.games[0];
    await call('DELETE', `/api/cash-games/${g.id}`);
    const r = await upload('b.csv', CASH + '\n');
    expect(r.body.file.stats).toMatchObject({ created: 0, unchanged: 2 });
  });

  it('fehlerhafte Zeilen landen in der Fehlerliste; erneutes Verarbeiten nach Korrektur', async () => {
    const csv = `Datum;Konto;Art;Betrag;Beschreibung;Grund;ID
02.11.2026 10:00;bwin;Einzahlung;50,00;Start;;B-1
03.11.2026;Stars;Einzahlung;20,00;;;B-2
31.11.2026;bwin;Bonus;1,00;;;B-3
04.11.2026;bwin;Korrektur;-0,50;;;B-4
05.11.2026;bwin;Auszahlung;12,5;;;B-5
`;
    const r = await upload('buchungen.csv', csv);
    expect(r.body.file).toMatchObject({ status: 'partially_parsed', adapterKey: 'vorlage_buchungen' });
    expect(r.body.file.stats).toMatchObject({ created: 2, errors: 3 });
    const s = await total();
    expect(s.cashflowCents).toBe(5000 - 1250);
    expect(s.netPokerCents).toBe(0);
    const errors = (await call('GET', '/api/import/errors')).body;
    expect(errors.map((e: any) => e.row).sort()).toEqual([3, 4, 5]);
    expect(errors.find((e: any) => e.row === 3).message).toContain('Konto „Stars“ existiert nicht');
    expect(errors.find((e: any) => e.row === 4).message).toContain('kein gültiges Datum');
    expect(errors.find((e: any) => e.row === 5).message).toContain('Begründung');

    // Konto anlegen und Datei erneut verarbeiten
    await call('POST', '/api/accounts', { name: 'Stars', openingDate: '2026-11-01' });
    const re = await call('POST', `/api/import/files/${r.body.file.id}/reprocess`);
    expect(re.body.stats).toMatchObject({ created: 1, unchanged: 2, errors: 2 });
    const open = (await call('GET', '/api/import/errors')).body;
    expect(open).toHaveLength(2);
    expect(open.every((e: any) => e.retryCount === 1)).toBe(true);
    await call('POST', `/api/import/errors/${open[0].id}/ignore`);
    expect((await call('GET', '/api/import/errors')).body).toHaveLength(1);
  });

  it('importiert Turniere aus XLSX', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Turniere');
    ws.addRow([
      'Datum',
      'Konto',
      'Format',
      'Name',
      'Buy-in',
      'Gebühr',
      'Re-Entries',
      'Status',
      'Platz',
      'Teilnehmer',
      'Preisgeld',
      'ID',
    ]);
    ws.addRow([
      new Date(Date.UTC(2026, 10, 21)),
      'bwin',
      'MTT',
      'Sunday Special',
      10,
      1,
      1,
      'beendet',
      12,
      500,
      40,
      'T-1',
    ]);
    ws.addRow([
      new Date(Date.UTC(2026, 10, 22)),
      'bwin',
      'SPIN',
      'Spin 5',
      5,
      '',
      '',
      'beendet',
      1,
      3,
      10,
      'T-2',
    ]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const r = await upload('turniere.xlsx', buf);
    expect(r.body.file).toMatchObject({ status: 'parsed', detectedType: 'xlsx' });
    const st = (await call('GET', '/api/stats')).body.tournaments;
    expect(st).toMatchObject({ count: 2, netCents: 1800 + 500, itmCount: 2 });
  });

  it('unbekannte Formate werden nur gespeichert, nichts wird erfunden', async () => {
    const r = await upload(
      'HH20261120 Table.txt',
      "PokerStars Hand #123: Hold'em No Limit ($0.05/$0.10)\nSeat 1: x\n",
    );
    expect(r.body.file).toMatchObject({ status: 'stored_only', detectedType: 'text', adapterKey: null });
    expect(r.body.file.message).toContain('gespeichert');
    const bin = await upload('bild.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1, 2, 3]));
    expect(bin.body.file).toMatchObject({ status: 'stored_only', detectedType: 'binary' });
    expect((await total()).balanceCents).toBe(0);
  });

  it('Einfügen als Text', async () => {
    const r = await call('POST', '/api/import/paste', { text: CASH, name: 'aus Excel' });
    expect(r.body.file).toMatchObject({ status: 'parsed', originalName: 'aus Excel' });
  });

  it('Vorlagen sind herunterladbar und wieder importierbar', async () => {
    for (const key of ['cashgames', 'turniere', 'buchungen']) {
      const res = await t.app.inject({
        method: 'GET',
        url: `/api/import/templates/vorlage-${key}.csv`,
        headers: await authHeaders(),
      });
      expect(res.statusCode).toBe(200);
      const r = await upload(`vorlage-${key}.csv`, res.rawPayload);
      expect(r.body.file.status).toBe('parsed');
    }
  });

  it('Windows-1252-Dateien (Excel unter Windows) werden gelesen', async () => {
    const csv = 'Datum;Konto;Art;Betrag;Beschreibung\n02.11.2026;bwin;Gebühr;1,00;Überweisungsgebühr\n';
    const buf = Buffer.from(csv, 'latin1');
    const r = await upload('w.csv', buf);
    expect(r.body.file.status).toBe('parsed');
    const tx = (await call('GET', `/api/transactions?accountId=${accId}`)).body.items[0];
    expect(tx).toMatchObject({
      kind: 'other_fee',
      amountCents: -100,
      description: 'Überweisungsgebühr',
      origin: 'import',
    });
    expect((await call('DELETE', `/api/transactions/${tx.id}`)).status).toBe(409);
  });
});

describe('Windows-Agent: Gerätetoken', () => {
  it('Upload nur mit gültigem Token und passender Berechtigung', async () => {
    const tok = (
      await call('POST', '/api/tokens', { name: 'Gaming-PC', scopes: ['agent_upload', 'backup_pull'] })
    ).body;
    expect(tok.token).toMatch(/^pt_/);
    expect((await call('GET', '/api/tokens')).body[0]).not.toHaveProperty('token');

    const send = (token: string) =>
      t.app.inject({
        method: 'POST',
        url: '/api/agent/files',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/octet-stream',
          'x-file-name': 'cash.csv',
          'x-client-path': encodeURIComponent('C:\\Poker\\cash.csv'),
        },
        payload: Buffer.from(CASH),
      });
    expect((await send('pt_falsch')).statusCode).toBe(401);
    const ok = await send(tok.token);
    expect(ok.statusCode).toBe(200);
    expect(ok.json().file).toMatchObject({
      channel: 'agent',
      clientPath: 'C:\\Poker\\cash.csv',
      status: 'parsed',
    });

    const backupOnly = (await call('POST', '/api/tokens', { name: 'Nur Backup', scopes: ['backup_pull'] }))
      .body;
    expect((await send(backupOnly.token)).statusCode).toBe(403);

    await call('DELETE', `/api/tokens/${tok.id}`);
    expect((await send(tok.token)).statusCode).toBe(401);
    expect(existsSync(t.dataDir)).toBe(true);
  });
});
