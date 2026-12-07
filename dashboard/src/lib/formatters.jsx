import { format as dfFormat, isValid, parseISO } from 'date-fns';
import { ar } from 'date-fns/locale';
import { isRTL, t } from '../i18n/index.js';

// Month names follow the dashboard language; digits stay Western (0-9).
// Arabic reads day-first with the full month name, e.g. "5 فبراير 2026".
const format = (date, pattern) =>
  isRTL() ? dfFormat(date, pattern.replace('MMM d, yyyy', 'd MMMM yyyy').replace('MMM d', 'd MMMM'), { locale: ar }) : dfFormat(date, pattern);

const toNumber = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

const moneyFormat = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 3 });

/** Plain string amount, e.g. "12.50 OMR". Safe for print windows, titles and tooltips. */
export const formatCurrencyStr = (value = 0) => t("{0} OMR", { 0: moneyFormat.format(toNumber(value)) });

/** Amount with the OMR symbol image, for in-app display. */
export const formatCurrency = (value = 0) => (
  <span className="currency-wrap" style={{ whiteSpace: 'nowrap' }}>
    {moneyFormat.format(toNumber(value))}{' '}
    <img src="/omr_symbol.png" alt={t("OMR")} style={{ height: '0.8em', verticalAlign: 'baseline', opacity: 0.75 }} />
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
  if (diff < 60) return t("just now");
  if (diff < 3600) return t("{0}m ago", { 0: Math.floor(diff / 60) });
  if (diff < 86400) return t("{0}h ago", { 0: Math.floor(diff / 3600) });
  if (diff < 86400 * 7) return t("{0}d ago", { 0: Math.floor(diff / 86400) });
  return format(date, 'MMM d');
};

export const compactNumber = (value = 0) =>
  new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(toNumber(value));

export const shortId = (id = '') => String(id).slice(0, 8).toUpperCase();

export { toDate, toNumber };

