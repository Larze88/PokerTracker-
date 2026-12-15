import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { PASSWORD_MIN_LENGTH, type SystemInfo } from '@poker/shared';
import { api, ApiError } from '../api/client';
import { useAuthStatus, useRefreshAuth } from '../auth/useAuth';
import { Card, Field, PageHeader } from '../components/ui';
import { formatDateTime } from '../format';

const SECTIONS: { label: string; to?: string; milestone?: string }[] = [
  { label: 'Benutzerkonto', to: '/einstellungen/konto' },
  { label: 'Pokerplattformen', to: '/einstellungen/plattformen' },
  { label: 'Import', to: '/einstellungen/import' },
  { label: 'Importfehler & Konflikte', to: '/einstellungen/import?tab=fehler' },
  { label: 'Windows-Import-Agent', to: '/einstellungen/agent' },
  { label: 'Backup & Wiederherstellung', to: '/einstellungen/backup' },
  { label: 'Datenexport (XLSX)', to: '/einstellungen/backup' },
];

export function EinstellungenPage() {
  const info = useQuery({ queryKey: ['system', 'info'], queryFn: () => api<SystemInfo>('/system/info') });
  const auth = useAuthStatus();
  return (
    <>
      <PageHeader title="Einstellungen" />
      <div className="grid two">
        <Card title="Bereiche">
          <ul className="list">
            {SECTIONS.map((s) => (
              <li key={s.label}>
                {s.to ? (
                  <Link to={s.to} className="row">
                    <span style={{ flex: 1 }}>{s.label}</span>
                    <ChevronRight size={18} className="muted" aria-hidden />
                  </Link>
                ) : (
                  <>
                    <span className="muted">{s.label}</span>
                    <span className="badge">{s.milestone}</span>
                  </>
                )}
              </li>
            ))}
          </ul>
        </Card>
        <Card title="System">
          {info.data ? (
            <dl className="facts">
              <dt>App-Version</dt>
              <dd className="num">{info.data.appVersion}</dd>
              <dt>Datenbank-Schema</dt>
              <dd className="num">v{info.data.schemaVersion}</dd>
              <dt>Zeitzone</dt>
              <dd>{info.data.timezone}</dd>
              <dt>Node.js</dt>
              <dd className="num">{info.data.nodeVersion}</dd>
              <dt>Gestartet</dt>
              <dd>{formatDateTime(info.data.startedAt)}</dd>
              <dt>Verbindung</dt>
              <dd>
                {auth.data?.secureContext ? (
                  <span className="badge ok">HTTPS (Tailscale)</span>
                ) : (
                  <span className="badge warn">HTTP (LAN)</span>
                )}
              </dd>
            </dl>
          ) : (
            <span className="muted">{info.isError ? 'Systeminformationen nicht verfügbar.' : 'Lädt …'}</span>
          )}
        </Card>
      </div>
    </>
  );
}

export function KontoPage() {
  const { data } = useAuthStatus();
  const refresh = useRefreshAuth();
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  const [repeat, setRepeat] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    setFields({});
    setMessage(null);
    if (newPassword !== repeat) {
      setFields({ repeat: 'Die Passwörter stimmen nicht überein.' });
      return;
    }
    setBusy(true);
    try {
      await api('/auth/password', { method: 'POST', body: { currentPassword, newPassword } });
      setCurrent('');
      setNew('');
      setRepeat('');
      setMessage({ kind: 'success', text: 'Passwort geändert. Andere Geräte wurden abgemeldet.' });
    } catch (err) {
      if (err instanceof ApiError) {
        setFields(err.fields);
        if (err.code !== 'VALIDATION_FAILED') setMessage({ kind: 'error', text: err.message });
      }
    } finally {
      setBusy(false);
    }
  }

  async function logoutAll() {
    if (!window.confirm('Wirklich alle Geräte abmelden (auch dieses)?')) return;
    await api('/auth/logout-all', { method: 'POST' });
    await refresh();
  }

  return (
    <>
      <PageHeader title="Benutzerkonto" subtitle={`Angemeldet als ${data?.user?.username ?? ''}`} />
      <div className="grid two">
        <Card title="Passwort ändern">
          <form className="form" onSubmit={changePassword}>
            {message && <div className={`alert ${message.kind}`}>{message.text}</div>}
            <Field
              label="Aktuelles Passwort"
              name="currentPassword"
              type="password"
              value={currentPassword}
              onChange={setCurrent}
              error={fields.currentPassword}
              autoComplete="current-password"
            />
            <Field
              label="Neues Passwort"
              name="newPassword"
              type="password"
              value={newPassword}
              onChange={setNew}
              error={fields.newPassword}
              hint={`Mindestens ${PASSWORD_MIN_LENGTH} Zeichen`}
              autoComplete="new-password"
            />
            <Field
              label="Neues Passwort wiederholen"
              name="repeat"
              type="password"
              value={repeat}
              onChange={setRepeat}
              error={fields.repeat}
              autoComplete="new-password"
            />
            <div>
              <button
                className="btn primary"
                type="submit"
                disabled={busy || !currentPassword || !newPassword}
              >
                Passwort ändern
              </button>
            </div>
          </form>
        </Card>
        <Card title="Sitzungen">
          <p className="muted" style={{ marginTop: 0 }}>
            Meldet alle Browser und installierten Apps ab, z. B. nach dem Verlust eines Geräts.
          </p>
          <button className="btn" onClick={logoutAll}>
            Alle Geräte abmelden
          </button>
        </Card>
      </div>
    </>
  );
}
