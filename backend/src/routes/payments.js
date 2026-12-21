const express = require('express');
const config = require('../config');
const thawani = require('../services/thawani');
const { requireAuth, optionalAuth } = require('../middleware/auth');
const { createLimiter } = require('../lib/rateLimit');
const { clientIp } = require('../lib/adGuard');
const v = require('../lib/validate');
const notify = require('../services/notify');

const router = express.Router();

const verifyLimiter = createLimiter({ windowMs: 60 * 1000, max: 30 });

// Thawani only accepts alphanumerics/spaces in client_reference_id.
const cleanRef = (str) => (str || '').replace(/[^a-zA-Z0-9 ]/g, '');
const toBaisa = (omr) => Math.max(0, Math.round(omr * 1000));
const baseUrl = () => (config.publicUrl || '').replace(/\/$/, '') || `http://localhost:${config.port}`;

// Break the charge into line items (subtotal, tax, shipping) whose sum equals
// order.total. Also used to check the amount Thawani reports as paid.
function buildLineItems(order) {
  const total = Number(order.total || 0);
  const taxAmount = Number(order.tax_amount || 0);
  const shippingFee = Number(order.shipping_fee || 0);
  const giftFee = Number(order.gift_fee || 0);
  const itemsSubtotal = Math.max(0, total - taxAmount - shippingFee - giftFee);
  const lineItems = [{ name: 'Order subtotal', quantity: 1, unit_amount: Math.max(1, toBaisa(itemsSubtotal)) }];
  if (taxAmount > 0) lineItems.push({ name: 'Tax', quantity: 1, unit_amount: toBaisa(taxAmount) });
  if (shippingFee > 0) lineItems.push({ name: 'Delivery', quantity: 1, unit_amount: toBaisa(shippingFee) });
  if (giftFee > 0) lineItems.push({ name: 'Gift service', quantity: 1, unit_amount: toBaisa(giftFee) });
  return lineItems;
}
const expectedBaisa = (order) => buildLineItems(order).reduce((s, li) => s + li.unit_amount * li.quantity, 0);

// Ask Thawani whether this order was really paid. Never trust the redirect
// alone: anyone can open the success URL.
async function fetchThawaniPayment(order) {
  let response = null;
  if (order.session_id) response = await thawani.getSession(order.session_id);
  if (!response || response.status >= 400 || !response.body?.data) {
    response = await thawani.getSessionByReference(cleanRef(order.id));
  }
  const data = response?.body?.data;
  if (!data) return { paid: false, state: 'unknown' };
  const refMatches = data.client_reference_id === cleanRef(order.id) || data.metadata?.orderId === order.id;
  if (!refMatches) {
    console.warn('[payments] Thawani session does not belong to order', { orderId: order.id });
    return { paid: false, state: 'mismatch' };
  }
  const state = String(data.payment_status || '').toLowerCase();
  if (state !== 'paid') return { paid: false, state: state || 'unpaid', sessionId: data.session_id };
  if (data.total_amount != null && Number(data.total_amount) !== expectedBaisa(order)) {
    console.error('[payments] Paid amount does not match order total', {
      orderId: order.id, paid: data.total_amount, expected: expectedBaisa(order),
    });
    return { paid: false, state: 'amount_mismatch', sessionId: data.session_id };
  }
  return { paid: true, state: 'paid', sessionId: data.session_id };
}

// Customer, stores and admins hear about a newly paid order (in-app, push, email).
async function notifyPaid(db, orderId) {
  await notify.orderPaid(db, orderId);
}

function markPaid(db, order, sessionId) {
  if (order.payment_status === 'paid') return false;
  const now = new Date().toISOString();
  let changed = 0;
  db.transaction((exec) => {
    changed = exec(
      "UPDATE orders SET payment_status = 'paid', status = 'paid', paid_at = ?, session_id = COALESCE(?, session_id) WHERE id = ? AND payment_status != 'paid'",
      [now, sessionId || null, order.id],
    );
    if (changed) exec("UPDATE order_items SET status = 'paid' WHERE order_id = ?", [order.id]);
    // 1.53.0: paid after its stock was put back (an old, left payment page):
    // take the pieces off the stock again so the store's numbers stay right.
    if (changed && exec('UPDATE orders SET stock_restored = 0 WHERE id = ? AND COALESCE(stock_restored, 0) = 1', [order.id])) {
      db.all('SELECT product_id, quantity FROM order_items WHERE order_id = ?', [order.id]).forEach((it) => {
        exec('UPDATE products SET stock_quantity = MAX(0, COALESCE(stock_quantity, 0) - ?) WHERE id = ?', [it.quantity, it.product_id]);
      });
    }
  });
  return changed > 0;
}

// Payment abandoned: cancel the order and put the reserved stock back (once).
function markCancelled(db, order) {
  if (order.payment_status === 'paid') return false;
  db.transaction((exec) => {
    exec("UPDATE orders SET payment_status = 'cancelled', status = 'cancelled' WHERE id = ? AND payment_status != 'paid'", [order.id]);
    exec("UPDATE order_items SET status = 'cancelled' WHERE order_id = ?", [order.id]);
    const claimed = exec('UPDATE orders SET stock_restored = 1 WHERE id = ? AND COALESCE(stock_restored, 0) = 0', [order.id]);
    if (claimed) {
      db.all('SELECT product_id, quantity FROM order_items WHERE order_id = ?', [order.id]).forEach((it) => {
        exec('UPDATE products SET stock_quantity = COALESCE(stock_quantity, 0) + ? WHERE id = ?', [it.quantity, it.product_id]);
      });
    }
  });
  return true;
}

// 1.53.0: orders left unpaid hold their pieces only for a while. Before this,
// stock came back only when the customer pressed Cancel on the payment page,
// so a closed app or browser kept the pieces "sold" for ever.
//   never opened the payment page: released after OPEN_PAGE_HOURS
//   opened it: released after LEFT_PAGE_HOURS, once Thawani says it is not paid
const OPEN_PAGE_HOURS = 2;
const LEFT_PAGE_HOURS = 24;
async function releaseAbandoned(db, now = new Date()) {
  const ago = (h) => new Date(now.getTime() - h * 3600000).toISOString();
  const rows = db.all(
    `SELECT * FROM orders WHERE payment_status IN ('initiated', 'pending') AND status != 'cancelled'
       AND ((session_id IS NULL OR session_id = '') AND created_at < ? OR created_at < ?)
     ORDER BY created_at LIMIT 200`,
    [ago(OPEN_PAGE_HOURS), ago(LEFT_PAGE_HOURS)],
  );
  let released = 0;
  for (const order of rows) {
    try {
      if (order.session_id) {
        const result = await fetchThawaniPayment(order);
        if (result.paid) {
          if (markPaid(db, order, result.sessionId)) notifyPaid(db, order.id).catch(() => {});
          continue;
        }
        if (result.state === 'unknown') continue; // Thawani did not answer: try again later
      }
      if (markCancelled(db, order)) released += 1;
    } catch (e) {
      console.error('[payments] release check failed', { orderId: order.id, error: e?.message || e });
    }
  }
  return released;
}

// Verify with Thawani and update the order. Returns the resulting payment status.
async function syncOrderPayment(db, orderId) {
  const order = db.get('SELECT * FROM orders WHERE id = ?', [orderId]);
  if (!order) return null;
  if (order.payment_status === 'paid') return 'paid';
  const result = await fetchThawaniPayment(order);
  if (result.paid) {
    if (markPaid(db, order, result.sessionId)) {
      notifyPaid(db, order.id).catch((e) => console.error('Paid notification failed', e?.message || e));
    }
    return 'paid';
  }
  return order.payment_status || 'pending';
}

function redirectToApp(res, orderId, status, sessionId) {
  const params = `status=${encodeURIComponent(status)}&order_id=${encodeURIComponent(orderId)}${sessionId ? `&session_id=${encodeURIComponent(sessionId)}` : ''}`;
  const target = `${config.appDeepLink}?${params}`;
  const fallback = `${config.appWebReturn}?${params}`;
  const attr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  res.set('Content-Type', 'text/html');
  res.send(
    `<html><body>
      <script>
        (function() {
          var target = ${JSON.stringify(target).replace(/</g, '\\u003c')};
          var fallback = ${JSON.stringify(fallback).replace(/</g, '\\u003c')};
          window.location.href = target;
          setTimeout(function() { window.location.href = fallback; }, 1500);
        })();
      </script>
      <p>Redirecting back to app...</p>
      <p><a href="${attr(target)}">Tap here if not redirected</a></p>
      <p><a href="${attr(fallback)}">Open in browser</a></p>
    </body></html>`,
  );
}

const returnOrderId = (req) => req.query.order_id || req.query.client_reference_id;

// Thawani success redirect. The order is only marked paid after Thawani
// confirms the session is paid for the right amount.
router.get('/thawani/return/success', async (req, res) => {
  if (req.query.mode === 'setup') return redirectToApp(res, 'setup', 'success');
  const orderId = returnOrderId(req);
  if (!orderId) return res.status(400).send('Missing order id');
  const db = req.app.locals.db;
  let status = 'pending';
  try {
    status = (await syncOrderPayment(db, String(orderId))) || 'not_found';
  } catch (err) {
    console.error('[payments] verification failed', { orderId, error: err?.message || err });
    status = 'pending'; // app can re-check via POST /payments/thawani/verify
  }
  redirectToApp(res, String(orderId), status === 'paid' ? 'paid' : status, req.query.session_id);
});

router.get('/thawani/return/cancel', async (req, res) => {
  if (req.query.mode === 'setup') return redirectToApp(res, 'setup', 'cancelled');
  const orderId = returnOrderId(req);
  if (!orderId) return res.status(400).send('Missing order id');
  const db = req.app.locals.db;
  let status = 'cancelled';
  try {
    const order = db.get('SELECT * FROM orders WHERE id = ?', [String(orderId)]);
    if (!order) {
      status = 'not_found';
    } else if (order.payment_status === 'paid') {
      status = 'paid';
    } else {
      // Guard against cancelling an order that was in fact paid.
      const result = await fetchThawaniPayment(order).catch(() => ({ paid: false }));
      if (result.paid) {
        if (markPaid(db, order, result.sessionId)) notifyPaid(db, order.id).catch(() => {});
        status = 'paid';
      } else {
        markCancelled(db, order);
      }
    }
  } catch (err) {
    console.error('[payments] cancel handling failed', { orderId, error: err?.message || err });
  }
  redirectToApp(res, String(orderId), status, req.query.session_id);
});

// Re-check an order's payment with Thawani (e.g. if the redirect was lost).
router.post('/thawani/verify', v.handle(async (req, res) => {
  const { orderId } = req.body || {};
  if (!orderId) return res.status(400).json({ error: 'orderId required' });
  if (!verifyLimiter.hit(clientIp(req)).allowed) return res.status(429).json({ error: 'Too many requests' });
  const db = req.app.locals.db;
  const status = await syncOrderPayment(db, String(orderId));
  if (!status) return res.status(404).json({ error: 'Order not found' });
  const order = db.get('SELECT id, status, payment_status FROM orders WHERE id = ?', [String(orderId)]);
  res.json({ orderId: order.id, paymentStatus: order.payment_status, status: order.status });
}));

router.post('/thawani/session', optionalAuth, v.handle(async (req, res) => {
  const { orderId, customerReference } = req.body || {};
  if (!orderId) return res.status(400).json({ error: 'orderId required' });
  const db = req.app.locals.db;
  const order = db.get('SELECT * FROM orders WHERE id = ?', [orderId]);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  if (order.payment_status === 'paid') return res.status(409).json({ error: 'Order is already paid' });
  if (order.payment_status === 'cancelled' || order.status === 'cancelled') {
    return res.status(409).json({ error: 'Order was cancelled. Please place a new order.' });
  }
  const total = Number(order.total || 0);
  if (!Number.isFinite(total) || total <= 0) return res.status(400).json({ error: 'Order total invalid' });

  // Saved cards are only offered to the signed-in owner of the order (never
  // looked up by the email typed on the order, which anyone can enter).
  let customerId = null;
  if (req.user && order.user_id && order.user_id === req.user.id) {
    customerId = db.get('SELECT thawani_customer_id FROM users WHERE id = ?', [req.user.id])?.thawani_customer_id || null;
  }

  const payload = {
    client_reference_id: cleanRef(orderId),
    mode: 'payment',
    products: buildLineItems(order),
    success_url: `${baseUrl()}/api/payments/thawani/return/success?order_id=${encodeURIComponent(orderId)}`,
    cancel_url: `${baseUrl()}/api/payments/thawani/return/cancel?order_id=${encodeURIComponent(orderId)}`,
    metadata: {
      orderId,
      customerRef: String(customerReference || order.shipping_address || order.customer_email || order.customer_phone || '').slice(0, 200),
    },
  };
  if (customerId) {
    payload.customer_id = customerId;
    payload.save_card_on_success = true;
  }

  const response = await thawani.createSession(payload);
  const sessionId = response.body?.data?.session_id || '';
  if (response.status >= 400 || !sessionId) {
    console.error('[payments] Thawani session creation failed', { status: response.status, body: response.raw?.slice(0, 500) });
    return res.status(502).json({ error: 'Payment provider error. Please try again.', status: response.status });
  }
  db.run('UPDATE orders SET session_id = ?, payment_status = ? WHERE id = ?', [sessionId, 'pending', order.id]);
  return res.json({ sessionId, paymentUrl: thawani.payUrl(sessionId) });
}));

async function getOrCreateThawaniCustomer(db, user) {
  const row = db.get('SELECT thawani_customer_id FROM users WHERE id = ?', [user.id]);
  if (row?.thawani_customer_id) return row.thawani_customer_id;
  const response = await thawani.createCustomer({ client_customer_id: user.id, email: user.email });
  const customerId = response.body?.data?.id;
  if (!customerId) {
    console.error('[payments] Failed to create Thawani customer', response.raw?.slice(0, 500));
    throw v.httpError(502, 'Could not create a payment profile. Please try again.');
  }
  db.run('UPDATE users SET thawani_customer_id = ? WHERE id = ?', [customerId, user.id]);
  return customerId;
}

// The signed-in user only; a userId param (sent by older app builds) must
// match the token unless the caller is an admin.
function targetUser(req) {
  const asked = req.body?.userId || req.query?.userId;
  if (asked && asked !== req.user.id && req.user.role !== 'admin') throw v.httpError(403, 'Forbidden');
  return asked || req.user.id;
}

// Save a card via a small verification charge (0.100 OMR).
router.post('/thawani/setup-session', requireAuth(), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const user = db.get('SELECT id, email FROM users WHERE id = ?', [targetUser(req)]);
  if (!user) return res.status(404).json({ error: 'User not found' });
  const customerId = await getOrCreateThawaniCustomer(db, user);
  const response = await thawani.createSession({
    client_reference_id: cleanRef(`setup ${user.id} ${Date.now()}`).slice(0, 60),
    mode: 'payment',
    customer_id: customerId,
    products: [{ name: 'Card Verification', quantity: 1, unit_amount: 100 }],
    success_url: `${baseUrl()}/api/payments/thawani/return/success?mode=setup`,
    cancel_url: `${baseUrl()}/api/payments/thawani/return/cancel?mode=setup`,
    save_card_on_success: true,
    metadata: { customer_id: customerId },
  });
  const sessionId = response.body?.data?.session_id;
  if (!sessionId) {
    console.error('[payments] setup session failed', response.raw?.slice(0, 500));
    return res.status(502).json({ error: 'Failed to create setup session' });
  }
  res.json({ sessionId, paymentUrl: thawani.payUrl(sessionId) });
}));

router.get('/payment-methods', requireAuth(), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const user = db.get('SELECT thawani_customer_id FROM users WHERE id = ?', [targetUser(req)]);
  if (!user || !user.thawani_customer_id) return res.json({ methods: [] });
  try {
    const response = await thawani.listPaymentMethods(user.thawani_customer_id);
    res.json({ methods: Array.isArray(response.body?.data) ? response.body.data : [] });
  } catch (e) {
    console.error('[payments] list payment methods failed', e?.message || e);
    res.json({ methods: [] });
  }
}));

module.exports = router;
module.exports.releaseAbandoned = releaseAbandoned;
module.exports._internal = { buildLineItems, expectedBaisa, fetchThawaniPayment, syncOrderPayment, markCancelled, markPaid };
