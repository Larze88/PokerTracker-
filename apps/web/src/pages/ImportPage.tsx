import { useRef, useState, type DragEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Download, FileText, RefreshCw, Upload } from 'lucide-react';
import {
  IMPORT_STATUS_LABEL,
  type ImportConflict,
  type ImportError,
  type ImportFile,
  type ImportFileStatus,
  type ImportResult,
} from '@poker/shared';
import { api, uploadFile } from '../api/client';
import { useSave } from '../api/hooks';
import { EmptyState, ErrorBanner, TextArea, TextInput } from '../components/forms';
import { Card, PageHeader, Tabs } from '../components/ui';
import { formatDateTime, formatInt } from '../format';

type Tab = 'neu' | 'dateien' | 'fehler' | 'konflikte';

const TEMPLATES = [
  {
    key: 'cashgames',
    title: 'Cashgames',
    text: 'Eine Zeile je Cashgame-Sitzung (Buy-in, Cashout, Blinds, Zeiten).',
  },
  {
    key: 'turniere',
    title: 'Turniere',
    text: 'Eine Zeile je Turnierteilnahme (Buy-in, Gebühr, Platz, Preisgeld).',
  },
  { key: 'buchungen', title: 'Buchungen', text: 'Einzahlungen, Auszahlungen, Bonus, Gebühren, Korrekturen.' },
];

const STATUS_CLASS: Partial<Record<ImportFileStatus, string>> = {
  parsed: 'ok',
  partially_parsed: 'warn',
  failed: 'loss',
};

export const useImportFiles = () =>
  useQuery({
    queryKey: ['import', 'files'],
    queryFn: () => api<{ items: ImportFile[]; total: number }>('/import/files?limit=200'),
  });
const useImportErrors = (all: boolean) =>
  useQuery({
    queryKey: ['import', 'errors', all],
    queryFn: () => api<ImportError[]>(`/import/errors${all ? '?all=1' : ''}`),
  });
const useConflicts = () =>
  useQuery({ queryKey: ['import', 'conflicts'], queryFn: () => api<ImportConflict[]>('/import/conflicts') });

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} KB`;
  return `${(n / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`;
}

export function ImportPage() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab | null) ?? 'neu';
  const errors = useImportErrors(false);
  const conflicts = useConflicts();
  const nErr = errors.data?.length ?? 0;
  const nConf = conflicts.data?.length ?? 0;
  return (
    <>
      <PageHeader title="Import" subtitle="Dateien hochladen, Fehler prüfen, Konflikte entscheiden" />
      <div className="page-tabs">
        <Tabs
          value={tab}
          onChange={(t) => setParams(t === 'neu' ? {} : { tab: t }, { replace: true })}
          tabs={[
            { value: 'neu', label: 'Neuer Import' },
            { value: 'dateien', label: 'Dateien' },
            { value: 'fehler', label: nErr ? `Fehler (${nErr})` : 'Fehler' },
            { value: 'konflikte', label: nConf ? `Konflikte (${nConf})` : 'Konflikte' },
          ]}
        />
      </div>
      {tab === 'neu' && <NewImport />}
      {tab === 'dateien' && <FileList />}
      {tab === 'fehler' && <ErrorList />}
      {tab === 'konflikte' && <ConflictList />}
    </>
  );
}

function ResultBox({ results }: { results: { name: string; res?: ImportResult; error?: unknown }[] }) {
  if (!results.length) return null;
  return (
    <Card title="Ergebnis">
      <ul className="list">
        {results.map((r, i) => (
          <li key={i}>
            <div style={{ minWidth: 0 }}>
              <div className="strong ellipsis">{r.name}</div>
              {r.error ? (
                <ErrorBanner error={r.error} />
              ) : r.res?.duplicate ? (
                <div className="small muted">
                  Diese Datei wurde bereits am {formatDateTime(r.res.file.receivedAt)} importiert – keine
                  Änderung.
                </div>
              ) : (
                r.res && <FileSummary f={r.res.file} />
              )}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function FileSummary({ f }: { f: ImportFile }) {
  const s = f.stats;
  return (
    <div className="small muted">
      <span className={`badge ${STATUS_CLASS[f.status] ?? ''}`}>{IMPORT_STATUS_LABEL[f.status]}</span>{' '}
      {s
        ? [
            `${formatInt(s.rows)} Zeilen`,
            s.created && `${formatInt(s.created)} neu`,
            s.updated && `${formatInt(s.updated)} aktualisiert`,
            s.unchanged && `${formatInt(s.unchanged)} unverändert`,
            s.conflicts && `${formatInt(s.conflicts)} Konflikte`,
            s.errors && `${formatInt(s.errors)} Fehler`,
          ]
            .filter(Boolean)
            .join(' · ')
        : f.message}
    </div>
  );
}

function NewImport() {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<{ name: string; res?: ImportResult; error?: unknown }[]>([]);
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const paste = useMutation({
    mutationFn: () => api<ImportResult>('/import/paste', { method: 'POST', body: { text, name } }),
    onSuccess: (res) => {
      setResults([{ name: res.file.originalName, res }]);
      setText('');
      setName('');
      void qc.invalidateQueries();
    },
  });

  async function send(files: FileList | File[]) {
    setBusy(true);
    const out: typeof results = [];
    for (const f of Array.from(files)) {
      try {
        out.push({ name: f.name, res: await uploadFile<ImportResult>('/import/upload', f) });
      } catch (error) {
        out.push({ name: f.name, error });
      }
      setResults([...out]);
    }
    setBusy(false);
    void qc.invalidateQueries();
  }
  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDrag(false);
    if (e.dataTransfer.files.length) void send(e.dataTransfer.files);
  }

  return (
    <div className="grid two">
      <div className="stack">
        <Card title="Dateien hochladen">
          <div
            className={`dropzone ${drag ? 'active' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={onDrop}
          >
            <Upload size={28} aria-hidden />
            <p>Dateien hierher ziehen oder</p>
            <button className="btn primary" disabled={busy} onClick={() => input.current?.click()}>
              {busy ? 'Lädt hoch …' : 'Dateien auswählen'}
            </button>
            <input
              ref={input}
              type="file"
              multiple
              hidden
              accept=".csv,.txt,.tsv,.xlsx,text/csv,text/plain"
              onChange={(e) => {
                if (e.target.files?.length) void send(e.target.files);
                e.target.value = '';
              }}
            />
            <p className="small muted">
              CSV oder XLSX nach den Vorlagen. Andere Dateien (z. B. Hand-Historien) werden unverändert
              gespeichert und später ausgewertet, sobald ein passendes Format unterstützt wird.
            </p>
          </div>
        </Card>
        <ResultBox results={results} />
      </div>
      <div className="stack">
        <Card title="Text einfügen">
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              paste.mutate();
            }}
          >
            <ErrorBanner error={paste.error} />
            <TextArea
              label="Tabelle (aus Excel kopiert) oder CSV"
              value={text}
              onChange={setText}
              rows={6}
              hint="Erste Zeile mit Spaltenüberschriften der Vorlage"
            />
            <TextInput label="Bezeichnung (optional)" value={name} onChange={setName} />
            <div className="form-actions">
              <span style={{ flex: 1 }} />
              <button className="btn primary" disabled={!text.trim() || paste.isPending}>
                Importieren
              </button>
            </div>
          </form>
        </Card>
        <Card title="Vorlagen">
          <ul className="list">
            {TEMPLATES.map((t) => (
              <li key={t.key}>
                <div>
                  <div className="strong">{t.title}</div>
                  <div className="small muted">{t.text}</div>
                </div>
                <a className="btn small" href={`/api/import/templates/vorlage-${t.key}.csv`} download>
                  <Download size={14} /> CSV
                </a>
              </li>
            ))}
          </ul>
          <p className="small muted">
            Spalte <b>ID</b> ausfüllen, damit spätere Korrekturen derselben Zeile den Eintrag aktualisieren
            statt einen neuen anzulegen. Beträge im Format 12,50, Datum als TT.MM.JJJJ.
          </p>
        </Card>
      </div>
    </div>
  );
}

const CHANNEL_LABEL: Record<ImportFile['channel'], string> = {
  upload: 'Upload',
  agent: 'Windows-Agent',
  paste: 'Eingefügt',
  reprocess: 'Neu verarbeitet',
};

function FileList() {
  const files = useImportFiles();
  const reprocess = useSave<{ id: number }>('POST', (b) => `/import/files/${b.id}/reprocess`);
  if (files.data?.items.length === 0)
    return (
      <Card>
        <EmptyState title="Noch keine Importe">Lade eine Datei unter „Neuer Import“ hoch.</EmptyState>
      </Card>
    );
  return (
    <Card>
      <ErrorBanner error={reprocess.error} />
      <ul className="list">
        {files.data?.items.map((f) => (
          <li key={f.id}>
            <FileText size={18} className="muted" aria-hidden />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="strong ellipsis" title={f.clientPath ?? f.originalName}>
                {f.originalName}
              </div>
              <div className="small muted">
                {formatDateTime(f.receivedAt)} · {CHANNEL_LABEL[f.channel]} · {formatBytes(f.sizeBytes)}
                {f.openErrors > 0 && ` · ${f.openErrors} offene Fehler`}
              </div>
              <FileSummary f={f} />
            </div>
            <a
              className="btn ghost icon"
              href={`/api/import/files/${f.id}/original`}
              aria-label="Original herunterladen"
              title="Original herunterladen"
            >
              <Download size={16} />
            </a>
            <button
              className="btn ghost icon"
              aria-label="Erneut verarbeiten"
              title="Erneut verarbeiten"
              disabled={reprocess.isPending}
              onClick={() => reprocess.mutate({ id: f.id })}
            >
              <RefreshCw size={16} />
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function ErrorList() {
  const [all, setAll] = useState(false);
  const errors = useImportErrors(all);
  const ignore = useSave<{ id: number }>('POST', (b) => `/import/errors/${b.id}/ignore`);
  return (
    <Card
      title="Importfehler"
      actions={
        <label className="small">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> auch erledigte
        </label>
      }
    >
      <ErrorBanner error={ignore.error} />
      {errors.data?.length === 0 ? (
        <EmptyState title="Keine offenen Fehler" />
      ) : (
        <>
          <p className="small muted">
            Fehlerhafte Zeilen wurden nicht übernommen. Korrigiere die Ursache (z. B. Konto anlegen) und
            verarbeite die Datei unter „Dateien“ erneut – oder korrigiere die Datei und lade sie neu hoch.
          </p>
          <ul className="list">
            {errors.data?.map((e) => (
              <li key={e.id} className={e.resolvedAt ? 'archived' : ''}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="strong">{e.message}</div>
                  <div className="small muted">
                    {e.fileName ?? 'unbekannte Datei'}
                    {e.row != null && ` · Zeile ${e.row}`} · {formatDateTime(e.occurredAt)}
                    {e.retryCount > 0 && ` · ${e.retryCount}× erneut versucht`}
                    {e.resolvedAt &&
                      ` · erledigt (${e.resolution === 'ignored' ? 'ignoriert' : e.resolution})`}
                  </div>
                  {e.rawRow && (
                    <div className="small mono ellipsis" title={Object.values(e.rawRow).join(' ; ')}>
                      {Object.entries(e.rawRow)
                        .filter(([, v]) => v)
                        .map(([k, v]) => `${k}: ${v}`)
                        .join(' · ')}
                    </div>
                  )}
                </div>
                {!e.resolvedAt && (
                  <button className="btn small" onClick={() => ignore.mutate({ id: e.id })}>
                    <Ban size={14} /> Ignorieren
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

function ConflictList() {
  const conflicts = useConflicts();
  const resolve = useSave<{ id: number; action: 'keep_manual' | 'accept_import' }>(
    'POST',
    (b) => `/import/conflicts/${b.id}`,
  );
  if (conflicts.data?.length === 0)
    return (
      <Card>
        <EmptyState title="Keine offenen Konflikte">
          Ein Konflikt entsteht, wenn ein Import einen von dir manuell bearbeiteten Eintrag ändern würde. Die
          App überschreibt deine Änderungen nie ohne Rückfrage.
        </EmptyState>
      </Card>
    );
  return (
    <div className="stack">
      <ErrorBanner error={resolve.error} />
      {conflicts.data?.map((c) => {
        const keys = Object.keys(c.headers).filter((k) => (c.current[k] ?? '') || (c.incoming[k] ?? ''));
        return (
          <Card
            key={c.id}
            title={c.label}
            actions={
              c.parentSessionId ? (
                <Link className="small" to={`/sessions/${c.parentSessionId}`}>
                  zur Session
                </Link>
              ) : undefined
            }
          >
            <p className="small muted">
              Aus „{c.fileName}“ · {formatDateTime(c.updatedAt)}
            </p>
            <div className="table-wrap">
              <table className="table compare">
                <thead>
                  <tr>
                    <th>Feld</th>
                    <th>Aktuell (manuell)</th>
                    <th>Import</th>
                  </tr>
                </thead>
                <tbody>
                  {keys.map((k) => {
                    const diff = (c.current[k] ?? '') !== (c.incoming[k] ?? '');
                    return (
                      <tr key={k} className={diff ? 'diff' : ''}>
                        <td>{c.headers[k]}</td>
                        <td className="num">{c.current[k] || '–'}</td>
                        <td className="num">{c.incoming[k] || '–'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="form-actions">
              <span style={{ flex: 1 }} />
              <button
                className="btn"
                disabled={resolve.isPending}
                onClick={() => resolve.mutate({ id: c.id, action: 'keep_manual' })}
              >
                Manuell behalten
              </button>
              <button
                className="btn primary"
                disabled={resolve.isPending}
                onClick={() => resolve.mutate({ id: c.id, action: 'accept_import' })}
              >
                Import übernehmen
              </button>
            </div>
          </Card>
        );
      })}
    </div>
  );
}
