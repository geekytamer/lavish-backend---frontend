// 1.32.0: store plans (subscriptions) and the features each store gets.
//
// The admin edits the plans (Basic and Pro since 1.48.0) on the dashboard page "Plans".
// Each store has a plan (vendors.plan) and may have its own exceptions
// (vendors.feature_overrides, JSON {feature: true|false}). A store with no
// plan keeps everything it had before plans existed.
//
// The two older per-store switches, vendors.page_builder_enabled (1.24.0) and
// vendors.can_delete_reviews (1.14.0), are kept in step with the plan so all
// the code that reads them keeps working (syncVendor).
const { getSetting, setSetting } = require('./settings');

const FEATURES = [
  'promo_codes', // the store makes its own discount codes
  'page_builder', // the store designs its Home page in the app
  'delete_reviews', // the store may delete reviews of its products
  'analytics', // the store's Analytics page
  'show_stock', // the store may show customers how many pieces are left
  'old_price', // the store may show an old (crossed out) price
  'customer_notes', // customers may add a note to a product
  'follower_alerts', // followers get a "New in" alert when the store adds products
  'loyalty_cards', // 1.36.0: the store gives customers a loyalty (stamp) card
];

// What a store without a plan has (= how it worked before 1.32.0). The two
// admin switches were off unless the admin turned them on for that store.
// Loyalty cards (1.36.0) are new, so a store without a plan does not have them.
const NO_PLAN_FEATURES = Object.fromEntries(FEATURES.map((f) => [f, !['page_builder', 'delete_reviews', 'loyalty_cards'].includes(f)]));

// 1.48.0 (owner, 2026-12-21): two plans instead of three.
//   Basic: store page, orders, invoices, payouts, alerts (WhatsApp, email, app),
//          reviews, followers and sales graphs.
//   Pro:   everything in Basic + Home page designer, loyalty card, own discount codes.
// No product limits. Deleting reviews stays an admin exception per store.
const BASIC_FEATURES = {
  promo_codes: false, page_builder: false, delete_reviews: false, analytics: true,
  show_stock: true, old_price: true, customer_notes: true, follower_alerts: true, loyalty_cards: false,
};
const DEFAULT_PLANS = {
  defaultPlan: 'basic',
  plans: [
    { id: 'basic', name: 'Basic', nameAr: 'الأساسية', maxProducts: null, features: BASIC_FEATURES },
    {
      id: 'pro', name: 'Pro', nameAr: 'برو', maxProducts: null,
      features: { ...BASIC_FEATURES, promo_codes: true, page_builder: true, loyalty_cards: true },
    },
  ],
};

const PLAN_IDS = DEFAULT_PLANS.plans.map((p) => p.id);

function parse(json, fallback) {
  if (json == null || json === '') return fallback;
  try {
    const v = JSON.parse(json);
    return v == null ? fallback : v;
  } catch (e) {
    return fallback;
  }
}

function cleanLimit(n) {
  if (n == null || n === '') return null;
  const x = Math.trunc(Number(n));
  return Number.isFinite(x) && x > 0 ? Math.min(x, 100000) : null;
}

function cleanFeatures(obj, fallback) {
  const src = obj && typeof obj === 'object' ? obj : {};
  return Object.fromEntries(FEATURES.map((f) => [f, f in src ? !!src[f] : !!fallback[f]]));
}

/** The plans as saved by the admin (defaults until saved). */
function loadPlans(db) {
  const saved = parse(getSetting(db, 'store_plans', null), null);
  const byId = Object.fromEntries(((saved && saved.plans) || []).map((p) => [p && p.id, p]));
  const plans = DEFAULT_PLANS.plans.map((def) => {
    const p = byId[def.id] || {};
    return {
      id: def.id,
      name: typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 40) : def.name,
      nameAr: typeof p.nameAr === 'string' && p.nameAr.trim() ? p.nameAr.trim().slice(0, 40) : def.nameAr,
      maxProducts: 'maxProducts' in p ? cleanLimit(p.maxProducts) : def.maxProducts,
      features: cleanFeatures(p.features, def.features),
    };
  });
  const defaultPlan = saved && (PLAN_IDS.includes(saved.defaultPlan) || saved.defaultPlan === '')
    ? saved.defaultPlan : DEFAULT_PLANS.defaultPlan;
  return { plans, defaultPlan, features: FEATURES };
}

function savePlans(db, body) {
  const input = body && typeof body === 'object' ? body : {};
  const current = loadPlans(db);
  const byId = Object.fromEntries((Array.isArray(input.plans) ? input.plans : []).map((p) => [p && p.id, p]));
  const plans = current.plans.map((cur) => {
    const p = byId[cur.id];
    if (!p) return cur;
    return {
      id: cur.id,
      name: typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 40) : cur.name,
      nameAr: typeof p.nameAr === 'string' && p.nameAr.trim() ? p.nameAr.trim().slice(0, 40) : cur.nameAr,
      maxProducts: 'maxProducts' in p ? cleanLimit(p.maxProducts) : cur.maxProducts,
      features: cleanFeatures(p.features, cur.features),
    };
  });
  let defaultPlan = current.defaultPlan;
  if ('defaultPlan' in input) {
    if (input.defaultPlan === '' || input.defaultPlan == null) defaultPlan = '';
    else if (PLAN_IDS.includes(input.defaultPlan)) defaultPlan = input.defaultPlan;
  }
  setSetting(db, 'store_plans', JSON.stringify({ plans, defaultPlan }));
  // Every store on a plan follows the plan's new features.
  db.all('SELECT id FROM vendors').forEach((r) => syncVendor(db, r.id));
  return loadPlans(db);
}

function overridesOf(row) {
  const o = parse(row && row.feature_overrides, {});
  return Object.fromEntries(FEATURES.filter((f) => typeof o[f] === 'boolean').map((f) => [f, o[f]]));
}

/**
 * The plan, features and product limit of one store (a vendors row).
 * `plansCache` (from loadPlans) saves reading the setting again in loops.
 */
function storeAccess(db, row, plansCache) {
  if (!row) return { plan: null, features: { ...NO_PLAN_FEATURES }, overrides: {}, maxProducts: null };
  const all = plansCache || loadPlans(db);
  const plan = row.plan ? all.plans.find((p) => p.id === row.plan) : null;
  const overrides = overridesOf(row);
  const base = plan ? plan.features : NO_PLAN_FEATURES;
  const features = Object.fromEntries(FEATURES.map((f) => [f, f in overrides ? overrides[f] : !!base[f]]));
  // A plan's product limit; a store with no plan has none.
  return { plan: plan ? plan.id : null, features, overrides, maxProducts: plan ? plan.maxProducts : null };
}

function vendorAccess(db, vendorId, plansCache) {
  const row = db.get('SELECT id, plan, feature_overrides FROM vendors WHERE id = ?', [vendorId]);
  return storeAccess(db, row, plansCache);
}

function hasFeature(db, vendorId, feature) {
  return !!vendorAccess(db, vendorId).features[feature];
}

/** Keep the older per-store columns in step with the plan. */
function syncVendor(db, vendorId) {
  const { features } = vendorAccess(db, vendorId);
  db.run('UPDATE vendors SET page_builder_enabled = ?, can_delete_reviews = ? WHERE id = ?', [
    features.page_builder ? 1 : 0, features.delete_reviews ? 1 : 0, vendorId,
  ]);
}

/**
 * Admin input for a store: `plan` ('' or null = no plan) and `features`
 * ({feature: true|false|null}; null removes that store's exception). The
 * older `pageBuilder` / `canDeleteReviews` switches become exceptions.
 * Returns the column values to write, or {} when nothing was sent.
 */
function pickPlanInput(db, body, existingRow) {
  const out = {};
  const b = body || {};
  if (Object.prototype.hasOwnProperty.call(b, 'plan')) {
    if (b.plan === '' || b.plan == null) out.plan = null;
    else if (PLAN_IDS.includes(b.plan)) out.plan = b.plan;
    else {
      const err = new Error(`plan must be one of: ${PLAN_IDS.join(', ')}`);
      err.field = 'plan';
      throw err;
    }
  }
  const changes = {};
  if (b.features && typeof b.features === 'object') {
    FEATURES.forEach((f) => {
      if (Object.prototype.hasOwnProperty.call(b.features, f)) changes[f] = b.features[f];
    });
  }
  if (Object.prototype.hasOwnProperty.call(b, 'pageBuilder') && !('page_builder' in changes)) changes.page_builder = !!b.pageBuilder;
  if (Object.prototype.hasOwnProperty.call(b, 'canDeleteReviews') && !('delete_reviews' in changes)) {
    changes.delete_reviews = !!b.canDeleteReviews;
  }
  const planChanged = 'plan' in out;
  if (!Object.keys(changes).length && !planChanged) return out;

  // A new plan starts clean unless exceptions are sent with it.
  const overrides = planChanged && !(b.features && typeof b.features === 'object') ? {} : overridesOf(existingRow);
  const all = loadPlans(db);
  const planId = planChanged ? out.plan : existingRow?.plan || null;
  const plan = planId ? all.plans.find((p) => p.id === planId) : null;
  const base = plan ? plan.features : NO_PLAN_FEATURES;
  Object.entries(changes).forEach(([f, val]) => {
    if (val === null || val === undefined || !!val === !!base[f]) delete overrides[f];
    else overrides[f] = !!val;
  });
  out.feature_overrides = Object.keys(overrides).length ? JSON.stringify(overrides) : null;
  return out;
}

/**
 * One-time: stores whose admin switches were already on keep them as
 * exceptions, so nothing changes for them when plans arrive.
 */
function migrateOldSwitches(db) {
  if (getSetting(db, 'plans_migrated', null) === '1') return;
  db.all('SELECT id, page_builder_enabled, can_delete_reviews, feature_overrides FROM vendors').forEach((r) => {
    const o = overridesOf(r);
    if (r.page_builder_enabled) o.page_builder = true;
    if (r.can_delete_reviews) o.delete_reviews = true;
    if (Object.keys(o).length) {
      db.run('UPDATE vendors SET feature_overrides = ? WHERE id = ?', [JSON.stringify(o), r.id]);
    }
  });
  setSetting(db, 'plans_migrated', '1');
}

/**
 * 1.48.0, one time: three plans become two. Stores on Plus move to Pro (they
 * keep discount codes and the loyalty card), the plans and their prices start
 * from the owner's new defaults (Basic 10 OMR, Pro 20 OMR a month), and
 * unpaid Plus requests are cancelled. The admin can change it all afterwards.
 */
function migrateTwoPlans(db) {
  if (getSetting(db, 'plans_two_migrated', null) === '1') return;
  const prices = require('./prices');
  db.run("UPDATE vendors SET plan = 'pro' WHERE plan = 'plus'");
  db.run("UPDATE store_payments SET status = 'cancelled' WHERE kind = 'plan' AND item = 'plus' AND status = 'pending'");
  db.run("UPDATE store_payments SET item = 'pro' WHERE kind = 'plan' AND item = 'plus' AND status = 'paid'");
  const saved = parse(getSetting(db, 'store_plans', null), null);
  const defaultPlan = saved && saved.defaultPlan === '' ? '' : DEFAULT_PLANS.defaultPlan;
  setSetting(db, 'store_plans', JSON.stringify({ plans: DEFAULT_PLANS.plans, defaultPlan }));
  let savedPrices = {};
  try {
    savedPrices = JSON.parse(getSetting(db, 'prices', '{}')) || {};
  } catch (e) {
    savedPrices = {};
  }
  const commission = { ...(savedPrices.commission || {}) };
  if (commission.pro == null && commission.plus != null) commission.pro = commission.plus;
  delete commission.plus;
  setSetting(db, 'prices', JSON.stringify({
    ...savedPrices,
    plans: { ...prices.DEFAULT_PRICES.plans },
    commission,
    offer: prices.DEFAULT_PRICES.offer,
  }));
  setSetting(db, 'plans_two_migrated', '1');
  db.all('SELECT id FROM vendors').forEach((r) => syncVendor(db, r.id));
}

/** Per-request cache, so a product list looks each store up only once. */
function requestAccess(req, vendorId) {
  const db = req?.app?.locals?.db;
  if (!db || !vendorId) return null;
  if (!req._storeAccess) req._storeAccess = { plans: loadPlans(db), byVendor: {} };
  const cache = req._storeAccess;
  if (!cache.byVendor[vendorId]) cache.byVendor[vendorId] = vendorAccess(db, vendorId, cache.plans);
  return cache.byVendor[vendorId];
}

function featureOffError(feature) {
  const words = {
    promo_codes: 'Discount codes are not part of your plan. Ask Lavish Look to add them.',
    analytics: 'Analytics is not part of your plan. Ask Lavish Look to add it.',
  };
  return { error: words[feature] || 'This feature is not part of your plan.', code: 'FEATURE_NOT_IN_PLAN', feature };
}

module.exports = {
  FEATURES,
  PLAN_IDS,
  NO_PLAN_FEATURES,
  loadPlans,
  savePlans,
  storeAccess,
  vendorAccess,
  hasFeature,
  syncVendor,
  pickPlanInput,
  migrateOldSwitches,
  migrateTwoPlans,
  requestAccess,
  featureOffError,
};
