/**
 * Datenexport als Excel-Arbeitsmappe (M14). Beträge als Zahlen in Euro (nicht als Text),
 * damit in Excel direkt gerechnet werden kann. Die Datei dient der Auswertung und Archivierung;
 * zum Wiederherstellen ist das Backup gedacht.
 */
import ExcelJS from 'exceljs';
import {
  ENTRY_STATUS_LABEL,
  TX_KIND_LABEL,
  type CashGame,
  type TournamentEntry,
  type Transaction,
} from '@poker/shared';
import { addDays, overview, zonedMidnightUtc } from '@poker/shared/domain';
import { z } from 'zod';
import type { Db } from '../../db/connection.js';
import { parseInput } from '../../lib/errors.js';
import type { BankrollService } from '../bankroll/service.js';
import type { SessionService } from '../sessions/service.js';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const exportQuerySchema = z.object({ from: isoDate.optional(), to: isoDate.optional() });

const EURO = '#,##0.00 "€";[Red]-#,##0.00 "€"';
const ORIGIN_LABEL: Record<string, string> = {
  manual: 'manuell',
  derived: 'aus Session',
  reconciliation: 'Kontoabgleich',
  import: 'Import',
};

const eur = (c: number | null | undefined) => (c === null || c === undefined ? null : c / 100);

export class ExportService {
  constructor(
    private readonly db: Db,
    private readonly bankroll: BankrollService,
    private readonly sessions: SessionService,
    private readonly opts: { timezone: string; now: () => string; appVersion: string },
  ) {}

  private localDateTime(iso: string | null): Date | null {
    if (!iso) return null;
    // Excel kennt keine Zeitzonen: lokale Wanduhrzeit als „UTC“-Datum ablegen
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-CA', {
        timeZone: this.opts.timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      })
        .formatToParts(new Date(iso))
        .map((x) => [x.type, x.value]),
    );
    return new Date(Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!));
  }

  private importIds(entityType: string): Map<number, string> {
    const rows = this.db
      .prepare(
        "SELECT entity_id, natural_key FROM import_records WHERE entity_type = ? AND natural_key LIKE 'id:%'",
      )
      .all(entityType) as { entity_id: number; natural_key: string }[];
    return new Map(rows.map((r) => [r.entity_id, r.natural_key.slice(3)]));
  }

  fileName(raw: unknown): string {
    const q = parseInput(exportQuerySchema, raw);
    const today = this.localDateTime(this.opts.now())!.toISOString().slice(0, 10);
    const range = q.from || q.to ? `_${q.from ?? 'anfang'}_bis_${q.to ?? today}` : '';
    return `pokertracker-export-${today}${range}.xlsx`;
  }

  async workbook(raw: unknown): Promise<Buffer> {
    const q = parseInput(exportQuerySchema, raw);
    const filter = { ...(q.from ? { fromDate: q.from } : {}), ...(q.to ? { toDate: q.to } : {}) };
    const cash = this.sessions.games.cashGames(filter);
    const entries = this.sessions.games.tournamentEntries(filter);
    const facts = this.sessions.games.facts(filter);
    const accounts = this.bankroll.listAccounts();
    const accName = new Map(accounts.map((a) => [a.id, a.name]));
    const ledger = this.bankroll.periodSummary(q.from ?? null, q.to ?? null);
    const stats = overview(facts);

    const wb = new ExcelJS.Workbook();
    wb.creator = 'Poker-Tracker';
    wb.created = new Date(this.opts.now());

    // ---------------- Übersicht
    const s = wb.addWorksheet('Übersicht');
    s.columns = [
      { header: 'Kennzahl', key: 'k', width: 34 },
      { header: 'Wert', key: 'v', width: 18 },
    ];
    const add = (k: string, v: number | string | null, money = true) => {
      const row = s.addRow({ k, v });
      if (money && typeof v === 'number') row.getCell('v').numFmt = EURO;
    };
    add(
      'Erstellt am',
      this.localDateTime(this.opts.now())!.toISOString().slice(0, 16).replace('T', ' '),
      false,
    );
    add('Zeitraum', q.from || q.to ? `${q.from ?? 'Anfang'} bis ${q.to ?? 'heute'}` : 'gesamt', false);
    const endBalance = q.to
      ? accounts.reduce(
          (sum, a) =>
            sum +
            (a.openingDate <= q.to!
              ? this.bankroll.balanceAt(
                  a.id,
                  new Date(zonedMidnightUtc(addDays(q.to!, 1), this.opts.timezone) - 1).toISOString(),
                )
              : 0),
          0,
        )
      : this.bankroll.overview().total.balanceCents;
    add(
      q.to ? 'Kontostand am Ende des Zeitraums (alle Konten)' : 'Kontostand aktuell (alle Konten)',
      eur(endBalance),
    );
    add('Veränderung im Zeitraum', eur(ledger.balanceCents));
    add('Einzahlungen', eur(ledger.depositsCents));
    add('Auszahlungen', eur(ledger.withdrawalsCents));
    add('Cashflow (Ein- minus Auszahlungen)', eur(ledger.cashflowCents));
    add('Brutto-Pokerergebnis', eur(ledger.grossPokerCents));
    add('Rake/Gebühren Cashgame', eur(ledger.rakeCents));
    add('Turniergebühren', eur(ledger.tournamentFeesCents));
    add('Sonstige Gebühren', eur(ledger.otherFeesCents));
    add('Netto-Pokerergebnis', eur(ledger.netPokerCents));
    add('Bonus/Rakeback', eur(ledger.bonusCents));
    add('Korrekturen', eur(ledger.correctionsCents));
    add('Gezählte Spiele', stats.count, false);
    add('davon Cashgames', stats.cashCount, false);
    add('davon Turniere', stats.tournamentCount, false);
    add('Spielzeit (Stunden)', Math.round((stats.playMinutes / 60) * 100) / 100, false);
    add('App-Version', this.opts.appVersion, false);
    s.getRow(1).font = { bold: true };

    // ---------------- Konten
    const k = wb.addWorksheet('Konten');
    k.columns = [
      { header: 'Konto', key: 'name', width: 22 },
      { header: 'Plattform', key: 'platform', width: 18 },
      { header: 'Anfangsbestand', key: 'opening', width: 16, style: { numFmt: EURO } },
      { header: 'Eröffnet am', key: 'openingDate', width: 12 },
      { header: 'Kontostand aktuell', key: 'balance', width: 18, style: { numFmt: EURO } },
      { header: 'Cashflow', key: 'cashflow', width: 14, style: { numFmt: EURO } },
      { header: 'Netto-Poker', key: 'net', width: 14, style: { numFmt: EURO } },
      { header: 'Archiviert', key: 'archived', width: 11 },
      { header: 'Notiz', key: 'notes', width: 30 },
    ];
    for (const a of accounts)
      k.addRow({
        name: a.name,
        platform: a.platformName ?? '',
        opening: eur(a.openingBalanceCents),
        openingDate: a.openingDate,
        balance: eur(a.summary.balanceCents),
        cashflow: eur(a.summary.cashflowCents),
        net: eur(a.summary.netPokerCents),
        archived: a.isArchived ? 'ja' : 'nein',
        notes: a.notes ?? '',
      });

    // ---------------- Cashgames
    const cashIds = this.importIds('game_session');
    const c = wb.addWorksheet('Cashgames');
    c.columns = [
      { header: 'Datum', key: 'date', width: 11 },
      { header: 'Konto', key: 'account', width: 16 },
      { header: 'Plattform', key: 'platform', width: 14 },
      { header: 'Variante', key: 'variant', width: 9 },
      { header: 'Small Blind', key: 'sb', width: 11, style: { numFmt: EURO } },
      { header: 'Big Blind', key: 'bb', width: 11, style: { numFmt: EURO } },
      { header: 'Start', key: 'start', width: 16, style: { numFmt: 'dd.mm.yyyy hh:mm' } },
      { header: 'Ende', key: 'end', width: 16, style: { numFmt: 'dd.mm.yyyy hh:mm' } },
      { header: 'Dauer (Min)', key: 'minutes', width: 11 },
      { header: 'Hände', key: 'hands', width: 8 },
      { header: 'Tischgröße', key: 'table', width: 10 },
      { header: 'Buy-in gesamt', key: 'invested', width: 14, style: { numFmt: EURO } },
      { header: 'Cashout', key: 'cashout', width: 12, style: { numFmt: EURO } },
      { header: 'Ergebnis brutto', key: 'result', width: 15, style: { numFmt: EURO } },
      { header: 'Gebühr', key: 'fee', width: 10, style: { numFmt: EURO } },
      { header: 'Netto', key: 'net', width: 12, style: { numFmt: EURO } },
      { header: 'Rake (im Ergebnis)', key: 'rake', width: 16, style: { numFmt: EURO } },
      { header: 'Quelle', key: 'source', width: 9 },
      { header: 'Manuell bearbeitet', key: 'edited', width: 10 },
      { header: 'Import-ID', key: 'id', width: 14 },
      { header: 'Notiz', key: 'notes', width: 30 },
    ];
    for (const g of [...cash].sort(byDate))
      c.addRow({
        date: g.sessionDate,
        account: accName.get(g.accountId) ?? '',
        platform: g.platformName,
        variant: g.variantCode,
        sb: eur(g.smallBlindCents),
        bb: eur(g.bigBlindCents),
        start: this.localDateTime(g.startedAt),
        end: this.localDateTime(g.endedAt),
        minutes: g.durationMinutes,
        hands: g.handsCount,
        table: g.tableSize,
        invested: eur(g.investedCents),
        cashout: eur(g.cashedOutCents),
        result: eur(g.resultCents),
        fee: g.feesChargedCents ? -g.feesChargedCents / 100 : null,
        net: eur(g.netCents),
        rake: eur(g.rakeAttributedCents),
        source: g.source === 'import' ? 'Import' : 'manuell',
        edited: g.manuallyEdited ? 'ja' : '',
        id: cashIds.get(g.id) ?? '',
        notes: g.notes ?? '',
      });

    // ---------------- Turniere
    const entryIds = this.importIds('tournament_entry');
    const t = wb.addWorksheet('Turniere');
    t.columns = [
      { header: 'Datum', key: 'date', width: 11 },
      { header: 'Konto', key: 'account', width: 16 },
      { header: 'Plattform', key: 'platform', width: 14 },
      { header: 'Format', key: 'format', width: 8 },
      { header: 'Variante', key: 'variant', width: 9 },
      { header: 'Name', key: 'name', width: 26 },
      { header: 'Status', key: 'status', width: 11 },
      { header: 'Buy-in', key: 'buyin', width: 10, style: { numFmt: EURO } },
      { header: 'Gebühr', key: 'fee', width: 10, style: { numFmt: EURO } },
      { header: 'Re-Entries', key: 'reentries', width: 10 },
      { header: 'Einsatz gesamt', key: 'stake', width: 14, style: { numFmt: EURO } },
      { header: 'Gebühren gesamt', key: 'fees', width: 15, style: { numFmt: EURO } },
      { header: 'Preisgeld', key: 'prize', width: 12, style: { numFmt: EURO } },
      { header: 'Bounty', key: 'bounty', width: 10, style: { numFmt: EURO } },
      { header: 'Netto', key: 'net', width: 12, style: { numFmt: EURO } },
      { header: 'Platz', key: 'position', width: 7 },
      { header: 'Teilnehmer', key: 'entrants', width: 11 },
      { header: 'Multiplikator', key: 'multi', width: 12 },
      { header: 'Start', key: 'start', width: 16, style: { numFmt: 'dd.mm.yyyy hh:mm' } },
      { header: 'Ende', key: 'end', width: 16, style: { numFmt: 'dd.mm.yyyy hh:mm' } },
      { header: 'Dauer (Min)', key: 'minutes', width: 11 },
      { header: 'Quelle', key: 'source', width: 9 },
      { header: 'Import-ID', key: 'id', width: 14 },
      { header: 'Notiz', key: 'notes', width: 30 },
    ];
    for (const e of [...entries].sort(byDate))
      t.addRow({
        date: e.sessionDate,
        account: accName.get(e.accountId) ?? '',
        platform: e.platformName,
        format: e.tournament.formatCode,
        variant: e.tournament.variantCode,
        name: e.tournament.name,
        status: ENTRY_STATUS_LABEL[e.status],
        buyin: eur(e.tournament.buyinCents),
        fee: eur(e.tournament.feeCents),
        reentries: e.reentries || null,
        stake: eur(e.stakeCents),
        fees: eur(e.feesCents),
        prize: e.status === 'finished' ? eur(e.prizeCents) : null,
        bounty: e.status === 'finished' && e.bountyCents ? eur(e.bountyCents) : null,
        net: eur(e.netCents),
        position: e.finishPosition,
        entrants: e.tournament.entrants,
        multi: e.spinMultiplier,
        start: this.localDateTime(e.startedAt),
        end: this.localDateTime(e.endedAt),
        minutes: e.durationMinutes,
        source: e.source === 'import' ? 'Import' : 'manuell',
        id: entryIds.get(e.id) ?? '',
        notes: e.notes ?? '',
      });

    // ---------------- Buchungen (vollständiges Kontobuch)
    const b = wb.addWorksheet('Buchungen');
    b.columns = [
      { header: 'Zeitpunkt', key: 'at', width: 16, style: { numFmt: 'dd.mm.yyyy hh:mm' } },
      { header: 'Konto', key: 'account', width: 16 },
      { header: 'Art', key: 'kind', width: 20 },
      { header: 'Betrag', key: 'amount', width: 12, style: { numFmt: EURO } },
      { header: 'Gegenkonto', key: 'counter', width: 16 },
      { header: 'Beschreibung', key: 'desc', width: 30 },
      { header: 'Herkunft', key: 'origin', width: 13 },
      { header: 'Korrekturgrund', key: 'reason', width: 24 },
    ];
    const txs: Transaction[] = [];
    for (let offset = 0; ; offset += 500) {
      const page = this.bankroll.listTransactions({
        limit: 500,
        offset,
        ...(q.from ? { from: q.from } : {}),
        ...(q.to ? { to: q.to } : {}),
      });
      txs.push(...page.items);
      if (offset + 500 >= page.total) break;
    }
    for (const x of txs.reverse())
      b.addRow({
        at: this.localDateTime(x.occurredAt),
        account: x.accountName,
        kind: TX_KIND_LABEL[x.kind] ?? x.kind,
        amount: eur(x.amountCents),
        counter: x.counterAccountName ?? '',
        desc: x.description ?? '',
        origin: ORIGIN_LABEL[x.origin] ?? x.origin,
        reason: x.correctionReason ?? '',
      });

    for (const ws of wb.worksheets) {
      ws.getRow(1).font = { bold: true };
      ws.views = [{ state: 'frozen', ySplit: 1 }];
      if (ws.rowCount > 1 && ws.name !== 'Übersicht')
        ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columnCount } };
    }
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
}

function byDate(a: CashGame | TournamentEntry, b: CashGame | TournamentEntry): number {
  return (
    a.sessionDate.localeCompare(b.sessionDate) ||
    (a.startedAt ?? '').localeCompare(b.startedAt ?? '') ||
    a.id - b.id
  );
}
