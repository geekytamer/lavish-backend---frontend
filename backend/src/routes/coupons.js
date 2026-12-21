const express = require('express');
const tailoring = require('../lib/tailoring');
const router = express.Router();
const { createLimiter } = require('../lib/rateLimit');
const { clientIp } = require('../lib/adGuard');
const { requireAuth, optionalAuth } = require('../middleware/auth');
const { v4: uuid } = require('uuid');
const v = require('../lib/validate');
const plans = require('../lib/plans');
const coupons = require('../lib/coupons');

// Stops guessing promo codes by trying thousands of them.
const validateLimiter = createLimiter({ windowMs: 60 * 1000, max: 20 });

const DISCOUNT_TYPES = ['percentage', 'fixed'];
const CODE_RE = /^[A-Z0-9_-]{3,30}$/;
const MAX_PRODUCTS = 200;
const MAX_STORES = 200;
const MAX_CUSTOMERS = 1000;
const PAID = "o.payment_status = 'paid' AND COALESCE(o.status, '') NOT IN ('cancelled', 'refunded')";

const idList = (value) => (Array.isArray(value) ? [...new Set(value.map(String).map((x) => x.trim()).filter(Boolean))] : []);
const marks = (list) => list.map(() => '?').join(',');

/** Customers (signed-in accounts) who paid for an order with this store's items. */
function storeBuyersSql(vendorId) {
    return {
        sql: `SELECT DISTINCT o.user_id FROM orders o JOIN order_items i ON i.order_id = o.id
               WHERE i.vendor_id = ? AND o.user_id IS NOT NULL AND ${PAID}`,
        params: [vendorId],
    };
}

function bad(field, message) {
    throw new v.ValidationError(field, message);
}

function when(field, value) {
    if (v.isBlank(value)) return null;
    const str = String(value).trim();
    // A date alone (older dashboards) is kept as is: it means the whole day.
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
    const d = new Date(str);
    if (Number.isNaN(d.getTime())) bad(field, `${field} must be a date and time`);
    return d.toISOString();
}

/**
 * Clean the fields sent for a new (all) or changed (only those sent) code.
 * Returns column -> value.
 */
function readCoupon(db, body, { creating, vendorId, existing, stores = [], storeCode = false }) {
    const b = body || {};
    const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
    const out = {};
    if (creating || has('code')) {
        const code = String(b.code || '').trim().toUpperCase();
        if (!CODE_RE.test(code)) bad('code', 'Use 3-30 capital letters, numbers, dashes or underscores');
        out.code = code;
    }
    if (creating || has('discount_type')) {
        v.oneOf('discount_type', b.discount_type, DISCOUNT_TYPES);
        out.discount_type = b.discount_type;
    }
    if (creating || has('discount_value')) {
        const n = Number(b.discount_value);
        if (!Number.isFinite(n) || n <= 0) bad('discount_value', 'discount_value must be a positive number');
        const type = out.discount_type || existing?.discount_type;
        if (type === 'percentage' && n > 100) bad('discount_value', 'A percentage discount cannot exceed 100');
        out.discount_value = n;
    }
    if (has('min_purchase')) out.min_purchase = v.isBlank(b.min_purchase) ? 0 : v.number('min_purchase', b.min_purchase, { min: 0, max: 1000000 });
    // Start and end: date and time (ISO). `ends_at` is the new name; older
    // dashboards send `expiry_date`.
    if (has('starts_at')) out.starts_at = when('starts_at', b.starts_at);
    if (has('ends_at')) out.expiry_date = when('ends_at', b.ends_at);
    else if (has('expiry_date')) out.expiry_date = when('expiry_date', b.expiry_date);
    const start = 'starts_at' in out ? out.starts_at : existing?.starts_at;
    const end = 'expiry_date' in out ? out.expiry_date : existing?.expiry_date;
    if (start && end) {
        const endDate = coupons.endsAt({ expiry_date: end });
        if (endDate && endDate <= new Date(start)) bad('ends_at', 'The end must be after the start');
    }
    if (has('active')) out.active = b.active ? 1 : 0;
    if (has('audience')) {
        v.oneOf('audience', b.audience || 'everyone', coupons.AUDIENCES);
        out.audience = b.audience || 'everyone';
    }
    if (has('max_uses')) {
        out.max_uses = v.isBlank(b.max_uses) || Number(b.max_uses) === 0
            ? null : Math.trunc(v.number('max_uses', b.max_uses, { min: 1, max: 1000000 }));
    }
    // 1.50.0: how many times each customer may use it (empty = as often as
    // they like). The older switch once_per_customer still means 1.
    if (has('per_customer_limit')) {
        const n = v.isBlank(b.per_customer_limit) || Number(b.per_customer_limit) === 0
            ? null : Math.trunc(v.number('per_customer_limit', b.per_customer_limit, { min: 1, max: 1000 }));
        out.per_customer_limit = n;
        out.once_per_customer = n === 1 ? 1 : 0;
    } else if (has('once_per_customer')) {
        out.once_per_customer = b.once_per_customer ? 1 : 0;
        out.per_customer_limit = b.once_per_customer ? 1 : null;
    }
    // 1.50.0: chosen customers. A store may only choose its own customers.
    if (has('customer_ids')) {
        const ids = idList(b.customer_ids);
        if (ids.length > MAX_CUSTOMERS) bad('customer_ids', `Choose at most ${MAX_CUSTOMERS} customers`);
        if (ids.length) {
            const found = db.all(`SELECT id FROM users WHERE role = 'customer' AND id IN (${marks(ids)})`, ids);
            if (found.length !== ids.length) bad('customer_ids', 'Some customers were not found');
            if (storeCode) {
                const buyers = storeBuyersSql(vendorId);
                const own = db.all(`SELECT id FROM users WHERE id IN (${marks(ids)}) AND id IN (${buyers.sql})`, [...ids, ...buyers.params]);
                if (own.length !== ids.length) bad('customer_ids', 'Choose only customers who bought from your store');
            }
        }
        out.customer_ids = ids.length ? JSON.stringify(ids) : null;
    }
    const audience = 'audience' in out ? out.audience : existing?.audience;
    const chosen = 'customer_ids' in out ? out.customer_ids : existing?.customer_ids;
    if (audience === 'chosen' && !coupons.parseList(chosen).length) bad('customer_ids', 'Choose at least one customer');
    if (has('product_ids')) {
        const ids = Array.isArray(b.product_ids) ? [...new Set(b.product_ids.map(String).filter(Boolean))] : [];
        if (ids.length > MAX_PRODUCTS) bad('product_ids', `Choose at most ${MAX_PRODUCTS} products`);
        if (ids.length) {
            const found = db.all(
                `SELECT id, vendor_id FROM products WHERE id IN (${ids.map(() => '?').join(',')})`, ids,
            );
            if (found.length !== ids.length) bad('product_ids', 'Some products were not found');
            const allowedStores = vendorId ? [vendorId] : stores;
            if (allowedStores.length && found.some((p) => !allowedStores.includes(p.vendor_id))) {
                bad('product_ids', storeCode ? 'Choose only products of this store' : 'Choose only products of the chosen stores');
            }
        }
        out.product_ids = ids.length ? JSON.stringify(ids) : null;
    }
    return out;
}

/** Admin: the chosen stores (empty = every store). */
function readStores(db, value) {
    const ids = idList(value);
    if (ids.length > MAX_STORES) bad('vendor_ids', `Choose at most ${MAX_STORES} stores`);
    if (ids.length) {
        const found = db.all(`SELECT id FROM vendors WHERE id IN (${marks(ids)})`, ids);
        if (found.length !== ids.length) bad('vendor_ids', 'Store not found');
    }
    return ids;
}

function storeMayUseCodes(req, res) {
    if (req.user.role !== 'vendor') return true;
    if (plans.hasFeature(req.app.locals.db, req.user.vendorId, 'promo_codes')) return true;
    res.status(403).json(plans.featureOffError('promo_codes'));
    return false;
}

router.get('/', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
    const db = req.app.locals.db;
    let query = 'SELECT * FROM coupons';
    const params = [];
    if (req.user.role === 'vendor') {
        query += ' WHERE vendor_id = ?';
        params.push(req.user.vendorId);
    }
    query += ' ORDER BY COALESCE(created_at, expiry_date) DESC';
    const list = db.all(query, params).map((c) => coupons.serializeCoupon(db, c));
    const out = { coupons: list };
    // The store's dashboard shows a lock when codes are not in its plan.
    if (req.user.role === 'vendor') out.allowed = plans.hasFeature(db, req.user.vendorId, 'promo_codes');
    res.json(out);
}));

/**
 * 1.50.0: find customers to give a code to. ?q= searches name, email and
 * mobile; ?ids=a,b returns those (to show the ones already chosen). A store
 * only finds people who paid for an order from it.
 */
router.get('/customers', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
    const db = req.app.locals.db;
    const where = ["u.role = 'customer'", "COALESCE(u.status, 'active') != 'deleted'"];
    const params = [];
    const isStore = req.user.role === 'vendor';
    if (isStore) {
        const buyers = storeBuyersSql(req.user.vendorId);
        where.push(`u.id IN (${buyers.sql})`);
        params.push(...buyers.params);
    }
    const ids = String(req.query.ids || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, MAX_CUSTOMERS);
    const q = String(req.query.q || '').trim().toLowerCase().slice(0, 60);
    if (ids.length) {
        where.push(`u.id IN (${marks(ids)})`);
        params.push(...ids);
    } else if (q) {
        where.push("(lower(COALESCE(u.name, '')) LIKE ? OR lower(u.email) LIKE ? OR COALESCE(u.phone, '') LIKE ?)");
        params.push(`%${q}%`, `%${q}%`, `%${q.replace(/[^0-9]/g, '') || q}%`);
    }
    const orderCount = isStore
        ? `(SELECT COUNT(DISTINCT o.id) FROM orders o JOIN order_items i ON i.order_id = o.id
             WHERE o.user_id = u.id AND i.vendor_id = ? AND ${PAID})`
        : `(SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id AND ${PAID})`;
    const rows = db.all(
        `SELECT u.id, u.name, u.email, u.phone, ${orderCount} AS orders
           FROM users u WHERE ${where.join(' AND ')}
          ORDER BY orders DESC, COALESCE(u.name, u.email) LIMIT ${ids.length ? MAX_CUSTOMERS : 30}`,
        [...(isStore ? [req.user.vendorId] : []), ...params],
    );
    res.json({ customers: rows.map((r) => ({ id: r.id, name: r.name || null, email: r.email, phone: r.phone || null, orders: r.orders || 0 })) });
}));

router.post('/', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
    if (!storeMayUseCodes(req, res)) return;
    const db = req.app.locals.db;
    const body = req.body || {};
    let vendorId = null;
    let stores = [];
    const storeCode = req.user.role === 'vendor';
    if (storeCode) vendorId = req.user.vendorId;
    else {
        // 1.50.0: a Lavish code is for every store or for chosen stores, and
        // Lavish pays the discount. (An older dashboard sends one vendor_id.)
        stores = readStores(db, Array.isArray(body.vendor_ids) ? body.vendor_ids
            : (v.isBlank(body.vendor_id) ? [] : [body.vendor_id]));
    }
    const fields = readCoupon(db, { active: true, ...body }, { creating: true, vendorId, stores, storeCode });
    if (db.get('SELECT id FROM coupons WHERE code = ?', [fields.code])) {
        return res.status(409).json({ error: 'A coupon with this code already exists', field: 'code' });
    }
    const id = uuid();
    const row = {
        id, ...fields, vendor_id: vendorId,
        vendor_ids: stores.length ? JSON.stringify(stores) : null,
        paid_by: storeCode ? 'store' : 'lavish',
        created_by: storeCode ? 'vendor' : 'admin',
        created_at: new Date().toISOString(),
    };
    const cols = Object.keys(row);
    try {
        db.run(`INSERT INTO coupons (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map((k) => row[k]));
    } catch (err) {
        if (/UNIQUE constraint failed/.test(err.message || '')) {
            return res.status(409).json({ error: 'A coupon with this code already exists', field: 'code' });
        }
        throw err;
    }
    res.status(201).json({ ok: true, id, coupon: coupons.serializeCoupon(db, db.get('SELECT * FROM coupons WHERE id = ?', [id])) });
}));

router.patch('/:id', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
    const db = req.app.locals.db;
    const existing = db.get('SELECT * FROM coupons WHERE id = ?', [req.params.id]);
    if (!existing || (req.user.role === 'vendor' && existing.vendor_id !== req.user.vendorId)) {
        return res.status(req.user.role === 'vendor' ? 403 : 404).json({ error: 'Not authorized' });
    }
    // A store may still pause its codes after its plan changed.
    const onlyPausing = Object.keys(req.body || {}).every((k) => k === 'active') && !req.body.active;
    if (!onlyPausing && !storeMayUseCodes(req, res)) return;
    const body = { ...(req.body || {}) };
    const storeCode = existing.created_by === 'vendor';
    const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
    let vendorId = storeCode ? existing.vendor_id : null;
    let stores = coupons.storesOf(existing);
    let storesChanged = false;
    if (req.user.role === 'admin' && !storeCode && (has('vendor_ids') || has('vendor_id'))) {
        // 1.50.0: Lavish codes keep a list of stores (one vendor_id from an
        // older dashboard becomes a list of one).
        stores = readStores(db, has('vendor_ids') ? body.vendor_ids : (v.isBlank(body.vendor_id) ? [] : [body.vendor_id]));
        storesChanged = true;
    }
    const fields = readCoupon(db, body, { creating: false, vendorId, existing, stores: vendorId ? [] : stores, storeCode });
    if (storesChanged) {
        fields.vendor_id = null;
        fields.vendor_ids = stores.length ? JSON.stringify(stores) : null;
        // Products of stores no longer chosen no longer fit the code.
        if (!('product_ids' in fields)) {
            const kept = coupons.parseList(existing.product_ids);
            if (kept.length && stores.length) {
                const own = db.all(`SELECT id FROM products WHERE vendor_id IN (${marks(stores)}) AND id IN (${marks(kept)})`, [...stores, ...kept]);
                fields.product_ids = own.length ? JSON.stringify(own.map((p) => p.id)) : null;
            }
        }
    }
    if (fields.code && fields.code !== existing.code && db.get('SELECT id FROM coupons WHERE code = ?', [fields.code])) {
        return res.status(409).json({ error: 'A coupon with this code already exists', field: 'code' });
    }
    const cols = Object.keys(fields);
    if (cols.length) {
        db.run(`UPDATE coupons SET ${cols.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...cols.map((k) => fields[k]), req.params.id]);
    }
    res.json({ ok: true, coupon: coupons.serializeCoupon(db, db.get('SELECT * FROM coupons WHERE id = ?', [req.params.id])) });
}));

router.delete('/:id', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
    const db = req.app.locals.db;
    if (req.user.role === 'vendor') {
        const own = db.get('SELECT id FROM coupons WHERE id = ? AND vendor_id = ?', [req.params.id, req.user.vendorId]);
        if (!own) return res.status(403).json({ error: 'Not authorized' });
    }
    db.run('DELETE FROM coupons WHERE id = ?', [req.params.id]);
    res.json({ ok: true });
}));

/**
 * The cart checks a code. Newer apps (2.26.0) send `items`
 * [{ productId, price, quantity }] so codes for some products or one store
 * get the exact amount; older apps send only `total`.
 */
router.post('/validate', optionalAuth, v.handle(async (req, res) => {
    if (!validateLimiter.hit(clientIp(req)).allowed) {
        return res.status(429).json({ error: 'Too many tries. Please wait a minute.' });
    }
    const { code } = req.body || {};
    const total = Number(req.body?.total) || 0;
    if (!code) return res.status(400).json({ error: 'code is required' });
    // One code per order, never two together (1.50.0).
    if (coupons.moreThanOneCode(code)) {
        return res.status(400).json({ error: coupons.ONE_CODE_MESSAGE, code: 'ONE_CODE_ONLY' });
    }
    const db = req.app.locals.db;
    const coupon = db.get('SELECT * FROM coupons WHERE code = ?', [String(code).trim().toUpperCase()]);
    if (!coupon || !coupon.active) return res.status(404).json({ error: 'Invalid or inactive promo code' });

    // Prices come from the server, never from the app.
    let lines = null;
    const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 50) : [];
    if (items.length) {
        const ids = [...new Set(items.map((i) => i && String(i.productId || '')).filter(Boolean))];
        const rows = ids.length
            ? db.all(`SELECT id, vendor_id, price, tailoring FROM products WHERE id IN (${ids.map(() => '?').join(',')})`, ids) : [];
        const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
        lines = items.filter((i) => i && byId[i.productId]).map((i) => {
            const p = byId[i.productId];
            const q = Math.max(1, Math.min(99, Math.trunc(Number(i.quantity) || 1)));
            return { productId: p.id, vendorId: p.vendor_id, lineTotal: tailoring.unitPrice(p) * q };
        });
    }
    // A store code with an older app: only the store's items can be counted
    // when the app says which store it is for.
    if (!lines && coupon.vendor_id && req.body.vendorId && req.body.vendorId !== coupon.vendor_id) {
        return res.status(400).json({ error: 'This promo code is not valid for this vendor.' });
    }
    const userId = req.user?.role === 'customer' ? req.user.id : null;
    const email = req.body?.email || null;
    const result = coupons.evaluate(db, coupon, { lines, subtotal: total, userId, email });
    if (!result.ok) {
        return res.status(400).json({
            error: result.error, code: result.code,
            ...(result.startsAt ? { startsAt: result.startsAt } : {}),
            ...(result.limit ? { limit: result.limit } : {}),
        });
    }
    const end = coupons.endsAt(coupon);
    res.json({
        code: coupon.code,
        type: coupon.discount_type,
        value: coupon.discount_value,
        discountAmount: result.discount,
        // Which store / products it is for, so the cart can say so.
        vendorId: coupon.vendor_id || null,
        vendorIds: result.vendorIds,
        productIds: result.productIds,
        // Who gives the discount: 'store' (a store's own code) or 'lavish'.
        from: coupon.created_by === 'vendor' ? 'store' : 'lavish',
        endsAt: end ? end.toISOString() : null,
    });
}));

module.exports = router;
