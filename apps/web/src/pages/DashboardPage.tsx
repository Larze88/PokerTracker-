import { useState } from 'react';
import { Link } from 'react-router';
import { AlertTriangle, ChevronRight, Plus } from 'lucide-react';
import type { OverviewStats } from '@poker/shared/domain';
import { useDashboard } from '../api/hooks';
import { BarChart, LineChart, Progress } from '../components/charts';
import { EmptyState } from '../components/forms';
import { Card, Kpi, Money, PageHeader, Tabs } from '../components/ui';
import { formatBucket, formatDateTime, formatDayLong, formatEuro, formatInt, formatMinutes } from '../format';
import { GameDialog } from './GameDialog';
import { goalValueText } from './GoalsPage';

export function DashboardPage() {
  const q = useDashboard();
  const [period, setPeriod] = useState<'month' | 'year' | 'all'>('month');
  const [dialog, setDialog] = useState(false);
  const d = q.data;
  const p: OverviewStats | undefined = d?.[period];
  const bankroll = d?.bankroll.total;
  const noData = d && d.bankroll.accounts.length === 0 && d.all.count === 0 && d.recentSessions.length === 0;

  return (
    <>
      <PageHeader
        title="Dashboard"
        subtitle="Die wichtigsten Kennzahlen auf einen Blick"
        actions={
          <button className="btn primary" onClick={() => setDialog(true)}>
            <Plus size={16} /> Spiel erfassen
          </button>
        }
      />
      {d?.bankroll.warnings.map((w) => (
        <div key={`${w.scope}-${w.accountId}`} className="alert warn" style={{ marginBottom: 12 }}>
          <AlertTriangle size={16} style={{ verticalAlign: -3 }} /> Bankroll-Warnung: {w.name}{' '}
          {formatEuro(w.balanceCents)} – unter {formatEuro(w.thresholdCents)}
        </div>
      ))}
      {d && (d.openImportErrors > 0 || d.pendingConflicts > 0) && (
        <div className="alert warn" style={{ marginBottom: 12 }}>
          {d.openImportErrors > 0 && (
            <>
              <Link to="/einstellungen/import?tab=fehler">{d.openImportErrors} offene Importfehler</Link>{' '}
            </>
          )}
          {d.pendingConflicts > 0 && (
            <Link to="/einstellungen/import?tab=konflikte">
              {d.pendingConflicts} Importkonflikte zur Prüfung
            </Link>
          )}
        </div>
      )}
      {noData && (
        <Card>
          <EmptyState title="Willkommen!">
            So geht’s los: 1. unter{' '}
            <Link to="/einstellungen/plattformen">Einstellungen → Pokerplattformen</Link> deine Plattformen
            anlegen, 2. unter <Link to="/bankroll">Bankroll</Link> Konten mit Anfangsbestand anlegen, 3.
            Sessions und Turniere erfassen.
          </EmptyState>
        </Card>
      )}
      {d && !noData && (
        <>
          <div className="toolbar">
            <Tabs
              value={period}
              onChange={setPeriod}
              tabs={[
                { value: 'month', label: 'Dieser Monat' },
                { value: 'year', label: 'Dieses Jahr' },
                { value: 'all', label: 'Gesamt' },
              ]}
            />
          </div>
          <div className="grid kpis">
            <Kpi
              label="Gesamtbankroll"
              value={bankroll ? formatEuro(bankroll.balanceCents) : '–'}
              hint={`${d.bankroll.accounts.filter((a) => !a.isArchived).length} Konten`}
            />
            <Kpi
              label="Nettogewinn"
              value={p ? formatEuro(p.netCents, { signed: true }) : '–'}
              tone={p ? (p.netCents >= 0 ? 'profit' : 'loss') : ''}
              hint={p ? `Gebühren ${formatEuro(-p.feesCents)}` : undefined}
            />
            <Kpi
              label="Stundenlohn"
              value={
                p?.hourly.centsPerHour != null
                  ? `${formatEuro(p.hourly.centsPerHour, { signed: true })}/h`
                  : '–'
              }
              hint={p?.hourly.sample.hint ?? undefined}
            />
            <Kpi
              label="Spielzeit"
              value={p ? formatMinutes(p.playMinutes) : '–'}
              hint={p ? `${p.cashCount} Cash · ${p.tournamentCount} Turniere` : undefined}
            />
          </div>
          <div className="grid two mt">
            <Card title="Nettogewinn je Monat (12 Monate)">
              <BarChart
                ariaLabel="Nettogewinn je Monat"
                format={(v) => formatEuro(v, { signed: true })}
                points={d.timeline.map((t) => ({
                  key: t.key,
                  label: formatBucket(t.key),
                  value: t.netCents,
                  detail: `${t.count} Spiele`,
                }))}
              />
            </Card>
            <Card title="Kumuliert (gesamt)">
              <LineChart
                ariaLabel="Kumulierter Nettogewinn"
                format={(v) => formatEuro(v, { signed: true })}
                points={d.timeline.map((t, i) => ({
                  key: t.key,
                  label: formatBucket(t.key),
                  // Startwert: Gewinn vor dem 12-Monats-Fenster
                  value: d.all.netCents - d.timeline.slice(i + 1).reduce((s, x) => s + x.netCents, 0),
                }))}
              />
            </Card>
          </div>
          <div className="grid two mt">
            <Card title="Letzte Sessions">
              {d.recentSessions.length === 0 ? (
                <span className="muted">Noch keine Sessions.</span>
              ) : (
                <ul className="list">
                  {d.recentSessions.map((s) => (
                    <li key={s.id}>
                      <Link to={`/sessions/${s.id}`} className="row">
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div>{formatDayLong(s.sessionDate)}</div>
                          <div className="small muted ellipsis">{s.labels.join(', ')}</div>
                        </div>
                        <Money cents={s.netCents} signed />
                        <ChevronRight size={16} className="muted" />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card title="Nach Format">
              {p && p.byFormat.length ? (
                <table className="table">
                  <tbody>
                    {p.byFormat.map((g) => (
                      <tr key={g.key}>
                        <td>{g.label}</td>
                        <td className="r num muted">{formatInt(g.count)}</td>
                        <td className="r">
                          <Money cents={g.netCents} signed />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <span className="muted">Keine gewerteten Spiele im Zeitraum.</span>
              )}
            </Card>
          </div>
          {d.goals.length > 0 && (
            <Card title="Ziele" className="mt">
              <ul className="list">
                {d.goals.map((g) => (
                  <li key={g.id} style={{ display: 'block' }}>
                    <div className="goal-line">
                      <Link to="/ziele">{g.title}</Link>
                      <span className="num small muted">
                        {goalValueText(g.goalType, g.currentValue)} /{' '}
                        {goalValueText(g.goalType, g.targetValue)}
                      </span>
                    </div>
                    <Progress
                      percent={g.percent}
                      marker={g.timePercent}
                      tone={g.state === 'reached' ? 'ok' : g.state === 'behind' ? 'warn' : undefined}
                    />
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <p className="small muted mt">
            <Link to="/einstellungen/backup">Letztes Backup</Link>:{' '}
            {d.lastBackup
              ? `${formatDateTime(d.lastBackup.finishedAt)} (${d.lastBackup.status === 'ok' ? 'erfolgreich' : 'fehlgeschlagen'})`
              : 'noch keines'}
          </p>
        </>
      )}
      {dialog && <GameDialog onClose={() => setDialog(false)} />}
    </>
  );
}
