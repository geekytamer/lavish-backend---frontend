// 1.35.0: every price Lavish charges, kept in one place (admin page "Prices").
//
//   giftFee         customers pay it at checkout when they send an order as a gift
//   plans           monthly price of each store package (Basic, Plus, Pro)
//   services        Lavish services a store can have, charged per order and
//                   taken from the store's weekly payment (delivery, packing)
//   extras          monthly price of one feature bought outside a package
//   commission      1.41.0: commission % of each package (null = the platform
//                   commission below). A store may have its own (lib/fees).
//
// All amounts are OMR with 3 decimals. The commission stays in its own
// setting (`commission_rate`); the Prices page edits it too.
const { getSetting, setSetting } = require('./settings');

// Lavish services (per order). Kept here so orders, payouts and the
// dashboards use the same list.
const SERVICES = ['delivery', 'packing'];
// Features a store may buy on their own (monthly), outside a package.
const EXTRA_FEATURES = ['page_builder', 'promo_codes', 'follower_alerts', 'delete_reviews', 'analytics', 'loyalty_cards'];
const PLAN_IDS = ['basic', 'plus', 'pro'];

const DEFAULT_PRICES = {
  giftFee: 0,
  plans: { basic: 0, plus: 0, pro: 0 },
  services: { delivery: 0, packing: 0 },
  extras: { page_builder: 0, promo_codes: 0, follower_alerts: 0, delete_reviews: 0, analytics: 0, loyalty_cards: 0 },
  commission: { basic: null, plus: null, pro: null },
};

const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

function money(value, fallback) {
  if (value === '' || value == null) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(round3(n), 100000);
}

function cleanGroup(input, keys, fallback) {
  const src = input && typeof input === 'object' ? input : {};
  return Object.fromEntries(keys.map((k) => [k, money(src[k], fallback[k] ?? 0)]));
}

// Commission % of each package: a number 0-100, or null (platform commission).
function percent(value, fallback) {
  if (value === '' || value === null) return null;
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 100) return fallback;
  return Math.round(n * 100) / 100;
}

function cleanCommission(input, fallback) {
  const src = input && typeof input === 'object' ? input : {};
  return Object.fromEntries(PLAN_IDS.map((k) => [k, percent(src[k], fallback[k] ?? null)]));
}

function loadPrices(db) {
  let saved = {};
  try {
    saved = JSON.parse(getSetting(db, 'prices', '{}')) || {};
  } catch (e) {
    saved = {};
  }
  return {
    giftFee: money(saved.giftFee, DEFAULT_PRICES.giftFee),
    plans: cleanGroup(saved.plans, PLAN_IDS, DEFAULT_PRICES.plans),
    services: cleanGroup(saved.services, SERVICES, DEFAULT_PRICES.services),
    extras: cleanGroup(saved.extras, EXTRA_FEATURES, DEFAULT_PRICES.extras),
    commission: cleanCommission(saved.commission, DEFAULT_PRICES.commission),
  };
}

/** Merge what the admin sent with the saved prices and store them. */
function savePrices(db, body) {
  const cur = loadPrices(db);
  const b = body && typeof body === 'object' ? body : {};
  const next = {
    giftFee: 'giftFee' in b ? money(b.giftFee, cur.giftFee) : cur.giftFee,
    plans: cleanGroup({ ...cur.plans, ...(b.plans || {}) }, PLAN_IDS, cur.plans),
    services: cleanGroup({ ...cur.services, ...(b.services || {}) }, SERVICES, cur.services),
    extras: cleanGroup({ ...cur.extras, ...(b.extras || {}) }, EXTRA_FEATURES, cur.extras),
    commission: b.commission && typeof b.commission === 'object'
      ? cleanCommission({ ...cur.commission, ...b.commission }, cur.commission) : cur.commission,
  };
  setSetting(db, 'prices', JSON.stringify(next));
  return loadPrices(db);
}

function giftFee(db) {
  return loadPrices(db).giftFee;
}

module.exports = { SERVICES, EXTRA_FEATURES, PLAN_IDS, DEFAULT_PRICES, loadPrices, savePrices, giftFee, round3 };
