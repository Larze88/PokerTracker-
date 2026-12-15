import { sumCents } from './money.js';

export const TX_KINDS = [
  'deposit',
  'withdrawal',
  'transfer_out',
  'transfer_in',
  'poker_result',
  'rake',
  'tournament_fee',
  'other_fee',
  'bonus',
  'correction',
] as const;
export type TxKind = (typeof TX_KINDS)[number];

/** Vorzeichenregel je Buchungsart (docs/04-finanzkonzept.md §4.2). */
export const TX_SIGN: Record<TxKind, 1 | -1 | 0> = {
  deposit: 1,
  withdrawal: -1,
  transfer_out: -1,
  transfer_in: 1,
  poker_result: 0,
  rake: -1,
  tournament_fee: -1,
  other_fee: -1,
  bonus: 1,
  correction: 0,
};

export function signIsValid(kind: TxKind, amountCents: number): boolean {
  if (amountCents === 0) return false;
  const sign = TX_SIGN[kind];
  return sign === 0 || Math.sign(amountCents) === sign;
}

export interface LedgerRow {
  kind: TxKind;
  amountCents: number;
}

export interface LedgerSummary {
  openingCents: number;
  balanceCents: number;
  /** Ein- und Auszahlungen (Auszahlungen negativ). Transfers zählen nicht. */
  cashflowCents: number;
  depositsCents: number;
  withdrawalsCents: number;
  /** Saldo der Transfers dieses Kontos (für die Gesamtbankroll immer 0). */
  transferNetCents: number;
  /** Brutto-Pokerergebnis */
  grossPokerCents: number;
  rakeCents: number;
  tournamentFeesCents: number;
  otherFeesCents: number;
  /** Summe aller belasteten Gebühren (negativ oder 0) */
  feesCents: number;
  /** Nettogewinn = Brutto + Gebühren */
  netPokerCents: number;
  bonusCents: number;
  correctionsCents: number;
}

/**
 * Fasst Buchungen zusammen. Es gilt immer die Bilanzgleichung
 *   balance − opening = cashflow + transferNet + netPoker + bonus + corrections
 */
export function summarizeLedger(openingCents: number, rows: readonly LedgerRow[]): LedgerSummary {
  const by = (k: TxKind) => sumCents(rows.filter((r) => r.kind === k).map((r) => r.amountCents));
  const depositsCents = by('deposit');
  const withdrawalsCents = by('withdrawal');
  const rakeCents = by('rake');
  const tournamentFeesCents = by('tournament_fee');
  const otherFeesCents = by('other_fee');
  const grossPokerCents = by('poker_result');
  const feesCents = rakeCents + tournamentFeesCents + otherFeesCents;
  return {
    openingCents,
    balanceCents: openingCents + sumCents(rows.map((r) => r.amountCents)),
    cashflowCents: depositsCents + withdrawalsCents,
    depositsCents,
    withdrawalsCents,
    transferNetCents: by('transfer_out') + by('transfer_in'),
    grossPokerCents,
    rakeCents,
    tournamentFeesCents,
    otherFeesCents,
    feesCents,
    netPokerCents: grossPokerCents + feesCents,
    bonusCents: by('bonus'),
    correctionsCents: by('correction'),
  };
}
