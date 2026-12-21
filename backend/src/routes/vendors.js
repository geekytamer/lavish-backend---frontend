const express = require('express');
const { passwordProblem } = require('../lib/passwords');
const { v4: uuid } = require('uuid');
const bcrypt = require('bcryptjs');
const { Resend } = require('resend');
const config = require('../config');
const { requireAuth, optionalAuth, isAdmin, ownsVendor } = require('../middleware/auth');
const { serializeVendor, serializeProduct } = require('../lib/serialize');
const { escapeHtml } = require('../lib/html');
const { vendorStats } = require('../lib/stats');
const { toRelative } = require('../lib/url');
const v = require('../lib/validate');
const { giftOf } = require('../lib/gift');
const { PRODUCT_COLUMNS, ACTIVE_VENDOR_SQL } = require('../lib/catalog');
const follows = require('../lib/follows');
const { withBannerUrls } = require('../lib/homeBlocks');
const storePage = require('../lib/storePage');
const plans = require('../lib/plans');

// 1.32.0: the admin chooses a store's plan and its own exceptions.
function planInput(db, body, existing) {
  try {
    return plans.pickPlanInput(db, body, existing);
  } catch (err) {
    throw new v.ValidationError(err.field || 'plan', err.message);
  }
}

const router = express.Router();
const resend = new Resend(config.resendApiKey);

const VENDOR_STATUSES = ['pending', 'active', 'suspended'];
const away = require('../lib/away');

// Optional merchant profile fields: key -> validator. A key present in the body
// is set (""/null clears it); an absent key is left unchanged.
const PROFILE_FIELDS = {
  contact_number: (val) => v.phone('contact_number', val),
  phone: (val) => v.phone('phone', val),
  email: (val) => v.email('email', val),
  instagram: (val) => v.instagram('instagram', val),
  location_text: (val) => v.text('location_text', val, 300),
  latitude: (val) => v.number('latitude', val, { min: -90, max: 90 }),
  longitude: (val) => v.number('longitude', val, { min: -180, max: 180 }),
};

function pickProfileFields(body) {
  const out = {};
  Object.entries(PROFILE_FIELDS).forEach(([key, validate]) => {
    if (Object.prototype.hasOwnProperty.call(body, key)) out[key] = validate(body[key]);
  });
  return out;
}

// Pickup / delivery (store or admin) and tax (admin only). Accepts the app's
// shape `fulfillment: { pickup, delivery, deliveryFee, freeDeliveryOver,
// deliveryEta, pickupAddress, pickupHours }` and `taxEnabled`, `taxRate`.
const bool01 = (field, val) => {
  if (val === true || val === 1 || val === '1' || val === 'true') return 1;
  if (val === false || val === 0 || val === '0' || val === 'false') return 0;
  throw new v.ValidationError(field, `${field} must be true or false`);
};
const money = (field, val) => (v.isBlank(val) ? null : v.number(field, val, { min: 0, max: 1000 }));
const FULFILLMENT_FIELDS = {
  delivery: ['offers_delivery', (val) => bool01('delivery', val)],
  pickup: ['offers_pickup', (val) => bool01('pickup', val)],
  deliveryFee: ['delivery_fee', (val) => money('deliveryFee', val)],
  freeDeliveryOver: ['free_delivery_over', (val) => money('freeDeliveryOver', val)],
  deliveryEta: ['delivery_eta', (val) => v.text('deliveryEta', val, 60)],
  pickupAddress: ['pickup_address', (val) => v.text('pickupAddress', val, 300)],
  pickupHours: ['pickup_hours', (val) => v.text('pickupHours', val, 120)],
};

function pickFulfillment(body, existing, { admin }) {
  const out = {};
  const f = body.fulfillment && typeof body.fulfillment === 'object' ? body.fulfillment : {};
  Object.entries(FULFILLMENT_FIELDS).forEach(([key, [column, validate]]) => {
    if (Object.prototype.hasOwnProperty.call(f, key)) out[column] = validate(f[key]);
  });
  const delivery = out.offers_delivery ?? (existing ? (existing.offers_delivery ?? 1) : 1);
  const pickup = out.offers_pickup ?? (existing ? (existing.offers_pickup ?? 0) : 0);
  if (!delivery && !pickup) throw new v.ValidationError('fulfillment', 'Choose delivery, pickup or both');
  if (admin) {
    if (Object.prototype.hasOwnProperty.call(body, 'taxEnabled')) out.tax_enabled = bool01('taxEnabled', body.taxEnabled);
    if (Object.prototype.hasOwnProperty.call(body, 'taxRate')) {
      out.tax_rate = v.isBlank(body.taxRate) ? null : v.number('taxRate', body.taxRate, { min: 0, max: 50 });
    }
    // canDeleteReviews (1.14.0) and pageBuilder (1.24.0) are now part of the
    // store's plan: see planInput (1.32.0).
  }
  return out;
}

const canSeeFull = (req, vendorId) => ownsVendor(req, vendorId);

router.get('/', optionalAuth, v.handle(async (req, res) => {
  const db = req.app.locals.db;
  let rows;
  if (isAdmin(req)) {
    rows = db.all('SELECT * FROM vendors');
  } else if (req.user?.role === 'vendor') {
    rows = db.all(`SELECT * FROM vendors WHERE ${ACTIVE_VENDOR_SQL} OR id = ?`, [req.user.vendorId]);
  } else {
    rows = db.all(`SELECT * FROM vendors WHERE ${ACTIVE_VENDOR_SQL}`);
  }
  // 1.21.0: follower counts, and which stores the signed-in customer follows.
  const counts = follows.followerCounts(db);
  const mine = req.user?.role === 'customer'
    ? new Set(db.all('SELECT vendor_id FROM store_follows WHERE user_id = ?', [req.user.id]).map((r) => r.vendor_id))
    : null;
  res.json({
    vendors: rows.map((r) => ({
      ...serializeVendor(r, req, { full: canSeeFull(req, r.id) }),
      followerCount: counts[r.id] || 0,
      ...(mine ? { following: mine.has(r.id) } : {}),
    })),
  });
}));

router.post('/', requireAuth(['admin']), v.handle(async (req, res) => {
  const body = req.body || {};
  const { name, email, password, description = '', tags = [], id, logo_url, cover_image_url, status = 'active' } = body;
  if (!name || !email || !password) {
    return res.status(400).json({ error: 'Name, email, and password are required' });
  }
  const weak = passwordProblem(String(password), 'vendor');
  if (weak) return res.status(400).json({ error: weak, field: 'password' });
  v.oneOf('status', status, VENDOR_STATUSES);
  const loginEmail = v.email('email', email);
  const cleanName = v.text('name', name, 120);
  const cleanDescription = v.text('description', description, 1000) || '';
  // In this endpoint `email` is the LOGIN email; the public contact email is
  // `contact_email` (optional, defaults to empty so it is not shown publicly).
  const { email: _loginEmail, ...profileBody } = body;
  if (body.contact_email !== undefined) profileBody.email = body.contact_email;
  const profile = pickProfileFields(profileBody);
  const fulfillment = pickFulfillment(body, null, { admin: true });
  // A new store gets the plan chosen in the form, or the default plan.
  const planBody = Object.prototype.hasOwnProperty.call(body, 'plan')
    ? body : { ...body, plan: plans.loadPlans(req.app.locals.db).defaultPlan || null };
  const planFields = planInput(req.app.locals.db, planBody, null);

  const db = req.app.locals.db;
  if (db.get('SELECT id FROM users WHERE lower(email) = ?', [loginEmail])) {
    return res.status(409).json({ error: 'Email already registered' });
  }
  const vendorId = id || `v-${uuid().slice(0, 8)}`;
  if (db.get('SELECT id FROM vendors WHERE id = ?', [vendorId])) {
    return res.status(409).json({ error: 'A store with this id already exists' });
  }
  const userId = uuid();
  const hashedPassword = await bcrypt.hash(String(password), 10);
  const now = new Date().toISOString();

  db.transaction((exec) => {
    exec(
      `INSERT INTO vendors (id, name, description, rating, tags, logo_url, cover_image_url, status, created_at, updated_at,
                            contact_number, phone, email, location_text, latitude, longitude, instagram)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [vendorId, cleanName, cleanDescription, 5.0, JSON.stringify(Array.isArray(tags) ? tags : []),
        logo_url ? toRelative(logo_url) : null, cover_image_url ? toRelative(cover_image_url) : null, status, now, now,
        profile.contact_number ?? null, profile.phone ?? null, profile.email ?? null, profile.location_text ?? null,
        profile.latitude ?? null, profile.longitude ?? null, profile.instagram ?? null],
    );
    Object.entries({ ...fulfillment, ...planFields }).forEach(([column, value]) => {
      exec(`UPDATE vendors SET ${column} = ? WHERE id = ?`, [value, vendorId]); // columns from FULFILLMENT_FIELDS / plans
    });
    exec(
      'INSERT INTO users (id, email, password_hash, role, vendor_id, created_at, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [userId, loginEmail, hashedPassword, 'vendor', vendorId, now, 'active'],
    );
  });

  try {
    await resend.emails.send({
      from: 'Lavish Fashion <onboarding@lavishlook.app>',
      to: loginEmail,
      subject: 'Welcome to Lavish - Your Vendor Credentials',
      html: `
        <h1>Welcome to Lavish, ${escapeHtml(cleanName)}!</h1>
        <p>Your store has been successfully created. You can now log in to the vendor dashboard using the following credentials:</p>
        <p><strong>Email:</strong> ${escapeHtml(loginEmail)}</p>
        <p><strong>Temporary Password:</strong> ${escapeHtml(password)}</p>
        <p>Please change your password after your first login.</p>
        <br/>
        <p>Best regards,<br/>The Lavish Team</p>
      `,
    });
  } catch (emailErr) {
    console.error('Failed to send vendor email:', emailErr?.message || emailErr);
  }

  plans.syncVendor(db, vendorId);
  const created = db.get('SELECT * FROM vendors WHERE id = ?', [vendorId]);
  res.status(201).json({ vendor: serializeVendor(created, req, { full: true }), message: 'Vendor created and credentials sent.' });
}));

// --- 1.21.0: customers follow stores ---------------------------------------
const customerId = (req) => (req.user && req.user.role === 'customer' ? req.user.id : null);
const publicVendor = (db, id) => db.get(`SELECT * FROM vendors WHERE id = ? AND ${ACTIVE_VENDOR_SQL}`, [id]);

/** The signed-in customer's followed stores, newest follow first. */
router.get('/following', requireAuth(['customer']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const rows = db.all(
    `SELECT f.alerts, f.created_at AS followed_at, f.seen_at, v.* FROM store_follows f
       JOIN vendors v ON v.id = f.vendor_id
      WHERE f.user_id = ? AND (v.status IS NULL OR v.status = 'active')
      ORDER BY datetime(f.created_at) DESC`,
    [req.user.id],
  );
  const counts = follows.followerCounts(db);
  res.json({
    stores: rows.map((r) => ({
      vendor: { ...serializeVendor(r, req), followerCount: counts[r.id] || 0 },
      alerts: Boolean(r.alerts),
      followedAt: r.followed_at,
      newCount: follows.newProductCount(db, r.id, r.seen_at || r.followed_at),
    })),
  });
}));

function sendFollowState(req, res) {
  const db = req.app.locals.db;
  res.json(follows.followState(db, req.user.id, req.params.id));
}

/** Follow a store. Body `{ alerts: true|false }` (default true = bell on). */
router.post('/:id/follow', requireAuth(['customer']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  if (!publicVendor(db, req.params.id)) return res.status(404).json({ error: 'Vendor not found' });
  const alerts = req.body && req.body.alerts != null ? bool01('alerts', req.body.alerts) === 1 : undefined;
  follows.follow(db, req.user.id, req.params.id, { alerts });
  sendFollowState(req, res);
}));

/** Turn the bell on or off for a followed store (follows it if needed). */
router.patch('/:id/follow', requireAuth(['customer']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  if (!publicVendor(db, req.params.id)) return res.status(404).json({ error: 'Vendor not found' });
  const alerts = bool01('alerts', req.body && req.body.alerts);
  follows.follow(db, req.user.id, req.params.id, { alerts: alerts === 1 });
  sendFollowState(req, res);
}));

router.delete('/:id/follow', requireAuth(['customer']), v.handle(async (req, res) => {
  follows.unfollow(req.app.locals.db, req.user.id, req.params.id);
  sendFollowState(req, res);
}));

/** The customer opened the store: its products are no longer "new". */
router.post('/:id/follow/seen', requireAuth(['customer']), v.handle(async (req, res) => {
  follows.markSeen(req.app.locals.db, req.user.id, req.params.id);
  res.json({ ok: true });
}));

router.get('/:id', optionalAuth, v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const row = db.get('SELECT * FROM vendors WHERE id = ?', [req.params.id]);
  const full = canSeeFull(req, req.params.id);
  if (!row || (!full && !away.isPublic(row))) return res.status(404).json({ error: 'Vendor not found' });
  // 1.21.0: follower count for everyone; following/alerts for the signed-in customer.
  const state = follows.followState(db, customerId(req), row.id);
  res.json({ vendor: { ...serializeVendor(row, req, { full }), ...state } });
}));

router.patch('/:id', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
  const body = req.body || {};
  const { name, description, rating, tags, logo_url, cover_image_url } = body;
  if (!ownsVendor(req, req.params.id)) return res.status(403).json({ error: 'You can only edit your own brand.' });

  const db = req.app.locals.db;
  const existing = db.get('SELECT * FROM vendors WHERE id = ?', [req.params.id]);
  if (!existing) return res.status(404).json({ error: 'Vendor not found' });

  const isVendor = req.user.role === 'vendor';
  const cleanName = name == null ? null : v.text('name', name, 120);
  if (name != null && !cleanName) throw new v.ValidationError('name', 'Store name cannot be empty');
  const cleanDescription = description == null ? null : (v.text('description', description, 1000) ?? '');
  // Vendors may not set their own rating.
  const ratingVal = isVendor || rating == null ? null : v.number('rating', rating, { min: 0, max: 5 });
  const profile = pickProfileFields(body);
  Object.assign(profile, pickFulfillment(body, existing, { admin: !isVendor }));
  if (!isVendor) Object.assign(profile, planInput(db, body, existing));

  const sets = [
    'name = COALESCE(?, name)', 'description = COALESCE(?, description)', 'rating = COALESCE(?, rating)',
    'tags = COALESCE(?, tags)', 'logo_url = COALESCE(?, logo_url)', 'cover_image_url = COALESCE(?, cover_image_url)',
    'updated_at = ?',
  ];
  const params = [
    cleanName, cleanDescription, ratingVal, Array.isArray(tags) ? JSON.stringify(tags) : null,
    logo_url ? toRelative(logo_url) : null, cover_image_url ? toRelative(cover_image_url) : null,
    new Date().toISOString(),
  ];
  Object.entries(profile).forEach(([key, value]) => {
    sets.push(`${key} = ?`); // keys come from the PROFILE_FIELDS / FULFILLMENT_FIELDS allowlists
    params.push(value);
  });
  params.push(req.params.id);
  db.run(`UPDATE vendors SET ${sets.join(', ')} WHERE id = ?`, params);
  plans.syncVendor(db, req.params.id);
  const updated = db.get('SELECT * FROM vendors WHERE id = ?', [req.params.id]);
  res.json({ vendor: serializeVendor(updated, req, { full: true }) });
}));

// Admin moderation: approve (active), put on hold (pending) or suspend.
router.patch('/:id/status', requireAuth(['admin']), v.handle(async (req, res) => {
  const { status, reason } = req.body || {};
  v.oneOf('status', status, VENDOR_STATUSES);
  const db = req.app.locals.db;
  const existing = db.get('SELECT id FROM vendors WHERE id = ?', [req.params.id]);
  if (!existing) return res.status(404).json({ error: 'Vendor not found' });
  db.run('UPDATE vendors SET status = ?, status_reason = ?, updated_at = ? WHERE id = ?', [
    status, v.text('reason', reason, 500), new Date().toISOString(), req.params.id,
  ]);
  res.json({ vendor: serializeVendor(db.get('SELECT * FROM vendors WHERE id = ?', [req.params.id]), req, { full: true }) });
}));

router.delete('/:id', requireAuth(['admin']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const existing = db.get('SELECT id FROM vendors WHERE id = ?', [req.params.id]);
  if (!existing) return res.status(404).json({ error: 'Vendor not found' });
  // Deleting cascades to products and their order lines, which would erase
  // sales history. Stores with orders must be suspended instead.
  const sold = db.get('SELECT COUNT(*) AS count FROM order_items WHERE vendor_id = ?', [req.params.id]);
  if (sold && sold.count > 0) {
    return res.status(409).json({
      error: 'This store has orders and cannot be deleted. Suspend it instead.',
      code: 'VENDOR_HAS_ORDERS',
    });
  }
  db.run('DELETE FROM vendors WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
}));

function requireOwner(req, res, next) {
  if (!ownsVendor(req, req.params.id)) return res.status(403).json({ error: 'Forbidden' });
  next();
}

// 1.40.0 (Lavish Business app): the store opens, pauses or hides itself.
// Body { mode: 'open' | 'paused' | 'hidden', hours?, until? }.
router.put('/:id/away', requireAuth(['admin', 'vendor']), requireOwner, v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const existing = db.get('SELECT id FROM vendors WHERE id = ?', [req.params.id]);
  if (!existing) return res.status(404).json({ error: 'Vendor not found' });
  let cols;
  try {
    cols = away.parse(req.body);
  } catch (err) {
    throw new v.ValidationError(err.field || 'mode', err.message);
  }
  db.run('UPDATE vendors SET away_mode = ?, away_until = ?, updated_at = ? WHERE id = ?',
    [cols.away_mode, cols.away_until, new Date().toISOString(), req.params.id]);
  const updated = db.get('SELECT * FROM vendors WHERE id = ?', [req.params.id]);
  res.json({ vendor: serializeVendor(updated, req, { full: true }) });
}));

router.get('/:id/orders', requireAuth(['admin', 'vendor']), requireOwner, v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const rows = db.all(
    `SELECT oi.*,
            o.customer_email, o.customer_phone, o.shipping_address, o.created_at,
            o.status as order_status, o.payment_status, o.total as order_total,
            o.fulfillment AS order_fulfillment, o.is_gift, o.gift_recipient_name, o.gift_recipient_phone, o.gift_sender_name, o.gift_message, o.gift_hide_prices, o.gift_recipient_chooses, o.gift_chosen_at, o.gift_recipient_address, o.gift_address_at, o.gift_anonymous, o.delivery_lat, o.delivery_lng,
            p.name as product_name, p.sku as product_sku, p.description as product_description, p.image_url as product_image_url
       FROM order_items oi
       JOIN orders o ON oi.order_id = o.id
       LEFT JOIN products p ON p.id = oi.product_id
      WHERE oi.vendor_id = ?
      ORDER BY datetime(o.created_at) DESC`,
    [req.params.id],
  );
  const grouped = {};
  rows.forEach((row) => {
    const orderId = row.order_id;
    if (!grouped[orderId]) {
      grouped[orderId] = {
        id: orderId,
        created_at: row.created_at,
        status: row.order_status,
        payment_status: row.payment_status,
        customer_email: row.customer_email,
        customer_phone: row.customer_phone,
        shipping_address: row.shipping_address,
        // 1.38.0: the spot on the map (buyer's or the gift receiver's).
        delivery_lat: row.delivery_lat ?? null,
        delivery_lng: row.delivery_lng ?? null,
        // Gift: deliver to the recipient, add the card message, no prices in the box.
        gift: giftOf(row, { withToken: false }),
        // This store's part only: pickup or delivery, its delivery fee and tax.
        fulfillment: (() => {
          let all = {};
          try { all = JSON.parse(row.order_fulfillment || '{}') || {}; } catch (e) { all = {}; }
          const mine = all[req.params.id] || {};
          return { mode: mine.mode || 'delivery', deliveryFee: Number(mine.fee) || 0, taxAmount: Number(mine.tax) || 0 };
        })(),
        items: [],
        subtotal: 0,
      };
    }
    grouped[orderId].items.push({
      id: row.id,
      product_id: row.product_id,
      product_name: row.product_name,
      product_sku: row.product_sku,
      product_description: row.product_description,
      product_image_url: row.product_image_url,
      quantity: row.quantity,
      color: row.color,
      size: row.size,
      line_total: row.line_total,
      note: row.note || null,
      status: row.status,
    });
    grouped[orderId].subtotal += row.line_total || 0;
  });
  res.json({ orders: Object.values(grouped) });
}));

function receiptsFor(db, vendorId) {
  return db.all(
    `SELECT o.id, o.created_at, o.status, o.payment_status, SUM(oi.line_total) as subtotal
       FROM order_items oi
       JOIN orders o ON oi.order_id = o.id
      WHERE oi.vendor_id = ?
      GROUP BY o.id
      ORDER BY datetime(o.created_at) DESC`,
    [vendorId],
  );
}

router.get('/:id/receipts', requireAuth(['admin', 'vendor']), requireOwner, v.handle(async (req, res) => {
  const orders = receiptsFor(req.app.locals.db, req.params.id);
  const total = orders.reduce((sum, o) => sum + (o.subtotal || 0), 0);
  res.json({ receipts: orders, total });
}));

router.get('/:id/profile', requireAuth(['admin', 'vendor']), requireOwner, v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const vendorId = req.params.id;
  const vendor = serializeVendor(db.get('SELECT * FROM vendors WHERE id = ?', [vendorId]), req, { full: true });
  if (!vendor) return res.status(404).json({ error: 'Not found' });
  const products = db.all(`SELECT ${PRODUCT_COLUMNS} FROM products WHERE vendor_id = ?`, [vendorId]).map((p) => serializeProduct(p, req));
  const receipts = receiptsFor(db, vendorId);
  const payouts = db.all('SELECT * FROM payouts WHERE vendor_id = ? ORDER BY datetime(created_at) DESC', [vendorId]);
  // Kept as before (all receipts) for dashboard compatibility; paid-only
  // figures are available from /vendors/:id/stats.
  const stats = {
    orders: receipts.length,
    revenue: receipts.reduce((sum, r) => sum + (r.subtotal || 0), 0),
  };
  stats.itemsSold = db.get('SELECT SUM(quantity) as count FROM order_items WHERE vendor_id = ?', [vendorId]).count || 0;
  stats.aov = stats.orders > 0 ? stats.revenue / stats.orders : 0;
  stats.totalPaid = payouts.filter((p) => p.status === 'paid').reduce((sum, p) => sum + (p.amount || 0), 0);
  stats.balance = stats.revenue - stats.totalPaid;
  res.json({ vendor, products, receipts, payouts, stats });
}));

// 1.24.0: the store's own page layout.
// Public: what the app draws (enabled false = use the normal store page).
router.get('/:id/page', optionalAuth, v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const row = db.get('SELECT id, status FROM vendors WHERE id = ?', [req.params.id]);
  if (!row || (!ownsVendor(req, row.id) && row.status && row.status !== 'active')) {
    return res.status(404).json({ error: 'Vendor not found' });
  }
  res.json(storePage.publicPage(db, req, row.id));
}));

// The store (or admin): the layout as saved, for the dashboard editor.
router.get('/:id/page-layout', requireAuth(['admin', 'vendor']), requireOwner, v.handle(async (req, res) => {
  const layout = storePage.loadLayout(req.app.locals.db, req.params.id);
  if (!layout) return res.status(404).json({ error: 'Vendor not found' });
  res.json({ ...layout, blocks: withBannerUrls(req, layout.blocks) });
}));

router.put('/:id/page-layout', requireAuth(['admin', 'vendor']), requireOwner, v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const current = storePage.loadLayout(db, req.params.id);
  if (!current) return res.status(404).json({ error: 'Vendor not found' });
  if (req.user.role === 'vendor' && !current.enabled) {
    return res.status(403).json({
      error: 'Designing your store page is not turned on for your store. Ask Lavish Look to turn it on.',
      code: 'PAGE_BUILDER_OFF',
    });
  }
  const saved = storePage.saveLayout(db, req.params.id, req.body || {});
  if (!saved) return res.status(400).json({ error: 'blocks must be a list' });
  res.json({ ...saved, blocks: withBannerUrls(req, saved.blocks) });
}));

router.get('/:id/stats', requireAuth(['admin', 'vendor']), requireOwner, v.handle(async (req, res) => {
  const db = req.app.locals.db;
  if (!db.get('SELECT id FROM vendors WHERE id = ?', [req.params.id])) return res.status(404).json({ error: 'Not found' });
  const days = Math.min(Math.max(Number(req.query.days) || 30, 7), 365);
  res.json(vendorStats(db, req.params.id, { days }));
}));

module.exports = router;
