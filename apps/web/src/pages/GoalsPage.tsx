import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { GOAL_TYPES, GOAL_TYPE_LABEL, type Goal, type GoalType } from '@poker/shared';
import { useCatalog, useGoals, useSave } from '../api/hooks';
import { Progress } from '../components/charts';
import {
  Checkbox,
  EmptyState,
  ErrorBanner,
  FormActions,
  Modal,
  Select,
  TextInput,
  fieldErrors,
} from '../components/forms';
import { Card, PageHeader } from '../components/ui';
import {
  centsToInput,
  formatDay,
  formatEuro,
  formatInt,
  formatMinutes,
  localInputToIso,
  nowLocalInput,
  parseEuro,
  todayLocal,
} from '../format';

export function goalValueText(type: GoalType, v: number, unit?: string | null): string {
  if (type === 'play_time_minutes') return formatMinutes(v);
  if (type === 'net_profit_cents') return formatEuro(v);
  return `${formatInt(v)}${unit ? ` ${unit}` : ''}`;
}

const STATE: Record<Goal['state'], { label: string; cls: string }> = {
  reached: { label: 'erreicht', cls: 'ok' },
  on_track: { label: 'im Plan', cls: 'ok' },
  behind: { label: 'hinter Plan', cls: 'warn' },
  expired: { label: 'abgelaufen', cls: '' },
  upcoming: { label: 'beginnt noch', cls: '' },
};

export function GoalsPage() {
  const goals = useGoals();
  const [dialog, setDialog] = useState<{ goal?: Goal } | null>(null);
  const [progressFor, setProgressFor] = useState<Goal | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const list = (goals.data ?? []).filter((g) => showArchived || !g.isArchived);
  return (
    <>
      <PageHeader
        title="Ziele"
        subtitle="Spielzeit-, Volumen- und Gewinnziele sowie eigene Ziele"
        actions={
          <button className="btn primary" onClick={() => setDialog({})}>
            <Plus size={16} /> Ziel
          </button>
        }
      />
      <p className="small muted" style={{ marginTop: -12 }}>
        Bankroll-Warnschwellen findest du unter <Link to="/bankroll">Bankroll → Warnschwellen</Link>.
      </p>
      {goals.data && list.length === 0 ? (
        <Card>
          <EmptyState
            title="Noch keine Ziele"
            action={
              <button className="btn primary" onClick={() => setDialog({})}>
                Ziel anlegen
              </button>
            }
          >
            Zum Beispiel „20 Stunden Spielzeit im Januar“ oder „50 Turniere in diesem Quartal“. Fortschritt
            wird automatisch aus deinen Sessions berechnet.
          </EmptyState>
        </Card>
      ) : (
        <div className="grid two">
          {list.map((g) => (
            <Card key={g.id}>
              <div className="game-head">
                <div>
                  <div className="strong">{g.title}</div>
                  <div className="small muted">
                    {GOAL_TYPE_LABEL[g.goalType]} · {formatDay(g.periodStartDate)} –{' '}
                    {formatDay(g.periodEndDate)}
                    {g.filter?.type && ` · nur ${g.filter.type === 'cash' ? 'Cashgames' : 'Turniere'}`}
                  </div>
                </div>
                <div className="game-actions">
                  <span className={`badge ${STATE[g.state].cls}`}>{STATE[g.state].label}</span>
                  <button
                    className="btn ghost icon"
                    aria-label="Ziel bearbeiten"
                    onClick={() => setDialog({ goal: g })}
                  >
                    <Pencil size={16} />
                  </button>
                </div>
              </div>
              <div className="goal-value num">
                <strong>{goalValueText(g.goalType, g.currentValue, g.unitLabel)}</strong>
                <span className="muted"> von {goalValueText(g.goalType, g.targetValue, g.unitLabel)}</span>
                <span className="muted small"> ({Math.round(g.percent)} %)</span>
              </div>
              <Progress
                percent={g.percent}
                marker={g.timePercent}
                tone={g.state === 'reached' ? 'ok' : g.state === 'behind' ? 'warn' : undefined}
              />
              <div className="small muted" style={{ marginTop: 6 }}>
                Markierung = zeitlicher Soll-Stand ({Math.round(g.timePercent)} % des Zeitraums vergangen)
              </div>
              {g.goalType === 'custom' && (
                <div className="card-actions">
                  <button className="btn small" onClick={() => setProgressFor(g)}>
                    <Plus size={14} /> Fortschritt eintragen
                  </button>
                </div>
              )}
              {g.goalType === 'custom' && g.progress.length > 0 && <ProgressList goal={g} />}
            </Card>
          ))}
        </div>
      )}
      {(goals.data ?? []).some((g) => g.isArchived) && (
        <div className="mt">
          <Checkbox label="Archivierte Ziele anzeigen" checked={showArchived} onChange={setShowArchived} />
        </div>
      )}
      {dialog && <GoalDialog goal={dialog.goal} onClose={() => setDialog(null)} />}
      {progressFor && <ProgressDialog goal={progressFor} onClose={() => setProgressFor(null)} />}
    </>
  );
}

function ProgressList({ goal }: { goal: Goal }) {
  return (
    <ul className="list small mt-s">
      {goal.progress.slice(0, 5).map((p) => (
        <ProgressRow key={p.id} goalId={goal.id} p={p} unit={goal.unitLabel} />
      ))}
    </ul>
  );
}

function ProgressRow({
  goalId,
  p,
  unit,
}: {
  goalId: number;
  p: Goal['progress'][number];
  unit: string | null;
}) {
  const del = useSave<void>('DELETE', `/goals/${goalId}/progress/${p.id}`);
  return (
    <li>
      <span>
        {new Date(p.recordedAt).toLocaleDateString('de-DE')}{' '}
        {p.note && <span className="muted">· {p.note}</span>}
      </span>
      <span className="nowrap">
        <span className="num">
          {p.valueDelta > 0 ? '+' : ''}
          {formatInt(p.valueDelta)} {unit}
        </span>
        <button className="btn ghost icon" aria-label="Eintrag löschen" onClick={() => del.mutate()}>
          <Trash2 size={14} />
        </button>
      </span>
    </li>
  );
}

function monthEnd(date: string): string {
  const d = new Date(`${date.slice(0, 7)}-01T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
}

function GoalDialog({ goal, onClose }: { goal?: Goal | undefined; onClose: () => void }) {
  const catalog = useCatalog();
  const today = todayLocal();
  const [title, setTitle] = useState(goal?.title ?? '');
  const [type, setType] = useState<GoalType>(goal?.goalType ?? 'play_time_minutes');
  const [start, setStart] = useState(goal?.periodStartDate ?? `${today.slice(0, 7)}-01`);
  const [end, setEnd] = useState(goal?.periodEndDate ?? monthEnd(today));
  const toInput = (t: GoalType, v: number) =>
    t === 'play_time_minutes'
      ? String(v / 60).replace('.', ',')
      : t === 'net_profit_cents'
        ? centsToInput(v)
        : String(v);
  const [target, setTarget] = useState(goal ? toInput(goal.goalType, goal.targetValue) : '');
  const [unit, setUnit] = useState(goal?.unitLabel ?? '');
  const [gameType, setGameType] = useState<'' | 'cash' | 'tournament'>(goal?.filter?.type ?? '');
  const [platformId, setPlatformId] = useState<number | ''>(goal?.filter?.platformIds?.[0] ?? '');
  const [archived, setArchived] = useState(goal?.isArchived ?? false);
  const [local, setLocal] = useState<Record<string, string>>({});
  const save = useSave<unknown>(goal ? 'PUT' : 'POST', goal ? `/goals/${goal.id}` : '/goals');
  const del = useSave<void>('DELETE', `/goals/${goal?.id}`);
  const errs = { ...fieldErrors(save.error), ...local };

  function submit(e: FormEvent) {
    e.preventDefault();
    let value: number | null;
    if (type === 'play_time_minutes') {
      const h = Number(target.replace(',', '.'));
      value = h > 0 ? Math.round(h * 60) : null;
    } else if (type === 'net_profit_cents') value = parseEuro(target);
    else value = /^\d+$/.test(target.trim()) ? Number(target) : null;
    if (!value || value <= 0) return setLocal({ targetValue: 'Zielwert größer 0 eingeben' });
    setLocal({});
    const filter =
      type === 'custom'
        ? null
        : { ...(gameType ? { type: gameType } : {}), ...(platformId ? { platformIds: [platformId] } : {}) };
    save.mutate(
      {
        title,
        goalType: type,
        periodStartDate: start,
        periodEndDate: end,
        targetValue: value,
        unitLabel: type === 'custom' ? unit : null,
        filter: filter && Object.keys(filter).length ? filter : null,
        isArchived: archived,
      },
      { onSuccess: onClose },
    );
  }
  const targetLabel =
    type === 'play_time_minutes'
      ? 'Ziel (Stunden)'
      : type === 'net_profit_cents'
        ? 'Ziel (€)'
        : type === 'custom'
          ? 'Zielwert'
          : 'Ziel (Anzahl)';
  return (
    <Modal title={goal ? 'Ziel bearbeiten' : 'Neues Ziel'} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <ErrorBanner error={save.error ?? del.error} />
        <TextInput
          label="Titel"
          value={title}
          onChange={setTitle}
          error={errs.title}
          autoFocus
          placeholder="z. B. 20 Stunden im Januar"
        />
        <Select
          label="Art"
          value={type}
          onChange={setType}
          options={GOAL_TYPES.map((t) => ({ value: t, label: GOAL_TYPE_LABEL[t] }))}
        />
        <div className="form-grid">
          <TextInput label="Von" type="date" value={start} onChange={setStart} error={errs.periodStartDate} />
          <TextInput label="Bis" type="date" value={end} onChange={setEnd} error={errs.periodEndDate} />
          <TextInput
            label={targetLabel}
            value={target}
            onChange={setTarget}
            error={errs.targetValue}
            inputMode="decimal"
          />
          {type === 'custom' && (
            <TextInput
              label="Einheit (optional)"
              value={unit}
              onChange={setUnit}
              placeholder="z. B. Videos"
            />
          )}
        </div>
        {type !== 'custom' && (
          <div className="form-grid">
            <Select
              label="Nur Spielart"
              value={gameType}
              onChange={setGameType}
              options={[
                { value: '' as const, label: 'alle' },
                { value: 'cash' as const, label: 'Cashgames' },
                { value: 'tournament' as const, label: 'Turniere' },
              ]}
            />
            <Select
              label="Nur Plattform"
              value={platformId}
              onChange={setPlatformId}
              placeholder="alle"
              options={(catalog.data?.platforms ?? []).map((p) => ({ value: p.id, label: p.name }))}
            />
          </div>
        )}
        {type === 'custom' && (
          <p className="small muted">Eigene Ziele werden über manuelle Fortschrittseinträge gepflegt.</p>
        )}
        {goal && <Checkbox label="Archiviert" checked={archived} onChange={setArchived} />}
        <FormActions
          busy={save.isPending}
          onCancel={onClose}
          extra={
            goal && (
              <button
                type="button"
                className="btn danger"
                onClick={() =>
                  window.confirm('Ziel löschen?') && del.mutate(undefined, { onSuccess: onClose })
                }
              >
                Löschen
              </button>
            )
          }
        />
      </form>
    </Modal>
  );
}

function ProgressDialog({ goal, onClose }: { goal: Goal; onClose: () => void }) {
  const [value, setValue] = useState('1');
  const [when, setWhen] = useState(nowLocalInput());
  const [note, setNote] = useState('');
  const save = useSave<unknown>('POST', `/goals/${goal.id}/progress`);
  const errs = fieldErrors(save.error);
  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate(
      { valueDelta: Number(value), recordedAt: localInputToIso(when), note },
      { onSuccess: onClose },
    );
  }
  return (
    <Modal title={`Fortschritt: ${goal.title}`} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <ErrorBanner error={save.error} />
        <div className="form-grid">
          <TextInput
            label={`Wert${goal.unitLabel ? ` (${goal.unitLabel})` : ''}`}
            value={value}
            onChange={setValue}
            error={errs.valueDelta}
            inputMode="numeric"
            autoFocus
          />
          <TextInput label="Zeitpunkt" type="datetime-local" value={when} onChange={setWhen} />
        </div>
        <TextInput label="Notiz" value={note} onChange={setNote} />
        <FormActions busy={save.isPending} onCancel={onClose} />
      </form>
    </Modal>
  );
}
