/**
 * Schlanke SVG-Diagramme (keine Fremdbibliothek): Linie für Verläufe, Balken für Gewinn/Verlust je Zeitraum.
 * Eine Reihe je Diagramm, eine y-Achse, Tooltip beim Überfahren/Antippen.
 */
import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';

export interface ChartPoint {
  key: string;
  label: string;
  value: number;
  detail?: string;
}

const H = 220;
const PAD = { top: 12, right: 12, bottom: 26, left: 64 };

function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.floor(e!.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

export function niceTicks(min: number, max: number, count = 4): number[] {
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const start = Math.floor(min / step) * step;
  const ticks: number[] = [];
  // bis der größte Wert sicher innerhalb der Achse liegt
  for (let v = start; ; v += step) {
    ticks.push(Math.round(v * 100) / 100);
    if (v >= max) break;
  }
  return ticks;
}

function compactEuro(cents: number): string {
  const e = cents / 100;
  if (Math.abs(e) >= 10_000) return `${(e / 1000).toLocaleString('de-DE', { maximumFractionDigits: 0 })}k €`;
  if (Math.abs(e) >= 1000) return `${(e / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 })}k €`;
  return `${e.toLocaleString('de-DE', { maximumFractionDigits: 0 })} €`;
}

function labelEvery(n: number, width: number): number {
  const fit = Math.max(2, Math.floor((width - PAD.left - PAD.right) / 64));
  return Math.max(1, Math.ceil(n / fit));
}

function Tooltip({
  x,
  width,
  point,
  format,
}: {
  x: number;
  width: number;
  point: ChartPoint;
  format: (v: number) => string;
}) {
  const left = Math.min(Math.max(x - 80, 0), width - 160);
  return (
    <div className="chart-tip" style={{ left }} role="status">
      <div className="muted">{point.label}</div>
      <div className="num strong">{format(point.value)}</div>
      {point.detail && <div className="muted small">{point.detail}</div>}
    </div>
  );
}

export function LineChart({
  points,
  format,
  ariaLabel,
  zeroLine = true,
}: {
  points: ChartPoint[];
  format: (v: number) => string;
  ariaLabel: string;
  zeroLine?: boolean;
}) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  if (points.length === 0) return <div className="chart-empty">Noch keine Daten</div>;
  const values = points.map((p) => p.value);
  const ticks = niceTicks(Math.min(0, ...values), Math.max(0, ...values));
  const yMin = ticks[0]!;
  const yMax = ticks[ticks.length - 1]!;
  const iw = width - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (points.length === 1 ? iw / 2 : (i / (points.length - 1)) * iw);
  const y = (v: number) => PAD.top + ih - ((v - yMin) / (yMax - yMin)) * ih;
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
  const every = labelEvery(points.length, width);
  const last = points[points.length - 1]!;
  const tone = last.value >= 0 ? 'var(--accent)' : 'var(--loss)';

  function onMove(e: PointerEvent<SVGRectElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const rel = (e.clientX - rect.left) / rect.width;
    setHover(Math.round(rel * (points.length - 1)));
  }

  return (
    <div className="chart" ref={ref}>
      <svg width={width} height={H} role="img" aria-label={ariaLabel}>
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={PAD.left}
              x2={width - PAD.right}
              y1={y(t)}
              y2={y(t)}
              className={t === 0 && zeroLine ? 'axis-zero' : 'grid-line'}
            />
            <text x={PAD.left - 8} y={y(t) + 4} textAnchor="end" className="axis-text">
              {compactEuro(t)}
            </text>
          </g>
        ))}
        {points.map((p, i) =>
          i % every === 0 || i === points.length - 1 ? (
            <text key={p.key} x={x(i)} y={H - 6} textAnchor="middle" className="axis-text">
              {p.label}
            </text>
          ) : null,
        )}
        <path
          d={path}
          fill="none"
          stroke={tone}
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {points.length === 1 && <circle cx={x(0)} cy={y(last.value)} r={4} fill={tone} />}
        {hover !== null && points[hover] && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + ih} className="crosshair" />
            <circle
              cx={x(hover)}
              cy={y(points[hover]!.value)}
              r={4.5}
              fill={tone}
              stroke="var(--surface)"
              strokeWidth={2}
            />
          </g>
        )}
        <rect
          x={PAD.left}
          y={PAD.top}
          width={iw}
          height={ih}
          fill="transparent"
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setHover(null)}
        />
      </svg>
      {hover !== null && points[hover] && (
        <Tooltip x={x(hover)} width={width} point={points[hover]!} format={format} />
      )}
    </div>
  );
}

export function BarChart({
  points,
  format,
  ariaLabel,
}: {
  points: ChartPoint[];
  format: (v: number) => string;
  ariaLabel: string;
}) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  if (points.length === 0) return <div className="chart-empty">Noch keine Daten</div>;
  const values = points.map((p) => p.value);
  const ticks = niceTicks(Math.min(0, ...values), Math.max(0, ...values));
  const yMin = ticks[0]!;
  const yMax = ticks[ticks.length - 1]!;
  const iw = width - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;
  const slot = iw / points.length;
  const bw = Math.max(2, Math.min(36, slot - 2));
  const y = (v: number) => PAD.top + ih - ((v - yMin) / (yMax - yMin)) * ih;
  const every = labelEvery(points.length, width);
  const r = Math.min(4, bw / 2);

  return (
    <div className="chart" ref={ref}>
      <svg width={width} height={H} role="img" aria-label={ariaLabel}>
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={PAD.left}
              x2={width - PAD.right}
              y1={y(t)}
              y2={y(t)}
              className={t === 0 ? 'axis-zero' : 'grid-line'}
            />
            <text x={PAD.left - 8} y={y(t) + 4} textAnchor="end" className="axis-text">
              {compactEuro(t)}
            </text>
          </g>
        ))}
        {points.map((p, i) => {
          const cx = PAD.left + slot * i + slot / 2;
          const y0 = y(0);
          const y1 = y(p.value);
          const h = Math.max(1, Math.abs(y1 - y0));
          const top = Math.min(y0, y1);
          const pos = p.value >= 0;
          // abgerundetes Ende nur auf der Datenseite, an der Nulllinie gerade
          const d = pos
            ? `M${cx - bw / 2},${y0}V${top + r}Q${cx - bw / 2},${top} ${cx - bw / 2 + r},${top}H${cx + bw / 2 - r}Q${cx + bw / 2},${top} ${cx + bw / 2},${top + r}V${y0}Z`
            : `M${cx - bw / 2},${y0}V${top + h - r}Q${cx - bw / 2},${top + h} ${cx - bw / 2 + r},${top + h}H${cx + bw / 2 - r}Q${cx + bw / 2},${top + h} ${cx + bw / 2},${top + h - r}V${y0}Z`;
          return (
            <g key={p.key}>
              <path
                d={h > r ? d : `M${cx - bw / 2},${top}h${bw}v${h}h${-bw}Z`}
                className={pos ? 'bar-profit' : 'bar-loss'}
                opacity={hover === null || hover === i ? 1 : 0.55}
              />
              {(i % every === 0 || i === points.length - 1) && (
                <text x={cx} y={H - 6} textAnchor="middle" className="axis-text">
                  {p.label}
                </text>
              )}
              <rect
                x={PAD.left + slot * i}
                y={PAD.top}
                width={slot}
                height={ih}
                fill="transparent"
                onPointerEnter={() => setHover(i)}
                onPointerDown={() => setHover(i)}
                onPointerLeave={() => setHover(null)}
              />
            </g>
          );
        })}
      </svg>
      {hover !== null && points[hover] && (
        <Tooltip
          x={PAD.left + slot * hover + slot / 2}
          width={width}
          point={points[hover]!}
          format={format}
        />
      )}
    </div>
  );
}

/** Fortschrittsbalken (Ziele) */
export function Progress({
  percent,
  tone,
  marker,
}: {
  percent: number;
  tone?: 'ok' | 'warn' | 'loss';
  marker?: number;
}) {
  return (
    <div
      className="progress"
      role="progressbar"
      aria-valuenow={Math.round(percent)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div className={`progress-fill ${tone ?? ''}`} style={{ width: `${Math.min(100, percent)}%` }} />
      {marker !== undefined && (
        <div
          className="progress-marker"
          style={{ left: `${Math.min(100, marker)}%` }}
          title="Zeitlicher Soll-Stand"
        />
      )}
    </div>
  );
}
