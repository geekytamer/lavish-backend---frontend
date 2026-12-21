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
const social = require('../lib/socialAuth');

const router = express.Router();

// Brute-force protection: 10 failed logins per IP+email per 15 minutes, and
// 20 registrations per IP per hour.
const loginLimiter = createLimiter({ windowMs: 15 * 60 * 1000, max: 10 });
const registerLimiter = createLimiter({ windowMs: 60 * 60 * 1000, max: 20 });
const codeLimiter = createLimiter({ windowMs: 15 * 60 * 1000, max: 15 });
const socialLimiter = createLimiter({ windowMs: 15 * 60 * 1000, max: 30 });
// 1.53.0: wrong passwords are also counted per account (from any network) and
// per network (for any account), so guessing from many phones, or trying many
// emails from one place, is stopped too. Only wrong tries count, and the
// numbers are high enough that a shared mobile network is not blocked.
const accountFailLimiter = createLimiter({ windowMs: 60 * 60 * 1000, max: 30 });
const networkFailLimiter = createLimiter({ windowMs: 15 * 60 * 1000, max: 100 });
const changePasswordLimiter = createLimiter({ windowMs: 15 * 60 * 1000, max: 10 });
const peek = (limiter, key) => limiter.count(key);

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

function finishLogin(db, user, res) {
  db.run('UPDATE users SET last_login_at = ? WHERE id = ?', [new Date().toISOString(), user.id]);
  const token = signToken(user);
  res.json({ token, userId: user.id, role: user.role, vendorId: user.vendor_id });
}

function publicUser(row) {
  const placeholder = /@no-email\.lavishlook\.app$/i.test(row.email || '');
  return {
    id: row.id,
    email: placeholder ? null : row.email,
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

  const account = String(email).trim().toLowerCase();
  const key = `${clientIp(req)}:${account}`;
  const attempt = loginLimiter.hit(key);
  const tooMany = !attempt.allowed
    || peek(accountFailLimiter, account) >= 30
    || peek(networkFailLimiter, clientIp(req)) >= 100;
  if (tooMany) {
    res.set('Retry-After', String(attempt.retryAfterSec));
    return res.status(429).json({ error: 'Too many login attempts. Please try again later.', code: 'TOO_MANY_TRIES' });
  }
  const failed = () => {
    accountFailLimiter.hit(account);
    networkFailLimiter.hit(clientIp(req));
    return res.status(401).json({ error: 'Invalid credentials' });
  };

  const db = req.app.locals.db;
  // Exact match first (legacy rows may have mixed case), then case-insensitive.
  const user =
    db.get('SELECT * FROM users WHERE email = ?', [email]) ||
    db.get('SELECT * FROM users WHERE lower(email) = ?', [String(email).trim().toLowerCase()]);
  const ok = await bcrypt.compare(String(password), user ? user.password_hash : DUMMY_HASH);
  if (!user || !ok) return failed();
  // Admins only sign in through the hidden admin dashboard. Anywhere else the
  // answer is the same as a wrong password, so it gives nothing away.
  if (user.role === 'admin' && !cameThroughAdminDoor(req)) return failed();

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
  finishLogin(db, user, res);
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
  finishLogin(db, user, res);
}));

// 1.49.0: which "Continue with ..." buttons the app shows. The IDs are public
// (they are inside every copy of the app anyway); nothing secret is sent.
router.get('/providers', (req, res) => {
  const appleWeb = config.appleServiceId
    ? { clientId: config.appleServiceId, redirectUri: appleRedirectUri(req) }
    : null;
  res.json({
    google: social.enabled('google')
      ? { serverClientId: config.googleWebClientId || null, iosClientId: config.googleIosClientId || null }
      : null,
    apple: social.enabled('apple') ? { ios: Boolean(config.appleBundleId), android: appleWeb } : null,
  });
});

function appleRedirectUri(req) {
  const base = (config.publicUrl || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  return `${base}/api/auth/apple/callback`;
}

// Apple's web sign-in (used on Android) posts its answer here; we hand it to
// the app through an Android "intent" link that only our app opens.
router.post('/apple/callback', express.urlencoded({ extended: false, limit: '20kb' }), (req, res) => {
  const allowed = ['code', 'id_token', 'state', 'user', 'error'];
  const params = new URLSearchParams();
  for (const k of allowed) {
    if (typeof req.body?.[k] === 'string') params.set(k, req.body[k]);
  }
  const pkg = config.androidPackage.replace(/[^A-Za-z0-9._]/g, '');
  res.redirect(303, `intent://callback?${params.toString()}#Intent;package=${pkg};scheme=signinwithapple;end`);
});

// A random password nobody knows: accounts made with Apple or Google have no
// password until the customer sets one (they sign in with the button).
async function unusablePasswordHash() {
  return bcrypt.hash(`social:${require('crypto').randomBytes(32).toString('hex')}`, 10);
}

// 1.49.0: "Continue with Google / Apple". Signs in, or makes a new customer
// account the first time. Body: { provider: 'google'|'apple', idToken,
// nonce? (Apple), name? (Apple sends the name only the very first time) }.
router.post('/social', v.handle(async (req, res) => {
  const { provider, idToken, nonce, name } = req.body || {};
  if (!socialLimiter.hit(clientIp(req)).allowed) {
    return res.status(429).json({ error: 'Too many tries. Please wait a few minutes.' });
  }
  if (!['google', 'apple'].includes(provider)) {
    return res.status(400).json({ error: 'Unknown sign-in provider', code: 'SOCIAL_UNKNOWN' });
  }
  if (!social.enabled(provider)) {
    return res.status(503).json({ error: 'This sign-in is not available yet.', code: 'SOCIAL_OFF' });
  }
  let who;
  try {
    who = await social.verifyIdToken(provider, idToken, { nonce });
  } catch (e) {
    if (e instanceof social.SocialTokenError) {
      return res.status(401).json({ error: e.message, code: 'SOCIAL_TOKEN' });
    }
    throw e;
  }
  const cleanName = v.text('name', typeof name === 'string' ? name : null, 100);
  const db = req.app.locals.db;
  const now = new Date().toISOString();

  let user = null;
  let isNew = false;
  let linked = false;
  let login = db.get('SELECT user_id FROM user_logins WHERE provider = ? AND subject = ?', [provider, who.subject]);
  if (login) user = db.get('SELECT * FROM users WHERE id = ?', [login.user_id]);
  if (login && !user) {
    // The account was deleted; start again as if new.
    db.run('DELETE FROM user_logins WHERE provider = ? AND subject = ?', [provider, who.subject]);
    login = null;
  }

  if (!user && who.email && who.emailVerified) {
    // Same email as an account made with a password: it's the same person
    // (Google/Apple proved they own that email), so both ways open it.
    const existing = db.get('SELECT * FROM users WHERE lower(email) = ?', [who.email]);
    if (existing) {
      if (existing.role !== 'customer') {
        // Store and admin accounts keep signing in with their password only.
        return res.status(409).json({
          error: 'This email belongs to a store account. Please use another account.',
          code: 'SOCIAL_EMAIL_NOT_CUSTOMER',
        });
      }
      user = existing;
      linked = true;
    }
  }

  if (!user) {
    // Apple can hide the email entirely; the account then gets a placeholder
    // email that never receives mail (the app asks for nothing else).
    const email = who.email || `${provider}.${social.sha256(who.subject).slice(0, 20)}@no-email.lavishlook.app`;
    if (db.get('SELECT id FROM users WHERE lower(email) = ?', [email])) {
      // Email taken but not proven (unverified): never join the two.
      return res.status(409).json({
        error: 'An account with this email already exists. Sign in with your email and password.',
        code: 'SOCIAL_EMAIL_TAKEN',
      });
    }
    const id = uuid();
    db.run(
      'INSERT INTO users (id, email, password_hash, role, vendor_id, created_at, name, phone, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, email, await unusablePasswordHash(), 'customer', null, now, cleanName, null, 'active'],
    );
    user = db.get('SELECT * FROM users WHERE id = ?', [id]);
    isNew = true;
  }

  if (user.role !== 'customer') {
    return res.status(409).json({
      error: 'This email belongs to a store account. Please use another account.',
      code: 'SOCIAL_EMAIL_NOT_CUSTOMER',
    });
  }
  if (user.status === 'disabled') {
    return res.status(403).json({ error: 'This account has been disabled', code: 'ACCOUNT_DISABLED' });
  }

  if (login) {
    db.run('UPDATE user_logins SET last_used_at = ?, email = COALESCE(?, email) WHERE provider = ? AND subject = ?',
      [now, who.email, provider, who.subject]);
  } else {
    db.run('INSERT INTO user_logins (provider, subject, user_id, email, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?)',
      [provider, who.subject, user.id, who.email, now, now]);
  }
  if (cleanName && !user.name) db.run('UPDATE users SET name = ? WHERE id = ?', [cleanName, user.id]);

  db.run('UPDATE users SET last_login_at = ? WHERE id = ?', [now, user.id]);
  const fresh = db.get('SELECT * FROM users WHERE id = ?', [user.id]);
  res.status(isNew ? 201 : 200).json({
    token: signToken(fresh),
    userId: fresh.id,
    role: fresh.role,
    vendorId: null,
    user: publicUser(fresh),
    isNew,
    linked,
    // Gifts are found by mobile, so the app asks for it once (can be skipped).
    needsMobile: !fresh.phone,
  });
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
  if (!changePasswordLimiter.hit(req.user.id).allowed) {
    return res.status(429).json({ error: 'Too many tries. Please wait 15 minutes.', code: 'TOO_MANY_TRIES' });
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
  res.json({ ok: true, token: signToken(fresh) });
}));

module.exports = router;
module.exports.publicUser = publicUser;
module.exports._limiters = { loginLimiter, accountFailLimiter, networkFailLimiter, changePasswordLimiter };
