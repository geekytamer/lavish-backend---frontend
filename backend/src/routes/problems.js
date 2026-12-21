// Order problems (1.37.0): complaints, returns and refunds for one order item.
// See lib/problems.js for the steps and how the store's money is held.
//
//   GET  /problems/rules               the numbers (return days, store answer days...)
//   PUT  /problems/rules               admin changes them
//   GET  /problems                     customer: own; store: its own; admin: all (?status=)
//   GET  /problems/:id
//   POST /problems                     customer reports {orderId, itemId, reason, wants, details, photos}
//   POST /problems/:id/answer          store {action: refund|replacement|reject, amount, message}
//   POST /problems/:id/accept          customer accepts the store's answer
//   POST /problems/:id/escalate        customer asks Lavish to decide
//   POST /problems/:id/withdraw        customer closes it
//   POST /problems/:id/decide          admin {outcome, amount, paidBy: store|lavish, note}
//   POST /problems/:id/refund-sent     admin {reference}: the money went back to the customer
//   POST /problems/:id/messages        1.39.0: a chat message {text, photos} from the customer,
//                                      the store or Lavish (admin). `chat` on each problem lists
//                                      every message and step, oldest first.
const express = require('express');
const { v4: uuid } = require('uuid');
const { requireAuth } = require('../middleware/auth');
const v = require('../lib/validate');
const P = require('../lib/problems');
const { resolveUrl, toRelative } = require('../lib/url');
const { createLimiter } = require('../lib/rateLimit');
const notify = require('../services/notify');
const storage = require('../services/storage');

const router = express.Router();
const reportLimiter = createLimiter({ windowMs: 60 * 60 * 1000, max: 20 });
const messageLimiter = createLimiter({ windowMs: 60 * 60 * 1000, max: 60 });
const round3 = P.round3;
const OPEN_SQL = P.OPEN_STATUSES.map((s) => `'${s}'`).join(',');

function loadProblem(db, id) {
  return db.get('SELECT * FROM order_problems WHERE id = ?', [id]);
}

/** Who may see this problem: its customer, its store, or an admin. */
function canSee(user, problem) {
  if (!user || !problem) return false;
  if (user.role === 'admin') return true;
  if (user.role === 'vendor') return problem.vendor_id === user.vendorId;
  return problem.user_id === user.id;
}

/** Who may write in the chat now: anyone while it is open; Lavish always. */
function canMessage(user, problem) {
  if (!user || !problem) return false;
  if (problem.chat_cleared_at) return false; // 1.54.0: settled and deleted
  if (user.role === 'admin') return true;
  return P.OPEN_STATUSES.includes(problem.status);
}

/** Photos sent with a report or a message: only ones uploaded to our server. */
function cleanPhotos(input) {
  const list = Array.isArray(input) ? input : [];
  if (list.length > P.MAX_PHOTOS) throw new v.ValidationError('photos', `At most ${P.MAX_PHOTOS} photos`);
  const photos = list.map((p) => toRelative(String(p || ''))).filter((p) => /^\/uploads\/[\w.-]+$/.test(p));
  if (photos.length !== list.length) throw new v.ValidationError('photos', 'Photos must be uploaded with the app first');
  return photos;
}

function addMessage(db, problemId, { sender, userId, text, photos = [] }) {
  const id = uuid();
  const now = new Date().toISOString();
  db.run(
    'INSERT INTO problem_messages (id, problem_id, sender, user_id, text, photos, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [id, problemId, sender, userId || null, text || null, JSON.stringify(photos), now],
  );
  db.run('UPDATE order_problems SET updated_at = ? WHERE id = ?', [now, problemId]);
  return id;
}

/** Problem plus the item, order and people, for lists and the detail page. */
function present(db, req, row) {
  const item = db.get(
    `SELECT oi.*, p.name AS product_name, p.image_url AS product_image
       FROM order_items oi LEFT JOIN products p ON p.id = oi.product_id WHERE oi.id = ?`,
    [row.item_id],
  ) || {};
  const order = db.get('SELECT id, created_at, paid_at, customer_email, customer_phone, user_id, total FROM orders WHERE id = ?', [row.order_id]) || {};
  const store = db.get('SELECT id, name, logo_url FROM vendors WHERE id = ?', [row.vendor_id]) || {};
  const role = req.user?.role;
  const extra = {
    item: {
      id: Number(item.id),
      productId: item.product_id,
      name: item.product_name || '',
      imageUrl: item.product_image ? resolveUrl(req, item.product_image) : null,
      quantity: Number(item.quantity) || 0,
      size: item.size || null,
      color: item.color || null,
      lineTotal: round3(item.line_total),
      status: item.status,
    },
    store: { id: store.id, name: store.name || '', logoUrl: store.logo_url ? resolveUrl(req, store.logo_url) : null },
    order: { id: order.id, createdAt: order.created_at, paidAt: order.paid_at },
    maxRefund: P.maxRefund(item),
  };
  if (role === 'admin' || role === 'vendor') {
    const user = row.user_id ? db.get('SELECT name, email, phone FROM users WHERE id = ?', [row.user_id]) : null;
    extra.customer = {
      name: user?.name || null,
      email: user?.email || order.customer_email || null,
      phone: user?.phone || order.customer_phone || null,
    };
  }
  const forCustomer = role === 'customer';
  const out = P.serialize(row, extra, { forCustomer });
  out.photos = out.photos.map((p) => resolveUrl(req, p));
  const messages = db.all('SELECT * FROM problem_messages WHERE problem_id = ? ORDER BY created_at ASC', [row.id]);
  out.chat = P.chat(row, messages, { forCustomer }).map((m) => ({ ...m, photos: m.photos.map((p) => resolveUrl(req, p)) }));
  out.canMessage = canMessage(req.user, row);
  return out;
}

/** Close a problem with an outcome; a refund comes off the store's money. */
function resolve(db, problem, { outcome, amount = 0, decidedBy, paidBy = 'store', note = null }) {
  const now = new Date().toISOString();
  const item = db.get('SELECT * FROM order_items WHERE id = ?', [problem.item_id]);
  let refund = 0;
  let onLine = 0;
  db.transaction((exec) => {
    if (outcome === 'refund') {
      const already = round3(item.refund_amount);
      refund = round3(Math.min(Number(amount) || 0, Math.max(0, P.maxRefund(item) - already)));
      if (refund <= 0) throw v.httpError(400, 'This item was already fully refunded.');
      // Not paid out yet: the refund is taken from this item's money.
      if (paidBy === 'store' && !item.payout_id) {
        exec('UPDATE order_items SET refund_amount = ? WHERE id = ?', [round3(already + refund), item.id]);
        onLine = 1;
      }
    }
    exec(
      `UPDATE order_problems SET status = 'resolved', outcome = ?, decided_by = ?, admin_note = COALESCE(?, admin_note),
              refund_amount = ?, refund_status = ?, refund_paid_by = ?, refund_on_line = ?, updated_at = ?, closed_at = ?
        WHERE id = ?`,
      [outcome, decidedBy, note, refund, outcome === 'refund' ? 'to_send' : null, outcome === 'refund' ? paidBy : null, onLine, now, now, problem.id],
    );
  });
  const updated = loadProblem(db, problem.id);
  notify.problemResolved(db, updated);
  return clearIfSettled(db, updated);
}

/**
 * 1.54.0 (owner, 2026-12-21): once a problem is settled, its chat is deleted.
 * Gone: every chat message, the customer's report text and photos, and the
 * store's written answer. Kept, for refunds, store payments and disputes: the
 * reason, what was asked, the store's offer (refund, replacement or no) and
 * amount, the outcome, the refund and its reference, and the dates.
 *
 *   both sides agreed (customer accepted, store gave what was asked, customer
 *   withdrew): deleted at once, or when the refund is marked sent
 *   Lavish decided, or the customer did not reply: kept KEEP_DECIDED_DAYS
 *   days in case of a dispute, then deleted
 */
const KEEP_DECIDED_DAYS = 90;
const AGREED = ['customer', 'store'];

function chatReadyToDelete(row, now = new Date()) {
  if (!row || row.chat_cleared_at || P.OPEN_STATUSES.includes(row.status)) return false;
  if (row.outcome === 'refund' && row.refund_status !== 'sent') return false;
  if (row.status === 'withdrawn' || AGREED.includes(row.decided_by)) return true;
  const closed = new Date(row.closed_at || row.updated_at || 0).getTime();
  return now.getTime() - closed > KEEP_DECIDED_DAYS * 86400000;
}

function clearChat(db, row) {
  const messages = db.all('SELECT photos FROM problem_messages WHERE problem_id = ?', [row.id]);
  const photos = [
    ...(parseList(row.photos)),
    ...messages.flatMap((m) => parseList(m.photos)),
  ];
  const now = new Date().toISOString();
  db.transaction((exec) => {
    exec('DELETE FROM problem_messages WHERE problem_id = ?', [row.id]);
    exec(`UPDATE order_problems SET details = NULL, photos = '[]', store_message = NULL, chat_cleared_at = ?
           WHERE id = ?`, [now, row.id]);
  });
  // Only photos a customer uploaded (for problems) are removed from the disk;
  // a store's or admin's photo may also be used elsewhere.
  photos.forEach((p) => {
    const up = db.get('SELECT role FROM uploads WHERE path = ?', [p]);
    if (up?.role !== 'customer') return;
    const stillUsed = db.get("SELECT 1 FROM order_problems WHERE photos LIKE ? AND id != ?", [`%${p}%`, row.id])
      || db.get('SELECT 1 FROM problem_messages WHERE photos LIKE ?', [`%${p}%`]);
    if (!stillUsed && storage.deleteFile(p)) db.run('DELETE FROM uploads WHERE path = ?', [p]);
  });
  return loadProblem(db, row.id);
}

function parseList(json) {
  try { const a = JSON.parse(json || '[]'); return Array.isArray(a) ? a.map(String) : []; } catch (_e) { return []; }
}

/** Deletes the chat when the problem is settled; returns the row as it is now. */
function clearIfSettled(db, row) {
  return chatReadyToDelete(row) ? clearChat(db, row) : row;
}

/** Hourly: chats of settled problems (also the 90-day ones) are deleted. */
function clearSettledChats(db, now = new Date()) {
  const rows = db.all(`SELECT * FROM order_problems WHERE chat_cleared_at IS NULL AND status NOT IN (${OPEN_SQL})`);
  let n = 0;
  rows.forEach((r) => {
    if (!chatReadyToDelete(r, now)) return;
    try { clearChat(db, r); n += 1; } catch (e) { console.error('Problem chat delete failed', r.id, e?.message || e); }
  });
  return n;
}

/** Answered problems the customer left alone for `customerDays` close with the store's answer. */
function autoClose(db, now = new Date()) {
  const { customerDays } = P.rules(db);
  const limit = new Date(now.getTime() - customerDays * 86400000).toISOString();
  const rows = db.all("SELECT * FROM order_problems WHERE status = 'answered' AND store_answered_at < ?", [limit]);
  rows.forEach((p) => {
    try {
      resolve(db, p, {
        outcome: p.store_action === 'reject' ? 'rejected' : p.store_action, amount: p.store_amount, decidedBy: 'auto',
      });
    } catch (e) {
      console.error('Problem auto-close failed', p.id, e?.message || e);
    }
  });
  return rows.length;
}

router.get('/rules', v.handle(async (req, res) => {
  res.json({ rules: P.rules(req.app.locals.db), reasons: P.REASONS, wants: P.WANTS });
}));

router.put('/rules', requireAuth(['admin']), v.handle(async (req, res) => {
  res.json({ rules: P.saveRules(req.app.locals.db, req.body || {}) });
}));

router.get('/', requireAuth(), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  autoClose(db);
  const where = [];
  const args = [];
  if (req.user.role === 'vendor') { where.push('vendor_id = ?'); args.push(req.user.vendorId); }
  else if (req.user.role !== 'admin') { where.push('user_id = ?'); args.push(req.user.id); }
  const status = String(req.query.status || '');
  if (status === 'active') where.push(`status IN (${OPEN_SQL})`);
  else if (status === 'closed') where.push(`status NOT IN (${OPEN_SQL})`);
  else if (status === 'refund_to_send') where.push("outcome = 'refund' AND refund_status = 'to_send'");
  else if (status) { v.oneOf('status', status, [...P.OPEN_STATUSES, 'resolved', 'withdrawn']); where.push('status = ?'); args.push(status); }
  if (req.query.orderId) { where.push('order_id = ?'); args.push(String(req.query.orderId)); }
  if (req.user.role === 'admin' && req.query.vendorId) { where.push('vendor_id = ?'); args.push(String(req.query.vendorId)); }
  const sql = `SELECT * FROM order_problems ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY CASE status WHEN 'escalated' THEN 0 WHEN 'open' THEN 1 WHEN 'answered' THEN 2 ELSE 3 END, created_at DESC LIMIT 300`;
  const rows = db.all(sql, args);

  // Counts for the dashboard tabs (same scope, no status filter).
  const scope = req.user.role === 'vendor' ? ['vendor_id = ?', [req.user.vendorId]]
    : req.user.role === 'admin' ? ['1 = 1', []] : ['user_id = ?', [req.user.id]];
  const count = (extra) => db.get(`SELECT COUNT(*) AS n FROM order_problems WHERE ${scope[0]} AND ${extra}`, scope[1])?.n || 0;
  const now = new Date().toISOString();
  res.json({
    problems: rows.map((r) => present(db, req, r)),
    counts: {
      open: count("status = 'open'"),
      answered: count("status = 'answered'"),
      escalated: count("status = 'escalated'"),
      late: db.get(`SELECT COUNT(*) AS n FROM order_problems WHERE ${scope[0]} AND status = 'open' AND store_due_at < ?`, [...scope[1], now])?.n || 0,
      refundToSend: count("outcome = 'refund' AND refund_status = 'to_send'"),
      closed: count(`status NOT IN (${OPEN_SQL})`),
    },
    rules: P.rules(db),
  });
}));

router.get('/:id', requireAuth(), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const row = loadProblem(db, req.params.id);
  if (!row || !canSee(req.user, row)) return res.status(404).json({ error: 'Not found' });
  res.json({ problem: present(db, req, row) });
}));

// Customer reports a problem with one item of a paid order they placed.
router.post('/', requireAuth(['customer']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  if (!reportLimiter.hit(req.user.id).allowed) return res.status(429).json({ error: 'Too many reports. Please try again later.' });
  const body = req.body || {};
  const order = db.get('SELECT * FROM orders WHERE id = ?', [String(body.orderId || '')]);
  if (!order || order.user_id !== req.user.id) return res.status(404).json({ error: 'Order not found' });
  const item = db.get('SELECT * FROM order_items WHERE id = ? AND order_id = ?', [Number(body.itemId), order.id]);
  if (!item) return res.status(404).json({ error: 'Item not found' });

  const can = P.canReport(db, order, item);
  if (!can.ok) {
    const messages = {
      not_paid: 'This order is not paid, so there is nothing to report yet.',
      cancelled: 'This item was cancelled.',
      already_open: 'You already reported a problem with this item. Open it to see the answer.',
      too_late: `Problems can be reported up to ${P.rules(db).returnDays} days after delivery.`,
    };
    return res.status(400).json({ error: messages[can.why] || 'You cannot report this item now.', code: can.why, problemId: can.problemId || null });
  }
  const reason = String(body.reason || '');
  v.oneOf('reason', reason, P.REASONS);
  if (!can.reasons.includes(reason)) {
    return res.status(400).json({ error: 'Until the item is delivered you can only report that it did not arrive.', field: 'reason' });
  }
  const wants = String(body.wants || 'refund');
  v.oneOf('wants', wants, P.WANTS);
  const details = v.text('details', body.details, 1000);
  if (reason === 'other' && !details) throw new v.ValidationError('details', 'Please tell us what happened.');
  // Only photos uploaded to our own server (POST /upload) are kept.
  const photos = cleanPhotos(body.photos);

  const now = new Date();
  const id = uuid();
  db.run(
    `INSERT INTO order_problems (id, order_id, item_id, vendor_id, user_id, reason, wants, details, photos, status, store_due_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
    [id, order.id, item.id, item.vendor_id, req.user.id, reason, wants, details, JSON.stringify(photos),
      P.addWorkingDays(now, P.rules(db).storeDays), now.toISOString(), now.toISOString()],
  );
  const row = loadProblem(db, id);
  notify.problemReported(db, row);
  res.status(201).json({ problem: present(db, req, row) });
}));

// The store answers: refund (amount), replacement, or no (with a reason).
// A full refund, or a replacement the customer asked for, closes it at once.
router.post('/:id/answer', requireAuth(['vendor', 'admin']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const row = loadProblem(db, req.params.id);
  if (!row || !canSee(req.user, row)) return res.status(404).json({ error: 'Not found' });
  if (row.status !== 'open' && row.status !== 'answered') {
    return res.status(400).json({ error: row.status === 'escalated' ? 'Lavish is deciding this problem now.' : 'This problem is closed.' });
  }
  const body = req.body || {};
  const action = String(body.action || '');
  v.oneOf('action', action, P.STORE_ACTIONS);
  const message = v.text('message', body.message, 600);
  if (action === 'reject' && !message) throw new v.ValidationError('message', 'Please tell the customer why.');
  const item = db.get('SELECT * FROM order_items WHERE id = ?', [row.item_id]);
  const max = round3(P.maxRefund(item) - round3(item.refund_amount));
  let amount = null;
  if (action === 'refund') {
    amount = body.amount == null || body.amount === '' ? max : v.number('amount', body.amount, { min: 0.001, max: Math.max(max, 0.001) });
    amount = round3(Math.min(amount, max));
    if (amount <= 0) throw new v.ValidationError('amount', 'This item was already fully refunded.');
  }
  const now = new Date().toISOString();
  db.run(
    `UPDATE order_problems SET status = 'answered', store_action = ?, store_amount = ?, store_message = ?, store_answered_at = ?, updated_at = ?
      WHERE id = ?`,
    [action, amount, message, now, now, row.id],
  );
  let updated = loadProblem(db, row.id);
  const closesNow = (action === 'refund' && amount >= max) || (action === 'replacement' && row.wants === 'replacement');
  if (closesNow) {
    updated = resolve(db, updated, { outcome: action, amount, decidedBy: 'store' });
  } else {
    notify.problemAnswered(db, updated);
  }
  res.json({ problem: present(db, req, updated) });
}));

// Customer is happy with the store's answer.
router.post('/:id/accept', requireAuth(['customer']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const row = loadProblem(db, req.params.id);
  if (!row || !canSee(req.user, row)) return res.status(404).json({ error: 'Not found' });
  if (row.status !== 'answered') return res.status(400).json({ error: 'There is no answer to accept yet.' });
  const updated = resolve(db, row, {
    outcome: row.store_action === 'reject' ? 'rejected' : row.store_action, amount: row.store_amount, decidedBy: 'customer',
  });
  res.json({ problem: present(db, req, updated) });
}));

// Customer asks Lavish to decide: after the store answered, or when the store is late.
router.post('/:id/escalate', requireAuth(['customer']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const row = loadProblem(db, req.params.id);
  if (!row || !canSee(req.user, row)) return res.status(404).json({ error: 'Not found' });
  const late = row.status === 'open' && row.store_due_at && new Date() > new Date(row.store_due_at);
  if (!(row.status === 'answered' || late)) {
    return res.status(400).json({ error: row.status === 'open' ? 'The store still has time to answer.' : 'This problem cannot be sent to Lavish now.' });
  }
  const note = v.text('message', (req.body || {}).message, 600);
  const now = new Date().toISOString();
  db.run("UPDATE order_problems SET status = 'escalated', escalated_at = ?, updated_at = ? WHERE id = ?", [now, now, row.id]);
  // 1.39.0: what the customer wrote goes into the chat (it was added to the report before).
  if (note) addMessage(db, row.id, { sender: 'customer', userId: req.user.id, text: note });
  const updated = loadProblem(db, row.id);
  notify.problemEscalated(db, updated);
  res.json({ problem: present(db, req, updated) });
}));

router.post('/:id/withdraw', requireAuth(['customer']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const row = loadProblem(db, req.params.id);
  if (!row || !canSee(req.user, row)) return res.status(404).json({ error: 'Not found' });
  if (!P.OPEN_STATUSES.includes(row.status)) return res.status(400).json({ error: 'This problem is already closed.' });
  const now = new Date().toISOString();
  db.run("UPDATE order_problems SET status = 'withdrawn', updated_at = ?, closed_at = ? WHERE id = ?", [now, now, row.id]);
  res.json({ problem: present(db, req, clearIfSettled(db, loadProblem(db, row.id))) });
}));

// Lavish decides (any problem that is not closed yet).
router.post('/:id/decide', requireAuth(['admin']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const row = loadProblem(db, req.params.id);
  if (!row) return res.status(404).json({ error: 'Not found' });
  if (!P.OPEN_STATUSES.includes(row.status)) return res.status(400).json({ error: 'This problem is already closed.' });
  const body = req.body || {};
  const outcome = String(body.outcome || '');
  v.oneOf('outcome', outcome, P.OUTCOMES);
  const paidBy = String(body.paidBy || 'store');
  v.oneOf('paidBy', paidBy, ['store', 'lavish']);
  const note = v.text('note', body.note, 600);
  let amount = 0;
  if (outcome === 'refund') {
    const item = db.get('SELECT * FROM order_items WHERE id = ?', [row.item_id]);
    const max = round3(P.maxRefund(item) - round3(item.refund_amount));
    if (max <= 0) throw new v.ValidationError('amount', 'This item was already fully refunded.');
    amount = body.amount == null || body.amount === '' ? max : v.number('amount', body.amount, { min: 0.001, max });
  }
  const updated = resolve(db, row, { outcome, amount, decidedBy: 'admin', paidBy, note });
  res.json({ problem: present(db, req, updated) });
}));

// The admin sent the money back to the customer (Thawani merchant portal).
router.post('/:id/refund-sent', requireAuth(['admin']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const row = loadProblem(db, req.params.id);
  if (!row) return res.status(404).json({ error: 'Not found' });
  if (row.outcome !== 'refund') return res.status(400).json({ error: 'This problem has no refund.' });
  if (row.refund_status === 'sent') return res.status(400).json({ error: 'This refund is already marked as sent.' });
  const reference = v.text('reference', (req.body || {}).reference, 120);
  const now = new Date().toISOString();
  db.run("UPDATE order_problems SET refund_status = 'sent', refund_reference = ?, refund_sent_at = ?, updated_at = ? WHERE id = ?",
    [reference, now, now, row.id]);
  const updated = loadProblem(db, row.id);
  notify.problemRefundSent(db, updated);
  res.json({ problem: present(db, req, clearIfSettled(db, updated)) });
}));

// 1.39.0: a chat message from the customer, the store or Lavish.
router.post('/:id/messages', requireAuth(), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const row = loadProblem(db, req.params.id);
  if (!row || !canSee(req.user, row)) return res.status(404).json({ error: 'Not found' });
  if (!canMessage(req.user, row)) return res.status(400).json({ error: 'This problem is closed.' });
  if (!messageLimiter.hit(req.user.id).allowed) return res.status(429).json({ error: 'Too many messages. Please try again later.' });
  const body = req.body || {};
  const text = v.text('text', body.text, P.MAX_MESSAGE);
  const photos = cleanPhotos(body.photos);
  if (!text && !photos.length) throw new v.ValidationError('text', 'Please write a message.');
  const sender = { customer: 'customer', vendor: 'store', admin: 'lavish' }[req.user.role];
  if (!sender) return res.status(403).json({ error: 'Forbidden' });
  addMessage(db, row.id, { sender, userId: req.user.id, text, photos });
  const updated = loadProblem(db, row.id);
  notify.problemMessage(db, updated, { from: sender, text, photos: photos.length });
  res.status(201).json({ problem: present(db, req, updated) });
}));

router.autoClose = autoClose;
router.clearSettledChats = clearSettledChats;
router.present = present;
module.exports = router;
