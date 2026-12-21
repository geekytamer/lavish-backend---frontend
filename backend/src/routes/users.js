const express = require('express');
const { v4: uuid } = require('uuid');
const bcrypt = require('bcryptjs');
const { requireAuth, revokeSessions, ROLES } = require('../middleware/auth');
const { passwordProblem } = require('../lib/passwords');
const v = require('../lib/validate');

const router = express.Router();

const USER_FIELDS = 'id, email, role, vendor_id, created_at, name, phone, status, last_login_at, username, must_setup, password_set_at';
// 1.57.0: a store or admin password typed by an admin is only a first
// password: the account must choose its own at the next sign-in.
const firstPasswordFlag = (role) => (role === 'admin' || role === 'vendor' ? 1 : 0);
const USER_STATUSES = ['active', 'disabled'];

router.use(requireAuth(['admin']));

router.get('/', v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const users = db.all(`SELECT ${USER_FIELDS} FROM users ORDER BY created_at DESC`);
  res.json({ users: users.map((u) => ({ ...u, status: u.status || 'active' })) });
}));

function checkVendor(db, vendorId) {
  if (!db.get('SELECT id FROM vendors WHERE id = ?', [vendorId])) {
    throw new v.ValidationError('vendorId', 'vendorId does not match an existing store');
  }
}

router.post('/', v.handle(async (req, res) => {
  const { email, password, role = 'customer', vendorId, name, phone } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'Email and password are required' });
  const weakNew = passwordProblem(String(password), ROLES.includes(role) ? role : 'customer');
  if (weakNew) return res.status(400).json({ error: weakNew, field: 'password' });
  v.oneOf('role', role, ROLES);
  if (role === 'vendor' && !vendorId) return res.status(400).json({ error: 'vendorId is required for vendor role' });

  const db = req.app.locals.db;
  const cleanEmail = v.email('email', email);
  if (role === 'vendor') checkVendor(db, vendorId);
  if (db.get('SELECT id FROM users WHERE lower(email) = ?', [cleanEmail])) {
    return res.status(409).json({ error: 'Email already registered' });
  }
  const hash = await bcrypt.hash(String(password), 10);
  const userId = uuid();
  db.run(
    'INSERT INTO users (id, email, password_hash, role, vendor_id, created_at, name, phone, status, must_setup) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [userId, cleanEmail, hash, role, role === 'vendor' ? vendorId : null, new Date().toISOString(),
      v.text('name', name, 100), v.phone('phone', phone), 'active', firstPasswordFlag(role)],
  );
  res.status(201).json({ user: db.get(`SELECT ${USER_FIELDS} FROM users WHERE id = ?`, [userId]) });
}));

router.patch('/:id', v.handle(async (req, res) => {
  const body = req.body || {};
  const { email, password, role, vendorId, status } = body;
  const db = req.app.locals.db;
  const existing = db.get('SELECT * FROM users WHERE id = ?', [req.params.id]);
  if (!existing) return res.status(404).json({ error: 'User not found' });

  const isSelf = existing.id === req.user.id;
  if (role !== undefined && role !== null && role !== '') v.oneOf('role', role, ROLES);
  if (status !== undefined && status !== null && status !== '') v.oneOf('status', status, USER_STATUSES);
  if (isSelf && role && role !== 'admin') return res.status(400).json({ error: 'You cannot remove your own admin role' });
  if (isSelf && status === 'disabled') return res.status(400).json({ error: 'You cannot disable your own account' });

  const nextRole = role || existing.role;
  let nextVendorId = existing.vendor_id;
  if (nextRole === 'vendor') {
    nextVendorId = vendorId || existing.vendor_id;
    if (!nextVendorId) return res.status(400).json({ error: 'vendorId is required for vendor role' });
    checkVendor(db, nextVendorId);
  } else {
    nextVendorId = null; // admins/customers are not tied to a store
  }

  let nextEmail = existing.email;
  if (email) {
    nextEmail = v.email('email', email);
    const clash = db.get('SELECT id FROM users WHERE lower(email) = ? AND id != ?', [nextEmail, existing.id]);
    if (clash) return res.status(409).json({ error: 'Email already registered' });
  }

  let signOut = false;
  if (password && String(password).trim() !== '') {
    const weak = passwordProblem(String(password), nextRole);
    if (weak) return res.status(400).json({ error: weak, field: 'password' });
    const hash = await bcrypt.hash(String(password), 10);
    // An admin's own new password is their own; anyone else's is a first password.
    db.run('UPDATE users SET password_hash = ?, must_setup = ? WHERE id = ?',
      [hash, isSelf ? 0 : firstPasswordFlag(nextRole), existing.id]);
    signOut = true;
  } else if (body.requireSetup === true && !isSelf && firstPasswordFlag(nextRole)) {
    // "Ask for a new password": the next sign-in (with the current password)
    // must choose a new username and password with a WhatsApp code.
    db.run('UPDATE users SET must_setup = 1 WHERE id = ?', [existing.id]);
    signOut = true;
  }
  // New password, new role or disabled: old sign-ins stop working at once.
  if (nextRole !== existing.role || (status === 'disabled' && existing.status !== 'disabled')) signOut = true;

  const name = 'name' in body ? v.text('name', body.name, 100) : existing.name;
  const phone = 'phone' in body ? v.phone('phone', body.phone) : existing.phone;
  db.run(
    'UPDATE users SET email = ?, role = ?, vendor_id = ?, name = ?, phone = ?, status = ? WHERE id = ?',
    [nextEmail, nextRole, nextVendorId, name, phone, status || existing.status || 'active', existing.id],
  );
  if (signOut && !isSelf) revokeSessions(db, existing.id);
  res.json({ user: db.get(`SELECT ${USER_FIELDS} FROM users WHERE id = ?`, [existing.id]) });
}));

// 1.57.0: every store account that still uses a password an admin gave it must
// choose its own at the next sign-in. Accounts that already chose are left alone.
router.post('/require-setup', v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const rows = db.all("SELECT id FROM users WHERE role = 'vendor' AND password_set_at IS NULL AND COALESCE(must_setup, 0) = 0");
  rows.forEach((r) => {
    db.run('UPDATE users SET must_setup = 1 WHERE id = ?', [r.id]);
    revokeSessions(db, r.id);
  });
  res.json({ ok: true, count: rows.length });
}));

router.delete('/:id', v.handle(async (req, res) => {
  if (req.params.id === req.user.id) return res.status(400).json({ error: 'You cannot delete your own account' });
  const db = req.app.locals.db;
  db.run('DELETE FROM users WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
}));

module.exports = router;
