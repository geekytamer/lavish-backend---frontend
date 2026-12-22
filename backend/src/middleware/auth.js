const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../config');
const db = require('../db');

const ROLES = ['admin', 'vendor', 'customer'];

// 1.58.0: the dashboards mark requests sent while nobody is using the page.
const isQuiet = (req) => req.get('X-Lavish-Background') === '1';

function readToken(req) {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7) : null;
}

// 1.23.0: dashboard accounts (admin, store) get sign-ins that end on their
// own; customers keep the app setting (unset = stay signed in).
function expiresFor(role) {
  if (role === 'admin') return config.jwtExpiresAdmin;
  if (role === 'vendor') return config.jwtExpiresVendor;
  return config.jwtExpiresIn;
}

// 1.58.0: a dashboard sign-in (admin, store) also ends when nothing was done
// with it for DASHBOARD_IDLE_MINUTES (2 hours). Each sign-in has a row in
// dashboard_sessions with the time of its last request.
const isDashboardRole = (role) => role === 'admin' || role === 'vendor';
const idleMs = () => config.dashboardIdleMinutes * 60000;
// The last-request time is written at most once a minute per sign-in.
const TOUCH_EVERY_MS = 60000;

function openSession(userId) {
  const sid = crypto.randomBytes(16).toString('hex');
  const now = Date.now();
  db.run('INSERT INTO dashboard_sessions (sid, user_id, created_at, last_seen) VALUES (?, ?, ?, ?)', [sid, userId, now, now]);
  return sid;
}

// Returns true while the sign-in is still in use, and notes this request.
// quiet = a request the dashboard made by itself (checking for new
// notifications while nobody touches the page): it never counts as use.
function sessionAlive(sid, userId, quiet) {
  const row = sid ? db.get('SELECT last_seen FROM dashboard_sessions WHERE sid = ? AND user_id = ?', [sid, userId]) : null;
  if (!row) return false;
  const now = Date.now();
  if (now - Number(row.last_seen) > idleMs()) {
    db.run('DELETE FROM dashboard_sessions WHERE sid = ?', [sid]);
    return false;
  }
  if (!quiet && now - Number(row.last_seen) > TOUCH_EVERY_MS) {
    db.run('UPDATE dashboard_sessions SET last_seen = ? WHERE sid = ?', [now, sid]);
  }
  return true;
}

// Sign out pressed: this sign-in stops working at once.
function closeSession(token) {
  try {
    const decoded = jwt.verify(token, config.jwtSecret);
    if (decoded.sid) db.run('DELETE FROM dashboard_sessions WHERE sid = ?', [decoded.sid]);
  } catch (e) {
    // already ended
  }
}

// Housekeeping: forget sign-ins that ended on their own.
function clearIdleSessions() {
  db.run('DELETE FROM dashboard_sessions WHERE last_seen < ?', [Date.now() - idleMs()]);
}

function signToken(user) {
  const payload = {
    sub: user.id, role: user.role, vendorId: user.vendor_id || null, tv: Number(user.token_version || 0),
  };
  if (isDashboardRole(user.role) && config.dashboardIdleMinutes > 0) payload.sid = openSession(user.id);
  const expiresIn = expiresFor(user.role);
  return jwt.sign(payload, config.jwtSecret, expiresIn ? { expiresIn } : undefined);
}

// Signs the account out on every device (password changed, account disabled).
function revokeSessions(db, userId) {
  db.run('UPDATE users SET token_version = COALESCE(token_version, 0) + 1 WHERE id = ?', [userId]);
  db.run('DELETE FROM dashboard_sessions WHERE user_id = ?', [userId]);
}

// Verify the token AND re-load the account, so a deleted/disabled user or a
// changed role takes effect immediately instead of living on in an old token.
// Returns { user } or { status, error, code }.
function resolveUser(token, quiet = false) {
  let decoded;
  try {
    decoded = jwt.verify(token, config.jwtSecret);
  } catch (e) {
    return { status: 401, error: 'Invalid token' };
  }
  const row = db.get(
    'SELECT id, email, role, vendor_id, status, name, phone, token_version FROM users WHERE id = ?',
    [decoded.sub],
  );
  if (!row) return { status: 401, error: 'Account no longer exists' };
  // Dashboard accounts must have a sign-in that ends. Tokens made before
  // 1.23.0 never ended, so they are refused once and the person signs in again.
  if ((row.role === 'admin' || row.role === 'vendor') && expiresFor(row.role) && !decoded.exp) {
    return { status: 401, error: 'Session ended. Please sign in again.', code: 'SESSION_ENDED' };
  }
  if (row.status === 'disabled') {
    return { status: 403, error: 'Account disabled', code: 'ACCOUNT_DISABLED' };
  }
  // Signed out everywhere since this token was made (e.g. password changed).
  if (Number(decoded.tv || 0) !== Number(row.token_version || 0)) {
    return { status: 401, error: 'Session ended. Please sign in again.', code: 'SESSION_ENDED' };
  }
  // 1.58.0: nothing done for 2 hours (or signed out) = sign in again. Sign-ins
  // made before 1.58.0 have no session and are refused once.
  if (isDashboardRole(row.role) && config.dashboardIdleMinutes > 0 && !sessionAlive(decoded.sid, row.id, quiet)) {
    return { status: 401, error: 'You were signed out because nothing was done for a while. Please sign in again.', code: 'SESSION_IDLE' };
  }
  if (row.role === 'vendor') {
    const vendor = row.vendor_id ? db.get('SELECT id, status FROM vendors WHERE id = ?', [row.vendor_id]) : null;
    if (!vendor) return { status: 403, error: 'Store not found for this account', code: 'VENDOR_MISSING' };
    if (vendor.status === 'suspended') {
      return { status: 403, error: 'Your store has been suspended. Please contact support.', code: 'VENDOR_SUSPENDED' };
    }
  }
  return {
    user: {
      id: row.id,
      sub: row.id, // kept for routes that read req.user.sub
      email: row.email,
      role: row.role,
      vendorId: row.vendor_id || null,
      name: row.name || null,
      phone: row.phone || null,
    },
  };
}

// requireAuth()            -> any signed-in, active account
// requireAuth(['admin'])   -> only those roles
function requireAuth(roles = []) {
  return (req, res, next) => {
    const token = readToken(req);
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    const result = resolveUser(token, isQuiet(req));
    if (!result.user) return res.status(result.status).json({ error: result.error, code: result.code });
    if (roles.length && !roles.includes(result.user.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    req.user = result.user;
    next();
  };
}

// Attaches req.user when a valid token is sent; never rejects. Used by public
// endpoints that show more to admins/owners.
function optionalAuth(req, _res, next) {
  const token = readToken(req);
  if (token) {
    const result = resolveUser(token, isQuiet(req));
    if (result.user) req.user = result.user;
  }
  next();
}

const isAdmin = (req) => req.user?.role === 'admin';
const ownsVendor = (req, vendorId) =>
  isAdmin(req) || (req.user?.role === 'vendor' && req.user.vendorId === vendorId);

module.exports = { requireAuth, optionalAuth, signToken, revokeSessions, closeSession, clearIdleSessions, readToken, isAdmin, ownsVendor, ROLES };
