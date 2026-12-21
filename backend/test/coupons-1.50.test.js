// Server 1.50.0: Lavish codes for all or chosen stores and customers, uses per
// customer, one code per order, and who pays the discount.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-test-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
delete process.env.SEED_DEMO_DATA;

const db = require('../src/db');
const { createApp } = require('../src/index');
const { signToken } = require('../src/middleware/auth');

let server;
let base;
const tokens = {};

async function call(method, url, { token, body } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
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
  db.run("INSERT INTO vendors (id, name, description, tags) VALUES ('v-a', 'Store A', '', '[]')");
  db.run("INSERT INTO vendors (id, name, description, tags) VALUES ('v-b', 'Store B', '', '[]')");
  db.run(`INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity)
          VALUES ('p-a1', 'v-a', 'Dress', 10, '["S","M"]', '[]', 20)`);
  db.run(`INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity)
          VALUES ('p-b1', 'v-b', 'Shirt', 20, '[]', '[]', 20)`);
  tokens.admin = addUser('u-admin', 'admin@test.dev', 'admin');
  tokens.vendorA = addUser('u-va', 'a@test.dev', 'vendor', 'v-a');
  tokens.vendorB = addUser('u-vb', 'b@test.dev', 'vendor', 'v-b');
  tokens.sara = addUser('u-sara', 'sara@test.dev', 'customer');
  tokens.huda = addUser('u-huda', 'huda@test.dev', 'customer');
  tokens.mona = addUser('u-mona', 'mona@test.dev', 'customer');
  db.run("UPDATE users SET name = 'Mona Saif', phone = '96891234567' WHERE id = 'u-mona'");
  db.run(`INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity)
          VALUES ('p-a2', 'v-a', 'Scarf', 5, '[]', '[]', 20)`);
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const hour = 3600 * 1000;
const iso = (ms) => new Date(Date.now() + ms).toISOString();
const cart = (...lines) => lines.map(([productId, quantity]) => ({ productId, quantity }));


function paidOrder(id, userId, email, vendorId, productId, couponCode = null) {
  db.run(
    "INSERT INTO orders (id, customer_email, total, payment_status, status, created_at, user_id, coupon_code) VALUES (?, ?, 10, 'paid', 'paid', ?, ?, ?)",
    [id, email, new Date().toISOString(), userId, couponCode],
  );
  db.run('INSERT INTO order_items (order_id, product_id, quantity, line_total, vendor_id) VALUES (?, ?, 1, 10, ?)', [id, productId, vendorId]);
}

test('Lavish code for chosen stores only: other stores do not count, and Lavish pays', async () => {
  const made = await call('POST', '/api/coupons', {
    token: tokens.admin, body: { code: 'ONLYB', discount_type: 'percentage', discount_value: 10, vendor_ids: ['v-b'] },
  });
  assert.strictEqual(made.status, 201, JSON.stringify(made.body));
  assert.deepStrictEqual(made.body.coupon.vendor_ids, ['v-b']);
  assert.strictEqual(made.body.coupon.vendor_id, null);
  assert.strictEqual(made.body.coupon.paid_by, 'lavish');

  const check = await call('POST', '/api/coupons/validate', { body: { code: 'ONLYB', items: cart(['p-a1', 1], ['p-b1', 1]) } });
  assert.strictEqual(check.status, 200);
  assert.strictEqual(check.body.discountAmount, 2, '10% of the Store B shirt only');
  assert.strictEqual(check.body.from, 'lavish');
  const none = await call('POST', '/api/coupons/validate', { body: { code: 'ONLYB', items: cart(['p-a1', 1]) } });
  assert.strictEqual(none.body.code, 'NO_ELIGIBLE_ITEMS');

  const order = await call('POST', '/api/orders', {
    token: tokens.huda, body: { items: [{ productId: 'p-a1', quantity: 1 }, { productId: 'p-b1', quantity: 1 }], couponCode: 'ONLYB', customerEmail: 'huda@test.dev' },
  });
  assert.strictEqual(order.status, 201, JSON.stringify(order.body));
  const id = order.body.order?.id || order.body.id;
  assert.strictEqual(db.get('SELECT discount_amount FROM orders WHERE id = ?', [id]).discount_amount, 2);
  const shares = db.all('SELECT discount_share FROM order_items WHERE order_id = ?', [id]);
  assert.ok(shares.every((s) => !s.discount_share), 'stores pay nothing for a Lavish code');

  const stores = await call('POST', '/api/coupons', {
    token: tokens.admin, body: { code: 'NOSTORE', discount_type: 'fixed', discount_value: 1, vendor_ids: ['v-nope'] },
  });
  assert.strictEqual(stores.status, 400);
});

test('a store code is paid by the store; older one-store admin codes keep the store paying', async () => {
  db.run("INSERT INTO coupons (id, code, discount_type, discount_value, vendor_id, created_by, active) VALUES ('c-legacy', 'LEGACYA', 'fixed', 2, 'v-a', 'admin', 1)");
  db.run("UPDATE coupons SET paid_by = CASE WHEN vendor_id IS NOT NULL THEN 'store' ELSE 'lavish' END WHERE paid_by IS NULL");
  const list = await call('GET', '/api/coupons', { token: tokens.admin });
  const legacy = list.body.coupons.find((c) => c.code === 'LEGACYA');
  assert.strictEqual(legacy.paid_by, 'store');
  assert.deepStrictEqual(legacy.vendor_ids, ['v-a']);

  const order = await call('POST', '/api/orders', {
    token: tokens.huda, body: { items: [{ productId: 'p-a1', quantity: 1 }], couponCode: 'LEGACYA', customerEmail: 'huda@test.dev' },
  });
  assert.strictEqual(order.status, 201);
  const id = order.body.order?.id || order.body.id;
  assert.strictEqual(db.get('SELECT discount_share FROM order_items WHERE order_id = ?', [id]).discount_share, 2);
});

test('chosen customers only (admin and store), and a store can choose only its own customers', async () => {
  const noOne = await call('POST', '/api/coupons', {
    token: tokens.admin, body: { code: 'VIPEMPTY', discount_type: 'fixed', discount_value: 1, audience: 'chosen', customer_ids: [] },
  });
  assert.strictEqual(noOne.status, 400, 'chosen customers needs at least one');

  const vip = await call('POST', '/api/coupons', {
    token: tokens.admin, body: { code: 'VIPSARA', discount_type: 'fixed', discount_value: 1, audience: 'chosen', customer_ids: ['u-sara'] },
  });
  assert.strictEqual(vip.status, 201, JSON.stringify(vip.body));
  const guest = await call('POST', '/api/coupons/validate', { body: { code: 'VIPSARA', items: cart(['p-a1', 1]) } });
  assert.strictEqual(guest.body.code, 'SIGN_IN');
  const huda = await call('POST', '/api/coupons/validate', { token: tokens.huda, body: { code: 'VIPSARA', items: cart(['p-a1', 1]) } });
  assert.strictEqual(huda.body.code, 'NOT_FOR_YOU');
  const sara = await call('POST', '/api/coupons/validate', { token: tokens.sara, body: { code: 'VIPSARA', items: cart(['p-a1', 1]) } });
  assert.strictEqual(sara.status, 200);

  // Store A: Mona bought from it, Sara did not.
  paidOrder('o-mona-a', 'u-mona', 'mona@test.dev', 'v-a', 'p-a1');
  const found = await call('GET', '/api/coupons/customers?q=mona', { token: tokens.vendorA });
  assert.deepStrictEqual(found.body.customers.map((c) => c.id), ['u-mona']);
  assert.strictEqual(found.body.customers[0].orders, 1);
  const notMine = await call('GET', '/api/coupons/customers?q=sara', { token: tokens.vendorA });
  assert.strictEqual(notMine.body.customers.length, 0, 'a store only finds its own customers');
  const byPhone = await call('GET', '/api/coupons/customers?q=9123', { token: tokens.admin });
  assert.ok(byPhone.body.customers.some((c) => c.id === 'u-mona'));
  const byIds = await call('GET', '/api/coupons/customers?ids=u-sara,u-mona', { token: tokens.admin });
  assert.strictEqual(byIds.body.customers.length, 2);

  const wrong = await call('POST', '/api/coupons', {
    token: tokens.vendorA, body: { code: 'AVIP', discount_type: 'fixed', discount_value: 1, audience: 'chosen', customer_ids: ['u-sara'] },
  });
  assert.strictEqual(wrong.status, 400);
  const ok = await call('POST', '/api/coupons', {
    token: tokens.vendorA, body: { code: 'AVIP', discount_type: 'fixed', discount_value: 1, audience: 'chosen', customer_ids: ['u-mona'] },
  });
  assert.strictEqual(ok.status, 201, JSON.stringify(ok.body));
  assert.strictEqual(ok.body.coupon.paid_by, 'store');
  const mona = await call('POST', '/api/coupons/validate', { token: tokens.mona, body: { code: 'AVIP', items: cart(['p-a1', 1], ['p-b1', 1]) } });
  assert.strictEqual(mona.status, 200);
  assert.strictEqual(mona.body.from, 'store');
  assert.strictEqual(mona.body.discountAmount, 1);
  const vendorCannotChooseStores = await call('PATCH', `/api/coupons/${ok.body.id}`, { token: tokens.vendorA, body: { vendor_ids: ['v-b'] } });
  assert.strictEqual(vendorCannotChooseStores.status, 200);
  const after = (await call('GET', '/api/coupons', { token: tokens.vendorA })).body.coupons.find((c) => c.code === 'AVIP');
  assert.deepStrictEqual(after.vendor_ids, ['v-a'], 'a store code stays on its own store');
});

test('uses per customer: once, a number of times, or as often as they like', async () => {
  const made = await call('POST', '/api/coupons', {
    token: tokens.admin, body: { code: 'TWICE', discount_type: 'fixed', discount_value: 1, per_customer_limit: 2 },
  });
  assert.strictEqual(made.status, 201);
  assert.strictEqual(made.body.coupon.per_customer_limit, 2);
  assert.strictEqual(made.body.coupon.once_per_customer, false);
  paidOrder('o-t1', 'u-huda', 'huda@test.dev', 'v-a', 'p-a1', 'TWICE');
  const second = await call('POST', '/api/coupons/validate', { token: tokens.huda, body: { code: 'TWICE', items: cart(['p-a1', 1]) } });
  assert.strictEqual(second.status, 200);
  paidOrder('o-t2', 'u-huda', 'huda@test.dev', 'v-a', 'p-a1', 'TWICE');
  const third = await call('POST', '/api/coupons/validate', { token: tokens.huda, body: { code: 'TWICE', items: cart(['p-a1', 1]) } });
  assert.strictEqual(third.body.code, 'ALREADY_USED');
  assert.strictEqual(third.body.limit, 2);

  const many = await call('PATCH', `/api/coupons/${made.body.id}`, { token: tokens.admin, body: { per_customer_limit: null } });
  assert.strictEqual(many.body.coupon.per_customer_limit, null);
  const again = await call('POST', '/api/coupons/validate', { token: tokens.huda, body: { code: 'TWICE', items: cart(['p-a1', 1]) } });
  assert.strictEqual(again.status, 200, 'as often as they like');

  const once = await call('PATCH', `/api/coupons/${made.body.id}`, { token: tokens.admin, body: { once_per_customer: true } });
  assert.strictEqual(once.body.coupon.per_customer_limit, 1, 'older dashboards still set once');
});

test('one code per order: two codes together are refused', async () => {
  const two = await call('POST', '/api/coupons/validate', { body: { code: 'TWICE, VIPSARA', items: cart(['p-a1', 1]) } });
  assert.strictEqual(two.status, 400);
  assert.strictEqual(two.body.code, 'ONE_CODE_ONLY');
  const order = await call('POST', '/api/orders', {
    token: tokens.sara, body: { items: [{ productId: 'p-a1', quantity: 1 }], couponCode: ['TWICE', 'VIPSARA'], customerEmail: 'sara@test.dev' },
  });
  assert.strictEqual(order.status, 400);
  assert.strictEqual(order.body.code, 'ONE_CODE_ONLY');
});
