// 1.36.0: loyalty cards (Lavish card + store cards).
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-loyalty-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
delete process.env.SEED_DEMO_DATA;
delete process.env.RESEND_API_KEY;
delete process.env.FIREBASE_SERVICE_ACCOUNT;

const db = require('../src/db');
const { createApp } = require('../src/index');
const { signToken } = require('../src/middleware/auth');

let server;
let base;
const tokens = {};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function addUser(id, email, role, vendorId = null) {
  db.run('INSERT INTO users (id, email, password_hash, role, vendor_id, created_at) VALUES (?, ?, ?, ?, ?, ?)', [
    id, email, 'x', role, vendorId, new Date().toISOString(),
  ]);
  return signToken({ id, role, vendor_id: vendorId });
}

async function call(method, url, token, body) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

/** Place an order and (unless told not to) mark it paid. */
async function order(token, productId, { pay = true, quantity = 1, extra = {} } = {}) {
  await wait(5);
  const r = await call('POST', '/api/orders', token, { items: [{ productId, quantity }], ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  if (pay) {
    await wait(5);
    db.run("UPDATE orders SET payment_status = 'paid', paid_at = ? WHERE id = ?", [new Date().toISOString(), r.body.order.id]);
  }
  return r.body.order;
}

const silence = console.log;
before(async () => {
  console.log = () => {};
  db.run("INSERT INTO vendors (id, name, description, tags, status, plan) VALUES ('v-a', 'Atelier Nova', '', '[]', 'active', 'pro')");
  db.run("INSERT INTO vendors (id, name, description, tags, status, plan) VALUES ('v-b', 'Maison Rose', '', '[]', 'active', 'basic')");
  db.run(`INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity)
          VALUES ('p-a', 'v-a', 'Abaya', 10, '[]', '[]', 100)`);
  db.run(`INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity)
          VALUES ('p-b', 'v-b', 'Dress', 20, '[]', '[]', 100)`);
  tokens.admin = addUser('u-admin', 'admin@test.dev', 'admin');
  tokens.vendorA = addUser('u-va', 'a@test.dev', 'vendor', 'v-a');
  tokens.vendorB = addUser('u-vb', 'b@test.dev', 'vendor', 'v-b');
  tokens.sara = addUser('u-sara', 'sara@test.dev', 'customer');
  tokens.huda = addUser('u-huda', 'huda@test.dev', 'customer');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  console.log = silence;
  if (server) server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('store card: only stores whose plan has it, kept under the admin limit', async () => {
  let r = await call('GET', '/api/loyalty/store', tokens.vendorB);
  assert.equal(r.body.card.available, false);
  r = await call('PUT', '/api/loyalty/store', tokens.vendorB, { on: true });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'FEATURE_NOT_IN_PLAN');

  // Default highest % for stores is 50.
  r = await call('PUT', '/api/loyalty/store', tokens.vendorA, { on: true, orders: 2, percent: 60 });
  assert.equal(r.status, 400);
  r = await call('PUT', '/api/loyalty/store', tokens.vendorA, { on: true, orders: 2, percent: 50 });
  assert.equal(r.status, 200);
  assert.equal(r.body.card.on, true);
  assert.equal(r.body.card.orders, 2);
  assert.equal(r.body.card.percent, 50);

  // Customers see it on the store.
  r = await call('GET', '/api/vendors/v-a', null);
  assert.deepEqual(r.body.vendor.loyalty, { orders: 2, percent: 50 });
  assert.equal(r.body.vendor.loyalty_on, undefined);
  r = await call('GET', '/api/vendors/v-b', null);
  assert.equal(r.body.vendor.loyalty, null);
});

test('store card: stamps, reward on the next order, paid by the store, starts again', async () => {
  let r = await call('GET', '/api/loyalty/stores/v-a', tokens.sara);
  assert.equal(r.body.card.stamps, 0);

  await order(tokens.sara, 'p-a');
  // An unpaid order does not count.
  await order(tokens.sara, 'p-a', { pay: false });
  r = await call('GET', '/api/loyalty/stores/v-a', tokens.sara);
  assert.equal(r.body.card.stamps, 1);
  assert.equal(r.body.card.ready, false);

  // A cancelled order does not count.
  const cancelled = await order(tokens.sara, 'p-a');
  db.run("UPDATE orders SET status = 'cancelled' WHERE id = ?", [cancelled.id]);
  r = await call('GET', '/api/loyalty/stores/v-a', tokens.sara);
  assert.equal(r.body.card.stamps, 1);

  await order(tokens.sara, 'p-a');
  r = await call('GET', '/api/loyalty/me', tokens.sara);
  assert.equal(r.body.lavish, null);
  assert.equal(r.body.stores.length, 1);
  assert.equal(r.body.stores[0].vendorName, 'Atelier Nova');
  assert.equal(r.body.stores[0].ready, true);

  // Preview at checkout, then the order: 50% of 2 x 10 = 10 off, paid by the store.
  r = await call('POST', '/api/loyalty/preview', tokens.sara, { items: [{ productId: 'p-a', quantity: 2 }] });
  assert.deepEqual({ kind: r.body.reward.kind, amount: r.body.reward.amount }, { kind: 'store', amount: 10 });
  r = await call('POST', '/api/loyalty/preview', tokens.sara, { items: [{ productId: 'p-a' }], couponCode: 'X' });
  assert.equal(r.body.reward, null);

  const rewarded = await order(tokens.sara, 'p-a', { quantity: 2, pay: false });
  assert.equal(rewarded.discountAmount, 10);
  assert.equal(rewarded.loyaltyReward.kind, 'store');
  const lines = db.all('SELECT discount_share FROM order_items WHERE order_id = ?', [rewarded.id]);
  assert.equal(lines.reduce((s, l) => s + l.discount_share, 0), 10);

  // While that checkout waits for payment, the reward is held.
  r = await call('POST', '/api/loyalty/preview', tokens.sara, { items: [{ productId: 'p-a' }] });
  assert.equal(r.body.reward, null);

  db.run("UPDATE orders SET payment_status = 'paid', paid_at = ? WHERE id = ?", [new Date().toISOString(), rewarded.id]);
  r = await call('GET', '/api/loyalty/stores/v-a', tokens.sara);
  assert.equal(r.body.card.stamps, 0);
  assert.equal(r.body.card.ready, false);

  // Store sees it.
  r = await call('GET', '/api/loyalty/store', tokens.vendorA);
  assert.equal(r.body.stats.rewardsUsed, 1);
  assert.equal(r.body.stats.discountGiven, 10);
  assert.equal(r.body.customers.length, 1);

  // Refunded reward order: the reward comes back.
  db.run("UPDATE orders SET status = 'refunded' WHERE id = ?", [rewarded.id]);
  r = await call('GET', '/api/loyalty/stores/v-a', tokens.sara);
  assert.equal(r.body.card.ready, true);
  db.run("UPDATE orders SET status = 'paid' WHERE id = ?", [rewarded.id]);
});

test('Lavish card: counts from when it is turned on, paid by Lavish, capped', async () => {
  let r = await call('PUT', '/api/loyalty/admin', tokens.sara, { lavish: { enabled: true } });
  assert.equal(r.status, 403);
  r = await call('PUT', '/api/loyalty/admin', tokens.admin, { lavish: { enabled: true, orders: 0 } });
  assert.equal(r.status, 400);
  r = await call('PUT', '/api/loyalty/admin', tokens.admin, { lavish: { enabled: true, orders: 3, percent: 25, maxDiscount: 4 } });
  assert.equal(r.status, 200);
  assert.ok(r.body.settings.lavish.since);

  // Huda's orders before today don't count: none yet. Three paid orders.
  for (let i = 0; i < 3; i++) await order(tokens.huda, 'p-b');
  r = await call('GET', '/api/loyalty/me', tokens.huda);
  assert.equal(r.body.lavish.stamps, 3);
  assert.equal(r.body.lavish.ready, true);
  assert.equal(r.body.stores.length, 0); // Maison Rose has no card

  // A discount code keeps the reward for later.
  db.run("INSERT INTO coupons (code, discount_type, discount_value, active) VALUES ('TEN', 'percentage', 10, 1)");
  let o = await order(tokens.huda, 'p-b', { pay: false, extra: { couponCode: 'TEN' } });
  assert.equal(o.couponCode, 'TEN');
  assert.equal(o.loyaltyReward, null);
  db.run("UPDATE orders SET status = 'cancelled' WHERE id = ?", [o.id]);

  // 25% of 20 = 5, capped at 4. No store share: Lavish pays.
  o = await order(tokens.huda, 'p-b');
  assert.equal(o.loyaltyReward.kind, 'lavish');
  assert.equal(o.discountAmount, 4);
  assert.equal(o.total, 16 + o.shippingFee);
  const lines = db.all('SELECT discount_share FROM order_items WHERE order_id = ?', [o.id]);
  assert.equal(lines[0].discount_share, 0);
  r = await call('GET', '/api/loyalty/me', tokens.huda);
  assert.equal(r.body.lavish.stamps, 0);

  r = await call('GET', '/api/loyalty/admin', tokens.admin);
  assert.equal(r.body.lavishStats.rewardsUsed, 1);
  assert.equal(r.body.lavishStats.discountGiven, 4);
});

test('both cards ready: the bigger saving is used, the other waits', async () => {
  // Sara: store card ready again needs 2 more Atelier orders; they also fill her Lavish card (3).
  await order(tokens.sara, 'p-a');
  await order(tokens.sara, 'p-a');
  await order(tokens.sara, 'p-b');
  let r = await call('GET', '/api/loyalty/me', tokens.sara);
  assert.equal(r.body.lavish.ready, true);
  assert.equal(r.body.stores[0].ready, true);

  // Order of 1 x 10 (Atelier): store 50% = 5 beats Lavish 25% = 2.5.
  const o = await order(tokens.sara, 'p-a');
  assert.equal(o.loyaltyReward.kind, 'store');
  assert.equal(o.discountAmount, 5);
  r = await call('GET', '/api/loyalty/me', tokens.sara);
  assert.equal(r.body.lavish.ready, true); // still waiting
  assert.equal(r.body.stores[0].ready, false);

  // Admin can change any store's numbers, above the store limit too.
  r = await call('PUT', '/api/loyalty/admin/stores/v-b', tokens.admin, { on: true, orders: 4, percent: 70 });
  assert.equal(r.status, 200);
  assert.equal(r.body.card.percent, 70);
  assert.equal(r.body.card.on, false); // Basic plan has no loyalty cards
  r = await call('GET', '/api/loyalty/admin', tokens.admin);
  const b = r.body.stores.find((s) => s.id === 'v-b');
  assert.equal(b.available, false);
  assert.equal(b.switchedOn, true);
});

test('1.51.0 + 1.56.0 Lavish card: only orders over the smallest amount count; the reward order can be any amount', async () => {
  db.run(`INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity)
          VALUES ('p-c', 'v-b', 'Scarf', 6.5, '[]', '[]', 100)`);
  const noor = addUser('u-noor', 'noor@test.dev', 'customer');
  let r = await call('PUT', '/api/loyalty/admin', tokens.admin, { lavish: { minOrder: -1 } });
  assert.equal(r.status, 400);
  r = await call('PUT', '/api/loyalty/admin', tokens.admin, { lavish: { enabled: true, orders: 2, percent: 15, maxDiscount: null, minOrder: 10 } });
  assert.equal(r.status, 200);
  assert.equal(r.body.settings.lavish.minOrder, 10);

  // 6.500 is not over 10: no stamp, and the checkout says so.
  r = await call('POST', '/api/loyalty/preview', noor, { items: [{ productId: 'p-c', quantity: 1 }] });
  assert.equal(r.body.lavishNote.note, 'no_stamp');
  assert.equal(r.body.lavishNote.minOrder, 10);
  await order(noor, 'p-c');
  r = await call('GET', '/api/loyalty/me', noor);
  assert.equal(r.body.lavish.stamps, 0);
  assert.equal(r.body.lavish.minOrder, 10);

  await order(noor, 'p-b');
  await order(noor, 'p-b');
  r = await call('GET', '/api/loyalty/me', noor);
  assert.equal(r.body.lavish.ready, true);

  // 1.56.0: ready, and the reward works on any amount: 15% of 6.500 = 0.975.
  r = await call('POST', '/api/loyalty/preview', noor, { items: [{ productId: 'p-c', quantity: 1 }] });
  assert.equal(r.body.reward.kind, 'lavish');
  assert.equal(r.body.reward.amount, 0.975);
  assert.equal(r.body.lavishNote, null);
  const o = await order(noor, 'p-c');
  assert.equal(o.loyaltyReward.kind, 'lavish');
  assert.equal(o.discountAmount, 0.975);

  // The card starts again, and a small order still adds no stamp.
  r = await call('GET', '/api/loyalty/me', noor);
  assert.equal(r.body.lavish.stamps, 0);
  r = await call('POST', '/api/loyalty/preview', noor, { items: [{ productId: 'p-c', quantity: 1 }] });
  assert.equal(r.body.lavishNote.note, 'no_stamp');

  // Empty = any amount again.
  r = await call('PUT', '/api/loyalty/admin', tokens.admin, { lavish: { minOrder: '' } });
  assert.equal(r.body.settings.lavish.minOrder, null);
});
