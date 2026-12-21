// 1.53.0 (owner, 2026-12-21): store packages paid by card with Thawani, that
// renew by themselves and that the store can cancel for the next renewal.
//
// - The first payment is the Thawani card page as before (pay first, then the
//   admin turns the package on). The store gets a Thawani customer and the
//   card page saves its card (save_card_on_success).
// - About a day before the package ends, the saved card is charged for the
//   same package and the same length (1 or 6 months) with a Thawani payment
//   intent. A renewal that went through is turned on by itself: the admin
//   already gave the store this package. If the bank asks the store to
//   confirm, or the charge fails, the store is told and can pay on the card
//   page from "My subscription"; the late flags work as before.
// - "Cancel subscription": no more renewals; the package stays on until the
//   end of what was paid. The store can undo it before then. After the end the
//   admin sees "Cancelled" and can stop the store.
// Each renewal is tried once per period (store_payments.auto = 1, renew_for).
// Card numbers are never stored: only Thawani's card id and "Visa •••• 4242".
const { v4: uuid } = require('uuid');
const thawani = require('../services/thawani');
const config = require('../config');
const fees = require('./fees');
const subs = require('./subscriptions');
const { getSetting } = require('./settings');

const today = () => new Date().toISOString().slice(0, 10);
const addDays = (ymd, n) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const toBaisa = (omr) => Math.max(0, Math.round(omr * 1000));
const cleanRef = (str) => (str || '').replace(/[^a-zA-Z0-9 ]/g, '');
const baseUrl = () => (config.publicUrl || '').replace(/\/$/, '') || `http://localhost:${config.port}`;
const RENEW_DAYS_BEFORE = 1; // charge the card this many days before the end
const RETRY_DAYS_AFTER = 3; // a renewal due while the server was down is still tried this long after
const PAID = ['succeeded', 'successful', 'paid', 'captured'];

/** The Thawani customer of a store (made the first time). Null if Thawani is unreachable. */
async function ensureCustomer(db, vendorId) {
  const row = db.get('SELECT id, thawani_customer_id FROM vendors WHERE id = ?', [vendorId]);
  if (!row) return null;
  if (row.thawani_customer_id) return row.thawani_customer_id;
  try {
    const res = await thawani.createCustomer({ client_customer_id: `store-${vendorId}`.slice(0, 60) });
    const id = res?.body?.data?.id;
    if (!id) {
      console.error('[renewals] Thawani customer not made', { status: res?.status });
      return null;
    }
    db.run('UPDATE vendors SET thawani_customer_id = ? WHERE id = ?', [id, vendorId]);
    return id;
  } catch (e) {
    console.error('[renewals] Thawani customer failed', e?.message || e);
    return null;
  }
}

function cardLabel(card) {
  const brand = String(card.brand || card.card_brand || card.scheme || 'Card').replace(/[^a-zA-Z ]/g, '').slice(0, 20) || 'Card';
  const digits = String(card.masked_card || card.card_number || card.last4 || card.last_four || '').replace(/\D/g, '');
  return digits.length >= 4 ? `${brand} •••• ${digits.slice(-4)}` : brand;
}

/** After a card payment: keep the newest saved card of the store's Thawani customer. */
async function rememberCard(db, vendorId) {
  const row = db.get('SELECT thawani_customer_id FROM vendors WHERE id = ?', [vendorId]);
  if (!row?.thawani_customer_id) return null;
  try {
    const res = await thawani.listPaymentMethods(row.thawani_customer_id);
    const list = Array.isArray(res?.body?.data) ? res.body.data : [];
    const card = list[list.length - 1];
    if (!card?.id) return null;
    db.run('UPDATE vendors SET card_id = ?, card_label = ? WHERE id = ?', [String(card.id), cardLabel(card), vendorId]);
    return card.id;
  } catch (e) {
    console.error('[renewals] saved cards not read', e?.message || e);
    return null;
  }
}

/** A plan payment was made by card: remember the card and the length for renewals. */
async function afterPlanPaid(db, pay) {
  if (!pay || pay.kind !== 'plan') return;
  db.run('UPDATE vendors SET renew_months = ?, cancel_at_end = 0, cancelled_at = NULL WHERE id = ?', [
    subs.STORE_MONTHS.includes(pay.months) ? pay.months : 1, pay.vendor_id,
  ]);
  await rememberCard(db, pay.vendor_id);
}

/** What "My subscription" shows about renewing. */
function renewalInfo(db, row) {
  const months = subs.STORE_MONTHS.includes(Number(row.renew_months)) ? Number(row.renew_months) : 1;
  const cancelled = !!row.cancel_at_end;
  const card = row.card_id ? { label: row.card_label || 'Card' } : null;
  const auto = !!(card && row.plan && !cancelled);
  let next = null;
  if (row.plan && row.plan_until && !cancelled) {
    const amount = fees.planAmount(db, row, row.plan, months, row.plan_until);
    next = { date: addDays(row.plan_until, -RENEW_DAYS_BEFORE), endsOn: row.plan_until, months, amount };
  }
  const last = db.get(
    "SELECT status, failure, created_at FROM store_payments WHERE vendor_id = ? AND auto = 1 ORDER BY created_at DESC LIMIT 1",
    [row.id],
  );
  return {
    card,
    autoRenew: auto,
    cancelAtEnd: cancelled,
    cancelledAt: row.cancelled_at || null,
    months,
    next,
    lastAuto: last ? { status: last.status, failed: !!last.failure, at: last.created_at } : null,
  };
}

function cancelAtEnd(db, vendorId) {
  const row = db.get('SELECT id, plan FROM vendors WHERE id = ?', [vendorId]);
  if (!row) return { error: 'Store not found', status: 404 };
  if (!row.plan) return { error: 'You have no package to cancel', status: 409 };
  db.run('UPDATE vendors SET cancel_at_end = 1, cancelled_at = ? WHERE id = ?', [new Date().toISOString(), vendorId]);
  // An automatic renewal that is still waiting is not wanted any more.
  db.run("UPDATE store_payments SET status = 'cancelled' WHERE vendor_id = ? AND auto = 1 AND status = 'pending'", [vendorId]);
  return { ok: true };
}

function resume(db, vendorId, { months } = {}) {
  const row = db.get('SELECT id, plan FROM vendors WHERE id = ?', [vendorId]);
  if (!row) return { error: 'Store not found', status: 404 };
  const m = Math.trunc(Number(months));
  db.run('UPDATE vendors SET cancel_at_end = 0, cancelled_at = NULL, renew_months = COALESCE(?, renew_months) WHERE id = ?', [
    subs.STORE_MONTHS.includes(m) ? m : null, vendorId,
  ]);
  return { ok: true };
}

async function removeCard(db, vendorId) {
  const row = db.get('SELECT id, card_id FROM vendors WHERE id = ?', [vendorId]);
  if (!row) return { error: 'Store not found', status: 404 };
  if (row.card_id) {
    try {
      await thawani.deletePaymentMethod(row.card_id);
    } catch (e) {
      console.error('[renewals] card not removed at Thawani', e?.message || e);
    }
  }
  db.run('UPDATE vendors SET card_id = NULL, card_label = NULL WHERE id = ?', [vendorId]);
  return { ok: true };
}

/**
 * Charge one store's saved card for its next period. Returns
 * {status: 'paid'|'action'|'failed'|'skipped', payment}.
 */
async function chargeRenewal(db, vendor, { notify } = {}) {
  const months = subs.STORE_MONTHS.includes(Number(vendor.renew_months)) ? Number(vendor.renew_months) : 1;
  const renewFor = vendor.plan_until;
  if (db.get('SELECT id FROM store_payments WHERE vendor_id = ? AND auto = 1 AND renew_for = ?', [vendor.id, renewFor])) {
    return { status: 'skipped' };
  }
  const amount = fees.planAmount(db, vendor, vendor.plan, months, renewFor) || 0;
  if (!(amount > 0)) return { status: 'skipped' };
  const id = uuid();
  const now = new Date().toISOString();
  db.run(
    `INSERT INTO store_payments (id, vendor_id, kind, item, months, amount, status, method, created_by, created_at, auto, renew_for)
     VALUES (?, ?, 'plan', ?, ?, ?, 'pending', 'card', 'renewal', ?, 1, ?)`,
    [id, vendor.id, vendor.plan, months, amount, now, renewFor],
  );
  const fail = (why) => {
    db.run('UPDATE store_payments SET failure = ? WHERE id = ?', [String(why).slice(0, 200), id]);
    if (notify) notify('failed', vendor, db.get('SELECT * FROM store_payments WHERE id = ?', [id]));
    return { status: 'failed', payment: db.get('SELECT * FROM store_payments WHERE id = ?', [id]) };
  };
  try {
    const created = await thawani.createIntent({
      payment_method_id: vendor.card_id,
      amount: toBaisa(amount),
      client_reference_id: cleanRef(`sub ${id}`).slice(0, 60),
      return_url: `${baseUrl()}/api/subscriptions/thawani/return?payment=${encodeURIComponent(id)}&result=success`,
      metadata: { storePaymentId: id, vendorId: vendor.id, renewal: 'yes' },
    });
    const intentId = created?.body?.data?.id;
    if (created?.status >= 400 || !intentId) return fail(`create ${created?.status}`);
    db.run('UPDATE store_payments SET intent_id = ? WHERE id = ?', [intentId, id]);
    const confirmed = await thawani.confirmIntent(intentId);
    let data = confirmed?.body?.data || {};
    // Read it back: only Thawani's own record counts as paid.
    const check = await thawani.getIntent(intentId).catch(() => null);
    if (check?.body?.data) data = check.body.data;
    const status = String(data.status || '').toLowerCase();
    if (PAID.includes(status)) {
      if (data.amount != null && Number(data.amount) !== toBaisa(amount)) return fail('amount does not match');
      subs.markPaid(db, id, { method: 'card', reference: intentId });
      const applied = subs.applyPayment(db, id);
      if (applied.error) return fail(applied.error);
      if (notify) notify('paid', vendor, db.get('SELECT * FROM store_payments WHERE id = ?', [id]));
      return { status: 'paid', payment: db.get('SELECT * FROM store_payments WHERE id = ?', [id]) };
    }
    const url = data.next_action?.url || data.next_action?.redirect_url || null;
    if (url) {
      db.run('UPDATE store_payments SET failure = ? WHERE id = ?', ['needs confirmation', id]);
      if (notify) notify('action', vendor, db.get('SELECT * FROM store_payments WHERE id = ?', [id]), url);
      return { status: 'action', payment: db.get('SELECT * FROM store_payments WHERE id = ?', [id]) };
    }
    return fail(`status ${status || 'unknown'}`);
  } catch (e) {
    return fail(e?.message || 'Thawani unreachable');
  }
}

/** Every store whose package ends soon and renews by card. */
async function runRenewals(db, { notify, day = today() } = {}) {
  if (getSetting(db, 'auto_renew_off', '0') === '1') return [];
  const rows = db.all(
    `SELECT * FROM vendors
      WHERE plan IS NOT NULL AND plan_until IS NOT NULL AND card_id IS NOT NULL
        AND COALESCE(cancel_at_end, 0) = 0 AND COALESCE(status, 'active') != 'stopped'
        AND plan_until <= ? AND plan_until >= ?`,
    [addDays(day, RENEW_DAYS_BEFORE), addDays(day, -RETRY_DAYS_AFTER)],
  );
  const out = [];
  for (const v of rows) {
    // A store that already asked (and maybe paid) for its next period is left alone.
    if (db.get("SELECT id FROM store_payments WHERE vendor_id = ? AND kind = 'plan' AND status IN ('pending', 'paid') AND COALESCE(auto, 0) = 0", [v.id])) continue;
    out.push({ vendorId: v.id, ...(await chargeRenewal(db, v, { notify })) });
  }
  return out;
}

module.exports = {
  ensureCustomer,
  rememberCard,
  afterPlanPaid,
  renewalInfo,
  cancelAtEnd,
  resume,
  removeCard,
  chargeRenewal,
  runRenewals,
  cardLabel,
  RENEW_DAYS_BEFORE,
};
