// Server 1.53.0 (owner, 2026-12-21): store packages paid by card with Thawani
// save the card, renew by themselves, and the store can cancel for the next renewal.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-renew-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
delete process.env.SEED_DEMO_DATA;

const db = require('../src/db');
const { createApp } = require('../src/index');
const { signToken } = require('../src/middleware/auth');
const thawani = require('../src/services/thawani');
const subs = require('../src/lib/subscriptions');
const renewals = require('../src/lib/storeRenewals');
const subsRoute = require('../src/routes/subscriptions');

let server;
let base;
const tokens = {};
const sessions = {};
const intents = {};
const calls = { customers: [], intents: [], deleted: [] };
let nextIntent = 'succeeded'; // what the fake bank does with the next charge

thawani.createSession = async (body) => {
  const id = `sess_${Object.keys(sessions).length + 1}`;
  sessions[id] = { session_id: id, client_reference_id: body.client_reference_id, metadata: body.metadata, payment_status: 'unpaid',
    total_amount: body.products.reduce((s, p) => s + p.unit_amount * p.quantity, 0), body };
  return { status: 200, body: { data: { session_id: id } } };
};
thawani.getSession = async (id) => ({ status: 200, body: { data: sessions[id] } });
thawani.createCustomer = async (body) => {
  calls.customers.push(body);
  return { status: 200, body: { data: { id: `cus_${calls.customers.length}` } } };
};
thawani.listPaymentMethods = async () => ({ status: 200, body: { data: [{ id: 'card_1', brand: 'Visa', masked_card: '424242******4242' }] } });
thawani.deletePaymentMethod = async (id) => { calls.deleted.push(id); return { status: 200, body: {} }; };
thawani.createIntent = async (body) => {
  const id = `pi_${calls.intents.length + 1}`;
  calls.intents.push(body);
  intents[id] = { id, amount: body.amount, status: 'requires_confirmation' };
  return { status: 200, body: { data: intents[id] } };
};
thawani.confirmIntent = async (id) => {
  if (nextIntent === 'succeeded') intents[id].status = 'succeeded';
  else if (nextIntent === 'action') { intents[id].status = 'requires_action'; intents[id].next_action = { url: 'https://uatcheckout.thawani.om/3ds/x' }; }
  else intents[id].status = 'failed';
  return { status: 200, body: { data: intents[id] } };
};
thawani.getIntent = async (id) => ({ status: 200, body: { data: intents[id] } });

const ymd = (n) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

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

before(async () => {
  for (const id of ['v-a', 'v-b', 'v-c']) db.run("INSERT INTO vendors (id, name, description, tags) VALUES (?, ?, '', '[]')", [id, `Store ${id}`]);
  tokens.admin = addUser('u-admin', 'admin@test.dev', 'admin');
  tokens.a = addUser('u-a', 'a@test.dev', 'vendor', 'v-a');
  tokens.b = addUser('u-b', 'b@test.dev', 'vendor', 'v-b');
  // No new-store offer and no services, so the amounts are plain.
  const r = await (async () => {
    server = createApp().listen(0);
    await new Promise((ok) => server.once('listening', ok));
    base = `http://127.0.0.1:${server.address().port}/api`;
    return call('PUT', '/admin/prices', { token: tokens.admin, body: { offer: { months: 0, launchMonths: 0 }, servicesOnHold: false } });
  })();
  assert.ok(r.status < 300, JSON.stringify(r.body));
});

after(() => {
  server?.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('paying a package by card saves the card for renewals', async () => {
  const r = await call('POST', '/subscriptions/me/requests', { token: tokens.a, body: { kind: 'plan', item: 'basic', months: 6 } });
  assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  const sess = Object.values(sessions).at(-1);
  assert.strictEqual(sess.body.customer_id, 'cus_1');
  assert.strictEqual(sess.body.save_card_on_success, true);
  sess.payment_status = 'paid';
  const pay = db.get("SELECT * FROM store_payments WHERE vendor_id = 'v-a' ORDER BY created_at DESC LIMIT 1");
  assert.ok(await subsRoute._internal.checkCardPayment(db, pay));
  const v = db.get("SELECT * FROM vendors WHERE id = 'v-a'");
  assert.strictEqual(v.card_id, 'card_1');
  assert.strictEqual(v.card_label, 'Visa •••• 4242');
  assert.strictEqual(v.renew_months, 6);
  // Paid first, the admin still turns it on.
  assert.strictEqual(db.get('SELECT status FROM store_payments WHERE id = ?', [pay.id]).status, 'paid');
  assert.ok(!subs.applyPayment(db, pay.id).error);
  const me = await call('GET', '/subscriptions/me', { token: tokens.a });
  assert.strictEqual(me.body.renewal.autoRenew, true);
  assert.strictEqual(me.body.renewal.card.label, 'Visa •••• 4242');
  assert.strictEqual(me.body.renewal.next.months, 6);
  assert.strictEqual(me.body.renewal.next.amount, 54);
});

test('the saved card renews the package a day before it ends, once', async () => {
  db.run("UPDATE vendors SET plan_until = ? WHERE id = 'v-a'", [ymd(1)]);
  nextIntent = 'succeeded';
  const out = await subsRoute.runRenewals(db);
  assert.deepStrictEqual(out.map((o) => o.status), ['paid']);
  assert.strictEqual(calls.intents.at(-1).payment_method_id, 'card_1');
  assert.strictEqual(calls.intents.at(-1).amount, 54000);
  const pay = db.get("SELECT * FROM store_payments WHERE vendor_id = 'v-a' AND auto = 1");
  assert.strictEqual(pay.status, 'applied');
  const v = db.get("SELECT plan, plan_until FROM vendors WHERE id = 'v-a'");
  assert.strictEqual(v.plan, 'basic');
  assert.ok(v.plan_until > ymd(150), v.plan_until);
  // Told the store and the admin.
  assert.ok(db.get("SELECT id FROM notifications WHERE dedupe_key = ?", [`renew_paid:${pay.id}`]));
  // Running again does not charge again.
  assert.deepStrictEqual(await subsRoute.runRenewals(db), []);
  assert.strictEqual(calls.intents.length, 1);
});

test('a renewal the bank wants confirmed, or that fails, is tried once and the store is told', async () => {
  db.run("UPDATE vendors SET plan = 'pro', plan_until = ?, card_id = 'card_9', card_label = 'Visa •••• 1111', renew_months = 1 WHERE id = 'v-b'", [ymd(0)]);
  nextIntent = 'action';
  let out = await subsRoute.runRenewals(db);
  assert.deepStrictEqual(out.map((o) => o.status), ['action']);
  const pay = db.get("SELECT * FROM store_payments WHERE vendor_id = 'v-b' AND auto = 1");
  assert.strictEqual(pay.status, 'pending');
  assert.strictEqual(pay.amount, 20);
  const n = db.get('SELECT data FROM notifications WHERE dedupe_key = ?', [`renew_action:${pay.id}`]);
  assert.ok(n && n.data.includes('3ds'));
  out = await subsRoute.runRenewals(db);
  assert.deepStrictEqual(out.map((o) => o.status), ['skipped']);
  // The store confirms on Thawani's page and comes back: it is turned on by itself.
  intents[pay.intent_id].status = 'succeeded';
  assert.ok(await subsRoute._internal.checkCardPayment(db, db.get('SELECT * FROM store_payments WHERE id = ?', [pay.id])));
  assert.strictEqual(db.get('SELECT status FROM store_payments WHERE id = ?', [pay.id]).status, 'applied');

  db.run("UPDATE vendors SET plan_until = ? WHERE id = 'v-b'", [ymd(1)]);
  nextIntent = 'failed';
  out = await subsRoute.runRenewals(db);
  assert.deepStrictEqual(out.map((o) => o.status), ['failed']);
  const failed = db.get("SELECT * FROM store_payments WHERE vendor_id = 'v-b' AND auto = 1 AND status = 'pending'");
  assert.ok(failed.failure);
  const me = await call('GET', '/subscriptions/me', { token: tokens.b });
  assert.strictEqual(me.body.renewal.lastAuto.failed, true);
  // "Pay now" opens the normal card page for it.
  const p = await call('POST', `/subscriptions/me/requests/${failed.id}/pay`, { token: tokens.b });
  assert.strictEqual(p.status, 200, JSON.stringify(p.body));
  assert.ok(p.body.paymentUrl);
});

test('the store cancels for the next renewal, can undo it, and can remove its card', async () => {
  db.run("UPDATE vendors SET plan = 'basic', plan_until = ?, card_id = 'card_c', card_label = 'Mastercard •••• 5555' WHERE id = 'v-a'", [ymd(1)]);
  let r = await call('POST', '/subscriptions/me/cancel', { token: tokens.a });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.strictEqual(r.body.renewal.cancelAtEnd, true);
  assert.strictEqual(r.body.renewal.autoRenew, false);
  assert.strictEqual(r.body.plan, 'basic'); // still on until the end
  const before = calls.intents.length;
  const out = await subsRoute.runRenewals(db);
  assert.ok(!out.some((o) => o.vendorId === 'v-a'));
  assert.strictEqual(calls.intents.filter((b) => b.metadata.vendorId === 'v-a').length, 1);
  assert.ok(calls.intents.length >= before);
  assert.ok(db.get("SELECT id FROM notifications WHERE audience = 'admin' AND dedupe_key LIKE 'store_cancel:v-a:%'"));

  // After the end: no late flags, the admin can stop it at once.
  const ended = subs.lateInfo({ plan: 'basic', plan_until: ymd(-2), cancel_at_end: 1, status: 'active' }, require('../src/lib/prices').loadPrices(db));
  assert.strictEqual(ended.level, null);
  assert.strictEqual(ended.cancelled, true);
  assert.strictEqual(ended.canStop, true);
  const list = await call('GET', '/subscriptions', { token: tokens.admin });
  const row = (list.body.stores || list.body).find((s) => s.vendorId === 'v-a');
  assert.strictEqual(row.cancelAtEnd, true);

  r = await call('POST', '/subscriptions/me/resume', { token: tokens.a, body: {} });
  assert.strictEqual(r.body.renewal.cancelAtEnd, false);
  assert.strictEqual(r.body.renewal.autoRenew, true);

  r = await call('DELETE', '/subscriptions/me/card', { token: tokens.a });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.renewal.card, null);
  assert.deepStrictEqual(calls.deleted, ['card_c']);
});

test('another store cannot cancel without a package, and renewals can be switched off', async () => {
  const r = await call('POST', '/subscriptions/me/cancel', { token: addUser('u-c', 'c@test.dev', 'vendor', 'v-c') });
  assert.strictEqual(r.status, 409);
  db.run("UPDATE vendors SET plan = 'basic', plan_until = ?, card_id = 'card_z' WHERE id = 'v-c'", [ymd(0)]);
  require('../src/lib/settings').setSetting(db, 'auto_renew_off', '1');
  assert.deepStrictEqual(await subsRoute.runRenewals(db), []);
  require('../src/lib/settings').setSetting(db, 'auto_renew_off', '0');
});
