// 1.35.0: store subscriptions (owner, 2026-12-17).
//
// Stores: GET /subscriptions/me, ask for a package / feature / service and pay
// by card (Thawani). Admin: list every store, change a store directly, record
// a payment by hand, and turn on what was paid for.
const express = require('express');
const config = require('../config');
const thawani = require('../services/thawani');
const notify = require('../services/notify');
const { requireAuth } = require('../middleware/auth');
const v = require('../lib/validate');
const subs = require('../lib/subscriptions');
const plans = require('../lib/plans');
const prices = require('../lib/prices');
const fees = require('../lib/fees');
const renewals = require('../lib/storeRenewals');

const router = express.Router();

const cleanRef = (str) => (str || '').replace(/[^a-zA-Z0-9 ]/g, '');
const toBaisa = (omr) => Math.max(0, Math.round(omr * 1000));
const baseUrl = () => (config.publicUrl || '').replace(/\/$/, '') || `http://localhost:${config.port}`;

// Names used in notifications and on the card payment page.
const ITEM_NAMES = {
  basic: ['Basic package', 'الباقة الأساسية'],
  pro: ['Pro package', 'باقة برو'],
  delivery: ['Delivery by Lavish', 'التوصيل من لافيش'],
  packing: ['Packing & wrapping by Lavish', 'التكييس والتغليف من لافيش'],
  page_builder: ['Store Home page designer', 'مصمم الصفحة الرئيسية للمتجر'],
  promo_codes: ['Discount codes', 'أكواد الخصم'],
  follower_alerts: ['"New in" alerts to followers', 'تنبيهات "جديد" للمتابعين'],
  delete_reviews: ['Delete bad reviews', 'حذف التقييمات السيئة'],
  analytics: ['Analytics page', 'صفحة التحليلات'],
  loyalty_cards: ['Loyalty card', 'بطاقة الولاء'],
};
const itemName = (item, lang = 0) => (ITEM_NAMES[item] || [item, item])[lang];

function vendorName(db, vendorId) {
  return db.get('SELECT name FROM vendors WHERE id = ?', [vendorId])?.name || vendorId;
}

async function startCardPayment(db, pay) {
  // 1.53.0: a package payment saves the store's card, for automatic renewals.
  const customerId = pay.kind === 'plan' ? await renewals.ensureCustomer(db, pay.vendor_id) : null;
  const response = await thawani.createSession({
    ...(customerId ? { customer_id: customerId, save_card_on_success: true } : {}),
    client_reference_id: cleanRef(`sub ${pay.id}`).slice(0, 60),
    mode: 'payment',
    products: [{ name: itemName(pay.item).slice(0, 40), quantity: 1, unit_amount: Math.max(1, toBaisa(pay.amount)) }],
    success_url: `${baseUrl()}/api/subscriptions/thawani/return?payment=${encodeURIComponent(pay.id)}&result=success`,
    cancel_url: `${baseUrl()}/api/subscriptions/thawani/return?payment=${encodeURIComponent(pay.id)}&result=cancel`,
    metadata: { storePaymentId: pay.id, vendorId: pay.vendor_id },
  }).catch((e) => {
    console.error('[subscriptions] Thawani unreachable', e?.message || e);
    return { status: 599, raw: '' };
  });
  const sessionId = response.body?.data?.session_id || '';
  if (response.status >= 400 || !sessionId) {
    console.error('[subscriptions] Thawani session failed', { status: response.status, body: response.raw?.slice(0, 300) });
    throw v.httpError(502, 'The card payment page could not open. Please try again.');
  }
  db.run('UPDATE store_payments SET session_id = ? WHERE id = ?', [sessionId, pay.id]);
  return thawani.payUrl(sessionId);
}

// Ask Thawani whether a store payment was really paid, for the right amount.
async function checkCardPayment(db, pay) {
  if (!pay || pay.status !== 'pending') return false;
  // 1.53.0: an automatic renewal the bank asked the store to confirm.
  if (!pay.session_id && pay.intent_id) return checkRenewalIntent(db, pay);
  if (!pay.session_id) return false;
  const response = await thawani.getSession(pay.session_id);
  const data = response?.body?.data;
  if (!data) return false;
  const refOk = data.client_reference_id === cleanRef(`sub ${pay.id}`).slice(0, 60) || data.metadata?.storePaymentId === pay.id;
  if (!refOk || String(data.payment_status || '').toLowerCase() !== 'paid') return false;
  if (data.total_amount != null && Number(data.total_amount) !== Math.max(1, toBaisa(pay.amount))) {
    console.error('[subscriptions] paid amount does not match', { id: pay.id, paid: data.total_amount });
    return false;
  }
  if (!subs.markPaid(db, pay.id, { method: 'card', sessionId: pay.session_id })) return false;
  await renewals.afterPlanPaid(db, pay).catch((e) => console.error('[subscriptions] card not saved', e?.message || e));
  // A renewal of the package the store already has turns on by itself.
  if (pay.auto && !subs.applyPayment(db, pay.id).error) {
    renewalNotify(db)('paid', { id: pay.vendor_id }, db.get('SELECT * FROM store_payments WHERE id = ?', [pay.id]));
    return true;
  }
  notify.create(db, {
    audience: 'admin', type: 'store_payment', dedupeKey: `store_payment_paid:${pay.id}`,
    title: { en: `${vendorName(db, pay.vendor_id)} paid`, ar: `${vendorName(db, pay.vendor_id)} دفع` },
    body: {
      en: `${itemName(pay.item)} · ${pay.amount.toFixed(3)} OMR. Turn it on in Subscriptions.`,
      ar: `${itemName(pay.item, 1)} · ${pay.amount.toFixed(3)} ر.ع. فعّلها من صفحة الاشتراكات.`,
    },
    data: { link: '/subscriptions', vendorId: pay.vendor_id },
  });
  return true;
}

async function checkRenewalIntent(db, pay) {
  const res = await thawani.getIntent(pay.intent_id);
  const data = res?.body?.data;
  if (!data || !['succeeded', 'successful', 'paid', 'captured'].includes(String(data.status || '').toLowerCase())) return false;
  if (data.amount != null && Number(data.amount) !== toBaisa(pay.amount)) return false;
  if (!subs.markPaid(db, pay.id, { method: 'card', reference: pay.intent_id })) return false;
  const applied = subs.applyPayment(db, pay.id);
  if (!applied.error) renewalNotify(db)('paid', { id: pay.vendor_id }, db.get('SELECT * FROM store_payments WHERE id = ?', [pay.id]));
  return true;
}

// 1.53.0: what the store and the admin are told about an automatic renewal.
const renewalNotify = (db) => (result, vendor, pay, url) => {
  if (!pay) return;
  const name = vendorName(db, vendor.id);
  const amount = `${Number(pay.amount).toFixed(3)} OMR`;
  const amountAr = `${Number(pay.amount).toFixed(3)} ر.ع.`;
  if (result === 'paid') {
    notify.create(db, {
      audience: 'vendor', vendorId: vendor.id, type: 'store_payment', dedupeKey: `renew_paid:${pay.id}`,
      title: { en: 'Your package was renewed', ar: 'تم تجديد باقتك' },
      body: { en: `${itemName(pay.item)} · ${amount} from your saved card. Paid until ${pay.covers_until || ''}.`, ar: `${itemName(pay.item, 1)} · ${amountAr} من بطاقتك المحفوظة. مدفوعة حتى ${pay.covers_until || ''}.` },
      data: { link: '/subscription' },
    });
    notify.create(db, {
      audience: 'admin', type: 'store_payment', dedupeKey: `renew_paid_admin:${pay.id}`,
      title: { en: `${name} renewed by card`, ar: `${name} جدّد بالبطاقة` },
      body: { en: `${itemName(pay.item)} · ${amount}. Turned on by itself.`, ar: `${itemName(pay.item, 1)} · ${amountAr}. فُعّلت تلقائياً.` },
      data: { link: '/subscriptions', vendorId: vendor.id },
    });
    return;
  }
  notify.create(db, {
    audience: 'vendor', vendorId: vendor.id, type: 'store_payment', dedupeKey: `renew_${result}:${pay.id}`,
    title: result === 'action'
      ? { en: 'Confirm your package renewal', ar: 'أكّد تجديد باقتك' }
      : { en: 'Your card could not be charged', ar: 'تعذّر الدفع من بطاقتك' },
    body: result === 'action'
      ? { en: `Your bank asks you to confirm ${amount} for ${itemName(pay.item)}. Open "My subscription" and press Pay now.`, ar: `يطلب بنكك تأكيد ${amountAr} لـ ${itemName(pay.item, 1)}. افتح "اشتراكي" واضغط ادفع الآن.` }
      : { en: `We could not renew ${itemName(pay.item)} (${amount}). Open "My subscription" and press Pay now to keep your store open.`, ar: `لم نتمكن من تجديد ${itemName(pay.item, 1)} (${amountAr}). افتح "اشتراكي" واضغط ادفع الآن ليبقى متجرك مفتوحاً.` },
    data: { link: '/subscription', ...(url ? { url } : {}) },
  });
};

/** 1.53.0: charge saved cards of stores whose package ends soon (index.js, every hour). */
async function runRenewals(db) {
  return renewals.runRenewals(db, { notify: renewalNotify(db) });
}

// Thawani sends the store back here after the card page.
router.get('/thawani/return', v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const pay = db.get('SELECT * FROM store_payments WHERE id = ?', [String(req.query.payment || '')]);
  let result = 'cancelled';
  if (pay) {
    if (pay.status === 'paid' || pay.status === 'applied') result = 'paid';
    else {
      try {
        if (await checkCardPayment(db, pay)) result = 'paid';
        else if (req.query.result === 'success') result = 'checking';
      } catch (e) {
        console.error('[subscriptions] verify failed', e?.message || e);
        result = 'checking';
      }
    }
  }
  res.redirect(`${config.dashboardUrl}/subscription?payment=${result}`);
}));

// ---------- Stores ----------

function myVendorId(req) {
  if (req.user.role === 'vendor') return req.user.vendorId;
  const asked = String(req.query.vendorId || req.body?.vendorId || '');
  if (!asked) throw v.httpError(400, 'vendorId required');
  return asked;
}

router.get('/me', requireAuth(['vendor', 'admin']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const vendorId = myVendorId(req);
  // A card payment whose return page was missed is checked again here.
  const waiting = db.all("SELECT * FROM store_payments WHERE vendor_id = ? AND status = 'pending' AND session_id IS NOT NULL", [vendorId]);
  for (const p of waiting) await checkCardPayment(db, p).catch(() => false);
  const data = subs.storeSubscription(db, vendorId);
  if (!data) return res.status(404).json({ error: 'Store not found' });
  res.json(data);
}));

router.post('/me/requests', requireAuth(['vendor']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const vendorId = req.user.vendorId;
  const pay = subs.createRequest(db, vendorId, req.body || {}, { createdBy: req.user.id, fromStore: true });
  const name = vendorName(db, vendorId);
  notify.create(db, {
    audience: 'admin', type: 'store_payment', dedupeKey: `store_payment_asked:${pay.id}`,
    title: { en: `${name} asked for ${itemName(pay.item)}`, ar: `${name} طلب ${itemName(pay.item, 1)}` },
    body: pay.amount > 0
      ? { en: `Waiting for the card payment (${pay.amount.toFixed(3)} OMR).`, ar: `بانتظار الدفع بالبطاقة (${pay.amount.toFixed(3)} ر.ع.).` }
      : { en: 'Charged per order from the weekly payment. Turn it on in Subscriptions.', ar: 'تُخصم لكل طلب من الدفعة الأسبوعية. فعّلها من صفحة الاشتراكات.' },
    data: { link: '/subscriptions', vendorId },
  });
  const paymentUrl = pay.amount > 0 ? await startCardPayment(db, pay) : null;
  res.status(201).json({ payment: subs.paymentOut(pay), paymentUrl });
}));

router.post('/me/requests/:id/pay', requireAuth(['vendor']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const pay = db.get('SELECT * FROM store_payments WHERE id = ? AND vendor_id = ?', [req.params.id, req.user.vendorId]);
  if (!pay) return res.status(404).json({ error: 'Request not found' });
  if (pay.status !== 'pending' || !(pay.amount > 0)) return res.status(409).json({ error: 'Nothing to pay for this request' });
  // A renewal the saved card could not pay: pay it on the card page instead.
  if (pay.auto) {
    db.run('UPDATE store_payments SET intent_id = NULL WHERE id = ?', [pay.id]);
  }
  res.json({ payment: subs.paymentOut(pay), paymentUrl: await startCardPayment(db, pay) });
}));

// 1.53.0: the store cancels its package for the next renewal (it stays on
// until the end of what it paid), changes its mind, or removes its card.
router.post('/me/cancel', requireAuth(['vendor']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const out = renewals.cancelAtEnd(db, req.user.vendorId);
  if (out.error) return res.status(out.status).json({ error: out.error });
  const sub = subs.storeSubscription(db, req.user.vendorId);
  notify.create(db, {
    audience: 'admin', type: 'store_payment', dedupeKey: `store_cancel:${req.user.vendorId}:${Date.now()}`,
    title: { en: `${sub.name} cancelled its package`, ar: `${sub.name} ألغى باقته` },
    body: { en: `It stays on until ${sub.planUntil || 'the end of what was paid'}, then it will not renew.`, ar: `تبقى فعّالة حتى ${sub.planUntil || 'نهاية المدة المدفوعة'} ثم لن تتجدد.` },
    data: { link: '/subscriptions', vendorId: req.user.vendorId },
  });
  res.json(sub);
}));

router.post('/me/resume', requireAuth(['vendor']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const out = renewals.resume(db, req.user.vendorId, { months: req.body?.months });
  if (out.error) return res.status(out.status).json({ error: out.error });
  res.json(subs.storeSubscription(db, req.user.vendorId));
}));

router.delete('/me/card', requireAuth(['vendor']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  await renewals.removeCard(db, req.user.vendorId);
  res.json(subs.storeSubscription(db, req.user.vendorId));
}));

router.post('/me/requests/:id/cancel', requireAuth(['vendor']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const changed = db.run("UPDATE store_payments SET status = 'cancelled' WHERE id = ? AND vendor_id = ? AND status = 'pending'", [req.params.id, req.user.vendorId]);
  if (!changed) return res.status(409).json({ error: 'Only a request that is not paid yet can be cancelled' });
  res.json({ ok: true });
}));

// ---------- Admin ----------

router.get('/', requireAuth(['admin']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  res.json({
    stores: subs.listSubscriptions(db),
    plans: plans.loadPlans(db).plans,
    prices: prices.loadPrices(db),
  });
}));

// 1.41.0: every store payment with what it is for and where it stands.
// Card payments still waiting are checked with Thawani first (newest 10).
router.get('/payments', requireAuth(['admin']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const waiting = db.all(
    "SELECT * FROM store_payments WHERE status = 'pending' AND session_id IS NOT NULL ORDER BY created_at DESC LIMIT 10",
  );
  for (const p of waiting) await checkCardPayment(db, p).catch(() => false);
  res.json({
    ...subs.listPayments(db, { status: req.query.status, vendorId: req.query.vendorId }),
    plans: plans.loadPlans(db).plans,
  });
}));

router.get('/:vendorId', requireAuth(['admin']), v.handle(async (req, res) => {
  const data = subs.storeSubscription(req.app.locals.db, req.params.vendorId);
  if (!data) return res.status(404).json({ error: 'Store not found' });
  res.json(data);
}));

router.put('/:vendorId', requireAuth(['admin']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const row = db.get('SELECT * FROM vendors WHERE id = ?', [req.params.vendorId]);
  if (!row) return res.status(404).json({ error: 'Store not found' });
  const sets = subs.pickAdminInput(db, req.body || {}, row);
  const before = feeWords(fees.storeFees(db, row));
  db.transaction((exec) => {
    Object.entries(sets).forEach(([col, val]) => exec(`UPDATE vendors SET ${col} = ? WHERE id = ?`, [val, row.id])); // columns from lib/subscriptions + lib/plans + lib/fees
  });
  plans.syncVendor(db, row.id);
  const after = fees.storeFees(db, db.get('SELECT * FROM vendors WHERE id = ?', [row.id]));
  // The store is told when what Lavish takes from it changes.
  if (feeWords(after) !== before) tellStoreFeesChanged(db, row.id, after);
  res.json(subs.storeSubscription(db, row.id));
}));

// The admin records money received another way (bank transfer, cash), and
// may turn it on at once.
router.post('/:vendorId/payments', requireAuth(['admin']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const vendorId = req.params.vendorId;
  if (!db.get('SELECT id FROM vendors WHERE id = ?', [vendorId])) return res.status(404).json({ error: 'Store not found' });
  const body = req.body || {};
  const pay = subs.createRequest(db, vendorId, body, { createdBy: req.user.id });
  if (body.amount != null && body.amount !== '') {
    const amount = v.number('amount', body.amount, { min: 0, max: 100000 });
    db.run('UPDATE store_payments SET amount = ? WHERE id = ?', [Math.round(amount * 1000) / 1000, pay.id]);
  }
  db.run("UPDATE store_payments SET status = 'pending' WHERE id = ?", [pay.id]);
  subs.markPaid(db, pay.id, {
    method: 'manual',
    reference: v.text('reference', body.reference, 80),
    note: v.text('note', body.note, 300),
  });
  let out = { payment: subs.paymentOut(db.get('SELECT * FROM store_payments WHERE id = ?', [pay.id])) };
  if (body.apply) out = subs.applyPayment(db, pay.id);
  if (out.error) return res.status(out.status).json({ error: out.error });
  if (body.apply) tellStoreTurnedOn(db, out.payment);
  res.status(201).json({ ...out, subscription: subs.storeSubscription(db, vendorId) });
}));

// A short fingerprint of what the store pays, to see if it changed.
function feeWords(f) {
  return JSON.stringify([f.commissionRate, f.planPrice, prices.SERVICES.map((s) => f.services[s].price), f.own.until, f.own.note]);
}

function tellStoreFeesChanged(db, vendorId, f) {
  const until = f.own.active && f.own.until ? f.own.until : null;
  notify.create(db, {
    audience: 'vendor', vendorId, type: 'store_payment', dedupeKey: `store_fees:${vendorId}:${Date.now()}`,
    title: { en: 'Your Lavish fees changed', ar: 'تغيّرت رسوم لافيش لمتجرك' },
    body: {
      en: `Commission ${f.commissionRate}% of each sale${until ? ` until ${until}` : ''}. See "My subscription" for the details.`,
      ar: `العمولة ${f.commissionRate}% من كل بيع${until ? ` حتى ${until}` : ''}. التفاصيل في صفحة "اشتراكي".`,
    },
    data: { link: '/subscription' },
  });
}

// 1.41.0: free time on the store's package (an "extension"), e.g. 1 month free.
router.post('/:vendorId/extend', requireAuth(['admin']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const body = req.body || {};
  const out = subs.extendPlan(db, req.params.vendorId, { months: body.months, days: body.days, note: v.text('note', body.note, 300) }, { createdBy: req.user.id });
  if (out.error) return res.status(out.status).json({ error: out.error });
  notify.create(db, {
    audience: 'vendor', vendorId: req.params.vendorId, type: 'store_payment', dedupeKey: `store_extend:${out.payment.id}`,
    title: { en: 'Free time on your package', ar: 'مدة مجانية لباقتك' },
    body: { en: `Lavish Look added free time. Your package now runs until ${out.until}.`, ar: `أضافت لافيش لوك مدة مجانية. باقتك الآن حتى ${out.until}.` },
    data: { link: '/subscription' },
  });
  res.status(201).json({ ...out, subscription: subs.storeSubscription(db, req.params.vendorId) });
}));

function tellStoreTurnedOn(db, payment) {
  notify.create(db, {
    audience: 'vendor', vendorId: payment.vendorId, type: 'store_payment', dedupeKey: `store_payment_on:${payment.id}`,
    title: { en: `${itemName(payment.item)} is on`, ar: `تم تفعيل ${itemName(payment.item, 1)}` },
    body: { en: 'Lavish Look turned it on for your store.', ar: 'فعّلتها لافيش لوك لمتجرك.' },
    data: { link: '/subscription' },
  });
}

router.post('/payments/:id/apply', requireAuth(['admin']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const out = subs.applyPayment(db, req.params.id);
  if (out.error) return res.status(out.status).json({ error: out.error });
  if (!out.already) tellStoreTurnedOn(db, out.payment);
  res.json({ ...out, subscription: subs.storeSubscription(db, out.payment.vendorId) });
}));

// 1.48.0 (owner, 2026-12-21): the admin stops a store that did not renew
// (hidden in the app until it pays), or turns it on again. Never automatic.
router.post('/:vendorId/stop', requireAuth(['admin']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const out = subs.stopStore(db, req.params.vendorId);
  if (out.error) return res.status(out.status).json({ error: out.error });
  notify.create(db, {
    audience: 'vendor', vendorId: req.params.vendorId, type: 'store_payment', dedupeKey: `store_stopped:${req.params.vendorId}:${Date.now()}`,
    title: { en: 'Your store is stopped', ar: 'تم إيقاف متجرك' },
    body: {
      en: 'Your package was not renewed, so your store is hidden in the app. Pay in "My subscription" and Lavish Look will turn it on again.',
      ar: 'لم تُجدَّد باقتك، لذلك متجرك مخفي في التطبيق. ادفع من صفحة "اشتراكي" وستعيد لافيش لوك تشغيله.',
    },
    data: { link: '/subscription' },
  });
  res.json({ subscription: subs.storeSubscription(db, req.params.vendorId) });
}));

router.post('/:vendorId/restart', requireAuth(['admin']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const out = subs.restartStore(db, req.params.vendorId);
  if (out.error) return res.status(out.status).json({ error: out.error });
  notify.create(db, {
    audience: 'vendor', vendorId: req.params.vendorId, type: 'store_payment', dedupeKey: `store_restarted:${req.params.vendorId}:${Date.now()}`,
    title: { en: 'Your store is open again', ar: 'متجرك مفتوح من جديد' },
    body: { en: 'Customers can see your store in the app again.', ar: 'يمكن للعملاء رؤية متجرك في التطبيق من جديد.' },
    data: { link: '/subscription' },
  });
  res.json({ subscription: subs.storeSubscription(db, req.params.vendorId) });
}));

router.post('/payments/:id/cancel', requireAuth(['admin']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const pay = db.get('SELECT * FROM store_payments WHERE id = ?', [req.params.id]);
  if (!pay) return res.status(404).json({ error: 'Payment not found' });
  db.run("UPDATE store_payments SET status = 'cancelled' WHERE id = ? AND status IN ('pending', 'paid')", [pay.id]);
  res.json({ subscription: subs.storeSubscription(db, pay.vendor_id) });
}));

module.exports = router;
module.exports._internal = { checkCardPayment, itemName };
module.exports.runRenewals = runRenewals;
