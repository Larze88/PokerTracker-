/**
 * API-Vertrag zwischen Server und Oberfläche: Eingabe-Schemas (zod) und Antworttypen.
 * Beträge sind immer ganze Cent (Integer). Zeitpunkte ISO-8601 (UTC), Kalenderdaten 'YYYY-MM-DD'.
 */
import { z } from 'zod';
import type { LedgerSummary } from './domain/ledger.js';
import type { CashStats, OverviewStats, TimelinePoint, TournamentStats } from './domain/stats.js';
import type { Bucket } from './domain/time.js';
import { PLATFORM_KINDS } from './meta.js';

// ------------------------------------------------------------------ Bausteine

export const MAX_CENTS = 100_000_000_00; // 100 Mio. € – Schutz vor Tippfehlern
const cents = z.number({ error: 'Betrag fehlt' }).int('Betrag in ganzen Cent').min(-MAX_CENTS).max(MAX_CENTS);
const positiveCents = cents.refine((v) => v > 0, 'Betrag muss größer als 0 sein');
const nonNegCents = cents.refine((v) => v >= 0, 'Betrag darf nicht negativ sein');
const id = z.number().int().positive();
const isoDateTime = z.iso.datetime({ offset: true, error: 'Ungültiger Zeitpunkt' });
export const isoDate = z.iso.date({ error: 'Ungültiges Datum (JJJJ-MM-TT)' });
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Höchstens ${max} Zeichen`)
    .nullish()
    .transform((v) => (v ? v : null));
const reqText = (label: string, max = 100) =>
  z
    .string({ error: `${label} fehlt` })
    .trim()
    .min(1, `${label} fehlt`)
    .max(max, `${label}: höchstens ${max} Zeichen`);

export type DataStatus = 'complete' | 'incomplete' | 'manual';
export type Source = 'manual' | 'import';

// ------------------------------------------------------------------ Stammdaten

export type PlatformKind = (typeof PLATFORM_KINDS)[number];

export interface Platform {
  id: number;
  name: string;
  kind: PlatformKind;
  isActive: boolean;
  notes: string | null;
  usageCount: number;
}
export interface Variant {
  id: number;
  code: string;
  name: string;
}
export interface GameFormat {
  id: number;
  code: string;
  name: string;
  category: 'cash' | 'tournament';
}

export const platformInputSchema = z.object({
  name: reqText('Name', 60),
  kind: z.enum(PLATFORM_KINDS, { error: 'Art wählen' }),
  isActive: z.boolean().default(true),
  notes: optText(1000),
});
export type PlatformInput = z.input<typeof platformInputSchema>;

export interface Catalog {
  platforms: Platform[];
  variants: Variant[];
  formats: GameFormat[];
  accounts: AccountRef[];
  timezone: string;
}
export interface AccountRef {
  id: number;
  name: string;
  platformId: number | null;
  isArchived: boolean;
}

// ------------------------------------------------------------------ Bankroll

export const MANUAL_TX_KINDS = ['deposit', 'withdrawal', 'bonus', 'rake', 'other_fee', 'correction'] as const;
export type ManualTxKind = (typeof MANUAL_TX_KINDS)[number];
export type TxOrigin = 'manual' | 'derived' | 'reconciliation' | 'import';

export const TX_KIND_LABEL: Record<string, string> = {
  deposit: 'Einzahlung',
  withdrawal: 'Auszahlung',
  transfer_out: 'Transfer (ausgehend)',
  transfer_in: 'Transfer (eingehend)',
  poker_result: 'Pokerergebnis',
  rake: 'Rake/Gebühr',
  tournament_fee: 'Turniergebühr',
  other_fee: 'Sonstige Gebühr',
  bonus: 'Bonus/Rakeback',
  correction: 'Korrektur',
};

export interface Account {
  id: number;
  name: string;
  platformId: number | null;
  platformName: string | null;
  openingBalanceCents: number;
  openingDate: string;
  isArchived: boolean;
  notes: string | null;
  summary: LedgerSummary;
  lastReconciliation: { observedAt: string; observedBalanceCents: number; differenceCents: number } | null;
  threshold: number | null;
}

export const accountInputSchema = z.object({
  name: reqText('Name', 60),
  platformId: id.nullish().transform((v) => v ?? null),
  openingBalanceCents: cents.default(0),
  openingDate: isoDate,
  isArchived: z.boolean().default(false),
  notes: optText(1000),
});
export type AccountInput = z.input<typeof accountInputSchema>;

export interface BankrollWarning {
  scope: 'total' | 'account';
  accountId: number | null;
  name: string;
  balanceCents: number;
  thresholdCents: number;
}

export interface BankrollOverview {
  total: LedgerSummary;
  accounts: Account[];
  warnings: BankrollWarning[];
  totalThresholdCents: number | null;
}

export interface Transaction {
  id: number;
  accountId: number;
  accountName: string;
  occurredAt: string;
  kind: string;
  amountCents: number;
  description: string | null;
  origin: TxOrigin;
  transferGroupId: string | null;
  counterAccountName: string | null;
  gameSessionId: number | null;
  tournamentEntryId: number | null;
  parentSessionId: number | null;
  correctionReason: string | null;
  /** Kontostand nach dieser Buchung (nur bei Filter auf genau ein Konto) */
  runningBalanceCents: number | null;
}
export interface TransactionPage {
  items: Transaction[];
  total: number;
}

export const transactionQuerySchema = z.object({
  accountId: z.coerce.number().int().positive().optional(),
  kind: z.string().max(20).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

export const transactionInputSchema = z
  .object({
    accountId: id,
    kind: z.enum(MANUAL_TX_KINDS, { error: 'Buchungsart wählen' }),
    /** Bei Korrekturen mit Vorzeichen, sonst als positiver Betrag (Vorzeichen ergibt sich aus der Art) */
    amountCents: cents.refine((v) => v !== 0, 'Betrag darf nicht 0 sein'),
    occurredAt: isoDateTime,
    description: optText(200),
    correctionReason: optText(500),
  })
  .superRefine((v, ctx) => {
    if (v.kind !== 'correction' && v.amountCents < 0)
      ctx.addIssue({ code: 'custom', path: ['amountCents'], message: 'Betrag positiv eingeben' });
    if (v.kind === 'correction' && !v.correctionReason)
      ctx.addIssue({
        code: 'custom',
        path: ['correctionReason'],
        message: 'Korrekturen brauchen eine Begründung',
      });
  });
export type TransactionInput = z.input<typeof transactionInputSchema>;

export const transferInputSchema = z
  .object({
    fromAccountId: id,
    toAccountId: id,
    amountCents: positiveCents,
    feeCents: nonNegCents.default(0),
    occurredAt: isoDateTime,
    description: optText(200),
  })
  .refine((v) => v.fromAccountId !== v.toAccountId, {
    path: ['toAccountId'],
    message: 'Quelle und Ziel müssen verschieden sein',
  });
export type TransferInput = z.input<typeof transferInputSchema>;

export const reconcileInputSchema = z
  .object({
    observedBalanceCents: cents,
    observedAt: isoDateTime,
    bookCorrection: z.boolean().default(false),
    reason: optText(500),
    note: optText(500),
  })
  .refine((v) => !v.bookCorrection || !!v.reason, {
    path: ['reason'],
    message: 'Für eine Korrekturbuchung ist eine Begründung nötig',
  });
export type ReconcileInput = z.input<typeof reconcileInputSchema>;
export interface ReconcileResult {
  computedBalanceCents: number;
  observedBalanceCents: number;
  differenceCents: number;
  correctionTxId: number | null;
}

export const thresholdsInputSchema = z.object({
  total: nonNegCents.nullable(),
  accounts: z.array(z.object({ accountId: id, minBalanceCents: nonNegCents })).max(100),
});
export type ThresholdsInput = z.input<typeof thresholdsInputSchema>;

export interface BalancePoint {
  date: string;
  balanceCents: number;
  cashflowCents: number;
  netPokerCents: number;
}

// ------------------------------------------------------------------ Sessions

export const parentSessionInputSchema = z.object({
  sessionDate: isoDate,
  title: optText(100),
  notes: optText(4000),
});
export type ParentSessionInput = z.input<typeof parentSessionInputSchema>;

const parentRef = {
  parentSessionId: id.nullish().transform((v) => v ?? null),
  newParent: parentSessionInputSchema.nullish().transform((v) => v ?? null),
};
function checkParent(v: { parentSessionId: number | null; newParent: unknown }, ctx: z.RefinementCtx): void {
  if (!v.parentSessionId && !v.newParent)
    ctx.addIssue({ code: 'custom', path: ['parentSessionId'], message: 'Session wählen oder neu anlegen' });
}

const timing = {
  startedAt: isoDateTime.nullish().transform((v) => v ?? null),
  endedAt: isoDateTime.nullish().transform((v) => v ?? null),
  durationMinutes: z
    .number()
    .int()
    .min(0)
    .max(7 * 24 * 60)
    .nullish()
    .transform((v) => v ?? null),
  handsCount: z
    .number()
    .int()
    .min(0)
    .max(10_000_000)
    .nullish()
    .transform((v) => v ?? null),
};

function checkTiming(v: { startedAt: string | null; endedAt: string | null }, ctx: z.RefinementCtx): void {
  if (v.startedAt && v.endedAt && Date.parse(v.endedAt) < Date.parse(v.startedAt))
    ctx.addIssue({ code: 'custom', path: ['endedAt'], message: 'Ende liegt vor dem Start' });
}

export const MOVEMENT_KINDS = ['buyin', 'rebuy', 'topup', 'cashout'] as const;

const cashGameBase = z.object({
  accountId: id,
  platformId: id,
  variantId: id,
  smallBlindCents: positiveCents,
  bigBlindCents: positiveCents,
  anteCents: nonNegCents.default(0),
  tableSize: z
    .number()
    .int()
    .min(2)
    .max(10)
    .nullish()
    .transform((v) => v ?? null),
  tableName: optText(100),
  ...timing,
  movements: z
    .array(z.object({ kind: z.enum(MOVEMENT_KINDS), amountCents: nonNegCents }))
    .max(200)
    .superRefine((ms, ctx) => {
      ms.forEach((m, i) => {
        if (m.kind !== 'cashout' && m.amountCents === 0)
          ctx.addIssue({
            code: 'custom',
            path: [i, 'amountCents'],
            message: 'Betrag muss größer als 0 sein',
          });
      });
    }),
  feesChargedCents: nonNegCents.default(0),
  rakeAttributedCents: nonNegCents.nullish().transform((v) => v ?? null),
  notes: optText(4000),
});

export const cashGameCreateSchema = cashGameBase.extend(parentRef).superRefine((v, ctx) => {
  checkParent(v, ctx);
  checkTiming(v, ctx);
  if (v.bigBlindCents < v.smallBlindCents)
    ctx.addIssue({ code: 'custom', path: ['bigBlindCents'], message: 'Big Blind kleiner als Small Blind' });
});
export type CashGameCreateInput = z.input<typeof cashGameCreateSchema>;

export const cashGameUpdateSchema = cashGameBase
  .extend({ version: z.number().int().positive(), parentSessionId: id })
  .superRefine((v, ctx) => {
    checkTiming(v, ctx);
    if (v.bigBlindCents < v.smallBlindCents)
      ctx.addIssue({ code: 'custom', path: ['bigBlindCents'], message: 'Big Blind kleiner als Small Blind' });
  });
export type CashGameUpdateInput = z.input<typeof cashGameUpdateSchema>;

export interface CashGame {
  id: number;
  type: 'cash';
  parentSessionId: number;
  sessionDate: string;
  accountId: number;
  platformId: number;
  platformName: string;
  platformKind: PlatformKind;
  variantId: number;
  variantCode: string;
  smallBlindCents: number;
  bigBlindCents: number;
  anteCents: number;
  limitLabel: string;
  tableSize: number | null;
  tableName: string | null;
  startedAt: string | null;
  endedAt: string | null;
  durationMinutes: number | null;
  handsCount: number | null;
  movements: { kind: (typeof MOVEMENT_KINDS)[number]; amountCents: number }[];
  investedCents: number;
  cashedOutCents: number | null;
  resultCents: number | null;
  feesChargedCents: number;
  rakeAttributedCents: number | null;
  netCents: number | null;
  dataStatus: DataStatus;
  incompleteReason: string | null;
  source: Source;
  manuallyEdited: boolean;
  notes: string | null;
  version: number;
}

export const ENTRY_STATUSES = ['registered', 'running', 'finished', 'cancelled'] as const;
export const ENTRY_STATUS_LABEL: Record<(typeof ENTRY_STATUSES)[number], string> = {
  registered: 'Angemeldet',
  running: 'Läuft',
  finished: 'Beendet',
  cancelled: 'Storniert',
};

const tournamentDefSchema = z
  .object({
    name: reqText('Turniername', 150),
    variantId: id,
    formatId: id,
    buyinCents: nonNegCents,
    feeCents: nonNegCents,
    bountyPartCents: nonNegCents.default(0),
    tableSize: z
      .number()
      .int()
      .min(2)
      .max(10)
      .nullish()
      .transform((v) => v ?? null),
    isKnockout: z.boolean().default(false),
    startsAt: isoDateTime.nullish().transform((v) => v ?? null),
    entrants: z
      .number()
      .int()
      .positive()
      .nullish()
      .transform((v) => v ?? null),
    paidPlaces: z
      .number()
      .int()
      .min(0)
      .nullish()
      .transform((v) => v ?? null),
    guaranteeCents: nonNegCents.nullish().transform((v) => v ?? null),
    platformTournamentId: optText(64),
  })
  .refine((v) => v.bountyPartCents <= v.buyinCents, {
    path: ['bountyPartCents'],
    message: 'Bounty-Anteil größer als Buy-in',
  });

const entryBase = z.object({
  accountId: id,
  platformId: id,
  tournament: tournamentDefSchema,
  status: z.enum(ENTRY_STATUSES),
  ...timing,
  finishPosition: z
    .number()
    .int()
    .positive()
    .nullish()
    .transform((v) => v ?? null),
  /** null = automatisch (Preisgeld > 0) */
  isItm: z
    .boolean()
    .nullish()
    .transform((v) => v ?? null),
  spinMultiplier: z
    .number()
    .positive()
    .max(1_000_000)
    .nullish()
    .transform((v) => v ?? null),
  reentries: z.number().int().min(0).max(100).default(0),
  rebuys: z.number().int().min(0).max(100).default(0),
  rebuyCostCents: nonNegCents.default(0),
  rebuyFeeCents: nonNegCents.default(0),
  addons: z.number().int().min(0).max(10).default(0),
  addonCostCents: nonNegCents.default(0),
  addonFeeCents: nonNegCents.default(0),
  prizeCents: nonNegCents.default(0),
  bountyCents: nonNegCents.default(0),
  notes: optText(4000),
});

function checkEntry(v: z.infer<typeof entryBase>, ctx: z.RefinementCtx): void {
  checkTiming(v, ctx);
  if (v.status !== 'finished' && (v.prizeCents > 0 || v.bountyCents > 0 || v.finishPosition))
    ctx.addIssue({
      code: 'custom',
      path: ['status'],
      message: 'Preisgeld, Bounties und Platzierung nur bei beendeten Turnieren',
    });
  if (v.finishPosition && v.tournament.entrants && v.finishPosition > v.tournament.entrants)
    ctx.addIssue({ code: 'custom', path: ['finishPosition'], message: 'Platz größer als Teilnehmerzahl' });
}

export const tournamentEntryCreateSchema = entryBase.extend(parentRef).superRefine((v, ctx) => {
  checkParent(v, ctx);
  checkEntry(v, ctx);
});
export type TournamentEntryCreateInput = z.input<typeof tournamentEntryCreateSchema>;
export const tournamentEntryUpdateSchema = entryBase
  .extend({ version: z.number().int().positive(), parentSessionId: id })
  .superRefine(checkEntry);
export type TournamentEntryUpdateInput = z.input<typeof tournamentEntryUpdateSchema>;

export interface TournamentEntry {
  id: number;
  type: 'tournament';
  parentSessionId: number;
  sessionDate: string;
  accountId: number;
  platformId: number;
  platformName: string;
  platformKind: PlatformKind;
  tournamentId: number;
  tournament: z.output<typeof tournamentDefSchema> & { variantCode: string; formatCode: string };
  status: (typeof ENTRY_STATUSES)[number];
  startedAt: string | null;
  endedAt: string | null;
  durationMinutes: number | null;
  handsCount: number | null;
  finishPosition: number | null;
  isItm: boolean;
  spinMultiplier: number | null;
  reentries: number;
  rebuys: number;
  rebuyCostCents: number;
  rebuyFeeCents: number;
  addons: number;
  addonCostCents: number;
  addonFeeCents: number;
  prizeCents: number;
  bountyCents: number;
  stakeCents: number;
  feesCents: number;
  investmentCents: number;
  returnCents: number;
  netCents: number | null;
  dataStatus: DataStatus;
  incompleteReason: string | null;
  source: Source;
  manuallyEdited: boolean;
  notes: string | null;
  version: number;
}

export type Game = CashGame | TournamentEntry;

export interface ParentSessionSummary {
  id: number;
  sessionDate: string;
  title: string | null;
  notes: string | null;
  cashCount: number;
  tournamentCount: number;
  incompleteCount: number;
  runningCount: number;
  netCents: number;
  feesCents: number;
  minutes: number;
  platforms: string[];
  labels: string[];
}
export interface ParentSessionDetail extends ParentSessionSummary {
  games: Game[];
}
export interface SessionPage {
  items: ParentSessionSummary[];
  total: number;
}

export interface AuditEntry {
  id: number;
  action: 'create' | 'update' | 'delete' | 'restore';
  changedAt: string;
  actor: 'user' | 'import' | 'system';
  diff: Record<string, { from: unknown; to: unknown }>;
  reason: string | null;
}

// ------------------------------------------------------------------ Statistik / Filter

export const statsFilterSchema = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  type: z.enum(['cash', 'tournament']).optional(),
  platformIds: z
    .string()
    .regex(/^\d+(,\d+)*$/)
    .optional(),
  accountIds: z
    .string()
    .regex(/^\d+(,\d+)*$/)
    .optional(),
  variants: z
    .string()
    .regex(/^[A-Z0-9]+(,[A-Z0-9]+)*$/)
    .optional(),
  formats: z
    .string()
    .regex(/^[A-Z0-9]+(,[A-Z0-9]+)*$/)
    .optional(),
  limits: z.string().max(500).optional(),
  tableSizes: z
    .string()
    .regex(/^\d+(,\d+)*$/)
    .optional(),
  bucket: z.enum(['day', 'week', 'month', 'year']).default('month'),
});
export type StatsFilter = z.input<typeof statsFilterSchema>;

export interface StatsResponse {
  filter: StatsFilter;
  overview: OverviewStats;
  cash: CashStats;
  tournaments: TournamentStats;
  timeline: TimelinePoint[];
  bucket: Bucket;
  /** verfügbare Filterwerte im gesamten Datenbestand */
  options: { limits: string[]; tableSizes: number[] };
}

// ------------------------------------------------------------------ Ziele

export const GOAL_TYPES = [
  'play_time_minutes',
  'hands_played',
  'sessions_played',
  'tournaments_played',
  'net_profit_cents',
  'custom',
] as const;
export type GoalType = (typeof GOAL_TYPES)[number];
export const GOAL_TYPE_LABEL: Record<GoalType, string> = {
  play_time_minutes: 'Spielzeit',
  hands_played: 'Gespielte Hände',
  sessions_played: 'Cashgame-Sessions',
  tournaments_played: 'Gespielte Turniere',
  net_profit_cents: 'Nettogewinn',
  custom: 'Eigenes Ziel (manuell)',
};

export const goalInputSchema = z
  .object({
    title: reqText('Titel', 100),
    goalType: z.enum(GOAL_TYPES),
    periodStartDate: isoDate,
    periodEndDate: isoDate,
    targetValue: z.number().int().positive('Zielwert muss größer als 0 sein').max(MAX_CENTS),
    unitLabel: optText(30),
    filter: z
      .object({ type: z.enum(['cash', 'tournament']).optional(), platformIds: z.array(id).optional() })
      .nullish()
      .transform((v) => v ?? null),
    isArchived: z.boolean().default(false),
  })
  .refine((v) => v.periodEndDate >= v.periodStartDate, {
    path: ['periodEndDate'],
    message: 'Ende liegt vor dem Beginn',
  });
export type GoalInput = z.input<typeof goalInputSchema>;

export const goalProgressInputSchema = z.object({
  valueDelta: z
    .number()
    .int()
    .refine((v) => v !== 0, 'Wert darf nicht 0 sein'),
  recordedAt: isoDateTime,
  note: optText(200),
});

export interface Goal {
  id: number;
  title: string;
  goalType: GoalType;
  periodStartDate: string;
  periodEndDate: string;
  targetValue: number;
  unitLabel: string | null;
  filter: { type?: 'cash' | 'tournament'; platformIds?: number[] } | null;
  isArchived: boolean;
  currentValue: number;
  percent: number;
  /** Anteil der verstrichenen Zeit in Prozent */
  timePercent: number;
  state: 'reached' | 'on_track' | 'behind' | 'expired' | 'upcoming';
  progress: { id: number; recordedAt: string; valueDelta: number; note: string | null }[];
}

// ------------------------------------------------------------------ Dashboard

export interface Dashboard {
  bankroll: BankrollOverview;
  month: OverviewStats;
  year: OverviewStats;
  all: OverviewStats;
  timeline: TimelinePoint[];
  recentSessions: ParentSessionSummary[];
  goals: Goal[];
  openImportErrors: number;
  pendingConflicts: number;
  lastBackup: { finishedAt: string; status: string } | null;
}

// ------------------------------------------------------------------ Import

export type ImportFileStatus =
  'received' | 'stored_only' | 'parsed' | 'partially_parsed' | 'failed' | 'superseded';
export const IMPORT_STATUS_LABEL: Record<ImportFileStatus, string> = {
  received: 'empfangen',
  stored_only: 'nur gespeichert',
  parsed: 'importiert',
  partially_parsed: 'teilweise importiert',
  failed: 'fehlgeschlagen',
  superseded: 'ersetzt',
};

export interface ImportStats {
  rows: number;
  created: number;
  updated: number;
  unchanged: number;
  conflicts: number;
  errors: number;
}

export interface ImportFile {
  id: number;
  originalName: string;
  clientPath: string | null;
  sizeBytes: number;
  sha256: string;
  detectedType: string | null;
  adapterKey: string | null;
  status: ImportFileStatus;
  channel: 'upload' | 'agent' | 'paste' | 'reprocess';
  receivedAt: string;
  processedAt: string | null;
  stats: ImportStats | null;
  openErrors: number;
  message: string | null;
}

export interface ImportResult {
  file: ImportFile;
  duplicate: boolean;
}

export interface ImportError {
  id: number;
  importFileId: number | null;
  fileName: string | null;
  occurredAt: string;
  stage: string;
  code: string;
  message: string;
  row: number | null;
  rawRow: Record<string, string> | null;
  retryCount: number;
  resolvedAt: string | null;
  resolution: string | null;
}

export interface ImportConflict {
  id: number;
  entityType: 'game_session' | 'tournament_entry' | 'bankroll_transaction';
  entityId: number;
  parentSessionId: number | null;
  naturalKey: string;
  fileName: string;
  importedAt: string;
  updatedAt: string;
  /** Aktueller (manuell bearbeiteter) Stand und neuer Importstand, jeweils als Vorlagen-Zeile */
  current: Record<string, string>;
  incoming: Record<string, string>;
  /** Spaltenüberschriften je Schlüssel */
  headers: Record<string, string>;
  label: string;
}

export const pasteInputSchema = z.object({
  text: z.string().min(1, 'Text fehlt').max(5_000_000, 'Text ist zu lang'),
  name: optText(120),
});

export const conflictResolutionSchema = z.object({ action: z.enum(['keep_manual', 'accept_import']) });

// ------------------------------------------------------------------ Geräte-Tokens (Windows-Agent)

export const TOKEN_SCOPES = ['agent_upload', 'backup_pull'] as const;
export const tokenInputSchema = z.object({
  name: reqText('Name', 60),
  scopes: z.array(z.enum(TOKEN_SCOPES)).min(1, 'Mindestens eine Berechtigung wählen'),
});
export interface ApiToken {
  id: number;
  name: string;
  prefix: string;
  scopes: (typeof TOKEN_SCOPES)[number][];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}
export interface NewApiToken extends ApiToken {
  /** Nur einmal sichtbar */
  token: string;
}

// ------------------------------------------------------------------ Backup

export type BackupTrigger = 'scheduled' | 'manual' | 'pre_restore' | 'pre_migration' | 'uploaded';
export const BACKUP_TRIGGER_LABEL: Record<BackupTrigger, string> = {
  scheduled: 'täglich',
  manual: 'manuell',
  pre_restore: 'vor Wiederherstellung',
  pre_migration: 'vor Update',
  uploaded: 'hochgeladen',
};

export interface BackupInfo {
  id: number;
  trigger: BackupTrigger;
  status: 'running' | 'ok' | 'failed';
  startedAt: string;
  finishedAt: string | null;
  fileName: string | null;
  sizeBytes: number | null;
  sha256: string | null;
  verifiedAt: string | null;
  pickedUpAt: string | null;
  errorMessage: string | null;
}

export const backupSettingsSchema = z.object({
  dailyTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Uhrzeit im Format HH:MM'),
  retentionDays: z.coerce.number().int().min(7, 'Mindestens 7 Tage').max(365, 'Höchstens 365 Tage'),
});
export type BackupSettings = z.infer<typeof backupSettingsSchema>;

export interface BackupOverview {
  items: BackupInfo[];
  settings: BackupSettings;
  busy: boolean;
  nextRunAt: string | null;
  totalBytes: number;
  /** Ordner für die Notfall-Wiederherstellung beim Start (im Add-on: /addon_configs/…/restore) */
  restoreDirHint: string;
  lastRestore: { at: string; source: string; backupCreatedAt: string } | null;
}

export const restoreConfirmSchema = z.object({
  confirm: z.literal('WIEDERHERSTELLEN', { error: 'Bitte zur Bestätigung WIEDERHERSTELLEN eingeben' }),
});

export interface RestoreResult {
  restoredFrom: string;
  backupCreatedAt: string;
  preRestoreBackup: string;
  schemaVersionBefore: number;
  importOriginals: number;
}
