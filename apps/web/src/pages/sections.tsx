import { Link } from 'react-router';
import { ChevronRight, LogOut } from 'lucide-react';
import { Card, PageHeader, Placeholder } from '../components/ui';
import { MORE_NAV } from '../layout/nav';
import { useLogout } from '../layout/AppLayout';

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
