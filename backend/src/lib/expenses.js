// 1.45.0 (owner, 2026-12-21): Lavish Look's own running costs (server,
// WhatsApp, domain, marketing, Claude...) with what each costs, how often it
// is paid and the next pay or renewal date, plus every payment made
// ("invoices"). Admin only. Nothing here is prefilled: the owner types the
// amounts in the dashboard, so no prices or accounts live in this public repo.
const { v4: uuid } = require('uuid');
const v = require('./validate');

const CATEGORIES = ['server', 'domain', 'whatsapp', 'email', 'marketing', 'ai', 'apps', 'design', 'other'];
const CYCLES = ['monthly', 'quarterly', 'halfyearly', 'yearly', '2years', '3years', '5years', 'once'];
const CURRENCIES = ['OMR', 'USD'];
// The Omani rial is pegged to the US dollar: 1 OMR = 2.6008 USD.
const USD_TO_OMR = 0.3845;
// A domain or plan can be paid for several years at once.
const MONTHS = { monthly: 1, quarterly: 3, halfyearly: 6, yearly: 12, '2years': 24, '3years': 36, '5years': 60 };

const toOmr = (amount, currency) => (currency === 'USD' ? amount * USD_TO_OMR : amount);
const round3 = (n) => Math.round(n * 1000) / 1000;

function dateOnly(field, value, required = false) {
  if (v.isBlank(value)) {
    if (required) throw new v.ValidationError(field, 'Please pick a date');
    return null;
  }
  const s = String(value).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`))) {
    throw new v.ValidationError(field, `${field} must be a date like 2027-01-31`);
  }
  return s;
}

const today = () => new Date().toISOString().slice(0, 10);

// Same day N months later; the 31st becomes the month's last day.
function addMonths(ymd, months) {
  const [y, m, d] = ymd.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}

function daysUntil(ymd) {
  if (!ymd) return null;
  return Math.round((Date.parse(`${ymd}T00:00:00Z`) - Date.parse(`${today()}T00:00:00Z`)) / 86400000);
}

function parseExpense(body) {
  const name = v.text('name', body?.name, 60);
  if (!name) throw new v.ValidationError('name', 'Please write what this cost is');
  const amount = v.number('amount', body?.amount, { min: 0, max: 1000000 });
  if (amount == null) throw new v.ValidationError('amount', 'Please write how much it costs');
  const cycle = v.oneOf('cycle', body?.cycle || 'monthly', CYCLES);
  return {
    name,
    provider: v.text('provider', body?.provider, 60),
    category: v.oneOf('category', body?.category || 'other', CATEGORIES),
    amount: round3(amount),
    currency: v.oneOf('currency', String(body?.currency || 'OMR').toUpperCase(), CURRENCIES),
    cycle,
    next_due: dateOnly('nextDue', body?.nextDue, true),
    auto_renew: body?.autoRenew === false ? 0 : 1,
    link: link(body?.link),
    note: v.text('note', body?.note, 500),
    active: body?.active === false ? 0 : 1,
  };
}

function link(value) {
  const s = v.text('link', value, 300);
  if (!s) return null;
  if (!/^https?:\/\/[^\s]+$/i.test(s)) throw new v.ValidationError('link', 'The link must start with https://');
  return s;
}

function expenseOut(row) {
  const amountOmr = round3(toOmr(row.amount, row.currency));
  const months = MONTHS[row.cycle];
  return {
    id: row.id,
    name: row.name,
    provider: row.provider,
    category: row.category,
    amount: row.amount,
    currency: row.currency,
    amountOmr,
    perMonthOmr: months ? round3(amountOmr / months) : 0,
    cycle: row.cycle,
    nextDue: row.next_due,
    daysLeft: row.active ? daysUntil(row.next_due) : null,
    autoRenew: Boolean(row.auto_renew),
    link: row.link,
    note: row.note,
    active: Boolean(row.active),
    lastPaidOn: row.last_paid_on || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function paymentOut(row) {
  return {
    id: row.id,
    expenseId: row.expense_id,
    name: row.name,
    category: row.category,
    amount: row.amount,
    currency: row.currency,
    amountOmr: round3(toOmr(row.amount, row.currency)),
    paidOn: row.paid_on,
    reference: row.reference,
    note: row.note,
    createdAt: row.created_at,
  };
}

function overview(db) {
  const rows = db.all(`SELECT e.*, (SELECT MAX(paid_on) FROM expense_payments p WHERE p.expense_id = e.id) AS last_paid_on
    FROM expenses e ORDER BY e.active DESC, e.next_due IS NULL, e.next_due, e.name`);
  const expenses = rows.map(expenseOut);
  const payments = db.all('SELECT * FROM expense_payments ORDER BY paid_on DESC, created_at DESC LIMIT 500').map(paymentOut);
  const live = expenses.filter((e) => e.active);
  const perMonth = round3(live.reduce((s, e) => s + e.perMonthOmr, 0));
  const year = today().slice(0, 4);
  const next = live.filter((e) => e.nextDue).sort((a, b) => a.nextDue.localeCompare(b.nextDue))[0] || null;
  return {
    expenses,
    payments,
    summary: {
      perMonthOmr: perMonth,
      perYearOmr: round3(perMonth * 12),
      dueSoon: live.filter((e) => e.daysLeft != null && e.daysLeft >= 0 && e.daysLeft <= 14).length,
      overdue: live.filter((e) => e.daysLeft != null && e.daysLeft < 0).length,
      next: next ? { id: next.id, name: next.name, nextDue: next.nextDue, daysLeft: next.daysLeft, amount: next.amount, currency: next.currency } : null,
      paidThisYearOmr: round3(payments.filter((p) => p.paidOn.startsWith(year)).reduce((s, p) => s + p.amountOmr, 0)),
    },
    categories: CATEGORIES,
    cycles: CYCLES,
    currencies: CURRENCIES,
    usdToOmr: USD_TO_OMR,
  };
}

function getRow(db, id) {
  const row = db.get('SELECT * FROM expenses WHERE id = ?', [id]);
  if (!row) throw v.httpError(404, 'Not found');
  return row;
}

function create(db, body) {
  if ((db.get('SELECT COUNT(*) AS n FROM expenses')?.n || 0) >= 200) throw v.httpError(400, 'You can keep up to 200 costs', 'TOO_MANY');
  const e = parseExpense(body);
  const id = uuid();
  const now = new Date().toISOString();
  db.run(`INSERT INTO expenses (id, name, provider, category, amount, currency, cycle, next_due, auto_renew, link, note, active, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  [id, e.name, e.provider, e.category, e.amount, e.currency, e.cycle, e.next_due, e.auto_renew, e.link, e.note, e.active, now, now]);
  return id;
}

function update(db, id, body) {
  const row = getRow(db, id);
  const cur = expenseOut(row);
  const e = parseExpense({ ...cur, ...(body || {}) });
  db.run(`UPDATE expenses SET name = ?, provider = ?, category = ?, amount = ?, currency = ?, cycle = ?, next_due = ?, auto_renew = ?,
          link = ?, note = ?, active = ?, updated_at = ? WHERE id = ?`,
  [e.name, e.provider, e.category, e.amount, e.currency, e.cycle, e.next_due, e.auto_renew, e.link, e.note, e.active, new Date().toISOString(), id]);
}

function remove(db, id) {
  getRow(db, id);
  db.run('DELETE FROM expenses WHERE id = ?', [id]);
  // Payments already made stay in the list (they keep the name they had).
}

// "Paid": saves the payment and moves the next pay date one cycle on.
// A one-time cost is finished (not active) after it is paid.
function markPaid(db, id, body) {
  const row = getRow(db, id);
  const paidOn = dateOnly('paidOn', body?.paidOn) || today();
  const amount = body?.amount == null || body.amount === '' ? row.amount : v.number('amount', body.amount, { min: 0, max: 1000000 });
  const reference = v.text('reference', body?.reference, 80);
  const note = v.text('note', body?.note, 300);
  const now = new Date().toISOString();
  db.run(`INSERT INTO expense_payments (id, expense_id, name, category, amount, currency, paid_on, reference, note, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  [uuid(), id, row.name, row.category, round3(amount), row.currency, paidOn, reference, note, now]);
  if (body?.moveDate !== false) {
    if (row.cycle === 'once') {
      db.run('UPDATE expenses SET active = 0, updated_at = ? WHERE id = ?', [now, id]);
    } else {
      // From the date it was due (not the day it was paid), so the cycle keeps its day.
      let next = addMonths(row.next_due || paidOn, MONTHS[row.cycle]);
      // Paid far ahead or long after: never leave the new date in the past.
      while (next <= paidOn) next = addMonths(next, MONTHS[row.cycle]);
      db.run('UPDATE expenses SET next_due = ?, updated_at = ? WHERE id = ?', [next, now, id]);
    }
  }
}

function removePayment(db, id) {
  const p = db.get('SELECT id FROM expense_payments WHERE id = ?', [id]);
  if (!p) throw v.httpError(404, 'Not found');
  db.run('DELETE FROM expense_payments WHERE id = ?', [id]);
}

module.exports = { overview, create, update, remove, markPaid, removePayment, addMonths, CATEGORIES, CYCLES, USD_TO_OMR };
