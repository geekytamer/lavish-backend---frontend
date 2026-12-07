const express = require('express');
const router = express.Router();
const { createLimiter } = require('../lib/rateLimit');
const { clientIp } = require('../lib/adGuard');

// Stops guessing promo codes by trying thousands of them.
const validateLimiter = createLimiter({ windowMs: 60 * 1000, max: 20 });

const { requireAuth } = require('../middleware/auth');
const { v4: uuid } = require('uuid');

const DISCOUNT_TYPES = ['percentage', 'fixed'];

function invalidCoupon({ discount_type, discount_value }) {
    if (discount_type !== undefined && !DISCOUNT_TYPES.includes(discount_type)) {
        return `discount_type must be one of: ${DISCOUNT_TYPES.join(', ')}`;
    }
    if (discount_value !== undefined) {
        const n = Number(discount_value);
        if (!Number.isFinite(n) || n <= 0) return 'discount_value must be a positive number';
        if (discount_type === 'percentage' && n > 100) return 'A percentage discount cannot exceed 100';
    }
    return null;
}

router.get('/', requireAuth(['admin', 'vendor']), (req, res) => {
    try {
        const db = req.app.locals.db;
        let query = 'SELECT * FROM coupons';
        const params = [];

        if (req.user.role === 'vendor') {
            query += ' WHERE vendor_id = ?';
            params.push(req.user.vendorId);
        }

        query += ' ORDER BY expiry_date DESC';
        const coupons = db.all(query, params);
        res.json({ coupons });
    } catch (err) {
        { console.error('Coupon request failed', err); res.status(500).json({ error: 'Something went wrong' }); }
    }
});

router.post('/', requireAuth(['admin', 'vendor']), (req, res) => {
    const { code, discount_type, discount_value, min_purchase, expiry_date, active = 1, vendor_id } = req.body || {};
    if (!code || !discount_type || discount_value == null) {
        return res.status(400).json({ error: 'Missing required code/type/value' });
    }
    const invalid = invalidCoupon({ discount_type, discount_value });
    if (invalid) return res.status(400).json({ error: invalid });

    const requestVendorId = req.user.role === 'vendor' ? req.user.vendorId : vendor_id;

    try {
        const db = req.app.locals.db;
        const id = uuid();
        db.run(
            'INSERT INTO coupons (id, code, discount_type, discount_value, min_purchase, expiry_date, active, vendor_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [id, code.toUpperCase(), discount_type, Number(discount_value), Number(min_purchase) || 0, expiry_date || null, active ? 1 : 0, requestVendorId || null]
        );
        res.status(201).json({ ok: true, id });
    } catch (err) {
        if (/UNIQUE constraint failed/.test(err.message || '')) {
            return res.status(409).json({ error: 'A coupon with this code already exists' });
        }
        console.error('Coupon create failed', err);
        res.status(500).json({ error: 'Could not create coupon' });
    }
});

router.patch('/:id', requireAuth(['admin', 'vendor']), (req, res) => {
    try {
        const { code, discount_type, discount_value, min_purchase, expiry_date, active } = req.body || {};
        const db = req.app.locals.db;

        if (req.user.role === 'vendor') {
            const existing = db.get('SELECT * FROM coupons WHERE id = ? AND vendor_id = ?', [req.params.id, req.user.vendorId]);
            if (!existing) return res.status(403).json({ error: 'Not authorized' });
        }

        const invalid = invalidCoupon({ discount_type, discount_value });
        if (invalid) return res.status(400).json({ error: invalid });

        const updates = [];
        const params = [];

        if (code !== undefined) { updates.push('code = ?'); params.push(code.toUpperCase()); }
        if (discount_type !== undefined) { updates.push('discount_type = ?'); params.push(discount_type); }
        if (discount_value !== undefined) { updates.push('discount_value = ?'); params.push(Number(discount_value)); }
        if (min_purchase !== undefined) { updates.push('min_purchase = ?'); params.push(Number(min_purchase)); }
        if (expiry_date !== undefined) { updates.push('expiry_date = ?'); params.push(expiry_date || null); }
        if (active !== undefined) { updates.push('active = ?'); params.push(active ? 1 : 0); }

        if (updates.length === 0) return res.json({ ok: true });

        params.push(req.params.id);
        db.run(`UPDATE coupons SET ${updates.join(', ')} WHERE id = ?`, params);
        res.json({ ok: true });
    } catch (err) {
        { console.error('Coupon request failed', err); res.status(500).json({ error: 'Something went wrong' }); }
    }
});

router.delete('/:id', requireAuth(['admin', 'vendor']), (req, res) => {
    try {
        const db = req.app.locals.db;
        if (req.user.role === 'vendor') {
            const own = db.get('SELECT id FROM coupons WHERE id = ? AND vendor_id = ?', [req.params.id, req.user.vendorId]);
            if (!own) return res.status(403).json({ error: 'Not authorized' });
        }
        db.run('DELETE FROM coupons WHERE id = ?', [req.params.id]);
        res.json({ ok: true });
    } catch (err) {
        { console.error('Coupon request failed', err); res.status(500).json({ error: 'Something went wrong' }); }
    }
});

router.post('/validate', (req, res) => {
    if (!validateLimiter.hit(clientIp(req)).allowed) {
        return res.status(429).json({ error: 'Too many tries. Please wait a minute.' });
    }
    const { code } = req.body || {};
    const total = Number(req.body?.total) || 0;
    if (!code) return res.status(400).json({ error: 'code is required' });
    const db = req.app.locals.db;

    const coupon = db.get('SELECT * FROM coupons WHERE code = ? AND active = 1', [String(code).toUpperCase()]);

    if (!coupon) {
        return res.status(404).json({ error: 'Invalid or inactive promo code' });
    }

    // Check expiry
    if (coupon.expiry_date && new Date(coupon.expiry_date) < new Date()) {
        return res.status(400).json({ error: 'Promo code has expired' });
    }

    // Store coupons: if the client sends vendorId it must match. The order
    // endpoint applies a store coupon only to that store's items.
    if (coupon.vendor_id) {
        if (req.body.vendorId && req.body.vendorId !== coupon.vendor_id) {
            return res.status(400).json({ error: 'This promo code is not valid for this vendor.' });
        }
    }

    if (total < (coupon.min_purchase || 0)) {
        return res.status(400).json({
            error: `Minimum purchase amount for this code is OMR ${Number(coupon.min_purchase).toFixed(3)}`
        });
    }

    let discount = 0;
    if (coupon.discount_type === 'percentage') {
        discount = (total * coupon.discount_value) / 100;
    } else {
        discount = coupon.discount_value;
    }

    res.json({
        code: coupon.code,
        type: coupon.discount_type,
        value: coupon.discount_value,
        discountAmount: Math.min(discount, total)
    });
});

module.exports = router;
