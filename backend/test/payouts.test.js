// 1.5.0: one order with several stores, money split per store, weekly/monthly
// statements and paying a store for a period exactly once.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-payouts-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
delete process.env.SEED_DEMO_DATA;

const db = require('../src/db');
const { createApp } = require('../src/index');
const { signToken } = require('../src/middleware/auth');
const { periodBounds } = require('../src/lib/payouts');

let server;
let base;
const admin = signToken({ id: 'u-admin', role: 'admin' });
const vendorA = signToken({ id: 'u-va', role: 'vendor', vendor_id: 'v-a' });
const vendorB = signToken({ id: 'u-vb', role: 'vendor', vendor_id: 'v-b' });
const customer = signToken({ id: 'u-c', role: 'customer', email: 'c@t.dev' });

async function call(method, url, token, body) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

before(async () => {
  const now = new Date().toISOString();
  db.run("INSERT INTO users (id, email, password_hash, role, created_at) VALUES ('u-admin', 'admin@t.dev', 'x', 'admin', ?)", [now]);
  db.run("INSERT INTO users (id, email, password_hash, role, vendor_id, created_at) VALUES ('u-va', 'a@t.dev', 'x', 'vendor', 'v-a', ?)", [now]);
  db.run("INSERT INTO users (id, email, password_hash, role, vendor_id, created_at) VALUES ('u-vb', 'b@t.dev', 'x', 'vendor', 'v-b', ?)", [now]);
  db.run("INSERT INTO users (id, email, password_hash, role, created_at) VALUES ('u-c', 'c@t.dev', 'x', 'customer', ?)", [now]);
  db.run("INSERT INTO app_settings (key, value) VALUES ('commission_rate', '10')");
  db.run("INSERT INTO vendors (id, name, description, tags, status, commission_rate) VALUES ('v-a', 'Store A', '', '[]', 'active', 20)");
  db.run("INSERT INTO vendors (id, name, description, tags, status) VALUES ('v-b', 'Store B', '', '[]', 'active')");
  db.run("INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity) VALUES ('p-a', 'v-a', 'Dress', 10, '[]', '[]', 50)");
  db.run("INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity) VALUES ('p-b', 'v-b', 'Shirt', 20, '[]', '[]', 50)");
  db.run("INSERT INTO coupons (code, id, discount_type, discount_value, active, vendor_id) VALUES ('ASALE', 'c1', 'fixed', 4, 1, 'v-a')");

  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(() => {
  if (server) server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const markPaid = (id) => db.run("UPDATE orders SET payment_status = 'paid', paid_at = ? WHERE id = ?", [new Date().toISOString(), id]);

test('weeks start Monday and months on the 1st (Oman time)', () => {
  const w = periodBounds('week', '2026-12-06'); // a Sunday
  assert.strictEqual(w.start, '2026-11-30');
  assert.strictEqual(w.end, '2026-12-06');
  assert.strictEqual(w.from, '2026-11-29T20:00:00.000Z');
  const m = periodBounds('month', '2026-02-14');
  assert.strictEqual(m.start, '2026-02-01');
  assert.strictEqual(m.end, '2026-02-28');
});

test('one payment for two stores: admin sees one invoice with the split', async () => {
  const created = await call('POST', '/orders', customer, {
    id: 'o-multi',
    items: [{ productId: 'p-a', quantity: 2 }, { productId: 'p-b', quantity: 1 }],
    shippingAddress: 'Muscat', couponCode: 'ASALE',
  });
  assert.strictEqual(created.status, 201);
  // Customer response never shows commission.
  assert.ok(!JSON.stringify(created.body).includes('commission'));
  markPaid('o-multi');

  const { body } = await call('GET', '/orders/o-multi', admin);
  const split = body.order.split;
  const a = split.vendors.find((x) => x.vendorId === 'v-a');
  const b = split.vendors.find((x) => x.vendorId === 'v-b');
  // Store A: 20 sales - 4 store coupon = 16, 20% commission 3.2, gets 12.8.
  assert.deepStrictEqual([a.sales, a.discount, a.commissionRate, a.commission, a.net], [20, 4, 20, 3.2, 12.8]);
  // Store B: 20 sales, platform 10% = 2, gets 18.
  assert.deepStrictEqual([b.sales, b.discount, b.commission, b.net], [20, 0, 2, 18]);
  assert.strictEqual(a.payoutStatus, 'to_pay');
  assert.strictEqual(split.storesGet, 30.8);
  // Lavish keeps commission + tax + delivery.
  assert.strictEqual(split.lavish.keeps, Math.round((5.2 + body.order.tax_amount + body.order.shipping_fee) * 1000) / 1000);
  // Total charged = what stores get + what Lavish keeps.
  assert.strictEqual(Math.round((split.storesGet + split.lavish.keeps) * 1000) / 1000, body.order.total);
});

test('a store only sees its own part of the order', async () => {
  const { body } = await call('GET', '/orders/o-multi', vendorB);
  assert.ok(body.order.items.every((i) => i.vendor_id === 'v-b'));
  assert.strictEqual(body.order.total, undefined);
  assert.strictEqual(body.order.split.vendors.length, 1);
  assert.strictEqual(body.order.split.lavish, undefined);
  const own = await call('GET', '/vendors/v-b/orders', vendorB);
  assert.strictEqual(own.body.orders[0].items.length, 1);
});

test('customer order history hides commission fields', async () => {
  const { body } = await call('GET', '/orders', customer);
  const item = Object.values(body.orders[0].vendorReceipts)[0].items[0];
  assert.strictEqual(item.commission_rate, undefined);
  assert.strictEqual(item.payout_id, undefined);
});

test('unpaid and cancelled orders are not owed', async () => {
  await call('POST', '/orders', customer, { id: 'o-unpaid', items: [{ productId: 'p-b', quantity: 1 }], shippingAddress: 'x' });
  await call('POST', '/orders', customer, { id: 'o-cancel', items: [{ productId: 'p-b', quantity: 1 }], shippingAddress: 'x' });
  markPaid('o-cancel');
  db.run("UPDATE order_items SET status = 'cancelled' WHERE order_id = 'o-cancel'");
  const { body } = await call('GET', '/payouts/statement?period=week', admin);
  const b = body.vendors.find((x) => x.vendorId === 'v-b');
  assert.strictEqual(b.due, 18);
  assert.strictEqual(body.totals.due, 30.8);
});

test('a store sees only its own statement', async () => {
  const { status, body } = await call('GET', '/payouts/statement?period=month&vendorId=v-b', vendorA);
  assert.strictEqual(status, 200);
  assert.deepStrictEqual(body.vendors.map((x) => x.vendorId), ['v-a']);
  assert.strictEqual(body.vendors[0].due, 12.8);
  const denied = await call('POST', '/payouts/settle', vendorA, { vendorId: 'v-a' });
  assert.strictEqual(denied.status, 403);
});

test('order-by-order statement for one store (admin and the store itself)', async () => {
  const { status, body } = await call('GET', '/payouts/statement/orders?period=week&vendorId=v-a', admin);
  assert.strictEqual(status, 200);
  assert.strictEqual(body.vendor.name, 'Store A');
  assert.strictEqual(body.orders.length, 1);
  const o = body.orders[0];
  assert.strictEqual(o.orderId, 'o-multi');
  assert.strictEqual(o.status, 'to_pay');
  assert.strictEqual(o.items[0].name, 'Dress');
  assert.deepStrictEqual([o.sales, o.discount, o.commission, o.net, o.due], [20, 4, 3.2, 12.8, 12.8]);
  assert.strictEqual(body.totals.due, 12.8);

  // A store gets its own statement whatever vendorId it asks for.
  const own = await call('GET', '/payouts/statement/orders?period=week&vendorId=v-b', vendorA);
  assert.strictEqual(own.body.vendor.id, 'v-a');
  assert.strictEqual((await call('GET', '/payouts/statement/orders?period=week', admin)).status, 400);
  assert.strictEqual((await call('GET', '/payouts/statement/orders?period=week&vendorId=nope', admin)).status, 404);
  assert.strictEqual((await call('GET', '/payouts/statement/orders?period=week&vendorId=v-a', customer)).status, 403);
});

test('paying a store for the week records it once and links the sales', async () => {
  const paid = await call('POST', '/payouts/settle', admin, { vendorId: 'v-a', period: 'week', reference: 'Bank 123' });
  assert.strictEqual(paid.status, 201);
  assert.strictEqual(paid.body.payout.amount, 12.8);
  assert.strictEqual(paid.body.payout.status, 'paid');
  assert.strictEqual(paid.body.payout.reference, 'Bank 123');

  const again = await call('POST', '/payouts/settle', admin, { vendorId: 'v-a', period: 'week' });
  assert.strictEqual(again.status, 400);

  const st = await call('GET', '/payouts/statement?period=week', admin);
  const a = st.body.vendors.find((x) => x.vendorId === 'v-a');
  assert.deepStrictEqual([a.net, a.paid, a.due], [12.8, 12.8, 0]);

  const lines = await call('GET', `/payouts/${paid.body.payout.id}/lines`, vendorA);
  assert.strictEqual(lines.body.lines.length, 1);
  assert.strictEqual((await call('GET', `/payouts/${paid.body.payout.id}/lines`, vendorB)).status, 403);

  const order = await call('GET', '/orders/o-multi', admin);
  assert.strictEqual(order.body.order.split.vendors.find((x) => x.vendorId === 'v-a').payoutStatus, 'paid_out');

  // Cancelling the payout makes the money due again.
  await call('PATCH', `/payouts/${paid.body.payout.id}`, admin, { status: 'cancelled' });
  const st2 = await call('GET', '/payouts/statement?period=week', admin);
  assert.strictEqual(st2.body.vendors.find((x) => x.vendorId === 'v-a').due, 12.8);
});

test('older unpaid money shows on the next period', async () => {
  db.run("UPDATE orders SET paid_at = '2026-01-05T08:00:00.000Z' WHERE id = 'o-multi'");
  const { body } = await call('GET', '/payouts/statement?period=week&date=2026-01-20', admin);
  const a = body.vendors.find((x) => x.vendorId === 'v-a');
  assert.deepStrictEqual([a.sales, a.olderDue], [0, 12.8]);
  const settled = await call('POST', '/payouts/settle', admin, { vendorId: 'v-a', period: 'week', date: '2026-01-20', includeOlder: true });
  assert.strictEqual(settled.status, 201);
  assert.strictEqual(settled.body.payout.amount, 12.8);
});
