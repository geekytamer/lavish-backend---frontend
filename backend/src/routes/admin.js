const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { adminStats } = require('../lib/stats');
const v = require('../lib/validate');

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

module.exports = router;
