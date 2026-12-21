const express = require('express');
const { v4: uuid } = require('uuid');
const { requireAuth, optionalAuth, isAdmin } = require('../middleware/auth');
const { serializeProduct, parseJson, DEFAULT_DELIVERY_FEE } = require('../lib/serialize');
const { PUBLIC_PRODUCT_SQL, PRODUCT_COLUMNS } = require('../lib/catalog');
const notify = require('../services/notify');
const { overallStatus, label } = require('../lib/orderStatus');
const v = require('../lib/validate');
const { allocateDiscount, currentRates, orderSplit } = require('../lib/payouts');
const coupons = require('../lib/coupons');
const plans = require('../lib/plans');
const { parseGift, giftOf, waitingForChoice, waitingForAddress } = require('../lib/gift');
const shipments = require('../lib/shipments');
const prices = require('../lib/prices');
const fees = require('../lib/fees');
const subs = require('../lib/subscriptions');
const loyalty = require('../lib/loyalty');
const problems = require('../lib/problems');
const orderInvoice = require('../lib/orderInvoice');
const tailoring = require('../lib/tailoring');

const router = express.Router();

// 1.54.0: placing orders holds stock until the order is paid or released, so
// nobody may place orders without end to empty a store's shelves. Per network
// the number is high (a shared mobile network), per account lower.
const { createLimiter } = require('../lib/rateLimit');
const { clientIp } = require('../lib/adGuard');
const orderNetworkLimiter = createLimiter({ windowMs: 10 * 60 * 1000, max: 40 });
const orderAccountLimiter = createLimiter({ windowMs: 10 * 60 * 1000, max: 15 });

// Statuses an admin/vendor can set from the dashboards. Shown as:
// processing = Preparing, shipped = With delivery (see lib/orderStatus.js).
const SETTABLE_STATUSES = ['pending', 'paid', 'processing', 'shipped', 'delivered', 'completed', 'cancelled'];
// Fees an older app (no per-store `fulfillment`) pays once per order; Lavish
// keeps it. Newer apps send `fulfillment` and each store's own fee applies.
// Older apps (before pickup/delivery per store) send one shipping option.
// 1.38.0: no fast delivery any more (owner, 2026-12-20): "express" from an
// old app is charged as normal delivery.
const SHIPPING_FEES = { standard: 1.5, express: 1.5 };
const MAX_QTY_PER_LINE = 100;
const round3 = (n) => Math.round(n * 1000) / 1000;

const MAX_NOTE = 300;

// Per-store pickup/delivery saved on the order: { vendorId: { mode, fee, tax } }.
function fulfillmentOf(order) {
  const parsed = parseJson(order?.fulfillment, null);
  return parsed && typeof parsed === 'object' ? parsed : {};
}

function groupReceipts(items, order) {
  const receipts = {};
  const chosen = fulfillmentOf(order);
  items.forEach((item) => {
    if (!receipts[item.vendor_id]) {
      const f = chosen[item.vendor_id] || {};
      receipts[item.vendor_id] = {
        items: [], subtotal: 0, status: item.status,
        fulfillment: f.mode || 'delivery', deliveryFee: Number(f.fee) || 0, taxAmount: Number(f.tax) || 0,
        pickupAddress: f.pickupAddress || null, pickupHours: f.pickupHours || null,
      };
    }
    receipts[item.vendor_id].items.push(item);
    receipts[item.vendor_id].subtotal += item.line_total;
  });
  return receipts;
}

// Spread `amount` over lines by line total; sets `key` on each line.
function spread(lines, amount, key) {
  const total = lines.reduce((s, l) => s + l.lineTotal, 0);
  let left = round3(amount);
  lines.forEach((l, i) => {
    const share = i === lines.length - 1 ? left : round3(total ? (amount * l.lineTotal) / total : 0);
    l[key] = Math.max(0, share);
    left = round3(left - l[key]);
  });
}

// Internal money fields (commission, payout link) are only for admins/stores.
function customerItem({ commission_rate: _r, discount_share: _d, payout_id: _p, delivery_share: _ds, tax_share: _ts, service_fee: _sf, ...item }) {
  return item;
}

// 1.23.0: an order belongs only to the account that placed it. Guest orders
// are no longer matched by email: emails are not verified, so anyone could
// sign up with someone else's email and read their address and phone.
function ownsOrder(user, order) {
  if (!user || !order) return false;
  return !!order.user_id && order.user_id === user.id;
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
    const where = 'user_id = ?';
    const args = [user.id];
    totalRow = db.get(`SELECT COUNT(*) as count FROM orders WHERE ${where}`, args);
    orderRows = db.all(
      `SELECT * FROM orders WHERE ${where} ORDER BY datetime(created_at) DESC LIMIT ? OFFSET ?`,
      [...args, limit, offset],
    );
  }

  const ids = orderRows.map((o) => o.id);
  let items = [];
  if (ids.length) {
    items = db.all(`SELECT * FROM order_items WHERE order_id IN (${ids.map(() => '?').join(',')})`, ids).map(tailoring.withMeasurements);
  }
  const byOrder = {};
  items.forEach((item) => {
    (byOrder[item.order_id] = byOrder[item.order_id] || []).push(item);
  });
  const admin = user && user.role === 'admin';
  const formatted = orderRows.map((row) => {
    const rowItems = byOrder[row.id] || [];
    return {
      ...row, shipping_amount: row.shipping_fee, gift: giftOf(row), fulfillment: fulfillmentOf(row),
      vendorReceipts: groupReceipts(admin ? rowItems : rowItems.map(customerItem), row),
    };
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
  if (!orderNetworkLimiter.hit(clientIp(req)).allowed || (req.user && !orderAccountLimiter.hit(req.user.id).allowed)) {
    return res.status(429).json({ error: 'Too many orders in a short time. Please wait a few minutes.', code: 'TOO_MANY_ORDERS' });
  }
  const {
    items = [], shippingAddress = '', customerEmail = '', customerPhone = '', id: clientOrderId, couponCode,
    shippingOption = 'standard',
  } = req.body || {};
  // 1.34.0: the delivery spot on a map (optional), for the driver's page.
  const spot = req.body?.deliveryLocation;
  const deliveryLat = spot && typeof spot === 'object' ? v.number('deliveryLocation.lat', spot.lat, { min: -90, max: 90 }) : null;
  const deliveryLng = spot && typeof spot === 'object' ? v.number('deliveryLocation.lng', spot.lng, { min: -180, max: 180 }) : null;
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
  // Newer apps choose pickup or delivery per store: { "<vendorId>": "pickup" | "delivery" }.
  const rawFulfillment = req.body?.fulfillment;
  const perStore = rawFulfillment && typeof rawFulfillment === 'object' && !Array.isArray(rawFulfillment);
  if (!perStore && !Object.prototype.hasOwnProperty.call(SHIPPING_FEES, shippingOption)) {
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
    `SELECT id, name, vendor_id, price, stock_quantity, sold_out, sold_out_sizes, allow_notes, show_stock, sizes, colors, tailoring FROM products
      WHERE id IN (${productIds.map(() => '?').join(',')}) AND ${PUBLIC_PRODUCT_SQL}`,
    productIds,
  );
  if (rows.length !== productIds.length) {
    return res.status(400).json({ error: 'One or more products not found or no longer available' });
  }
  const productMap = Object.fromEntries(rows.map((r) => [r.id, r]));
  for (const item of items) {
    const product = productMap[item.productId];
    if (product.sold_out) return res.status(400).json({ error: `${product.name} is sold out` });
    if (item.size && !product.tailoring && parseJson(product.sold_out_sizes, []).includes(String(item.size))) {
      return res.status(400).json({ error: `${product.name} is sold out in size ${item.size}` });
    }
  }

  // A gift whose receiver picks: only worth it when a line left a size or colour open.
  if (gift?.recipientChooses) {
    const open = (json) => { try { return (JSON.parse(json || '[]') || []).length > 0; } catch (_e) { return false; } };
    gift.recipientChooses = items.some((i) => {
      const p = productMap[i.productId];
      return (!i.size && !tailoring.forProduct(p) && open(p.sizes)) || (!i.color && open(p.colors));
    });
  }

  // Total quantity per product across lines (same product, different size).
  const wanted = {};
  items.forEach((i) => { wanted[i.productId] = (wanted[i.productId] || 0) + Number(i.quantity || 1); });
  for (const [pid, qty] of Object.entries(wanted)) {
    const product = productMap[pid];
    if ((product.stock_quantity || 0) < qty) {
      // The number left is told only when the store shows it (owner, 2026-12-12).
      return res.status(400).json({
        error: product.show_stock && plans.requestAccess(req, product.vendor_id)?.features.show_stock !== false
          ? `Insufficient stock for product: ${product.name}. Available: ${product.stock_quantity || 0}`
          : `Not enough pieces of ${product.name} left`,
      });
    }
  }

  // 1.52.0: made-to-measure lines carry the customer's measurements, checked
  // against the store's smallest and largest, and cost the tailoring price more.
  const measured = new Map();
  for (const item of items) {
    const product = productMap[item.productId];
    const t = tailoring.forProduct(product);
    if (!t) continue;
    try {
      measured.set(item, { list: tailoring.readOrderLine(product, item.measurements), price: t.price });
    } catch (err) {
      return res.status(400).json({ error: err.message, code: 'MEASUREMENTS_NEEDED', productId: product.id });
    }
  }

  const vendorReceipts = {};
  items.forEach((item) => {
    const product = productMap[item.productId];
    const quantity = Number(item.quantity || 1);
    const made = measured.get(item);
    const lineTotal = round3((product.price + (made ? made.price : 0)) * quantity);
    vendorReceipts[product.vendor_id] = vendorReceipts[product.vendor_id] || { subtotal: 0, items: [] };
    vendorReceipts[product.vendor_id].subtotal += lineTotal;
    // The customer's request for the store ("length 56"), only where the store allows notes.
    const notesOn = product.allow_notes && plans.requestAccess(req, product.vendor_id)?.features.customer_notes !== false;
    const note = notesOn ? v.text('note', item.note, MAX_NOTE) : null;
    vendorReceipts[product.vendor_id].items.push({
      productId: item.productId, color: item.color, size: made ? null : item.size, note, quantity, vendorId: product.vendor_id, lineTotal,
      measurements: made ? made.list : null, tailoringPrice: made ? made.price : 0,
    });
  });
  const subtotal = Object.values(vendorReceipts).reduce((sum, r) => sum + r.subtotal, 0);

  // Coupons (1.32.0 rules in lib/coupons): start and end time, one store or
  // some products, returning customers, use limits. A code that does not
  // apply is ignored (as before) rather than failing the order.
  let discountAmount = 0;
  let appliedCoupon = null;
  let couponLines = null;
  if (couponCode && coupons.moreThanOneCode(couponCode)) {
    return res.status(400).json({ error: coupons.ONE_CODE_MESSAGE, code: 'ONE_CODE_ONLY' });
  }
  if (couponCode) {
    const coupon = db.get('SELECT * FROM coupons WHERE code = ?', [String(couponCode).trim().toUpperCase()]);
    const lines = Object.values(vendorReceipts).flatMap((r) => r.items);
    const result = coupons.evaluate(db, coupon, {
      lines,
      subtotal,
      userId: req.user?.role === 'customer' ? req.user.id : null,
      email: customerEmail || null,
    });
    if (result.ok && result.discount > 0) {
      discountAmount = result.discount;
      appliedCoupon = coupon.code;
      // A store's code is paid by the store, on the lines it covers; a Lavish
      // code (all stores or chosen stores) is paid by Lavish (1.50.0).
      if (result.storePays && Array.isArray(result.lines)) couponLines = result.lines;
    }
  }

  // Freeze each store's commission % now, and give a store coupon's discount
  // to that store's lines (a Lavish-wide coupon is paid by Lavish).
  const rateFor = currentRates(db);
  Object.entries(vendorReceipts).forEach(([vId, receipt]) => {
    receipt.items.forEach((it) => { it.commissionRate = rateFor(vId); it.discountShare = 0; it.deliveryShare = 0; it.taxShare = 0; it.serviceFee = 0; });
  });
  if (couponLines && couponLines.length && discountAmount > 0) {
    allocateDiscount(couponLines, discountAmount);
  }

  // 1.36.0: a ready loyalty card (lib/loyalty). Not with a discount code: the
  // reward is kept for the next order. A store card is paid by that store
  // (on its lines); the Lavish card is paid by Lavish, like a Lavish code.
  // The app can send `useLoyalty: false` to keep the reward for later.
  let loyaltyReward = null;
  if (discountAmount === 0 && req.user?.role === 'customer' && req.body?.useLoyalty !== false) {
    const subtotals = Object.fromEntries(Object.entries(vendorReceipts).map(([vId, r]) => [vId, r.subtotal]));
    loyaltyReward = loyalty.rewardFor(db, req.user.id, subtotals);
    if (loyaltyReward) {
      discountAmount = loyaltyReward.amount;
      if (loyaltyReward.kind === 'store') allocateDiscount(vendorReceipts[loyaltyReward.vendorId].items, discountAmount);
    }
  }

  // Pickup or delivery and tax, per store. Tax only for stores the admin
  // turned it on for (no more fixed 5%). A store's own delivery fee and its
  // tax go to that store; an older app's single flat fee stays with Lavish.
  const fulfillment = {};
  const allPrices = prices.loadPrices(db);
  const vendorRows = Object.fromEntries(db.all(
    `SELECT * FROM vendors WHERE id IN (${Object.keys(vendorReceipts).map(() => '?').join(',')})`,
    Object.keys(vendorReceipts),
  ).map((r) => [r.id, r]));
  for (const [vId, receipt] of Object.entries(vendorReceipts)) {
    const store = vendorRows[vId] || {};
    const offersDelivery = store.offers_delivery == null ? true : !!store.offers_delivery;
    const offersPickup = !!store.offers_pickup;
    let mode = 'delivery';
    let fee = 0;
    if (perStore) {
      mode = rawFulfillment[vId] == null ? (offersDelivery ? 'delivery' : 'pickup') : String(rawFulfillment[vId]);
      if (!['pickup', 'delivery'].includes(mode)) {
        return res.status(400).json({ error: 'fulfillment must be "pickup" or "delivery"', field: 'fulfillment' });
      }
      if ((mode === 'pickup' && !offersPickup) || (mode === 'delivery' && !offersDelivery)) {
        return res.status(400).json({ error: `${store.name || 'This store'} does not offer ${mode}`, field: 'fulfillment', vendorId: vId });
      }
      if (mode === 'delivery') {
        const freeOver = store.free_delivery_over == null ? null : Number(store.free_delivery_over);
        fee = freeOver != null && receipt.subtotal >= freeOver ? 0 : round3(store.delivery_fee ?? DEFAULT_DELIVERY_FEE);
      }
    }
    const storeDiscount = receipt.items.reduce((s, it) => s + (it.discountShare || 0), 0);
    const taxRate = store.tax_enabled ? Number(store.tax_rate) || 0 : 0;
    const tax = round3(Math.max(0, receipt.subtotal - storeDiscount) * taxRate / 100);
    if (fee > 0) spread(receipt.items, fee, 'deliveryShare');
    if (tax > 0) spread(receipt.items, tax, 'taxShare');
    // 1.35.0: Lavish services the store has (delivery only on delivery
    // orders). Their price is taken from the store's weekly payment.
    const lavish = subs.activeServices(store, allPrices).filter((s) => s !== 'delivery' || mode === 'delivery');
    // 1.41.0: a store may have its own service prices (lib/fees).
    const serviceFee = prices.round3(lavish.reduce((sum, s) => sum + fees.servicePrice(db, store, s, { prices: allPrices }), 0));
    if (serviceFee > 0) spread(receipt.items, serviceFee, 'serviceFee');
    receipt.fulfillment = mode;
    receipt.deliveryFee = fee;
    receipt.taxAmount = tax;
    fulfillment[vId] = {
      mode, fee, tax, taxRate,
      ...(lavish.length ? { lavish } : {}),
      ...(mode === 'pickup' ? { pickupAddress: store.pickup_address || null, pickupHours: store.pickup_hours || null } : {}),
    };
  }

  // 1.38.0: the receiver types the address only when something is delivered
  // (all pickup = nothing to type). The buyer's address box was hidden.
  if (gift?.recipientAddress && !Object.values(fulfillment).some((f) => f.mode === 'delivery')) {
    gift.recipientAddress = false;
  }
  const addressByRecipient = Boolean(gift?.recipientAddress);

  // Server-authoritative totals: subtotal - discount, then tax + delivery.
  const discountedSubtotal = round3(subtotal - discountAmount);
  const taxAmount = round3(Object.values(fulfillment).reduce((s, f) => s + f.tax, 0));
  const shippingFee = perStore
    ? round3(Object.values(fulfillment).reduce((s, f) => s + f.fee, 0))
    : SHIPPING_FEES[shippingOption];
  // 1.35.0: the gift service fee (admin page "Prices"); Lavish keeps it.
  const giftFee = gift ? allPrices.giftFee : 0;
  const total = round3(discountedSubtotal + taxAmount + shippingFee + giftFee);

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
                             gift_hide_prices, gift_lang, gift_token, fulfillment, gift_recipient_chooses, delivery_lat, delivery_lng, gift_fee,
                             loyalty_kind, loyalty_vendor_id, loyalty_discount, gift_recipient_address, gift_anonymous)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [orderId, email, customerPhone || user?.phone || '', addressByRecipient ? '' : String(shippingAddress || ''), total, 'initiated', 'pending',
          now, appliedCoupon, discountAmount, shippingFee, taxAmount, perStore ? 'per_store' : shippingOption, user?.id || null,
          gift ? 1 : 0, gift?.recipientName || null, gift?.recipientPhone || null, gift?.senderName || null,
          gift?.message || null, gift ? (gift.hidePrices ? 1 : 0) : 1, gift?.lang || null, gift?.token || null,
          JSON.stringify(fulfillment), gift?.recipientChooses ? 1 : 0,
          !addressByRecipient && deliveryLat != null && deliveryLng != null ? deliveryLat : null,
          !addressByRecipient && deliveryLat != null && deliveryLng != null ? deliveryLng : null, giftFee,
          loyaltyReward?.kind || null, loyaltyReward?.vendorId || null, loyaltyReward?.amount || 0,
          addressByRecipient ? 1 : 0, gift?.anonymous ? 1 : 0],
      );
      Object.values(vendorReceipts).forEach((receipt) => {
        receipt.items.forEach((it) => {
          exec(
            `INSERT INTO order_items (order_id, product_id, quantity, color, size, line_total, status, vendor_id,
                                      commission_rate, discount_share, note, delivery_share, tax_share, service_fee,
                                      measurements, tailoring_price)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [orderId, it.productId, it.quantity, it.color || null, it.size || null, it.lineTotal, 'pending', it.vendorId,
              it.commissionRate, it.discountShare || 0, it.note || null, it.deliveryShare || 0, it.taxShare || 0, it.serviceFee || 0,
              it.measurements ? JSON.stringify(it.measurements) : null, it.tailoringPrice || 0],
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
      shippingAddress: addressByRecipient ? '' : shippingAddress,
      total,
      discountAmount,
      taxAmount,
      shippingFee,
      shippingAmount: shippingFee,
      giftFee,
      shippingOption: perStore ? 'per_store' : shippingOption,
      fulfillment,
      couponCode: appliedCoupon,
      loyaltyReward: loyaltyReward
        ? { kind: loyaltyReward.kind, vendorId: loyaltyReward.vendorId, percent: loyaltyReward.percent, amount: loyaltyReward.amount }
        : null,
      gift: gift ? giftOf({
        is_gift: 1,
        gift_recipient_name: gift.recipientName,
        gift_recipient_phone: gift.recipientPhone,
        gift_sender_name: gift.senderName,
        gift_message: gift.message,
        gift_hide_prices: gift.hidePrices ? 1 : 0,
        gift_token: gift.token,
        gift_recipient_chooses: gift.recipientChooses ? 1 : 0,
        gift_recipient_address: addressByRecipient ? 1 : 0,
        gift_anonymous: gift.anonymous ? 1 : 0,
      }) : null,
      paymentStatus: 'initiated',
      status: 'pending',
      createdAt: now,
      // Commission is internal: the customer only gets items and subtotals.
      vendorReceipts: Object.fromEntries(Object.entries(vendorReceipts).map(([vId, r]) => [vId, {
        subtotal: r.subtotal,
        fulfillment: r.fulfillment,
        deliveryFee: r.deliveryFee,
        taxAmount: r.taxAmount,
        items: r.items.map(({ commissionRate: _r, discountShare: _s, deliveryShare: _ds, taxShare: _ts, serviceFee: _sf, ...it }) => it),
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
  const rows = db.all(`SELECT ${PRODUCT_COLUMNS} FROM products ${whereSql} ORDER BY rowid DESC LIMIT ? OFFSET ?`, [...args, limit, offset]);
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
// 1.37.0: each item's latest problem, and (for the customer) whether a
// problem can be reported now and with which reasons.
function withProblems(db, order, items, { forCustomer = false } = {}) {
  const rows = db.all('SELECT * FROM order_problems WHERE order_id = ? ORDER BY created_at ASC', [order.id]);
  const latest = {};
  rows.forEach((r) => { latest[Number(r.item_id)] = r; });
  return items.map((it) => {
    const p = latest[Number(it.id)];
    const out = { ...it, problem: p ? problems.serialize(p, {}, { forCustomer }) : null };
    if (forCustomer) {
      const can = problems.canReport(db, order, it);
      out.report = can.ok ? { ok: true, reasons: can.reasons, until: can.until } : { ok: false, why: can.why, until: can.until || null };
    }
    return out;
  });
}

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
/**
 * 1.44.0: the customer's invoice as a PDF. Opened by the customer (signed in),
 * an admin, or anyone with the secret `key` from the WhatsApp message.
 * Only for paid orders.
 */
router.get('/:id/invoice.pdf', optionalAuth, v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const order = db.get('SELECT * FROM orders WHERE id = ?', [req.params.id]);
  // A store's copy (?store=<vendorId>): its own key, or the store signed in.
  const store = req.query.store ? String(req.query.store) : null;
  const storeSignedIn = store && req.user?.role === 'vendor' && req.user.vendorId === store;
  const allowed = order && (store
    ? (isAdmin(req) || storeSignedIn || orderInvoice.keyMatches(order.id, req.query.key, store))
    : (isAdmin(req) || ownsOrder(req.user, order) || orderInvoice.keyMatches(order.id, req.query.key)));
  if (!allowed) return res.status(404).json({ error: 'Not found' });
  if (store && !db.get('SELECT 1 FROM order_items WHERE order_id = ? AND vendor_id = ?', [order.id, store])) {
    return res.status(404).json({ error: 'Not found' });
  }
  if (order.payment_status !== 'paid') return res.status(409).json({ error: 'The order is not paid yet', code: 'INVOICE_NOT_PAID' });
  const pdf = await orderInvoice.buildOrderInvoice(db, order, { vendorId: store });
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `inline; filename="${orderInvoice.invoiceFileName(order.id, store)}"`);
  res.set('Cache-Control', 'private, max-age=300');
  return res.send(pdf);
}));

router.get('/:id', optionalAuth, v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const orderRow = db.get('SELECT * FROM orders WHERE id = ?', [req.params.id]);
  if (!orderRow) return res.status(404).json({ error: 'Not found' });
  let items = db.all('SELECT * FROM order_items WHERE order_id = ?', [orderRow.id]).map(tailoring.withMeasurements);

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
        ...orderRow, shipping_amount: orderRow.shipping_fee, gift: giftOf(orderRow), fulfillment: fulfillmentOf(orderRow), items: withProblems(db, orderRow, items), vendorReceipts: groupReceipts(items, orderRow), split: orderSplit(db, orderRow, items), timeline: timeline(db, orderRow.id),
        shipments: shipments.forOrder(db, orderRow.id).map((s) => shipments.serialize(db, s, { view: 'store', req })),
      },
    });
  }
  if (vendorView && !ownsOrder(user, orderRow)) {
    items = items.filter((i) => i.vendor_id === user.vendorId);
    const split = orderSplit(db, orderRow, items, { forVendorId: user.vendorId });
    // A store only sees its own part: never the customer's full total or other stores.
    // A gift's private link stays with the buyer.
    const { total, discount_amount: _d, tax_amount: _t, shipping_fee: _s, coupon_code: _c, gift_token: _g, fulfillment: _f, gift_fee: _gf, ...own } = orderRow;
    const mine = fulfillmentOf(orderRow)[user.vendorId];
    return res.json({ order: { ...own, gift: giftOf(orderRow, { withToken: false }), fulfillment: mine ? { [user.vendorId]: mine } : {}, items: withProblems(db, orderRow, items), vendorReceipts: groupReceipts(items, orderRow), split, timeline: timeline(db, orderRow.id, user.vendorId), shipments: shipments.forOrder(db, orderRow.id, user.vendorId).map((s) => shipments.serialize(db, s, { view: 'store', req })) } });
  }
  items = withProblems(db, orderRow, items.map(customerItem), { forCustomer: true });
  // The customer never gets the driver links, only the delivery itself.
  const customerShipments = shipments.forOrder(db, orderRow.id)
    .filter((s) => s.status !== 'cancelled')
    .map((s) => shipments.serialize(db, s, { view: 'customer', req }));
  res.json({ order: { ...orderRow, shipping_amount: orderRow.shipping_fee, gift: giftOf(orderRow), fulfillment: fulfillmentOf(orderRow), items, vendorReceipts: groupReceipts(items, orderRow), timeline: timeline(db, orderRow.id), shipments: customerShipments } });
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
  // 1.33.0: the gift's receiver has not picked size and colour yet.
  if (isVendor && waitingForChoice(orderRow) && status !== 'cancelled') {
    return res.status(400).json({
      error: 'Wait: the gift receiver has not chosen the size and colour yet. You will get a notification when they do.',
      code: 'GIFT_WAITING_FOR_CHOICE',
    });
  }
  // 1.38.0: nor typed where to deliver it.
  if (isVendor && waitingForAddress(orderRow) && status !== 'cancelled') {
    return res.status(400).json({
      error: 'Wait: the gift receiver has not added the delivery address yet. You will get a notification when they do.',
      code: 'GIFT_WAITING_FOR_ADDRESS',
    });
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
  const items = db.all('SELECT * FROM order_items WHERE order_id = ?', [orderRow.id]).map(tailoring.withMeasurements);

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
module.exports._limiters = { orderNetworkLimiter, orderAccountLimiter };
