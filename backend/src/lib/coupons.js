// 1.32.0: discount code rules in one place (checking a code in the cart and
// applying it to an order use the same rules).
//
// A code can have:
//   starts_at / expiry_date  start and end (date and time, ISO). An older
//                            code with only a date ends at the end of that day.
//   vendor_id                a store's code: only that store's products
//   product_ids              only these products (JSON list; empty = all)
//   audience                 'everyone' | 'customers' (only people who already
//                            paid for an order from that store, or from Lavish
//                            Look for a Lavish-wide code)
//   max_uses                 how many paid orders may use it in total
//   once_per_customer        each customer once
//   created_by               'admin' | 'vendor'; a store's own code works only
//                            while discount codes are part of the store's plan
const plans = require('./plans');

const AUDIENCES = ['everyone', 'customers'];
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

function parseList(json) {
  if (!json) return [];
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.map(String) : [];
  } catch (e) {
    return [];
  }
}

/** When the code ends, as a Date (null = never). */
function endsAt(coupon) {
  const raw = coupon && coupon.expiry_date;
  if (!raw) return null;
  // A date with no time: the end of that day in Oman (UTC+4).
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(raw))) return new Date(`${raw}T23:59:59.999+04:00`);
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

function startsAt(coupon) {
  if (!coupon || !coupon.starts_at) return null;
  const d = new Date(coupon.starts_at);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** live | scheduled | expired | paused, for the dashboard. */
function couponState(coupon, now = new Date()) {
  if (!coupon.active) return 'paused';
  const end = endsAt(coupon);
  if (end && end < now) return 'expired';
  const start = startsAt(coupon);
  if (start && start > now) return 'scheduled';
  return 'live';
}

const PAID_ORDER_SQL = "o.payment_status = 'paid' AND COALESCE(o.status, '') NOT IN ('cancelled', 'refunded')";

function timesUsed(db, code) {
  const row = db.get(`SELECT COUNT(*) AS n FROM orders o WHERE o.coupon_code = ? AND ${PAID_ORDER_SQL}`, [code]);
  return row ? row.n : 0;
}

function customerMatch(userId, email) {
  const parts = [];
  const params = [];
  if (userId) { parts.push('o.user_id = ?'); params.push(userId); }
  if (email) { parts.push('lower(o.customer_email) = ?'); params.push(String(email).trim().toLowerCase()); }
  return parts.length ? { sql: `(${parts.join(' OR ')})`, params } : null;
}

function usedByCustomer(db, code, who) {
  const row = db.get(
    `SELECT COUNT(*) AS n FROM orders o WHERE o.coupon_code = ? AND ${PAID_ORDER_SQL} AND ${who.sql}`,
    [code, ...who.params],
  );
  return !!(row && row.n);
}

function boughtBefore(db, vendorId, who) {
  const row = vendorId
    ? db.get(
      `SELECT COUNT(*) AS n FROM orders o JOIN order_items i ON i.order_id = o.id
        WHERE i.vendor_id = ? AND ${PAID_ORDER_SQL} AND ${who.sql}`,
      [vendorId, ...who.params],
    )
    : db.get(`SELECT COUNT(*) AS n FROM orders o WHERE ${PAID_ORDER_SQL} AND ${who.sql}`, who.params);
  return !!(row && row.n);
}

const fail = (error, code) => ({ ok: false, error, code });

/**
 * Check a code against the cart.
 * lines: [{ productId, vendorId, lineTotal }] (vendorId may be missing; it is
 * looked up). subtotal: the whole cart, used when lines are not known (older
 * apps send only a total).
 * Returns { ok: true, discount, base, vendorId, productIds, lines } or
 * { ok: false, error, code }.
 */
function evaluate(db, coupon, { lines = null, subtotal = 0, userId = null, email = null, now = new Date() } = {}) {
  if (!coupon || !coupon.active) return fail('Invalid or inactive promo code', 'INVALID');
  const start = startsAt(coupon);
  if (start && start > now) {
    return { ...fail('This promo code has not started yet', 'NOT_STARTED'), startsAt: start.toISOString() };
  }
  const end = endsAt(coupon);
  if (end && end < now) return fail('Promo code has expired', 'EXPIRED');

  if (coupon.vendor_id) {
    const store = db.get('SELECT id, status FROM vendors WHERE id = ?', [coupon.vendor_id]);
    if (!store || (store.status && store.status !== 'active')) return fail('Invalid or inactive promo code', 'INVALID');
    if (coupon.created_by === 'vendor' && !plans.hasFeature(db, coupon.vendor_id, 'promo_codes')) {
      return fail('Invalid or inactive promo code', 'INVALID');
    }
  }

  const productIds = parseList(coupon.product_ids);
  let eligible = null;
  let base;
  if (Array.isArray(lines) && lines.length) {
    const missing = lines.filter((l) => !l.vendorId).map((l) => l.productId);
    const owner = missing.length
      ? Object.fromEntries(db.all(
        `SELECT id, vendor_id FROM products WHERE id IN (${missing.map(() => '?').join(',')})`, missing,
      ).map((r) => [r.id, r.vendor_id]))
      : {};
    eligible = lines.filter((l) => {
      const vendorId = l.vendorId || owner[l.productId];
      if (coupon.vendor_id && vendorId !== coupon.vendor_id) return false;
      if (productIds.length && !productIds.includes(String(l.productId))) return false;
      return true;
    });
    base = round3(eligible.reduce((s, l) => s + (Number(l.lineTotal) || 0), 0));
  } else {
    // Older app: only the total is known; the order applies the exact rules.
    base = Number(subtotal) || 0;
  }
  if (base <= 0) {
    return fail(
      productIds.length ? 'This code is only for some products that are not in your cart'
        : coupon.vendor_id ? 'This code is only for products of one store that are not in your cart'
          : 'Add products to use this code',
      'NO_ELIGIBLE_ITEMS',
    );
  }
  const min = Number(coupon.min_purchase) || 0;
  if (base < min) {
    return fail(`Minimum purchase amount for this code is OMR ${min.toFixed(3)}`, 'MIN_PURCHASE');
  }

  const who = customerMatch(userId, email);
  if (coupon.audience === 'customers') {
    if (!who) return fail('Sign in to use this code: it is for returning customers', 'SIGN_IN');
    if (!boughtBefore(db, coupon.vendor_id, who)) {
      return fail('This code is only for customers who already bought from this store', 'NOT_A_CUSTOMER');
    }
  }
  if (coupon.once_per_customer) {
    if (!who) return fail('Sign in to use this code', 'SIGN_IN');
    if (usedByCustomer(db, coupon.code, who)) return fail('You have already used this code', 'ALREADY_USED');
  }
  if (coupon.max_uses && timesUsed(db, coupon.code) >= coupon.max_uses) {
    return fail('This code has been used up', 'USED_UP');
  }

  let discount = coupon.discount_type === 'percentage'
    ? (base * Number(coupon.discount_value)) / 100
    : Number(coupon.discount_value);
  discount = round3(Math.max(0, Math.min(discount, base)));
  return { ok: true, discount, base, vendorId: coupon.vendor_id || null, productIds, lines: eligible };
}

/** A coupons row as the dashboards read it. */
function serializeCoupon(db, row) {
  return {
    ...row,
    active: !!row.active,
    once_per_customer: !!row.once_per_customer,
    audience: AUDIENCES.includes(row.audience) ? row.audience : 'everyone',
    product_ids: parseList(row.product_ids),
    state: couponState(row),
    used: timesUsed(db, row.code),
  };
}

module.exports = { AUDIENCES, evaluate, serializeCoupon, couponState, endsAt, startsAt, parseList, timesUsed };
