// Delivery tracking (1.34.0) for stores, the admin and customers.
//
// Store / admin (dashboard):
//   GET    /api/shipments                list (admin: all; store: its own) + numbers for admin
//   POST   /api/shipments                make a delivery link for a store's parcel {orderId, companyId|companyName|own, needCode}
//   GET    /api/shipments/:id            one parcel with its history
//   PATCH  /api/shipments/:id            update the step or driver details (store does it instead of the driver)
//   POST   /api/shipments/:id/link       new link (the old one stops working)
//   POST   /api/shipments/:id/stop-link  the link stops working, nothing else changes
//   POST   /api/shipments/:id/cancel     stop the delivery
// Customer (app; never through a link, owner 2026-12-16):
//   GET    /api/shipments/:id/track      live view for the order page (map, time, code)
//   PATCH  /api/shipments/:id/customer   change the delivery time or leave a note for the driver
//
// Delivery companies (store's own + shared by the admin):
//   GET/POST /api/delivery-companies, PATCH/DELETE /api/delivery-companies/:id
const express = require('express');
const { v4: uuid } = require('uuid');
const { requireAuth, isAdmin } = require('../middleware/auth');
const v = require('../lib/validate');
const sh = require('../lib/shipments');
const notify = require('../services/notify');
const { parseJson } = require('../lib/serialize');
const { overallStatus } = require('../lib/orderStatus');

const router = express.Router();
const companies = express.Router();
const logError = (what) => (e) => console.error(`${what} failed:`, e?.message || e);

const shortId = (id) => String(id || '').slice(0, 8).toUpperCase();

/** A parcel the signed-in store or admin may see, or a 404. */
function loadForStaff(req) {
  const db = req.app.locals.db;
  const s = db.get('SELECT * FROM shipments WHERE id = ?', [req.params.id]);
  if (!s) throw v.httpError(404, 'Not found');
  if (!isAdmin(req) && s.vendor_id !== req.user.vendorId) throw v.httpError(404, 'Not found');
  return s;
}

/** Extra columns for the dashboard lists: order number, store, customer. */
function withContext(db, s, req) {
  const order = db.get('SELECT * FROM orders WHERE id = ?', [s.order_id]) || {};
  const vendor = db.get('SELECT name, logo_url FROM vendors WHERE id = ?', [s.vendor_id]) || {};
  const receiver = sh.receiverOf(db, order);
  return {
    ...sh.serialize(db, s, { view: 'store', req }),
    orderRef: shortId(s.order_id),
    storeName: vendor.name || null,
    customerName: receiver.name || null,
    customerPhone: receiver.phone || null,
    address: order.shipping_address || null,
    isGift: Boolean(order.is_gift),
    code: isAdmin(req) ? s.code : undefined,
  };
}

const staffName = (req) => req.user.name || req.user.email || null;

function afterStep(db, result, who) {
  notify.deliveryStep(db, { order: result.order, shipment: result.shipment, step: result.shipment.status, linesChanged: result.linesChanged, who })
    .catch(logError('Delivery notification'));
}

router.get('/', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const where = [];
  const args = [];
  if (!isAdmin(req)) {
    where.push('vendor_id = ?');
    args.push(req.user.vendorId);
  }
  const filter = String(req.query.status || 'open');
  if (filter === 'open' || filter === 'late') {
    where.push(`status IN (${sh.OPEN_STEPS.map(() => '?').join(',')})`);
    args.push(...sh.OPEN_STEPS);
  } else if (sh.STEPS.includes(filter)) {
    where.push('status = ?');
    args.push(filter);
  } else if (filter !== 'all') {
    v.oneOf('status', filter, ['open', 'late', 'all', ...sh.STEPS]);
  }
  if (req.query.orderId) {
    where.push('order_id = ?');
    args.push(String(req.query.orderId));
  }
  const limit = Math.min(Number(req.query.limit) || 100, 300);
  const rows = db.all(
    `SELECT * FROM shipments ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY updated_at DESC LIMIT ?`,
    [...args, limit],
  );
  const now = Date.now();
  let list = rows.map((s) => withContext(db, s, req));
  if (filter === 'late') list = list.filter((s) => s.late);
  const q = String(req.query.q || '').trim().toLowerCase();
  if (q) {
    list = list.filter((s) => [s.orderRef, s.orderId, s.storeName, s.customerName, s.driverName, s.companyName]
      .some((f) => f && String(f).toLowerCase().includes(q)));
  }
  // Late ones first, then couldn't-deliver, then the newest.
  const rank = (s) => (s.late ? 0 : s.status === 'failed' ? 1 : 2);
  list.sort((a, b) => rank(a) - rank(b));
  res.json({
    shipments: list,
    stats: isAdmin(req) ? sh.stats(db, now) : undefined,
    companies: isAdmin(req) ? sh.companyStats(db, now) : undefined,
  });
}));

router.post('/', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const body = req.body || {};
  const order = body.orderId ? db.get('SELECT * FROM orders WHERE id = ?', [String(body.orderId)]) : null;
  if (!order) throw v.httpError(404, 'Order not found');
  const vendorId = isAdmin(req) ? String(body.vendorId || '') : req.user.vendorId;
  const lines = db.all('SELECT status FROM order_items WHERE order_id = ? AND vendor_id = ?', [order.id, vendorId]);
  if (!lines.length) throw v.httpError(404, 'This store has nothing in this order');
  if (order.payment_status !== 'paid') throw v.httpError(400, 'This order is not paid yet, so it cannot be sent.', 'NOT_PAID');
  if (lines.every((l) => ['cancelled', 'refunded'].includes(l.status))) throw v.httpError(400, 'This order was cancelled', 'CANCELLED');
  const mode = (parseJson(order.fulfillment, {}) || {})[vendorId]?.mode;
  if (mode === 'pickup') throw v.httpError(400, 'The customer picks this order up at the store, so it needs no delivery link.', 'PICKUP');
  if (sh.activeFor(db, order.id, vendorId)) {
    throw v.httpError(409, 'This parcel already has a delivery link. Make a new link from it instead.', 'HAS_LINK');
  }

  let companyId = null;
  let companyName = v.text('companyName', body.companyName, 60);
  if (body.companyId) {
    const c = db.get('SELECT * FROM delivery_companies WHERE id = ? AND (vendor_id IS NULL OR vendor_id = ?)', [String(body.companyId), vendorId]);
    if (!c) throw new v.ValidationError('companyId', 'Unknown delivery company');
    companyId = c.id;
    companyName = c.name;
  }
  if (body.own === true) companyName = null;
  const needCode = body.needCode === undefined
    ? Boolean(db.get('SELECT delivery_code_on FROM vendors WHERE id = ?', [vendorId])?.delivery_code_on)
    : body.needCode === true;
  // The store's choice becomes its default for the next link.
  if (body.needCode !== undefined && !isAdmin(req)) db.run('UPDATE vendors SET delivery_code_on = ? WHERE id = ?', [needCode ? 1 : 0, vendorId]);

  const s = sh.create(db, {
    order, vendorId, companyId, companyName,
    driverName: v.text('driverName', body.driverName, 60),
    driverPhone: v.phone('driverPhone', body.driverPhone),
    needCode, byRole: req.user.role, byName: staffName(req),
  });
  // A ready parcel is at least "Preparing" for the customer.
  if (lines.some((l) => ['pending', 'paid'].includes(l.status))) {
    const now = new Date().toISOString();
    db.transaction((exec) => {
      exec("UPDATE order_items SET status = 'processing', status_updated_at = ? WHERE order_id = ? AND vendor_id = ? AND status IN ('pending', 'paid')",
        [now, order.id, vendorId]);
      exec('UPDATE orders SET status = ? WHERE id = ?', [overallStatus(db.all('SELECT status FROM order_items WHERE order_id = ?', [order.id])), order.id]);
      exec('INSERT INTO order_status_history (order_id, vendor_id, status, note, by_role, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [order.id, vendorId, 'processing', 'Ready for delivery', req.user.role, now]);
    });
    notify.orderStepChanged(db, { order: db.get('SELECT * FROM orders WHERE id = ?', [order.id]), vendorId, status: 'processing', note: null })
      .catch(logError('Status notification'));
  }
  res.status(201).json({ shipment: withContext(db, s, req) });
}));

router.get('/:id', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  res.json({ shipment: withContext(db, loadForStaff(req), req) });
}));

router.patch('/:id', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const s = loadForStaff(req);
  const body = req.body || {};
  if (s.status === 'cancelled') throw v.httpError(409, 'This delivery was stopped', 'CANCELLED');
  if (body.status) {
    const result = sh.setStep(db, s, body.status, { who: req.user.role === 'admin' ? 'admin' : 'vendor', byName: staffName(req), body });
    afterStep(db, result, req.user.role);
    return res.json({ shipment: withContext(db, result.shipment, req) });
  }
  const fields = { ...sh.parseDriver(body), ...sh.parseEta(body) };
  if (body.needCode !== undefined) fields.need_code = body.needCode === true ? 1 : 0;
  if (Object.keys(fields).length) sh.updateRow(db, s.id, { ...fields, updated_at: new Date().toISOString() });
  res.json({ shipment: withContext(db, db.get('SELECT * FROM shipments WHERE id = ?', [s.id]), req) });
}));

router.post('/:id/link', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const s = loadForStaff(req);
  if (!sh.isOpen(s)) throw v.httpError(409, 'This delivery is finished', 'DELIVERY_FINISHED');
  const now = new Date().toISOString();
  sh.updateRow(db, s.id, { token: sh.newToken(), updated_at: now, live_on: 0, last_lat: null, last_lng: null, last_at: null });
  sh.addEvent(db, s.id, s.status, { note: 'New link made; the old link stopped working', byRole: req.user.role, byName: staffName(req), at: now });
  res.json({ shipment: withContext(db, db.get('SELECT * FROM shipments WHERE id = ?', [s.id]), req) });
}));

router.post('/:id/stop-link', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const s = loadForStaff(req);
  const now = new Date().toISOString();
  sh.updateRow(db, s.id, { token: null, updated_at: now, live_on: 0, last_lat: null, last_lng: null, last_at: null });
  sh.addEvent(db, s.id, s.status, { note: 'Link stopped', byRole: req.user.role, byName: staffName(req), at: now });
  res.json({ shipment: withContext(db, db.get('SELECT * FROM shipments WHERE id = ?', [s.id]), req) });
}));

router.post('/:id/cancel', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const s = loadForStaff(req);
  if (s.status === 'delivered') throw v.httpError(409, 'This parcel was already delivered', 'DELIVERED');
  const now = new Date().toISOString();
  sh.updateRow(db, s.id, {
    status: 'cancelled', token: null, ends_at: now, updated_at: now, live_on: 0, last_lat: null, last_lng: null, last_at: null,
  });
  sh.addEvent(db, s.id, 'cancelled', { note: v.text('note', req.body?.note, 200), byRole: req.user.role, byName: staffName(req), at: now });
  res.json({ shipment: withContext(db, db.get('SELECT * FROM shipments WHERE id = ?', [s.id]), req) });
}));

// ---------- customer (in the app) ----------

function loadForCustomer(req) {
  const db = req.app.locals.db;
  const s = db.get('SELECT * FROM shipments WHERE id = ?', [req.params.id]);
  const order = s ? db.get('SELECT user_id FROM orders WHERE id = ?', [s.order_id]) : null;
  if (!s || !order || !order.user_id || order.user_id !== req.user.id) throw v.httpError(404, 'Not found');
  return s;
}

router.get('/:id/track', requireAuth(['customer']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  res.set('Cache-Control', 'no-store');
  res.json({ shipment: sh.serialize(db, loadForCustomer(req), { view: 'customer', req }) });
}));

router.patch('/:id/customer', requireAuth(['customer']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const s = loadForCustomer(req);
  if (!sh.isOpen(s)) throw v.httpError(409, 'This delivery is finished', 'DELIVERY_FINISHED');
  const body = req.body || {};
  const fields = { ...sh.parseEta(body) };
  if (body.note !== undefined) fields.customer_note = v.text('note', body.note, 200);
  if (!Object.keys(fields).length) throw new v.ValidationError('etaFrom', 'Send a new time or a note');
  const now = new Date().toISOString();
  sh.updateRow(db, s.id, { ...fields, updated_at: now });
  const updated = db.get('SELECT * FROM shipments WHERE id = ?', [s.id]);
  const parts = [];
  if (fields.eta_to) parts.push(`Customer changed the time: ${sh.etaText(updated, 'en')}`);
  if (fields.customer_note !== undefined) parts.push(fields.customer_note ? `Note: ${fields.customer_note}` : 'Note removed');
  sh.addEvent(db, s.id, s.status, { note: parts.join(' · '), byRole: 'customer', byName: req.user.name || null, at: now });
  notify.create(db, {
    audience: 'vendor', vendorId: s.vendor_id, type: 'store_delivery_update',
    title: { en: `Delivery #${shortId(s.order_id)}: customer update`, ar: `التوصيل #${shortId(s.order_id)}: تحديث من العميل` },
    body: { en: parts.join(' · '), ar: [fields.eta_to ? sh.etaText(updated, 'ar') : null, fields.customer_note ? `ملاحظة: ${fields.customer_note}` : null].filter(Boolean).join(' · ') },
    data: { orderId: s.order_id, shipmentId: s.id },
  });
  res.json({ shipment: sh.serialize(db, updated, { view: 'customer', req }) });
}));

// ---------- delivery companies ----------

function companyOut(c) {
  return { id: c.id, name: c.name, phone: c.phone || null, whatsapp: c.whatsapp || null, shared: !c.vendor_id, vendorId: c.vendor_id || null };
}

function parseCompany(body) {
  const name = v.text('name', body?.name, 60);
  if (!name) throw new v.ValidationError('name', 'Please write the company name');
  return { name, phone: v.phone('phone', body?.phone), whatsapp: v.phone('whatsapp', body?.whatsapp) };
}

companies.get('/', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  if (isAdmin(req)) {
    const rows = db.all('SELECT * FROM delivery_companies WHERE vendor_id IS NULL ORDER BY name');
    return res.json({ companies: rows.map(companyOut), stats: sh.companyStats(db) });
  }
  const rows = db.all('SELECT * FROM delivery_companies WHERE vendor_id = ? OR vendor_id IS NULL ORDER BY vendor_id IS NULL, name', [req.user.vendorId]);
  const vendor = db.get('SELECT delivery_code_on FROM vendors WHERE id = ?', [req.user.vendorId]) || {};
  res.json({ companies: rows.map(companyOut), needCodeDefault: Boolean(vendor.delivery_code_on) });
}));

companies.post('/', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const c = parseCompany(req.body);
  const vendorId = isAdmin(req) ? null : req.user.vendorId;
  const count = db.get(`SELECT COUNT(*) AS n FROM delivery_companies WHERE ${vendorId ? 'vendor_id = ?' : 'vendor_id IS NULL'}`, vendorId ? [vendorId] : [])?.n || 0;
  if (count >= 30) throw v.httpError(400, 'You can save up to 30 delivery companies', 'TOO_MANY');
  const id = uuid();
  db.run('INSERT INTO delivery_companies (id, vendor_id, name, phone, whatsapp, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [id, vendorId, c.name, c.phone, c.whatsapp, new Date().toISOString()]);
  res.status(201).json({ company: companyOut(db.get('SELECT * FROM delivery_companies WHERE id = ?', [id])) });
}));

function ownCompany(req) {
  const db = req.app.locals.db;
  const c = db.get('SELECT * FROM delivery_companies WHERE id = ?', [req.params.id]);
  // Stores change only their own; the admin changes the shared ones.
  if (!c || (isAdmin(req) ? c.vendor_id : c.vendor_id !== req.user.vendorId)) throw v.httpError(404, 'Not found');
  return c;
}

companies.patch('/:id', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const c = ownCompany(req);
  const next = parseCompany({ ...companyOut(c), ...(req.body || {}) });
  db.run('UPDATE delivery_companies SET name = ?, phone = ?, whatsapp = ? WHERE id = ?', [next.name, next.phone, next.whatsapp, c.id]);
  res.json({ company: companyOut(db.get('SELECT * FROM delivery_companies WHERE id = ?', [c.id])) });
}));

companies.delete('/:id', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const c = ownCompany(req);
  db.run('DELETE FROM delivery_companies WHERE id = ?', [c.id]);
  res.json({ ok: true });
}));

module.exports = router;
module.exports.companies = companies;
