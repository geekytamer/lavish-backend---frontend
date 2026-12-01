import { format, isValid, parseISO } from 'date-fns';

const toNumber = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

const moneyFormat = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 3 });

/** Plain string amount, e.g. "12.50 OMR". Safe for print windows, titles and tooltips. */
export const formatCurrencyStr = (value = 0) => `${moneyFormat.format(toNumber(value))} OMR`;

/** Amount with the OMR symbol image, for in-app display. */
export const formatCurrency = (value = 0) => (
  <span className="currency-wrap" style={{ whiteSpace: 'nowrap' }}>
    {moneyFormat.format(toNumber(value))}{' '}
    <img src="/omr_symbol.png" alt="OMR" style={{ height: '0.8em', verticalAlign: 'baseline', opacity: 0.75 }} />
  </span>
);

const toDate = (value) => {
  if (!value) return null;
  const date = typeof value === 'string' ? parseISO(value) : new Date(value);
  return isValid(date) ? date : null;
};

export const formatDateTime = (value) => {
  const date = toDate(value);
  return date ? format(date, 'MMM d, yyyy · HH:mm') : '—';
};

export const formatDate = (value) => {
  const date = toDate(value);
  return date ? format(date, 'MMM d, yyyy') : '—';
};

export const formatShortDate = (value) => {
  const date = toDate(value);
  return date ? format(date, 'MMM d') : '—';
};

export const relativeTime = (value) => {
  const date = toDate(value);
  if (!date) return '';
  const diff = (Date.now() - date.getTime()) / 1000;
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)}d ago`;
  return format(date, 'MMM d');
};

export const compactNumber = (value = 0) =>
  new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(toNumber(value));

export const shortId = (id = '') => String(id).slice(0, 8).toUpperCase();

export { toDate, toNumber };

/** Weekly totals from receipts ({created_at, subtotal}), oldest first. */
export const weeklyBuckets = (receipts = []) => {
  const groups = {};
  receipts.forEach((r) => {
    const date = toDate(r.created_at);
    if (!date) return;
    const day = (date.getDay() + 6) % 7; // Monday start
    const start = new Date(date.getFullYear(), date.getMonth(), date.getDate() - day);
    const key = format(start, 'yyyy-MM-dd');
    groups[key] = groups[key] || { week: key, total: 0, count: 0 };
    groups[key].total += Number(r.subtotal || r.amount || 0);
    groups[key].count += 1;
  });
  return Object.values(groups).sort((a, b) => (a.week > b.week ? 1 : -1));
};
