import { useSearchParams } from 'react-router';
import type { StatsResponse } from '@poker/shared';
import type { Group, Hourly, TournamentGroup } from '@poker/shared/domain';
import { useCatalog, useStats } from '../api/hooks';
import { BarChart, LineChart } from '../components/charts';
import { EmptyState } from '../components/forms';
import { Card, Kpi, Money, PageHeader, SampleHint, Tabs } from '../components/ui';
import {
  formatBucket,
  formatDecimal,
  formatEuro,
  formatEuroOrDash,
  formatInt,
  formatMinutes,
  formatPercent,
  todayLocal,
} from '../format';

type View = 'overview' | 'cash' | 'tournaments';
const FILTER_KEYS = [
  'from',
  'to',
  'type',
  'platformIds',
  'accountIds',
  'variants',
  'formats',
  'limits',
  'tableSizes',
  'bucket',
] as const;

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function presets(): { key: string; label: string; from?: string; to?: string }[] {
  const today = todayLocal();
  return [
    { key: 'all', label: 'Gesamter Zeitraum' },
    { key: 'month', label: 'Dieser Monat', from: `${today.slice(0, 7)}-01`, to: today },
    { key: '30', label: 'Letzte 30 Tage', from: addDays(today, -29), to: today },
    { key: 'year', label: 'Dieses Jahr', from: `${today.slice(0, 4)}-01-01`, to: today },
    {
      key: 'lastyear',
      label: 'Letztes Jahr',
      from: `${Number(today.slice(0, 4)) - 1}-01-01`,
      to: `${Number(today.slice(0, 4)) - 1}-12-31`,
    },
  ];
}

export function StatsPage() {
  const [params, setParams] = useSearchParams();
  const catalog = useCatalog();
  const view = (params.get('view') as View) || 'overview';
  const filter: Record<string, string | undefined> = {};
  for (const k of FILTER_KEYS) filter[k] = params.get(k) ?? undefined;
  const stats = useStats(filter);

  const set = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };
  const preset =
    presets().find((p) => p.from === filter.from && p.to === filter.to)?.key ??
    (filter.from || filter.to ? 'custom' : 'all');
  const active = FILTER_KEYS.some((k) => k !== 'bucket' && filter[k]);

  return (
    <>
      <PageHeader title="Statistiken" subtitle="Cashgame, Turniere und langfristige Entwicklung" />
      <div className="filters">
        <select
          value={preset}
          aria-label="Zeitraum"
          onChange={(e) => {
            const p = presets().find((x) => x.key === e.target.value);
            if (p) set({ from: p.from, to: p.to });
          }}
        >
          {presets().map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
          {preset === 'custom' && <option value="custom">Benutzerdefiniert</option>}
        </select>
        <input
          type="date"
          value={filter.from ?? ''}
          onChange={(e) => set({ from: e.target.value })}
          aria-label="Von"
        />
        <input
          type="date"
          value={filter.to ?? ''}
          onChange={(e) => set({ to: e.target.value })}
          aria-label="Bis"
        />
        <select
          value={filter.type ?? ''}
          onChange={(e) => set({ type: e.target.value })}
          aria-label="Spielart"
        >
          <option value="">Cash + Turniere</option>
          <option value="cash">nur Cashgames</option>
          <option value="tournament">nur Turniere</option>
        </select>
        <select
          value={filter.platformIds ?? ''}
          onChange={(e) => set({ platformIds: e.target.value })}
          aria-label="Plattform"
        >
          <option value="">Alle Plattformen</option>
          {catalog.data?.platforms.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select
          value={filter.accountIds ?? ''}
          onChange={(e) => set({ accountIds: e.target.value })}
          aria-label="Konto"
        >
          <option value="">Alle Konten</option>
          {catalog.data?.accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <select
          value={filter.variants ?? ''}
          onChange={(e) => set({ variants: e.target.value })}
          aria-label="Variante"
        >
          <option value="">Alle Varianten</option>
          {catalog.data?.variants.map((v) => (
            <option key={v.id} value={v.code}>
              {v.code}
            </option>
          ))}
        </select>
        <select
          value={filter.formats ?? ''}
          onChange={(e) => set({ formats: e.target.value })}
          aria-label="Format"
        >
          <option value="">Alle Formate</option>
          {catalog.data?.formats.map((f) => (
            <option key={f.id} value={f.code}>
              {f.name}
            </option>
          ))}
        </select>
        <select
          value={filter.limits ?? ''}
          onChange={(e) => set({ limits: e.target.value })}
          aria-label="Limit"
        >
          <option value="">Alle Limits</option>
          {stats.data?.options.limits.map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </select>
        <select
          value={filter.tableSizes ?? ''}
          onChange={(e) => set({ tableSizes: e.target.value })}
          aria-label="Tischgröße"
        >
          <option value="">Alle Tischgrößen</option>
          {stats.data?.options.tableSizes.map((n) => (
            <option key={n} value={n}>
              {n === 2 ? 'Heads-up' : `${n}-max`}
            </option>
          ))}
        </select>
        {active && (
          <button
            className="btn ghost"
            onClick={() =>
              setParams(new URLSearchParams(view !== 'overview' ? { view } : {}), { replace: true })
            }
          >
            Filter zurücksetzen
          </button>
        )}
      </div>
      <Tabs
        value={view}
        onChange={(v) => set({ view: v === 'overview' ? undefined : v })}
        tabs={[
          { value: 'overview', label: 'Übersicht' },
          { value: 'cash', label: 'Cashgame' },
          { value: 'tournaments', label: 'Turniere' },
        ]}
      />
      <div className="mt">
        {!stats.data ? (
          <p className="muted">Lädt …</p>
        ) : stats.data.overview.count === 0 &&
          stats.data.overview.incompleteCount === 0 &&
          stats.data.overview.runningCount === 0 ? (
          <Card>
            <EmptyState title="Keine Daten für diese Auswahl">
              Erfasse Sessions oder passe die Filter an.
            </EmptyState>
          </Card>
        ) : view === 'cash' ? (
          <CashView s={stats.data} />
        ) : view === 'tournaments' ? (
          <TournamentView s={stats.data} />
        ) : (
          <OverviewView
            s={stats.data}
            bucket={filter.bucket ?? 'month'}
            onBucket={(b) => set({ bucket: b === 'month' ? undefined : b })}
          />
        )}
      </div>
    </>
  );
}

function hourlyText(h: Hourly): string {
  return h.centsPerHour === null ? '–' : `${formatEuro(h.centsPerHour, { signed: true })}/h`;
}
function hourlyHint(h: Hourly): string | undefined {
  if (h.of === 0) return undefined;
  return h.basedOn < h.of
    ? `basiert auf ${h.basedOn} von ${h.of} Spielen mit Zeitangabe`
    : `${formatMinutes(h.minutes)} gespielt`;
}

function OverviewView({
  s,
  bucket,
  onBucket,
}: {
  s: StatsResponse;
  bucket: string;
  onBucket: (b: string) => void;
}) {
  const o = s.overview;
  const pts = s.timeline.map((p) => ({
    key: p.key,
    label: formatBucket(p.key),
    value: p.netCents,
    detail: `${p.count} Spiele · ${formatMinutes(p.minutes)}`,
  }));
  return (
    <>
      {(o.incompleteCount > 0 || o.runningCount > 0) && (
        <div className="alert warn" style={{ marginBottom: 12 }}>
          Nicht gewertet: {o.incompleteCount > 0 && `${o.incompleteCount} unvollständige Cash-Session(s)`}
          {o.incompleteCount > 0 && o.runningCount > 0 && ', '}
          {o.runningCount > 0 && `${o.runningCount} laufende(s) Turnier(e)`}.
        </div>
      )}
      <div className="grid kpis">
        <Kpi
          label="Nettogewinn"
          value={formatEuro(o.netCents, { signed: true })}
          tone={o.netCents >= 0 ? 'profit' : 'loss'}
          hint={`Brutto ${formatEuro(o.grossCents, { signed: true })} · Gebühren ${formatEuro(-o.feesCents)}`}
        />
        <div className="card">
          <div className="kpi-label">Stundenlohn</div>
          <div className="kpi-value num">{hourlyText(o.hourly)}</div>
          <div className="kpi-hint">{hourlyHint(o.hourly)}</div>
          <SampleHint hint={o.hourly.sample.hint} />
        </div>
        <Kpi label="Spielzeit" value={formatMinutes(o.playMinutes)} />
        <Kpi
          label="Gewertete Spiele"
          value={formatInt(o.count)}
          hint={`${o.cashCount} Cash · ${o.tournamentCount} Turniere`}
        />
      </div>
      <div className="grid two mt">
        <Card title="Kumulierter Nettogewinn">
          <LineChart
            ariaLabel="Kumulierter Nettogewinn"
            format={(v) => formatEuro(v, { signed: true })}
            points={s.timeline.map((p) => ({
              key: p.key,
              label: formatBucket(p.key),
              value: p.cumulativeCents,
            }))}
          />
        </Card>
        <Card title="Gewinn je Zeitraum">
          <Tabs
            value={bucket}
            onChange={onBucket}
            tabs={[
              { value: 'day', label: 'Tag' },
              { value: 'week', label: 'Woche' },
              { value: 'month', label: 'Monat' },
              { value: 'year', label: 'Jahr' },
            ]}
          />
          <BarChart
            ariaLabel="Nettogewinn je Zeitraum"
            format={(v) => formatEuro(v, { signed: true })}
            points={pts}
          />
        </Card>
      </div>
      <div className="grid three-cols mt">
        <GroupTable title="Nach Plattform" groups={o.byPlatform} />
        <GroupTable title="Nach Format" groups={o.byFormat} />
        <GroupTable title="Nach Variante" groups={o.byVariant} />
      </div>
    </>
  );
}

function GroupTable({ title, groups }: { title: string; groups: Group[] }) {
  return (
    <Card title={title}>
      {groups.length === 0 ? (
        <span className="muted">–</span>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th />
              <th className="r">Spiele</th>
              <th className="r">Netto</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <tr key={g.key}>
                <td>{g.label}</td>
                <td className="r num">{formatInt(g.count)}</td>
                <td className="r">
                  <Money cents={g.netCents} signed />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function CashView({ s }: { s: StatsResponse }) {
  const c = s.cash;
  if (c.sessions === 0 && c.incomplete === 0)
    return (
      <Card>
        <EmptyState title="Keine Cashgames in dieser Auswahl" />
      </Card>
    );
  return (
    <>
      <div className="grid kpis">
        <Kpi
          label="Netto Cashgame"
          value={formatEuro(c.netCents, { signed: true })}
          tone={c.netCents >= 0 ? 'profit' : 'loss'}
          hint={`Tischergebnis ${formatEuro(c.grossCents, { signed: true })}`}
        />
        <div className="card">
          <div className="kpi-label">BB/100</div>
          <div className="kpi-value num">{c.bb100 === null ? '–' : formatDecimal(c.bb100)}</div>
          <div className="kpi-hint">
            {formatInt(c.hands)} Hände
            {c.bb100BasedOn < c.sessions
              ? ` · ${c.bb100BasedOn} von ${c.sessions} Sessions mit Händezahl`
              : ''}
          </div>
          <SampleHint hint={c.bb100Sample.hint} />
        </div>
        <div className="card">
          <div className="kpi-label">Stundenlohn</div>
          <div className="kpi-value num">{hourlyText(c.hourly)}</div>
          <div className="kpi-hint">{hourlyHint(c.hourly)}</div>
          <SampleHint hint={c.hourly.sample.hint} />
        </div>
        <Kpi
          label="Rake & Gebühren"
          value={formatEuro(-c.feesChargedCents)}
          hint={
            c.rakeAttributedCents
              ? `zusätzlich im Ergebnis enthaltener Rake: ${formatEuro(c.rakeAttributedCents)}`
              : 'separat belastete Gebühren'
          }
        />
        <Kpi
          label="Sessions"
          value={formatInt(c.sessions)}
          hint={c.incomplete ? `${c.incomplete} unvollständig (nicht gewertet)` : undefined}
        />
      </div>
      <Card title="Nach Limit" className="mt">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Limit</th>
                <th className="r">Sessions</th>
                <th className="r">Hände</th>
                <th className="r">BB/100</th>
                <th className="r">Netto</th>
              </tr>
            </thead>
            <tbody>
              {c.byLimit.map((l) => (
                <tr key={l.key}>
                  <td>{l.label}</td>
                  <td className="r num">{formatInt(l.count)}</td>
                  <td className="r num">{formatInt(l.hands)}</td>
                  <td className="r num">{l.bb100 === null ? '–' : formatDecimal(l.bb100)}</td>
                  <td className="r">
                    <Money cents={l.netCents} signed />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

function TournamentView({ s }: { s: StatsResponse }) {
  const t = s.tournaments;
  if (t.count === 0 && t.running === 0)
    return (
      <Card>
        <EmptyState title="Keine Turniere in dieser Auswahl" />
      </Card>
    );
  return (
    <>
      <div className="grid kpis">
        <Kpi
          label="Netto Turniere"
          value={formatEuro(t.netCents, { signed: true })}
          tone={t.netCents >= 0 ? 'profit' : 'loss'}
          hint={`${t.count} beendet${t.running ? ` · ${t.running} laufend` : ''}`}
        />
        <div className="card">
          <div className="kpi-label">ROI</div>
          <div className="kpi-value num">{formatPercent(t.roi, { signed: true })}</div>
          <div className="kpi-hint">inkl. Gebühren</div>
          <SampleHint hint={t.roiSample.hint} />
        </div>
        <div className="card">
          <div className="kpi-label">ITM</div>
          <div className="kpi-value num">{formatPercent(t.itm)}</div>
          <div className="kpi-hint">{t.itmCount} bezahlte Platzierungen</div>
          <SampleHint hint={t.itmSample.hint} />
        </div>
        <Kpi
          label="ABI"
          value={formatEuroOrDash(t.abiCents)}
          hint={`ohne Gebühr ${formatEuroOrDash(t.abiWithoutFeeCents)}`}
        />
        <Kpi
          label="Investition"
          value={formatEuro(t.investmentCents)}
          hint={`davon Gebühren ${formatEuro(t.feesCents)}`}
        />
        <Kpi
          label="Rückfluss"
          value={formatEuro(t.returnCents)}
          hint={t.bountyCents ? `davon Bounties ${formatEuro(t.bountyCents)}` : undefined}
        />
        <Kpi
          label="Größter Gewinn"
          value={formatEuroOrDash(t.biggestWinCents)}
          hint={t.biggestWinName ?? undefined}
        />
        <Kpi
          label="Ø Platzierung"
          value={t.avgPosition === null ? '–' : formatDecimal(t.avgPosition)}
          hint={
            t.avgRelativePosition !== null
              ? `Ø relativ: Top ${formatPercent(t.avgRelativePosition)}`
              : t.positionBasedOn
                ? undefined
                : 'keine Platzierungen erfasst'
          }
        />
        <div className="card">
          <div className="kpi-label">Stundenlohn</div>
          <div className="kpi-value num">{hourlyText(t.hourly)}</div>
          <div className="kpi-hint">{hourlyHint(t.hourly)}</div>
          <SampleHint hint={t.hourly.sample.hint} />
        </div>
      </div>
      <div className="grid two mt">
        <TGroupTable title="Nach Buy-in-Stufe (inkl. Gebühr)" groups={t.byBuyinLevel} />
        <TGroupTable title="Nach Format" groups={t.byFormat} />
      </div>
      {t.spin && (
        <Card title="Spin & Go" className="mt">
          <dl className="facts">
            <dt>Spins</dt>
            <dd className="num">{formatInt(t.spin.count)}</dd>
            <dt>Siege</dt>
            <dd className="num">
              {formatInt(t.spin.wins)} ({formatPercent(t.spin.winRate)})
            </dd>
            <dt>Multiplikatoren</dt>
            <dd className="num">
              {t.spin.multipliers.length
                ? t.spin.multipliers.map((m) => `×${m.multiplier}: ${m.count}`).join(' · ')
                : '–'}
            </dd>
          </dl>
        </Card>
      )}
    </>
  );
}

function TGroupTable({ title, groups }: { title: string; groups: TournamentGroup[] }) {
  return (
    <Card title={title}>
      <table className="table">
        <thead>
          <tr>
            <th />
            <th className="r">Anzahl</th>
            <th className="r">ROI</th>
            <th className="r">Netto</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <tr key={g.key}>
              <td>{g.label}</td>
              <td className="r num">{formatInt(g.count)}</td>
              <td className="r num">{formatPercent(g.roi, { signed: true })}</td>
              <td className="r">
                <Money cents={g.netCents} signed />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
