const express = require('express');
const { v4: uuid } = require('uuid');
const { requireAuth } = require('../middleware/auth');
const v = require('../lib/validate');
const { periodBounds, statement, unpaidLinesFor, lineMoney, currentRates, vendorStatement } = require('../lib/payouts');
const notify = require('../services/notify');

const router = express.Router();
const PAYOUT_STATUSES = ['pending', 'processing', 'paid', 'failed', 'cancelled'];
const PERIODS = ['week', 'month'];
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

class PayoutError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
    this.expose = true;
  }
}

function periodArgs(query) {
  const period = query.period || 'week';
  v.oneOf('period', period, PERIODS);
  const date = query.date == null || query.date === '' ? undefined : String(query.date);
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new v.ValidationError('date', 'date must look like 2026-12-06');
  return { period, date };
}

// Weekly or monthly statement: what each store earned (after commission),
// what is already paid and what Lavish still owes. A store sees only itself.
router.get('/statement', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
  const { period, date } = periodArgs(req.query);
  const vendorId = req.user.role === 'vendor' ? req.user.vendorId : (req.query.vendorId || undefined);
  if (req.user.role === 'vendor' && !vendorId) return res.status(403).json({ error: 'Forbidden' });
  res.json(statement(req.app.locals.db, { period, date, vendorId }));
}));

// One store's statement, order by order (like a bank statement): what each
// paid order earned the store, the Lavish commission, and whether it is paid
// out yet. Admin picks the store; a store only gets its own.
router.get('/statement/orders', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
  const { period, date } = periodArgs(req.query);
  const vendorId = req.user.role === 'vendor' ? req.user.vendorId : req.query.vendorId;
  if (!vendorId) return res.status(req.user.role === 'vendor' ? 403 : 400).json({ error: req.user.role === 'vendor' ? 'Forbidden' : 'vendorId is required' });
  const result = vendorStatement(req.app.locals.db, { vendorId, period, date });
  if (!result) return res.status(404).json({ error: 'Store not found' });
  res.json(result);
}));

// Pay a store for a week/month in one step: records a paid payout for exactly
// the store's unpaid earned lines in that period (plus older unpaid ones when
// includeOlder is true) and links those lines to it, so nothing is paid twice.
router.post('/settle', requireAuth(['admin']), v.handle(async (req, res) => {
  const body = req.body || {};
  if (!body.vendorId) return res.status(400).json({ error: 'vendorId is required' });
  const { period, date } = periodArgs(body);
  const reference = v.text('reference', body.reference, 120);
  const note = v.text('note', body.note, 500);
  const db = req.app.locals.db;
  if (!db.get('SELECT id FROM vendors WHERE id = ?', [body.vendorId])) throw new v.ValidationError('vendorId', 'Store not found');

  const bounds = periodBounds(period, date);
  const { lines, total, deductions } = unpaidLinesFor(db, body.vendorId, bounds, Boolean(body.includeOlder));
  if (!lines.length || total.due <= 0) {
    const why = deductions.length && lines.length
      ? 'Refunds to take off are more than this payment. They will come off a later payment.'
      : 'Nothing to pay for this store in this period';
    return res.status(400).json({ error: why });
  }

  const id = uuid();
  const now = new Date().toISOString();
  try {
    db.transaction((exec) => {
      exec(
        `INSERT INTO payouts (id, vendor_id, amount, status, created_at, paid_at, period_type, period_start, period_end,
                              sales, commission, items_count, reference, note, services, refunds)
         VALUES (?, ?, ?, 'paid', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, body.vendorId, total.due, now, now, bounds.type, bounds.start, bounds.end,
          total.sales, total.commission, total.items, reference || null, note || null, total.services || 0,
          round3((total.refunds || 0) + (total.refundsTakenOff || 0))],
      );
      // Refunds on items paid out earlier are taken off this payment.
      deductions.forEach((d) => exec('UPDATE order_problems SET deduct_payout_id = ? WHERE id = ? AND deduct_payout_id IS NULL', [id, d.problemId]));
      lines.forEach((l) => {
        const changed = exec('UPDATE order_items SET payout_id = ? WHERE id = ? AND payout_id IS NULL', [id, l.id]);
        if (changed !== 1) throw new PayoutError(409, 'Some of these sales were just paid by someone else. Refresh and try again.');
      });
    });
  } catch (err) {
    if (err instanceof PayoutError) return res.status(err.status).json({ error: err.message });
    throw err;
  }
  const payout = db.get('SELECT * FROM payouts WHERE id = ?', [id]);
  notify.payoutPaid(db, payout).catch((e) => console.error('Payout notification failed', e?.message || e));
  res.status(201).json({ payout });
}));

// The sales a payout covers. A store can only open its own payouts.
router.get('/:id/lines', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const payout = db.get('SELECT * FROM payouts WHERE id = ?', [req.params.id]);
  if (!payout) return res.status(404).json({ error: 'Not found' });
  if (req.user.role === 'vendor' && payout.vendor_id !== req.user.vendorId) return res.status(403).json({ error: 'Forbidden' });
  const rateFor = currentRates(db);
  const lines = db.all(
    `SELECT oi.*, COALESCE(o.paid_at, o.created_at) AS paid_at, p.name AS product_name
       FROM order_items oi JOIN orders o ON o.id = oi.order_id LEFT JOIN products p ON p.id = oi.product_id
      WHERE oi.payout_id = ? ORDER BY COALESCE(o.paid_at, o.created_at), oi.id`,
    [payout.id],
  ).map((l) => ({
    id: l.id, orderId: l.order_id, productId: l.product_id, productName: l.product_name, quantity: l.quantity,
    paidAt: l.paid_at, ...lineMoney(l, rateFor(l.vendor_id)),
  }));
  const refundsTakenOff = db.all('SELECT id, order_id, item_id, refund_amount FROM order_problems WHERE deduct_payout_id = ?', [payout.id])
    .map((d) => ({ problemId: d.id, orderId: d.order_id, itemId: Number(d.item_id), amount: round3(d.refund_amount) }));
  res.json({ payout, lines, refundsTakenOff });
}));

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
  db.transaction((exec) => {
    exec('UPDATE payouts SET status = ?, paid_at = COALESCE(?, paid_at) WHERE id = ?', [status, paidAt, req.params.id]);
    // A cancelled/failed payout frees its sales so they show as "to pay" again.
    if (status === 'cancelled' || status === 'failed') {
      exec('UPDATE order_items SET payout_id = NULL WHERE payout_id = ?', [req.params.id]);
      exec('UPDATE order_problems SET deduct_payout_id = NULL WHERE deduct_payout_id = ?', [req.params.id]);
    }
  });
  const payout = db.get('SELECT * FROM payouts WHERE id = ?', [req.params.id]);
  if (!payout) return res.status(404).json({ error: 'Not found' });
  res.json({ payout });
}));

module.exports = router;
