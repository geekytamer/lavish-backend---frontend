// 1.41.0 (owner, 2026-12-21): what Lavish takes from each store, in one place.
//
// Every store pays, depending on its package (Basic, Plus, Pro):
//   commission     % of each sale, taken from the store's weekly payment
//   package price  every month, paid by card before Lavish turns it on
//   services       per order (Delivery / Packing by Lavish), from the weekly payment
//
// The admin sets the normal fees on the Prices page (commission per package in
// `prices.commission`; empty = the platform commission). For one store the
// admin can give its own fees (an "exception"): its own commission
// (vendors.commission_rate, as before), its own package price and its own
// service prices (vendors.fee_overrides JSON), optionally only until a date
// (vendors.fees_until, the last day they apply) with a note the store reads.
// After that date the store pays the normal fees of its package again.
const prices = require('./prices');
const plans = require('./plans');
const { defaultCommissionRate } = require('./settings');

const round3 = prices.round3;
const today = () => new Date().toISOString().slice(0, 10);

function parse(json) {
  if (!json) return {};
  try {
    const v = JSON.parse(json);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch (e) {
    return {};
  }
}

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** The store's own fees as saved (no matter if they still apply). */
function overridesOf(row) {
  const o = parse(row && row.fee_overrides);
  const services = o.services && typeof o.services === 'object' ? o.services : {};
  return {
    commissionRate: num(row && row.commission_rate),
    planPrice: num(o.planPrice),
    services: Object.fromEntries(prices.SERVICES.map((s) => [s, num(services[s])]).filter(([, val]) => val != null)),
    until: (row && row.fees_until) || null,
    note: typeof o.note === 'string' && o.note.trim() ? o.note.trim().slice(0, 200) : null,
  };
}

/** True while the store's own fees apply (no end date, or not passed yet). */
function overridesActive(row, day = today()) {
  const until = row && row.fees_until;
  return !until || until >= day;
}

/** Commission % of a package (null = the platform commission). */
function planCommission(allPrices, planId) {
  if (!planId) return null;
  return num(allPrices.commission && allPrices.commission[planId]);
}

/**
 * Everything one store pays (a vendors row). Each fee says where it comes
 * from: 'store' (this store's own fee), 'plan' (its package) or 'default'.
 * `cache` = {prices, plans, defaultRate} saves reading settings in loops.
 */
function storeFees(db, row, cache = {}) {
  const allPrices = cache.prices || prices.loadPrices(db);
  const defaultRate = cache.defaultRate ?? defaultCommissionRate(db);
  const own = overridesOf(row);
  const active = overridesActive(row);
  const planId = row && row.plan ? row.plan : null;

  let commissionRate = defaultRate;
  let commissionFrom = 'default';
  const fromPlan = planCommission(allPrices, planId);
  if (fromPlan != null) {
    commissionRate = fromPlan;
    commissionFrom = 'plan';
  }
  if (active && own.commissionRate != null) {
    commissionRate = own.commissionRate;
    commissionFrom = 'store';
  }

  const normalPlanPrice = planId ? allPrices.plans[planId] ?? 0 : null;
  const ownPrice = active && planId && own.planPrice != null;
  const services = Object.fromEntries(prices.SERVICES.map((s) => {
    const mine = active && own.services[s] != null;
    return [s, { price: mine ? own.services[s] : allPrices.services[s] || 0, normal: allPrices.services[s] || 0, from: mine ? 'store' : 'default' }];
  }));
  const hasOwn = own.commissionRate != null || own.planPrice != null || Object.keys(own.services).length > 0;

  return {
    commissionRate,
    commissionFrom,
    planCommission: fromPlan ?? defaultRate,
    defaultRate,
    plan: planId,
    planPrice: ownPrice ? own.planPrice : normalPlanPrice,
    normalPlanPrice,
    planPriceFrom: ownPrice ? 'store' : 'plan',
    services,
    own: { ...own, active: hasOwn && active, expired: hasOwn && !active },
  };
}

/** Commission % every store pays right now, for loops (payouts, stats). */
function currentRates(db) {
  const cache = { prices: prices.loadPrices(db), defaultRate: defaultCommissionRate(db) };
  const rows = db.all('SELECT id, plan, commission_rate, fee_overrides, fees_until FROM vendors');
  const map = Object.fromEntries(rows.map((r) => [r.id, storeFees(db, r, cache).commissionRate]));
  return (vendorId) => (vendorId in map ? map[vendorId] : cache.defaultRate);
}

function commissionFor(db, vendorId) {
  const row = db.get('SELECT id, plan, commission_rate, fee_overrides, fees_until FROM vendors WHERE id = ?', [vendorId]);
  return row ? storeFees(db, row).commissionRate : defaultCommissionRate(db);
}

/** Price of one package / feature / service for this store (store payments). */
function priceFor(db, row, kind, item) {
  const allPrices = prices.loadPrices(db);
  if (kind === 'plan') {
    const f = storeFees(db, row, { prices: allPrices });
    // A store's own package price is for the package it has.
    if (f.planPriceFrom === 'store' && item === row.plan) return f.planPrice;
    return allPrices.plans[item] ?? null;
  }
  if (kind === 'feature') return allPrices.extras[item] ?? null;
  if (kind === 'service') return storeFees(db, row, { prices: allPrices }).services[item]?.price ?? null;
  return null;
}

/** Service price this store pays per order (orders.js). */
function servicePrice(db, row, service, cache) {
  return storeFees(db, row, cache).services[service]?.price || 0;
}

const pctOrNull = (value, field, ValidationError) => {
  if (value === '' || value == null) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 100) throw new ValidationError(field, `${field} must be between 0 and 100`);
  return Math.round(n * 100) / 100;
};
const moneyOrNull = (value, field, ValidationError) => {
  if (value === '' || value == null) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 100000) throw new ValidationError(field, `${field} must be 0 or more`);
  return round3(n);
};

/**
 * Admin input `fees: {commissionRate, planPrice, services: {delivery, packing}, until, note}`
 * (empty = normal fee). Returns the vendors columns to write.
 */
function pickFeesInput(body, row, ValidationError) {
  const f = body && body.fees;
  if (!f || typeof f !== 'object') return {};
  const cur = overridesOf(row);
  const has = (k) => Object.prototype.hasOwnProperty.call(f, k);
  const out = {};
  if (has('commissionRate')) out.commission_rate = pctOrNull(f.commissionRate, 'commissionRate', ValidationError);
  const planPrice = has('planPrice') ? moneyOrNull(f.planPrice, 'planPrice', ValidationError) : cur.planPrice;
  const services = { ...cur.services };
  if (f.services && typeof f.services === 'object') {
    prices.SERVICES.forEach((s) => {
      if (!Object.prototype.hasOwnProperty.call(f.services, s)) return;
      const val = moneyOrNull(f.services[s], s, ValidationError);
      if (val == null) delete services[s];
      else services[s] = val;
    });
  }
  const note = has('note') ? (typeof f.note === 'string' && f.note.trim() ? f.note.trim().slice(0, 200) : null) : cur.note;
  const json = {};
  if (planPrice != null) json.planPrice = planPrice;
  if (Object.keys(services).length) json.services = services;
  if (note) json.note = note;
  out.fee_overrides = Object.keys(json).length ? JSON.stringify(json) : null;
  if (has('until')) {
    if (f.until === '' || f.until == null) out.fees_until = null;
    else {
      const s = String(f.until).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw new ValidationError('until', 'until must be a date (YYYY-MM-DD)');
      out.fees_until = s;
    }
  }
  return out;
}

module.exports = {
  storeFees,
  overridesOf,
  overridesActive,
  planCommission,
  currentRates,
  commissionFor,
  priceFor,
  servicePrice,
  pickFeesInput,
  PLAN_IDS: plans.PLAN_IDS,
};
