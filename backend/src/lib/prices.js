// 1.35.0: every price Lavish charges, kept in one place (admin page "Prices").
//
//   giftFee         customers pay it at checkout when they send an order as a gift
//   plans           monthly price of each store package (Basic, Pro; 1.48.0)
//   services        Lavish services a store can have, charged per order and
//                   taken from the store's weekly payment (delivery, packing)
//   extras          monthly price of one feature bought outside a package
//   commission      1.41.0: commission % of each package (null = the platform
//                   commission below). A store may have its own (lib/fees).
//   offer           1.48.0 (owner, 2026-12-21): new stores pay the offer price
//                   for their first `months` months. Stores that join in the
//                   first `launchMonths` months after the app launch day
//                   (`launchDate`) get `launchMonths` months instead, counted
//                   from the launch day. No launch day yet = every store is in
//                   the launch offer (it starts on the launch day). See lib/fees.
//
// All amounts are OMR with 3 decimals. The commission stays in its own
// setting (`commission_rate`); the Prices page edits it too.
const { getSetting, setSetting } = require('./settings');

// Lavish services (per order). Kept here so orders, payouts and the
// dashboards use the same list.
const SERVICES = ['delivery', 'packing'];
// Features a store may buy on their own (monthly), outside a package.
const EXTRA_FEATURES = ['page_builder', 'promo_codes', 'follower_alerts', 'delete_reviews', 'analytics', 'loyalty_cards'];
const PLAN_IDS = ['basic', 'pro'];

const DEFAULT_PRICES = {
  giftFee: 0,
  plans: { basic: 10, pro: 20 },
  services: { delivery: 0, packing: 0 },
  extras: { page_builder: 0, promo_codes: 0, follower_alerts: 0, delete_reviews: 0, analytics: 0, loyalty_cards: 0 },
  commission: { basic: null, pro: null },
  offer: { months: 3, launchMonths: 6, launchDate: null, plans: { basic: 5, pro: 10 } },
  discounts: { six: 10, year: 20 },
  late: { yellow: 1, orange: 8, red: 15, stop: 20 },
  servicesOnHold: true,
};
const LATE_KEYS = ['yellow', 'orange', 'red', 'stop'];
const MAX_OFFER_MONTHS = 24;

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

function months(value, fallback) {
  if (value === '' || value == null) return fallback;
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) && n >= 0 ? Math.min(n, MAX_OFFER_MONTHS) : fallback;
}

function day(value, fallback) {
  if (value === undefined) return fallback;
  if (value === '' || value === null) return null;
  const s = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : fallback;
}

function cleanOffer(input, fallback) {
  const src = input && typeof input === 'object' ? input : {};
  return {
    months: months(src.months, fallback.months),
    launchMonths: months(src.launchMonths, fallback.launchMonths),
    launchDate: day(src.launchDate, fallback.launchDate),
    plans: cleanGroup(src.plans, PLAN_IDS, fallback.plans),
  };
}

function cleanDiscounts(input, fallback) {
  const src = input && typeof input === 'object' ? input : {};
  const pct = (v, f) => {
    if (v === '' || v == null) return f;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 && n <= 90 ? Math.round(n * 100) / 100 : f;
  };
  return { six: pct(src.six, fallback.six), year: pct(src.year, fallback.year) };
}

function cleanLate(input, fallback) {
  const src = input && typeof input === 'object' ? input : {};
  const out = Object.fromEntries(LATE_KEYS.map((k) => {
    const n = Math.trunc(Number(src[k]));
    return [k, src[k] !== '' && src[k] != null && Number.isFinite(n) && n >= 1 && n <= 365 ? n : fallback[k]];
  }));
  // Keep them in order: yellow <= orange <= red <= stop.
  return LATE_KEYS.every((k, i) => i === 0 || out[k] >= out[LATE_KEYS[i - 1]]) ? out : { ...fallback };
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
    offer: cleanOffer(saved.offer, DEFAULT_PRICES.offer),
    discounts: cleanDiscounts(saved.discounts, DEFAULT_PRICES.discounts),
    late: cleanLate(saved.late, DEFAULT_PRICES.late),
    servicesOnHold: typeof saved.servicesOnHold === 'boolean' ? saved.servicesOnHold : DEFAULT_PRICES.servicesOnHold,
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
    offer: b.offer && typeof b.offer === 'object'
      ? cleanOffer({ ...cur.offer, ...b.offer, plans: { ...cur.offer.plans, ...(b.offer.plans || {}) } }, cur.offer) : cur.offer,
    discounts: b.discounts && typeof b.discounts === 'object' ? cleanDiscounts({ ...cur.discounts, ...b.discounts }, cur.discounts) : cur.discounts,
    late: b.late && typeof b.late === 'object' ? cleanLate({ ...cur.late, ...b.late }, cur.late) : cur.late,
    servicesOnHold: typeof b.servicesOnHold === 'boolean' ? b.servicesOnHold : cur.servicesOnHold,
  };
  setSetting(db, 'prices', JSON.stringify(next));
  return loadPrices(db);
}

function giftFee(db) {
  return loadPrices(db).giftFee;
}

module.exports = { SERVICES, EXTRA_FEATURES, PLAN_IDS, DEFAULT_PRICES, loadPrices, savePrices, giftFee, round3 };
