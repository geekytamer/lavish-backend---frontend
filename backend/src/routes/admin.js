const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { adminStats, adminInsights } = require('../lib/stats');
const { setSetting, defaultCommissionRate } = require('../lib/settings');
const v = require('../lib/validate');
const messageTexts = require('../lib/messageTexts');

const router = express.Router();

router.use(requireAuth(['admin']));

// Legacy overview (shape unchanged; used by the current dashboard).
router.get('/overview', v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const totals = db.get('SELECT COUNT(*) as count, SUM(total) as revenue FROM orders') || {};
  const rows = db.all(
    `SELECT v.*, COUNT(DISTINCT oi.order_id) AS orders, COALESCE(SUM(oi.line_total), 0) AS revenue
       FROM vendors v LEFT JOIN order_items oi ON oi.vendor_id = v.id
      GROUP BY v.id`,
  );
  const vendorStats = rows.map(({ orders, revenue, ...vendor }) => ({ vendor, orders: orders || 0, revenue: revenue || 0 }));
  res.json({
    revenue: totals.revenue || 0,
    orders: totals.count || 0,
    vendors: vendorStats.length,
    vendorStats,
  });
}));

// Real-data dashboard statistics (see lib/stats.js for the shape).
router.get('/stats', v.handle(async (req, res) => {
  const days = Math.min(Math.max(Number(req.query.days) || 30, 7), 365);
  res.json(adminStats(req.app.locals.db, { days }));
}));

// Full statistics for the admin Statistics page: money, every store, app
// traffic and ads, for the last `days` days (see adminInsights in lib/stats.js).
router.get('/insights', v.handle(async (req, res) => {
  const days = Math.min(Math.max(Number(req.query.days) || 30, 7), 365);
  res.json(adminInsights(req.app.locals.db, { days }));
}));

// Platform settings that only the admin controls.
router.get('/settings', v.handle(async (req, res) => {
  res.json({ commissionRate: defaultCommissionRate(req.app.locals.db) });
}));

router.patch('/settings', v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const { commissionRate } = req.body || {};
  if (commissionRate != null) {
    const rate = v.number('commissionRate', commissionRate, { min: 0, max: 100 });
    setSetting(db, 'commission_rate', rate);
  }
  res.json({ commissionRate: defaultCommissionRate(db) });
}));

// Message texts (1.17.0): the words of the notifications, phone pushes and
// customer emails, in English and Arabic. Empty = our default text.
router.get('/messages', v.handle(async (req, res) => {
  res.json({ messages: messageTexts.listForAdmin(req.app.locals.db) });
}));

router.put('/messages', v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const input = (req.body || {}).texts;
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new v.ValidationError('texts', 'texts must be an object');
  }
  messageTexts.saveCustom(db, input);
  res.json({ messages: messageTexts.listForAdmin(db) });
}));

// Give one store its own commission %, or `null` to use the platform default.
router.patch('/vendors/:id/commission', v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const existing = db.get('SELECT id FROM vendors WHERE id = ?', [req.params.id]);
  if (!existing) return res.status(404).json({ error: 'Vendor not found' });
  const raw = (req.body || {}).commissionRate;
  const rate = raw == null || raw === '' ? null : v.number('commissionRate', raw, { min: 0, max: 100 });
  db.run('UPDATE vendors SET commission_rate = ?, updated_at = ? WHERE id = ?', [rate, new Date().toISOString(), req.params.id]);
  res.json({ id: req.params.id, commissionRate: rate, defaultRate: defaultCommissionRate(db) });
}));

module.exports = router;
