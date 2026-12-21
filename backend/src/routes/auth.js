const express = require('express');
const bcrypt = require('bcryptjs');
const { v4: uuid } = require('uuid');
const { requireAuth, signToken } = require('../middleware/auth');
const { clientIp } = require('../lib/adGuard');
const { createLimiter } = require('../lib/rateLimit');
const v = require('../lib/validate');
const config = require('../config');
const mailer = require('../services/email');
const loginCodes = require('../lib/loginCodes');
const { passwordProblem } = require('../lib/passwords');
const { revokeSessions } = require('../middleware/auth');
const notify = require('../services/notify');

const router = express.Router();

// Brute-force protection: 10 failed logins per IP+email per 15 minutes, and
// 20 registrations per IP per hour.
const loginLimiter = createLimiter({ windowMs: 15 * 60 * 1000, max: 10 });
const registerLimiter = createLimiter({ windowMs: 60 * 60 * 1000, max: 20 });
const codeLimiter = createLimiter({ windowMs: 15 * 60 * 1000, max: 15 });

// Compared against when the email is unknown, so a wrong email takes as long
// as a wrong password and nobody can test which emails have accounts.
const DUMMY_HASH = bcrypt.hashSync('lavish-no-such-account', 10);

// 1.23.0: the admin dashboard sends its secret word in this header. When the
// server has ADMIN_DOOR set, admin accounts can't sign in from anywhere else.
function cameThroughAdminDoor(req) {
  if (!config.adminDoor) return true;
  const sent = Buffer.from(String(req.get('X-Lavish-Door') || ''));
  const want = Buffer.from(config.adminDoor);
  return sent.length === want.length && require('crypto').timingSafeEqual(sent, want);
}

// 1.40.0: the Lavish Business app sends X-Lavish-App: business.
const appOf = (req) => (String(req.get('X-Lavish-App') || '').toLowerCase() === 'business' ? 'business' : null);

function finishLogin(db, user, res, req) {
  db.run('UPDATE users SET last_login_at = ? WHERE id = ?', [new Date().toISOString(), user.id]);
  const token = signToken(user, { app: req ? appOf(req) : null });
  res.json({ token, userId: user.id, role: user.role, vendorId: user.vendor_id });
}

function publicUser(row) {
  return {
    id: row.id,
    email: row.email,
    role: row.role,
    vendorId: row.vendor_id || null,
    name: row.name || null,
    phone: row.phone || null,
    status: row.status || 'active',
    createdAt: row.created_at,
  };
}

// Public sign-up creates CUSTOMER accounts only. Admin and vendor accounts are
// created by an admin (POST /users, POST /vendors).
router.post('/register', v.handle(async (req, res) => {
  const { email, password, role = 'customer', name, phone } = req.body || {};
  if (role !== 'customer') {
    return res.status(403).json({ error: 'Only customer accounts can be created through sign-up' });
  }
  if (!registerLimiter.hit(clientIp(req)).allowed) {
    return res.status(429).json({ error: 'Too many sign-ups from this network. Try again later.' });
  }
  if (!email || !password) return res.status(400).json({ error: 'Email and password are required' });
  const weak = passwordProblem(password, 'customer');
  if (weak) return res.status(400).json({ error: weak, field: 'password' });
  const cleanEmail = v.email('email', email);
  const cleanName = v.text('name', name, 100);
  const cleanPhone = v.phone('phone', phone);

  const db = req.app.locals.db;
  const existing = db.get('SELECT id FROM users WHERE lower(email) = ?', [cleanEmail]);
  if (existing) return res.status(409).json({ error: 'Email already registered' });

  const hash = await bcrypt.hash(password, 10);
  const userId = uuid();
  db.run(
    'INSERT INTO users (id, email, password_hash, role, vendor_id, created_at, name, phone, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [userId, cleanEmail, hash, 'customer', null, new Date().toISOString(), cleanName, cleanPhone, 'active'],
  );
  const token = signToken({ id: userId, role: 'customer', vendor_id: null });
  return res.status(201).json({
    ok: true,
    token,
    userId,
    role: 'customer',
    vendorId: null,
    message: 'Registration successful',
  });
}));

router.post('/login', v.handle(async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'Email and password required' });

  const key = `${clientIp(req)}:${String(email).trim().toLowerCase()}`;
  const attempt = loginLimiter.hit(key);
  if (!attempt.allowed) {
    res.set('Retry-After', String(attempt.retryAfterSec));
    return res.status(429).json({ error: 'Too many login attempts. Please try again later.' });
  }

  const db = req.app.locals.db;
  // Exact match first (legacy rows may have mixed case), then case-insensitive.
  const user =
    db.get('SELECT * FROM users WHERE email = ?', [email]) ||
    db.get('SELECT * FROM users WHERE lower(email) = ?', [String(email).trim().toLowerCase()]);
  const ok = await bcrypt.compare(String(password), user ? user.password_hash : DUMMY_HASH);
  if (!user || !ok) return res.status(401).json({ error: 'Invalid credentials' });
  // Admins only sign in through the hidden admin dashboard. Anywhere else the
  // answer is the same as a wrong password, so it gives nothing away.
  if (user.role === 'admin' && !cameThroughAdminDoor(req)) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  if (user.status === 'disabled') {
    return res.status(403).json({ error: 'This account has been disabled', code: 'ACCOUNT_DISABLED' });
  }
  if (user.role === 'vendor') {
    const vendor = user.vendor_id ? db.get('SELECT status FROM vendors WHERE id = ?', [user.vendor_id]) : null;
    if (vendor && vendor.status === 'suspended') {
      return res.status(403).json({ error: 'Your store has been suspended. Please contact support.', code: 'VENDOR_SUSPENDED' });
    }
  }

  loginLimiter.reset(key);

  // 1.23.0: admins also type a 6-digit code sent to their email.
  if (user.role === 'admin' && config.adminEmailCode && mailer.emailEnabled()) {
    const { challenge, code } = loginCodes.start(user.id);
    const sent = await mailer.sendAdminLoginCode({ to: user.email, code });
    if (!sent) return res.status(503).json({ error: 'Could not send the sign-in code. Please try again in a minute.' });
    return res.json({ needsCode: true, challenge, sentTo: loginCodes.maskEmail(user.email) });
  }
  finishLogin(db, user, res, req);
}));

// Second step for admins: the code from the email.
router.post('/login/code', v.handle(async (req, res) => {
  const { challenge, code } = req.body || {};
  if (!codeLimiter.hit(clientIp(req)).allowed) {
    return res.status(429).json({ error: 'Too many tries. Please wait 15 minutes.' });
  }
  if (!cameThroughAdminDoor(req)) return res.status(401).json({ error: 'Wrong code' });
  const result = loginCodes.check(challenge, code);
  if (result.error) return res.status(401).json({ error: result.error, code: result.expired ? 'CODE_EXPIRED' : 'WRONG_CODE' });
  const db = req.app.locals.db;
  const user = db.get('SELECT * FROM users WHERE id = ?', [result.userId]);
  if (!user || user.role !== 'admin' || user.status === 'disabled') {
    return res.status(401).json({ error: 'Invalid credentials' });
  }
  finishLogin(db, user, res, req);
}));

router.get('/me', requireAuth(), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const row = db.get('SELECT * FROM users WHERE id = ?', [req.user.id]);
  const user = publicUser(row);
  if (row.vendor_id) {
    const vendor = db.get('SELECT id, name, status, status_reason FROM vendors WHERE id = ?', [row.vendor_id]);
    user.vendor = vendor || null;
  }
  res.json({ user });
}));

// 1.33.0: a customer adds or changes their name and mobile (gifts sent to
// that mobile then show in the app, with a notification).
router.patch('/me', requireAuth(['customer']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const body = req.body || {};
  const row = db.get('SELECT * FROM users WHERE id = ?', [req.user.id]);
  if (!row) return res.status(404).json({ error: 'Not found' });
  const name = 'name' in body ? (v.text('name', body.name, 100) || null) : row.name;
  const phone = 'phone' in body ? (v.phone('phone', body.phone) || null) : row.phone;
  db.run('UPDATE users SET name = ?, phone = ? WHERE id = ?', [name, phone, row.id]);
  if (phone && phone !== row.phone) notify.catchUpGifts(db, row.id);
  res.json({ user: publicUser(db.get('SELECT * FROM users WHERE id = ?', [row.id])) });
}));

router.post('/change-password', requireAuth(), v.handle(async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: 'currentPassword and newPassword are required' });
  }
  const weak = passwordProblem(newPassword, req.user.role);
  if (weak) return res.status(400).json({ error: weak, field: 'newPassword' });
  const db = req.app.locals.db;
  const row = db.get('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
  const ok = await bcrypt.compare(String(currentPassword), row.password_hash);
  if (!ok) return res.status(400).json({ error: 'Current password is incorrect', field: 'currentPassword' });
  const hash = await bcrypt.hash(newPassword, 10);
  db.run('UPDATE users SET password_hash = ? WHERE id = ?', [hash, req.user.id]);
  // Every other device is signed out; this one gets a fresh sign-in.
  revokeSessions(db, req.user.id);
  const fresh = db.get('SELECT * FROM users WHERE id = ?', [req.user.id]);
  res.json({ ok: true, token: signToken(fresh, { app: appOf(req) }) });
}));

module.exports = router;
module.exports.publicUser = publicUser;
