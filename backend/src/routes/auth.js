const express = require('express');
const bcrypt = require('bcryptjs');
const { v4: uuid } = require('uuid');
const { requireAuth, signToken, closeSession, readToken } = require('../middleware/auth');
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
const accountCodes = require('../lib/accountCodes');
const codeSender = require('../services/accountCodeSender');

const router = express.Router();

// Brute-force protection: 10 failed logins per IP+email per 15 minutes, and
// 20 registrations per IP per hour.
const loginLimiter = createLimiter({ windowMs: 15 * 60 * 1000, max: 10 });
const registerLimiter = createLimiter({ windowMs: 60 * 60 * 1000, max: 20 });
const codeLimiter = createLimiter({ windowMs: 15 * 60 * 1000, max: 15 });
const socialLimiter = createLimiter({ windowMs: 15 * 60 * 1000, max: 30 });
// 1.54.0: wrong passwords are also counted per account (from any network) and
// per network (for any account), so guessing from many phones, or trying many
// emails from one place, is stopped too. Only wrong tries count, and the
// numbers are high enough that a shared mobile network is not blocked.
const accountFailLimiter = createLimiter({ windowMs: 60 * 60 * 1000, max: 30 });
const networkFailLimiter = createLimiter({ windowMs: 15 * 60 * 1000, max: 100 });
const changePasswordLimiter = createLimiter({ windowMs: 15 * 60 * 1000, max: 10 });
// 1.57.0: codes for a new username/password and for "Forgot password".
const codeSendLimiter = createLimiter({ windowMs: 15 * 60 * 1000, max: 5 }); // per account
const forgotLimiter = createLimiter({ windowMs: 15 * 60 * 1000, max: 8 }); // per network
const peek = (limiter, key) => limiter.count(key);
const isStaff = (user) => user && (user.role === 'admin' || user.role === 'vendor');
const langOf = (body) => (body && body.lang === 'ar' ? 'ar' : 'en');

// Sign-in name: the email, or (1.57.0) the username the account chose.
function findByLogin(db, login) {
  const raw = String(login ?? '');
  const clean = raw.trim().toLowerCase();
  if (!clean) return null;
  // Exact match first (legacy rows may have mixed case), then case-insensitive.
  return db.get('SELECT * FROM users WHERE email = ?', [raw])
    || db.get('SELECT * FROM users WHERE lower(email) = ?', [clean])
    || (clean.includes('@') ? null : db.get('SELECT * FROM users WHERE username = ?', [clean]));
}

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
  const out = { token, userId: user.id, role: user.role, vendorId: user.vendor_id };
  // 1.58.0: the dashboards sign out by themselves after this long without use.
  if ((user.role === 'admin' || user.role === 'vendor') && config.dashboardIdleMinutes > 0) out.idleMinutes = config.dashboardIdleMinutes;
  res.json(out);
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
    username: row.username || null,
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
  const user = findByLogin(db, email);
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

  // 1.57.0: the password was given by an admin. Nothing opens until the
  // account has chosen its own username and password (POST /auth/setup/...).
  if (isStaff(user) && Number(user.must_setup) === 1) {
    return res.json({
      needsSetup: true,
      setupToken: accountCodes.openTicket(user.id),
      role: user.role,
      username: user.username || null,
    });
  }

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

// --- 1.57.0: stores and admins choose their own username and password -------
// (owner, 2026-12-21: "I give them the first username and password; after the
// first sign-in they make their own, with a code from WhatsApp they must type
// within 2 minutes; nobody, not even the admin, knows the new password".)

// Is this username free? Emails always have an "@" and usernames never do,
// so a username can only clash with another username.
const usernameTaken = (db, username, userId) =>
  Boolean(db.get('SELECT id FROM users WHERE username = ? AND id != ?', [username, userId]));

// Rules for a password the account chooses itself. Returns an error or null.
async function ownPasswordProblem(user, password, username) {
  const weak = passwordProblem(password, user.role);
  if (weak) return weak;
  const lower = String(password).toLowerCase();
  if (lower === String(user.email).toLowerCase() || (username && lower === username)) {
    return 'The password cannot be the same as your username or email';
  }
  if (await bcrypt.compare(String(password), user.password_hash)) {
    return 'Choose a new password, not the one you were given';
  }
  return null;
}

// Step 1: the new username and password. Sends the code (WhatsApp, 2 minutes).
// Calling it again sends a fresh code ("Send again").
router.post('/setup/start', v.handle(async (req, res) => {
  const { setupToken, username, newPassword } = req.body || {};
  const db = req.app.locals.db;
  const userId = accountCodes.ticketUser(setupToken);
  const user = userId ? db.get('SELECT * FROM users WHERE id = ?', [userId]) : null;
  if (!user || !isStaff(user) || Number(user.must_setup) !== 1 || user.status === 'disabled'
    || (user.role === 'admin' && !cameThroughAdminDoor(req))) {
    return res.status(401).json({ error: 'Please sign in again.', code: 'SETUP_EXPIRED' });
  }
  const name = accountCodes.cleanUsername(username);
  if (name.error) return res.status(400).json({ error: name.error, field: 'username', code: 'USERNAME_INVALID' });
  if (usernameTaken(db, name.username, user.id)) {
    return res.status(409).json({ error: 'This username is taken. Please choose another.', field: 'username', code: 'USERNAME_TAKEN' });
  }
  const problem = await ownPasswordProblem(user, newPassword, name.username);
  if (problem) return res.status(400).json({ error: problem, field: 'newPassword', code: 'PASSWORD_WEAK' });

  if (!codeSendLimiter.hit(user.id).allowed) {
    return res.status(429).json({ error: 'Too many codes. Please wait 15 minutes.', code: 'TOO_MANY_TRIES' });
  }
  const passwordHash = await bcrypt.hash(String(newPassword), 10);
  const { challenge, code, expiresInSec } = accountCodes.start('setup', user.id, { username: name.username, passwordHash });
  const sent = await codeSender.sendCode(db, user, code, { lang: langOf(req.body), purpose: 'setup' });
  if (!sent) {
    return res.status(503).json({
      error: 'We could not send the code. Please ask Lavish to check the mobile number on your account.',
      code: 'CODE_NOT_SENT',
    });
  }
  res.json({ challenge, channel: sent.channel, sentTo: sent.sentTo, expiresInSec });
}));

// Step 2: the code. Saves the username and password and signs the account in.
router.post('/setup/confirm', v.handle(async (req, res) => {
  const { challenge, code } = req.body || {};
  if (!codeLimiter.hit(clientIp(req)).allowed) {
    return res.status(429).json({ error: 'Too many tries. Please wait 15 minutes.', code: 'TOO_MANY_TRIES' });
  }
  const result = accountCodes.check('setup', challenge, code);
  if (result.error) return res.status(401).json({ error: result.error, code: result.expired ? 'CODE_EXPIRED' : 'WRONG_CODE' });
  const db = req.app.locals.db;
  const user = db.get('SELECT * FROM users WHERE id = ?', [result.userId]);
  if (!user || !isStaff(user) || Number(user.must_setup) !== 1 || user.status === 'disabled'
    || (user.role === 'admin' && !cameThroughAdminDoor(req))) {
    return res.status(401).json({ error: 'Please sign in again.', code: 'SETUP_EXPIRED' });
  }
  if (usernameTaken(db, result.data.username, user.id)) {
    return res.status(409).json({ error: 'This username is taken. Please choose another.', field: 'username', code: 'USERNAME_TAKEN' });
  }
  db.run(
    'UPDATE users SET username = ?, password_hash = ?, must_setup = 0, password_set_at = ? WHERE id = ?',
    [result.data.username, result.data.passwordHash, new Date().toISOString(), user.id],
  );
  accountCodes.closeTickets(user.id);
  revokeSessions(db, user.id); // anything signed in with the first password is signed out
  finishLogin(db, db.get('SELECT * FROM users WHERE id = ?', [user.id]), res);
}));

// --- 1.57.0: "Forgot password" for stores and admins ------------------------
// Step 1: the email or username. The answer is always the same, so nobody can
// test which accounts exist; the code is only sent when the account is real.
router.post('/forgot', v.handle(async (req, res) => {
  const login = String(req.body?.email ?? '').trim();
  if (!login) return res.status(400).json({ error: 'Type your email or username' });
  if (!forgotLimiter.hit(clientIp(req)).allowed) {
    return res.status(429).json({ error: 'Too many tries. Please wait 15 minutes.', code: 'TOO_MANY_TRIES' });
  }
  const db = req.app.locals.db;
  const user = findByLogin(db, login);
  const real = user && isStaff(user) && user.status !== 'disabled'
    && (user.role !== 'admin' || cameThroughAdminDoor(req))
    && codeSendLimiter.hit(user.id).allowed;
  if (!real) return res.json({ ok: true, ...accountCodes.decoy() });
  const { challenge, code, expiresInSec } = accountCodes.start('forgot', user.id);
  // Not waited for: a real account answers as fast as an unknown one.
  codeSender.sendCode(db, user, code, { lang: langOf(req.body), purpose: 'forgot' })
    .catch((e) => console.error('[auth] forgot-password code failed:', e.message));
  res.json({ ok: true, challenge, expiresInSec });
}));

// Step 2: the code and the new password. Signs the account in.
router.post('/forgot/confirm', v.handle(async (req, res) => {
  const { challenge, code, newPassword } = req.body || {};
  if (!codeLimiter.hit(clientIp(req)).allowed) {
    return res.status(429).json({ error: 'Too many tries. Please wait 15 minutes.', code: 'TOO_MANY_TRIES' });
  }
  // Checked before the code so a short password does not use up the code.
  const weak = passwordProblem(newPassword, 'vendor');
  if (weak) return res.status(400).json({ error: weak, field: 'newPassword', code: 'PASSWORD_WEAK' });
  const result = accountCodes.check('forgot', challenge, code);
  if (result.error) return res.status(401).json({ error: result.error, code: result.expired ? 'CODE_EXPIRED' : 'WRONG_CODE' });
  const db = req.app.locals.db;
  const user = db.get('SELECT * FROM users WHERE id = ?', [result.userId]);
  if (!user || !isStaff(user) || user.status === 'disabled' || (user.role === 'admin' && !cameThroughAdminDoor(req))) {
    return res.status(401).json({ error: 'This code has expired. Please ask for a new one.', code: 'CODE_EXPIRED' });
  }
  const lower = String(newPassword).toLowerCase();
  if (lower === String(user.email).toLowerCase() || (user.username && lower === user.username)) {
    return res.status(400).json({ error: 'The password cannot be the same as your username or email', field: 'newPassword', code: 'PASSWORD_WEAK' });
  }
  const hash = await bcrypt.hash(String(newPassword), 10);
  db.run('UPDATE users SET password_hash = ?, must_setup = 0, password_set_at = ? WHERE id = ?',
    [hash, new Date().toISOString(), user.id]);
  accountCodes.closeTickets(user.id);
  revokeSessions(db, user.id);
  accountFailLimiter.reset(String(user.email).toLowerCase());
  finishLogin(db, db.get('SELECT * FROM users WHERE id = ?', [user.id]), res);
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

// 1.58.0: Sign out in a dashboard ends that sign-in on the server too. It
// always answers the same, also for a sign-in that already ended.
router.post('/logout', (req, res) => {
  const token = readToken(req);
  if (token) closeSession(token);
  res.json({ ok: true });
});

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
  db.run('UPDATE users SET password_hash = ?, password_set_at = ? WHERE id = ?', [hash, new Date().toISOString(), req.user.id]);
  // Every other device is signed out; this one gets a fresh sign-in.
  revokeSessions(db, req.user.id);
  const fresh = db.get('SELECT * FROM users WHERE id = ?', [req.user.id]);
  res.json({ ok: true, token: signToken(fresh) });
}));

module.exports = router;
module.exports.publicUser = publicUser;
module.exports._limiters = { codeSendLimiter, forgotLimiter, codeLimiter, loginLimiter, accountFailLimiter, networkFailLimiter, changePasswordLimiter };
