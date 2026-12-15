import { sumCents } from './money.js';
import type { DerivedTx } from './cash.js';

export type ItemKind = 'buyin' | 'reentry' | 'rebuy' | 'addon' | 'prize' | 'bounty';
export interface EntryItem {
  kind: ItemKind;
  stakeCents: number;
  feeCents: number;
}

export interface EntryInput {
  buyinCents: number;
  feeCents: number;
  reentries: number;
  rebuys: number;
  rebuyCostCents: number;
  rebuyFeeCents: number;
  addons: number;
  addonCostCents: number;
  addonFeeCents: number;
  prizeCents: number;
  bountyCents: number;
}

/** Erzeugt die Einzelposten einer Teilnahme. Jeder Re-Entry kostet Buy-in + Gebühr. */
export function buildEntryItems(i: EntryInput): EntryItem[] {
  const items: EntryItem[] = [{ kind: 'buyin', stakeCents: i.buyinCents, feeCents: i.feeCents }];
  for (let n = 0; n < i.reentries; n++)
    items.push({ kind: 'reentry', stakeCents: i.buyinCents, feeCents: i.feeCents });
  for (let n = 0; n < i.rebuys; n++)
    items.push({ kind: 'rebuy', stakeCents: i.rebuyCostCents, feeCents: i.rebuyFeeCents });
  for (let n = 0; n < i.addons; n++)
    items.push({ kind: 'addon', stakeCents: i.addonCostCents, feeCents: i.addonFeeCents });
  if (i.prizeCents > 0) items.push({ kind: 'prize', stakeCents: i.prizeCents, feeCents: 0 });
  if (i.bountyCents > 0) items.push({ kind: 'bounty', stakeCents: i.bountyCents, feeCents: 0 });
  return items;
}

export interface EntrySummary {
  /** Einsätze (ohne Gebühren) inkl. Re-Entries, Rebuys, Add-ons */
  stakeCents: number;
  feesCents: number;
  /** Investition = Einsatz + Gebühren */
  investmentCents: number;
  prizeCents: number;
  bountyCents: number;
  /** Rückfluss = Preisgeld + Bounties */
  returnCents: number;
  /** Brutto = Rückfluss − Einsatz */
  grossCents: number;
  /** Netto = Brutto − Gebühren */
  netCents: number;
  reentries: number;
  rebuys: number;
  addons: number;
}

const INVEST: ItemKind[] = ['buyin', 'reentry', 'rebuy', 'addon'];

export function summarizeEntry(items: readonly EntryItem[]): EntrySummary {
  const invest = items.filter((i) => INVEST.includes(i.kind));
  const stakeCents = sumCents(invest.map((i) => i.stakeCents));
  const feesCents = sumCents(invest.map((i) => i.feeCents));
  const prizeCents = sumCents(items.filter((i) => i.kind === 'prize').map((i) => i.stakeCents));
  const bountyCents = sumCents(items.filter((i) => i.kind === 'bounty').map((i) => i.stakeCents));
  const returnCents = prizeCents + bountyCents;
  return {
    stakeCents,
    feesCents,
    investmentCents: stakeCents + feesCents,
    prizeCents,
    bountyCents,
    returnCents,
    grossCents: returnCents - stakeCents,
    netCents: returnCents - stakeCents - feesCents,
    reentries: items.filter((i) => i.kind === 'reentry').length,
    rebuys: items.filter((i) => i.kind === 'rebuy').length,
    addons: items.filter((i) => i.kind === 'addon').length,
  };
}

export type EntryStatus = 'registered' | 'running' | 'finished' | 'cancelled';

/**
 * Buchungen einer Turnierteilnahme (docs/04-finanzkonzept.md §4.3, Regel 9.2/7):
 * - abgeschlossen: Brutto als poker_result, Gebühren als tournament_fee
 * - angemeldet/laufend: Einsatz sofort (−Einsatz) und Gebühren, Rückfluss erst bei Abschluss
 * - storniert: keine Buchung (Einsatz erstattet)
 */
export function deriveTournamentTransactions(
  status: EntryStatus,
  s: EntrySummary,
  label: string,
): DerivedTx[] {
  if (status === 'cancelled') return [];
  const out: DerivedTx[] = [];
  const gross = status === 'finished' ? s.grossCents : -s.stakeCents;
  if (gross !== 0) {
    out.push({
      kind: 'poker_result',
      amountCents: gross,
      description: status === 'finished' ? `Turnier ${label}` : `Turnier ${label} (Einsatz, läuft)`,
    });
  }
  if (s.feesCents > 0)
    out.push({ kind: 'tournament_fee', amountCents: -s.feesCents, description: `Turniergebühr ${label}` });
  return out;
}
