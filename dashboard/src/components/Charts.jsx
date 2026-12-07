import { useMemo, useState } from 'react';
import { formatCurrencyStr, formatShortDate, compactNumber } from '../lib/formatters.jsx';
import { t } from '../i18n/index.js';

// Lightweight SVG charts (no chart library). All of them only plot what they
// are given; callers pass real API data.

const W = 640;
const H = 220;
const PAD = { top: 12, right: 12, bottom: 26, left: 44 };

function niceMax(value) {
  if (value <= 0) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(value)));
  const f = value / exp;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return nice * exp;
}

/**
 * Area chart over a date series.
 * data: [{ date: 'YYYY-MM-DD', value: number, sub?: number }]
 */
export function AreaChart({ data = [], color = 'var(--chart-1)', valueFormat = formatCurrencyStr, subLabel = 'orders', height = H }) {
  const [hover, setHover] = useState(null);
  const { points, max, ticks } = useMemo(() => {
    const maxVal = niceMax(Math.max(0, ...data.map((d) => Number(d.value) || 0)));
    const innerW = W - PAD.left - PAD.right;
    const innerH = height - PAD.top - PAD.bottom;
    const step = data.length > 1 ? innerW / (data.length - 1) : 0;
    const pts = data.map((d, i) => ({
      x: PAD.left + (data.length > 1 ? i * step : innerW / 2),
      y: PAD.top + innerH - ((Number(d.value) || 0) / maxVal) * innerH,
      d,
    }));
    const tItem = [0, 0.25, 0.5, 0.75, 1].map((f) => ({ v: maxVal * f, y: PAD.top + innerH - f * innerH }));
    return { points: pts, max: maxVal, ticks: tItem };
  }, [data, height]);

  if (!data.length) return null;

  const line = points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const baseY = height - PAD.bottom;
  const area = `${line} L${points[points.length - 1].x.toFixed(1)},${baseY} L${points[0].x.toFixed(1)},${baseY} Z`;
  const labelEvery = Math.max(1, Math.ceil(data.length / 6));
  const gradId = `grad-${String(color).replace(/[^a-z0-9]/gi, '')}`;

  const onMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * W;
    let best = 0;
    points.forEach((p, i) => {
      if (Math.abs(p.x - x) < Math.abs(points[best].x - x)) best = i;
    });
    setHover(best);
  };

  const hp = hover != null ? points[hover] : null;

  return (
    <div className="chart">
      <svg
        viewBox={`0 0 ${W} ${height}`}
        role="img"
        aria-label={t("Chart with {0} points, maximum {1}", { 0: data.length, 1: valueFormat(max) })}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.22" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map((tItem) => (
          <g key={tItem.y}>
            <line className="grid-line" x1={PAD.left} x2={W - PAD.right} y1={tItem.y} y2={tItem.y} />
            <text className="axis-label" x={PAD.left - 8} y={tItem.y + 4} textAnchor="end">
              {compactNumber(tItem.v)}
            </text>
          </g>
        ))}
        {points.map((p, i) =>
          i % labelEvery === 0 || i === points.length - 1 ? (
            <text key={p.d.date} className="axis-label" x={p.x} y={height - 6} textAnchor="middle">
              {formatShortDate(p.d.date)}
            </text>
          ) : null,
        )}
        <path className="area-path" d={area} fill={`url(#${gradId})`} />
        <path className="line-path" d={line} stroke={color} />
        {hp ? (
          <g>
            <line className="hover-line" x1={hp.x} x2={hp.x} y1={PAD.top} y2={baseY} />
            <circle cx={hp.x} cy={hp.y} r="4.5" fill="#fff" stroke={color} strokeWidth="2.5" />
          </g>
        ) : null}
      </svg>
      {hp ? (
        <div className="chart-tooltip" style={{ left: `${(hp.x / W) * 100}%`, top: `${(hp.y / height) * 100}%` }}>
          <span className="muted" style={{ color: 'rgba(255,255,255,0.7)' }}>{formatShortDate(hp.d.date)}</span>
          <strong>{valueFormat(hp.d.value)}</strong>
          {hp.d.sub != null ? <span>{hp.d.sub} {subLabel}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

const PALETTE = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)'];

/** Donut with legend. segments: [{ label, value, color? }] */
export function DonutChart({ segments = [], centerLabel = 'total', size = 150 }) {
  const total = segments.reduce((s, x) => s + (Number(x.value) || 0), 0);
  const r = 52;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <div className="donut-wrap">
      <svg viewBox="0 0 150 150" width={size} height={size} role="img" aria-label={`${total} ${centerLabel}`}>
        <circle cx="75" cy="75" r={r} fill="none" stroke="var(--border)" strokeWidth="16" />
        {total > 0 &&
          segments.map((s, i) => {
            const v = Number(s.value) || 0;
            if (!v) return null;
            const len = (v / total) * c;
            const el = (
              <circle
                key={s.label}
                cx="75"
                cy="75"
                r={r}
                fill="none"
                stroke={s.color || PALETTE[i % PALETTE.length]}
                strokeWidth="16"
                strokeDasharray={`${len} ${c - len}`}
                strokeDashoffset={-offset}
                transform="rotate(-90 75 75)"
                style={{ transition: 'stroke-dasharray 0.6s var(--ease)' }}
              >
                <title>{`${s.label}: ${v}`}</title>
              </circle>
            );
            offset += len;
            return el;
          })}
        <text x="75" y="76" textAnchor="middle" className="donut-center">
          {compactNumber(total)}
        </text>
        <text x="75" y="94" textAnchor="middle" className="donut-sub">
          {centerLabel}
        </text>
      </svg>
      <div className="donut-list">
        {segments.map((s, i) => (
          <div key={s.label} className="donut-row">
            <span className="legend-swatch" style={{ background: s.color || PALETTE[i % PALETTE.length] }} />
            <span className="truncate">{s.label}</span>
            <span className="font-bold">
              {Number(s.value) || 0}
              <span className="muted xs" style={{ marginInlineStart: 6, fontWeight: 500 }}>
                {total ? `${Math.round(((Number(s.value) || 0) / total) * 100)}%` : '0%'}
              </span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Ranked horizontal bars. rows: [{ key, label, value, display?, sub? }] */
export function HBarList({ rows = [], color = 'var(--brand-gradient)' }) {
  const max = Math.max(1, ...rows.map((r) => Number(r.value) || 0));
  return (
    <div className="hbar-list">
      {rows.map((r, idx) => (
        <div key={r.key || r.label} className="hbar-row">
          <div className="row between">
            <div className="row gap-sm" style={{ minWidth: 0 }}>
              <span className="pill subtle mono" style={{ padding: '1px 8px' }}>{idx + 1}</span>
              <strong className="truncate">{r.label}</strong>
            </div>
            <span className="font-bold" style={{ whiteSpace: 'nowrap' }}>{r.display ?? r.value}</span>
          </div>
          <div className="progress-bg">
            <div className="progress-fill" style={{ width: `${((Number(r.value) || 0) / max) * 100}%`, background: color }} />
          </div>
          {r.sub ? <div className="muted xs">{r.sub}</div> : null}
        </div>
      ))}
    </div>
  );
}
