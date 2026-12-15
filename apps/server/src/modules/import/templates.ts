/**
 * Eigene, dokumentierte Import-Vorlagen der App (keine Plattformformate!).
 * Spaltennamen deutsch, Trennzeichen Semikolon, Beträge in Euro mit Komma.
 * Beschreibung für Nutzer: docs/import-vorlagen.md
 */
import { addDays, zonedMidnightUtc } from '@poker/shared/domain';

export type TemplateKey = 'cashgames' | 'turniere' | 'buchungen';

interface Column {
  key: string;
  header: string;
  aliases?: string[];
  required?: boolean;
}

export interface TemplateDef {
  key: TemplateKey;
  adapterKey: string;
  title: string;
  columns: Column[];
  example: Record<string, string>[];
}

const C = (key: string, header: string, required = false, aliases: string[] = []): Column => ({
  key,
  header,
  required,
  aliases,
});

export const TEMPLATES: TemplateDef[] = [
  {
    key: 'cashgames',
    adapterKey: 'vorlage_cashgames',
    title: 'Cashgames',
    columns: [
      C('date', 'Datum', true),
      C('account', 'Konto', true),
      C('platform', 'Plattform'),
      C('variant', 'Variante'),
      C('sb', 'Small Blind', true, ['SB']),
      C('bb', 'Big Blind', true, ['BB']),
      C('buyin', 'Buy-in', false, ['Buyin', 'Einsatz']),
      C('cashout', 'Cashout', false, ['Auszahlung Tisch', 'Endstand']),
      C('start', 'Start'),
      C('end', 'Ende'),
      C('duration', 'Dauer (Min)', false, ['Dauer', 'Minuten']),
      C('hands', 'Hände', false, ['Haende', 'Hands']),
      C('tableSize', 'Tischgröße', false, ['Tischgroesse', 'Spieler']),
      C('fee', 'Gebühr', false, ['Gebuehr', 'Time Charge']),
      C('rake', 'Rake'),
      C('notes', 'Notiz', false, ['Notizen', 'Bemerkung']),
      C('id', 'ID', false, ['Externe ID']),
    ],
    example: [
      {
        date: '20.11.2026',
        account: 'bwin',
        platform: 'bwin',
        variant: 'NLH',
        sb: '0,05',
        bb: '0,10',
        buyin: '10,00',
        cashout: '15,50',
        start: '19:00',
        end: '21:15',
        hands: '310',
        tableSize: '6',
        rake: '0,85',
        id: 'C-2026-0001',
      },
    ],
  },
  {
    key: 'turniere',
    adapterKey: 'vorlage_turniere',
    title: 'Turniere',
    columns: [
      C('date', 'Datum', true),
      C('account', 'Konto', true),
      C('platform', 'Plattform'),
      C('format', 'Format', true, ['Typ']),
      C('variant', 'Variante'),
      C('name', 'Name', true, ['Turnier', 'Turniername']),
      C('buyin', 'Buy-in', true, ['Buyin']),
      C('fee', 'Gebühr', false, ['Gebuehr', 'Fee']),
      C('reentries', 'Re-Entries', false, ['Reentries', 'Re-Entry']),
      C('status', 'Status'),
      C('position', 'Platz', false, ['Platzierung']),
      C('entrants', 'Teilnehmer', false, ['Spieler']),
      C('prize', 'Preisgeld', false, ['Gewinn']),
      C('bounty', 'Bounties', false, ['Bounty']),
      C('multiplier', 'Multiplikator', false, ['Spin-Multiplikator']),
      C('start', 'Start'),
      C('end', 'Ende'),
      C('duration', 'Dauer (Min)', false, ['Dauer', 'Minuten']),
      C('notes', 'Notiz', false, ['Notizen', 'Bemerkung']),
      C('id', 'ID', false, ['Externe ID', 'Turnier-ID']),
    ],
    example: [
      {
        date: '21.11.2026',
        account: 'bwin',
        format: 'MTT',
        variant: 'NLH',
        name: 'Sunday Special',
        buyin: '10,00',
        fee: '1,00',
        reentries: '1',
        status: 'beendet',
        position: '12',
        entrants: '500',
        prize: '40,00',
        start: '18:00',
        end: '22:30',
        id: 'T-123456',
      },
    ],
  },
  {
    key: 'buchungen',
    adapterKey: 'vorlage_buchungen',
    title: 'Buchungen',
    columns: [
      C('date', 'Datum', true),
      C('account', 'Konto', true),
      C('kind', 'Art', true, ['Buchungsart', 'Typ']),
      C('amount', 'Betrag', true),
      C('description', 'Beschreibung', false, ['Text']),
      C('reason', 'Grund', false, ['Begründung']),
      C('id', 'ID', false, ['Externe ID']),
    ],
    example: [
      {
        date: '02.11.2026 10:00',
        account: 'bwin',
        kind: 'Einzahlung',
        amount: '50,00',
        description: 'Überweisung',
        id: 'B-1',
      },
      {
        date: '30.11.2026',
        account: 'bwin',
        kind: 'Bonus',
        amount: '3,20',
        description: 'Rakeback November',
        id: 'B-2',
      },
    ],
  },
];

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]/g, '');

/** Ordnet die Kopfzeile einer Vorlage zu: Spaltenindex je Schlüssel, oder null wenn keine Vorlage passt. */
export function detectTemplate(header: string[]): { def: TemplateDef; index: Map<string, number> } | null {
  const h = header.map(norm);
  let best: { def: TemplateDef; index: Map<string, number>; score: number } | null = null;
  for (const def of TEMPLATES) {
    const index = new Map<string, number>();
    for (const col of def.columns) {
      const names = [col.header, ...(col.aliases ?? [])].map(norm);
      const i = h.findIndex((x) => names.includes(x));
      if (i >= 0) index.set(col.key, i);
    }
    const requiredOk = def.columns.filter((c) => c.required).every((c) => index.has(c.key));
    if (!requiredOk) continue;
    const score = index.size;
    if (!best || score > best.score) best = { def, index, score };
  }
  return best ? { def: best.def, index: best.index } : null;
}

export function templateCsv(def: TemplateDef): string {
  const esc = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = [def.columns.map((c) => c.header).join(';')];
  for (const ex of def.example) lines.push(def.columns.map((c) => esc(ex[c.key] ?? '')).join(';'));
  return '﻿' + lines.join('\r\n') + '\r\n';
}

// ------------------------------------------------------------------ Werte-Parser

export class RowError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function parseAmount(raw: string, label: string, opts: { allowNegative?: boolean } = {}): number {
  let s = raw.trim().replace(/\s|€|EUR/gi, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (!/^-?\d+\.\d{1,2}$/.test(s)) s = s.replace(/\./g, '');
  if (!/^-?\d+(\.\d{1,2})?$/.test(s))
    throw new RowError('INVALID_AMOUNT', `${label}: „${raw}“ ist kein gültiger Betrag`);
  const cents = Math.round(Number(s) * 100);
  if (cents < 0 && !opts.allowNegative)
    throw new RowError('INVALID_AMOUNT', `${label}: negativer Betrag nicht erlaubt`);
  return cents;
}

export function parseIntField(raw: string, label: string): number {
  const s = raw.trim().replace(/\./g, '');
  if (!/^\d+$/.test(s)) throw new RowError('INVALID_NUMBER', `${label}: „${raw}“ ist keine ganze Zahl`);
  return Number(s);
}

/** Datum 'TT.MM.JJJJ', 'TT.MM.JJ' oder 'JJJJ-MM-TT' (optional mit Uhrzeit) → { date, time } */
export function parseDateTime(raw: string, label: string): { date: string; time: string | null } {
  const s = raw.trim();
  let m = /^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})(?:[ T,]+(\d{1,2}):(\d{2})(?::\d{2})?)?$/.exec(s);
  let date: string | null = null;
  let time: string | null = null;
  if (m) {
    const year = m[3]!.length === 2 ? `20${m[3]}` : m[3]!;
    date = `${year}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
    if (m[4]) time = `${m[4].padStart(2, '0')}:${m[5]}`;
  } else if ((m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?$/.exec(s))) {
    date = `${m[1]}-${m[2]}-${m[3]}`;
    if (m[4]) time = `${m[4].padStart(2, '0')}:${m[5]}`;
  }
  if (
    !date ||
    Number.isNaN(Date.parse(`${date}T00:00:00Z`)) ||
    new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date
  )
    throw new RowError('INVALID_DATE', `${label}: „${raw}“ ist kein gültiges Datum (TT.MM.JJJJ)`);
  if (time) {
    const [hh, mm] = time.split(':').map(Number);
    if (hh! > 23 || mm! > 59) throw new RowError('INVALID_TIME', `${label}: ungültige Uhrzeit`);
  }
  return { date, time };
}

/** Lokales Datum + 'HH:MM' → ISO (UTC) */
export function localIso(date: string, time: string, tz: string): string {
  const [hh, mm] = time.split(':').map(Number);
  // Hinweis: nur in der Umstellungsnacht (02–03 Uhr) kann die Zeit um eine Stunde abweichen
  return new Date(zonedMidnightUtc(date, tz) + (hh! * 60 + mm!) * 60_000).toISOString();
}

/** Start-/Endzeit: 'HH:MM' (am Datum der Zeile) oder vollständiges Datum mit Uhrzeit. Ende vor Start → Folgetag. */
export function parseTimes(
  date: string,
  startRaw: string,
  endRaw: string,
  tz: string,
): { startedAt: string | null; endedAt: string | null } {
  const one = (raw: string, label: string): string | null => {
    if (!raw.trim()) return null;
    if (/^\d{1,2}:\d{2}$/.test(raw.trim())) {
      const [h, m] = raw.trim().split(':').map(Number);
      if (h! > 23 || m! > 59) throw new RowError('INVALID_TIME', `${label}: ungültige Uhrzeit`);
      return localIso(date, raw.trim().padStart(5, '0'), tz);
    }
    const dt = parseDateTime(raw, label);
    if (!dt.time) throw new RowError('INVALID_TIME', `${label}: Uhrzeit fehlt`);
    return localIso(dt.date, dt.time, tz);
  };
  const startedAt = one(startRaw, 'Start');
  let endedAt = one(endRaw, 'Ende');
  if (startedAt && endedAt && endedAt < startedAt && /^\d{1,2}:\d{2}$/.test(endRaw.trim())) {
    endedAt = localIso(addDays(date, 1), endRaw.trim().padStart(5, '0'), tz);
  }
  return { startedAt, endedAt };
}

const KIND_ALIASES: Record<string, 'deposit' | 'withdrawal' | 'bonus' | 'rake' | 'other_fee' | 'correction'> =
  {
    einzahlung: 'deposit',
    deposit: 'deposit',
    auszahlung: 'withdrawal',
    withdrawal: 'withdrawal',
    bonus: 'bonus',
    rakeback: 'bonus',
    rake: 'rake',
    gebuehr: 'other_fee',
    gebuhr: 'other_fee',
    fee: 'other_fee',
    korrektur: 'correction',
    correction: 'correction',
  };
export function parseKind(raw: string) {
  const k = KIND_ALIASES[norm(raw)];
  if (!k)
    throw new RowError(
      'INVALID_KIND',
      `Art „${raw}“ unbekannt (erlaubt: Einzahlung, Auszahlung, Bonus, Rake, Gebühr, Korrektur)`,
    );
  return k;
}

const STATUS_ALIASES: Record<string, 'registered' | 'running' | 'finished' | 'cancelled'> = {
  beendet: 'finished',
  finished: 'finished',
  fertig: 'finished',
  laeuft: 'running',
  running: 'running',
  angemeldet: 'registered',
  registered: 'registered',
  storniert: 'cancelled',
  cancelled: 'cancelled',
  abgesagt: 'cancelled',
};
export function parseStatus(raw: string) {
  if (!raw.trim()) return 'finished' as const;
  const s = STATUS_ALIASES[norm(raw)];
  if (!s)
    throw new RowError('INVALID_STATUS', `Status „${raw}“ unbekannt (beendet, läuft, angemeldet, storniert)`);
  return s;
}

export { norm as normalizeName };
