// 1.35.0: store subscriptions. A store's package (vendors.plan, paid until
// vendors.plan_until), single features bought outside a package (feature
// exceptions, lib/plans) and Lavish services (vendors.services JSON).
//
// Owner's rule (2026-12-17): the store pays first, then the admin turns the
// package or service on. Payments are rows in `store_payments`:
//   pending   asked for, not paid yet (card payment not finished)
//   paid      money received (card via Thawani, or recorded by the admin)
//   applied   the admin turned it on
//   cancelled given up / replaced by a newer request
// Per-order services (delivery, packing) cost nothing up front: they are taken
// from the store's weekly payment, so they go straight to "paid".
const { v4: uuid } = require('uuid');
const plans = require('./plans');
const prices = require('./prices');
const { ValidationError } = require('./validate');

const KINDS = ['plan', 'service', 'feature'];
const MAX_MONTHS = 12;
const round3 = prices.round3;

function parse(json, fallback) {
  if (!json) return fallback;
  try {
    const v = JSON.parse(json);
    return v && typeof v === 'object' ? v : fallback;
  } catch (e) {
    return fallback;
  }
}

/** {delivery: bool, packing: bool} for a vendors row. */
function servicesOf(row) {
  const saved = parse(row && row.services, {});
  return Object.fromEntries(prices.SERVICES.map((s) => [s, !!saved[s]]));
}

function cleanServices(input, current) {
  const src = input && typeof input === 'object' ? input : {};
  return Object.fromEntries(prices.SERVICES.map((s) => [s, s in src ? !!src[s] : !!current[s]]));
}

function cleanDate(value) {
  if (value === '' || value == null) return null;
  const s = String(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) {
    throw new ValidationError('planUntil', 'planUntil must be a date (YYYY-MM-DD)');
  }
  return s;
}

function addMonths(ymd, months) {
  const [y, m, d] = ymd.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1 + months, d));
  return date.toISOString().slice(0, 10);
}

const today = () => new Date().toISOString().slice(0, 10);

/** What one item costs: packages and extra features per month, services per order. */
function priceOf(all, kind, item) {
  if (kind === 'plan') return all.plans[item] ?? null;
  if (kind === 'feature') return all.extras[item] ?? null;
  if (kind === 'service') return all.services[item] ?? null;
  return null;
}

function validItem(kind, item) {
  if (kind === 'plan') return plans.PLAN_IDS.includes(item);
  if (kind === 'feature') return prices.EXTRA_FEATURES.includes(item);
  if (kind === 'service') return prices.SERVICES.includes(item);
  return false;
}

function paymentOut(row) {
  return {
    id: row.id,
    vendorId: row.vendor_id,
    kind: row.kind,
    item: row.item,
    months: row.months || 1,
    amount: Number(row.amount) || 0,
    status: row.status,
    method: row.method || null,
    reference: row.reference || null,
    note: row.note || null,
    createdAt: row.created_at,
    paidAt: row.paid_at || null,
    appliedAt: row.applied_at || null,
  };
}

/** Everything about one store's subscription (store page "My subscription" and admin). */
function storeSubscription(db, vendorId) {
  const row = db.get('SELECT id, name, logo_url, plan, plan_until, feature_overrides, services FROM vendors WHERE id = ?', [vendorId]);
  if (!row) return null;
  const allPlans = plans.loadPlans(db);
  const all = prices.loadPrices(db);
  const access = plans.storeAccess(db, row, allPlans);
  const payments = db.all('SELECT * FROM store_payments WHERE vendor_id = ? ORDER BY created_at DESC LIMIT 40', [vendorId]).map(paymentOut);
  return {
    vendorId: row.id,
    name: row.name,
    logoUrl: row.logo_url || null,
    plan: access.plan,
    planUntil: row.plan_until || null,
    expired: !!(row.plan_until && row.plan_until < today()),
    features: access.features,
    overrides: access.overrides,
    maxProducts: access.maxProducts,
    services: servicesOf(row),
    plans: allPlans.plans.map((p) => ({ ...p, price: all.plans[p.id] ?? 0 })),
    prices: all,
    payments,
  };
}

/** One line per store for the admin list. */
function listSubscriptions(db) {
  const allPlans = plans.loadPlans(db);
  const rows = db.all('SELECT id, name, logo_url, status, plan, plan_until, feature_overrides, services FROM vendors ORDER BY name');
  const open = db.all("SELECT * FROM store_payments WHERE status IN ('pending', 'paid') ORDER BY created_at DESC");
  const openBy = {};
  open.forEach((p) => { (openBy[p.vendor_id] = openBy[p.vendor_id] || []).push(paymentOut(p)); });
  return rows.map((r) => {
    const access = plans.storeAccess(db, r, allPlans);
    return {
      vendorId: r.id,
      name: r.name,
      logoUrl: r.logo_url || null,
      status: r.status || 'active',
      plan: access.plan,
      planUntil: r.plan_until || null,
      expired: !!(r.plan_until && r.plan_until < today()),
      services: servicesOf(r),
      requests: openBy[r.id] || [],
    };
  });
}

/**
 * A store asks for a package, a single feature or a service. Replaces an
 * older unpaid request for the same thing. Returns the payment row.
 */
function createRequest(db, vendorId, { kind, item, months } = {}, { createdBy } = {}) {
  if (!KINDS.includes(kind) || !validItem(kind, item)) {
    throw new ValidationError('item', 'Unknown package, feature or service');
  }
  const all = prices.loadPrices(db);
  const m = kind === 'service' ? 1 : Math.min(MAX_MONTHS, Math.max(1, Math.trunc(Number(months) || 1)));
  // Services are paid per order from the weekly payment: nothing to pay now.
  const amount = kind === 'service' ? 0 : round3((priceOf(all, kind, item) || 0) * m);
  const now = new Date().toISOString();
  db.run("UPDATE store_payments SET status = 'cancelled' WHERE vendor_id = ? AND kind = ? AND item = ? AND status = 'pending'", [vendorId, kind, item]);
  const id = uuid();
  db.run(
    `INSERT INTO store_payments (id, vendor_id, kind, item, months, amount, status, method, created_by, created_at, paid_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, vendorId, kind, item, m, amount, amount > 0 ? 'pending' : 'paid', amount > 0 ? 'card' : 'free', createdBy || null, now, amount > 0 ? null : now],
  );
  return db.get('SELECT * FROM store_payments WHERE id = ?', [id]);
}

function markPaid(db, paymentId, { method, sessionId, reference, note } = {}) {
  const now = new Date().toISOString();
  return db.run(
    `UPDATE store_payments SET status = 'paid', paid_at = ?, method = COALESCE(?, method), session_id = COALESCE(?, session_id),
            reference = COALESCE(?, reference), note = COALESCE(?, note)
      WHERE id = ? AND status = 'pending'`,
    [now, method || null, sessionId || null, reference || null, note || null, paymentId],
  ) > 0;
}

/**
 * Turn on what a paid request is for. Packages move "paid until" forward by
 * the months paid (from today, or from the current end date if still running).
 */
function applyPayment(db, paymentId) {
  const pay = db.get('SELECT * FROM store_payments WHERE id = ?', [paymentId]);
  if (!pay) return { error: 'Payment not found', status: 404 };
  if (pay.status === 'applied') return { payment: paymentOut(pay), already: true };
  if (pay.status !== 'paid') return { error: 'This request is not paid yet', status: 409 };
  const vendor = db.get('SELECT * FROM vendors WHERE id = ?', [pay.vendor_id]);
  if (!vendor) return { error: 'Store not found', status: 404 };
  const sets = {};
  if (pay.kind === 'plan') {
    const from = vendor.plan === pay.item && vendor.plan_until && vendor.plan_until > today() ? vendor.plan_until : today();
    Object.assign(sets, plans.pickPlanInput(db, { plan: pay.item, features: {} }, vendor));
    sets.plan_until = addMonths(from, pay.months || 1);
  } else if (pay.kind === 'feature') {
    Object.assign(sets, plans.pickPlanInput(db, { features: { [pay.item]: true } }, vendor));
  } else if (pay.kind === 'service') {
    sets.services = JSON.stringify({ ...servicesOf(vendor), [pay.item]: true });
  }
  const now = new Date().toISOString();
  db.transaction((exec) => {
    Object.entries(sets).forEach(([col, val]) => exec(`UPDATE vendors SET ${col} = ? WHERE id = ?`, [val, vendor.id])); // columns from this file / plans
    exec("UPDATE store_payments SET status = 'applied', applied_at = ? WHERE id = ?", [now, pay.id]);
  });
  plans.syncVendor(db, vendor.id);
  return { payment: paymentOut(db.get('SELECT * FROM store_payments WHERE id = ?', [pay.id])) };
}

/**
 * Admin changes a store directly: package, paid-until date, feature
 * exceptions, services. Returns the column values to write.
 */
function pickAdminInput(db, body, vendorRow) {
  const b = body || {};
  let out;
  try {
    out = plans.pickPlanInput(db, b, vendorRow);
  } catch (err) {
    throw new ValidationError(err.field || 'plan', err.message);
  }
  if (Object.prototype.hasOwnProperty.call(b, 'planUntil')) out.plan_until = cleanDate(b.planUntil);
  if (b.services && typeof b.services === 'object') out.services = JSON.stringify(cleanServices(b.services, servicesOf(vendorRow)));
  return out;
}

/** Lavish services a store has right now, for orders: ['delivery', 'packing']. */
function activeServices(row) {
  const s = servicesOf(row);
  return prices.SERVICES.filter((k) => s[k]);
}

module.exports = {
  KINDS,
  servicesOf,
  activeServices,
  storeSubscription,
  listSubscriptions,
  createRequest,
  markPaid,
  applyPayment,
  pickAdminInput,
  paymentOut,
  priceOf,
  addMonths,
};
