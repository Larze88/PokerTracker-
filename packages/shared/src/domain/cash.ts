import { sumCents } from './money.js';

export type MovementKind = 'buyin' | 'rebuy' | 'topup' | 'cashout';
export interface Movement {
  kind: MovementKind;
  amountCents: number;
}

export interface CashResult {
  /** Summe aus Buy-in, Rebuys und Nachkäufen */
  investedCents: number;
  /** null = Cashout unbekannt */
  cashedOutCents: number | null;
  /** Tischergebnis (Rake ist darin bereits enthalten); null bei unvollständigen Daten */
  resultCents: number | null;
  complete: boolean;
  incompleteReason: string | null;
}

/**
 * Cashgame-Ergebnis aus Geldbewegungen (docs/04-finanzkonzept.md §4.3).
 * Ohne Buy-in oder ohne Cashout wird KEIN Ergebnis berechnet.
 */
export function computeCashResult(movements: readonly Movement[]): CashResult {
  const ins = movements.filter((m) => m.kind !== 'cashout');
  const outs = movements.filter((m) => m.kind === 'cashout');
  const investedCents = sumCents(ins.map((m) => m.amountCents));
  const cashedOutCents = outs.length ? sumCents(outs.map((m) => m.amountCents)) : null;
  if (ins.length === 0) {
    return {
      investedCents,
      cashedOutCents,
      resultCents: null,
      complete: false,
      incompleteReason: 'Buy-in fehlt',
    };
  }
  if (cashedOutCents === null) {
    return {
      investedCents,
      cashedOutCents,
      resultCents: null,
      complete: false,
      incompleteReason: 'Cashout/Endstand fehlt',
    };
  }
  return {
    investedCents,
    cashedOutCents,
    resultCents: cashedOutCents - investedCents,
    complete: true,
    incompleteReason: null,
  };
}

export interface DerivedTx {
  kind: 'poker_result' | 'rake' | 'tournament_fee';
  amountCents: number;
  description: string;
}

/**
 * Buchungen, die eine Cashgame-Session im Ledger erzeugt.
 * Eingebetteter Rake (rakeAttributed) wird NIE gebucht – er steckt bereits im Ergebnis.
 * Separat belastete Gebühren (Time Charge) werden als 'rake' gebucht.
 */
export function deriveCashTransactions(input: {
  resultCents: number | null;
  feesChargedCents: number;
  complete: boolean;
  label: string;
}): DerivedTx[] {
  if (!input.complete || input.resultCents === null) return [];
  const out: DerivedTx[] = [];
  if (input.resultCents !== 0) {
    out.push({
      kind: 'poker_result',
      amountCents: input.resultCents,
      description: `Cashgame ${input.label}`,
    });
  }
  if (input.feesChargedCents > 0) {
    out.push({
      kind: 'rake',
      amountCents: -input.feesChargedCents,
      description: `Gebühr/Time Charge ${input.label}`,
    });
  }
  return out;
}

/** Netto einer Cash-Session (Tischergebnis − separat belastete Gebühren). */
export function cashNetCents(resultCents: number, feesChargedCents: number): number {
  return resultCents - feesChargedCents;
}

/** Automatische Limit-Bezeichnung, z. B. NL10, PLO25, NL 1/2 */
export function limitLabel(variantCode: string, sbCents: number, bbCents: number): string {
  const prefix = variantCode === 'NLH' ? 'NL' : variantCode;
  if (bbCents < 100) return `${prefix}${bbCents}`;
  const eur = (c: number) => (c % 100 === 0 ? String(c / 100) : (c / 100).toFixed(2).replace('.', ','));
  return `${prefix} ${eur(sbCents)}/${eur(bbCents)}`;
}
