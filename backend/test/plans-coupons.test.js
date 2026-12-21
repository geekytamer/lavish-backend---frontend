// Server 1.32.0: store plans (features per store) and discount codes with
// start/end time, store-only products, returning customers and use limits.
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

test('plans: stores without a plan keep everything as before', async () => {
  const v = await call('GET', '/api/vendors/v-a', { token: tokens.admin });
  assert.strictEqual(v.body.vendor.plan, null);
  assert.strictEqual(v.body.vendor.features.promo_codes, true);
  assert.strictEqual(v.body.vendor.features.page_builder, false);
  assert.strictEqual(v.body.vendor.features.analytics, true);
  const pub = await call('GET', '/api/vendors/v-a');
  assert.strictEqual(pub.body.vendor.features, undefined, 'customers do not see plans');
});

test('plans: admin edits plans and gives a store a plan with its own exception', async () => {
  const list = await call('GET', '/api/admin/plans', { token: tokens.admin });
  assert.deepStrictEqual(list.body.plans.map((p) => p.id), ['basic', 'pro']);
  assert.strictEqual((await call('GET', '/api/admin/plans', { token: tokens.vendorA })).status, 403);

  const basic = await call('PATCH', '/api/vendors/v-b', { token: tokens.admin, body: { plan: 'basic' } });
  assert.strictEqual(basic.status, 200);
  assert.strictEqual(basic.body.vendor.plan, 'basic');
  assert.strictEqual(basic.body.vendor.features.promo_codes, false);
  assert.strictEqual(basic.body.vendor.maxProducts, null, '1.48.0: no product limit');

  // An exception for this store only, then the old switch still works.
  const extra = await call('PATCH', '/api/vendors/v-b', { token: tokens.admin, body: { features: { page_builder: true } } });
  assert.strictEqual(extra.body.vendor.features.page_builder, true);
  assert.strictEqual(extra.body.vendor.pageBuilder, true, 'old switch follows the plan');
  assert.deepStrictEqual(extra.body.vendor.featureOverrides, { page_builder: true });
  const back = await call('PATCH', '/api/vendors/v-b', { token: tokens.admin, body: { features: { page_builder: null } } });
  assert.strictEqual(back.body.vendor.pageBuilder, false);

  // A store cannot change its own plan.
  const self = await call('PATCH', '/api/vendors/v-b', { token: tokens.vendorB, body: { plan: 'pro', features: { promo_codes: true } } });
  assert.strictEqual(self.body.vendor.plan, 'basic');
  assert.strictEqual(self.body.vendor.features.promo_codes, false);

  // Editing a plan changes every store on it.
  const saved = await call('PUT', '/api/admin/plans', {
    token: tokens.admin, body: { plans: [{ id: 'basic', maxProducts: 1, features: { delete_reviews: true } }] },
  });
  assert.strictEqual(saved.status, 200);
  assert.strictEqual(saved.body.plans[0].maxProducts, 1);
  assert.strictEqual(saved.body.plans[0].stores, 1);
  const after = await call('GET', '/api/vendors/v-b', { token: tokens.admin });
  assert.strictEqual(after.body.vendor.canDeleteReviews, true);

  // Product limit: v-b already has 1 product.
  const blocked = await call('POST', '/api/products', { token: tokens.vendorB, body: { name: 'Top', price: 3 } });
  assert.strictEqual(blocked.status, 403);
  assert.strictEqual(blocked.body.code, 'PRODUCT_LIMIT');
  assert.strictEqual((await call('POST', '/api/products', { token: tokens.admin, body: { name: 'Top', price: 3, vendorId: 'v-b' } })).status, 201,
    'the admin can still add');

  // Analytics off for this store.
  await call('PUT', '/api/admin/plans', { token: tokens.admin, body: { plans: [{ id: 'basic', features: { analytics: false } }] } });
  assert.strictEqual((await call('GET', '/api/analytics', { token: tokens.vendorB })).status, 403);
  assert.strictEqual((await call('GET', '/api/analytics', { token: tokens.vendorA })).status, 200);
});

test('plans: old price, stock count and notes hidden from customers when not in the plan', async () => {
  db.run("UPDATE products SET compare_at_price = 30, show_stock = 1, allow_notes = 1 WHERE id = 'p-b1'");
  await call('PUT', '/api/admin/plans', { token: tokens.admin, body: { plans: [{ id: 'basic', features: { old_price: false, show_stock: false, customer_notes: false } }] } });
  const pub = await call('GET', '/api/products/p-b1');
  const p = pub.body.product || pub.body;
  assert.strictEqual(p.compare_at_price, null);
  assert.strictEqual(p.show_stock, false);
  assert.strictEqual(p.allow_notes, false);
  const own = await call('GET', '/api/products/p-b1', { token: tokens.vendorB });
  assert.strictEqual((own.body.product || own.body).compare_at_price, 30, 'the store still sees its own setting');
  await call('PUT', '/api/admin/plans', { token: tokens.admin, body: { plans: [{ id: 'basic', features: { old_price: true, show_stock: true, customer_notes: true } }] } });
  const on = await call('GET', '/api/products/p-b1');
  assert.strictEqual((on.body.product || on.body).compare_at_price, 30);
});

test('codes: a store makes codes only when its plan includes them', async () => {
  const no = await call('POST', '/api/coupons', { token: tokens.vendorB, body: { code: 'BSALE', discount_type: 'percentage', discount_value: 10 } });
  assert.strictEqual(no.status, 403);
  assert.strictEqual(no.body.code, 'FEATURE_NOT_IN_PLAN');
  const list = await call('GET', '/api/coupons', { token: tokens.vendorB });
  assert.strictEqual(list.body.allowed, false);

  // An old store code stops working when the plan has no codes.
  db.run("INSERT INTO coupons (id, code, discount_type, discount_value, vendor_id, created_by, active) VALUES ('c-old-b', 'OLDB', 'fixed', 2, 'v-b', 'vendor', 1)");
  const old = await call('POST', '/api/coupons/validate', { body: { code: 'OLDB', items: cart(['p-b1', 1]) } });
  assert.strictEqual(old.status, 400);
  // The store may still pause it.
  assert.strictEqual((await call('PATCH', '/api/coupons/c-old-b', { token: tokens.vendorB, body: { active: false } })).status, 200);
});

test('codes: start and end time', async () => {
  const later = await call('POST', '/api/coupons', {
    token: tokens.vendorA,
    body: { code: 'SOON', discount_type: 'percentage', discount_value: 10, starts_at: iso(2 * hour), ends_at: iso(5 * hour) },
  });
  assert.strictEqual(later.status, 201);
  assert.strictEqual(later.body.coupon.state, 'scheduled');
  const notYet = await call('POST', '/api/coupons/validate', { body: { code: 'soon', items: cart(['p-a1', 1]) } });
  assert.strictEqual(notYet.status, 400);
  assert.strictEqual(notYet.body.code, 'NOT_STARTED');

  const now = await call('PATCH', `/api/coupons/${later.body.id}`, { token: tokens.vendorA, body: { starts_at: iso(-hour) } });
  assert.strictEqual(now.body.coupon.state, 'live');
  const ok = await call('POST', '/api/coupons/validate', { body: { code: 'SOON', items: cart(['p-a1', 2]) } });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(ok.body.discountAmount, 2);

  const ended = await call('PATCH', `/api/coupons/${later.body.id}`, { token: tokens.vendorA, body: { ends_at: iso(-0.5 * hour) } });
  assert.strictEqual(ended.body.coupon.state, 'expired');
  const gone = await call('POST', '/api/coupons/validate', { body: { code: 'SOON', items: cart(['p-a1', 1]) } });
  assert.strictEqual(gone.body.code, 'EXPIRED');

  const backwards = await call('POST', '/api/coupons', {
    token: tokens.admin, body: { code: 'BACK', discount_type: 'fixed', discount_value: 1, starts_at: iso(hour), ends_at: iso(-hour) },
  });
  assert.strictEqual(backwards.status, 400);
});

test('codes: a store code only counts its own (chosen) products, and the store pays it', async () => {
  const other = await call('POST', '/api/coupons', {
    token: tokens.vendorA, body: { code: 'NOTMINE', discount_type: 'fixed', discount_value: 1, product_ids: ['p-b1'] },
  });
  assert.strictEqual(other.status, 400, 'products of another store are refused');

  const made = await call('POST', '/api/coupons', {
    token: tokens.vendorA, body: { code: 'SCARF50', discount_type: 'percentage', discount_value: 50, product_ids: ['p-a2'] },
  });
  assert.strictEqual(made.status, 201);
  const check = await call('POST', '/api/coupons/validate', { body: { code: 'SCARF50', items: cart(['p-a1', 1], ['p-a2', 2], ['p-b1', 1]) } });
  assert.strictEqual(check.status, 200);
  assert.strictEqual(check.body.discountAmount, 5, 'half of the two scarves only');
  const none = await call('POST', '/api/coupons/validate', { body: { code: 'SCARF50', items: cart(['p-b1', 1]) } });
  assert.strictEqual(none.body.code, 'NO_ELIGIBLE_ITEMS');

  const order = await call('POST', '/api/orders', {
    token: tokens.sara,
    body: { items: [{ productId: 'p-a1', quantity: 1 }, { productId: 'p-a2', quantity: 2 }], couponCode: 'SCARF50', customerEmail: 'sara@test.dev' },
  });
  assert.strictEqual(order.status, 201, JSON.stringify(order.body));
  const shares = db.all("SELECT product_id, discount_share FROM order_items WHERE order_id = ? ORDER BY product_id", [order.body.order?.id || order.body.id]);
  assert.deepStrictEqual(shares.map((s) => [s.product_id, s.discount_share]), [['p-a1', 0], ['p-a2', 5]]);
});

test('codes: returning customers only, once each, and a total limit', async () => {
  const made = await call('POST', '/api/coupons', {
    token: tokens.vendorA, body: { code: 'THANKS', discount_type: 'fixed', discount_value: 1, audience: 'customers', once_per_customer: true, max_uses: 1 },
  });
  assert.strictEqual(made.status, 201);
  const guest = await call('POST', '/api/coupons/validate', { body: { code: 'THANKS', items: cart(['p-a1', 1]) } });
  assert.strictEqual(guest.body.code, 'SIGN_IN');
  const stranger = await call('POST', '/api/coupons/validate', { token: tokens.huda, body: { code: 'THANKS', items: cart(['p-a1', 1]) } });
  assert.strictEqual(stranger.body.code, 'NOT_A_CUSTOMER');

  // Sara paid for an order from Store A.
  db.run("INSERT INTO orders (id, customer_email, total, payment_status, status, created_at, user_id) VALUES ('o-sara', 'sara@test.dev', 10, 'paid', 'paid', ?, 'u-sara')", [new Date().toISOString()]);
  db.run("INSERT INTO order_items (order_id, product_id, quantity, line_total, vendor_id) VALUES ('o-sara', 'p-a1', 1, 10, 'v-a')");
  const sara = await call('POST', '/api/coupons/validate', { token: tokens.sara, body: { code: 'THANKS', items: cart(['p-a1', 1]) } });
  assert.strictEqual(sara.status, 200);

  db.run("INSERT INTO orders (id, customer_email, total, payment_status, status, created_at, user_id, coupon_code) VALUES ('o-sara2', 'sara@test.dev', 9, 'paid', 'paid', ?, 'u-sara', 'THANKS')", [new Date().toISOString()]);
  const again = await call('POST', '/api/coupons/validate', { token: tokens.sara, body: { code: 'THANKS', items: cart(['p-a1', 1]) } });
  assert.strictEqual(again.body.code, 'ALREADY_USED');
  await call('PATCH', `/api/coupons/${made.body.id}`, { token: tokens.vendorA, body: { once_per_customer: false } });
  const usedUp = await call('POST', '/api/coupons/validate', { token: tokens.sara, body: { code: 'THANKS', items: cart(['p-a1', 1]) } });
  assert.strictEqual(usedUp.body.code, 'USED_UP');
  const list = await call('GET', '/api/coupons', { token: tokens.vendorA });
  assert.strictEqual(list.body.coupons.find((c) => c.code === 'THANKS').used, 1);
});

test('codes: older apps that send only a total still work', async () => {
  await call('POST', '/api/coupons', { token: tokens.admin, body: { code: 'ALL10', discount_type: 'percentage', discount_value: 10, expiry_date: '2999-12-31' } });
  const res = await call('POST', '/api/coupons/validate', { body: { code: 'ALL10', total: 40 } });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.discountAmount, 4);
});
