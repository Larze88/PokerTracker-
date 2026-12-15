/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { apiClient, createTestApp, removeDir, type Call, type TestApp } from './helpers.js';

let t: TestApp;
let call: Call;
let platformId: number;
let accA: number;
let accB: number;

const NLH = 1;
const MTT = 2;
const SPIN = 4;

beforeEach(async () => {
  t = await createTestApp();
  call = await apiClient(t);
  platformId = (await call('POST', '/api/platforms', { name: 'bwin', kind: 'online' })).body.id;
  accA = (
    await call('POST', '/api/accounts', {
      name: 'bwin',
      platformId,
      openingBalanceCents: 10_000,
      openingDate: '2026-11-01',
    })
  ).body.id;
  accB = (
    await call('POST', '/api/accounts', {
      name: 'Bargeld',
      openingBalanceCents: 0,
      openingDate: '2026-11-01',
    })
  ).body.id;
});
afterEach(async () => {
  await t.close();
  removeDir(t.dataDir);
});

const total = async () => (await call('GET', '/api/bankroll')).body.total;
const account = async (id: number) => (await call('GET', `/api/accounts/${id}`)).body;

function cash(extra: Record<string, unknown> = {}) {
  return {
    newParent: { sessionDate: '2026-11-20' },
    accountId: accA,
    platformId,
    variantId: NLH,
    smallBlindCents: 5,
    bigBlindCents: 10,
    startedAt: '2026-11-20T18:00:00.000Z',
    endedAt: '2026-11-20T20:00:00.000Z',
    handsCount: 300,
    movements: [
      { kind: 'buyin', amountCents: 1000 },
      { kind: 'cashout', amountCents: 1500 },
    ],
    ...extra,
  };
}

function mtt(extra: Record<string, unknown> = {}) {
  return {
    newParent: { sessionDate: '2026-11-21' },
    accountId: accA,
    platformId,
    tournament: {
      name: 'Sunday Special',
      variantId: NLH,
      formatId: MTT,
      buyinCents: 1000,
      feeCents: 100,
      entrants: 500,
    },
    status: 'finished',
    reentries: 1,
    finishPosition: 12,
    prizeCents: 4000,
    ...extra,
  };
}

describe('Stammdaten', () => {
  it('Plattform-Namen sind eindeutig, genutzte Plattformen nicht löschbar', async () => {
    expect((await call('POST', '/api/platforms', { name: 'bwin', kind: 'online' })).status).toBe(409);
    expect((await call('DELETE', `/api/platforms/${platformId}`)).status).toBe(409);
    const cat = (await call('GET', '/api/catalog')).body;
    expect(cat.variants.map((v: any) => v.code)).toEqual(['NLH', 'PLO']);
    expect(cat.accounts).toHaveLength(2);
  });

  it('validiert Eingaben mit deutschen Feldmeldungen', async () => {
    const res = await call('POST', '/api/accounts', { name: '', openingDate: 'gestern' });
    expect(res.status).toBe(400);
    expect(res.body.error.fields.name).toBe('Name fehlt');
    expect(res.body.error.fields.openingDate).toContain('Ungültiges Datum');
  });
});

describe('Bankroll-Ledger', () => {
  it('Ein-/Auszahlungen sind Cashflow, kein Pokergewinn', async () => {
    await call('POST', '/api/transactions', {
      accountId: accA,
      kind: 'deposit',
      amountCents: 5000,
      occurredAt: '2026-11-02T10:00:00Z',
    });
    await call('POST', '/api/transactions', {
      accountId: accA,
      kind: 'withdrawal',
      amountCents: 2000,
      occurredAt: '2026-11-03T10:00:00Z',
    });
    const s = await total();
    expect(s.balanceCents).toBe(13_000);
    expect(s.cashflowCents).toBe(3000);
    expect(s.netPokerCents).toBe(0);
  });

  it('Vorzeichen ergibt sich aus der Buchungsart; negative Eingabe wird abgelehnt', async () => {
    const r = await call('POST', '/api/transactions', {
      accountId: accA,
      kind: 'withdrawal',
      amountCents: -100,
      occurredAt: '2026-11-03T10:00:00Z',
    });
    expect(r.status).toBe(400);
    const fee = await call('POST', '/api/transactions', {
      accountId: accA,
      kind: 'other_fee',
      amountCents: 150,
      occurredAt: '2026-11-03T10:00:00Z',
    });
    expect(fee.body.amountCents).toBe(-150);
  });

  it('Korrektur braucht Begründung', async () => {
    const r = await call('POST', '/api/transactions', {
      accountId: accA,
      kind: 'correction',
      amountCents: -50,
      occurredAt: '2026-11-03T10:00:00Z',
    });
    expect(r.status).toBe(400);
    expect(r.body.error.fields.correctionReason).toBeDefined();
  });

  it('Transfer ändert weder Gesamtgewinn noch Gesamtkontostand; Gebühr ist Gebühr', async () => {
    const before = await total();
    const r = await call('POST', '/api/transfers', {
      fromAccountId: accA,
      toAccountId: accB,
      amountCents: 4000,
      feeCents: 100,
      occurredAt: '2026-11-05T10:00:00Z',
    });
    expect(r.status).toBe(200);
    const after = await total();
    expect(after.balanceCents).toBe(before.balanceCents - 100);
    expect(after.transferNetCents).toBe(0);
    expect(after.cashflowCents).toBe(0);
    expect(after.otherFeesCents).toBe(-100);
    expect((await account(accA)).summary.balanceCents).toBe(5900);
    expect((await account(accB)).summary.balanceCents).toBe(4000);
    // Löschen entfernt den kompletten Transfer inkl. Gebühr
    const list = (await call('GET', `/api/transactions?accountId=${accB}`)).body;
    expect(list.items[0].counterAccountName).toBe('bwin');
    expect((await call('DELETE', `/api/transactions/${list.items[0].id}`)).status).toBe(200);
    expect((await total()).balanceCents).toBe(before.balanceCents);
  });

  it('Transfer auf dasselbe Konto ist unzulässig', async () => {
    const r = await call('POST', '/api/transfers', {
      fromAccountId: accA,
      toAccountId: accA,
      amountCents: 1,
      occurredAt: '2026-11-05T10:00:00Z',
    });
    expect(r.status).toBe(400);
  });

  it('liefert laufenden Kontostand je Buchung', async () => {
    await call('POST', '/api/transactions', {
      accountId: accA,
      kind: 'deposit',
      amountCents: 5000,
      occurredAt: '2026-11-02T10:00:00Z',
    });
    await call('POST', '/api/transactions', {
      accountId: accA,
      kind: 'bonus',
      amountCents: 300,
      occurredAt: '2026-11-04T10:00:00Z',
    });
    const list = (await call('GET', `/api/transactions?accountId=${accA}`)).body;
    expect(list.items.map((i: any) => i.runningBalanceCents)).toEqual([15_300, 15_000]);
  });

  it('Kontoabgleich zeigt Differenz und bucht auf Wunsch eine Korrektur', async () => {
    const r = await call('POST', `/api/accounts/${accA}/reconcile`, {
      observedBalanceCents: 9_950,
      observedAt: '2026-11-30T10:00:00Z',
      bookCorrection: true,
      reason: 'Rundungsdifferenz laut Kontoauszug',
    });
    expect(r.body).toMatchObject({ computedBalanceCents: 10_000, differenceCents: -50 });
    const a = await account(accA);
    expect(a.summary.balanceCents).toBe(9_950);
    expect(a.summary.correctionsCents).toBe(-50);
    expect(a.lastReconciliation.differenceCents).toBe(-50);
  });

  it('Warnschwellen für Gesamtbankroll und Konto', async () => {
    const r = await call('PUT', '/api/bankroll/thresholds', {
      total: 20_000,
      accounts: [{ accountId: accB, minBalanceCents: 100 }],
    });
    expect(r.body.warnings.map((w: any) => w.scope)).toEqual(['total', 'account']);
    await call('PUT', '/api/bankroll/thresholds', { total: null, accounts: [] });
    expect((await call('GET', '/api/bankroll')).body.warnings).toEqual([]);
  });

  it('Konten mit Buchungen können nicht gelöscht, nur archiviert werden', async () => {
    await call('POST', '/api/transactions', {
      accountId: accB,
      kind: 'deposit',
      amountCents: 100,
      occurredAt: '2026-11-02T10:00:00Z',
    });
    expect((await call('DELETE', `/api/accounts/${accB}`)).status).toBe(409);
  });
});

describe('Cashgames', () => {
  it('erzeugt Ergebnis und Ledger-Buchung; eingebetteter Rake wird nicht doppelt gebucht', async () => {
    const r = await call('POST', '/api/cash-games', cash({ rakeAttributedCents: 80, feesChargedCents: 0 }));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      resultCents: 500,
      netCents: 500,
      limitLabel: 'NL10',
      durationMinutes: 120,
      dataStatus: 'complete',
    });
    const s = await total();
    expect(s.balanceCents).toBe(10_500);
    expect(s.grossPokerCents).toBe(500);
    expect(s.rakeCents).toBe(0);
  });

  it('Time Charge wird separat als Gebühr gebucht', async () => {
    await call('POST', '/api/cash-games', cash({ feesChargedCents: 200 }));
    const s = await total();
    expect(s.grossPokerCents).toBe(500);
    expect(s.rakeCents).toBe(-200);
    expect(s.netPokerCents).toBe(300);
  });

  it('ohne Cashout: unvollständig, keine Buchung, kein falsches Ergebnis', async () => {
    const r = await call(
      'POST',
      '/api/cash-games',
      cash({ movements: [{ kind: 'buyin', amountCents: 1000 }] }),
    );
    expect(r.body).toMatchObject({
      dataStatus: 'incomplete',
      resultCents: null,
      netCents: null,
      incompleteReason: 'Cashout/Endstand fehlt',
    });
    expect((await total()).balanceCents).toBe(10_000);
  });

  it('Bearbeiten erzeugt Buchungen neu, prüft Version und protokolliert', async () => {
    const created = (await call('POST', '/api/cash-games', cash())).body;
    const upd = await call('PUT', `/api/cash-games/${created.id}`, {
      ...cash(),
      newParent: undefined,
      parentSessionId: created.parentSessionId,
      version: created.version,
      movements: [
        { kind: 'buyin', amountCents: 1000 },
        { kind: 'rebuy', amountCents: 1000 },
        { kind: 'cashout', amountCents: 500 },
      ],
    });
    expect(upd.status).toBe(200);
    expect(upd.body.resultCents).toBe(-1500);
    expect(upd.body.version).toBe(2);
    expect((await total()).balanceCents).toBe(8_500);
    const stale = await call('PUT', `/api/cash-games/${created.id}`, {
      ...cash(),
      parentSessionId: created.parentSessionId,
      version: 1,
    });
    expect(stale.status).toBe(409);
    const hist = (await call('GET', `/api/cash-games/${created.id}/history`)).body;
    expect(hist[0].action).toBe('update');
    expect(hist[0].diff.result_cents).toEqual({ from: 500, to: -1500 });
  });

  it('abgeleitete Buchungen sind im Ledger nicht direkt änderbar; Löschen entfernt sie', async () => {
    const g = (await call('POST', '/api/cash-games', cash())).body;
    const tx = (await call('GET', `/api/transactions?accountId=${accA}`)).body.items[0];
    expect(tx).toMatchObject({ origin: 'derived', gameSessionId: g.id, parentSessionId: g.parentSessionId });
    expect((await call('DELETE', `/api/transactions/${tx.id}`)).status).toBe(409);
    expect((await call('DELETE', `/api/cash-games/${g.id}`)).status).toBe(200);
    expect((await total()).balanceCents).toBe(10_000);
  });

  it('mehrere Tische in einer Session; Session löschen entfernt alles', async () => {
    const a = (await call('POST', '/api/cash-games', cash())).body;
    await call('POST', '/api/cash-games', {
      ...cash({ bigBlindCents: 25, smallBlindCents: 10 }),
      newParent: undefined,
      parentSessionId: a.parentSessionId,
    });
    const detail = (await call('GET', `/api/sessions/${a.parentSessionId}`)).body;
    expect(detail.games).toHaveLength(2);
    expect(detail.labels).toEqual(['NL10', 'NL25']);
    // überlappende Tische: Spielzeit zählt nur einmal
    expect(detail.minutes).toBe(120);
    expect((await call('DELETE', `/api/sessions/${a.parentSessionId}`)).status).toBe(200);
    expect((await total()).balanceCents).toBe(10_000);
    expect((await call('GET', '/api/sessions')).body.total).toBe(0);
  });
});

describe('Turniere', () => {
  it('Re-Entry, Gebühren und Preisgeld werden korrekt gebucht', async () => {
    const r = await call('POST', '/api/tournament-entries', mtt());
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      stakeCents: 2000,
      feesCents: 200,
      investmentCents: 2200,
      returnCents: 4000,
      netCents: 1800,
      isItm: true,
      reentries: 1,
    });
    const s = await total();
    expect(s.grossPokerCents).toBe(2000);
    expect(s.tournamentFeesCents).toBe(-200);
    expect(s.netPokerCents).toBe(1800);
    expect(s.balanceCents).toBe(11_800);
  });

  it('laufendes Turnier bucht Einsatz sofort, Abschluss bucht Ergebnis neu', async () => {
    const run = (
      await call(
        'POST',
        '/api/tournament-entries',
        mtt({ status: 'running', finishPosition: null, prizeCents: 0, reentries: 0 }),
      )
    ).body;
    expect(run.netCents).toBeNull();
    expect((await total()).balanceCents).toBe(10_000 - 1100);
    const fin = await call('PUT', `/api/tournament-entries/${run.id}`, {
      ...mtt({ reentries: 0, prizeCents: 0, finishPosition: 300 }),
      parentSessionId: run.parentSessionId,
      version: run.version,
    });
    expect(fin.body).toMatchObject({ status: 'finished', isItm: false, netCents: -1100 });
    expect((await total()).balanceCents).toBe(8_900);
  });

  it('Preisgeld bei nicht beendetem Turnier wird abgelehnt', async () => {
    const r = await call('POST', '/api/tournament-entries', mtt({ status: 'running' }));
    expect(r.status).toBe(400);
    expect(r.body.error.fields.status).toBeDefined();
  });

  it('nur Bounties gewonnen: nicht ITM', async () => {
    const tournament = {
      name: 'KO',
      variantId: NLH,
      formatId: MTT,
      buyinCents: 1000,
      feeCents: 100,
      bountyPartCents: 500,
      isKnockout: true,
    };
    const r = await call(
      'POST',
      '/api/tournament-entries',
      mtt({ tournament, reentries: 0, prizeCents: 0, bountyCents: 1500 }),
    );
    expect(r.body).toMatchObject({ isItm: false, returnCents: 1500, netCents: 400 });
  });

  it('storniertes Turnier bucht nichts', async () => {
    await call(
      'POST',
      '/api/tournament-entries',
      mtt({ status: 'cancelled', prizeCents: 0, finishPosition: null }),
    );
    expect((await total()).balanceCents).toBe(10_000);
  });
});

describe('Statistik, Ziele, Dashboard', () => {
  beforeEach(async () => {
    await call('POST', '/api/cash-games', cash());
    await call('POST', '/api/tournament-entries', mtt());
    await call('POST', '/api/tournament-entries', {
      ...mtt({ reentries: 0, prizeCents: 1000, finishPosition: 1, spinMultiplier: 2 }),
      tournament: { name: 'Spin', variantId: NLH, formatId: SPIN, buyinCents: 500, feeCents: 0, entrants: 3 },
    });
    // unvollständige Session darf Kennzahlen nicht verfälschen
    await call('POST', '/api/cash-games', cash({ movements: [{ kind: 'buyin', amountCents: 1000 }] }));
  });

  it('berechnet Gesamt-, Cash- und Turnierkennzahlen', async () => {
    const s = (await call('GET', '/api/stats')).body;
    expect(s.overview).toMatchObject({ netCents: 500 + 1800 + 500, count: 3, incompleteCount: 1 });
    expect(s.cash).toMatchObject({ sessions: 1, incomplete: 1, hands: 300 });
    expect(s.cash.bb100).toBeCloseTo((50 / 300) * 100);
    expect(s.tournaments).toMatchObject({ count: 2, itmCount: 2, investmentCents: 2700 });
    expect(s.tournaments.spin).toMatchObject({ count: 1, wins: 1 });
    expect(s.options.limits).toEqual(['NL10']);
  });

  it('Filter wirken kombiniert', async () => {
    const cashOnly = (await call('GET', '/api/stats?type=cash')).body;
    expect(cashOnly.overview.count).toBe(1);
    const spins = (await call('GET', '/api/stats?formats=SPIN')).body;
    expect(spins.overview.netCents).toBe(500);
    const nov21 = (await call('GET', '/api/stats?from=2026-11-21&to=2026-11-21&type=tournament')).body;
    expect(nov21.tournaments.count).toBe(2);
    const none = (await call('GET', `/api/stats?platformIds=999`)).body;
    expect(none.overview.count).toBe(0);
    expect(none.tournaments.roi).toBeNull();
    const bad = await call('GET', '/api/stats?platformIds=abc');
    expect(bad.status).toBe(400);
  });

  it('Ziele werden automatisch berechnet; manuelle Ziele über Einträge', async () => {
    const g = (
      await call('POST', '/api/goals', {
        title: 'November-Turniere',
        goalType: 'tournaments_played',
        periodStartDate: '2026-11-01',
        periodEndDate: '2026-11-30',
        targetValue: 4,
      })
    ).body;
    expect(g).toMatchObject({ currentValue: 2, percent: 50, state: 'expired' });
    const c = (
      await call('POST', '/api/goals', {
        title: 'Bücher lesen',
        goalType: 'custom',
        periodStartDate: '2026-12-01',
        periodEndDate: '2026-12-31',
        targetValue: 3,
      })
    ).body;
    const after = (
      await call('POST', `/api/goals/${c.id}/progress`, { valueDelta: 1, recordedAt: '2026-12-01T10:00:00Z' })
    ).body;
    expect(after.currentValue).toBe(1);
    expect(after.state).toBe('on_track');
  });

  it('Dashboard fasst Bankroll und Perioden zusammen', async () => {
    const d = (await call('GET', '/api/dashboard')).body;
    expect(d.bankroll.total.balanceCents).toBe(10_000 + 500 + 1800 + 500);
    expect(d.all.netCents).toBe(2800);
    expect(d.month.count).toBe(0); // Testuhr steht im Dezember
    expect(d.recentSessions.length).toBe(4);
    expect(d.timeline.at(-1).cumulativeCents).toBe(2800);
  });

  it('Bilanzgleichung gilt über die API', async () => {
    await call('POST', '/api/transactions', {
      accountId: accA,
      kind: 'deposit',
      amountCents: 5000,
      occurredAt: '2026-11-02T10:00:00Z',
    });
    await call('POST', '/api/transfers', {
      fromAccountId: accA,
      toAccountId: accB,
      amountCents: 1000,
      feeCents: 50,
      occurredAt: '2026-11-05T10:00:00Z',
    });
    await call('POST', '/api/transactions', {
      accountId: accB,
      kind: 'bonus',
      amountCents: 77,
      occurredAt: '2026-11-06T10:00:00Z',
    });
    const s = await total();
    expect(s.balanceCents - s.openingCents).toBe(
      s.cashflowCents + s.transferNetCents + s.netPokerCents + s.bonusCents + s.correctionsCents,
    );
    expect(s.netPokerCents).toBe(2800 - 50);
    const hist = (await call('GET', '/api/bankroll/history?bucket=day')).body;
    expect(hist.at(-1).balanceCents).toBe(s.balanceCents);
  });
});
