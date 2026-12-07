// Order steps (1.7.0). The stored names stay the same as before so older app
// versions keep working; only the wording changed:
//   paid        -> "New order" (payment confirmed, the store has to start)
//   processing  -> "Preparing" (at the tailor or in the boutique)
//   shipped     -> "With delivery" (at the delivery office or with the driver)
//   delivered   -> "Delivered" to the customer
// A store can add a short note to a step, e.g. "At the tailor" or "Driver: Ali".

const STEP_RANK = {
  initiated: 0, pending: 0, paid: 1, processing: 2, shipped: 3, delivered: 4, completed: 5,
};

// Steps the customer is told about when a store reaches them.
const CUSTOMER_STEPS = ['processing', 'shipped', 'delivered', 'cancelled'];

const LABELS = {
  pending: { en: 'Waiting for payment', ar: 'بانتظار الدفع' },
  initiated: { en: 'Waiting for payment', ar: 'بانتظار الدفع' },
  paid: { en: 'New order', ar: 'طلب جديد' },
  processing: { en: 'Preparing', ar: 'قيد التجهيز' },
  shipped: { en: 'With delivery', ar: 'مع التوصيل' },
  delivered: { en: 'Delivered', ar: 'تم التوصيل' },
  completed: { en: 'Completed', ar: 'مكتمل' },
  cancelled: { en: 'Cancelled', ar: 'ملغي' },
  refunded: { en: 'Refunded', ar: 'مسترد' },
};

const label = (status, lang = 'en') => (LABELS[status] || { en: status, ar: status })[lang === 'ar' ? 'ar' : 'en'];

/**
 * Overall order status from its lines: the least advanced step among lines
 * that are not cancelled (so the order shows "Delivered" only when every
 * store has delivered). All lines cancelled -> cancelled.
 */
function overallStatus(lines) {
  const active = lines.filter((l) => !['cancelled', 'refunded'].includes(String(l.status || '')));
  if (!active.length) return lines.length ? 'cancelled' : 'pending';
  let best = null;
  active.forEach((l) => {
    const s = STEP_RANK[l.status] == null ? 'pending' : l.status;
    if (best == null || STEP_RANK[s] < STEP_RANK[best]) best = s;
  });
  return best;
}

module.exports = { STEP_RANK, CUSTOMER_STEPS, LABELS, label, overallStatus };
