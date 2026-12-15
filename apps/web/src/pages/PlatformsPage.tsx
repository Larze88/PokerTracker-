import { useState, type FormEvent } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { PLATFORM_KINDS, type Platform } from '@poker/shared';
import { usePlatforms, useSave } from '../api/hooks';
import {
  Checkbox,
  EmptyState,
  ErrorBanner,
  FormActions,
  Modal,
  Select,
  TextInput,
  fieldErrors,
} from '../components/forms';
import { Card, PageHeader } from '../components/ui';

const KIND_LABEL: Record<(typeof PLATFORM_KINDS)[number], string> = {
  online: 'Online',
  live: 'Live (Casino)',
  home: 'Homegame',
};

export function PlatformsPage() {
  const platforms = usePlatforms();
  const [dialog, setDialog] = useState<{ p?: Platform } | null>(null);
  return (
    <>
      <PageHeader
        title="Pokerplattformen"
        subtitle="Online-Räume, Casinos und Homegames"
        actions={
          <button className="btn primary" onClick={() => setDialog({})}>
            <Plus size={16} /> Plattform
          </button>
        }
      />
      <Card>
        {platforms.data?.length === 0 ? (
          <EmptyState title="Noch keine Plattform">
            Lege z. B. „bwin“, „Casino Hamburg“ oder „Homegame“ an.
          </EmptyState>
        ) : (
          <ul className="list">
            {platforms.data?.map((p) => (
              <li key={p.id} className={p.isActive ? '' : 'archived'}>
                <div>
                  <div className="strong">
                    {p.name} {!p.isActive && <span className="badge">inaktiv</span>}
                  </div>
                  <div className="small muted">
                    {KIND_LABEL[p.kind]} · {p.usageCount} Verwendungen{p.notes ? ` · ${p.notes}` : ''}
                  </div>
                </div>
                <button
                  className="btn ghost icon"
                  aria-label={`${p.name} bearbeiten`}
                  onClick={() => setDialog({ p })}
                >
                  <Pencil size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {dialog && <PlatformDialog p={dialog.p} onClose={() => setDialog(null)} />}
    </>
  );
}

function PlatformDialog({ p, onClose }: { p?: Platform | undefined; onClose: () => void }) {
  const [name, setName] = useState(p?.name ?? '');
  const [kind, setKind] = useState<(typeof PLATFORM_KINDS)[number]>(p?.kind ?? 'online');
  const [active, setActive] = useState(p?.isActive ?? true);
  const [notes, setNotes] = useState(p?.notes ?? '');
  const save = useSave<unknown>(p ? 'PUT' : 'POST', p ? `/platforms/${p.id}` : '/platforms');
  const del = useSave<void>('DELETE', `/platforms/${p?.id}`);
  const errs = fieldErrors(save.error);
  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate({ name, kind, isActive: active, notes }, { onSuccess: onClose });
  }
  return (
    <Modal title={p ? 'Plattform bearbeiten' : 'Neue Plattform'} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <ErrorBanner error={save.error ?? del.error} />
        <TextInput label="Name" value={name} onChange={setName} error={errs.name} autoFocus />
        <Select
          label="Art"
          value={kind}
          onChange={setKind}
          options={PLATFORM_KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))}
        />
        <TextInput label="Notiz" value={notes} onChange={setNotes} />
        {p && (
          <Checkbox
            label="Aktiv"
            checked={active}
            onChange={setActive}
            hint="inaktive Plattformen bleiben in Auswertungen erhalten"
          />
        )}
        <FormActions
          busy={save.isPending}
          onCancel={onClose}
          extra={
            p &&
            p.usageCount === 0 && (
              <button
                type="button"
                className="btn danger"
                onClick={() =>
                  window.confirm(`„${p.name}“ löschen?`) && del.mutate(undefined, { onSuccess: onClose })
                }
              >
                Löschen
              </button>
            )
          }
        />
      </form>
    </Modal>
  );
}
