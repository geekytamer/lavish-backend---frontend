const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { adminStats, adminInsights } = require('../lib/stats');
const { getSetting, setSetting, defaultCommissionRate } = require('../lib/settings');
const notify = require('../services/notify');
const v = require('../lib/validate');
const messageTexts = require('../lib/messageTexts');
const whatsappService = require('../services/whatsapp');
const config = require('../config');
const plans = require('../lib/plans');
const prices = require('../lib/prices');
const expenses = require('../lib/expenses');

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
// 1.32.0: store plans (Basic, Plus, Pro): what each plan gives a store, and
// how many stores are on each.
function plansWithCounts(db, data) {
  const counts = Object.fromEntries(db.all('SELECT plan, COUNT(*) AS n FROM vendors GROUP BY plan').map((r) => [r.plan || '', r.n]));
  return { ...data, plans: data.plans.map((p) => ({ ...p, stores: counts[p.id] || 0 })), noPlanStores: counts[''] || 0 };
}

router.get('/plans', v.handle(async (req, res) => {
  const db = req.app.locals.db;
  res.json(plansWithCounts(db, plans.loadPlans(db)));
}));

router.put('/plans', v.handle(async (req, res) => {
  const db = req.app.locals.db;
  res.json(plansWithCounts(db, plans.savePlans(db, req.body || {})));
}));

// 1.45.0: Lavish Look's own running costs (Expenses page) and their payments.
router.get('/expenses', v.handle(async (req, res) => {
  res.json(expenses.overview(req.app.locals.db));
}));

router.post('/expenses', v.handle(async (req, res) => {
  const db = req.app.locals.db;
  expenses.create(db, req.body || {});
  res.status(201).json(expenses.overview(db));
}));

router.patch('/expenses/:id', v.handle(async (req, res) => {
  const db = req.app.locals.db;
  expenses.update(db, req.params.id, req.body || {});
  res.json(expenses.overview(db));
}));

router.delete('/expenses/:id', v.handle(async (req, res) => {
  const db = req.app.locals.db;
  expenses.remove(db, req.params.id);
  res.json(expenses.overview(db));
}));

router.post('/expenses/:id/paid', v.handle(async (req, res) => {
  const db = req.app.locals.db;
  expenses.markPaid(db, req.params.id, req.body || {});
  res.json(expenses.overview(db));
}));

router.delete('/expense-payments/:id', v.handle(async (req, res) => {
  const db = req.app.locals.db;
  expenses.removePayment(db, req.params.id);
  res.json(expenses.overview(db));
}));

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

// 1.48.0: Lavish income by month: subscriptions (Basic, Pro) and order fees.
router.get('/income', v.handle(async (req, res) => {
  res.json(require('../lib/income').income(req.app.locals.db, { months: req.query.months }));
}));

// 1.35.0: every price in one place (dashboard page "Prices"). The
// commission (%) is its own setting and is edited here too.
function pricesOut(db) {
  return { ...prices.loadPrices(db), commissionRate: defaultCommissionRate(db) };
}

router.get('/prices', v.handle(async (req, res) => {
  res.json(pricesOut(req.app.locals.db));
}));

router.put('/prices', v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const body = req.body || {};
  if (body.commissionRate != null && body.commissionRate !== '') {
    setSetting(db, 'commission_rate', v.number('commissionRate', body.commissionRate, { min: 0, max: 100 }));
  }
  prices.savePrices(db, body);
  res.json(pricesOut(db));
}));

// Message texts (1.17.0): the words of the notifications, phone pushes and
// customer emails, in English and Arabic. Empty = our default text.
router.get('/messages', v.handle(async (req, res) => {
  res.json({ messages: messageTexts.listForAdmin(req.app.locals.db), whatsappReady: whatsappService.enabled() });
}));

router.put('/messages', v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const input = (req.body || {}).texts;
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new v.ValidationError('texts', 'texts must be an object');
  }
  messageTexts.saveCustom(db, input);
  res.json({ messages: messageTexts.listForAdmin(db), whatsappReady: whatsappService.enabled() });
}));

// Send one message to many people (1.19.0): all customers (phone app),
// all stores (dashboard bell) or everyone. English title is required.
const BROADCAST_TO = ['customers', 'stores', 'everyone'];
router.post('/broadcast', v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const body = req.body || {};
  v.oneOf('to', body.to, BROADCAST_TO);
  const titleEn = v.text('titleEn', body.titleEn, 80);
  if (!titleEn) throw new v.ValidationError('titleEn', 'Write a title in English');
  const link = v.text('link', body.link, 140) || '';
  if (link && !/^(store|vendor|product|tag):[^\s]{1,120}$/.test(link)) throw new v.ValidationError('link', 'Link must be store:, product: or tag:');
  const msg = {
    to: body.to,
    title: { en: titleEn, ar: v.text('titleAr', body.titleAr, 80) || '' },
    body: { en: v.text('bodyEn', body.bodyEn, 300) || '', ar: v.text('bodyAr', body.bodyAr, 300) || '' },
    link,
    viaWhatsapp: body.whatsapp === true,
  };
  const result = await notify.broadcast(db, msg);
  let log = [];
  try { log = JSON.parse(getSetting(db, 'broadcast_log', '[]')); } catch (e) { log = []; }
  if (!Array.isArray(log)) log = [];
  // 1.27.0: the link is kept, and a resend says which send it repeats, so
  // the admin can send any past message again from "Sent before".
  const resendOf = v.text('resendOf', body.resendOf, 40) || '';
  const entry = {
    at: new Date().toISOString(), to: msg.to, ...(msg.viaWhatsapp ? { viaWhatsapp: true } : {}), titleEn, titleAr: msg.title.ar, bodyEn: msg.body.en, bodyAr: msg.body.ar, link,
    ...(resendOf ? { resendOf } : {}), ...result,
  };
  setSetting(db, 'broadcast_log', JSON.stringify([entry, ...log].slice(0, 20)));
  res.status(201).json(entry);
}));

router.get('/broadcast', v.handle(async (req, res) => {
  const db = req.app.locals.db;
  let log = [];
  try { log = JSON.parse(getSetting(db, 'broadcast_log', '[]')); } catch (e) { log = []; }
  const count = (sql) => db.get(sql)?.n || 0;
  res.json({
    // 1.44.0: WhatsApp progress of each send (sent, waiting for tomorrow's limit, failed).
    sent: (Array.isArray(log) ? log : []).map((s) => (s.viaWhatsapp && s.broadcastId ? { ...s, whatsappProgress: notify.broadcastProgress(db, s.broadcastId) } : s)),
    reach: {
      customers: count("SELECT COUNT(*) AS n FROM users WHERE role = 'customer' AND COALESCE(status, 'active') != 'disabled' AND email NOT LIKE '%@demo.lavishlook.app'"),
      stores: count("SELECT COUNT(*) AS n FROM vendors WHERE (status IS NULL OR status = 'active') AND id NOT LIKE 'v-demo-%'"),
      phones: count("SELECT COUNT(*) AS n FROM device_tokens"),
      // 1.44.0: how many WhatsApp numbers "Send to many" would reach.
      whatsappCustomers: notify.broadcastPhones(db, {
        customers: db.all("SELECT id FROM users WHERE role = 'customer' AND COALESCE(status, 'active') != 'disabled' AND email NOT LIKE '%@demo.lavishlook.app'").map((r) => r.id),
      }).length,
      whatsappStores: notify.broadcastPhones(db, {
        stores: db.all("SELECT id FROM vendors WHERE (status IS NULL OR status = 'active') AND id NOT LIKE 'v-demo-%'").map((r) => r.id),
      }).length,
    },
    whatsappReady: whatsappService.enabled(),
    whatsappDailyLimit: config.whatsappDailyLimit,
  });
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
