import { Link } from 'react-router';
import { ChevronRight, LogOut } from 'lucide-react';
import { Card, Kpi, PageHeader, Placeholder } from '../components/ui';
import { MORE_NAV } from '../layout/nav';
import { useLogout } from '../layout/AppLayout';

export function DashboardPage() {
  return (
    <>
      <PageHeader title="Dashboard" subtitle="Die wichtigsten Kennzahlen auf einen Blick" />
      <div className="grid kpis">
        <Kpi label="Gesamtbankroll" value="–" hint="noch keine Konten" />
        <Kpi label="Nettogewinn" value="–" hint="noch keine Sessions" />
        <Kpi label="Spielzeit" value="–" />
        <Kpi label="Sessions" value="–" />
      </div>
      <div className="grid two" style={{ marginTop: 16 }}>
        <Card title="Bankroll- und Gewinnentwicklung">
          <Placeholder title="Performance-Charts" milestone="Meilenstein M8">
            Erscheinen, sobald Buchungen und Sessions erfasst sind.
          </Placeholder>
        </Card>
        <Card title="Letzte Sessions">
          <Placeholder title="Session-Liste" milestone="Meilenstein M6" />
        </Card>
      </div>
      <div style={{ marginTop: 16 }} />
      <Card title="Nach Spielformat">
        <Placeholder title="Cash Game · MTT · Sit & Go · Spin & Go" milestone="Meilenstein M8" />
      </Card>
    </>
  );
}

export function SessionsPage() {
  return (
    <>
      <PageHeader title="Sessions" subtitle="Cashgames und Turniere, gruppiert nach Pokerabend" />
      <Placeholder title="Session- und Turnierverwaltung" milestone="Meilensteine M6–M7">
        Erfassen, Bearbeiten und Auswerten von Cashgame-Sessions und Turnieren.
      </Placeholder>
    </>
  );
}

export function BankrollPage() {
  return (
    <>
      <PageHeader title="Bankroll" subtitle="Konten, Ein-/Auszahlungen, Transfers, Rake und Gebühren" />
      <Placeholder title="Bankroll-Verwaltung" milestone="Meilenstein M5">
        Mehrere Konten, Gesamtbankroll und vollständiges Buchungsjournal.
      </Placeholder>
    </>
  );
}

export function StatistikenPage() {
  return (
    <>
      <PageHeader title="Statistiken" subtitle="Cashgame, Turniere und langfristige Entwicklung" />
      <Placeholder title="Statistiken mit kombinierbaren Filtern" milestone="Meilenstein M8" />
    </>
  );
}

export function HandanalysePage() {
  return (
    <>
      <PageHeader title="Handanalyse" subtitle="Handhistorien, Replayer, HUD-Kennzahlen, Leaks" />
      <Placeholder title="Handanalyse" milestone="Ausbaustufe 2">
        Handhistorien werden ab Ausbaustufe 1 bereits gespeichert und später ausgewertet.
      </Placeholder>
    </>
  );
}

export function ZielePage() {
  return (
    <>
      <PageHeader title="Ziele" subtitle="Spielzeitziele, eigene Ziele und Bankroll-Warnschwellen" />
      <Placeholder title="Ziele und Warnschwellen" milestone="Meilenstein M9" />
    </>
  );
}

/** Mobile Übersichtsseite für die Bereiche, die nicht in die untere Navigation passen. */
export function MehrPage() {
  const { logout, busy } = useLogout();
  return (
    <>
      <PageHeader title="Mehr" />
      <Card>
        <ul className="list">
          {MORE_NAV.map(({ to, label, icon: Icon }) => (
            <li key={to}>
              <Link to={to} className="row">
                <Icon size={18} aria-hidden />
                <span style={{ flex: 1 }}>{label}</span>
                <ChevronRight size={18} className="muted" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      </Card>
      <div style={{ marginTop: 16 }}>
        <button className="btn" onClick={logout} disabled={busy} style={{ width: '100%' }}>
          <LogOut size={16} aria-hidden /> Abmelden
        </button>
      </div>
    </>
  );
}
