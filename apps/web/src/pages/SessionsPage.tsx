import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ArrowLeft, ChevronRight, History, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  ENTRY_STATUS_LABEL,
  type AuditEntry,
  type CashGame,
  type Game,
  type TournamentEntry,
} from '@poker/shared';
import { api } from '../api/client';
import { useCatalog, useSave, useSession, useSessions } from '../api/hooks';
import { useQuery } from '@tanstack/react-query';
import {
  EmptyState,
  ErrorBanner,
  FormActions,
  Modal,
  TextArea,
  TextInput,
  fieldErrors,
} from '../components/forms';
import { Card, Money, PageHeader } from '../components/ui';
import { formatDateTime, formatDayLong, formatEuro, formatInt, formatMinutes, formatTime } from '../format';
import { GameDialog } from './GameDialog';

export function SessionsPage() {
  const catalog = useCatalog();
  const [type, setType] = useState<'' | 'cash' | 'tournament'>('');
  const [platformId, setPlatformId] = useState<number | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(0);
  const [dialog, setDialog] = useState(false);
  const limit = 30;
  const sessions = useSessions({
    type: type || undefined,
    platformId: platformId || undefined,
    from: from || undefined,
    to: to || undefined,
    limit,
    offset: page * limit,
  });
  const reset = () => setPage(0);

  return (
    <>
      <PageHeader
        title="Sessions"
        subtitle="Cashgames und Turniere, gruppiert nach Pokerabend"
        actions={
          <button className="btn primary" onClick={() => setDialog(true)}>
            <Plus size={16} /> Spiel erfassen
          </button>
        }
      />
      <div className="filters">
        <select
          value={type}
          onChange={(e) => (setType(e.target.value as typeof type), reset())}
          aria-label="Spielart"
        >
          <option value="">Alle Spielarten</option>
          <option value="cash">Cashgames</option>
          <option value="tournament">Turniere</option>
        </select>
        <select
          value={platformId}
          onChange={(e) => (setPlatformId(e.target.value ? Number(e.target.value) : ''), reset())}
          aria-label="Plattform"
        >
          <option value="">Alle Plattformen</option>
          {catalog.data?.platforms.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <input
          type="date"
          value={from}
          onChange={(e) => (setFrom(e.target.value), reset())}
          aria-label="Von"
        />
        <input type="date" value={to} onChange={(e) => (setTo(e.target.value), reset())} aria-label="Bis" />
      </div>
      {sessions.data && sessions.data.items.length === 0 ? (
        <Card>
          <EmptyState
            title={
              sessions.data.total === 0 && !type && !platformId && !from && !to
                ? 'Noch keine Sessions'
                : 'Keine Sessions im Filter'
            }
            action={
              <button className="btn primary" onClick={() => setDialog(true)}>
                <Plus size={16} /> Erstes Spiel erfassen
              </button>
            }
          >
            Erfasse ein Cashgame oder Turnier – Ergebnis, Gebühren und Bankroll werden automatisch berechnet.
          </EmptyState>
        </Card>
      ) : (
        <Card className="flush">
          <ul className="list session-list">
            {sessions.data?.items.map((s) => (
              <li key={s.id}>
                <Link to={`/sessions/${s.id}`} className="row">
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="strong">
                      {formatDayLong(s.sessionDate)}
                      {s.title && <span className="muted"> · {s.title}</span>}
                    </div>
                    <div className="small muted ellipsis">
                      {[
                        s.cashCount ? `${s.cashCount} Cash` : null,
                        s.tournamentCount
                          ? `${s.tournamentCount} Turnier${s.tournamentCount > 1 ? 'e' : ''}`
                          : null,
                        s.minutes ? formatMinutes(s.minutes) : null,
                        s.platforms.join(', '),
                        s.labels.join(', '),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                    {(s.incompleteCount > 0 || s.runningCount > 0) && (
                      <div className="badges">
                        {s.incompleteCount > 0 && (
                          <span className="badge warn">{s.incompleteCount} unvollständig</span>
                        )}
                        {s.runningCount > 0 && <span className="badge">{s.runningCount} läuft</span>}
                      </div>
                    )}
                  </div>
                  <Money cents={s.netCents} signed />
                  <ChevronRight size={18} className="muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {sessions.data && sessions.data.total > limit && (
        <div className="pager">
          <button className="btn" disabled={page === 0} onClick={() => setPage(page - 1)}>
            Zurück
          </button>
          <span className="muted small">
            Seite {page + 1} von {Math.ceil(sessions.data.total / limit)}
          </span>
          <button
            className="btn"
            disabled={(page + 1) * limit >= sessions.data.total}
            onClick={() => setPage(page + 1)}
          >
            Weiter
          </button>
        </div>
      )}
      {dialog && <GameDialog onClose={() => setDialog(false)} />}
    </>
  );
}

type DetailDialog =
  | { kind: 'game'; type?: 'cash' | 'tournament'; game?: Game }
  | { kind: 'edit' }
  | { kind: 'history'; game: Game }
  | null;

export function SessionDetailPage() {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const session = useSession(id);
  const [dialog, setDialog] = useState<DetailDialog>(null);
  const del = useSave<void>('DELETE', `/sessions/${id}`);
  const s = session.data;

  if (session.isError) {
    return (
      <>
        <PageHeader title="Session" />
        <ErrorBanner error={session.error} />
        <p>
          <Link to="/sessions">Zurück zur Übersicht</Link>
        </p>
      </>
    );
  }
  if (!s) return <p className="muted">Lädt …</p>;

  return (
    <>
      <Link to="/sessions" className="back-link">
        <ArrowLeft size={16} /> Sessions
      </Link>
      <PageHeader
        title={formatDayLong(s.sessionDate)}
        subtitle={s.title ?? undefined}
        actions={
          <div className="actions">
            <button className="btn" onClick={() => setDialog({ kind: 'edit' })}>
              <Pencil size={16} /> Session
            </button>
            <button className="btn primary" onClick={() => setDialog({ kind: 'game' })}>
              <Plus size={16} /> Spiel
            </button>
          </div>
        }
      />
      <div className="grid kpis">
        <div className="card">
          <div className="kpi-label">Netto</div>
          <div className="kpi-value">
            <Money cents={s.netCents} signed />
          </div>
          <div className="kpi-hint">Gebühren {formatEuro(s.feesCents)}</div>
        </div>
        <div className="card">
          <div className="kpi-label">Spielzeit</div>
          <div className="kpi-value num">{formatMinutes(s.minutes)}</div>
          <div className="kpi-hint">parallele Tische zählen einmal</div>
        </div>
        <div className="card">
          <div className="kpi-label">Spiele</div>
          <div className="kpi-value num">{s.cashCount + s.tournamentCount}</div>
          <div className="kpi-hint">
            {s.cashCount} Cash · {s.tournamentCount} Turniere
          </div>
        </div>
      </div>
      {s.notes && (
        <Card className="mt">
          <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{s.notes}</p>
        </Card>
      )}
      <div className="game-cards mt">
        {s.games.length === 0 && (
          <Card>
            <EmptyState title="Diese Session enthält noch keine Spiele" />
          </Card>
        )}
        {s.games.map((g) =>
          g.type === 'cash' ? (
            <CashCard
              key={`c${g.id}`}
              g={g}
              onEdit={() => setDialog({ kind: 'game', game: g })}
              onHistory={() => setDialog({ kind: 'history', game: g })}
            />
          ) : (
            <TournamentCard
              key={`t${g.id}`}
              g={g}
              onEdit={() => setDialog({ kind: 'game', game: g })}
              onHistory={() => setDialog({ kind: 'history', game: g })}
            />
          ),
        )}
      </div>
      <div className="mt">
        <button
          className="btn danger"
          onClick={() => {
            if (
              window.confirm(
                `Session mit ${s.games.length} Spiel(en) und allen zugehörigen Buchungen löschen?`,
              )
            )
              del.mutate(undefined, { onSuccess: () => navigate('/sessions') });
          }}
        >
          <Trash2 size={16} /> Session löschen
        </button>
      </div>
      {dialog?.kind === 'game' && (
        <GameDialog
          {...(dialog.game ? { game: dialog.game } : {})}
          parentSessionId={s.id}
          sessionDate={s.sessionDate}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'edit' && (
        <ParentDialog
          id={s.id}
          date={s.sessionDate}
          title={s.title}
          notes={s.notes}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'history' && <HistoryDialog game={dialog.game} onClose={() => setDialog(null)} />}
    </>
  );
}

function timeRange(g: Game): string {
  if (g.startedAt && g.endedAt)
    return `${formatTime(g.startedAt)}–${formatTime(g.endedAt)} (${formatMinutes(g.durationMinutes)})`;
  if (g.startedAt)
    return `ab ${formatTime(g.startedAt)}${g.durationMinutes ? ` (${formatMinutes(g.durationMinutes)})` : ''}`;
  return g.durationMinutes ? formatMinutes(g.durationMinutes) : '';
}

function GameActions({
  onEdit,
  onHistory,
  deletePath,
  label,
}: {
  onEdit: () => void;
  onHistory: () => void;
  deletePath: string;
  label: string;
}) {
  const del = useSave<void>('DELETE', deletePath);
  return (
    <div className="game-actions">
      <button
        className="btn ghost icon"
        onClick={onHistory}
        aria-label="Änderungsprotokoll"
        title="Änderungsprotokoll"
      >
        <History size={16} />
      </button>
      <button
        className="btn ghost icon"
        onClick={onEdit}
        aria-label={`${label} bearbeiten`}
        title="Bearbeiten"
      >
        <Pencil size={16} />
      </button>
      <button
        className="btn ghost icon"
        aria-label={`${label} löschen`}
        title="Löschen"
        onClick={() => window.confirm(`${label} inkl. Buchungen löschen?`) && del.mutate()}
      >
        <Trash2 size={16} />
      </button>
    </div>
  );
}

function SourceBadges({ g }: { g: Game }) {
  return (
    <>
      {g.source === 'import' && <span className="badge">Import</span>}
      {g.manuallyEdited && <span className="badge">manuell bearbeitet</span>}
    </>
  );
}

function CashCard({ g, onEdit, onHistory }: { g: CashGame; onEdit: () => void; onHistory: () => void }) {
  return (
    <Card>
      <div className="game-head">
        <div>
          <div className="strong">
            Cashgame {g.limitLabel} <span className="muted">· {g.platformName}</span>
          </div>
          <div className="small muted">
            {[timeRange(g), g.tableSize ? `${g.tableSize}-max` : null, g.tableName]
              .filter(Boolean)
              .join(' · ')}
          </div>
          <div className="badges">
            {g.dataStatus === 'incomplete' && (
              <span className="badge warn">unvollständig: {g.incompleteReason}</span>
            )}
            <SourceBadges g={g} />
          </div>
        </div>
        <div className="r">
          <div className="kpi-value small-kpi">
            <Money cents={g.netCents} signed />
          </div>
          <GameActions
            onEdit={onEdit}
            onHistory={onHistory}
            deletePath={`/cash-games/${g.id}`}
            label="Cashgame"
          />
        </div>
      </div>
      <dl className="facts compact">
        <dt>Buy-ins</dt>
        <dd className="num">{formatEuro(g.investedCents)}</dd>
        <dt>Cashout</dt>
        <dd className="num">{g.cashedOutCents === null ? '–' : formatEuro(g.cashedOutCents)}</dd>
        <dt>Tischergebnis</dt>
        <dd>
          <Money cents={g.resultCents} signed />
        </dd>
        {g.feesChargedCents > 0 && (
          <>
            <dt>Separate Gebühr</dt>
            <dd className="num">{formatEuro(-g.feesChargedCents)}</dd>
          </>
        )}
        {g.rakeAttributedCents !== null && (
          <>
            <dt>Rake (enthalten)</dt>
            <dd className="num">{formatEuro(g.rakeAttributedCents)}</dd>
          </>
        )}
        {g.handsCount !== null && (
          <>
            <dt>Hände</dt>
            <dd className="num">{formatInt(g.handsCount)}</dd>
          </>
        )}
      </dl>
      {g.notes && <p className="small muted notes">{g.notes}</p>}
    </Card>
  );
}

function TournamentCard({
  g,
  onEdit,
  onHistory,
}: {
  g: TournamentEntry;
  onEdit: () => void;
  onHistory: () => void;
}) {
  const t = g.tournament;
  return (
    <Card>
      <div className="game-head">
        <div>
          <div className="strong">
            {t.name}{' '}
            <span className="muted">
              · {t.formatCode} · {g.platformName}
            </span>
          </div>
          <div className="small muted">
            {[
              `${formatEuro(t.buyinCents)} + ${formatEuro(t.feeCents)}`,
              timeRange(g),
              t.entrants ? `${formatInt(t.entrants)} Teilnehmer` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </div>
          <div className="badges">
            {g.status !== 'finished' && (
              <span className={`badge ${g.status === 'cancelled' ? '' : 'warn'}`}>
                {ENTRY_STATUS_LABEL[g.status]}
              </span>
            )}
            {g.status === 'finished' && g.isItm && <span className="badge ok">ITM</span>}
            {g.spinMultiplier && <span className="badge">×{String(g.spinMultiplier).replace('.', ',')}</span>}
            <SourceBadges g={g} />
          </div>
        </div>
        <div className="r">
          <div className="kpi-value small-kpi">
            <Money cents={g.netCents} signed />
          </div>
          <GameActions
            onEdit={onEdit}
            onHistory={onHistory}
            deletePath={`/tournament-entries/${g.id}`}
            label="Turnier"
          />
        </div>
      </div>
      <dl className="facts compact">
        <dt>Investition</dt>
        <dd className="num">
          {formatEuro(g.investmentCents)}
          <span className="muted small"> (davon Gebühren {formatEuro(g.feesCents)})</span>
        </dd>
        {g.reentries + g.rebuys + g.addons > 0 && (
          <>
            <dt>Re-Entry/Rebuy/Add-on</dt>
            <dd className="num">
              {g.reentries} / {g.rebuys} / {g.addons}
            </dd>
          </>
        )}
        {g.status === 'finished' && (
          <>
            <dt>Platz</dt>
            <dd className="num">
              {g.finishPosition
                ? `${g.finishPosition}${t.entrants ? ` von ${formatInt(t.entrants)}` : ''}`
                : '–'}
            </dd>
            <dt>Preisgeld</dt>
            <dd className="num">{formatEuro(g.prizeCents)}</dd>
            {g.bountyCents > 0 && (
              <>
                <dt>Bounties</dt>
                <dd className="num">{formatEuro(g.bountyCents)}</dd>
              </>
            )}
          </>
        )}
      </dl>
      {g.notes && <p className="small muted notes">{g.notes}</p>}
    </Card>
  );
}

function ParentDialog({
  id,
  date,
  title,
  notes,
  onClose,
}: {
  id: number;
  date: string;
  title: string | null;
  notes: string | null;
  onClose: () => void;
}) {
  const [d, setD] = useState(date);
  const [t, setT] = useState(title ?? '');
  const [n, setN] = useState(notes ?? '');
  const save = useSave<unknown>('PUT', `/sessions/${id}`);
  const errs = fieldErrors(save.error);
  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate({ sessionDate: d, title: t, notes: n }, { onSuccess: onClose });
  }
  return (
    <Modal title="Session bearbeiten" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <ErrorBanner error={save.error} />
        <TextInput label="Datum" type="date" value={d} onChange={setD} error={errs.sessionDate} />
        <TextInput
          label="Titel (optional)"
          value={t}
          onChange={setT}
          error={errs.title}
          placeholder="z. B. Freitagsrunde"
        />
        <TextArea label="Notizen" value={n} onChange={setN} rows={4} />
        <FormActions busy={save.isPending} onCancel={onClose} />
      </form>
    </Modal>
  );
}

const ACTION_LABEL = {
  create: 'Angelegt',
  update: 'Geändert',
  delete: 'Gelöscht',
  restore: 'Wiederhergestellt',
};
const ACTOR_LABEL = { user: 'manuell', import: 'Import', system: 'System' };

function HistoryDialog({ game, onClose }: { game: Game; onClose: () => void }) {
  const path =
    game.type === 'cash' ? `/cash-games/${game.id}/history` : `/tournament-entries/${game.id}/history`;
  const q = useQuery({ queryKey: ['history', path], queryFn: () => api<AuditEntry[]>(path) });
  return (
    <Modal title="Änderungsprotokoll" onClose={onClose} wide>
      {q.data?.length === 0 && <p className="muted">Keine Einträge.</p>}
      <ul className="list">
        {q.data?.map((e) => (
          <li key={e.id} style={{ display: 'block' }}>
            <div className="strong">
              {ACTION_LABEL[e.action]} <span className="muted small">({ACTOR_LABEL[e.actor]})</span> ·{' '}
              {formatDateTime(e.changedAt)}
            </div>
            {e.reason && <div className="small">Grund: {e.reason}</div>}
            {e.action === 'update' && (
              <table className="table small">
                <tbody>
                  {Object.entries(e.diff).map(([k, v]) => (
                    <tr key={k}>
                      <td className="muted">{k}</td>
                      <td className="num">{fmt(v.from)}</td>
                      <td>→</td>
                      <td className="num">{fmt(v.to)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </li>
        ))}
      </ul>
    </Modal>
  );
}

function fmt(v: unknown): string {
  if (v === null || v === undefined) return '–';
  if (typeof v === 'object') return JSON.stringify(v).slice(0, 120);
  return String(v);
}
