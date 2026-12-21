// Server 1.45.0: the admin's Expenses page (Lavish Look's own running costs
// and the payments made for them).
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-expenses-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
delete process.env.SEED_DEMO_DATA;

const db = require('../src/db');
const { createApp } = require('../src/index');
const { signToken } = require('../src/middleware/auth');
const { addMonths } = require('../src/lib/expenses');

let server;
let base;
const tokens = {};

async function call(method, url, { token, body } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* not json */ }
  return { status: res.status, body: json };
}

function addUser(id, email, role, vendorId = null) {
  db.run('INSERT INTO users (id, email, password_hash, role, vendor_id, created_at) VALUES (?, ?, ?, ?, ?, ?)', [
    id, email, 'x', role, vendorId, new Date().toISOString(),
  ]);
  return signToken({ id, role, vendor_id: vendorId });
}

const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

before(async () => {
  db.run("INSERT INTO vendors (id, name, description, tags) VALUES ('v-a', 'Store A', '', '[]')");
  tokens.admin = addUser('u-admin', 'admin@test.dev', 'admin');
  tokens.vendor = addUser('u-va', 'a@test.dev', 'vendor', 'v-a');
  tokens.customer = addUser('u-c', 'c@test.dev', 'customer');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('only the admin sees and changes expenses', async () => {
  assert.equal((await call('GET', '/api/admin/expenses')).status, 401);
  assert.equal((await call('GET', '/api/admin/expenses', { token: tokens.vendor })).status, 403);
  assert.equal((await call('GET', '/api/admin/expenses', { token: tokens.customer })).status, 403);
  assert.equal((await call('POST', '/api/admin/expenses', { token: tokens.vendor, body: { name: 'x', amount: 1, nextDue: inDays(3) } })).status, 403);
  const empty = await call('GET', '/api/admin/expenses', { token: tokens.admin });
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body.expenses, []);
  assert.equal(empty.body.summary.perMonthOmr, 0);
});

test('add, check, edit and delete a running cost; totals in OMR', async () => {
  const bad = await call('POST', '/api/admin/expenses', { token: tokens.admin, body: { name: '', amount: 5, nextDue: inDays(3) } });
  assert.equal(bad.status, 400);
  assert.equal((await call('POST', '/api/admin/expenses', { token: tokens.admin, body: { name: 'Server', amount: 5 } })).body.field, 'nextDue');
  assert.equal((await call('POST', '/api/admin/expenses', { token: tokens.admin, body: { name: 'Server', amount: 5, nextDue: inDays(3), link: 'javascript:x' } })).body.field, 'link');

  const a = await call('POST', '/api/admin/expenses', {
    token: tokens.admin,
    body: { name: 'Server', provider: 'Cloud', category: 'server', amount: 10, currency: 'USD', cycle: 'monthly', nextDue: inDays(3), link: 'https://example.com/billing' },
  });
  assert.equal(a.status, 201);
  const b = await call('POST', '/api/admin/expenses', {
    token: tokens.admin,
    body: { name: 'Domain', category: 'domain', amount: 12, currency: 'OMR', cycle: 'yearly', nextDue: inDays(200), autoRenew: false },
  });
  const list = b.body.expenses;
  assert.equal(list.length, 2);
  assert.equal(list[0].name, 'Server'); // soonest first
  assert.equal(list[0].amountOmr, 3.845); // 10 USD
  assert.equal(list[0].daysLeft, 3);
  assert.equal(list[1].autoRenew, false);
  assert.equal(list[1].perMonthOmr, 1);
  assert.equal(b.body.summary.perMonthOmr, 4.845);
  assert.equal(b.body.summary.perYearOmr, 58.14);
  assert.equal(b.body.summary.dueSoon, 1);
  assert.equal(b.body.summary.next.name, 'Server');

  const edited = await call('PATCH', `/api/admin/expenses/${list[1].id}`, { token: tokens.admin, body: { amount: 24, note: 'two years' } });
  const dom = edited.body.expenses.find((e) => e.name === 'Domain');
  assert.equal(dom.amount, 24);
  assert.equal(dom.note, 'two years');
  assert.equal(dom.cycle, 'yearly'); // untouched fields stay

  const paused = await call('PATCH', `/api/admin/expenses/${dom.id}`, { token: tokens.admin, body: { active: false } });
  assert.equal(paused.body.summary.perMonthOmr, 3.845);

  const del = await call('DELETE', `/api/admin/expenses/${dom.id}`, { token: tokens.admin });
  assert.equal(del.body.expenses.length, 1);
  assert.equal((await call('DELETE', `/api/admin/expenses/${dom.id}`, { token: tokens.admin })).status, 404);
});

test('"Paid" saves the payment and moves the next date one cycle on', async () => {
  const made = await call('POST', '/api/admin/expenses', {
    token: tokens.admin, body: { name: 'WhatsApp', category: 'whatsapp', amount: 59, currency: 'USD', cycle: 'monthly', nextDue: '2027-01-31' },
  });
  const wa = made.body.expenses.find((e) => e.name === 'WhatsApp');
  const paid = await call('POST', `/api/admin/expenses/${wa.id}/paid`, { token: tokens.admin, body: { paidOn: '2027-01-30', reference: 'INV-1' } });
  assert.equal(paid.status, 200);
  assert.equal(paid.body.expenses.find((e) => e.id === wa.id).nextDue, '2027-02-28');
  const p = paid.body.payments.find((x) => x.reference === 'INV-1');
  assert.equal(p.amount, 59);
  assert.equal(p.currency, 'USD');
  assert.equal(p.name, 'WhatsApp');

  // A one-time cost is finished once paid.
  const once = await call('POST', '/api/admin/expenses', { token: tokens.admin, body: { name: 'Logo', cycle: 'once', amount: 30, nextDue: inDays(1) } });
  const logo = once.body.expenses.find((e) => e.name === 'Logo');
  const done = await call('POST', `/api/admin/expenses/${logo.id}/paid`, { token: tokens.admin, body: { amount: 25 } });
  const after = done.body.expenses.find((e) => e.id === logo.id);
  assert.equal(after.active, false);
  assert.equal(done.body.payments.find((x) => x.name === 'Logo').amount, 25);

  // Deleting a cost keeps its payments; a payment can be deleted on its own.
  const gone = await call('DELETE', `/api/admin/expenses/${logo.id}`, { token: tokens.admin });
  const kept = gone.body.payments.find((x) => x.name === 'Logo');
  assert.ok(kept);
  const removed = await call('DELETE', `/api/admin/expense-payments/${kept.id}`, { token: tokens.admin });
  assert.ok(!removed.body.payments.some((x) => x.name === 'Logo'));
});

test('a domain paid for 3 years counts per month and moves 3 years on', async () => {
  const made = await call('POST', '/api/admin/expenses', { token: tokens.admin, body: { name: 'Domain 3y', category: 'domain', amount: 36, cycle: '3years', nextDue: '2027-06-01' } });
  const d = made.body.expenses.find((e) => e.name === 'Domain 3y');
  assert.equal(d.perMonthOmr, 1);
  const paid = await call('POST', `/api/admin/expenses/${d.id}/paid`, { token: tokens.admin, body: { paidOn: '2027-05-30' } });
  assert.equal(paid.body.expenses.find((e) => e.id === d.id).nextDue, '2030-06-01');
});

test('a 6-month plan moves 6 months on', async () => {
  const made = await call('POST', '/api/admin/expenses', { token: tokens.admin, body: { name: 'Six', amount: 60, cycle: 'halfyearly', nextDue: '2027-06-21' } });
  const x = made.body.expenses.find((e) => e.name === 'Six');
  assert.equal(x.perMonthOmr, 10);
  const paid = await call('POST', `/api/admin/expenses/${x.id}/paid`, { token: tokens.admin, body: { paidOn: '2027-06-21' } });
  assert.equal(paid.body.expenses.find((e) => e.id === x.id).nextDue, '2027-12-21');
});

test('month steps keep the day and clamp to the month end', () => {
  assert.equal(addMonths('2027-01-31', 1), '2027-02-28');
  assert.equal(addMonths('2027-03-15', 12), '2028-03-15');
  assert.equal(addMonths('2027-11-30', 3), '2028-02-29');
});
