import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Copy, KeyRound, Plus } from 'lucide-react';
import { TOKEN_SCOPES, type ApiToken, type NewApiToken } from '@poker/shared';
import { api } from '../api/client';
import { useSave } from '../api/hooks';
import {
  Checkbox,
  EmptyState,
  ErrorBanner,
  FormActions,
  Modal,
  TextInput,
  fieldErrors,
} from '../components/forms';
import { Card, PageHeader } from '../components/ui';
import { formatDateTime } from '../format';

const SCOPE_LABEL: Record<(typeof TOKEN_SCOPES)[number], string> = {
  agent_upload: 'Dateien hochladen',
  backup_pull: 'Backups abholen (OneDrive-Kopie)',
};

export function AgentPage() {
  const tokens = useQuery({ queryKey: ['tokens'], queryFn: () => api<ApiToken[]>('/tokens') });
  const revoke = useSave<{ id: number }>('DELETE', (b) => `/tokens/${b.id}`);
  const [creating, setCreating] = useState(false);
  const active = tokens.data?.filter((t) => !t.revokedAt) ?? [];
  const revoked = tokens.data?.filter((t) => t.revokedAt) ?? [];
  return (
    <>
      <PageHeader
        title="Windows-Import-Agent"
        subtitle="Gerätezugänge für den Agenten auf deinem Windows-PC"
        actions={
          <button className="btn primary" onClick={() => setCreating(true)}>
            <Plus size={16} /> Gerätezugang
          </button>
        }
      />
      <div className="grid two">
        <Card title="Gerätezugänge">
          <ErrorBanner error={revoke.error} />
          {active.length === 0 ? (
            <EmptyState title="Noch kein Gerätezugang">
              Lege einen Zugang an und trage ihn bei der Einrichtung des Agenten ein.
            </EmptyState>
          ) : (
            <ul className="list">
              {active.map((t) => (
                <li key={t.id}>
                  <KeyRound size={18} className="muted" aria-hidden />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="strong">{t.name}</div>
                    <div className="small muted">
                      <span className="mono">{t.prefix}…</span> ·{' '}
                      {t.scopes.map((s) => SCOPE_LABEL[s]).join(', ')}
                    </div>
                    <div className="small muted">
                      angelegt {formatDateTime(t.createdAt)} ·{' '}
                      {t.lastUsedAt ? `zuletzt aktiv ${formatDateTime(t.lastUsedAt)}` : 'noch nie verwendet'}
                    </div>
                  </div>
                  <button
                    className="btn small danger"
                    onClick={() =>
                      window.confirm(
                        `Zugang „${t.name}“ widerrufen? Der Agent kann sich danach nicht mehr verbinden.`,
                      ) && revoke.mutate({ id: t.id })
                    }
                  >
                    Widerrufen
                  </button>
                </li>
              ))}
            </ul>
          )}
          {revoked.length > 0 && (
            <p className="small muted">
              {revoked.length} widerrufene{revoked.length === 1 ? 'r Zugang' : ' Zugänge'} (nicht mehr
              gültig).
            </p>
          )}
        </Card>
        <Card title="So funktioniert der Agent">
          <ol className="steps">
            <li>
              Agent herunterladen: im GitHub-Repository unter „Actions“ → „Windows-Agent“ das Artefakt{' '}
              <span className="mono">poker-tracker-agent-windows</span> (ZIP) laden und entpacken.
            </li>
            <li>
              Gerätezugang anlegen und den angezeigten Schlüssel kopieren (er wird nur einmal angezeigt).
            </li>
            <li>
              <span className="mono">installieren.cmd</span> doppelklicken und Server-Adresse, Schlüssel, zu
              überwachende Ordner und optional den OneDrive-Backup-Ordner angeben. Der Agent startet danach
              bei jeder Anmeldung automatisch.
            </li>
            <li>
              Neue oder geänderte Dateien werden hochgeladen, sobald sie 5 Minuten unverändert sind – solange
              ein Spiel noch in die Datei schreibt, wartet der Agent. Ist der Server nicht erreichbar,
              versucht er es später erneut. Status auf dem PC:{' '}
              <span className="mono">http://127.0.0.1:47823/</span>
            </li>
            <li>
              Mit der Berechtigung „Backups abholen“ kopiert er die täglichen Backups in deinen
              OneDrive-Ordner.
            </li>
          </ol>
          <p className="small muted">
            Der Agent liest ausschließlich Dateien. Er meldet sich nirgends an, steuert keine Pokerprogramme
            und greift nicht in laufende Spiele ein.
          </p>
        </Card>
      </div>
      {creating && <TokenDialog onClose={() => setCreating(false)} />}
    </>
  );
}

function TokenDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('Windows-PC');
  const [scopes, setScopes] = useState<(typeof TOKEN_SCOPES)[number][]>(['agent_upload', 'backup_pull']);
  const [copied, setCopied] = useState(false);
  const save = useSave<unknown, NewApiToken>('POST', '/tokens');
  const errs = fieldErrors(save.error);
  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate({ name, scopes });
  }
  if (save.data)
    return (
      <Modal title="Gerätezugang angelegt" onClose={onClose}>
        <div className="form">
          <div className="alert warn">
            Diesen Schlüssel jetzt kopieren und im Agenten eintragen. Er wird aus Sicherheitsgründen nicht
            erneut angezeigt.
          </div>
          <code className="secret">{save.data.token}</code>
          <div className="form-actions">
            <button
              className="btn"
              onClick={() => void navigator.clipboard?.writeText(save.data.token).then(() => setCopied(true))}
            >
              <Copy size={16} /> {copied ? 'Kopiert' : 'Kopieren'}
            </button>
            <span style={{ flex: 1 }} />
            <button className="btn primary" onClick={onClose}>
              Fertig
            </button>
          </div>
        </div>
      </Modal>
    );
  return (
    <Modal title="Neuer Gerätezugang" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <ErrorBanner error={save.error} />
        <TextInput label="Gerätename" value={name} onChange={setName} error={errs.name} autoFocus />
        {TOKEN_SCOPES.map((s) => (
          <Checkbox
            key={s}
            label={SCOPE_LABEL[s]}
            checked={scopes.includes(s)}
            onChange={(on) => setScopes(on ? [...scopes, s] : scopes.filter((x) => x !== s))}
          />
        ))}
        {errs.scopes && <span className="error">{errs.scopes}</span>}
        <FormActions busy={save.isPending} onCancel={onClose} submitLabel="Anlegen" />
      </form>
    </Modal>
  );
}
