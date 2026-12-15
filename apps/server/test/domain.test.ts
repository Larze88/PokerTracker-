import { describe, expect, it } from 'vitest';
import { signIsValid, summarizeLedger, TX_KINDS, type LedgerRow, type TxKind } from '@poker/shared/domain';
import { computeCashResult, deriveCashTransactions, limitLabel } from '@poker/shared/domain';
import {
  buildEntryItems,
  deriveTournamentTransactions,
  summarizeEntry,
  type EntryInput,
} from '@poker/shared/domain';
import { isoWeek, localDate, mergedMinutes } from '@poker/shared/domain';
import {
  bb100,
  buyinLevelLabel,
  cashStats,
  overview,
  playTime,
  timeline,
  tournamentStats,
  type CashFact,
  type TournamentFact,
} from '@poker/shared/domain';

const row = (kind: TxKind, amountCents: number): LedgerRow => ({ kind, amountCents });

describe('Bankroll-Ledger (Pflichttests)', () => {
  it('Einzahlung erhöht Kontostand und Cashflow, aber nicht den Pokergewinn', () => {
    const s = summarizeLedger(0, [row('deposit', 20_000)]);
    expect(s.balanceCents).toBe(20_000);
    expect(s.cashflowCents).toBe(20_000);
    expect(s.netPokerCents).toBe(0);
    expect(s.grossPokerCents).toBe(0);
  });

  it('Auszahlung reduziert Kontostand, ist aber kein Pokerverlust', () => {
    const s = summarizeLedger(50_000, [row('withdrawal', -10_000)]);
    expect(s.balanceCents).toBe(40_000);
    expect(s.cashflowCents).toBe(-10_000);
    expect(s.netPokerCents).toBe(0);
  });

  it('Interner Transfer verändert nicht die Gesamtbankroll und nicht den Gewinn', () => {
    const a = summarizeLedger(30_000, [row('transfer_out', -20_000)]);
    const b = summarizeLedger(0, [row('transfer_in', 20_000)]);
    expect(a.balanceCents).toBe(10_000);
    expect(b.balanceCents).toBe(20_000);
    const total = summarizeLedger(30_000, [row('transfer_out', -20_000), row('transfer_in', 20_000)]);
    expect(total.balanceCents).toBe(30_000);
    expect(total.transferNetCents).toBe(0);
    expect(total.netPokerCents).toBe(0);
    expect(total.cashflowCents).toBe(0);
  });

  it('Pokergewinn erhöht, Pokerverlust reduziert den Gewinn', () => {
    expect(summarizeLedger(0, [row('poker_result', 1_250)]).netPokerCents).toBe(1_250);
    expect(summarizeLedger(0, [row('poker_result', -800)]).netPokerCents).toBe(-800);
  });

  it('Gebühren mindern den Nettogewinn und sind separat auswertbar', () => {
    const s = summarizeLedger(0, [
      row('poker_result', 10_000),
      row('rake', -300),
      row('tournament_fee', -200),
      row('other_fee', -150),
    ]);
    expect(s.grossPokerCents).toBe(10_000);
    expect(s.rakeCents).toBe(-300);
    expect(s.tournamentFeesCents).toBe(-200);
    expect(s.otherFeesCents).toBe(-150);
    expect(s.feesCents).toBe(-650);
    expect(s.netPokerCents).toBe(9_350);
  });

  it('Boni und Korrekturen sind kein Pokergewinn, bleiben aber nachvollziehbar', () => {
    const s = summarizeLedger(0, [row('bonus', 500), row('correction', -120)]);
    expect(s.netPokerCents).toBe(0);
    expect(s.bonusCents).toBe(500);
    expect(s.correctionsCents).toBe(-120);
    expect(s.balanceCents).toBe(380);
  });

  it('Vorzeichenregeln je Buchungsart', () => {
    expect(signIsValid('deposit', 100)).toBe(true);
    expect(signIsValid('deposit', -100)).toBe(false);
    expect(signIsValid('withdrawal', 100)).toBe(false);
    expect(signIsValid('rake', -1)).toBe(true);
    expect(signIsValid('poker_result', -1)).toBe(true);
    expect(signIsValid('correction', 1)).toBe(true);
    expect(signIsValid('bonus', 0)).toBe(false);
  });

  it('Bilanzgleichung gilt für beliebige Buchungsfolgen (Zufallstest)', () => {
    let seed = 42;
    const rnd = () => (seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31;
    for (let run = 0; run < 500; run++) {
      const rows: LedgerRow[] = [];
      const n = Math.floor(rnd() * 40);
      for (let i = 0; i < n; i++) {
        const kind = TX_KINDS[Math.floor(rnd() * TX_KINDS.length)]!;
        let amount = Math.floor(rnd() * 100_000) + 1;
        if (['withdrawal', 'transfer_out', 'rake', 'tournament_fee', 'other_fee'].includes(kind))
          amount = -amount;
        if ((kind === 'poker_result' || kind === 'correction') && rnd() < 0.5) amount = -amount;
        rows.push(row(kind, amount));
      }
      const opening = Math.floor(rnd() * 1_000_000);
      const s = summarizeLedger(opening, rows);
      expect(s.balanceCents - s.openingCents).toBe(
        s.cashflowCents + s.transferNetCents + s.netPokerCents + s.bonusCents + s.correctionsCents,
      );
    }
  });
});

describe('Cashgame', () => {
  it('Ergebnis = Cashouts − Buy-ins inkl. Rebuys und Nachkäufe', () => {
    const r = computeCashResult([
      { kind: 'buyin', amountCents: 1_000 },
      { kind: 'rebuy', amountCents: 1_000 },
      { kind: 'topup', amountCents: 500 },
      { kind: 'cashout', amountCents: 3_120 },
    ]);
    expect(r).toMatchObject({
      investedCents: 2_500,
      cashedOutCents: 3_120,
      resultCents: 620,
      complete: true,
    });
  });

  it('Pleite (Cashout 0) ist ein vollständiges Ergebnis', () => {
    expect(
      computeCashResult([
        { kind: 'buyin', amountCents: 1_000 },
        { kind: 'cashout', amountCents: 0 },
      ]).resultCents,
    ).toBe(-1_000);
  });

  it('Ohne Cashout wird kein Ergebnis berechnet (unvollständig)', () => {
    const r = computeCashResult([{ kind: 'buyin', amountCents: 1_000 }]);
    expect(r.complete).toBe(false);
    expect(r.resultCents).toBeNull();
    expect(r.incompleteReason).toMatch(/Cashout/);
    expect(
      deriveCashTransactions({ resultCents: null, feesChargedCents: 0, complete: false, label: 'x' }),
    ).toEqual([]);
  });

  it('Eingebetteter Rake wird genau einmal berücksichtigt (nicht zusätzlich gebucht)', () => {
    // Tischergebnis +620 enthält bereits abgezogenen Rake; nur das Ergebnis wird gebucht
    const tx = deriveCashTransactions({
      resultCents: 620,
      feesChargedCents: 0,
      complete: true,
      label: 'NL10',
    });
    expect(tx).toEqual([{ kind: 'poker_result', amountCents: 620, description: 'Cashgame NL10' }]);
  });

  it('Separat belastete Time Charge wird als Gebühr gebucht', () => {
    const tx = deriveCashTransactions({
      resultCents: 10_000,
      feesChargedCents: 1_200,
      complete: true,
      label: 'Live',
    });
    expect(tx.map((t) => [t.kind, t.amountCents])).toEqual([
      ['poker_result', 10_000],
      ['rake', -1_200],
    ]);
    expect(summarizeLedger(0, tx).netPokerCents).toBe(8_800);
  });

  it('Limit-Bezeichnungen', () => {
    expect(limitLabel('NLH', 5, 10)).toBe('NL10');
    expect(limitLabel('PLO', 10, 25)).toBe('PLO25');
    expect(limitLabel('NLH', 100, 200)).toBe('NL 1/2');
    expect(limitLabel('NLH', 50, 100)).toBe('NL 0,50/1');
  });
});

const entry = (p: Partial<EntryInput>): EntryInput => ({
  buyinCents: 1_000,
  feeCents: 100,
  reentries: 0,
  rebuys: 0,
  rebuyCostCents: 0,
  rebuyFeeCents: 0,
  addons: 0,
  addonCostCents: 0,
  addonFeeCents: 0,
  prizeCents: 0,
  bountyCents: 0,
  ...p,
});

describe('Turniere (Pflichttests)', () => {
  it('Beispiel aus dem Finanzkonzept: Re-Entry, Add-on, Preisgeld und Bounties', () => {
    const items = buildEntryItems(
      entry({ reentries: 1, addons: 1, addonCostCents: 1_000, prizeCents: 8_500, bountyCents: 1_250 }),
    );
    const s = summarizeEntry(items);
    expect(s).toMatchObject({
      stakeCents: 3_000,
      feesCents: 200,
      investmentCents: 3_200,
      returnCents: 9_750,
      grossCents: 6_750,
      netCents: 6_550,
      reentries: 1,
      addons: 1,
    });
    const tx = deriveTournamentTransactions('finished', s, 'Sunday');
    expect(summarizeLedger(0, tx).balanceCents).toBe(6_550);
    expect(summarizeLedger(0, tx).tournamentFeesCents).toBe(-200);
  });

  it('Buy-in und Gebühr werden getrennt gespeichert und gebucht', () => {
    const items = buildEntryItems(entry({}));
    expect(items).toEqual([{ kind: 'buyin', stakeCents: 1_000, feeCents: 100 }]);
    const tx = deriveTournamentTransactions('finished', summarizeEntry(items), 'X');
    expect(tx.map((t) => [t.kind, t.amountCents])).toEqual([
      ['poker_result', -1_000],
      ['tournament_fee', -100],
    ]);
  });

  it('Re-Entries kosten jeweils Buy-in und Gebühr', () => {
    const s = summarizeEntry(buildEntryItems(entry({ reentries: 2 })));
    expect(s.investmentCents).toBe(3_300);
    expect(s.feesCents).toBe(300);
  });

  it('Rebuys und Add-ons mit eigenen Kosten', () => {
    const s = summarizeEntry(
      buildEntryItems(
        entry({ rebuys: 3, rebuyCostCents: 500, addons: 1, addonCostCents: 800, addonFeeCents: 50 }),
      ),
    );
    expect(s.stakeCents).toBe(1_000 + 1_500 + 800);
    expect(s.feesCents).toBe(150);
  });

  it('Bounty-Gewinne sind Rückfluss im Gewinn', () => {
    const s = summarizeEntry(buildEntryItems(entry({ bountyCents: 500 })));
    expect(s.netCents).toBe(-600);
    expect(s.bountyCents).toBe(500);
  });

  it('Laufendes Turnier bucht den Einsatz sofort, storniertes gar nichts', () => {
    const s = summarizeEntry(buildEntryItems(entry({ prizeCents: 5_000 })));
    expect(deriveTournamentTransactions('running', s, 'X').map((t) => t.amountCents)).toEqual([-1_000, -100]);
    expect(deriveTournamentTransactions('cancelled', s, 'X')).toEqual([]);
  });
});

// ------------------------------------------------------------- Kennzahlen
let nextId = 1;
const base = {
  parentSessionId: 1,
  date: '2026-12-01',
  platformId: 1,
  platformName: 'bwin',
  platformKind: 'online' as const,
  accountId: 1,
  variantCode: 'NLH',
  tableSize: 6,
  startedAt: null,
  endedAt: null,
  durationMinutes: null,
  hands: null,
};
const cash = (p: Partial<CashFact>): CashFact => ({
  ...base,
  id: nextId++,
  type: 'cash',
  formatCode: 'CASH',
  bigBlindCents: 10,
  limitLabel: 'NL10',
  complete: true,
  resultCents: 0,
  feesChargedCents: 0,
  rakeAttributedCents: null,
  ...p,
});
const tour = (p: Partial<TournamentFact>): TournamentFact => ({
  ...base,
  id: nextId++,
  type: 'tournament',
  formatCode: 'MTT',
  name: 'T',
  status: 'finished',
  entryCostCents: 1_100,
  stakeCents: 1_000,
  feesCents: 100,
  returnCents: 0,
  prizeCents: 0,
  bountyCents: 0,
  isItm: false,
  finishPosition: null,
  entrants: null,
  spinMultiplier: null,
  ...p,
});

describe('Turnier-Kennzahlen (Pflichttests)', () => {
  const facts = [
    tour({
      returnCents: 9_750,
      prizeCents: 8_500,
      bountyCents: 1_250,
      stakeCents: 3_000,
      feesCents: 200,
      isItm: true,
      finishPosition: 7,
      entrants: 100,
      name: 'Sunday',
    }),
    tour({ finishPosition: 50, entrants: 100 }),
    tour({ returnCents: 300, bountyCents: 300, finishPosition: 30, entrants: 60 }), // nur Bounty → nicht ITM
    tour({ status: 'running' }),
  ];
  const s = tournamentStats(facts);

  it('zählt nur abgeschlossene Turniere', () => {
    expect(s.count).toBe(3);
    expect(s.running).toBe(1);
  });
  it('ROI = Nettogewinn / Investition × 100 (Gebühren inklusive)', () => {
    // Investition 3200 + 1100 + 1100 = 5400; Rückfluss 10050; Netto 4650
    expect(s.investmentCents).toBe(5_400);
    expect(s.netCents).toBe(4_650);
    expect(s.roi).toBeCloseTo((4_650 / 5_400) * 100, 10);
  });
  it('ITM zählt nur bezahlte Plätze', () => {
    expect(s.itmCount).toBe(1);
    expect(s.itm).toBeCloseTo(100 / 3, 10);
  });
  it('ABI inkl. Gebühren und ohne Gebühr', () => {
    expect(s.abiCents).toBe(1_800);
    expect(s.abiWithoutFeeCents).toBe(Math.round(5_000 / 3));
  });
  it('größter Gewinn, Platzierungen und Stichprobenhinweis', () => {
    expect(s.biggestWinCents).toBe(6_550);
    expect(s.biggestWinName).toBe('Sunday');
    expect(s.avgPosition).toBeCloseTo(29, 10);
    expect(s.avgRelativePosition).toBeCloseTo((7 + 50 + 50) / 3, 10);
    expect(s.roiSample.reliable).toBe(false);
    expect(s.roiSample.hint).toMatch(/Geringe Aussagekraft/);
  });
  it('Einzelnes Beispiel: ROI 204,6875 %', () => {
    const one = tournamentStats([facts[0]!]);
    expect(one.roi).toBeCloseTo(204.6875, 10);
  });
  it('Buy-in-Stufen', () => {
    expect(buyinLevelLabel(100)).toBe('bis 1 €');
    expect(buyinLevelLabel(1_100)).toBe('5,01 € – 11 €');
    expect(buyinLevelLabel(20_000)).toBe('über 110 €');
  });
});

describe('Cashgame-Kennzahlen', () => {
  it('BB/100 rechnet jede Session in ihrer eigenen Big Blind um', () => {
    const facts = [
      cash({ resultCents: 1_000, hands: 500, bigBlindCents: 10 }), // +100 BB
      cash({ resultCents: -2_000, hands: 500, bigBlindCents: 20, limitLabel: 'NL20' }), // −100 BB
      cash({ resultCents: 5_000, hands: null }), // ohne Händezahl: nicht in BB/100
    ];
    const b = bb100(facts);
    expect(b.hands).toBe(1_000);
    expect(b.value).toBe(0);
    expect(b.basedOn).toBe(2);
    const s = cashStats(facts);
    expect(s.netCents).toBe(4_000);
    expect(s.byLimit.map((l) => l.label)).toEqual(['NL10', 'NL20']);
    expect(s.bb100Sample.hint).toMatch(/Geringe Aussagekraft/);
    expect(cashStats([cash({ resultCents: 1, hands: 999 })]).bb100Sample.hint).toMatch(/Zu wenige Daten/);
  });

  it('Unvollständige Sessions verfälschen keine Ergebnisse', () => {
    const s = cashStats([cash({ resultCents: 500 }), cash({ complete: false, resultCents: null })]);
    expect(s.netCents).toBe(500);
    expect(s.sessions).toBe(1);
    expect(s.incomplete).toBe(1);
  });

  it('Stundenlohn auf Basis der Wandzeit (Multitabling nicht doppelt)', () => {
    const facts = [
      cash({ resultCents: 3_000, startedAt: '2026-12-01T18:00:00Z', endedAt: '2026-12-01T20:00:00Z' }),
      cash({ resultCents: 1_000, startedAt: '2026-12-01T19:00:00Z', endedAt: '2026-12-01T21:00:00Z' }),
    ];
    expect(playTime(facts).minutes).toBe(180);
    expect(overview(facts).hourly.centsPerHour).toBe(Math.round((4_000 * 60) / 180));
  });
});

describe('Zeitachsen', () => {
  it('Lokales Datum in Europe/Berlin (Mitternacht, Sommerzeit)', () => {
    expect(localDate('2026-12-01T23:30:00Z', 'Europe/Berlin')).toBe('2026-12-02');
    expect(localDate('2026-07-01T21:59:00Z', 'Europe/Berlin')).toBe('2026-07-01');
    expect(localDate('2026-07-01T22:00:00Z', 'Europe/Berlin')).toBe('2026-07-02');
  });
  it('ISO-Wochen inkl. Jahreswechsel', () => {
    expect(isoWeek('2026-12-01')).toBe('2026-W49');
    expect(isoWeek('2027-01-01')).toBe('2026-W53');
    expect(isoWeek('2026-01-01')).toBe('2026-W01');
    expect(isoWeek('2024-12-30')).toBe('2025-W01');
  });
  it('Intervalle zusammenführen', () => {
    expect(
      mergedMinutes([
        { startMs: 0, endMs: 3_600_000 },
        { startMs: 1_800_000, endMs: 5_400_000 },
        { startMs: 7_200_000, endMs: 7_800_000 },
      ]),
    ).toBe(100);
  });
  it('Zeitreihe mit kumuliertem Gewinn', () => {
    const t = timeline(
      [
        cash({ date: '2026-11-30', resultCents: 100 }),
        cash({ date: '2026-12-01', resultCents: -40 }),
        cash({ date: '2026-12-02', resultCents: 10 }),
      ],
      'month',
    );
    expect(t).toEqual([
      expect.objectContaining({ key: '2026-11', netCents: 100, cumulativeCents: 100 }),
      expect.objectContaining({ key: '2026-12', netCents: -30, cumulativeCents: 70, count: 2 }),
    ]);
  });
});
