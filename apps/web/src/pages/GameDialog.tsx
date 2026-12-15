/** Erfassen und Bearbeiten von Cashgames und Turnierteilnahmen. */
import { useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { Plus, Trash2 } from 'lucide-react';
import {
  ENTRY_STATUSES,
  ENTRY_STATUS_LABEL,
  MOVEMENT_KINDS,
  type CashGame,
  type Catalog,
  type TournamentEntry,
} from '@poker/shared';
import { limitLabel } from '@poker/shared/domain';
import { useCatalog, useSave } from '../api/hooks';
import {
  Checkbox,
  ErrorBanner,
  FormActions,
  Modal,
  MoneyInput,
  Segmented,
  Select,
  TextArea,
  TextInput,
  fieldErrors,
} from '../components/forms';
import { centsToInput, formatEuro, isoToLocalInput, localInputToIso, parseEuro, todayLocal } from '../format';

const MOVEMENT_LABEL: Record<(typeof MOVEMENT_KINDS)[number], string> = {
  buyin: 'Buy-in',
  rebuy: 'Rebuy',
  topup: 'Nachkauf (Top-up)',
  cashout: 'Cashout',
};

const STAKES: [number, number][] = [
  [1, 2],
  [2, 5],
  [5, 10],
  [10, 25],
  [25, 50],
  [50, 100],
  [100, 200],
  [100, 300],
  [200, 500],
];

type Errors = Record<string, string>;

export interface GameDialogProps {
  type?: 'cash' | 'tournament';
  game?: CashGame | TournamentEntry;
  parentSessionId?: number;
  sessionDate?: string;
  onClose: () => void;
}

export function GameDialog(props: GameDialogProps) {
  const catalog = useCatalog();
  const [type, setType] = useState<'cash' | 'tournament'>(props.game?.type ?? props.type ?? 'cash');
  const title = props.game
    ? type === 'cash'
      ? 'Cashgame bearbeiten'
      : 'Turnier bearbeiten'
    : type === 'cash'
      ? 'Cashgame erfassen'
      : 'Turnier erfassen';
  return (
    <Modal title={title} onClose={props.onClose} wide>
      {!props.game && (
        <Segmented
          label="Spielart"
          value={type}
          onChange={setType}
          options={[
            { value: 'cash', label: 'Cashgame' },
            { value: 'tournament', label: 'Turnier / SNG / Spin' },
          ]}
        />
      )}
      {!catalog.data ? (
        <p className="muted">Lädt …</p>
      ) : catalog.data.accounts.filter((a) => !a.isArchived).length === 0 ||
        catalog.data.platforms.length === 0 ? (
        <div className="alert warn" style={{ marginTop: 12 }}>
          Bitte zuerst unter <strong>Einstellungen → Pokerplattformen</strong> eine Plattform und unter{' '}
          <strong>Bankroll</strong> ein Konto anlegen.
        </div>
      ) : type === 'cash' ? (
        <CashForm {...props} catalog={catalog.data} game={props.game as CashGame | undefined} />
      ) : (
        <TournamentForm {...props} catalog={catalog.data} game={props.game as TournamentEntry | undefined} />
      )}
    </Modal>
  );
}

function useParentField(props: GameDialogProps) {
  const [sessionDate, setSessionDate] = useState(props.sessionDate ?? todayLocal());
  const parent = props.game
    ? { parentSessionId: props.game.parentSessionId }
    : props.parentSessionId
      ? { parentSessionId: props.parentSessionId }
      : { newParent: { sessionDate } };
  const field =
    props.game || props.parentSessionId ? null : (
      <TextInput
        label="Datum der Session"
        type="date"
        value={sessionDate}
        onChange={setSessionDate}
        hint="Spiele eines Abends werden zu einer Session gruppiert."
      />
    );
  return { parent, field };
}

function defaultsFromAccount(catalog: Catalog, accountId: number | '') {
  return (
    catalog.accounts.find((a) => a.id === accountId)?.platformId ??
    catalog.platforms.find((p) => p.isActive)?.id ??
    ''
  );
}

/** Gemeinsame Zeitfelder: Start/Ende oder nur Dauer */
function TimingFields(p: {
  start: string;
  setStart: (v: string) => void;
  end: string;
  setEnd: (v: string) => void;
  duration: string;
  setDuration: (v: string) => void;
  errors: Errors;
}) {
  return (
    <div className="form-grid three">
      <TextInput
        label="Start"
        type="datetime-local"
        value={p.start}
        onChange={p.setStart}
        error={p.errors.startedAt}
      />
      <TextInput
        label="Ende"
        type="datetime-local"
        value={p.end}
        onChange={p.setEnd}
        error={p.errors.endedAt}
      />
      <TextInput
        label="Dauer (Minuten)"
        inputMode="numeric"
        value={p.duration}
        onChange={p.setDuration}
        error={p.errors.durationMinutes}
        hint={p.start && p.end ? 'wird aus Start/Ende berechnet' : 'falls Start/Ende unbekannt'}
      />
    </div>
  );
}

function intOrNull(v: string): number | null | 'invalid' {
  if (!v.trim()) return null;
  const n = Number(v.replace(/\./g, ''));
  return Number.isInteger(n) && n >= 0 ? n : 'invalid';
}

// ------------------------------------------------------------------ Cashgame

function CashForm(props: GameDialogProps & { catalog: Catalog; game?: CashGame | undefined }) {
  const { catalog, game } = props;
  const navigate = useNavigate();
  const activeAccounts = catalog.accounts.filter((a) => !a.isArchived || a.id === game?.accountId);
  const [accountId, setAccountId] = useState<number | ''>(game?.accountId ?? activeAccounts[0]?.id ?? '');
  const [platformId, setPlatformId] = useState<number | ''>(
    game?.platformId ?? defaultsFromAccount(catalog, activeAccounts[0]?.id ?? ''),
  );
  const [variantId, setVariantId] = useState<number | ''>(game?.variantId ?? catalog.variants[0]?.id ?? '');
  const [sb, setSb] = useState(centsToInput(game?.smallBlindCents ?? 5));
  const [bb, setBb] = useState(centsToInput(game?.bigBlindCents ?? 10));
  const [tableSize, setTableSize] = useState<number | ''>(game?.tableSize ?? 6);
  const [tableName, setTableName] = useState(game?.tableName ?? '');
  const [start, setStart] = useState(isoToLocalInput(game?.startedAt));
  const [end, setEnd] = useState(isoToLocalInput(game?.endedAt));
  const [duration, setDuration] = useState(
    game?.durationMinutes != null && !(game.startedAt && game.endedAt) ? String(game.durationMinutes) : '',
  );
  const [hands, setHands] = useState(game?.handsCount != null ? String(game.handsCount) : '');
  const simplePossible =
    !game ||
    (game.movements.filter((m) => m.kind !== 'cashout').length <= 1 &&
      game.movements.filter((m) => m.kind === 'cashout').length <= 1);
  const [advanced, setAdvanced] = useState(!simplePossible);
  const [buyin, setBuyin] = useState(centsToInput(game ? game.investedCents || null : null));
  const [cashout, setCashout] = useState(centsToInput(game?.cashedOutCents));
  const [movements, setMovements] = useState<{ kind: (typeof MOVEMENT_KINDS)[number]; amount: string }[]>(
    game?.movements.map((m) => ({ kind: m.kind, amount: centsToInput(m.amountCents) })) ?? [
      { kind: 'buyin', amount: '' },
      { kind: 'cashout', amount: '' },
    ],
  );
  const [fees, setFees] = useState(centsToInput(game?.feesChargedCents || null));
  const [rake, setRake] = useState(centsToInput(game?.rakeAttributedCents));
  const [notes, setNotes] = useState(game?.notes ?? '');
  const [local, setLocal] = useState<Errors>({});
  const { parent, field: parentField } = useParentField(props);
  const save = useSave<Record<string, unknown>, CashGame>(
    game ? 'PUT' : 'POST',
    game ? `/cash-games/${game.id}` : '/cash-games',
  );
  const errs = { ...fieldErrors(save.error), ...local };

  const variantCode = catalog.variants.find((v) => v.id === variantId)?.code ?? 'NLH';
  const sbC = parseEuro(sb);
  const bbC = parseEuro(bb);
  const preview = useMemo(() => {
    const ins = advanced
      ? movements.filter((m) => m.kind !== 'cashout').reduce((s, m) => s + (parseEuro(m.amount) ?? 0), 0)
      : (parseEuro(buyin) ?? 0);
    const outList = advanced
      ? movements.filter((m) => m.kind === 'cashout' && m.amount.trim())
      : cashout.trim()
        ? [cashout]
        : [];
    const out = outList.reduce((s, m) => s + (parseEuro(typeof m === 'string' ? m : m.amount) ?? 0), 0);
    return { ins, out, hasOut: outList.length > 0 };
  }, [advanced, movements, buyin, cashout]);

  function submit(e: FormEvent) {
    e.preventDefault();
    const l: Errors = {};
    if (!sbC || sbC <= 0) l.smallBlindCents = 'Small Blind eingeben';
    if (!bbC || bbC <= 0) l.bigBlindCents = 'Big Blind eingeben';
    const ms: { kind: string; amountCents: number }[] = [];
    if (advanced) {
      movements.forEach((m, i) => {
        if (!m.amount.trim()) return;
        const c = parseEuro(m.amount);
        if (c === null || c < 0) l[`movements.${i}.amountCents`] = 'Ungültiger Betrag';
        else ms.push({ kind: m.kind, amountCents: c });
      });
    } else {
      const bi = parseEuro(buyin);
      if (buyin.trim() && (bi === null || bi <= 0)) l.buyin = 'Ungültiger Betrag';
      else if (bi) ms.push({ kind: 'buyin', amountCents: bi });
      if (cashout.trim()) {
        const co = parseEuro(cashout);
        if (co === null || co < 0) l.cashout = 'Ungültiger Betrag';
        else ms.push({ kind: 'cashout', amountCents: co });
      }
    }
    const feesC = fees.trim() ? parseEuro(fees) : 0;
    if (feesC === null || feesC < 0) l.feesChargedCents = 'Ungültiger Betrag';
    const rakeC = rake.trim() ? parseEuro(rake) : null;
    if (rake.trim() && (rakeC === null || rakeC < 0)) l.rakeAttributedCents = 'Ungültiger Betrag';
    const handsN = intOrNull(hands);
    if (handsN === 'invalid') l.handsCount = 'Ganze Zahl';
    const durN = intOrNull(duration);
    if (durN === 'invalid') l.durationMinutes = 'Minuten als ganze Zahl';
    setLocal(l);
    if (Object.keys(l).length) return;
    save.mutate(
      {
        ...parent,
        ...(game ? { version: game.version } : {}),
        accountId,
        platformId,
        variantId,
        smallBlindCents: sbC,
        bigBlindCents: bbC,
        tableSize: tableSize || null,
        tableName,
        startedAt: localInputToIso(start),
        endedAt: localInputToIso(end),
        durationMinutes: durN,
        handsCount: handsN,
        movements: ms,
        feesChargedCents: feesC,
        rakeAttributedCents: rakeC,
        notes,
      },
      {
        onSuccess: (g) => {
          props.onClose();
          if (!props.parentSessionId && !game) navigate(`/sessions/${g.parentSessionId}`);
        },
      },
    );
  }

  const result = preview.hasOut ? preview.out - preview.ins : null;
  return (
    <form className="form" onSubmit={submit} style={{ marginTop: 12 }}>
      <ErrorBanner error={save.error} />
      {parentField}
      <div className="form-grid">
        <Select
          label="Konto"
          value={accountId}
          onChange={(v) => {
            setAccountId(v);
            const p = catalog.accounts.find((a) => a.id === v)?.platformId;
            if (p) setPlatformId(p);
          }}
          options={activeAccounts.map((a) => ({ value: a.id, label: a.name }))}
          error={errs.accountId}
        />
        <Select
          label="Plattform"
          value={platformId}
          onChange={setPlatformId}
          options={catalog.platforms.map((p) => ({ value: p.id, label: p.name }))}
          error={errs.platformId}
        />
        <Select
          label="Variante"
          value={variantId}
          onChange={setVariantId}
          options={catalog.variants.map((v) => ({ value: v.id, label: v.name }))}
        />
        <Select
          label="Limit (Vorauswahl)"
          value={STAKES.findIndex(([s, b]) => s === sbC && b === bbC)}
          onChange={(i) => {
            const st = STAKES[i];
            if (st) {
              setSb(centsToInput(st[0]));
              setBb(centsToInput(st[1]));
            }
          }}
          options={[
            { value: -1, label: 'eigene Blinds' },
            ...STAKES.map(([s, b], i) => ({ value: i, label: limitLabel(variantCode, s, b) })),
          ]}
        />
        <MoneyInput label="Small Blind (€)" value={sb} onChange={setSb} error={errs.smallBlindCents} />
        <MoneyInput label="Big Blind (€)" value={bb} onChange={setBb} error={errs.bigBlindCents} />
      </div>

      <fieldset className="fieldset">
        <legend>
          Geld am Tisch
          <button
            type="button"
            className="btn ghost small"
            onClick={() => setAdvanced(!advanced)}
            disabled={advanced && !simplePossible && !!game}
          >
            {advanced ? 'Einfache Eingabe' : 'Einzelne Rebuys/Top-ups'}
          </button>
        </legend>
        {advanced ? (
          <div className="movements">
            {movements.map((m, i) => (
              <div key={i} className="movement-row">
                <select
                  value={m.kind}
                  aria-label="Art"
                  onChange={(e) =>
                    setMovements(
                      movements.map((x, j) =>
                        j === i ? { ...x, kind: e.target.value as typeof m.kind } : x,
                      ),
                    )
                  }
                >
                  {MOVEMENT_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {MOVEMENT_LABEL[k]}
                    </option>
                  ))}
                </select>
                <input
                  inputMode="decimal"
                  placeholder="0,00"
                  value={m.amount}
                  aria-label="Betrag"
                  aria-invalid={!!errs[`movements.${i}.amountCents`]}
                  onChange={(e) =>
                    setMovements(movements.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))
                  }
                />
                <button
                  type="button"
                  className="btn ghost icon"
                  aria-label="Zeile entfernen"
                  onClick={() => setMovements(movements.filter((_, j) => j !== i))}
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
            <button
              type="button"
              className="btn small"
              onClick={() => setMovements([...movements, { kind: 'rebuy', amount: '' }])}
            >
              <Plus size={14} /> Zeile
            </button>
          </div>
        ) : (
          <div className="form-grid">
            <MoneyInput
              label="Buy-in gesamt (€)"
              value={buyin}
              onChange={setBuyin}
              error={errs.buyin}
              hint="inkl. aller Rebuys und Top-ups"
            />
            <MoneyInput
              label="Cashout / Endstand (€)"
              value={cashout}
              onChange={setCashout}
              error={errs.cashout}
              hint="leer lassen, wenn noch unbekannt"
            />
          </div>
        )}
        <div className="result-preview">
          Ergebnis:{' '}
          {result === null ? (
            <span className="warn-text">
              unvollständig – es wird nichts gebucht, bis Buy-in und Cashout bekannt sind
            </span>
          ) : (
            <strong className={`num ${result > 0 ? 'profit' : result < 0 ? 'loss' : ''}`}>
              {formatEuro(result, { signed: true })}
            </strong>
          )}
        </div>
      </fieldset>

      <TimingFields
        start={start}
        setStart={setStart}
        end={end}
        setEnd={setEnd}
        duration={duration}
        setDuration={setDuration}
        errors={errs}
      />
      <div className="form-grid three">
        <TextInput
          label="Hände"
          inputMode="numeric"
          value={hands}
          onChange={setHands}
          error={errs.handsCount}
          hint="für BB/100"
        />
        <Select
          label="Tischgröße"
          value={tableSize}
          onChange={setTableSize}
          placeholder="–"
          options={[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => ({
            value: n,
            label: n === 2 ? 'Heads-up' : `${n}-max`,
          }))}
        />
        <TextInput label="Tischname" value={tableName} onChange={setTableName} />
      </div>
      <details className="details">
        <summary>Rake und Gebühren</summary>
        <div className="form-grid">
          <MoneyInput
            label="Separat belastete Gebühr (€)"
            value={fees}
            onChange={setFees}
            error={errs.feesChargedCents}
            hint="z. B. Time Charge im Casino – wird zusätzlich abgezogen"
          />
          <MoneyInput
            label="Im Ergebnis enthaltener Rake (€)"
            value={rake}
            onChange={setRake}
            error={errs.rakeAttributedCents}
            hint="nur zur Auswertung – wird NICHT nochmals abgezogen"
          />
        </div>
      </details>
      <TextArea label="Notizen" value={notes} onChange={setNotes} rows={2} />
      {game?.source === 'import' && (
        <div className="alert warn small">
          Importierter Eintrag: Nach dem Speichern gilt er als manuell bearbeitet und wird von späteren
          Importen nicht still überschrieben.
        </div>
      )}
      <FormActions busy={save.isPending} onCancel={props.onClose} />
    </form>
  );
}

// ------------------------------------------------------------------ Turnier

function TournamentForm(props: GameDialogProps & { catalog: Catalog; game?: TournamentEntry | undefined }) {
  const { catalog, game } = props;
  const navigate = useNavigate();
  const t = game?.tournament;
  const activeAccounts = catalog.accounts.filter((a) => !a.isArchived || a.id === game?.accountId);
  const tFormats = catalog.formats.filter((f) => f.category === 'tournament');
  const [accountId, setAccountId] = useState<number | ''>(game?.accountId ?? activeAccounts[0]?.id ?? '');
  const [platformId, setPlatformId] = useState<number | ''>(
    game?.platformId ?? defaultsFromAccount(catalog, activeAccounts[0]?.id ?? ''),
  );
  const [formatId, setFormatId] = useState<number | ''>(t?.formatId ?? tFormats[0]?.id ?? '');
  const [variantId, setVariantId] = useState<number | ''>(t?.variantId ?? catalog.variants[0]?.id ?? '');
  const [name, setName] = useState(t?.name ?? '');
  const [buyin, setBuyin] = useState(centsToInput(t?.buyinCents));
  const [fee, setFee] = useState(centsToInput(t?.feeCents ?? null));
  const [bountyPart, setBountyPart] = useState(centsToInput(t?.bountyPartCents || null));
  const [isKo, setIsKo] = useState(t?.isKnockout ?? false);
  const [entrants, setEntrants] = useState(t?.entrants != null ? String(t.entrants) : '');
  const [paidPlaces, setPaidPlaces] = useState(t?.paidPlaces != null ? String(t.paidPlaces) : '');
  const [status, setStatus] = useState<(typeof ENTRY_STATUSES)[number]>(game?.status ?? 'finished');
  const [position, setPosition] = useState(game?.finishPosition != null ? String(game.finishPosition) : '');
  const [prize, setPrize] = useState(centsToInput(game?.prizeCents || null));
  const [bounty, setBounty] = useState(centsToInput(game?.bountyCents || null));
  const [itm, setItm] = useState<'auto' | 'yes' | 'no'>(() =>
    game && game.status === 'finished' && game.isItm !== game.prizeCents > 0
      ? game.isItm
        ? 'yes'
        : 'no'
      : 'auto',
  );
  const [reentries, setReentries] = useState(String(game?.reentries ?? 0));
  const [rebuys, setRebuys] = useState(String(game?.rebuys ?? 0));
  const [rebuyCost, setRebuyCost] = useState(centsToInput(game?.rebuyCostCents || null));
  const [rebuyFee, setRebuyFee] = useState(centsToInput(game?.rebuyFeeCents || null));
  const [addons, setAddons] = useState(String(game?.addons ?? 0));
  const [addonCost, setAddonCost] = useState(centsToInput(game?.addonCostCents || null));
  const [addonFee, setAddonFee] = useState(centsToInput(game?.addonFeeCents || null));
  const [multiplier, setMultiplier] = useState(
    game?.spinMultiplier != null ? String(game.spinMultiplier).replace('.', ',') : '',
  );
  const [start, setStart] = useState(isoToLocalInput(game?.startedAt));
  const [end, setEnd] = useState(isoToLocalInput(game?.endedAt));
  const [duration, setDuration] = useState(
    game?.durationMinutes != null && !(game.startedAt && game.endedAt) ? String(game.durationMinutes) : '',
  );
  const [hands, setHands] = useState(game?.handsCount != null ? String(game.handsCount) : '');
  const [notes, setNotes] = useState(game?.notes ?? '');
  const [local, setLocal] = useState<Errors>({});
  const { parent, field: parentField } = useParentField(props);
  const save = useSave<Record<string, unknown>, TournamentEntry>(
    game ? 'PUT' : 'POST',
    game ? `/tournament-entries/${game.id}` : '/tournament-entries',
  );
  const errs = { ...fieldErrors(save.error), ...local };
  const formatCode = catalog.formats.find((f) => f.id === formatId)?.code;
  const finished = status === 'finished';

  const money = (v: string, key: string, l: Errors, required = false): number => {
    if (!v.trim()) {
      if (required) l[key] = 'Betrag eingeben';
      return 0;
    }
    const c = parseEuro(v);
    if (c === null || c < 0) {
      l[key] = 'Ungültiger Betrag';
      return 0;
    }
    return c;
  };
  const count = (v: string, key: string, l: Errors): number => {
    const n = intOrNull(v);
    if (n === 'invalid') {
      l[key] = 'Ganze Zahl';
      return 0;
    }
    return n ?? 0;
  };

  const previewInvest = (() => {
    const b = parseEuro(buyin) ?? 0;
    const f = parseEuro(fee) ?? 0;
    const re = Number(reentries) || 0;
    return (
      (b + f) * (1 + re) +
      (Number(rebuys) || 0) * ((parseEuro(rebuyCost) ?? 0) + (parseEuro(rebuyFee) ?? 0)) +
      (Number(addons) || 0) * ((parseEuro(addonCost) ?? 0) + (parseEuro(addonFee) ?? 0))
    );
  })();
  const previewReturn = finished ? (parseEuro(prize) ?? 0) + (parseEuro(bounty) ?? 0) : 0;

  function submit(e: FormEvent) {
    e.preventDefault();
    const l: Errors = {};
    const buyinC = money(buyin, 'tournament.buyinCents', l, true);
    const feeC = money(fee, 'tournament.feeCents', l);
    const bountyPartC = money(bountyPart, 'tournament.bountyPartCents', l);
    const prizeC = finished ? money(prize, 'prizeCents', l) : 0;
    const bountyC = finished ? money(bounty, 'bountyCents', l) : 0;
    const ent = intOrNull(entrants);
    if (ent === 'invalid' || ent === 0) l['tournament.entrants'] = 'Ganze Zahl > 0';
    const paid = intOrNull(paidPlaces);
    if (paid === 'invalid') l['tournament.paidPlaces'] = 'Ganze Zahl';
    const pos = finished ? intOrNull(position) : null;
    if (pos === 'invalid' || pos === 0) l.finishPosition = 'Ganze Zahl > 0';
    const handsN = intOrNull(hands);
    if (handsN === 'invalid') l.handsCount = 'Ganze Zahl';
    const durN = intOrNull(duration);
    if (durN === 'invalid') l.durationMinutes = 'Minuten als ganze Zahl';
    let mult: number | null = null;
    if (formatCode === 'SPIN' && multiplier.trim()) {
      mult = Number(multiplier.replace(',', '.'));
      if (!(mult > 0)) l.spinMultiplier = 'Zahl > 0';
    }
    if (!name.trim()) l['tournament.name'] = 'Turniername fehlt';
    const payload = {
      ...parent,
      ...(game ? { version: game.version } : {}),
      accountId,
      platformId,
      tournament: {
        name,
        variantId,
        formatId,
        buyinCents: buyinC,
        feeCents: feeC,
        bountyPartCents: bountyPartC,
        isKnockout: isKo || bountyPartC > 0,
        entrants: ent === 'invalid' ? null : ent,
        paidPlaces: paid === 'invalid' ? null : paid,
        tableSize: formatCode === 'SPIN' ? 3 : (t?.tableSize ?? null),
        startsAt: t?.startsAt ?? null,
        guaranteeCents: t?.guaranteeCents ?? null,
        platformTournamentId: t?.platformTournamentId ?? null,
      },
      status,
      startedAt: localInputToIso(start),
      endedAt: localInputToIso(end),
      durationMinutes: durN === 'invalid' ? null : durN,
      handsCount: handsN === 'invalid' ? null : handsN,
      finishPosition: pos === 'invalid' ? null : pos,
      isItm: itm === 'auto' ? null : itm === 'yes',
      spinMultiplier: mult,
      reentries: count(reentries, 'reentries', l),
      rebuys: count(rebuys, 'rebuys', l),
      rebuyCostCents: money(rebuyCost, 'rebuyCostCents', l),
      rebuyFeeCents: money(rebuyFee, 'rebuyFeeCents', l),
      addons: count(addons, 'addons', l),
      addonCostCents: money(addonCost, 'addonCostCents', l),
      addonFeeCents: money(addonFee, 'addonFeeCents', l),
      prizeCents: prizeC,
      bountyCents: bountyC,
      notes,
    };
    setLocal(l);
    if (Object.keys(l).length) return;
    save.mutate(payload, {
      onSuccess: (g) => {
        props.onClose();
        if (!props.parentSessionId && !game) navigate(`/sessions/${g.parentSessionId}`);
      },
    });
  }

  return (
    <form className="form" onSubmit={submit} style={{ marginTop: 12 }}>
      <ErrorBanner error={save.error} />
      {parentField}
      <div className="form-grid">
        <Select
          label="Konto"
          value={accountId}
          onChange={(v) => {
            setAccountId(v);
            const p = catalog.accounts.find((a) => a.id === v)?.platformId;
            if (p) setPlatformId(p);
          }}
          options={activeAccounts.map((a) => ({ value: a.id, label: a.name }))}
          error={errs.accountId}
        />
        <Select
          label="Plattform"
          value={platformId}
          onChange={setPlatformId}
          options={catalog.platforms.map((p) => ({ value: p.id, label: p.name }))}
          error={errs.platformId}
        />
        <Select
          label="Format"
          value={formatId}
          onChange={setFormatId}
          options={tFormats.map((f) => ({ value: f.id, label: f.name }))}
          error={errs['tournament.formatId']}
        />
        <Select
          label="Variante"
          value={variantId}
          onChange={setVariantId}
          options={catalog.variants.map((v) => ({ value: v.id, label: v.name }))}
        />
      </div>
      <TextInput
        label="Turniername"
        value={name}
        onChange={setName}
        error={errs['tournament.name']}
        placeholder="z. B. Sunday Special"
      />
      <div className="form-grid three">
        <MoneyInput
          label="Buy-in ohne Gebühr (€)"
          value={buyin}
          onChange={setBuyin}
          error={errs['tournament.buyinCents']}
          hint="inkl. Bounty-Anteil"
        />
        <MoneyInput label="Gebühr (€)" value={fee} onChange={setFee} error={errs['tournament.feeCents']} />
        <TextInput
          label="Re-Entries"
          inputMode="numeric"
          value={reentries}
          onChange={setReentries}
          error={errs.reentries}
          hint="jeweils Buy-in + Gebühr"
        />
      </div>
      <Select
        label="Status"
        value={status}
        onChange={setStatus}
        options={ENTRY_STATUSES.map((s) => ({ value: s, label: ENTRY_STATUS_LABEL[s] }))}
        error={errs.status}
        hint={
          status === 'running' || status === 'registered'
            ? 'Einsatz und Gebühr werden sofort gebucht, das Ergebnis beim Abschluss.'
            : status === 'cancelled'
              ? 'Storniert: Einsatz erstattet, es wird nichts gebucht.'
              : undefined
        }
      />
      {finished && (
        <div className="form-grid three">
          <TextInput
            label="Platzierung"
            inputMode="numeric"
            value={position}
            onChange={setPosition}
            error={errs.finishPosition}
          />
          <MoneyInput label="Preisgeld (€)" value={prize} onChange={setPrize} error={errs.prizeCents} />
          <MoneyInput
            label="Gewonnene Bounties (€)"
            value={bounty}
            onChange={setBounty}
            error={errs.bountyCents}
          />
        </div>
      )}
      <div className="result-preview">
        Investition <strong className="num">{formatEuro(previewInvest)}</strong>
        {finished && (
          <>
            {' '}
            · Netto{' '}
            <strong
              className={`num ${previewReturn - previewInvest > 0 ? 'profit' : previewReturn - previewInvest < 0 ? 'loss' : ''}`}
            >
              {formatEuro(previewReturn - previewInvest, { signed: true })}
            </strong>
          </>
        )}
      </div>
      <TimingFields
        start={start}
        setStart={setStart}
        end={end}
        setEnd={setEnd}
        duration={duration}
        setDuration={setDuration}
        errors={errs}
      />
      <details className="details" open={!!game && (game.rebuys > 0 || game.addons > 0 || !!t?.entrants)}>
        <summary>Weitere Angaben (Teilnehmer, Rebuys, Add-ons, Bounty, ITM)</summary>
        <div className="form-grid three">
          <TextInput
            label="Teilnehmer"
            inputMode="numeric"
            value={entrants}
            onChange={setEntrants}
            error={errs['tournament.entrants']}
          />
          <TextInput
            label="Bezahlte Plätze"
            inputMode="numeric"
            value={paidPlaces}
            onChange={setPaidPlaces}
            error={errs['tournament.paidPlaces']}
          />
          <TextInput
            label="Hände"
            inputMode="numeric"
            value={hands}
            onChange={setHands}
            error={errs.handsCount}
          />
          <TextInput
            label="Rebuys (Anzahl)"
            inputMode="numeric"
            value={rebuys}
            onChange={setRebuys}
            error={errs.rebuys}
          />
          <MoneyInput
            label="Rebuy-Preis (€)"
            value={rebuyCost}
            onChange={setRebuyCost}
            error={errs.rebuyCostCents}
          />
          <MoneyInput
            label="Rebuy-Gebühr (€)"
            value={rebuyFee}
            onChange={setRebuyFee}
            error={errs.rebuyFeeCents}
          />
          <TextInput
            label="Add-ons (Anzahl)"
            inputMode="numeric"
            value={addons}
            onChange={setAddons}
            error={errs.addons}
          />
          <MoneyInput
            label="Add-on-Preis (€)"
            value={addonCost}
            onChange={setAddonCost}
            error={errs.addonCostCents}
          />
          <MoneyInput
            label="Add-on-Gebühr (€)"
            value={addonFee}
            onChange={setAddonFee}
            error={errs.addonFeeCents}
          />
          <MoneyInput
            label="Bounty-Anteil am Buy-in (€)"
            value={bountyPart}
            onChange={setBountyPart}
            error={errs['tournament.bountyPartCents']}
          />
          {formatCode === 'SPIN' && (
            <TextInput
              label="Spin-Multiplikator"
              inputMode="decimal"
              value={multiplier}
              onChange={setMultiplier}
              error={errs.spinMultiplier}
              placeholder="z. B. 2"
            />
          )}
          {finished && (
            <Select
              label="In the Money (ITM)"
              value={itm}
              onChange={setItm}
              options={[
                { value: 'auto', label: 'automatisch (Preisgeld > 0)' },
                { value: 'yes', label: 'ja' },
                { value: 'no', label: 'nein' },
              ]}
            />
          )}
        </div>
        <Checkbox label="Knockout-/Bounty-Turnier" checked={isKo} onChange={setIsKo} />
      </details>
      <TextArea label="Notizen" value={notes} onChange={setNotes} rows={2} />
      {game?.source === 'import' && (
        <div className="alert warn small">
          Importierter Eintrag: Nach dem Speichern gilt er als manuell bearbeitet und wird von späteren
          Importen nicht still überschrieben.
        </div>
      )}
      <FormActions busy={save.isPending} onCancel={props.onClose} />
    </form>
  );
}
