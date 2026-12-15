import type { ReactNode } from 'react';
import { Construction } from 'lucide-react';

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions}
    </header>
  );
}

export function Card({
  title,
  children,
  className,
  actions,
}: {
  title?: string;
  children: ReactNode;
  className?: string;
  actions?: ReactNode;
}) {
  return (
    <section className={`card ${className ?? ''}`}>
      {title &&
        (actions ? (
          <div className="card-head">
            <h2>{title}</h2>
            {actions}
          </div>
        ) : (
          <h2>{title}</h2>
        ))}
      {children}
    </section>
  );
}

export function Kpi({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: string;
}) {
  return (
    <div className="card">
      <div className="kpi-label">{label}</div>
      <div className={`kpi-value num ${tone ?? ''}`}>{value}</div>
      {hint && <div className="kpi-hint">{hint}</div>}
    </div>
  );
}

/** Kennzeichnet Bereiche, die in einem späteren Meilenstein umgesetzt werden. */
export function Placeholder({
  title,
  milestone,
  children,
}: {
  title: string;
  milestone: string;
  children?: ReactNode;
}) {
  return (
    <div className="placeholder">
      <Construction size={22} aria-hidden />
      <strong>{title}</strong>
      <span>{children}</span>
      <span className="badge">{milestone}</span>
    </div>
  );
}

export function Field(props: {
  label: string;
  name: string;
  type?: string;
  value: string;
  onChange: (v: string) => void;
  error?: string | undefined;
  hint?: string;
  autoComplete?: string;
  autoFocus?: boolean;
}) {
  const id = `f-${props.name}`;
  return (
    <div className="field">
      <label htmlFor={id}>{props.label}</label>
      <input
        id={id}
        name={props.name}
        type={props.type ?? 'text'}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        autoComplete={props.autoComplete}
        autoFocus={props.autoFocus}
        aria-invalid={!!props.error}
        spellCheck={false}
        autoCapitalize="off"
      />
      {props.error ? (
        <span className="error">{props.error}</span>
      ) : (
        props.hint && <span className="hint">{props.hint}</span>
      )}
    </div>
  );
}

/** Geldbetrag mit Gewinn-/Verlustfarbe */
export function Money({
  cents,
  signed,
  plain,
}: {
  cents: number | null | undefined;
  signed?: boolean;
  plain?: boolean;
}) {
  if (cents === null || cents === undefined) return <span className="muted">–</span>;
  const text = new Intl.NumberFormat('de-DE', {
    style: 'currency',
    currency: 'EUR',
    signDisplay: signed ? 'exceptZero' : 'auto',
  }).format(cents / 100);
  return <span className={`num ${plain ? '' : cents > 0 ? 'profit' : cents < 0 ? 'loss' : ''}`}>{text}</span>;
}

/** Hinweis zur Stichprobengröße */
export function SampleHint({ hint }: { hint: string | null | undefined }) {
  if (!hint) return null;
  return <div className="kpi-hint warn-text">{hint}</div>;
}

export function Tabs<T extends string>({
  value,
  onChange,
  tabs,
}: {
  value: T;
  onChange: (v: T) => void;
  tabs: { value: T; label: string }[];
}) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.value}
          role="tab"
          aria-selected={value === t.value}
          className={value === t.value ? 'active' : ''}
          onClick={() => onChange(t.value)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
