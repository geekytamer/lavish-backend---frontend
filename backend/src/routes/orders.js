const express = require('express');
const { v4: uuid } = require('uuid');
const { requireAuth, optionalAuth, isAdmin } = require('../middleware/auth');
const { serializeProduct } = require('../lib/serialize');
const { PUBLIC_PRODUCT_SQL } = require('../lib/catalog');
const notify = require('../services/notify');
const { overallStatus, label } = require('../lib/orderStatus');
const v = require('../lib/validate');
const { allocateDiscount, currentRates, orderSplit } = require('../lib/payouts');
const { parseGift, giftOf } = require('../lib/gift');

const router = express.Router();

// Statuses an admin/vendor can set from the dashboards. Shown as:
// processing = Preparing, shipped = With delivery (see lib/orderStatus.js).
const SETTABLE_STATUSES = ['pending', 'paid', 'processing', 'shipped', 'delivered', 'completed', 'cancelled'];
const TAX_RATE = 0.05;
const SHIPPING_FEES = { standard: 1.5, express: 3.5 };
const MAX_QTY_PER_LINE = 100;
const round3 = (n) => Math.round(n * 1000) / 1000;

function groupReceipts(items) {
  const receipts = {};
  items.forEach((item) => {
    receipts[item.vendor_id] = receipts[item.vendor_id] || { items: [], subtotal: 0, status: item.status };
    receipts[item.vendor_id].items.push(item);
    receipts[item.vendor_id].subtotal += item.line_total;
  });
  return receipts;
}

// Internal money fields (commission, payout link) are only for admins/stores.
function customerItem({ commission_rate: _r, discount_share: _d, payout_id: _p, ...item }) {
  return item;
}

function ownsOrder(user, order) {
  if (!user || !order) return false;
  if (order.user_id) return order.user_id === user.id;
  // Guest orders (placed signed-out) match the account's email. An order placed
  // by another account never does, even if it typed this email.
  return !!(order.customer_email && user.email && order.customer_email.toLowerCase() === user.email.toLowerCase());
}

router.get('/', optionalAuth, v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const user = req.user;
  const limit = Math.min(Number(req.query.limit) || 20, 100);
  const offset = Math.max(Number(req.query.offset) || 0, 0);

  let totalRow = { count: 0 };
  let orderRows = [];
  if (user && user.role === 'admin') {
    totalRow = db.get('SELECT COUNT(*) as count FROM orders');
    orderRows = db.all('SELECT * FROM orders ORDER BY datetime(created_at) DESC LIMIT ? OFFSET ?', [limit, offset]);
  } else if (user) {
    const where = '(user_id = ? OR (user_id IS NULL AND lower(customer_email) = ?))';
    const args = [user.id, String(user.email || '').toLowerCase()];
    totalRow = db.get(`SELECT COUNT(*) as count FROM orders WHERE ${where}`, args);
    orderRows = db.all(
      `SELECT * FROM orders WHERE ${where} ORDER BY datetime(created_at) DESC LIMIT ? OFFSET ?`,
      [...args, limit, offset],
    );
  }

  const ids = orderRows.map((o) => o.id);
  let items = [];
  if (ids.length) {
    items = db.all(`SELECT * FROM order_items WHERE order_id IN (${ids.map(() => '?').join(',')})`, ids);
  }
  const byOrder = {};
  items.forEach((item) => {
    (byOrder[item.order_id] = byOrder[item.order_id] || []).push(item);
  });
  const admin = user && user.role === 'admin';
  const formatted = orderRows.map((row) => {
    const rowItems = byOrder[row.id] || [];
    return { ...row, gift: giftOf(row), vendorReceipts: groupReceipts(admin ? rowItems : rowItems.map(customerItem)) };
  });
  const total = totalRow?.count || 0;
  res.json({ orders: formatted, total, hasMore: offset + orderRows.length < total, nextOffset: offset + orderRows.length });
}));

class OrderError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
    this.expose = true;
  }
}

router.post('/', optionalAuth, v.handle(async (req, res) => {
  const {
    items = [], shippingAddress = '', customerEmail = '', customerPhone = '', id: clientOrderId, couponCode,
    shippingOption = 'standard',
  } = req.body || {};
  if (!Array.isArray(items) || items.length === 0) return res.status(400).json({ error: 'Items are required' });
  if (items.length > 50) return res.status(400).json({ error: 'Too many line items' });
  for (const item of items) {
    if (!item || !item.productId) return res.status(400).json({ error: 'productId required' });
    if (item.quantity !== undefined) {
      const q = Number(item.quantity);
      if (!Number.isInteger(q) || q <= 0 || q > MAX_QTY_PER_LINE) {
        return res.status(400).json({ error: `quantity must be a whole number between 1 and ${MAX_QTY_PER_LINE}` });
      }
    }
  }
  if (!Object.prototype.hasOwnProperty.call(SHIPPING_FEES, shippingOption)) {
    return res.status(400).json({ error: 'Invalid shipping option' });
  }
  // Optional gift: delivered to someone else, who is told on WhatsApp once paid.
  const gift = parseGift(req.body?.gift, req.user);
  const orderId = typeof clientOrderId === 'string' && clientOrderId.trim() ? clientOrderId.trim().slice(0, 64) : uuid();
  const now = new Date().toISOString();
  const db = req.app.locals.db;

  if (db.get('SELECT id FROM orders WHERE id = ?', [orderId])) {
    return res.status(409).json({ error: 'Order already exists' });
  }

  // Only products that are actually for sale can be ordered.
  const productIds = [...new Set(items.map((i) => i.productId))];
  const rows = db.all(
    `SELECT id, name, vendor_id, price, stock_quantity FROM products
      WHERE id IN (${productIds.map(() => '?').join(',')}) AND ${PUBLIC_PRODUCT_SQL}`,
    productIds,
  );
  if (rows.length !== productIds.length) {
    return res.status(400).json({ error: 'One or more products not found or no longer available' });
  }
  const productMap = Object.fromEntries(rows.map((r) => [r.id, r]));

  // Total quantity per product across lines (same product, different size).
  const wanted = {};
  items.forEach((i) => { wanted[i.productId] = (wanted[i.productId] || 0) + Number(i.quantity || 1); });
  for (const [pid, qty] of Object.entries(wanted)) {
    const product = productMap[pid];
    if ((product.stock_quantity || 0) < qty) {
      return res.status(400).json({
        error: `Insufficient stock for product: ${product.name}. Available: ${product.stock_quantity || 0}`,
      });
    }
  }

  const vendorReceipts = {};
  items.forEach((item) => {
    const product = productMap[item.productId];
    const quantity = Number(item.quantity || 1);
    const lineTotal = round3(product.price * quantity);
    vendorReceipts[product.vendor_id] = vendorReceipts[product.vendor_id] || { subtotal: 0, items: [] };
    vendorReceipts[product.vendor_id].subtotal += lineTotal;
    vendorReceipts[product.vendor_id].items.push({ ...item, quantity, vendorId: product.vendor_id, lineTotal });
  });
  const subtotal = Object.values(vendorReceipts).reduce((sum, r) => sum + r.subtotal, 0);

  // Coupons: must be active and unexpired; a store coupon only discounts that
  // store's items. Invalid coupons are ignored (as before) rather than failing.
  let discountAmount = 0;
  let appliedCoupon = null;
  let couponVendorId = null;
  if (couponCode) {
    const coupon = db.get('SELECT * FROM coupons WHERE code = ? AND active = 1', [String(couponCode).toUpperCase()]);
    const expired = coupon?.expiry_date && new Date(coupon.expiry_date) < new Date();
    if (coupon && !expired) {
      const base = coupon.vendor_id ? (vendorReceipts[coupon.vendor_id]?.subtotal || 0) : subtotal;
      if (base > 0 && subtotal >= (coupon.min_purchase || 0)) {
        discountAmount = coupon.discount_type === 'percentage'
          ? (base * coupon.discount_value) / 100
          : coupon.discount_value;
        discountAmount = round3(Math.max(0, Math.min(discountAmount, base)));
        appliedCoupon = coupon.code;
        couponVendorId = coupon.vendor_id || null;
      }
    }
  }

  // Server-authoritative totals: subtotal - discount, then tax + shipping.
  const discountedSubtotal = round3(subtotal - discountAmount);
  const taxAmount = round3(discountedSubtotal * TAX_RATE);
  const shippingFee = SHIPPING_FEES[shippingOption];
  const total = round3(discountedSubtotal + taxAmount + shippingFee);

  // Freeze each store's commission % now, and give a store coupon's discount
  // to that store's lines (a Lavish-wide coupon is paid by Lavish).
  const rateFor = currentRates(db);
  Object.entries(vendorReceipts).forEach(([vId, receipt]) => {
    receipt.items.forEach((it) => { it.commissionRate = rateFor(vId); it.discountShare = 0; });
  });
  if (couponVendorId && discountAmount > 0 && vendorReceipts[couponVendorId]) {
    allocateDiscount(vendorReceipts[couponVendorId].items, discountAmount);
  }

  const user = req.user;
  const email = (customerEmail && String(customerEmail).trim()) || user?.email || '';

  // Order, lines and stock decrement commit together or not at all; the
  // guarded UPDATE prevents overselling when two checkouts race.
  try {
    db.transaction((exec) => {
      exec(
        `INSERT INTO orders (id, customer_email, customer_phone, shipping_address, total, payment_status, status, created_at,
                             coupon_code, discount_amount, shipping_fee, tax_amount, shipping_option, user_id,
                             is_gift, gift_recipient_name, gift_recipient_phone, gift_sender_name, gift_message,
                             gift_hide_prices, gift_lang, gift_token)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [orderId, email, customerPhone || user?.phone || '', String(shippingAddress || ''), total, 'initiated', 'pending',
          now, appliedCoupon, discountAmount, shippingFee, taxAmount, shippingOption, user?.id || null,
          gift ? 1 : 0, gift?.recipientName || null, gift?.recipientPhone || null, gift?.senderName || null,
          gift?.message || null, gift ? (gift.hidePrices ? 1 : 0) : 1, gift?.lang || null, gift?.token || null],
      );
      Object.values(vendorReceipts).forEach((receipt) => {
        receipt.items.forEach((it) => {
          exec(
            `INSERT INTO order_items (order_id, product_id, quantity, color, size, line_total, status, vendor_id,
                                      commission_rate, discount_share)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [orderId, it.productId, it.quantity, it.color || null, it.size || null, it.lineTotal, 'pending', it.vendorId,
              it.commissionRate, it.discountShare || 0],
          );
        });
      });
      Object.entries(wanted).forEach(([pid, qty]) => {
        const changed = exec(
          'UPDATE products SET stock_quantity = stock_quantity - ? WHERE id = ? AND stock_quantity >= ?',
          [qty, pid, qty],
        );
        if (changed === 0) throw new OrderError(409, `Insufficient stock for product: ${productMap[pid].name}`);
      });
    });
  } catch (err) {
    if (err instanceof OrderError) return res.status(err.status).json({ error: err.message });
    throw err;
  }

  return res.status(201).json({
    order: {
      id: orderId,
      customerEmail: email,
      customerPhone,
      shippingAddress,
      total,
      discountAmount,
      taxAmount,
      shippingFee,
      shippingOption,
      couponCode: appliedCoupon,
      gift: gift ? giftOf({
        is_gift: 1,
        gift_recipient_name: gift.recipientName,
        gift_recipient_phone: gift.recipientPhone,
        gift_sender_name: gift.senderName,
        gift_message: gift.message,
        gift_hide_prices: gift.hidePrices ? 1 : 0,
        gift_token: gift.token,
      }) : null,
      paymentStatus: 'initiated',
      status: 'pending',
      createdAt: now,
      // Commission is internal: the customer only gets items and subtotals.
      vendorReceipts: Object.fromEntries(Object.entries(vendorReceipts).map(([vId, r]) => [vId, {
        subtotal: r.subtotal,
        items: r.items.map(({ commissionRate: _r, discountShare: _s, ...it }) => it),
      }])),
    },
  });
}));

// Public product feed used by the app (paged). Only public products.
router.get('/products', v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const limit = Math.min(Number(req.query.limit) || 20, 100);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const where = [PUBLIC_PRODUCT_SQL];
  const args = [];
  if (req.query.vendorId) {
    where.push('products.vendor_id = ?');
    args.push(req.query.vendorId);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const totalRow = db.get(`SELECT COUNT(*) as count FROM products ${whereSql}`, args);
  const rows = db.all(`SELECT * FROM products ${whereSql} ORDER BY rowid DESC LIMIT ? OFFSET ?`, [...args, limit, offset]);
  const total = totalRow?.count || 0;
  res.json({
    products: rows.map((row) => serializeProduct(row, req)),
    total,
    hasMore: offset + rows.length < total,
    nextOffset: offset + rows.length,
  });
}));

// Step history of an order (who moved it, when, with what note). A store only
// sees its own steps and the admin's.
function timeline(db, orderId, forVendorId) {
  const rows = db.all(
    `SELECT h.vendor_id, h.status, h.note, h.created_at, v.name AS vendor_name
       FROM order_status_history h LEFT JOIN vendors v ON v.id = h.vendor_id
      WHERE h.order_id = ? ${forVendorId ? 'AND (h.vendor_id = ? OR h.vendor_id IS NULL)' : ''}
      ORDER BY h.created_at, h.id`,
    forVendorId ? [orderId, forVendorId] : [orderId],
  );
  return rows.map((r) => ({
    status: r.status,
    label: label(r.status, 'en'),
    labelAr: label(r.status, 'ar'),
    note: r.note || null,
    vendorId: r.vendor_id || null,
    vendorName: r.vendor_name || null,
    at: r.created_at,
  }));
}

// Full order for admins, the customer who placed it, or (their lines only) a
// vendor in it. Anyone else holding the order id (e.g. a guest returning from
// payment) only gets the payment/fulfilment status.
router.get('/:id', optionalAuth, v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const orderRow = db.get('SELECT * FROM orders WHERE id = ?', [req.params.id]);
  if (!orderRow) return res.status(404).json({ error: 'Not found' });
  let items = db.all('SELECT * FROM order_items WHERE order_id = ?', [orderRow.id]);

  const user = req.user;
  const vendorView = user?.role === 'vendor' && items.some((i) => i.vendor_id === user.vendorId);
  if (!(isAdmin(req) || ownsOrder(user, orderRow) || vendorView)) {
    return res.json({
      order: {
        id: orderRow.id,
        status: orderRow.status,
        payment_status: orderRow.payment_status,
        total: orderRow.total,
        created_at: orderRow.created_at,
      },
    });
  }
  if (isAdmin(req)) {
    // One invoice for the customer; `split` shows each store's share and Lavish's.
    return res.json({
      order: {
        ...orderRow, gift: giftOf(orderRow), items, vendorReceipts: groupReceipts(items), split: orderSplit(db, orderRow, items), timeline: timeline(db, orderRow.id),
      },
    });
  }
  if (vendorView && !ownsOrder(user, orderRow)) {
    items = items.filter((i) => i.vendor_id === user.vendorId);
    const split = orderSplit(db, orderRow, items, { forVendorId: user.vendorId });
    // A store only sees its own part: never the customer's full total or other stores.
    // A gift's private link stays with the buyer.
    const { total, discount_amount: _d, tax_amount: _t, shipping_fee: _s, coupon_code: _c, gift_token: _g, ...own } = orderRow;
    return res.json({ order: { ...own, gift: giftOf(orderRow, { withToken: false }), items, vendorReceipts: groupReceipts(items), split, timeline: timeline(db, orderRow.id, user.vendorId) } });
  }
  items = items.map(customerItem);
  res.json({ order: { ...orderRow, gift: giftOf(orderRow), items, vendorReceipts: groupReceipts(items), timeline: timeline(db, orderRow.id) } });
}));

// A store moves its part of an order to the next step (an admin can move the
// whole order). Optional `note`, e.g. "At the tailor" or "Driver: Ali, 9xxxxxxx".
// The customer is told (app inbox, phone push, email) when a step changes.
router.patch('/:id/status', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
  const { status } = req.body || {};
  if (!status) return res.status(400).json({ error: 'status is required' });
  v.oneOf('status', status, SETTABLE_STATUSES);
  const note = v.text('note', req.body?.note, 200) || null;
  const db = req.app.locals.db;
  const orderRow = db.get('SELECT * FROM orders WHERE id = ?', [req.params.id]);
  if (!orderRow) return res.status(404).json({ error: 'Not found' });
  const isVendor = req.user.role === 'vendor';
  const now = new Date().toISOString();

  const before = db.all('SELECT * FROM order_items WHERE order_id = ?', [orderRow.id]);
  const scoped = isVendor ? before.filter((i) => i.vendor_id === req.user.vendorId) : before;
  if (isVendor && scoped.length === 0) return res.status(403).json({ error: 'Forbidden' });
  if (isVendor && orderRow.payment_status !== 'paid' && status !== 'cancelled') {
    return res.status(400).json({ error: 'This order is not paid yet, so it cannot be prepared or sent.' });
  }
  const changedStep = scoped.some((i) => i.status !== status);

  db.transaction((exec) => {
    if (isVendor) {
      exec('UPDATE order_items SET status = ?, status_note = ?, status_updated_at = ? WHERE order_id = ? AND vendor_id = ?',
        [status, note, now, orderRow.id, req.user.vendorId]);
    } else {
      exec('UPDATE order_items SET status = ?, status_note = ?, status_updated_at = ? WHERE order_id = ?', [status, note, now, orderRow.id]);
    }
    // The order as a whole shows the least advanced store (e.g. "Delivered"
    // only once every store delivered). Unpaid orders keep their status.
    const lines = db.all('SELECT status FROM order_items WHERE order_id = ?', [orderRow.id]);
    const overall = isVendor ? overallStatus(lines) : status;
    if (orderRow.payment_status === 'paid' || !isVendor) exec('UPDATE orders SET status = ? WHERE id = ?', [overall, orderRow.id]);
    exec('INSERT INTO order_status_history (order_id, vendor_id, status, note, by_role, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [orderRow.id, isVendor ? req.user.vendorId : null, status, note, req.user.role, now]);
  });
  const updatedOrder = db.get('SELECT * FROM orders WHERE id = ?', [orderRow.id]) || orderRow;
  const items = db.all('SELECT * FROM order_items WHERE order_id = ?', [orderRow.id]);

  if (changedStep) {
    notify.orderStepChanged(db, { order: updatedOrder, vendorId: isVendor ? req.user.vendorId : null, status, note })
      .catch((e) => console.error('Status notification failed', e?.message || e));
  }
  const { gift_token: _g, ...shown } = updatedOrder;
  res.json({
    order: {
      ...(isVendor ? shown : updatedOrder),
      gift: giftOf(updatedOrder, { withToken: !isVendor }),
      items: isVendor ? items.filter((i) => i.vendor_id === req.user.vendorId) : items,
    },
  });
}));

module.exports = router;
