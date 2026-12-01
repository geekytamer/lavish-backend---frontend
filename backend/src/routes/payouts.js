const express = require('express');
const { v4: uuid } = require('uuid');
const { requireAuth } = require('../middleware/auth');
const v = require('../lib/validate');

const router = express.Router();
const PAYOUT_STATUSES = ['pending', 'processing', 'paid', 'failed', 'cancelled'];

// Admins see all payouts (optionally filtered); a vendor sees only its own.
router.get('/', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const vendorId = req.user.role === 'vendor' ? req.user.vendorId : req.query.vendorId;
  const rows = vendorId
    ? db.all('SELECT * FROM payouts WHERE vendor_id = ? ORDER BY datetime(created_at) DESC', [vendorId])
    : db.all('SELECT * FROM payouts ORDER BY datetime(created_at) DESC');
  res.json({ payouts: rows });
}));

router.post('/', requireAuth(['admin']), v.handle(async (req, res) => {
  const { vendorId, amount, status = 'pending' } = req.body || {};
  if (!vendorId || amount == null || amount === '') return res.status(400).json({ error: 'vendorId and amount are required' });
  const cleanAmount = v.number('amount', amount, { min: 0.001, max: 10000000 });
  v.oneOf('status', status, PAYOUT_STATUSES);
  const db = req.app.locals.db;
  if (!db.get('SELECT id FROM vendors WHERE id = ?', [vendorId])) throw new v.ValidationError('vendorId', 'Store not found');
  const id = uuid();
  const now = new Date().toISOString();
  db.run('INSERT INTO payouts (id, vendor_id, amount, status, created_at, paid_at) VALUES (?, ?, ?, ?, ?, ?)', [
    id, vendorId, cleanAmount, status, now, status === 'paid' ? now : null,
  ]);
  res.status(201).json({ payout: db.get('SELECT * FROM payouts WHERE id = ?', [id]) });
}));

router.patch('/:id', requireAuth(['admin']), v.handle(async (req, res) => {
  const { status } = req.body || {};
  if (!status) return res.status(400).json({ error: 'status required' });
  v.oneOf('status', status, PAYOUT_STATUSES);
  const db = req.app.locals.db;
  const paidAt = status === 'paid' ? new Date().toISOString() : null;
  db.run('UPDATE payouts SET status = ?, paid_at = COALESCE(?, paid_at) WHERE id = ?', [status, paidAt, req.params.id]);
  const payout = db.get('SELECT * FROM payouts WHERE id = ?', [req.params.id]);
  if (!payout) return res.status(404).json({ error: 'Not found' });
  res.json({ payout });
}));

module.exports = router;
