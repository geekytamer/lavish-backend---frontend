const express = require('express');
const plans = require('../lib/plans');
const { requireAuth } = require('../middleware/auth');
const { rateLimit, firstSeen, clientId } = require('../lib/adGuard');
const { bumpDaily, today } = require('../lib/traffic');

const router = express.Router();

// App opened (sent by the app on launch and when it comes back to the
// foreground). Counts "opens" (at most one per device every 30 minutes) and
// "visitors" (each device once per day). Devices are told apart by the
// X-Client-Id header (a random id the app keeps), else by IP address.
router.post('/app/open', (req, res) => {
    if (!rateLimit(req)) return res.status(429).json({ error: 'Too many requests' });
    const db = req.app.locals.db;
    const client = clientId(req);
    try {
        let counted = false;
        if (firstSeen(`app:open:${client}`, 30 * 60 * 1000)) {
            bumpDaily(db, 'app', 'app', 'opens');
            counted = true;
        }
        if (firstSeen(`app:visitor:${today()}:${client}`, 26 * 60 * 60 * 1000)) {
            bumpDaily(db, 'app', 'app', 'visitors');
        }
        res.json({ ok: true, counted });
    } catch (err) {
        console.error('App open tracking failed', err);
        res.status(500).json({ error: 'Could not record event' });
    }
});

router.post('/:entityType/:id/:action', (req, res) => {
    const { entityType, id, action } = req.params;
    const db = req.app.locals.db;

    const validEntities = ['products', 'vendors'];
    const validActions = ['views', 'clicks', 'shares', 'likes', 'carts'];

    if (!validEntities.includes(entityType)) return res.status(400).json({ error: 'invalid entity' });
    if (!validActions.includes(action)) return res.status(400).json({ error: 'invalid action' });

    if (entityType === 'vendors' && (action === 'likes' || action === 'carts')) {
        return res.status(400).json({ error: 'invalid action for vendors' });
    }

    // Anti-inflation: per-IP rate limit and de-duplicate repeat events from the
    // same client within 10 minutes (same approach as ad tracking).
    if (!rateLimit(req)) return res.status(429).json({ error: 'Too many requests' });
    if (!firstSeen(`an:${entityType}:${id}:${action}:${clientId(req)}`, 10 * 60 * 1000)) {
        return res.json({ ok: true, counted: false });
    }

    try {
        const table = entityType;
        // validEntities and validActions are strict allowlists, so this is safe from SQL injection
        const result = db.run(`UPDATE ${table} SET ${action} = COALESCE(${action}, 0) + 1 WHERE id = ?`, [id]);
        if (result) bumpDaily(db, entityType, id, action);
        res.json({ ok: true });
    } catch (err) {
        console.error('Analytics update failed', err);
        res.status(500).json({ error: 'Could not record event' });
    }
});

router.get('/', requireAuth(['admin', 'vendor']), (req, res) => {
    const db = req.app.locals.db;
    const vendorId = req.user?.role === 'vendor' ? req.user.vendorId : req.query.vendorId;
    // 1.32.0: Analytics is part of the store's plan.
    if (req.user?.role === 'vendor' && !plans.hasFeature(db, vendorId, 'analytics')) {
        return res.status(403).json(plans.featureOffError('analytics'));
    }

    try {
        let productsQuery = 'SELECT id, name, views, clicks, shares, likes, carts FROM products';
        let vendorsQuery = 'SELECT id, name, views, clicks, shares FROM vendors';
        const params = [];

        if (vendorId) {
            productsQuery += ' WHERE vendor_id = ?';
            vendorsQuery += ' WHERE id = ?';
            params.push(vendorId);
        }

        const products = db.all(productsQuery, params);
        const vendors = db.all(vendorsQuery, vendorId ? [vendorId] : []);

        res.json({
            products,
            vendors
        });
    } catch (err) {
        { console.error('Request failed', err); res.status(500).json({ error: 'Something went wrong' }); }
    }
});

module.exports = router;
