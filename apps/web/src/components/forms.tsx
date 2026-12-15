import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { ApiError } from '../api/client';

/** Gemeinsames Feld-Layout mit Fehlermeldung bzw. Hinweis. */
export function FormRow({
  label,
  error,
  hint,
  children,
  htmlFor,
  className,
}: {
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
  children: ReactNode;
  htmlFor?: string;
  className?: string;
}) {
  return (
    <div className={`field ${className ?? ''}`}>
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {error ? <span className="error">{error}</span> : hint && <span className="hint">{hint}</span>}
    </div>
  );
}

export function TextInput(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string | undefined;
  hint?: string;
  type?: string;
  placeholder?: string;
  inputMode?: 'decimal' | 'numeric' | 'text';
  className?: string;
  required?: boolean;
  autoFocus?: boolean;
  min?: string;
}) {
  const id = useId();
  return (
    <FormRow
      label={props.label}
      error={props.error}
      hint={props.hint}
      htmlFor={id}
      className={props.className}
    >
      <input
        id={id}
        type={props.type ?? 'text'}
        value={props.value}
        placeholder={props.placeholder}
        inputMode={props.inputMode}
        onChange={(e) => props.onChange(e.target.value)}
        aria-invalid={!!props.error}
        required={props.required}
        autoFocus={props.autoFocus}
        min={props.min}
      />
    </FormRow>
  );
}

/** Betragsfeld in Euro (Eingabe mit Komma). Der Wert bleibt Text, Umrechnung beim Speichern. */
export function MoneyInput(props: Omit<Parameters<typeof TextInput>[0], 'type' | 'inputMode'>) {
  return <TextInput {...props} inputMode="decimal" placeholder={props.placeholder ?? '0,00'} />;
}

export function Select<T extends string | number>(props: {
  label: string;
  value: T | '';
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  error?: string | undefined;
  hint?: string;
  placeholder?: string;
  className?: string;
}) {
  const id = useId();
  const numeric = props.options.length > 0 && typeof props.options[0]!.value === 'number';
  return (
    <FormRow
      label={props.label}
      error={props.error}
      hint={props.hint}
      htmlFor={id}
      className={props.className}
    >
      <select
        id={id}
        value={String(props.value)}
        aria-invalid={!!props.error}
        onChange={(e) => props.onChange((numeric ? Number(e.target.value) : e.target.value) as T)}
      >
        {props.placeholder !== undefined && <option value="">{props.placeholder}</option>}
        {props.options.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
    </FormRow>
  );
}

export function TextArea(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string | undefined;
  hint?: string;
  rows?: number;
}) {
  const id = useId();
  return (
    <FormRow label={props.label} error={props.error} hint={props.hint} htmlFor={id}>
      <textarea
        id={id}
        rows={props.rows ?? 3}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </FormRow>
  );
}

export function Checkbox(props: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  hint?: string;
}) {
  return (
    <label className="checkbox">
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} />
      <span>
        {props.label}
        {props.hint && <small className="hint"> – {props.hint}</small>}
      </span>
    </label>
  );
}

/** Segmentierte Auswahl (z. B. Cashgame / Turnier) */
export function Segmented<T extends string>(props: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  label?: string;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={props.label}>
      {props.options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={props.value === o.value}
          className={props.value === o.value ? 'active' : ''}
          onClick={() => props.onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Modaler Dialog (auf Mobilgeräten als Vollbild-Blatt). */
export function Modal({
  title,
  onClose,
  children,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`modal ${wide ? 'wide' : ''}`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      aria-label={title}
    >
      <div className="modal-head">
        <h2>{title}</h2>
        <button type="button" className="btn ghost icon" onClick={onClose} aria-label="Schließen">
          <X size={18} />
        </button>
      </div>
      <div className="modal-body">{children}</div>
    </dialog>
  );
}

/** Fehlertext aus einer API-Antwort (allgemeiner Teil; Feldfehler stehen am Feld). */
export function ErrorBanner({ error }: { error: unknown }) {
  if (!error) return null;
  const msg =
    error instanceof ApiError
      ? error.code === 'VALIDATION_FAILED' && Object.keys(error.fields).length
        ? 'Bitte die markierten Felder prüfen.'
        : error.message
      : error instanceof Error
        ? error.message
        : 'Unbekannter Fehler';
  return <div className="alert error">{msg}</div>;
}

export function fieldErrors(error: unknown): Record<string, string> {
  return error instanceof ApiError ? error.fields : {};
}

export function FormActions({
  busy,
  onCancel,
  submitLabel = 'Speichern',
  extra,
}: {
  busy?: boolean;
  onCancel?: () => void;
  submitLabel?: string;
  extra?: ReactNode;
}) {
  return (
    <div className="form-actions">
      {extra}
      <span style={{ flex: 1 }} />
      {onCancel && (
        <button type="button" className="btn" onClick={onCancel}>
          Abbrechen
        </button>
      )}
      <button type="submit" className="btn primary" disabled={busy}>
        {busy ? 'Speichert …' : submitLabel}
      </button>
    </div>
  );
}

export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children && <span>{children}</span>}
      {action}
    </div>
  );
}
