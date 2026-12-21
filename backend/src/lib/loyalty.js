// 1.36.0: loyalty cards (stamp cards).
//
// Two kinds of card:
//   lavish  one card for the whole app. After `orders` paid orders anywhere in
//           Lavish Look, the next order gets `percent` % off its products
//           (whole invoice, delivery not included). Lavish pays it, like a
//           Lavish-wide discount code: stores keep their full share.
//   store   one card per store. A store has it when its package (or the admin)
//           gives it the `loyalty_cards` feature and the store (or the admin)
//           turns it on. After `orders` paid orders with that store, the next
//           order gets `percent` % off that store's products. The store pays
//           it (it comes off the store's sales, like a store discount code).
//
// Rules:
//   - One stamp per paid order. Cancelled or refunded orders do not count
//     (for a store card: orders whose lines from that store were all cancelled).
//   - Only orders paid after the card was turned on count (`since`).
//   - One reward per order: the one that saves the customer more. The other
//     card stays ready for the next order. No reward on an order with a
//     discount code (the reward is kept for later).
//   - The order that used a reward starts the card again. If that order is
//     cancelled or refunded, the reward comes back.
//   - 1.51.0: the Lavish card can have a smallest order (`minOrder`, OMR,
//     products only, not delivery). Only paid orders over it add a stamp.
//     null = any amount. 1.56.0 (owner, 2026-12-21): the order that uses the
//     reward can be any amount.
//   - A checkout that used a reward but is not paid yet holds the reward for
//     HOLD_MINUTES, so it cannot be used twice at the same time.
const { getSetting, setSetting } = require('./settings');
const plans = require('./plans');

const HOLD_MINUTES = 30;
const MAX_ORDERS = 50;
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

const DEFAULTS = {
  lavish: { enabled: false, orders: 5, percent: 25, maxDiscount: null, minOrder: null, since: null },
  store: { defaultOrders: 5, defaultPercent: 25, maxPercent: 50 },
};

function intIn(value, min, max, fallback) {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
}

function pctIn(value, max, fallback) {
  const n = Math.round(Number(value) * 10) / 10;
  return Number.isFinite(n) && n > 0 && n <= max ? n : fallback;
}

function moneyOrNull(value, fallback) {
  if (value === '' || value === null) return null;
  if (value === undefined) return fallback;
  const n = round3(value);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 100000) : null;
}

function loadSettings(db) {
  let saved = {};
  try {
    saved = JSON.parse(getSetting(db, 'loyalty', '{}')) || {};
  } catch (e) {
    saved = {};
  }
  const l = saved.lavish || {};
  const s = saved.store || {};
  return {
    lavish: {
      enabled: !!l.enabled,
      orders: intIn(l.orders, 1, MAX_ORDERS, DEFAULTS.lavish.orders),
      percent: pctIn(l.percent, 100, DEFAULTS.lavish.percent),
      maxDiscount: moneyOrNull(l.maxDiscount, DEFAULTS.lavish.maxDiscount),
      minOrder: moneyOrNull(l.minOrder, DEFAULTS.lavish.minOrder),
      since: typeof l.since === 'string' ? l.since : null,
    },
    store: {
      defaultOrders: intIn(s.defaultOrders, 1, MAX_ORDERS, DEFAULTS.store.defaultOrders),
      defaultPercent: pctIn(s.defaultPercent, 100, DEFAULTS.store.defaultPercent),
      maxPercent: pctIn(s.maxPercent, 100, DEFAULTS.store.maxPercent),
    },
  };
}

function badInput(message, field) {
  const err = new Error(message);
  err.status = 400;
  err.expose = true;
  err.field = field;
  return err;
}

/** Admin saves the Lavish card and the rules for store cards. */
function saveSettings(db, body) {
  const cur = loadSettings(db);
  const b = body && typeof body === 'object' ? body : {};
  const l = b.lavish && typeof b.lavish === 'object' ? b.lavish : {};
  const s = b.store && typeof b.store === 'object' ? b.store : {};
  const check = (val, ok, msg, field) => {
    if (val !== undefined && !ok) throw badInput(msg, field);
  };
  check(l.orders, intIn(l.orders, 1, MAX_ORDERS, null) != null, `orders must be 1 to ${MAX_ORDERS}`, 'lavish.orders');
  check(l.minOrder, l.minOrder === null || l.minOrder === '' || moneyOrNull(l.minOrder, null) != null,
    'the smallest order must be more than 0, or empty for any amount', 'lavish.minOrder');
  check(l.percent, pctIn(l.percent, 100, null) != null, 'percent must be more than 0 and at most 100', 'lavish.percent');
  check(s.defaultOrders, intIn(s.defaultOrders, 1, MAX_ORDERS, null) != null, `orders must be 1 to ${MAX_ORDERS}`, 'store.defaultOrders');
  check(s.defaultPercent, pctIn(s.defaultPercent, 100, null) != null, 'percent must be more than 0 and at most 100', 'store.defaultPercent');
  check(s.maxPercent, pctIn(s.maxPercent, 100, null) != null, 'percent must be more than 0 and at most 100', 'store.maxPercent');

  const enabled = 'enabled' in l ? !!l.enabled : cur.lavish.enabled;
  const next = {
    lavish: {
      enabled,
      orders: l.orders !== undefined ? intIn(l.orders, 1, MAX_ORDERS) : cur.lavish.orders,
      percent: l.percent !== undefined ? pctIn(l.percent, 100) : cur.lavish.percent,
      maxDiscount: moneyOrNull(l.maxDiscount, cur.lavish.maxDiscount),
      minOrder: moneyOrNull(l.minOrder, cur.lavish.minOrder),
      // Orders count from the first time the card is turned on.
      since: cur.lavish.since || (enabled ? new Date().toISOString() : null),
    },
    store: {
      defaultOrders: s.defaultOrders !== undefined ? intIn(s.defaultOrders, 1, MAX_ORDERS) : cur.store.defaultOrders,
      defaultPercent: s.defaultPercent !== undefined ? pctIn(s.defaultPercent, 100) : cur.store.defaultPercent,
      maxPercent: s.maxPercent !== undefined ? pctIn(s.maxPercent, 100) : cur.store.maxPercent,
    },
  };
  setSetting(db, 'loyalty', JSON.stringify(next));
  return loadSettings(db);
}

/** A store's card as saved, plus whether its package allows it. */
function storeCard(db, row, settings, plansCache) {
  const st = settings || loadSettings(db);
  if (!row) return null;
  const available = !!plans.storeAccess(db, row, plansCache).features.loyalty_cards;
  return {
    vendorId: row.id,
    available,
    on: available && !!row.loyalty_on && (row.status || 'active') === 'active',
    switchedOn: !!row.loyalty_on,
    orders: intIn(row.loyalty_orders, 1, MAX_ORDERS, st.store.defaultOrders),
    percent: pctIn(row.loyalty_percent, 100, st.store.defaultPercent),
    since: row.loyalty_since || null,
  };
}

/**
 * Change a store's card. `byAdmin` may set any percent; a store is kept
 * under the admin's highest percent. Returns the saved card.
 */
function updateStoreCard(db, vendorId, body, { byAdmin = false } = {}) {
  const row = db.get('SELECT * FROM vendors WHERE id = ?', [vendorId]);
  if (!row) return null;
  const st = loadSettings(db);
  const b = body && typeof body === 'object' ? body : {};
  const maxPct = byAdmin ? 100 : st.store.maxPercent;
  const sets = [];
  const args = [];
  if (b.orders !== undefined) {
    const n = intIn(b.orders, 1, MAX_ORDERS, null);
    if (n == null) throw badInput(`orders must be 1 to ${MAX_ORDERS}`, 'orders');
    sets.push('loyalty_orders = ?');
    args.push(n);
  }
  if (b.percent !== undefined) {
    const p = pctIn(b.percent, maxPct, null);
    if (p == null) throw badInput(`percent must be more than 0 and at most ${maxPct}`, 'percent');
    sets.push('loyalty_percent = ?');
    args.push(p);
  }
  if (b.on !== undefined) {
    sets.push('loyalty_on = ?');
    args.push(b.on ? 1 : 0);
    if (b.on && !row.loyalty_since) {
      sets.push('loyalty_since = ?');
      args.push(new Date().toISOString());
    }
  }
  if (sets.length) db.run(`UPDATE vendors SET ${sets.join(', ')} WHERE id = ?`, [...args, vendorId]);
  return storeCard(db, db.get('SELECT * FROM vendors WHERE id = ?', [vendorId]), st);
}

// ---- Stamps --------------------------------------------------------------

const WHEN = 'COALESCE(o.paid_at, o.created_at)';
const PAID_OK = "o.payment_status = 'paid' AND COALESCE(o.status, '') NOT IN ('cancelled', 'refunded')";

/**
 * A customer's orders that matter for one card, oldest first:
 * { id, when, paid, holding, usedHere, vendorLineOk }.
 */
function cardOrders(db, userId, vendorId) {
  const holdFrom = new Date(Date.now() - HOLD_MINUTES * 60000).toISOString();
  const storeSql = vendorId
    ? `AND EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND oi.vendor_id = ?
                   AND COALESCE(oi.status, '') NOT IN ('cancelled', 'refunded'))`
    : '';
  const rows = db.all(
    `SELECT o.id, ${WHEN} AS at,
            (SELECT COALESCE(SUM(li.line_total), 0) FROM order_items li WHERE li.order_id = o.id
               AND COALESCE(li.status, '') NOT IN ('cancelled', 'refunded')) AS products,
            o.payment_status, o.status, o.created_at, o.loyalty_kind, o.loyalty_vendor_id
       FROM orders o
      WHERE o.user_id = ? ${storeSql}
      ORDER BY ${WHEN}, o.id`,
    vendorId ? [userId, vendorId] : [userId],
  );
  return rows.map((r) => {
    const paid = r.payment_status === 'paid' && !['cancelled', 'refunded'].includes(r.status || '');
    const holding = !paid && !['paid', 'failed'].includes(r.payment_status || '')
      && !['cancelled', 'refunded'].includes(r.status || '') && r.created_at > holdFrom;
    const usedHere = vendorId
      ? r.loyalty_kind === 'store' && r.loyalty_vendor_id === vendorId
      : r.loyalty_kind === 'lavish';
    return { id: r.id, at: r.at, paid, holding, usedHere, products: round3(r.products) };
  });
}

/** True when an order's products are over the card's smallest order (null = any). */
const overMin = (amount, minOrder) => minOrder == null || round3(amount) > minOrder;

/** Stamps on one card from the orders above. `minOrder`: only orders over it count. */
function countStamps(rows, since, needed, minOrder = null) {
  let lastReset = since || '';
  rows.forEach((r) => {
    if (r.usedHere && (r.paid || r.holding) && r.at > lastReset) lastReset = r.at;
  });
  const counted = rows.filter((r) => r.paid && !r.usedHere && r.at > lastReset && overMin(r.products, minOrder));
  const lastReward = rows.filter((r) => r.usedHere && r.paid).map((r) => r.at).pop() || null;
  const stamps = Math.min(counted.length, needed);
  return {
    stamps,
    ready: counted.length >= needed,
    lastOrderAt: counted.length ? counted[counted.length - 1].at : null,
    lastRewardAt: lastReward,
    everBought: rows.some((r) => r.paid && (!since || r.at > since)),
  };
}

function lavishCardFor(db, userId, settings) {
  const st = settings || loadSettings(db);
  if (!st.lavish.enabled || !userId) return null;
  const c = countStamps(cardOrders(db, userId, null), st.lavish.since, st.lavish.orders, st.lavish.minOrder);
  return {
    kind: 'lavish', orders: st.lavish.orders, percent: st.lavish.percent, maxDiscount: st.lavish.maxDiscount,
    minOrder: st.lavish.minOrder,
    stamps: c.stamps, ready: c.ready, lastOrderAt: c.lastOrderAt,
  };
}

function storeCardFor(db, userId, card) {
  if (!card || !card.on) return null;
  const c = userId ? countStamps(cardOrders(db, userId, card.vendorId), card.since, card.orders)
    : { stamps: 0, ready: false, lastOrderAt: null, everBought: false };
  return {
    kind: 'store', vendorId: card.vendorId, orders: card.orders, percent: card.percent,
    stamps: c.stamps, ready: c.ready, lastOrderAt: c.lastOrderAt, everBought: c.everBought,
  };
}

/** Every card a customer has: the Lavish card and stores they bought from. */
function customerCards(db, userId) {
  const st = loadSettings(db);
  const cache = plans.loadPlans(db);
  const lavish = lavishCardFor(db, userId, st);
  const rows = db.all(
    `SELECT DISTINCT v.* FROM vendors v
       JOIN order_items oi ON oi.vendor_id = v.id
       JOIN orders o ON o.id = oi.order_id
      WHERE o.user_id = ? AND v.loyalty_on = 1 AND COALESCE(v.status, 'active') = 'active' AND ${PAID_OK}`,
    [userId],
  );
  const stores = rows
    .map((row) => {
      const card = storeCardFor(db, userId, storeCard(db, row, st, cache));
      return card && card.everBought ? { ...card, vendorName: row.name, logoUrl: row.logo_url || null } : null;
    })
    .filter(Boolean)
    .sort((a, b) => Number(b.ready) - Number(a.ready) || b.stamps / b.orders - a.stamps / a.orders);
  return { lavish, stores };
}

/**
 * The reward for an order: `subtotals` is { vendorId: products total }.
 * Returns { kind, vendorId, percent, amount } or null.
 */
function rewardFor(db, userId, subtotals) {
  if (!userId) return null;
  const st = loadSettings(db);
  const cache = plans.loadPlans(db);
  const options = [];
  const vendorIds = Object.keys(subtotals || {});
  vendorIds.forEach((vId) => {
    const row = db.get('SELECT * FROM vendors WHERE id = ?', [vId]);
    const card = storeCardFor(db, userId, storeCard(db, row, st, cache));
    if (card && card.ready) {
      const amount = round3((Number(subtotals[vId]) || 0) * card.percent / 100);
      if (amount > 0) options.push({ kind: 'store', vendorId: vId, percent: card.percent, amount, vendorName: row.name });
    }
  });
  const lavish = lavishCardFor(db, userId, st);
  const total = vendorIds.reduce((s, vId) => s + (Number(subtotals[vId]) || 0), 0);
  if (lavish && lavish.ready) {
    let amount = round3(total * lavish.percent / 100);
    if (lavish.maxDiscount != null) amount = Math.min(amount, lavish.maxDiscount);
    if (amount > 0) options.push({ kind: 'lavish', vendorId: null, percent: lavish.percent, amount });
  }
  // The bigger saving; on a tie the store card (Lavish keeps its card for later).
  options.sort((a, b) => b.amount - a.amount || (a.kind === 'store' ? -1 : 1));
  return options[0] || null;
}

/**
 * 1.51.0: what the checkout should say about the Lavish card's smallest order
 * for an order of `total` (products only): 'no_stamp' when the order will not
 * add a stamp, else null. 1.56.0: a ready reward is used on any amount, so
 * there is no note then ('reward_needs_more' is no longer sent).
 */
function lavishNote(db, userId, total) {
  const lavish = userId ? lavishCardFor(db, userId) : null;
  if (!lavish || lavish.ready || lavish.minOrder == null || overMin(total, lavish.minOrder)) return null;
  return {
    note: 'no_stamp',
    minOrder: lavish.minOrder,
    percent: lavish.percent,
  };
}

// ---- Dashboards ----------------------------------------------------------

/** A store's own page: its card, numbers and customers. */
function storeOverview(db, vendorId) {
  const st = loadSettings(db);
  const row = db.get('SELECT * FROM vendors WHERE id = ?', [vendorId]);
  const card = storeCard(db, row, st);
  if (!card) return null;
  const users = db.all(
    `SELECT DISTINCT o.user_id AS id, u.name, u.email FROM orders o
       JOIN order_items oi ON oi.order_id = o.id AND oi.vendor_id = ?
       LEFT JOIN users u ON u.id = o.user_id
      WHERE o.user_id IS NOT NULL AND ${PAID_OK} ${card.since ? `AND ${WHEN} > ?` : ''}`,
    card.since ? [vendorId, card.since] : [vendorId],
  );
  const customers = users.map((u) => {
    const c = countStamps(cardOrders(db, u.id, vendorId), card.since, card.orders);
    return {
      name: u.name || (u.email ? u.email.replace(/(.{2}).*@/, '$1…@') : 'Customer'),
      stamps: c.stamps, ready: c.ready, lastOrderAt: c.lastOrderAt, lastRewardAt: c.lastRewardAt,
    };
  }).sort((a, b) => Number(b.ready) - Number(a.ready) || b.stamps - a.stamps || String(b.lastOrderAt).localeCompare(String(a.lastOrderAt)));
  const used = db.get(
    `SELECT COUNT(*) AS n, COALESCE(SUM(o.loyalty_discount), 0) AS total FROM orders o
      WHERE o.loyalty_kind = 'store' AND o.loyalty_vendor_id = ? AND ${PAID_OK}`,
    [vendorId],
  );
  return {
    card: { ...card, maxPercent: st.store.maxPercent },
    stats: {
      customers: customers.length,
      ready: customers.filter((c) => c.ready).length,
      rewardsUsed: used.n,
      discountGiven: round3(used.total),
    },
    customers: customers.slice(0, 200),
  };
}

/** Admin page: the Lavish card, store rules, and every store's card. */
function adminOverview(db) {
  const st = loadSettings(db);
  const cache = plans.loadPlans(db);
  const usedRows = db.all(
    `SELECT o.loyalty_kind AS kind, o.loyalty_vendor_id AS vendor_id, COUNT(*) AS n, COALESCE(SUM(o.loyalty_discount), 0) AS total
       FROM orders o WHERE o.loyalty_kind IS NOT NULL AND ${PAID_OK}
      GROUP BY o.loyalty_kind, o.loyalty_vendor_id`,
  );
  const usedFor = (kind, vId) => usedRows.find((r) => r.kind === kind && (kind === 'lavish' || r.vendor_id === vId)) || { n: 0, total: 0 };
  const lavishUsed = usedFor('lavish');
  const stores = db.all('SELECT * FROM vendors ORDER BY name').map((row) => {
    const card = storeCard(db, row, st, cache);
    const u = usedFor('store', row.id);
    return {
      id: row.id, name: row.name, status: row.status, plan: row.plan || null,
      available: card.available, on: card.on, switchedOn: card.switchedOn, orders: card.orders, percent: card.percent,
      rewardsUsed: u.n, discountGiven: round3(u.total),
    };
  });
  return {
    settings: st,
    lavishStats: { rewardsUsed: lavishUsed.n, discountGiven: round3(lavishUsed.total) },
    stores,
  };
}

module.exports = {
  HOLD_MINUTES, DEFAULTS, loadSettings, saveSettings, storeCard, updateStoreCard,
  lavishCardFor, storeCardFor, customerCards, rewardFor, lavishNote, storeOverview, adminOverview, countStamps,
};
