const jwt = require('jsonwebtoken');
const config = require('../config');
const db = require('../db');

const ROLES = ['admin', 'vendor', 'customer'];

function readToken(req) {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7) : null;
}

// 1.23.0: dashboard accounts (admin, store) get sign-ins that end on their
// own; customers keep the app setting (unset = stay signed in).
// 1.40.0: stores signed in on the Lavish Business phone app stay signed in
// longer (changing the password still signs every device out).
function expiresFor(role, { app } = {}) {
  if (role === 'admin') return config.jwtExpiresAdmin;
  if (role === 'vendor') return app === 'business' ? config.jwtExpiresVendorApp : config.jwtExpiresVendor;
  return config.jwtExpiresIn;
}

function signToken(user, opts = {}) {
  const payload = {
    sub: user.id, role: user.role, vendorId: user.vendor_id || null, tv: Number(user.token_version || 0),
  };
  if (opts.app === 'business' && user.role === 'vendor') payload.app = 'business';
  const expiresIn = expiresFor(user.role, opts);
  return jwt.sign(payload, config.jwtSecret, expiresIn ? { expiresIn } : undefined);
}

// Signs the account out on every device (password changed, account disabled).
function revokeSessions(db, userId) {
  db.run('UPDATE users SET token_version = COALESCE(token_version, 0) + 1 WHERE id = ?', [userId]);
}

// Verify the token AND re-load the account, so a deleted/disabled user or a
// changed role takes effect immediately instead of living on in an old token.
// Returns { user } or { status, error, code }.
function resolveUser(token) {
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
    const result = resolveUser(token);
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
    const result = resolveUser(token);
    if (result.user) req.user = result.user;
  }
  next();
}

const isAdmin = (req) => req.user?.role === 'admin';
const ownsVendor = (req, vendorId) =>
  isAdmin(req) || (req.user?.role === 'vendor' && req.user.vendorId === vendorId);

module.exports = { requireAuth, optionalAuth, signToken, revokeSessions, isAdmin, ownsVendor, ROLES };
