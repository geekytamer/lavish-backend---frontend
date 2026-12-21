// Server 1.35.0: Prices page, store subscriptions (store pays by card first,
// admin turns it on), Lavish services taken from weekly payments, gift fee.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-subs-'));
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

test('prices: only the admin reads and saves them; bad numbers are ignored', async () => {
  assert.strictEqual((await call('GET', '/api/admin/prices', { token: tokens.vendorA })).status, 403);
  const saved = await call('PUT', '/api/admin/prices', {
    token: tokens.admin,
    // 1.48.0: two packages; the new-store offer is off here (plans-two-1.48 covers it).
    body: { giftFee: 0.2, plans: { basic: 10, pro: 25 }, services: { delivery: 1.5, packing: '0.300' }, extras: { promo_codes: -4 }, commissionRate: 15, offer: { months: 0, launchMonths: 0 }, servicesOnHold: false },
  });
  assert.strictEqual(saved.status, 200, JSON.stringify(saved.body));
  assert.strictEqual(saved.body.giftFee, 0.2);
  assert.deepStrictEqual(saved.body.plans, { basic: 10, pro: 25 });
  assert.deepStrictEqual(saved.body.services, { delivery: 1.5, packing: 0.3 });
  assert.strictEqual(saved.body.extras.promo_codes, 0, 'negative price ignored');
  assert.strictEqual(saved.body.commissionRate, 15);
  const home = await call('GET', '/api/content/home');
  assert.strictEqual(home.body.giftFee, 0.2, 'app reads the gift fee');
});

test('gift orders add the gift fee; Thawani is charged for it', async () => {
  const r = await call('POST', '/api/orders', {
    token: tokens.sara,
    body: { id: 'o-gift', items: [{ productId: 'p-a1', quantity: 1 }], fulfillment: { 'v-a': 'pickup' }, gift: { recipientName: 'Huda', recipientPhone: '9123 4567' } },
  });
  assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  assert.strictEqual(r.body.order.giftFee, 0.2);
  assert.strictEqual(r.body.order.total, 10.2);
  const { buildLineItems } = require('../src/routes/payments')._internal;
  const lines = buildLineItems(db.get("SELECT * FROM orders WHERE id = 'o-gift'"));
  assert.deepStrictEqual(lines.map((l) => [l.name, l.unit_amount]), [['Order subtotal', 10000], ['Gift service', 200]]);
  const plain = await call('POST', '/api/orders', { body: { id: 'o-plain', items: [{ productId: 'p-a1', quantity: 1 }], fulfillment: { 'v-a': 'pickup' } } });
  assert.strictEqual(plain.body.order.total, 10, 'no fee without a gift');
});

test('store asks for a package, pays by card, admin turns it on', async () => {
  const before = await call('GET', '/api/subscriptions/me', { token: tokens.vendorA });
  assert.strictEqual(before.status, 200);
  assert.strictEqual(before.body.plan, null);
  assert.strictEqual(before.body.plans.find((p) => p.id === 'pro').price, 25);

  const asked = await call('POST', '/api/subscriptions/me/requests', { token: tokens.vendorA, body: { kind: 'plan', item: 'pro', months: 6 } });
  assert.strictEqual(asked.status, 201, JSON.stringify(asked.body));
  assert.strictEqual(asked.body.payment.amount, 135, '6 months save 10%');
  assert.strictEqual(asked.body.payment.status, 'pending');
  assert.match(asked.body.paymentUrl, /sess_/);
  const payId = asked.body.payment.id;

  // Not paid yet: the admin cannot turn it on.
  assert.strictEqual((await call('POST', `/api/subscriptions/payments/${payId}/apply`, { token: tokens.admin })).status, 409);
  // A store cannot turn things on for itself.
  assert.strictEqual((await call('POST', `/api/subscriptions/payments/${payId}/apply`, { token: tokens.vendorA })).status, 403);

  // Card page finishes: Thawani says paid, store is sent back to its dashboard.
  const sid = db.get('SELECT session_id FROM store_payments WHERE id = ?', [payId]).session_id;
  sessions[sid].payment_status = 'paid';
  const back = await call('GET', `/api/subscriptions/thawani/return?payment=${payId}&result=success`, { redirect: 'manual' });
  assert.strictEqual(back.status, 302);
  assert.match(back.location, /\/subscription\?payment=paid$/);

  const list = await call('GET', '/api/subscriptions', { token: tokens.admin });
  const a = list.body.stores.find((s) => s.vendorId === 'v-a');
  assert.strictEqual(a.requests[0].status, 'paid');
  assert.ok(db.get("SELECT id FROM notifications WHERE audience = 'admin' AND type = 'store_payment' AND title_en LIKE '%paid%'"));

  const on = await call('POST', `/api/subscriptions/payments/${payId}/apply`, { token: tokens.admin });
  assert.strictEqual(on.status, 200, JSON.stringify(on.body));
  assert.strictEqual(on.body.subscription.plan, 'pro');
  assert.strictEqual(on.body.subscription.features.page_builder, true);
  const until = new Date(on.body.subscription.planUntil);
  const days = (until - Date.now()) / 86400000;
  assert.ok(days > 175 && days < 190, `six months ahead, got ${days}`);
  assert.strictEqual(db.get("SELECT page_builder_enabled FROM vendors WHERE id = 'v-a'").page_builder_enabled, 1);
  assert.ok(db.get("SELECT id FROM notifications WHERE audience = 'vendor' AND vendor_id = 'v-a' AND type = 'store_payment'"));
});

test('a store only sees its own subscription; a cancelled card page changes nothing', async () => {
  const b = await call('GET', '/api/subscriptions/me', { token: tokens.vendorB });
  assert.strictEqual(b.body.vendorId, 'v-b');
  assert.strictEqual(b.body.payments.length, 0);
  const asked = await call('POST', '/api/subscriptions/me/requests', { token: tokens.vendorB, body: { kind: 'feature', item: 'promo_codes' } });
  assert.strictEqual(asked.body.payment.amount, 0, 'free extra (price 0) is paid at once');
  assert.strictEqual(asked.body.payment.status, 'paid');
  const plus = await call('POST', '/api/subscriptions/me/requests', { token: tokens.vendorB, body: { kind: 'plan', item: 'basic' } });
  const back = await call('GET', `/api/subscriptions/thawani/return?payment=${plus.body.payment.id}&result=cancel`, { redirect: 'manual' });
  assert.match(back.location, /payment=cancelled$/);
  assert.strictEqual(db.get('SELECT status FROM store_payments WHERE id = ?', [plus.body.payment.id]).status, 'pending');
  assert.strictEqual((await call('POST', '/api/subscriptions/me/requests', { token: tokens.vendorB, body: { kind: 'plan', item: 'gold' } })).status, 400);
});

test('admin records a bank payment and turns on Lavish services at once', async () => {
  const r = await call('POST', '/api/subscriptions/v-a/payments', {
    token: tokens.admin, body: { kind: 'service', item: 'packing', reference: 'Bank 123', apply: true },
  });
  assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  assert.strictEqual(r.body.subscription.services.packing, true);
  const put = await call('PUT', '/api/subscriptions/v-a', { token: tokens.admin, body: { services: { delivery: true }, planUntil: '2027-03-01' } });
  assert.strictEqual(put.status, 200, JSON.stringify(put.body));
  assert.deepStrictEqual(put.body.services, { delivery: true, packing: true });
  assert.strictEqual(put.body.planUntil, '2027-03-01');
  assert.strictEqual((await call('PUT', '/api/subscriptions/v-a', { token: tokens.admin, body: { planUntil: 'soon' } })).status, 400);
});

test('Lavish services are taken from the store payment, not the customer', async () => {
  const r = await call('POST', '/api/orders', { body: { id: 'o-svc', items: [{ productId: 'p-a1', quantity: 2 }], fulfillment: { 'v-a': 'delivery' } } });
  assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  assert.strictEqual(r.body.order.total, 22, 'customer pays items + store delivery fee only');
  assert.deepStrictEqual(r.body.order.fulfillment['v-a'].lavish, ['delivery', 'packing']);
  db.run("UPDATE orders SET payment_status = 'paid', paid_at = ? WHERE id = 'o-svc'", [new Date().toISOString()]);
  const order = db.get("SELECT * FROM orders WHERE id = 'o-svc'");
  const items = db.all("SELECT * FROM order_items WHERE order_id = 'o-svc'");
  const split = payouts.orderSplit(db, order, items);
  const a = split.vendors[0];
  assert.strictEqual(a.services, 1.8);
  // 20 sales - 15% (3) - 1.8 services + 2 delivery = 17.2
  assert.strictEqual(a.net, 17.2);
  assert.strictEqual(split.lavish.services, 1.8);
  // Customer view never shows the fee.
  const mine = await call('GET', '/api/orders/o-svc', { token: tokens.vendorA });
  assert.strictEqual(mine.status, 200);
  assert.deepStrictEqual(mine.body.order.fulfillment['v-a'].lavish, ['delivery', 'packing']);
  // Pickup orders skip delivery by Lavish.
  const pick = await call('POST', '/api/orders', { body: { id: 'o-pick', items: [{ productId: 'p-a1', quantity: 1 }], fulfillment: { 'v-a': 'pickup' } } });
  assert.deepStrictEqual(pick.body.order.fulfillment['v-a'].lavish, ['packing']);
});
