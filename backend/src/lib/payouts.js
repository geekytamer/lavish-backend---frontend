// Money split per store and weekly/monthly payouts (1.5.0).
//
// One customer order can hold items from several stores and is paid once.
// Each store earns its own item lines:
//   store sales  = sum of its line totals
//   store discount = its share of a STORE coupon (a Lavish-wide coupon is paid by Lavish)
//   commission   = (sales - store discount) x commission % (frozen when the order was placed)
//   store gets   = sales - store discount - commission + its delivery fee + its tax (1.12.0)
//                  - Lavish services (delivery/packing by Lavish, per order, 1.35.0)
//                  - refunds agreed for the line (order problems, 1.37.0)
// Commission is not taken on money given back: a refund lowers the sales the
// commission is counted on. An item with an open problem is HELD (not paid
// out) until the problem is closed; a refund on an item already paid out is
// taken off the store's next payment (lib/problems.js).
// Lavish keeps the commission and an older app's flat delivery fee, minus any
// Lavish-wide discount. Commission is only taken on sales, never on delivery or tax.
//
// A line is "earned" once its order is paid and the line is not cancelled.
// Periods follow Oman time (UTC+4); weeks start on Monday.

const { defaultCommissionRate } = require('./settings');
const problems = require('./problems');

const OMAN_OFFSET_MS = 4 * 3600000;
const EXCLUDED_LINE_STATUSES = ['cancelled', 'refunded'];
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

function rateOf(value, fallback) {
  return value == null || value === '' || !Number.isFinite(Number(value)) ? fallback : Number(value);
}

/** Commission % each store pays right now (store override or platform default). */
function currentRates(db) {
  const fallback = defaultCommissionRate(db);
  const rows = db.all('SELECT id, commission_rate FROM vendors');
  const map = Object.fromEntries(rows.map((r) => [r.id, rateOf(r.commission_rate, fallback)]));
  return (vendorId) => (vendorId in map ? map[vendorId] : fallback);
}

/** Money for one order line, as the store sees it. */
function lineMoney(line, fallbackRate) {
  const sales = round3(line.line_total);
  const discount = round3(Math.min(Number(line.discount_share) || 0, sales));
  const rate = rateOf(line.commission_rate, fallbackRate);
  const base = round3(sales - discount);
  const delivery = round3(line.delivery_share);
  const tax = round3(line.tax_share);
  const services = round3(line.service_fee);
  const refund = round3(line.refund_amount);
  // A refund first gives back the goods (no commission on them), then delivery/tax.
  const refundGoods = round3(Math.min(refund, base));
  const commission = round3(((base - refundGoods) * rate) / 100);
  return {
    sales, discount, rate, commission, delivery, tax, services, refund,
    net: round3(base - refund - commission - services + delivery + tax),
  };
}

function ymd(date) {
  return date.toISOString().slice(0, 10);
}

/** Oman-local calendar date (YYYY-MM-DD) for a moment in time. */
function omanDay(when = new Date()) {
  return ymd(new Date(new Date(when).getTime() + OMAN_OFFSET_MS));
}

/**
 * Week (Mon-Sun) or month containing `date` (YYYY-MM-DD, Oman time).
 * `from`/`to` are UTC instants for queries (`to` is exclusive).
 */
function periodBounds(type, date) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? String(date) : omanDay();
  const [y, m, d] = day.split('-').map(Number);
  let start;
  let next;
  if (type === 'month') {
    start = new Date(Date.UTC(y, m - 1, 1));
    next = new Date(Date.UTC(y, m, 1));
  } else {
    const base = new Date(Date.UTC(y, m - 1, d));
    const sinceMonday = (base.getUTCDay() + 6) % 7;
    start = new Date(base.getTime() - sinceMonday * 86400000);
    next = new Date(start.getTime() + 7 * 86400000);
  }
  const end = new Date(next.getTime() - 86400000);
  const prevDay = new Date(start.getTime() - 86400000);
  return {
    type: type === 'month' ? 'month' : 'week',
    start: ymd(start),
    end: ymd(end),
    from: new Date(start.getTime() - OMAN_OFFSET_MS).toISOString(),
    to: new Date(next.getTime() - OMAN_OFFSET_MS).toISOString(),
    previous: ymd(prevDay),
    next: ymd(next),
  };
}

const EARNED_SQL = `o.payment_status = 'paid'
  AND COALESCE(oi.status, '') NOT IN (${EXCLUDED_LINE_STATUSES.map((s) => `'${s}'`).join(',')})`;
const WHEN_SQL = 'COALESCE(o.paid_at, o.created_at)';

/**
 * Earned lines. Options: vendorId, from/to (UTC ISO, `to` exclusive),
 * before (UTC ISO, exclusive), unpaidOnly.
 */
function earnedLines(db, { vendorId, from, to, before, unpaidOnly } = {}) {
  const where = [EARNED_SQL];
  const args = [];
  if (vendorId) { where.push('oi.vendor_id = ?'); args.push(vendorId); }
  if (from) { where.push(`${WHEN_SQL} >= ?`); args.push(from); }
  if (to) { where.push(`${WHEN_SQL} < ?`); args.push(to); }
  if (before) { where.push(`${WHEN_SQL} < ?`); args.push(before); }
  if (unpaidOnly) where.push('oi.payout_id IS NULL');
  return db.all(
    `SELECT oi.id, oi.order_id, oi.vendor_id, oi.product_id, oi.quantity, oi.line_total, oi.discount_share,
            oi.commission_rate, oi.payout_id, oi.status, oi.delivery_share, oi.tax_share, oi.service_fee, oi.refund_amount, ${WHEN_SQL} AS paid_at, p.name AS product_name
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       LEFT JOIN products p ON p.id = oi.product_id
      WHERE ${where.join(' AND ')}
      ORDER BY ${WHEN_SQL}, oi.id`,
    args,
  );
}

function sumLines(lines, rateFor, held = new Set()) {
  const out = { orders: new Set(), items: 0, sales: 0, discount: 0, commission: 0, delivery: 0, tax: 0, services: 0, refunds: 0, net: 0, paid: 0, due: 0, held: 0 };
  lines.forEach((line) => {
    const m = lineMoney(line, rateFor(line.vendor_id));
    out.orders.add(line.order_id);
    out.items += Number(line.quantity) || 0;
    out.sales += m.sales;
    out.discount += m.discount;
    out.commission += m.commission;
    out.delivery += m.delivery;
    out.tax += m.tax;
    out.services += m.services;
    out.refunds += m.refund;
    out.net += m.net;
    if (line.payout_id) out.paid += m.net;
    else if (held.has(Number(line.id))) out.held += m.net;
    else out.due += m.net;
  });
  return {
    orders: out.orders.size,
    items: out.items,
    sales: round3(out.sales),
    discount: round3(out.discount),
    commission: round3(out.commission),
    delivery: round3(out.delivery),
    tax: round3(out.tax),
    services: round3(out.services),
    refunds: round3(out.refunds),
    net: round3(out.net),
    paid: round3(out.paid),
    due: round3(out.due),
    held: round3(out.held),
  };
}

/** Refunds to take off a store's next payment, as { total, list }. */
function deductionsFor(db, vendorId) {
  const list = problems.pendingDeductions(db, vendorId).map((d) => ({
    problemId: d.id, orderId: d.order_id, itemId: Number(d.item_id), amount: round3(d.refund_amount),
  }));
  return { total: round3(list.reduce((s, d) => s + d.amount, 0)), list };
}

/**
 * What each store earned in a week/month and what is still to pay.
 * `olderDue` is money from before this period that was never paid.
 */
function statement(db, { period = 'week', date, vendorId } = {}) {
  const bounds = periodBounds(period, date);
  const rateFor = currentRates(db);
  const held = problems.heldItemIds(db, vendorId);
  const inPeriod = earnedLines(db, { vendorId, from: bounds.from, to: bounds.to });
  const older = earnedLines(db, { vendorId, before: bounds.from, unpaidOnly: true });

  const vendorRows = vendorId
    ? db.all('SELECT id, name, logo_url, status FROM vendors WHERE id = ?', [vendorId])
    : db.all('SELECT id, name, logo_url, status FROM vendors ORDER BY name');
  const group = (lines) => lines.reduce((acc, l) => { (acc[l.vendor_id] = acc[l.vendor_id] || []).push(l); return acc; }, {});
  const periodBy = group(inPeriod);
  const olderBy = group(older);

  const vendors = vendorRows
    .map((v) => {
      const s = sumLines(periodBy[v.id] || [], rateFor, held);
      const olderSum = sumLines(olderBy[v.id] || [], rateFor, held);
      const olderDue = olderSum.due;
      // Refunds on items already paid out come off the next payment.
      const refundsToTakeOff = deductionsFor(db, v.id).total;
      return {
        vendorId: v.id,
        name: v.name,
        logoUrl: v.logo_url || null,
        status: v.status || 'active',
        commissionRate: rateFor(v.id),
        ...s,
        held: round3(s.held + olderSum.held),
        olderDue,
        refundsToTakeOff,
      };
    })
    .filter((v) => vendorId || v.sales > 0 || v.olderDue > 0 || v.held > 0 || v.refundsToTakeOff > 0);

  const totals = vendors.reduce((t, v) => {
    ['orders', 'items', 'sales', 'discount', 'commission', 'delivery', 'tax', 'services', 'refunds', 'net', 'paid', 'due', 'held', 'olderDue', 'refundsToTakeOff'].forEach((k) => { t[k] = round3((t[k] || 0) + v[k]); });
    return t;
  }, { orders: 0, items: 0, sales: 0, discount: 0, commission: 0, delivery: 0, tax: 0, services: 0, refunds: 0, net: 0, paid: 0, due: 0, held: 0, olderDue: 0, refundsToTakeOff: 0 });
  totals.orders = new Set(inPeriod.map((l) => l.order_id)).size;

  return { period: bounds, vendors, totals };
}

/**
 * Statement for one store, order by order: every paid order in the period
 * (already paid out or still to pay) plus older orders never paid out.
 * Each order shows its items, sales, store discount, commission and what the
 * store gets. Works like a bank statement for the store's payout.
 */
function vendorStatement(db, { vendorId, period = 'week', date } = {}) {
  const bounds = periodBounds(period, date);
  const rateFor = currentRates(db);
  const vendor = db.get('SELECT id, name, logo_url FROM vendors WHERE id = ?', [vendorId]);
  if (!vendor) return null;
  const held = problems.heldItemIds(db, vendorId);
  const inPeriod = earnedLines(db, { vendorId, from: bounds.from, to: bounds.to });
  const older = earnedLines(db, { vendorId, before: bounds.from, unpaidOnly: true });

  const build = (lines, isOlder) => {
    const byOrder = new Map();
    lines.forEach((l) => {
      const m = lineMoney(l, rateFor(l.vendor_id));
      let o = byOrder.get(l.order_id);
      if (!o) {
        o = { orderId: l.order_id, date: l.paid_at, older: isOlder, items: [], sales: 0, discount: 0, commission: 0, delivery: 0, tax: 0, services: 0, net: 0, paidOut: 0, due: 0, payoutIds: new Set() };
        byOrder.set(l.order_id, o);
      }
      o.items.push({
        id: l.id, productId: l.product_id, name: l.product_name || null, quantity: Number(l.quantity) || 0,
        sales: m.sales, discount: m.discount, rate: m.rate, commission: m.commission, delivery: m.delivery, tax: m.tax, services: m.services, refund: m.refund, net: m.net, payoutId: l.payout_id || null,
        held: !l.payout_id && held.has(Number(l.id)),
      });
      o.sales += m.sales; o.discount += m.discount; o.commission += m.commission; o.delivery += m.delivery; o.tax += m.tax; o.services += m.services; o.net += m.net;
      if (l.payout_id) { o.paidOut += m.net; o.payoutIds.add(l.payout_id); } else if (held.has(Number(l.id))) o.held = (o.held || 0) + m.net; else o.due += m.net;
    });
    return [...byOrder.values()].map((o) => ({
      ...o,
      sales: round3(o.sales), discount: round3(o.discount), commission: round3(o.commission),
      delivery: round3(o.delivery), tax: round3(o.tax), services: round3(o.services), net: round3(o.net),
      paidOut: round3(o.paidOut), due: round3(o.due), held: round3(o.held || 0), payoutIds: [...o.payoutIds],
      status: o.held > 0 ? 'held' : o.due > 0 ? (o.paidOut > 0 ? 'part_paid' : 'to_pay') : 'paid_out',
    }));
  };

  const periodSum = sumLines(inPeriod, rateFor, held);
  const olderSum = sumLines(older, rateFor, held);
  const deductions = deductionsFor(db, vendorId);
  return {
    vendor: { id: vendor.id, name: vendor.name, logoUrl: vendor.logo_url || null, commissionRate: rateFor(vendor.id) },
    period: bounds,
    orders: build(inPeriod, false),
    olderOrders: build(older, true),
    refundsToTakeOff: deductions.list,
    totals: { ...periodSum, held: round3(periodSum.held + olderSum.held), olderDue: olderSum.due, olderOrders: olderSum.orders, refundsToTakeOff: deductions.total },
  };
}

/** Unpaid earned lines for one store in a period (optionally plus older unpaid ones). */
// Items with an open problem are held back. Refunds on items already paid out
// are taken off (`deductions`); `total.due` is what to pay after them.
function unpaidLinesFor(db, vendorId, bounds, includeOlder) {
  const held = problems.heldItemIds(db, vendorId);
  const lines = earnedLines(db, { vendorId, to: bounds.to, from: includeOlder ? undefined : bounds.from, unpaidOnly: true })
    .filter((l) => !held.has(Number(l.id)));
  const rateFor = currentRates(db);
  const total = sumLines(lines, rateFor);
  const deductions = deductionsFor(db, vendorId);
  total.refundsTakenOff = deductions.total;
  total.due = round3(total.due - deductions.total);
  return { lines, total, deductions: deductions.list };
}

/**
 * Per-store split of one order. `forVendorId` limits it to that store.
 * Lavish's part (commission + delivery + tax - Lavish-wide discount) is only
 * returned for the full view.
 */
function orderSplit(db, order, items, { forVendorId } = {}) {
  const rateFor = currentRates(db);
  const paid = order.payment_status === 'paid';
  const byVendor = {};
  items.forEach((it) => {
    if (forVendorId && it.vendor_id !== forVendorId) return;
    (byVendor[it.vendor_id] = byVendor[it.vendor_id] || []).push(it);
  });
  const names = Object.fromEntries(
    db.all(`SELECT id, name FROM vendors WHERE id IN (${Object.keys(byVendor).map(() => '?').join(',') || "''"})`, Object.keys(byVendor))
      .map((r) => [r.id, r.name]),
  );
  const held = problems.heldItemIds(db, forVendorId);
  const vendors = Object.entries(byVendor).map(([vId, lines]) => {
    const active = lines.filter((l) => !EXCLUDED_LINE_STATUSES.includes(String(l.status || '')));
    const money = active.map((l) => lineMoney(l, rateFor(vId)));
    const sum = (k) => round3(money.reduce((s, m) => s + m[k], 0));
    const payoutIds = [...new Set(active.map((l) => l.payout_id).filter(Boolean))];
    const allPaidOut = active.length > 0 && active.every((l) => l.payout_id);
    return {
      vendorId: vId,
      name: names[vId] || vId,
      items: active.reduce((s, l) => s + (Number(l.quantity) || 0), 0),
      sales: sum('sales'),
      discount: sum('discount'),
      commissionRate: money[0]?.rate ?? rateFor(vId),
      commission: sum('commission'),
      delivery: sum('delivery'),
      tax: sum('tax'),
      services: sum('services'),
      refunds: sum('refund'),
      net: sum('net'),
      payoutStatus: !paid ? 'not_paid_yet' : allPaidOut ? 'paid_out' : active.some((l) => !l.payout_id && held.has(Number(l.id))) ? 'held' : 'to_pay',
      payoutIds,
    };
  });
  if (forVendorId) return { vendors };

  const storeDiscount = round3(vendors.reduce((s, v) => s + v.discount, 0));
  const lavishDiscount = round3(Math.max(0, (Number(order.discount_amount) || 0) - storeDiscount));
  const commission = round3(vendors.reduce((s, v) => s + v.commission, 0));
  // Delivery fees and tax that belong to stores are in their `net` already.
  const shipping = round3(Math.max(0, (Number(order.shipping_fee) || 0) - vendors.reduce((s, v) => s + v.delivery, 0)));
  const tax = round3(Math.max(0, (Number(order.tax_amount) || 0) - vendors.reduce((s, v) => s + v.tax, 0)));
  const services = round3(vendors.reduce((s, v) => s + v.services, 0));
  // Refunds Lavish chose to pay itself (not the store).
  const lavishRefunds = round3(db.all(
    "SELECT refund_amount FROM order_problems WHERE order_id = ? AND outcome = 'refund' AND refund_paid_by = 'lavish'", [order.id],
  ).reduce((s, r) => s + (Number(r.refund_amount) || 0), 0));
  const giftFee = round3(order.gift_fee);
  return {
    vendors,
    lavish: {
      commission,
      shipping,
      tax,
      services,
      giftFee,
      discount: lavishDiscount,
      refunds: lavishRefunds,
      keeps: round3(commission + shipping + tax + services + giftFee - lavishDiscount - lavishRefunds),
    },
    storesGet: round3(vendors.reduce((s, v) => s + v.net, 0)),
  };
}

/**
 * Spread a store coupon's discount over that store's lines (by line total).
 * Mutates each line, setting `discountShare`.
 */
function allocateDiscount(lines, amount) {
  const total = lines.reduce((s, l) => s + l.lineTotal, 0);
  let left = round3(amount);
  lines.forEach((l, i) => {
    const share = i === lines.length - 1 ? left : round3(total ? (amount * l.lineTotal) / total : 0);
    l.discountShare = Math.max(0, Math.min(share, l.lineTotal));
    left = round3(left - l.discountShare);
  });
}

module.exports = {
  EXCLUDED_LINE_STATUSES,
  allocateDiscount,
  currentRates,
  deductionsFor,
  earnedLines,
  lineMoney,
  omanDay,
  orderSplit,
  periodBounds,
  statement,
  sumLines,
  unpaidLinesFor,
  vendorStatement,
};
