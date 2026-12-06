import { clsx } from 'clsx';

const toneMap = {
  paid: 'success',
  delivered: 'success',
  completed: 'success',
  active: 'success',
  pending: 'amber',
  initiated: 'amber',
  draft: 'amber',
  unpaid: 'amber',
  processing: 'info',
  shipped: 'info',
  partial: 'info',
  failed: 'danger',
  cancelled: 'danger',
  canceled: 'danger',
  declined: 'danger',
  suspended: 'danger',
  hidden: 'subtle',
  disabled: 'danger',
};

export function StatusPill({ value, label }) {
  if (!value) return <span className="pill subtle">—</span>;
  const key = typeof value === 'string' ? value.toLowerCase() : value;
  const tone = toneMap[key] || 'info';
  return <span className={clsx('pill', tone, tone === 'subtle' && 'dot')}>{label || value}</span>;
}
