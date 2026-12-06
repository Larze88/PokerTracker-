import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../api/client';
import { useRefreshAuth } from '../auth/useAuth';
import { Field } from '../components/ui';

export function LoginPage() {
  const refresh = useRefreshAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/auth/login', { method: 'POST', body: { username, password } });
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Anmeldung fehlgeschlagen.');
      setPassword('');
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
        <h1>Anmelden</h1>
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        <Field
          label="Benutzername"
          name="username"
          value={username}
          onChange={setUsername}
          autoComplete="username"
          autoFocus
        />
        <Field
          label="Passwort"
          name="password"
          type="password"
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
        />
        <button className="btn primary" type="submit" disabled={busy || !username || !password}>
          {busy ? 'Anmelden …' : 'Anmelden'}
        </button>
      </form>
    </div>
  );
}
