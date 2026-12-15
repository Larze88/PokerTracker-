/* eslint-disable @typescript-eslint/no-explicit-any */
import ExcelJS from 'exceljs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { apiClient, createTestApp, removeDir, type Call, type TestApp } from './helpers.js';

let t: TestApp;
let call: Call;
beforeEach(async () => {
  t = await createTestApp();
  call = await apiClient(t);
});
afterEach(async () => {
  await t.close();
  removeDir(t.dataDir);
});

async function download(query = '') {
  const login = await t.app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: 'lars', password: 'ein-sehr-sicheres-passwort' },
  });
  const c = login.cookies.find((x) => x.name.endsWith('pt_session'))!;
  const res = await t.app.inject({
    method: 'GET',
    url: `/api/export/xlsx${query}`,
    headers: { cookie: `${c.name}=${c.value}` },
  });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(res.rawPayload as any);
  return { res, wb };
}
const values = (wb: ExcelJS.Workbook, sheet: string) =>
  wb
    .getWorksheet(sheet)!
    .getSheetValues()
    .slice(2)
    .map((r: any) => r.slice(1));

describe('XLSX-Export', () => {
  it('exportiert Übersicht, Konten, Cashgames, Turniere und Buchungen mit korrekten Beträgen', async () => {
    const platformId = (await call('POST', '/api/platforms', { name: 'bwin', kind: 'online' })).body.id;
    const acc = (
      await call('POST', '/api/accounts', {
        name: 'bwin',
        platformId,
        openingDate: '2026-11-01',
        openingBalanceCents: 10000,
      })
    ).body.id;
    await call('POST', '/api/transactions', {
      accountId: acc,
      kind: 'deposit',
      amountCents: 5000,
      occurredAt: '2026-11-02T10:00:00.000Z',
    });
    const cg = await call('POST', '/api/cash-games', {
      newParent: { sessionDate: '2026-11-20' },
      accountId: acc,
      platformId,
      variantId: 1,
      smallBlindCents: 5,
      bigBlindCents: 10,
      movements: [
        { kind: 'buyin', amountCents: 1000 },
        { kind: 'cashout', amountCents: 2550 },
      ],
    });
    expect(cg.body, JSON.stringify(cg.body)).toMatchObject({ resultCents: 1550 });
    const te = await call('POST', '/api/tournament-entries', {
      parentSessionId: cg.body.parentSessionId,
      accountId: acc,
      platformId,
      tournament: { name: 'Sunday', variantId: 1, formatId: 2, buyinCents: 1000, feeCents: 100 },
      status: 'finished',
      finishPosition: 3,
      prizeCents: 4000,
    });
    expect(te.body).toMatchObject({ netCents: 2900 });

    const { res, wb } = await download();
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/pokertracker-export-2026-12-01\.xlsx/);
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      'Übersicht',
      'Konten',
      'Cashgames',
      'Turniere',
      'Buchungen',
    ]);

    const ov = Object.fromEntries(values(wb, 'Übersicht').map((r: any) => [r[0], r[1]]));
    expect(ov['Kontostand aktuell (alle Konten)']).toBe(194.5);
    expect(ov['Veränderung im Zeitraum']).toBe(94.5);
    expect(ov['Netto-Pokerergebnis']).toBe(44.5);
    expect(ov['Turniergebühren']).toBe(-1);
    expect(ov['Cashflow (Ein- minus Auszahlungen)']).toBe(50);

    const cash = values(wb, 'Cashgames');
    expect(cash).toHaveLength(1);
    const cashHead = wb.getWorksheet('Cashgames')!.getRow(1).values as string[];
    const col = (name: string) => cashHead.indexOf(name) - 1;
    expect(cash[0][col('Netto')]).toBe(15.5);
    expect(cash[0][col('Big Blind')]).toBe(0.1);

    const tour = values(wb, 'Turniere');
    expect(tour[0]).toEqual(expect.arrayContaining(['Sunday', 'Beendet', 40, 29]));

    const ledger = values(wb, 'Buchungen');
    expect(ledger.map((r: any) => r[2])).toEqual([
      'Einzahlung',
      'Pokerergebnis',
      'Pokerergebnis',
      'Turniergebühr',
    ]);
    const sum = ledger.reduce((s: number, r: any) => s + r[3], 0);
    expect(Math.round(sum * 100)).toBe(9450); // + Anfangsbestand 100 € = 194,50 €
  });

  it('Zeitraumfilter', async () => {
    const acc = (await call('POST', '/api/accounts', { name: 'bwin', openingDate: '2026-11-01' })).body.id;
    await call('POST', '/api/transactions', {
      accountId: acc,
      kind: 'deposit',
      amountCents: 5000,
      occurredAt: '2026-11-02T10:00:00.000Z',
    });
    await call('POST', '/api/transactions', {
      accountId: acc,
      kind: 'deposit',
      amountCents: 700,
      occurredAt: '2026-11-20T10:00:00.000Z',
    });
    const { res, wb } = await download('?from=2026-11-10&to=2026-11-30');
    expect(res.headers['content-disposition']).toMatch(/_2026-11-10_bis_2026-11-30\.xlsx/);
    expect(values(wb, 'Buchungen')).toHaveLength(1);
    expect((await call('GET', '/api/export/xlsx?from=gestern')).status).toBe(400);
  });
});
