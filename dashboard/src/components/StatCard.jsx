import { clsx } from 'clsx';

/**
 * KPI tile. `value` may be a node (e.g. formatted currency). Pass `loading`
 * to show a skeleton instead of a misleading zero while data loads.
 */
export function StatCard({ label, value, hint, icon: Icon, tone = 'neutral', highlight = false, loading = false, onClick }) {
  const finalTone = highlight ? (tone === 'neutral' ? 'accent' : tone) : tone;
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      className={clsx('card stat', finalTone)}
      onClick={onClick}
      style={onClick ? { textAlign: 'left', cursor: 'pointer', font: 'inherit', color: 'inherit' } : undefined}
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
      {hint ? <div className="stat-hint truncate">{hint}</div> : null}
    </Tag>
  );
}
