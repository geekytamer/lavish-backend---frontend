// Order problems (1.37.0): a customer reports a problem with one item of an
// order (didn't arrive, wrong item, damaged, not as described, wrong size),
// the store answers in its dashboard, and Lavish steps in when needed.
//
//   open       customer reported; the store has `storeDays` working days to answer
//   answered   the store offered a replacement, a part refund or said no; the
//              customer accepts it or asks Lavish to help
//   escalated  Lavish (admin) decides
//   resolved   closed with an outcome: refund | replacement | rejected
//   withdrawn  the customer closed it
//
// While a problem is open, answered or escalated, that item's money is HELD:
// it is not paid to the store. A refund comes out of the store's money: from
// the item itself when it is not paid out yet, otherwise it is taken off the
// store's next payment. The admin can say Lavish pays a refund instead.
// The customer's money is sent back by the admin (Thawani merchant portal),
// who then marks the refund as sent with its reference.
const { getSetting, setSetting } = require('./settings');

function parseJson(value, fallback) {
  if (value == null || value === '') return fallback;
  try { return JSON.parse(value); } catch (_e) { return fallback; }
}

const REASONS = ['not_arrived', 'wrong_item', 'damaged', 'not_as_described', 'wrong_size', 'missing_parts', 'other'];
const WANTS = ['refund', 'replacement', 'return'];
const OPEN_STATUSES = ['open', 'answered', 'escalated'];
const STORE_ACTIONS = ['refund', 'replacement', 'reject'];
const OUTCOMES = ['refund', 'replacement', 'rejected'];
const MAX_PHOTOS = 4;
const OMAN_OFFSET_MS = 4 * 3600000;
const DAY = 86400000;
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

const DEFAULT_RULES = { returnDays: 7, storeDays: 2, refundDays: 5, customerDays: 3 };
const RULE_LIMITS = { returnDays: [1, 60], storeDays: [1, 10], refundDays: [1, 30], customerDays: [1, 14] };

function rules(db) {
  const saved = parseJson(getSetting(db, 'problem_rules', null), {}) || {};
  const out = { ...DEFAULT_RULES };
  Object.keys(DEFAULT_RULES).forEach((k) => {
    const n = Number(saved[k]);
    const [min, max] = RULE_LIMITS[k];
    if (Number.isInteger(n) && n >= min && n <= max) out[k] = n;
  });
  return out;
}

function saveRules(db, input = {}) {
  const current = rules(db);
  Object.keys(DEFAULT_RULES).forEach((k) => {
    if (input[k] == null || input[k] === '') return;
    const n = Number(input[k]);
    const [min, max] = RULE_LIMITS[k];
    if (!Number.isInteger(n) || n < min || n > max) {
      const err = new Error(`${k} must be a whole number from ${min} to ${max}`);
      err.status = 400; err.expose = true;
      throw err;
    }
    current[k] = n;
  });
  setSetting(db, 'problem_rules', JSON.stringify(current));
  return current;
}

/** Oman weekend is Friday and Saturday. */
function isWorkingDay(ms) {
  const day = new Date(ms + OMAN_OFFSET_MS).getUTCDay();
  return day !== 5 && day !== 6;
}

/** `days` working days after `from` (Oman time, Fri/Sat skipped). */
function addWorkingDays(from, days) {
  let t = new Date(from).getTime();
  let left = days;
  while (left > 0) {
    t += DAY;
    if (isWorkingDay(t)) left -= 1;
  }
  return new Date(t).toISOString();
}

/** When the item reached the customer (delivered/completed), else null. */
function deliveredAt(db, item) {
  if (['delivered', 'completed'].includes(String(item.status || ''))) {
    const h = db.get(
      `SELECT created_at FROM order_status_history
        WHERE order_id = ? AND (vendor_id = ? OR vendor_id IS NULL) AND status IN ('delivered','completed')
        ORDER BY created_at ASC LIMIT 1`,
      [item.order_id, item.vendor_id],
    );
    return h?.created_at || item.status_updated_at || null;
  }
  return null;
}

/**
 * Can the customer report a problem with this item now? Returns
 * { ok, reasons, until, why } where `reasons` are the ones allowed now.
 * Before delivery only "didn't arrive" is possible; after delivery every
 * reason, for `returnDays` days.
 */
function canReport(db, order, item, now = new Date()) {
  if (!order || order.payment_status !== 'paid') return { ok: false, why: 'not_paid' };
  if (['cancelled', 'refunded'].includes(String(item.status || ''))) return { ok: false, why: 'cancelled' };
  const open = db.get(`SELECT id FROM order_problems WHERE item_id = ? AND status IN (${OPEN_STATUSES.map(() => '?').join(',')})`, [item.id, ...OPEN_STATUSES]);
  if (open) return { ok: false, why: 'already_open', problemId: open.id };
  const r = rules(db);
  const delivered = deliveredAt(db, item);
  if (!delivered) return { ok: true, reasons: ['not_arrived', 'other'], until: null };
  const until = new Date(new Date(delivered).getTime() + r.returnDays * DAY);
  if (now > until) return { ok: false, why: 'too_late', until: until.toISOString() };
  return { ok: true, reasons: REASONS, until: until.toISOString() };
}

/** Most the customer can get back for this item: what they paid for it. */
function maxRefund(item) {
  return round3(Math.max(0, (Number(item.line_total) || 0) - (Number(item.discount_share) || 0))
    + (Number(item.delivery_share) || 0) + (Number(item.tax_share) || 0));
}

/** Item ids whose money is held (problem still open) for one store or all. */
function heldItemIds(db, vendorId) {
  const rows = db.all(
    `SELECT DISTINCT item_id FROM order_problems WHERE status IN (${OPEN_STATUSES.map(() => '?').join(',')})${vendorId ? ' AND vendor_id = ?' : ''}`,
    [...OPEN_STATUSES, ...(vendorId ? [vendorId] : [])],
  );
  return new Set(rows.map((r) => Number(r.item_id)));
}

/**
 * Refunds the store pays that must be taken off its next payment (the item
 * was already paid out when the refund was agreed).
 */
function pendingDeductions(db, vendorId) {
  return db.all(
    `SELECT id, order_id, item_id, vendor_id, refund_amount FROM order_problems
      WHERE outcome = 'refund' AND refund_on_line = 0 AND COALESCE(refund_paid_by, 'store') = 'store'
        AND refund_amount > 0 AND deduct_payout_id IS NULL${vendorId ? ' AND vendor_id = ?' : ''}`,
    vendorId ? [vendorId] : [],
  );
}

function serialize(row, extra = {}, { forCustomer = false } = {}) {
  if (!row) return null;
  const out = {
    id: row.id,
    orderId: row.order_id,
    itemId: Number(row.item_id),
    vendorId: row.vendor_id,
    reason: row.reason,
    wants: row.wants,
    details: row.details || '',
    photos: parseJson(row.photos, []) || [],
    status: row.status,
    storeDueAt: row.store_due_at,
    storeLate: row.status === 'open' && row.store_due_at ? new Date() > new Date(row.store_due_at) : false,
    storeAnswer: row.store_action ? {
      action: row.store_action, amount: row.store_amount == null ? null : round3(row.store_amount),
      message: row.store_message || '', answeredAt: row.store_answered_at,
    } : null,
    escalatedAt: row.escalated_at,
    outcome: row.outcome,
    decidedBy: row.decided_by,
    adminNote: row.admin_note || '',
    refund: row.outcome === 'refund' ? {
      amount: round3(row.refund_amount), status: row.refund_status || 'to_send',
      reference: row.refund_reference || null, sentAt: row.refund_sent_at,
      ...(forCustomer ? {} : { paidBy: row.refund_paid_by || 'store', fromNextPayment: !row.refund_on_line && (row.refund_paid_by || 'store') === 'store' }),
    } : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    closedAt: row.closed_at,
    // 1.53.0: when the chat was deleted (settled), else null.
    chatDeletedAt: row.chat_cleared_at || null,
    ...extra,
  };
  return out;
}

const SENDERS = ['customer', 'store', 'lavish'];
const MAX_MESSAGE = 1000;

/**
 * 1.39.0: the problem as a chat, oldest first. Steps that are saved on the
 * problem itself (the report, the store's answer, asking Lavish, the end, the
 * refund) are shown as messages too, so old problems read the same way.
 *
 * Each entry: { id, from: customer|store|lavish|system, kind, text, photos, at, ... }
 *   kind  report | answer | message | escalated | decision | accepted | auto
 *         | closed_by_store | withdrawn | refund_sent
 * Photos are stored paths; the route turns them into full links.
 */
function chat(row, messages = [], { forCustomer = false } = {}) {
  if (!row) return [];
  const out = [];
  const add = (entry) => { if (entry.at) out.push({ text: '', photos: [], ...entry }); };
  add({
    id: `report-${row.id}`, from: 'customer', kind: 'report', at: row.created_at,
    reason: row.reason, wants: row.wants, text: row.details || '', photos: parseJson(row.photos, []) || [],
  });
  if (row.store_action) {
    add({
      id: `answer-${row.id}`, from: 'store', kind: 'answer', at: row.store_answered_at,
      action: row.store_action, amount: row.store_amount == null ? null : round3(row.store_amount), text: row.store_message || '',
    });
  }
  if (row.escalated_at) add({ id: `escalated-${row.id}`, from: 'system', kind: 'escalated', at: row.escalated_at });
  messages.forEach((m) => add({
    id: m.id, from: m.sender, kind: 'message', at: m.created_at, text: m.text || '', photos: parseJson(m.photos, []) || [],
  }));
  if (row.status === 'withdrawn') add({ id: `closed-${row.id}`, from: 'system', kind: 'withdrawn', at: row.closed_at });
  if (row.status === 'resolved') {
    const base = { id: `closed-${row.id}`, at: row.closed_at, outcome: row.outcome, amount: row.outcome === 'refund' ? round3(row.refund_amount) : null };
    if (row.decided_by === 'admin') {
      add({ ...base, from: 'lavish', kind: 'decision', text: row.admin_note || '',
        ...(forCustomer || row.outcome !== 'refund' ? {} : { paidBy: row.refund_paid_by || 'store' }) });
    } else {
      const kind = { customer: 'accepted', auto: 'auto', store: 'closed_by_store' }[row.decided_by] || 'accepted';
      add({ ...base, from: 'system', kind });
    }
  }
  if (row.outcome === 'refund' && row.refund_status === 'sent') {
    add({ id: `refund-${row.id}`, from: 'lavish', kind: 'refund_sent', at: row.refund_sent_at, amount: round3(row.refund_amount),
      ...(forCustomer ? {} : { reference: row.refund_reference || null }) });
  }
  // Stable order: by time, steps on the same second keep the order above.
  return out.map((e, i) => [e, i])
    .sort((a, b) => (String(a[0].at) < String(b[0].at) ? -1 : String(a[0].at) > String(b[0].at) ? 1 : a[1] - b[1]))
    .map(([e]) => e);
}

module.exports = {
  SENDERS, MAX_MESSAGE, chat,
  REASONS, WANTS, OPEN_STATUSES, STORE_ACTIONS, OUTCOMES, MAX_PHOTOS, DEFAULT_RULES,
  rules, saveRules, addWorkingDays, isWorkingDay, deliveredAt, canReport, maxRefund,
  heldItemIds, pendingDeductions, serialize, round3,
};
