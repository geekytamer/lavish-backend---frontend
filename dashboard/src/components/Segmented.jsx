import { clsx } from 'clsx';

/** options: [{ value, label, count?, icon? }] */
export function Segmented({ options, value, onChange, ariaLabel }) {
  return (
    <div className="segmented" role="tablist" aria-label={ariaLabel}>
      {options.map((o) => {
        const Icon = o.icon;
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={value === o.value}
            className={clsx(value === o.value && 'active')}
            onClick={() => onChange(o.value)}
          >
            {Icon ? <Icon size={14} /> : null}
            {o.label}
            {o.count != null ? <span className="count">{o.count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

export function SearchBox({ value, onChange, placeholder = 'Search…', icon: Icon }) {
  return (
    <label className="search-box">
      {Icon ? <Icon size={16} /> : null}
      <input
        className="search-input"
        type="search"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={placeholder}
      />
    </label>
  );
}
