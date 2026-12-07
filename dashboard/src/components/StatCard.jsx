import { clsx } from 'clsx';
import { t } from '../i18n/index.js';

/**
 * KPI tile. `value` may be a node (e.g. formatted currency). Pass `loading`
 * to show a skeleton instead of a misleading zero while data loads.
 */
function Delta({ value, label }) {
  if (value == null) return <span className="delta new">{t("New")}</span>;
  const r = Math.round(value);
  const dir = r > 0 ? 'up' : r < 0 ? 'down' : 'flat';
  return (
    <span className={clsx('delta', dir)} title={label}>
      {dir === 'up' ? '▲' : dir === 'down' ? '▼' : '•'} {Math.abs(r)}%
    </span>
  );
}

export function StatCard({ label, value, hint, icon: Icon, tone = 'neutral', highlight = false, loading = false, onClick, delta, deltaLabel = t("vs the period before") }) {
  const finalTone = highlight ? (tone === 'neutral' ? 'accent' : tone) : tone;
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      className={clsx('card stat', finalTone)}
      onClick={onClick}
      style={onClick ? { textAlign: 'start', cursor: 'pointer', font: 'inherit', color: 'inherit' } : undefined}
    >
      <div className="stat-top">
        <span className="stat-label truncate">{label}</span>
        {Icon ? (
          <span className="stat-icon">
            <Icon size={17} />
          </span>
        ) : null}
      </div>
      {loading ? (
        <div className="skeleton" style={{ height: 28, width: '60%' }} />
      ) : (
        <div className="stat-value">{value}</div>
      )}
      {hint || (delta !== undefined && !loading) ? (
        <div className="stat-hint row gap-xs" style={{ minWidth: 0 }}>
          {delta !== undefined && !loading ? <Delta value={delta} label={deltaLabel} /> : null}
          {hint ? <span className="truncate">{hint}</span> : null}
        </div>
      ) : null}
    </Tag>
  );
}
