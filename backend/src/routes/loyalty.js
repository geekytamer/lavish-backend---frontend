// 1.36.0: loyalty cards (rules in lib/loyalty.js).
const express = require('express');
const tailoring = require('../lib/tailoring');
const { requireAuth, optionalAuth } = require('../middleware/auth');
const { PUBLIC_PRODUCT_SQL } = require('../lib/catalog');
const { resolveUrl } = require('../lib/url');
const v = require('../lib/validate');
const loyalty = require('../lib/loyalty');
const plans = require('../lib/plans');

const router = express.Router();
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

// ---- Customers -----------------------------------------------------------

/** All my cards: the Lavish card (when on) and each store I bought from. */
router.get('/me', requireAuth(['customer']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const cards = loyalty.customerCards(db, req.user.id);
  res.json({
    lavish: cards.lavish,
    stores: cards.stores.map(({ everBought: _e, ...c }) => ({ ...c, logoUrl: resolveUrl(req, c.logoUrl) || null })),
  });
}));

/** One store's card, for the store page (stamps only when signed in). */
router.get('/stores/:vendorId', optionalAuth, v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const row = db.get("SELECT * FROM vendors WHERE id = ? AND (status IS NULL OR status = 'active')", [req.params.vendorId]);
  if (!row) return res.status(404).json({ error: 'Store not found' });
  const userId = req.user?.role === 'customer' ? req.user.id : null;
  const card = loyalty.storeCardFor(db, userId, loyalty.storeCard(db, row));
  if (!card) return res.json({ card: null });
  const { everBought: _e, ...out } = card;
  return res.json({ card: out });
}));

/**
 * The reward the next order would get, for the checkout page. Body:
 * { items: [{ productId, quantity }], couponCode? }. The order itself is
 * checked again when it is placed.
 */
router.post('/preview', requireAuth(['customer']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 50) : [];
  if (req.body?.couponCode) return res.json({ reward: null, reason: 'coupon' });
  const ids = [...new Set(items.map((i) => i && String(i.productId || '')).filter(Boolean))];
  if (!ids.length) return res.json({ reward: null });
  const rows = db.all(
    `SELECT id, vendor_id, price, tailoring FROM products WHERE id IN (${ids.map(() => '?').join(',')}) AND ${PUBLIC_PRODUCT_SQL}`,
    ids,
  );
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  const subtotals = {};
  items.forEach((i) => {
    const p = i && byId[i.productId];
    if (!p) return;
    const q = Math.min(Math.max(Math.trunc(Number(i.quantity) || 1), 1), 100);
    subtotals[p.vendor_id] = round3((subtotals[p.vendor_id] || 0) + tailoring.unitPrice(p) * q);
  });
  const reward = loyalty.rewardFor(db, req.user.id, subtotals);
  // 1.51.0: the Lavish card's smallest order, for a note at checkout.
  const total = Object.values(subtotals).reduce((s, n) => s + n, 0);
  res.json({ reward, lavishNote: loyalty.lavishNote(db, req.user.id, total) });
}));

// ---- Stores --------------------------------------------------------------

router.get('/store', requireAuth(['vendor']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  if (!req.user.vendorId) return res.status(403).json({ error: 'No store on this account' });
  const out = loyalty.storeOverview(db, req.user.vendorId);
  if (!out) return res.status(404).json({ error: 'Store not found' });
  res.json(out);
}));

router.put('/store', requireAuth(['vendor']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const vendorId = req.user.vendorId;
  if (!vendorId) return res.status(403).json({ error: 'No store on this account' });
  if (!plans.hasFeature(db, vendorId, 'loyalty_cards')) {
    return res.status(403).json({
      error: 'Loyalty cards are not part of your plan. Ask Lavish Look to add them.',
      code: 'FEATURE_NOT_IN_PLAN', feature: 'loyalty_cards',
    });
  }
  const { on, orders, percent } = req.body || {};
  loyalty.updateStoreCard(db, vendorId, { on, orders, percent });
  res.json(loyalty.storeOverview(db, vendorId));
}));

// ---- Admin ---------------------------------------------------------------

router.get('/admin', requireAuth(['admin']), v.handle(async (req, res) => {
  res.json(loyalty.adminOverview(req.app.locals.db));
}));

router.put('/admin', requireAuth(['admin']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  loyalty.saveSettings(db, req.body || {});
  res.json(loyalty.adminOverview(db));
}));

/** Admin changes one store's card (works even if the store's plan lacks it). */
router.put('/admin/stores/:vendorId', requireAuth(['admin']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const { on, orders, percent } = req.body || {};
  const card = loyalty.updateStoreCard(db, req.params.vendorId, { on, orders, percent }, { byAdmin: true });
  if (!card) return res.status(404).json({ error: 'Store not found' });
  res.json({ card });
}));

module.exports = router;
