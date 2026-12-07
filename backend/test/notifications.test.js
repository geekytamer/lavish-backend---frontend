// 1.7.0: notifications for new orders, order steps and payouts.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-notify-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
delete process.env.SEED_DEMO_DATA;
delete process.env.RESEND_API_KEY;
delete process.env.FIREBASE_SERVICE_ACCOUNT;

const db = require('../src/db');
const { createApp } = require('../src/index');
const { signToken } = require('../src/middleware/auth');
const notify = require('../src/services/notify');
const { omanDay } = require('../src/lib/payouts');

let server;
let base;
const admin = signToken({ id: 'u-admin', role: 'admin' });
const vendorA = signToken({ id: 'u-va', role: 'vendor', vendor_id: 'v-a' });
const vendorB = signToken({ id: 'u-vb', role: 'vendor', vendor_id: 'v-b' });
const customer = signToken({ id: 'u-c', role: 'customer' });
const other = signToken({ id: 'u-o', role: 'customer' });

async function call(method, url, token, body, headers = {}) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const silence = console.log;
before(async () => {
  console.log = () => {};
  const now = new Date().toISOString();
  db.run("INSERT INTO users (id, email, password_hash, role, created_at) VALUES ('u-admin', 'admin@t.dev', 'x', 'admin', ?)", [now]);
  db.run("INSERT INTO users (id, email, password_hash, role, vendor_id, created_at) VALUES ('u-va', 'a@t.dev', 'x', 'vendor', 'v-a', ?)", [now]);
  db.run("INSERT INTO users (id, email, password_hash, role, vendor_id, created_at) VALUES ('u-vb', 'b@t.dev', 'x', 'vendor', 'v-b', ?)", [now]);
  db.run("INSERT INTO users (id, email, password_hash, role, created_at) VALUES ('u-c', 'c@t.dev', 'x', 'customer', ?)", [now]);
  db.run("INSERT INTO users (id, email, password_hash, role, created_at) VALUES ('u-o', 'o@t.dev', 'x', 'customer', ?)", [now]);
  db.run("INSERT INTO app_settings (key, value) VALUES ('commission_rate', '10')");
  db.run("INSERT INTO vendors (id, name, description, tags, status, email) VALUES ('v-a', 'Store A', '', '[]', 'active', 'shop-a@t.dev')");
  db.run("INSERT INTO vendors (id, name, description, tags, status) VALUES ('v-b', 'Store B', '', '[]', 'active')");
  db.run("INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity) VALUES ('p-a', 'v-a', 'Abaya', 10, '[]', '[]', 50)");
  db.run("INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity) VALUES ('p-b', 'v-b', 'Dress', 20, '[]', '[]', 50)");
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(() => {
  console.log = silence;
  if (server) server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const markPaid = (id) => db.run("UPDATE orders SET payment_status = 'paid', status = 'paid', paid_at = ? WHERE id = ?", [new Date().toISOString(), id]);
const types = async (token, query = '') => (await call('GET', `/notifications${query}`, token)).body.notifications.map((n) => n.type);

test('a paid order notifies the customer, each store and the admins', async () => {
  const created = await call('POST', '/orders', customer, {
    id: 'o-1', items: [{ productId: 'p-a', quantity: 1 }, { productId: 'p-b', quantity: 1 }], shippingAddress: 'Muscat',
  });
  assert.strictEqual(created.status, 201);
  markPaid('o-1');
  db.run("UPDATE order_items SET status = 'paid' WHERE order_id = 'o-1'");
  await notify.orderPaid(db, 'o-1');
  await notify.orderPaid(db, 'o-1'); // twice = still one of each

  assert.deepStrictEqual(await types(customer), ['order_placed']);
  assert.deepStrictEqual(await types(vendorA), ['new_order']);
  assert.deepStrictEqual(await types(vendorB), ['new_order']);
  assert.deepStrictEqual(await types(admin), ['new_order']);
  assert.deepStrictEqual(await types(other), []);

  const ar = await call('GET', '/notifications?lang=ar', vendorA);
  assert.ok(ar.body.notifications[0].title.startsWith('طلب جديد'));
  assert.strictEqual(ar.body.notifications[0].orderId, 'o-1');
  assert.strictEqual(ar.body.unread, 1);
});

test('reading notifications only touches your own', async () => {
  const list = await call('GET', '/notifications', vendorA);
  const id = list.body.notifications[0].id;
  assert.strictEqual((await call('POST', `/notifications/${id}/read`, vendorB)).status, 404);
  const read = await call('POST', `/notifications/${id}/read`, vendorA);
  assert.strictEqual(read.body.unread, 0);
  const count = await call('GET', '/notifications/unread-count', vendorB);
  assert.strictEqual(count.body.unread, 1);
  assert.ok(count.body.latestId);
  await call('POST', '/notifications/read-all', vendorB);
  assert.strictEqual((await call('GET', '/notifications/unread-count', vendorB)).body.unread, 0);
});

test('store steps: preparing, with delivery, delivered reach the customer', async () => {
  const prep = await call('PATCH', '/orders/o-1/status', vendorA, { status: 'processing', note: 'At the tailor' });
  assert.strictEqual(prep.status, 200);
  assert.ok(prep.body.order.items.every((i) => i.vendor_id === 'v-a'));
  // Store B has not started, so the whole order is still "paid" (new).
  assert.strictEqual(prep.body.order.status, 'paid');
  await call('PATCH', '/orders/o-1/status', vendorB, { status: 'processing' });
  assert.strictEqual(db.get("SELECT status FROM orders WHERE id = 'o-1'").status, 'processing');

  await call('PATCH', '/orders/o-1/status', vendorA, { status: 'shipped', note: 'Driver Ali' });
  await call('PATCH', '/orders/o-1/status', vendorA, { status: 'shipped', note: 'Driver Ali' }); // same step again: no new alert
  await call('PATCH', '/orders/o-1/status', vendorA, { status: 'delivered' });
  await new Promise((r) => setTimeout(r, 30));

  const list = (await call('GET', '/notifications', customer)).body.notifications;
  assert.deepStrictEqual(list.map((n) => n.type), ['order_delivered', 'order_shipped', 'order_processing', 'order_processing', 'order_placed']);
  // Two stores in the order, so the store is named; the note is included.
  assert.match(list.find((n) => n.type === 'order_shipped').body, /Store A.*Driver Ali/);

  const detail = (await call('GET', '/orders/o-1', customer)).body.order;
  assert.deepStrictEqual(detail.timeline.map((t) => t.status), ['processing', 'processing', 'shipped', 'shipped', 'delivered']);
  assert.strictEqual(detail.timeline[0].note, 'At the tailor');
  const forB = (await call('GET', '/orders/o-1', vendorB)).body.order.timeline;
  assert.ok(forB.every((t) => t.vendorId === 'v-b'));
});

test('a store cannot prepare an order that is not paid', async () => {
  await call('POST', '/orders', customer, { id: 'o-unpaid', items: [{ productId: 'p-a', quantity: 1 }], shippingAddress: 'x' });
  const res = await call('PATCH', '/orders/o-unpaid/status', vendorA, { status: 'processing' });
  assert.strictEqual(res.status, 400);
});

test('payout reminders: admin is told whom to pay, each store what it gets', async () => {
  const today = omanDay();
  const sent = await call('POST', '/notifications/payout-reminders', admin, { period: 'week', date: today });
  assert.strictEqual(sent.status, 200);
  assert.deepStrictEqual(sent.body.stores.map((s) => [s.name, s.amount]).sort(), [['Store A', 9], ['Store B', 18]]);

  const adminList = (await call('GET', '/notifications', admin)).body.notifications.filter((n) => n.type === 'payout_due');
  assert.strictEqual(adminList.length, 2);
  assert.ok(adminList.some((n) => n.title === 'Pay Store A OMR 9.000'));
  const a = (await call('GET', '/notifications', vendorA)).body.notifications.find((n) => n.type === 'payout_upcoming');
  assert.strictEqual(a.title, 'You will receive OMR 9.000 from Lavish');
  assert.match(a.body, /1 order\(s\).*commission \(10%\) OMR 1\.000/);
  assert.strictEqual((await call('POST', '/notifications/payout-reminders', vendorA, {})).status, 403);
});

test('the timer reminds each finished period only once', async () => {
  // Pretend it is next Monday: this week is now the last finished week.
  const nextWeek = new Date(Date.now() + 7 * 86400000);
  const first = await notify.runDueReminders(db, nextWeek);
  assert.strictEqual(first[0].created, 2);
  const again = await notify.runDueReminders(db, nextWeek);
  assert.strictEqual(again[0].created, 0);
  await call('PUT', '/notifications/settings', admin, { payoutReminders: 'off' });
  assert.deepStrictEqual(await notify.runDueReminders(db, nextWeek), []);
  const settings = await call('GET', '/notifications/settings', admin);
  assert.strictEqual(settings.body.payoutReminders, 'off');
  assert.strictEqual(settings.body.pushEnabled, false);
});

test('paying a store tells the store', async () => {
  const paid = await call('POST', '/payouts/settle', admin, { vendorId: 'v-b', period: 'week', reference: 'Bank 9' });
  assert.strictEqual(paid.status, 201);
  await new Promise((r) => setTimeout(r, 30));
  const n = (await call('GET', '/notifications', vendorB)).body.notifications[0];
  assert.strictEqual(n.type, 'payout_paid');
  assert.match(n.body, /Bank 9/);
});

test('the app can register a phone for push', async () => {
  const res = await call('POST', '/notifications/devices', customer, { token: 'tok-1', platform: 'android', lang: 'ar' });
  assert.strictEqual(res.status, 201);
  assert.strictEqual(db.get("SELECT user_id, lang FROM device_tokens WHERE token = 'tok-1'").lang, 'ar');
  await call('DELETE', '/notifications/devices', customer, { token: 'tok-1' });
  assert.strictEqual(db.get("SELECT COUNT(*) AS n FROM device_tokens").n, 0);
  assert.strictEqual((await call('POST', '/notifications/devices', null, { token: 'x' })).status, 401);
});
