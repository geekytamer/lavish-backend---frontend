// 1.48.0 (owner, 2026-12-21): where Lavish's money comes from, month by month,
// for the admin Overview → Income page.
//
//   subscriptions  store package payments (Basic, Pro), counted on the day the
//                  store paid; single features bought outside a package
//   commission     % of each paid order line (cancelled / refunded lines left out),
//                  with the rate frozen on the line (1.41.0) or the store's rate now
//   services       Lavish delivery / packing per order (on hold since 1.48.0)
//   gifts          the gift service fee customers pay
const fees = require('./fees');
const plans = require('./plans');
const { round3 } = require('./prices');

const monthOf = (iso) => String(iso || '').slice(0, 7);

function lastMonths(n, now = new Date()) {
  const out = [];
  for (let i = n - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    out.push(d.toISOString().slice(0, 7));
  }
  return out;
}

function emptyMonth(month) {
  return {
    month,
    plans: Object.fromEntries(plans.PLAN_IDS.map((p) => [p, 0])),
    otherPlans: 0, features: 0, commission: 0, services: 0, gifts: 0,
  };
}

function income(db, { months = 6, now = new Date() } = {}) {
  const n = Math.min(24, Math.max(1, Math.trunc(Number(months) || 6)));
  const list = lastMonths(n, now);
  const from = `${list[0]}-01`;
  const by = Object.fromEntries(list.map((m) => [m, emptyMonth(m)]));

  db.all(
    `SELECT kind, item, amount, COALESCE(paid_at, created_at) AS at FROM store_payments
      WHERE status IN ('paid', 'applied') AND amount > 0 AND kind IN ('plan', 'feature') AND COALESCE(paid_at, created_at) >= ?`,
    [from],
  ).forEach((r) => {
    const slot = by[monthOf(r.at)];
    if (!slot) return;
    if (r.kind === 'feature') slot.features += Number(r.amount) || 0;
    else if (r.item in slot.plans) slot.plans[r.item] += Number(r.amount) || 0;
    else slot.otherPlans += Number(r.amount) || 0;
  });

  const rateNow = fees.currentRates(db);
  db.all(
    `SELECT o.created_at AS at, oi.vendor_id, oi.line_total, oi.commission_rate, COALESCE(oi.service_fee, 0) AS service_fee
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE o.payment_status = 'paid' AND COALESCE(oi.status, '') NOT IN ('cancelled', 'refunded') AND o.created_at >= ?`,
    [from],
  ).forEach((r) => {
    const slot = by[monthOf(r.at)];
    if (!slot) return;
    const rate = r.commission_rate != null ? Number(r.commission_rate) : rateNow(r.vendor_id);
    slot.commission += ((Number(r.line_total) || 0) * rate) / 100;
    slot.services += Number(r.service_fee) || 0;
  });

  db.all("SELECT created_at AS at, COALESCE(gift_fee, 0) AS fee FROM orders WHERE payment_status = 'paid' AND created_at >= ?", [from])
    .forEach((r) => {
      const slot = by[monthOf(r.at)];
      if (slot) slot.gifts += Number(r.fee) || 0;
    });

  const rows = list.map((m) => {
    const s = by[m];
    const planTotals = Object.fromEntries(Object.entries(s.plans).map(([k, val]) => [k, round3(val)]));
    const subscriptions = round3(Object.values(s.plans).reduce((a, b) => a + b, 0) + s.otherPlans + s.features);
    const orderFees = round3(s.commission + s.services + s.gifts);
    return {
      month: m,
      plans: planTotals,
      otherPlans: round3(s.otherPlans),
      features: round3(s.features),
      subscriptions,
      commission: round3(s.commission),
      services: round3(s.services),
      gifts: round3(s.gifts),
      orderFees,
      total: round3(subscriptions + orderFees),
    };
  });
  const sum = (key) => round3(rows.reduce((a, r) => a + (r[key] || 0), 0));
  const totals = {
    plans: Object.fromEntries(plans.PLAN_IDS.map((p) => [p, round3(rows.reduce((a, r) => a + r.plans[p], 0))])),
    otherPlans: sum('otherPlans'),
    features: sum('features'),
    subscriptions: sum('subscriptions'),
    commission: sum('commission'),
    services: sum('services'),
    gifts: sum('gifts'),
    orderFees: sum('orderFees'),
    total: sum('total'),
  };
  return { months: rows, totals };
}

module.exports = { income, lastMonths };
