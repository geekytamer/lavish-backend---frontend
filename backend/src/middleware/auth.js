const jwt = require('jsonwebtoken');
const config = require('../config');
const db = require('../db');

const ROLES = ['admin', 'vendor', 'customer'];

function readToken(req) {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7) : null;
}

function signToken(user) {
  const payload = { sub: user.id, role: user.role, vendorId: user.vendor_id || null };
  const opts = config.jwtExpiresIn ? { expiresIn: config.jwtExpiresIn } : undefined;
  return jwt.sign(payload, config.jwtSecret, opts);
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
    'SELECT id, email, role, vendor_id, status, name, phone FROM users WHERE id = ?',
    [decoded.sub],
  );
  if (!row) return { status: 401, error: 'Account no longer exists' };
  if (row.status === 'disabled') {
    return { status: 403, error: 'Account disabled', code: 'ACCOUNT_DISABLED' };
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

module.exports = { requireAuth, optionalAuth, signToken, isAdmin, ownsVendor, ROLES };
