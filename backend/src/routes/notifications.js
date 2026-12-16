// Notifications inbox (1.7.0) for every signed-in account:
//   customer -> their own (app), vendor -> their store's, admin -> the admin feed.
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const v = require('../lib/validate');
const { setSetting } = require('../lib/settings');
const notify = require('../services/notify');
const push = require('../services/push');
const { emailEnabled } = require('../services/email');

const router = express.Router();

function scope(user) {
  if (user.role === 'admin') return { where: "audience = 'admin'", args: [] };
  if (user.role === 'vendor') return { where: "audience = 'vendor' AND vendor_id = ?", args: [user.vendorId] };
  return { where: "audience = 'customer' AND user_id = ?", args: [user.id] };
}

function langOf(req) {
  const q = String(req.query.lang || '').toLowerCase();
  if (q === 'ar' || q === 'en') return q;
  return String(req.headers['accept-language'] || '').toLowerCase().startsWith('ar') ? 'ar' : 'en';
}

const unreadCount = (db, s) => db.get(`SELECT COUNT(*) AS n FROM notifications WHERE ${s.where} AND read_at IS NULL`, s.args)?.n || 0;

router.get('/', requireAuth(), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const s = scope(req.user);
  const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 100);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const where = req.query.unread === '1' ? `${s.where} AND read_at IS NULL` : s.where;
  const rows = db.all(
    `SELECT * FROM notifications WHERE ${where} ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`,
    [...s.args, limit, offset],
  );
  const total = db.get(`SELECT COUNT(*) AS n FROM notifications WHERE ${where}`, s.args)?.n || 0;
  const lang = langOf(req);
  res.json({
    notifications: rows.map((r) => notify.serialize(r, lang)),
    unread: unreadCount(db, s),
    total,
    hasMore: offset + rows.length < total,
    nextOffset: offset + rows.length,
  });
}));

// Cheap call for polling: how many unread, and the newest id (to spot new ones).
router.get('/unread-count', requireAuth(), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const s = scope(req.user);
  const latest = db.get(`SELECT id, created_at FROM notifications WHERE ${s.where} ORDER BY created_at DESC, rowid DESC LIMIT 1`, s.args);
  res.json({ unread: unreadCount(db, s), latestId: latest?.id || null, latestAt: latest?.created_at || null });
}));

router.post('/read-all', requireAuth(), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const s = scope(req.user);
  db.run(`UPDATE notifications SET read_at = ? WHERE ${s.where} AND read_at IS NULL`, [new Date().toISOString(), ...s.args]);
  res.json({ unread: 0 });
}));

// Phone push: the app registers its Firebase token after sign-in.
router.post('/devices', requireAuth(), v.handle(async (req, res) => {
  const token = v.text('token', req.body?.token, 4096);
  if (!token) return res.status(400).json({ error: 'token is required' });
  const platform = v.text('platform', req.body?.platform, 20) || null;
  const lang = req.body?.lang === 'ar' ? 'ar' : 'en';
  req.app.locals.db.run(
    `INSERT INTO device_tokens (token, user_id, platform, lang, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(token) DO UPDATE SET user_id = excluded.user_id, platform = excluded.platform,
       lang = excluded.lang, updated_at = excluded.updated_at`,
    [token, req.user.id, platform, lang, new Date().toISOString()],
  );
  // 1.33.0: gifts sent to this mobile before this phone signed in.
  if (req.user.role === 'customer') {
    try { notify.catchUpGifts(req.app.locals.db, req.user.id); } catch (e) { console.error('Gift catch-up failed', e?.message || e); }
  }
  res.status(201).json({ ok: true, pushEnabled: push.pushEnabled() });
}));

// Sign-out: stop pushing to this phone.
router.delete('/devices', requireAuth(), v.handle(async (req, res) => {
  const token = v.text('token', req.body?.token || req.query.token, 4096);
  if (token) req.app.locals.db.run('DELETE FROM device_tokens WHERE token = ? AND user_id = ?', [token, req.user.id]);
  res.json({ ok: true });
}));

// Admin: reminder schedule and status of email/push.
router.get('/settings', requireAuth(['admin']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  res.json({
    payoutReminders: notify.reminderSchedule(db),
    emailEnabled: emailEnabled(),
    pushEnabled: push.pushEnabled(),
    devices: db.get('SELECT COUNT(*) AS n FROM device_tokens')?.n || 0,
  });
}));

router.put('/settings', requireAuth(['admin']), v.handle(async (req, res) => {
  const value = req.body?.payoutReminders;
  v.oneOf('payoutReminders', value, notify.REMINDER_SCHEDULES);
  setSetting(req.app.locals.db, 'payout_reminders', value);
  res.json({ payoutReminders: value });
}));

// Admin: send payout reminders now for the last finished week/month (or a
// given date's period). Sends again even if this period was reminded before.
router.post('/payout-reminders', requireAuth(['admin']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const period = req.body?.period || 'week';
  v.oneOf('period', period, ['week', 'month']);
  const date = req.body?.date ? String(req.body.date) : notify.lastFinished(period).start;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new v.ValidationError('date', 'date must look like 2026-12-06');
  const result = await notify.payoutReminders(db, { period, date, force: true });
  res.json(result);
}));

router.post('/:id/read', requireAuth(), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const s = scope(req.user);
  const changed = db.run(
    `UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE id = ? AND ${s.where}`,
    [new Date().toISOString(), req.params.id, ...s.args],
  );
  if (!changed) return res.status(404).json({ error: 'Not found' });
  res.json({ unread: unreadCount(db, s) });
}));

module.exports = router;
