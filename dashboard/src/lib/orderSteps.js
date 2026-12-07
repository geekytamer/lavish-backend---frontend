import { t } from '../i18n/index.js';

// Order steps (dashboard 1.9.0). The stored status names stay the same as
// before; only what people see changed:
//   paid -> New order, processing -> Preparing, shipped -> With delivery.
export const STEP_LABELS = {
  pending: t('Waiting for payment'),
  initiated: t('Waiting for payment'),
  paid: t('New order'),
  processing: t('Preparing'),
  shipped: t('With delivery'),
  delivered: t('Delivered'),
  completed: t('Completed'),
  cancelled: t('Cancelled'),
  refunded: t('Refunded'),
};

export const stepLabel = (status) => STEP_LABELS[status] || t(String(status || '—'));

/** The steps a store walks an order through, in order. */
export const ORDER_STEPS = [
  { value: 'paid', label: t('New order'), hint: t('Paid by the customer, not started yet') },
  {
    value: 'processing',
    label: t('Preparing'),
    hint: t('At the tailor or in the boutique'),
    notes: [t('At the tailor'), t('In the boutique')],
  },
  {
    value: 'shipped',
    label: t('With delivery'),
    hint: t('At the delivery office or with the driver'),
    notes: [t('At the delivery office'), t('With the driver')],
  },
  { value: 'delivered', label: t('Delivered'), hint: t('The customer has received it') },
];

export const STEP_ORDER = ['pending', 'paid', 'processing', 'shipped', 'delivered'];

/** Filters on the Orders page. */
export const ORDER_FILTERS = ['pending', 'paid', 'processing', 'shipped', 'delivered', 'cancelled'];

/** The next step after `status`, or null when there is none. */
export function nextStep(status) {
  if (status === 'pending' || status === 'initiated' || !status) return null;
  const i = ORDER_STEPS.findIndex((s) => s.value === status);
  return i >= 0 && i < ORDER_STEPS.length - 1 ? ORDER_STEPS[i + 1] : null;
}
