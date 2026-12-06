import { useState, type FormEvent } from 'react';
import { PASSWORD_MIN_LENGTH } from '@poker/shared';
import { api, ApiError } from '../api/client';
import { useRefreshAuth } from '../auth/useAuth';
import { Field } from '../components/ui';

export function SetupPage({ mode }: { mode: 'initial' | 'reset' }) {
  const refresh = useRefreshAuth();
  const [setupCode, setSetupCode] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setFields({});
    if (password !== repeat) {
      setFields({ repeat: 'Die Passwörter stimmen nicht überein.' });
      return;
    }
    setBusy(true);
    try {
      await api('/auth/setup', { method: 'POST', body: { setupCode, username, password } });
      await refresh();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.code === 'VALIDATION_FAILED' ? null : err.message);
        setFields(err.fields);
      } else setError('Einrichtung fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-screen">
      <form className="auth-card form" onSubmit={submit}>
        <div className="brand">
          <img src="/favicon.svg" alt="" />
          Poker-Tracker
        </div>
        <h1>{mode === 'initial' ? 'Ersteinrichtung' : 'Passwort zurücksetzen'}</h1>
        <p className="intro">
          Den Einrichtungscode findest du im Log des Add-ons (Home Assistant → Einstellungen → Add-ons →
          Poker-Tracker → Protokoll).
        </p>
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        <Field
          label="Einrichtungscode"
          name="setupCode"
          value={setupCode}
          onChange={setSetupCode}
          error={fields.setupCode}
          autoComplete="one-time-code"
          autoFocus
        />
        <Field
          label="Benutzername"
          name="username"
          value={username}
          onChange={setUsername}
          error={fields.username}
          autoComplete="username"
        />
        <Field
          label="Passwort"
          name="password"
          type="password"
          value={password}
          onChange={setPassword}
          error={fields.password}
          hint={`Mindestens ${PASSWORD_MIN_LENGTH} Zeichen`}
          autoComplete="new-password"
        />
        <Field
          label="Passwort wiederholen"
          name="repeat"
          type="password"
          value={repeat}
          onChange={setRepeat}
          error={fields.repeat}
          autoComplete="new-password"
        />
        <button className="btn primary" type="submit" disabled={busy || !setupCode || !username || !password}>
          {busy ? 'Speichern …' : mode === 'initial' ? 'Einrichten' : 'Passwort setzen'}
        </button>
      </form>
    </div>
  );
}
