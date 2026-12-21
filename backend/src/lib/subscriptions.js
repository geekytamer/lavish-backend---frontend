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
// 1.41.0: the admin can also give a store free time on its package (method
// 'gift', amount 0, straight to "applied"), and each package payment keeps
// the day it covers until (covers_until). Prices come from lib/fees, so a
// store with its own package price pays that.
// Per-order services (delivery, packing) cost nothing up front: they are taken
// from the store's weekly payment, so they go straight to "paid".
const { v4: uuid } = require('uuid');
const plans = require('./plans');
const prices = require('./prices');
const fees = require('./fees');
const { ValidationError } = require('./validate');

const KINDS = ['plan', 'service', 'feature'];
const MAX_MONTHS = 12;
// 1.48.0 (owner, 2026-12-21): a store pays its package for 1 month or 6 months
// (save 10%). A year comes later, after the launch period.
const STORE_MONTHS = [1, 6];
const ENDS_SOON_DAYS = 5;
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
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

/**
 * 1.48.0: how late a store is with its package. `level` is null (paid, or
 * ending soon), 'yellow', 'orange' or 'red' (admin's days on the Prices page).
 * Nothing stops by itself: `canStop` only shows the admin the Stop button.
 */
function lateInfo(row, allPrices, day = today()) {
  const stopped = row && row.status === 'stopped';
  // 1.53.0: the store cancelled; it ends at the end of what it paid.
  const cancelled = !!(row && row.cancel_at_end);
  if (!row || !row.plan || !row.plan_until) return { stopped, cancelled, daysLate: 0, level: null, canStop: false, endsInDays: null };
  const left = daysBetween(day, row.plan_until);
  if (left >= 0) return { stopped, cancelled, daysLate: 0, level: null, canStop: false, endsInDays: left <= ENDS_SOON_DAYS ? left : null };
  const late = -left;
  // A cancelled package that ended is not "late": the admin can stop it at once.
  if (cancelled) return { stopped, cancelled, daysLate: late, level: null, canStop: !stopped, endsInDays: null };
  const l = allPrices.late;
  const level = late >= l.red ? 'red' : late >= l.orange ? 'orange' : late >= l.yellow ? 'yellow' : null;
  return { stopped, cancelled, daysLate: late, level: stopped ? null : level, canStop: !stopped && late >= l.stop, endsInDays: null };
}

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
    coversUntil: row.covers_until || null,
    auto: !!row.auto,
    ...(row.vendor_name !== undefined ? { vendorName: row.vendor_name, vendorLogo: row.vendor_logo || null } : {}),
  };
}

/** Fees for the dashboards: what Lavish takes from this store, and why. */
function feesOut(f) {
  return {
    commissionRate: f.commissionRate,
    commissionFrom: f.commissionFrom,
    planCommission: f.planCommission,
    defaultRate: f.defaultRate,
    planPrice: f.planPrice,
    normalPlanPrice: f.normalPlanPrice,
    planPriceFrom: f.planPriceFrom,
    offer: f.offer,
    services: f.services,
    own: {
      commissionRate: f.own.commissionRate,
      planPrice: f.own.planPrice,
      services: f.own.services,
      until: f.own.until,
      note: f.own.note,
      active: f.own.active,
      expired: f.own.expired,
    },
  };
}

/** Everything about one store's subscription (store page "My subscription" and admin). */
function storeSubscription(db, vendorId) {
  const row = db.get(
    'SELECT * FROM vendors WHERE id = ?',
    [vendorId],
  );
  if (!row) return null;
  const allPlans = plans.loadPlans(db);
  const all = prices.loadPrices(db);
  const access = plans.storeAccess(db, row, allPlans);
  const f = fees.storeFees(db, row, { prices: all });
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
    // 1.48.0
    late: lateInfo(row, all),
    stopped: row.status === 'stopped',
    months: STORE_MONTHS,
    discounts: all.discounts,
    servicesOnHold: all.servicesOnHold,
    // 1.53.0: saved card, automatic renewal, cancelled for the next renewal.
    renewal: require('./storeRenewals').renewalInfo(db, row),
    // Each package's price for THIS store (its own price for the package it
    // has), the normal price, and the commission % it comes with.
    plans: allPlans.plans.map((p) => {
      const own = p.id === row.plan && f.planPriceFrom === 'store';
      const planRate = fees.planCommission(all, p.id) ?? f.defaultRate;
      // 1.48.0: the new-store offer price while the offer runs.
      const offer = !own && f.offer.active ? f.offer.prices[p.id] ?? null : null;
      return {
        ...p,
        price: own ? f.planPrice : offer ?? all.plans[p.id] ?? 0,
        normalPrice: all.plans[p.id] ?? 0,
        offerPrice: offer,
        commissionRate: p.id === row.plan && f.commissionFrom === 'store' ? f.commissionRate : planRate,
      };
    }),
    prices: all,
    fees: feesOut(f),
    payments,
  };
}

/** One line per store for the admin list. */
function listSubscriptions(db) {
  const allPlans = plans.loadPlans(db);
  const rows = db.all(
    'SELECT id, name, logo_url, status, plan, plan_until, feature_overrides, services, commission_rate, fee_overrides, fees_until, created_at, card_id, cancel_at_end FROM vendors ORDER BY name',
  );
  const all = prices.loadPrices(db);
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
      commissionRate: fees.storeFees(db, r, { prices: all }).commissionRate,
      ownFees: fees.storeFees(db, r, { prices: all }).own.active,
      offer: fees.offerOf(all, r),
      late: lateInfo(r, all),
      stopped: r.status === 'stopped',
      autoRenew: !!(r.card_id && r.plan && !r.cancel_at_end),
      cancelAtEnd: !!r.cancel_at_end,
      requests: openBy[r.id] || [],
    };
  });
}

/**
 * A store asks for a package, a single feature or a service. Replaces an
 * older unpaid request for the same thing. Returns the payment row.
 */
function createRequest(db, vendorId, { kind, item, months } = {}, { createdBy, fromStore } = {}) {
  if (!KINDS.includes(kind) || !validItem(kind, item)) {
    throw new ValidationError('item', 'Unknown package, feature or service');
  }
  // 1.48.0: stores pick 1 or 6 months; Lavish services are on hold.
  if (fromStore && kind === 'plan' && !STORE_MONTHS.includes(Math.trunc(Number(months) || 1))) {
    throw new ValidationError('months', `months must be one of: ${STORE_MONTHS.join(', ')}`);
  }
  if (fromStore && kind === 'service' && prices.loadPrices(db).servicesOnHold) {
    throw new ValidationError('item', 'Lavish delivery and packing are not available right now.');
  }
  const vendor = db.get('SELECT * FROM vendors WHERE id = ?', [vendorId]);
  const m = kind === 'service' ? 1 : Math.min(MAX_MONTHS, Math.max(1, Math.trunc(Number(months) || 1)));
  // Services are paid per order from the weekly payment: nothing to pay now.
  // 1.41.0: the store's own package price when it has one (lib/fees).
  // 1.48.0: package months inside the new-store offer cost the offer price.
  let amount;
  if (kind === 'service') amount = 0;
  else if (kind === 'plan') {
    const v = vendor || {};
    const from = v.plan === item && v.plan_until && v.plan_until > today() ? v.plan_until : today();
    amount = fees.planAmount(db, v, item, m, from) || 0;
  } else amount = round3((fees.priceFor(db, vendor || {}, kind, item) || 0) * m);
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
    sets.covers = sets.plan_until;
  } else if (pay.kind === 'feature') {
    Object.assign(sets, plans.pickPlanInput(db, { features: { [pay.item]: true } }, vendor));
  } else if (pay.kind === 'service') {
    sets.services = JSON.stringify({ ...servicesOf(vendor), [pay.item]: true });
  }
  const now = new Date().toISOString();
  db.transaction((exec) => {
    const { covers, ...cols } = sets;
    Object.entries(cols).forEach(([col, val]) => exec(`UPDATE vendors SET ${col} = ? WHERE id = ?`, [val, vendor.id])); // columns from this file / plans
    exec("UPDATE store_payments SET status = 'applied', applied_at = ?, covers_until = COALESCE(?, covers_until) WHERE id = ?", [now, covers || null, pay.id]);
  });
  plans.syncVendor(db, vendor.id);
  // 1.48.0: a stopped store that paid for its package is open again.
  const restarted = pay.kind === 'plan' && vendor.status === 'stopped';
  if (restarted) restartStore(db, vendor.id);
  return { payment: paymentOut(db.get('SELECT * FROM store_payments WHERE id = ?', [pay.id])), restarted };
}

/**
 * 1.48.0: the admin stops a store that did not renew. The store is hidden in
 * the app (vendors.status 'stopped'), but can still sign in to the dashboard
 * and pay. Only the admin does this, never the server by itself.
 */
function stopStore(db, vendorId) {
  const row = db.get('SELECT id, status FROM vendors WHERE id = ?', [vendorId]);
  if (!row) return { error: 'Store not found', status: 404 };
  if (row.status === 'suspended') return { error: 'This store is suspended. Change that on the Stores page.', status: 409 };
  db.run("UPDATE vendors SET status = 'stopped', status_reason = 'subscription', updated_at = ? WHERE id = ?", [new Date().toISOString(), vendorId]);
  return { ok: true };
}

function restartStore(db, vendorId) {
  const row = db.get('SELECT id, status FROM vendors WHERE id = ?', [vendorId]);
  if (!row) return { error: 'Store not found', status: 404 };
  if (row.status !== 'stopped') return { error: 'This store is not stopped', status: 409 };
  db.run("UPDATE vendors SET status = 'active', status_reason = NULL, updated_at = ? WHERE id = ?", [new Date().toISOString(), vendorId]);
  return { ok: true };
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
  // 1.41.0: this store's own fees (commission, package price, services, until).
  Object.assign(out, fees.pickFeesInput(b, vendorRow, ValidationError));
  return out;
}

/**
 * 1.41.0: the admin gives a store free time on its package ("extension"):
 * `months` and/or `days`, counted from the current end date (or today when it
 * has ended or has none). Kept in the store's payments as a free gift.
 */
function extendPlan(db, vendorId, { months, days, note } = {}, { createdBy } = {}) {
  const vendor = db.get('SELECT * FROM vendors WHERE id = ?', [vendorId]);
  if (!vendor) return { error: 'Store not found', status: 404 };
  if (!vendor.plan) return { error: 'Give the store a package first', status: 409 };
  const m = Math.min(MAX_MONTHS, Math.max(0, Math.trunc(Number(months) || 0)));
  const d = Math.min(366, Math.max(0, Math.trunc(Number(days) || 0)));
  if (!m && !d) throw new ValidationError('months', 'Give at least 1 day or 1 month');
  const from = vendor.plan_until && vendor.plan_until > today() ? vendor.plan_until : today();
  const until = addDays(addMonths(from, m), d);
  const now = new Date().toISOString();
  const id = uuid();
  const text = typeof note === 'string' && note.trim() ? note.trim().slice(0, 300) : null;
  db.transaction((exec) => {
    exec('UPDATE vendors SET plan_until = ? WHERE id = ?', [until, vendor.id]);
    exec(
      `INSERT INTO store_payments (id, vendor_id, kind, item, months, amount, status, method, note, created_by, created_at, paid_at, applied_at, covers_until)
       VALUES (?, ?, 'plan', ?, ?, 0, 'applied', 'gift', ?, ?, ?, ?, ?, ?)`,
      [id, vendor.id, vendor.plan, m, text || (d ? `+${d} day(s)` : null), createdBy || null, now, now, now, until],
    );
  });
  return { payment: paymentOut(db.get('SELECT * FROM store_payments WHERE id = ?', [id])), until, months: m, days: d };
}

function addDays(ymd, days) {
  if (!days) return ymd;
  const date = new Date(`${ymd}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const PAYMENT_STATUSES = ['pending', 'paid', 'applied', 'cancelled'];

/** 1.41.0: every store payment, newest first, for the admin "Payments" list. */
function listPayments(db, { status, vendorId, limit = 200 } = {}) {
  const where = [];
  const args = [];
  if (PAYMENT_STATUSES.includes(status)) { where.push('sp.status = ?'); args.push(status); }
  if (vendorId) { where.push('sp.vendor_id = ?'); args.push(String(vendorId)); }
  const rows = db.all(
    `SELECT sp.*, v.name AS vendor_name, v.logo_url AS vendor_logo FROM store_payments sp
       LEFT JOIN vendors v ON v.id = sp.vendor_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY sp.created_at DESC LIMIT ?`,
    [...args, Math.min(500, Math.max(1, Number(limit) || 200))],
  );
  const counts = Object.fromEntries(PAYMENT_STATUSES.map((st) => [st, 0]));
  db.all('SELECT status, COUNT(*) AS n FROM store_payments GROUP BY status').forEach((r) => { counts[r.status] = r.n; });
  const received = db.get("SELECT COALESCE(SUM(amount), 0) AS total FROM store_payments WHERE status IN ('paid', 'applied')").total;
  return { payments: rows.map(paymentOut), counts, received: round3(received) };
}

/**
 * Lavish services a store has right now, for orders: ['delivery', 'packing'].
 * 1.48.0: none while the services are on hold (`allPrices` from loadPrices).
 */
function activeServices(row, allPrices) {
  if (allPrices && allPrices.servicesOnHold) return [];
  const s = servicesOf(row);
  return prices.SERVICES.filter((k) => s[k]);
}

module.exports = {
  KINDS,
  STORE_MONTHS,
  lateInfo,
  stopStore,
  restartStore,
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
  addDays,
  extendPlan,
  listPayments,
  feesOut,
};
