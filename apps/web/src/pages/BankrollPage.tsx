import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { AlertTriangle, ArrowLeftRight, Pencil, Plus, Scale, Trash2 } from 'lucide-react';
import {
  MANUAL_TX_KINDS,
  TX_KIND_LABEL,
  type Account,
  type AccountInput,
  type ReconcileResult,
  type Transaction,
  type TransactionInput,
} from '@poker/shared';
import { useBalanceHistory, useBankroll, useCatalog, useSave, useTransactions } from '../api/hooks';
import { LineChart } from '../components/charts';
import {
  Checkbox,
  EmptyState,
  ErrorBanner,
  FormActions,
  Modal,
  MoneyInput,
  Select,
  TextInput,
  fieldErrors,
} from '../components/forms';
import { Card, Kpi, Money, PageHeader, Tabs } from '../components/ui';
import {
  centsToInput,
  formatBucket,
  formatDateTime,
  formatEuro,
  isoToLocalInput,
  localInputToIso,
  nowLocalInput,
  parseEuro,
  todayLocal,
} from '../format';

type Dialog =
  | { kind: 'account'; account?: Account }
  | { kind: 'tx'; tx?: Transaction; accountId?: number }
  | { kind: 'transfer' }
  | { kind: 'reconcile'; account: Account }
  | { kind: 'thresholds' }
  | null;

const ORIGIN_LABEL: Record<string, string> = {
  manual: 'manuell',
  derived: 'aus Session',
  reconciliation: 'Abgleich',
  import: 'Import',
};

export function BankrollPage() {
  const overview = useBankroll();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [bucket, setBucket] = useState<'day' | 'week' | 'month'>('week');
  const [accountFilter, setAccountFilter] = useState<number | ''>('');
  const history = useBalanceHistory(bucket, accountFilter || undefined);
  const data = overview.data;
  const t = data?.total;

  return (
    <>
      <PageHeader
        title="Bankroll"
        subtitle="Konten, Ein-/Auszahlungen, Transfers, Rake und Gebühren"
        actions={
          <div className="actions">
            <button
              className="btn"
              onClick={() => setDialog({ kind: 'transfer' })}
              disabled={(data?.accounts.length ?? 0) < 2}
            >
              <ArrowLeftRight size={16} /> Transfer
            </button>
            <button
              className="btn primary"
              onClick={() => setDialog({ kind: 'tx' })}
              disabled={!data?.accounts.length}
            >
              <Plus size={16} /> Buchung
            </button>
          </div>
        }
      />
      {data?.warnings.map((w) => (
        <div key={`${w.scope}-${w.accountId}`} className="alert warn" style={{ marginBottom: 12 }}>
          <AlertTriangle size={16} style={{ verticalAlign: -3 }} /> {w.name}: Kontostand{' '}
          {formatEuro(w.balanceCents)} liegt unter der Warnschwelle von {formatEuro(w.thresholdCents)}.
        </div>
      ))}
      {data && data.accounts.length === 0 ? (
        <Card>
          <EmptyState
            title="Noch kein Konto angelegt"
            action={
              <button className="btn primary" onClick={() => setDialog({ kind: 'account' })}>
                <Plus size={16} /> Erstes Konto anlegen
              </button>
            }
          >
            Lege für jede Plattform bzw. für Bargeld ein Konto mit Anfangsbestand an. Gewinne aus Sessions und
            Turnieren werden automatisch gebucht.
          </EmptyState>
        </Card>
      ) : (
        <>
          <div className="grid kpis">
            <Kpi
              label="Gesamtbankroll"
              value={t ? formatEuro(t.balanceCents) : '–'}
              hint={t ? `Anfangsbestand ${formatEuro(t.openingCents)}` : undefined}
            />
            <Kpi
              label="Nettogewinn Poker"
              value={t ? formatEuro(t.netPokerCents, { signed: true }) : '–'}
              tone={t ? (t.netPokerCents >= 0 ? 'profit' : 'loss') : ''}
              hint={t ? `Brutto ${formatEuro(t.grossPokerCents, { signed: true })}` : undefined}
            />
            <Kpi
              label="Cashflow (Ein-/Auszahlungen)"
              value={t ? formatEuro(t.cashflowCents, { signed: true }) : '–'}
              hint={
                t ? `${formatEuro(t.depositsCents)} ein · ${formatEuro(-t.withdrawalsCents)} aus` : undefined
              }
            />
            <Kpi
              label="Rake & Gebühren"
              value={t ? formatEuro(t.feesCents) : '–'}
              hint={
                t
                  ? `Turnier ${formatEuro(t.tournamentFeesCents)} · Rake ${formatEuro(t.rakeCents)} · sonst. ${formatEuro(t.otherFeesCents)}`
                  : undefined
              }
            />
            <Kpi
              label="Bonus / Rakeback"
              value={t ? formatEuro(t.bonusCents) : '–'}
              hint={
                t && t.correctionsCents
                  ? `Korrekturen ${formatEuro(t.correctionsCents, { signed: true })}`
                  : undefined
              }
            />
          </div>

          <div className="grid two" style={{ marginTop: 16 }}>
            <Card title="Konten">
              <ul className="list">
                {data?.accounts.map((a) => (
                  <li key={a.id} className={a.isArchived ? 'archived' : ''}>
                    <div style={{ minWidth: 0 }}>
                      <div className="strong">
                        {a.name} {a.isArchived && <span className="badge">archiviert</span>}
                      </div>
                      <div className="small muted">
                        {a.platformName ?? 'ohne Plattform'} · netto{' '}
                        <Money cents={a.summary.netPokerCents} signed />
                        {a.lastReconciliation && (
                          <>
                            {' '}
                            · Abgleich{' '}
                            {a.lastReconciliation.differenceCents === 0 ? (
                              <span className="profit">✓</span>
                            ) : (
                              <span className="warn-text">
                                Δ {formatEuro(a.lastReconciliation.differenceCents, { signed: true })}
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                    <div className="row-end">
                      <span className="num strong">{formatEuro(a.summary.balanceCents)}</span>
                      <button
                        className="btn ghost icon"
                        title="Kontostand abgleichen"
                        aria-label={`${a.name} abgleichen`}
                        onClick={() => setDialog({ kind: 'reconcile', account: a })}
                      >
                        <Scale size={16} />
                      </button>
                      <button
                        className="btn ghost icon"
                        title="Bearbeiten"
                        aria-label={`${a.name} bearbeiten`}
                        onClick={() => setDialog({ kind: 'account', account: a })}
                      >
                        <Pencil size={16} />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="card-actions">
                <button className="btn" onClick={() => setDialog({ kind: 'account' })}>
                  <Plus size={16} /> Konto
                </button>
                <button className="btn" onClick={() => setDialog({ kind: 'thresholds' })}>
                  <AlertTriangle size={16} /> Warnschwellen
                </button>
              </div>
            </Card>
            <Card title="Kontostand-Verlauf">
              <div className="toolbar">
                <Tabs
                  value={bucket}
                  onChange={setBucket}
                  tabs={[
                    { value: 'day', label: 'Tag' },
                    { value: 'week', label: 'Woche' },
                    { value: 'month', label: 'Monat' },
                  ]}
                />
                <select
                  className="compact"
                  value={accountFilter}
                  onChange={(e) => setAccountFilter(e.target.value ? Number(e.target.value) : '')}
                  aria-label="Konto"
                >
                  <option value="">Alle Konten</option>
                  {data?.accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <LineChart
                ariaLabel="Kontostand im Zeitverlauf"
                format={(v) => formatEuro(v)}
                points={(history.data ?? []).map((p) => ({
                  key: p.date,
                  label: formatBucket(p.date),
                  value: p.balanceCents,
                  detail: `Poker netto ${formatEuro(p.netPokerCents, { signed: true })} · Cashflow ${formatEuro(p.cashflowCents, { signed: true })}`,
                }))}
              />
            </Card>
          </div>
          <Ledger accounts={data?.accounts ?? []} onEdit={(tx) => setDialog({ kind: 'tx', tx })} />
        </>
      )}
      {dialog?.kind === 'account' && (
        <AccountDialog account={dialog.account} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'tx' && (
        <TxDialog tx={dialog.tx} accounts={data?.accounts ?? []} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'transfer' && (
        <TransferDialog accounts={data?.accounts ?? []} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'reconcile' && (
        <ReconcileDialog account={dialog.account} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'thresholds' && data && (
        <ThresholdDialog
          accounts={data.accounts}
          total={data.totalThresholdCents}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}

function Ledger({ accounts, onEdit }: { accounts: Account[]; onEdit: (tx: Transaction) => void }) {
  const [accountId, setAccountId] = useState<number | ''>('');
  const [kind, setKind] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(0);
  const limit = 50;
  const txs = useTransactions({
    accountId: accountId || undefined,
    kind: kind || undefined,
    from: from || undefined,
    to: to || undefined,
    limit,
    offset: page * limit,
  });
  const reset = () => setPage(0);
  return (
    <Card title="Buchungsjournal" className="mt">
      <div className="filters">
        <select
          value={accountId}
          onChange={(e) => (setAccountId(e.target.value ? Number(e.target.value) : ''), reset())}
          aria-label="Konto"
        >
          <option value="">Alle Konten</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <select value={kind} onChange={(e) => (setKind(e.target.value), reset())} aria-label="Buchungsart">
          <option value="">Alle Arten</option>
          <option value="poker_result">Pokerergebnisse</option>
          <option value="deposit">Einzahlungen</option>
          <option value="withdrawal">Auszahlungen</option>
          <option value="transfer">Transfers</option>
          <option value="fees">Rake & Gebühren</option>
          <option value="bonus">Bonus/Rakeback</option>
          <option value="correction">Korrekturen</option>
        </select>
        <input
          type="date"
          value={from}
          onChange={(e) => (setFrom(e.target.value), reset())}
          aria-label="Von"
        />
        <input type="date" value={to} onChange={(e) => (setTo(e.target.value), reset())} aria-label="Bis" />
      </div>
      {accountId === '' && (
        <p className="small muted">Laufender Kontostand wird angezeigt, wenn genau ein Konto gewählt ist.</p>
      )}
      {txs.data && txs.data.items.length === 0 ? (
        <EmptyState title="Keine Buchungen gefunden" />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Datum</th>
                <th>Art</th>
                <th>Beschreibung</th>
                <th className="hide-sm">Konto</th>
                <th className="r">Betrag</th>
                {accountId !== '' && <th className="r hide-sm">Saldo</th>}
                <th />
              </tr>
            </thead>
            <tbody>
              {txs.data?.items.map((tx) => (
                <tr key={tx.id}>
                  <td className="nowrap">{formatDateTime(tx.occurredAt)}</td>
                  <td>
                    {TX_KIND_LABEL[tx.kind] ?? tx.kind}
                    {tx.origin !== 'manual' && <div className="small muted">{ORIGIN_LABEL[tx.origin]}</div>}
                  </td>
                  <td>
                    {tx.parentSessionId ? (
                      <Link to={`/sessions/${tx.parentSessionId}`}>{tx.description}</Link>
                    ) : (
                      tx.description
                    )}
                    {tx.counterAccountName && (
                      <div className="small muted">Gegenkonto: {tx.counterAccountName}</div>
                    )}
                    {tx.correctionReason && <div className="small muted">Grund: {tx.correctionReason}</div>}
                  </td>
                  <td className="hide-sm">{tx.accountName}</td>
                  <td className="r">
                    <Money cents={tx.amountCents} signed />
                  </td>
                  {accountId !== '' && (
                    <td className="r num hide-sm">
                      {tx.runningBalanceCents !== null ? formatEuro(tx.runningBalanceCents) : ''}
                    </td>
                  )}
                  <td className="r">
                    {(tx.origin === 'manual' || tx.origin === 'reconciliation') && (
                      <TxRowActions tx={tx} onEdit={() => onEdit(tx)} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {txs.data && txs.data.total > limit && (
        <div className="pager">
          <button className="btn" disabled={page === 0} onClick={() => setPage(page - 1)}>
            Zurück
          </button>
          <span className="muted small">
            {page * limit + 1}–{Math.min(txs.data.total, (page + 1) * limit)} von {txs.data.total}
          </span>
          <button
            className="btn"
            disabled={(page + 1) * limit >= txs.data.total}
            onClick={() => setPage(page + 1)}
          >
            Weiter
          </button>
        </div>
      )}
    </Card>
  );
}

function TxRowActions({ tx, onEdit }: { tx: Transaction; onEdit: () => void }) {
  const del = useSave<void>('DELETE', `/transactions/${tx.id}`);
  const isTransfer = !!tx.transferGroupId;
  return (
    <span className="nowrap">
      {!isTransfer && (
        <button
          className="btn ghost icon"
          onClick={onEdit}
          aria-label="Buchung bearbeiten"
          title="Bearbeiten"
        >
          <Pencil size={15} />
        </button>
      )}
      <button
        className="btn ghost icon"
        aria-label="Buchung löschen"
        title={isTransfer ? 'Kompletten Transfer löschen' : 'Löschen'}
        onClick={() => {
          if (
            window.confirm(
              isTransfer
                ? 'Den kompletten Transfer (beide Seiten und Gebühr) löschen?'
                : 'Diese Buchung löschen?',
            )
          )
            del.mutate();
        }}
      >
        <Trash2 size={15} />
      </button>
    </span>
  );
}

function accountOptions(accounts: Account[]) {
  return accounts.filter((a) => !a.isArchived).map((a) => ({ value: a.id, label: a.name }));
}

function AccountDialog({ account, onClose }: { account?: Account | undefined; onClose: () => void }) {
  const catalog = useCatalog();
  const [name, setName] = useState(account?.name ?? '');
  const [platformId, setPlatformId] = useState<number | ''>(account?.platformId ?? '');
  const [opening, setOpening] = useState(centsToInput(account?.openingBalanceCents ?? 0));
  const [openingDate, setOpeningDate] = useState(account?.openingDate ?? todayLocal());
  const [archived, setArchived] = useState(account?.isArchived ?? false);
  const [notes, setNotes] = useState(account?.notes ?? '');
  const [local, setLocal] = useState<Record<string, string>>({});
  const save = useSave<AccountInput>(
    account ? 'PUT' : 'POST',
    account ? `/accounts/${account.id}` : '/accounts',
  );
  const del = useSave<void>('DELETE', `/accounts/${account?.id}`);
  const errs = { ...fieldErrors(save.error), ...local };

  function submit(e: FormEvent) {
    e.preventDefault();
    const cents = parseEuro(opening || '0');
    if (cents === null) return setLocal({ openingBalanceCents: 'Ungültiger Betrag' });
    setLocal({});
    save.mutate(
      {
        name,
        platformId: platformId || null,
        openingBalanceCents: cents,
        openingDate,
        isArchived: archived,
        notes,
      },
      { onSuccess: onClose },
    );
  }
  return (
    <Modal title={account ? 'Konto bearbeiten' : 'Neues Konto'} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <ErrorBanner error={save.error ?? del.error} />
        <TextInput
          label="Name"
          value={name}
          onChange={setName}
          error={errs.name}
          autoFocus
          placeholder="z. B. bwin, Bargeld"
        />
        <Select
          label="Plattform"
          value={platformId}
          onChange={setPlatformId}
          placeholder="– keine –"
          options={(catalog.data?.platforms ?? []).map((p) => ({ value: p.id, label: p.name }))}
          hint="Plattformen verwaltest du unter Einstellungen."
        />
        <div className="form-grid">
          <MoneyInput
            label="Anfangsbestand (€)"
            value={opening}
            onChange={setOpening}
            error={errs.openingBalanceCents}
          />
          <TextInput
            label="Stichtag"
            type="date"
            value={openingDate}
            onChange={setOpeningDate}
            error={errs.openingDate}
          />
        </div>
        <TextInput label="Notiz" value={notes} onChange={setNotes} />
        {account && (
          <Checkbox
            label="Archiviert"
            checked={archived}
            onChange={setArchived}
            hint="wird ausgeblendet, zählt aber weiter zur Gesamtbilanz"
          />
        )}
        <FormActions
          busy={save.isPending}
          onCancel={onClose}
          extra={
            account && (
              <button
                type="button"
                className="btn danger"
                onClick={() =>
                  window.confirm(`Konto „${account.name}“ löschen?`) &&
                  del.mutate(undefined, { onSuccess: onClose })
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

const KIND_HINT: Record<string, string> = {
  deposit: 'Geld auf das Konto eingezahlt – kein Pokergewinn.',
  withdrawal: 'Geld vom Konto ausgezahlt – kein Pokerverlust.',
  bonus: 'Bonus, Rakeback, Promotion – separat ausgewiesen.',
  rake: 'Separat belastete Rake/Time Charge (nicht im Ergebnis enthalten).',
  other_fee: 'z. B. Zahlungsgebühren, Währungsgebühren.',
  correction: 'Ausgleich einer Differenz. Betrag mit Vorzeichen, Begründung Pflicht.',
};

function TxDialog({
  tx,
  accounts,
  onClose,
}: {
  tx?: Transaction | undefined;
  accounts: Account[];
  onClose: () => void;
}) {
  const [accountId, setAccountId] = useState<number | ''>(
    tx?.accountId ?? accounts.find((a) => !a.isArchived)?.id ?? '',
  );
  const [kind, setKind] = useState<(typeof MANUAL_TX_KINDS)[number]>(
    (tx?.kind as (typeof MANUAL_TX_KINDS)[number]) ?? 'deposit',
  );
  const [amount, setAmount] = useState(
    tx ? centsToInput(tx.kind === 'correction' ? tx.amountCents : Math.abs(tx.amountCents)) : '',
  );
  const [when, setWhen] = useState(tx ? isoToLocalInput(tx.occurredAt) : nowLocalInput());
  const [description, setDescription] = useState(tx?.description ?? '');
  const [reason, setReason] = useState(tx?.correctionReason ?? '');
  const [local, setLocal] = useState<Record<string, string>>({});
  const save = useSave<TransactionInput>(
    tx ? 'PUT' : 'POST',
    tx ? `/transactions/${tx.id}` : '/transactions',
  );
  const errs = { ...fieldErrors(save.error), ...local };

  function submit(e: FormEvent) {
    e.preventDefault();
    const cents = parseEuro(amount);
    const occurredAt = localInputToIso(when);
    const l: Record<string, string> = {};
    if (cents === null || cents === 0) l.amountCents = 'Betrag eingeben';
    if (!occurredAt) l.occurredAt = 'Zeitpunkt eingeben';
    if (!accountId) l.accountId = 'Konto wählen';
    setLocal(l);
    if (Object.keys(l).length) return;
    save.mutate(
      {
        accountId: accountId as number,
        kind,
        amountCents: cents!,
        occurredAt: occurredAt!,
        description,
        correctionReason: reason,
      },
      { onSuccess: onClose },
    );
  }
  return (
    <Modal title={tx ? 'Buchung bearbeiten' : 'Neue Buchung'} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <ErrorBanner error={save.error} />
        <Select
          label="Art"
          value={kind}
          onChange={setKind}
          options={MANUAL_TX_KINDS.map((k) => ({ value: k, label: TX_KIND_LABEL[k]! }))}
          hint={KIND_HINT[kind]}
        />
        <Select
          label="Konto"
          value={accountId}
          onChange={setAccountId}
          options={accountOptions(accounts)}
          error={errs.accountId}
        />
        <div className="form-grid">
          <MoneyInput
            label={kind === 'correction' ? 'Betrag (€, mit Vorzeichen)' : 'Betrag (€)'}
            value={amount}
            onChange={setAmount}
            error={errs.amountCents}
            autoFocus
          />
          <TextInput
            label="Zeitpunkt"
            type="datetime-local"
            value={when}
            onChange={setWhen}
            error={errs.occurredAt}
          />
        </div>
        <TextInput
          label="Beschreibung"
          value={description}
          onChange={setDescription}
          error={errs.description}
        />
        {kind === 'correction' && (
          <TextInput label="Begründung" value={reason} onChange={setReason} error={errs.correctionReason} />
        )}
        <FormActions busy={save.isPending} onCancel={onClose} />
      </form>
    </Modal>
  );
}

function TransferDialog({ accounts, onClose }: { accounts: Account[]; onClose: () => void }) {
  const opts = accountOptions(accounts);
  const [from, setFrom] = useState<number | ''>(opts[0]?.value ?? '');
  const [to, setTo] = useState<number | ''>(opts[1]?.value ?? '');
  const [amount, setAmount] = useState('');
  const [fee, setFee] = useState('');
  const [when, setWhen] = useState(nowLocalInput());
  const [description, setDescription] = useState('');
  const [local, setLocal] = useState<Record<string, string>>({});
  const save = useSave<unknown>('POST', '/transfers');
  const errs = { ...fieldErrors(save.error), ...local };
  function submit(e: FormEvent) {
    e.preventDefault();
    const cents = parseEuro(amount);
    const feeCents = fee ? parseEuro(fee) : 0;
    const l: Record<string, string> = {};
    if (!cents || cents <= 0) l.amountCents = 'Betrag eingeben';
    if (feeCents === null || feeCents < 0) l.feeCents = 'Ungültige Gebühr';
    setLocal(l);
    if (Object.keys(l).length) return;
    save.mutate(
      {
        fromAccountId: from,
        toAccountId: to,
        amountCents: cents,
        feeCents,
        occurredAt: localInputToIso(when),
        description,
      },
      { onSuccess: onClose },
    );
  }
  return (
    <Modal title="Interner Transfer" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <p className="small muted" style={{ margin: 0 }}>
          Verschiebt Geld zwischen deinen Konten. Der Gesamtgewinn ändert sich dadurch nicht; eine Gebühr wird
          separat als Gebühr beim Quellkonto gebucht.
        </p>
        <ErrorBanner error={save.error} />
        <div className="form-grid">
          <Select label="Von" value={from} onChange={setFrom} options={opts} error={errs.fromAccountId} />
          <Select label="Nach" value={to} onChange={setTo} options={opts} error={errs.toAccountId} />
          <MoneyInput
            label="Betrag (€)"
            value={amount}
            onChange={setAmount}
            error={errs.amountCents}
            autoFocus
          />
          <MoneyInput label="Gebühr (€, optional)" value={fee} onChange={setFee} error={errs.feeCents} />
        </div>
        <TextInput
          label="Zeitpunkt"
          type="datetime-local"
          value={when}
          onChange={setWhen}
          error={errs.occurredAt}
        />
        <TextInput label="Beschreibung (optional)" value={description} onChange={setDescription} />
        <FormActions busy={save.isPending} onCancel={onClose} submitLabel="Transfer buchen" />
      </form>
    </Modal>
  );
}

function ReconcileDialog({ account, onClose }: { account: Account; onClose: () => void }) {
  const [observed, setObserved] = useState('');
  const [when, setWhen] = useState(nowLocalInput());
  const [book, setBook] = useState(false);
  const [reason, setReason] = useState('');
  const [result, setResult] = useState<ReconcileResult | null>(null);
  const [local, setLocal] = useState<Record<string, string>>({});
  const save = useSave<unknown, ReconcileResult>('POST', `/accounts/${account.id}/reconcile`);
  const errs = { ...fieldErrors(save.error), ...local };
  function submit(e: FormEvent) {
    e.preventDefault();
    const cents = parseEuro(observed);
    if (cents === null) return setLocal({ observedBalanceCents: 'Kontostand eingeben' });
    setLocal({});
    save.mutate(
      { observedBalanceCents: cents, observedAt: localInputToIso(when), bookCorrection: book, reason },
      { onSuccess: setResult },
    );
  }
  return (
    <Modal title={`Kontoabgleich: ${account.name}`} onClose={onClose}>
      {result ? (
        <div className="form">
          <dl className="facts">
            <dt>Berechnet</dt>
            <dd className="num">{formatEuro(result.computedBalanceCents)}</dd>
            <dt>Tatsächlich</dt>
            <dd className="num">{formatEuro(result.observedBalanceCents)}</dd>
            <dt>Differenz</dt>
            <dd>
              <Money cents={result.differenceCents} signed />
            </dd>
          </dl>
          <div
            className={`alert ${result.differenceCents === 0 ? 'success' : result.correctionTxId ? 'success' : 'warn'}`}
          >
            {result.differenceCents === 0
              ? 'Kontostand stimmt überein.'
              : result.correctionTxId
                ? 'Korrekturbuchung angelegt – der Kontostand stimmt jetzt.'
                : 'Differenz protokolliert. Prüfe fehlende Buchungen oder buche eine Korrektur.'}
          </div>
          <div className="form-actions">
            <span style={{ flex: 1 }} />
            <button className="btn primary" onClick={onClose}>
              Fertig
            </button>
          </div>
        </div>
      ) : (
        <form className="form" onSubmit={submit}>
          <p className="small muted" style={{ margin: 0 }}>
            Vergleicht den tatsächlichen Kontostand (z. B. aus dem Poker-Client) mit dem berechneten. Aktuell
            berechnet: <strong className="num">{formatEuro(account.summary.balanceCents)}</strong>
          </p>
          <ErrorBanner error={save.error} />
          <div className="form-grid">
            <MoneyInput
              label="Tatsächlicher Kontostand (€)"
              value={observed}
              onChange={setObserved}
              error={errs.observedBalanceCents}
              autoFocus
            />
            <TextInput label="Stand vom" type="datetime-local" value={when} onChange={setWhen} />
          </div>
          <Checkbox label="Differenz als Korrektur buchen" checked={book} onChange={setBook} />
          {book && <TextInput label="Begründung" value={reason} onChange={setReason} error={errs.reason} />}
          <FormActions busy={save.isPending} onCancel={onClose} submitLabel="Abgleichen" />
        </form>
      )}
    </Modal>
  );
}

function ThresholdDialog({
  accounts,
  total,
  onClose,
}: {
  accounts: Account[];
  total: number | null;
  onClose: () => void;
}) {
  const [totalText, setTotal] = useState(centsToInput(total));
  const [perAccount, setPer] = useState<Record<number, string>>(
    Object.fromEntries(accounts.map((a) => [a.id, centsToInput(a.threshold)])),
  );
  const [local, setLocal] = useState('');
  const save = useSave<unknown>('PUT', '/bankroll/thresholds');
  function submit(e: FormEvent) {
    e.preventDefault();
    const t = totalText.trim() ? parseEuro(totalText) : null;
    if (totalText.trim() && t === null) return setLocal('Ungültiger Betrag bei der Gesamtbankroll');
    const list: { accountId: number; minBalanceCents: number }[] = [];
    for (const a of accounts) {
      const v = perAccount[a.id]?.trim();
      if (!v) continue;
      const c = parseEuro(v);
      if (c === null || c < 0) return setLocal(`Ungültiger Betrag bei ${a.name}`);
      list.push({ accountId: a.id, minBalanceCents: c });
    }
    setLocal('');
    save.mutate({ total: t, accounts: list }, { onSuccess: onClose });
  }
  return (
    <Modal title="Bankroll-Warnschwellen" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <p className="small muted" style={{ margin: 0 }}>
          Fällt ein Kontostand unter die Schwelle, erscheint eine Warnung auf Dashboard und Bankroll-Seite.
          Leer = keine Warnung.
        </p>
        {local && <div className="alert error">{local}</div>}
        <ErrorBanner error={save.error} />
        <MoneyInput label="Gesamtbankroll mindestens (€)" value={totalText} onChange={setTotal} />
        {accounts
          .filter((a) => !a.isArchived)
          .map((a) => (
            <MoneyInput
              key={a.id}
              label={`${a.name} mindestens (€)`}
              value={perAccount[a.id] ?? ''}
              onChange={(v) => setPer({ ...perAccount, [a.id]: v })}
            />
          ))}
        <FormActions busy={save.isPending} onCancel={onClose} />
      </form>
    </Modal>
  );
}
