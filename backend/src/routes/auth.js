const express = require('express');
const bcrypt = require('bcryptjs');
const { v4: uuid } = require('uuid');
const { requireAuth, signToken } = require('../middleware/auth');
const { clientIp } = require('../lib/adGuard');
const { createLimiter } = require('../lib/rateLimit');
const v = require('../lib/validate');

const router = express.Router();

// Brute-force protection: 10 failed logins per IP+email per 15 minutes, and
// 20 registrations per IP per hour.
const loginLimiter = createLimiter({ windowMs: 15 * 60 * 1000, max: 10 });
const registerLimiter = createLimiter({ windowMs: 60 * 60 * 1000, max: 20 });

const MIN_PASSWORD = 6;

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
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
    return res.status(400).json({ error: `Password must be at least ${MIN_PASSWORD} characters` });
  }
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
  if (!user) return res.status(401).json({ error: 'Invalid credentials' });

  const ok = await bcrypt.compare(String(password), user.password_hash);
  if (!ok) return res.status(401).json({ error: 'Invalid credentials' });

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
  db.run('UPDATE users SET last_login_at = ? WHERE id = ?', [new Date().toISOString(), user.id]);
  const token = signToken(user);
  res.json({ token, userId: user.id, role: user.role, vendorId: user.vendor_id });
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

router.post('/change-password', requireAuth(), v.handle(async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: 'currentPassword and newPassword are required' });
  }
  if (typeof newPassword !== 'string' || newPassword.length < MIN_PASSWORD) {
    return res.status(400).json({ error: `Password must be at least ${MIN_PASSWORD} characters`, field: 'newPassword' });
  }
  const db = req.app.locals.db;
  const row = db.get('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
  const ok = await bcrypt.compare(String(currentPassword), row.password_hash);
  if (!ok) return res.status(400).json({ error: 'Current password is incorrect', field: 'currentPassword' });
  const hash = await bcrypt.hash(newPassword, 10);
  db.run('UPDATE users SET password_hash = ? WHERE id = ?', [hash, req.user.id]);
  res.json({ ok: true });
}));

module.exports = router;
module.exports.publicUser = publicUser;
