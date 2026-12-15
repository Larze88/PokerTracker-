import { useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Download, RotateCcw, Trash2, Upload } from 'lucide-react';
import {
  BACKUP_TRIGGER_LABEL,
  type BackupInfo,
  type BackupOverview,
  type RestoreResult,
} from '@poker/shared';
import { api, uploadFile } from '../api/client';
import { useSave } from '../api/hooks';
import { ErrorBanner, FormActions, Modal, TextInput, fieldErrors } from '../components/forms';
import { Card, PageHeader } from '../components/ui';
import { formatDateTime } from '../format';
import { formatBytes } from './ImportPage';

const useBackups = () =>
  useQuery({
    queryKey: ['backups'],
    queryFn: () => api<BackupOverview>('/backups'),
    refetchInterval: (q) => (q.state.data?.busy ? 2000 : false),
  });

export function BackupPage() {
  const backups = useBackups();
  const qc = useQueryClient();
  const create = useSave<void, BackupInfo>('POST', '/backups');
  const del = useSave<{ file: string }>('DELETE', (b) => `/backups/${encodeURIComponent(b.file)}`);
  const [restore, setRestore] = useState<BackupInfo | null>(null);
  const [settings, setSettings] = useState(false);
  const [done, setDone] = useState<RestoreResult | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const upload = useMutation({
    mutationFn: (f: File) => uploadFile<BackupInfo>('/backups/upload', f, 'application/gzip'),
    onSuccess: (b) => {
      void qc.invalidateQueries({ queryKey: ['backups'] });
      setRestore(b);
    },
  });
  const d = backups.data;
  const ok = d?.items.filter((b) => b.status === 'ok') ?? [];
  const last = ok[0];

  return (
    <>
      <PageHeader
        title="Backup & Export"
        subtitle="Tägliche Sicherung auf dem Raspberry Pi, Kopie per Windows-Agent nach OneDrive"
        actions={
          <button
            className="btn primary"
            disabled={create.isPending || d?.busy}
            onClick={() => create.mutate()}
          >
            <Archive size={16} /> {create.isPending ? 'Sichert …' : 'Jetzt sichern'}
          </button>
        }
      />
      {done && (
        <div className="alert success">
          Daten aus „{done.restoredFrom}“ (Stand {formatDateTime(done.backupCreatedAt)}) wiederhergestellt.
          Der vorherige Stand wurde als „{done.preRestoreBackup}“ gesichert.
        </div>
      )}
      <ErrorBanner error={create.error ?? del.error ?? upload.error} />
      <div className="grid two">
        <Card title="Status">
          {d && (
            <dl className="facts">
              <dt>Letzte Sicherung</dt>
              <dd>
                {last ? (
                  <>
                    {formatDateTime(last.startedAt)} <span className="badge ok">geprüft</span>
                  </>
                ) : (
                  <span className="badge warn">noch keine</span>
                )}
              </dd>
              <dt>Nächste automatische</dt>
              <dd>
                {!d.nextRunAt
                  ? '–'
                  : Date.parse(d.nextRunAt) <= Date.now() + 5 * 60_000
                    ? 'in Kürze (wird nachgeholt)'
                    : formatDateTime(d.nextRunAt)}
              </dd>
              <dt>Zeitplan</dt>
              <dd>
                täglich {d.settings.dailyTime} Uhr, {d.settings.retentionDays} Tage aufbewahren{' '}
                <button className="btn small ghost" onClick={() => setSettings(true)}>
                  ändern
                </button>
              </dd>
              <dt>OneDrive-Kopie</dt>
              <dd>
                {ok.some((b) => b.pickedUpAt)
                  ? `zuletzt ${formatDateTime(ok.find((b) => b.pickedUpAt)!.pickedUpAt!)}`
                  : 'noch nicht – Windows-Agent mit „Backups abholen“ einrichten'}
              </dd>
              <dt>Belegter Platz</dt>
              <dd>{formatBytes(d.totalBytes)}</dd>
              {d.lastRestore && (
                <>
                  <dt>Letzte Wiederherstellung</dt>
                  <dd>
                    {formatDateTime(d.lastRestore.at)} (Stand {formatDateTime(d.lastRestore.backupCreatedAt)})
                  </dd>
                </>
              )}
            </dl>
          )}
          <p className="small muted">
            Gesichert werden alle Pokerdaten und die Originaldateien der Importe. Passwort, Anmeldungen und
            Gerätezugänge sind bewusst nicht enthalten. Jede Sicherung wird nach dem Schreiben vollständig
            geprüft.
          </p>
        </Card>
        <Card title="Datenexport (Excel)">
          <ExportForm />
        </Card>
      </div>
      <Card
        className="mt"
        title="Sicherungen"
        actions={
          <>
            <button className="btn small" disabled={upload.isPending} onClick={() => input.current?.click()}>
              <Upload size={14} /> {upload.isPending ? 'Prüft …' : 'Backup hochladen'}
            </button>
            <input
              ref={input}
              type="file"
              hidden
              accept=".gz,.tar.gz,application/gzip"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) upload.mutate(f);
                e.target.value = '';
              }}
            />
          </>
        }
      >
        {d?.items.length === 0 ? (
          <p className="muted">Noch keine Sicherung vorhanden.</p>
        ) : (
          <ul className="list">
            {d?.items.map((b) => (
              <li key={b.id}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="strong">
                    {formatDateTime(b.startedAt)}{' '}
                    <span className="badge">{BACKUP_TRIGGER_LABEL[b.trigger]}</span>{' '}
                    {b.status === 'failed' && <span className="badge loss">fehlgeschlagen</span>}
                    {b.status === 'running' && <span className="badge warn">läuft …</span>}
                  </div>
                  <div className="small muted ellipsis">
                    {b.status === 'failed'
                      ? b.errorMessage
                      : `${b.fileName ?? ''}${b.sizeBytes ? ` · ${formatBytes(b.sizeBytes)}` : ''}${
                          b.pickedUpAt ? ' · in OneDrive' : ''
                        }`}
                  </div>
                </div>
                {b.status === 'ok' && b.fileName && (
                  <>
                    <a
                      className="btn ghost icon"
                      href={`/api/backups/${encodeURIComponent(b.fileName)}/download`}
                      aria-label="Herunterladen"
                      title="Herunterladen"
                    >
                      <Download size={16} />
                    </a>
                    <button
                      className="btn ghost icon"
                      aria-label="Wiederherstellen"
                      title="Wiederherstellen"
                      disabled={d.busy}
                      onClick={() => setRestore(b)}
                    >
                      <RotateCcw size={16} />
                    </button>
                    <button
                      className="btn ghost icon"
                      aria-label="Löschen"
                      title="Löschen"
                      onClick={() =>
                        window.confirm(`Sicherung vom ${formatDateTime(b.startedAt)} löschen?`) &&
                        del.mutate({ file: b.fileName! })
                      }
                    >
                      <Trash2 size={16} />
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        {d && (
          <p className="small muted">
            Notfall ohne Weboberfläche: Backup-Datei (.tar.gz) in den Ordner{' '}
            <span className="mono">restore</span> im Add-on-Konfigurationsordner legen (Samba:{' '}
            <span className="mono">addon_configs</span>) und das Add-on neu starten.
          </p>
        )}
      </Card>
      {restore && (
        <RestoreDialog
          backup={restore}
          onClose={() => setRestore(null)}
          onDone={(r) => {
            setDone(r);
            setRestore(null);
          }}
        />
      )}
      {settings && d && <SettingsDialog current={d.settings} onClose={() => setSettings(false)} />}
    </>
  );
}

function ExportForm() {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const q = new URLSearchParams();
  if (from) q.set('from', from);
  if (to) q.set('to', to);
  return (
    <div className="form">
      <p className="small muted">
        Excel-Datei mit Übersicht, Konten, Cashgames, Turnieren und allen Buchungen – Beträge als Zahlen, zum
        Weiterrechnen in Excel.
      </p>
      <div className="form-grid">
        <TextInput label="Von (optional)" type="date" value={from} onChange={setFrom} />
        <TextInput label="Bis (optional)" type="date" value={to} onChange={setTo} />
      </div>
      <div className="form-actions">
        <span style={{ flex: 1 }} />
        <a className="btn primary" href={`/api/export/xlsx${q.size ? `?${q}` : ''}`} download>
          <Download size={16} /> XLSX herunterladen
        </a>
      </div>
    </div>
  );
}

function RestoreDialog({
  backup,
  onClose,
  onDone,
}: {
  backup: BackupInfo;
  onClose: () => void;
  onDone: (r: RestoreResult) => void;
}) {
  const [confirm, setConfirm] = useState('');
  const run = useSave<{ confirm: string }, RestoreResult>(
    'POST',
    `/backups/${encodeURIComponent(backup.fileName!)}/restore`,
  );
  const errs = fieldErrors(run.error);
  function submit(e: FormEvent) {
    e.preventDefault();
    run.mutate({ confirm }, { onSuccess: onDone });
  }
  return (
    <Modal title="Wiederherstellen" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <ErrorBanner error={run.error} />
        <p>
          Alle Pokerdaten (Sessions, Konten, Buchungen, Ziele, Importe) werden durch den Stand vom{' '}
          <b>{formatDateTime(backup.startedAt)}</b> ersetzt.
        </p>
        <div className="alert warn">
          Vorher wird automatisch eine Sicherung des aktuellen Stands erstellt – damit lässt sich die
          Wiederherstellung rückgängig machen. Benutzerkonto und Gerätezugänge bleiben unverändert.
        </div>
        <TextInput
          label="Zur Bestätigung WIEDERHERSTELLEN eingeben"
          value={confirm}
          onChange={setConfirm}
          error={errs.confirm}
          autoFocus
        />
        <FormActions busy={run.isPending} onCancel={onClose} submitLabel="Wiederherstellen" />
      </form>
    </Modal>
  );
}

function SettingsDialog({ current, onClose }: { current: BackupOverview['settings']; onClose: () => void }) {
  const [time, setTime] = useState(current.dailyTime);
  const [days, setDays] = useState(String(current.retentionDays));
  const save = useSave<unknown>('PUT', '/backups/settings');
  const errs = fieldErrors(save.error);
  return (
    <Modal title="Zeitplan" onClose={onClose}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ dailyTime: time, retentionDays: days }, { onSuccess: onClose });
        }}
      >
        <ErrorBanner error={save.error} />
        <TextInput
          label="Uhrzeit der täglichen Sicherung"
          type="time"
          value={time}
          onChange={setTime}
          error={errs.dailyTime}
        />
        <TextInput
          label="Aufbewahrung (Tage)"
          type="number"
          inputMode="numeric"
          value={days}
          onChange={setDays}
          error={errs.retentionDays}
          hint="Die neueste geprüfte Sicherung wird nie automatisch gelöscht."
        />
        <FormActions busy={save.isPending} onCancel={onClose} />
      </form>
    </Modal>
  );
}
