// Server 1.41.0: commission per package, a store's own fees (with an end
// date), free time on a package, the admin payments list, and what the store
// is shown it pays.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-fees-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
delete process.env.SEED_DEMO_DATA;

const db = require('../src/db');
const { createApp } = require('../src/index');
const { signToken } = require('../src/middleware/auth');
const thawani = require('../src/services/thawani');
const payouts = require('../src/lib/payouts');

let server;
let base;
const tokens = {};
// Fake Thawani: sessions are "paid" once the test says so.
const sessions = {};
thawani.createSession = async (body) => {
  const id = `sess_${Object.keys(sessions).length + 1}`;
  sessions[id] = { session_id: id, client_reference_id: body.client_reference_id, metadata: body.metadata, payment_status: 'unpaid',
    total_amount: body.products.reduce((s, p) => s + p.unit_amount * p.quantity, 0) };
  return { status: 200, body: { data: { session_id: id } } };
};
thawani.getSession = async (id) => ({ status: 200, body: { data: sessions[id] } });

async function call(method, url, { token, body, redirect } = {}) {
  const res = await fetch(base + url, {
    method,
    redirect: redirect || 'follow',
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* not json */ }
  return { status: res.status, body: json, location: res.headers.get('location') };
}

function addUser(id, email, role, vendorId = null) {
  db.run('INSERT INTO users (id, email, password_hash, role, vendor_id, created_at) VALUES (?, ?, ?, ?, ?, ?)', [
    id, email, 'x', role, vendorId, new Date().toISOString(),
  ]);
  return signToken({ id, role, vendor_id: vendorId });
}

before(async () => {
  db.run("INSERT INTO vendors (id, name, description, tags, offers_delivery, offers_pickup, delivery_fee) VALUES ('v-a', 'Store A', '', '[]', 1, 1, 2)");
  db.run("INSERT INTO vendors (id, name, description, tags) VALUES ('v-b', 'Store B', '', '[]')");
  db.run(`INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity)
          VALUES ('p-a1', 'v-a', 'Dress', 10, '[]', '[]', 50)`);
  tokens.admin = addUser('u-admin', 'admin@test.dev', 'admin');
  tokens.vendorA = addUser('u-va', 'a@test.dev', 'vendor', 'v-a');
  tokens.vendorB = addUser('u-vb', 'b@test.dev', 'vendor', 'v-b');
  tokens.sara = addUser('u-sara', 'sara@test.dev', 'customer');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});


const fees = require('../src/lib/fees');

test('each package has its own commission; a store gets its package rate', async () => {
  const saved = await call('PUT', '/api/admin/prices', {
    token: tokens.admin,
    // 1.48.0: two packages; the new-store offer is off here (tests/plans-two-1.48 covers it).
    body: { commissionRate: 15, plans: { basic: 25, pro: 18 }, services: { delivery: 1.5, packing: 0.3 }, commission: { basic: '', pro: 12 }, offer: { months: 0, launchMonths: 0 }, servicesOnHold: false },
  });
  assert.strictEqual(saved.status, 200, JSON.stringify(saved.body));
  assert.deepStrictEqual(saved.body.commission, { basic: null, pro: 12 });
  assert.strictEqual((await call('PUT', '/api/admin/prices', { token: tokens.admin, body: { commission: { pro: 150 } } })).body.commission.pro, 12, 'over 100% ignored');

  await call('PUT', '/api/subscriptions/v-a', { token: tokens.admin, body: { plan: 'pro' } });
  await call('PUT', '/api/subscriptions/v-b', { token: tokens.admin, body: { plan: 'basic' } });
  const rate = payouts.currentRates(db);
  assert.strictEqual(rate('v-a'), 12, 'Pro = 12%');
  assert.strictEqual(rate('v-b'), 15, 'Basic has no own rate = platform 15%');

  const me = await call('GET', '/api/subscriptions/me', { token: tokens.vendorA });
  assert.strictEqual(me.body.fees.commissionRate, 12);
  assert.strictEqual(me.body.fees.commissionFrom, 'plan');
  assert.strictEqual(me.body.fees.planPrice, 18);
  assert.deepStrictEqual(me.body.plans.map((p) => p.commissionRate), [15, 12]);

  // An order freezes the package rate.
  const r = await call('POST', '/api/orders', { body: { id: 'o-1', items: [{ productId: 'p-a1', quantity: 1 }], fulfillment: { 'v-a': 'pickup' } } });
  assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  assert.strictEqual(db.get("SELECT commission_rate FROM order_items WHERE order_id = 'o-1'").commission_rate, 12);
});

test('admin gives one store its own fees until a date; the store is told', async () => {
  const put = await call('PUT', '/api/subscriptions/v-a', {
    token: tokens.admin,
    body: { fees: { commissionRate: 5, planPrice: 9, services: { delivery: 1 }, until: '2099-01-31', note: 'Launch offer' } },
  });
  assert.strictEqual(put.status, 200, JSON.stringify(put.body));
  const f = put.body.fees;
  assert.strictEqual(f.commissionRate, 5);
  assert.strictEqual(f.commissionFrom, 'store');
  assert.strictEqual(f.planPrice, 9);
  assert.strictEqual(f.normalPlanPrice, 18);
  assert.strictEqual(f.services.delivery.price, 1);
  assert.strictEqual(f.services.packing.price, 0.3, 'packing keeps the normal price');
  assert.strictEqual(f.own.note, 'Launch offer');
  assert.strictEqual(f.own.active, true);
  assert.strictEqual(put.body.plans.find((p) => p.id === 'pro').price, 9, 'store sees its own package price');
  assert.ok(db.get("SELECT id FROM notifications WHERE audience = 'vendor' AND vendor_id = 'v-a' AND title_en = 'Your Lavish fees changed'"));

  // Renewing the package charges the store's own price.
  const asked = await call('POST', '/api/subscriptions/me/requests', { token: tokens.vendorA, body: { kind: 'plan', item: 'pro', months: 6 } });
  assert.strictEqual(asked.body.payment.amount, 54);
  // Another package is the normal price.
  const other = await call('POST', '/api/subscriptions/me/requests', { token: tokens.vendorA, body: { kind: 'plan', item: 'basic' } });
  assert.strictEqual(other.body.payment.amount, 25);

  // Delivery by Lavish uses the store's own price on new orders.
  db.run(`UPDATE vendors SET services = '{"delivery":true}' WHERE id = 'v-a'`);
  const o = await call('POST', '/api/orders', { body: { id: 'o-2', items: [{ productId: 'p-a1', quantity: 1 }], fulfillment: { 'v-a': 'delivery' } } });
  assert.strictEqual(o.status, 201, JSON.stringify(o.body));
  const line = db.get("SELECT commission_rate, service_fee FROM order_items WHERE order_id = 'o-2'");
  assert.strictEqual(line.commission_rate, 5);
  assert.strictEqual(line.service_fee, 1);

  assert.strictEqual((await call('PUT', '/api/subscriptions/v-a', { token: tokens.admin, body: { fees: { commissionRate: 120 } } })).status, 400);
  assert.strictEqual((await call('PUT', '/api/subscriptions/v-a', { token: tokens.admin, body: { fees: { until: 'soon' } } })).status, 400);
});

test('after the end date the store pays its package fees again', async () => {
  await call('PUT', '/api/subscriptions/v-a', { token: tokens.admin, body: { fees: { until: '2020-01-01' } } });
  const row = db.get("SELECT * FROM vendors WHERE id = 'v-a'");
  const f = fees.storeFees(db, row);
  assert.strictEqual(f.commissionRate, 12);
  assert.strictEqual(f.commissionFrom, 'plan');
  assert.strictEqual(f.planPrice, 18);
  assert.strictEqual(f.services.delivery.price, 1.5);
  assert.strictEqual(f.own.expired, true);
  // Clearing every own fee leaves nothing behind.
  const cleared = await call('PUT', '/api/subscriptions/v-a', {
    token: tokens.admin, body: { fees: { commissionRate: '', planPrice: '', services: { delivery: '' }, until: '', note: '' } },
  });
  assert.strictEqual(cleared.body.fees.own.active, false);
  assert.strictEqual(db.get("SELECT fee_overrides FROM vendors WHERE id = 'v-a'").fee_overrides, null);
  assert.strictEqual(db.get("SELECT commission_rate FROM vendors WHERE id = 'v-a'").commission_rate, null);
});

test('free time on a package (extension) moves the end date and is listed', async () => {
  await call('PUT', '/api/subscriptions/v-a', { token: tokens.admin, body: { planUntil: '2099-01-10' } });
  const ext = await call('POST', '/api/subscriptions/v-a/extend', { token: tokens.admin, body: { months: 1, days: 5, note: 'Sorry for the wait' } });
  assert.strictEqual(ext.status, 201, JSON.stringify(ext.body));
  assert.strictEqual(ext.body.until, '2099-02-15');
  assert.strictEqual(ext.body.subscription.planUntil, '2099-02-15');
  assert.strictEqual(ext.body.payment.method, 'gift');
  assert.strictEqual(ext.body.payment.amount, 0);
  assert.strictEqual(ext.body.payment.status, 'applied');
  assert.strictEqual(ext.body.payment.coversUntil, '2099-02-15');
  assert.strictEqual((await call('POST', '/api/subscriptions/v-a/extend', { token: tokens.admin, body: {} })).status, 400);
  assert.strictEqual((await call('POST', '/api/subscriptions/v-a/extend', { token: tokens.vendorA, body: { months: 1 } })).status, 403);
  db.run("INSERT INTO vendors (id, name, description, tags) VALUES ('v-c', 'Store C', '', '[]')");
  assert.strictEqual((await call('POST', '/api/subscriptions/v-c/extend', { token: tokens.admin, body: { months: 1 } })).status, 409, 'no package');
});

test('admin payments list: every payment, what it is for, its status', async () => {
  const sid = db.get("SELECT session_id FROM store_payments WHERE vendor_id = 'v-a' AND item = 'basic' AND status = 'pending'").session_id;
  sessions[sid].payment_status = 'paid';
  const list = await call('GET', '/api/subscriptions/payments', { token: tokens.admin });
  assert.strictEqual(list.status, 200, JSON.stringify(list.body));
  const pro = list.body.payments.find((p) => p.item === 'basic');
  assert.strictEqual(pro.status, 'paid', 'card payment checked with Thawani on the way');
  assert.strictEqual(pro.vendorName, 'Store A');
  assert.ok(list.body.counts.applied >= 1);
  assert.ok(list.body.received >= 25);
  const paid = await call('GET', '/api/subscriptions/payments?status=pending', { token: tokens.admin });
  assert.ok(paid.body.payments.every((p) => p.status === 'pending'));
  // Applying a package payment records until when it covers.
  const on = await call('POST', `/api/subscriptions/payments/${pro.id}/apply`, { token: tokens.admin });
  assert.strictEqual(on.status, 200, JSON.stringify(on.body));
  assert.strictEqual(on.body.payment.coversUntil, on.body.subscription.planUntil);
  assert.strictEqual((await call('GET', '/api/subscriptions/payments', { token: tokens.vendorA })).status, 403);
});
