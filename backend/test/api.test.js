// End-to-end API tests against a throwaway SQLite file. Thawani is stubbed.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-test-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
delete process.env.SEED_DEMO_DATA;

const bcrypt = require('bcryptjs');
const db = require('../src/db');
const thawani = require('../src/services/thawani');
const { createApp } = require('../src/index');
const { signToken } = require('../src/middleware/auth');

let server;
let base;
const tokens = {};

async function call(method, url, { token, body } = {}) {
  const res = await fetch(base + url, {
    method,
    redirect: 'manual',
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* html */ }
  return { status: res.status, body: json, text };
}

function addUser(id, email, role, vendorId = null) {
  db.run('INSERT INTO users (id, email, password_hash, role, vendor_id, created_at) VALUES (?, ?, ?, ?, ?, ?)', [
    id, email, bcrypt.hashSync('secret123', 4), role, vendorId, new Date().toISOString(),
  ]);
  return signToken({ id, role, vendor_id: vendorId });
}

before(async () => {
  db.run("INSERT INTO vendors (id, name, description, tags) VALUES ('v-a', 'Store A', '', '[]')");
  db.run("INSERT INTO vendors (id, name, description, tags) VALUES ('v-b', 'Store B', '', '[]')");
  db.run(`INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity)
          VALUES ('p-a1', 'v-a', 'Dress', 10, '["S"]', '["Red"]', 5)`);
  db.run(`INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity)
          VALUES ('p-b1', 'v-b', 'Shirt', 20, '[]', '[]', 3)`);
  tokens.admin = addUser('u-admin', 'admin@test.dev', 'admin');
  tokens.vendorA = addUser('u-va', 'a@test.dev', 'vendor', 'v-a');
  tokens.vendorB = addUser('u-vb', 'b@test.dev', 'vendor', 'v-b');
  tokens.customer = addUser('u-c', 'cust@test.dev', 'customer');
  tokens.other = addUser('u-o', 'other@test.dev', 'customer');

  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('fresh database has no demo data', () => {
  // Only the vendors this test inserted exist; no seeded demo stores/coupons.
  assert.strictEqual(db.get("SELECT COUNT(*) c FROM vendors WHERE name LIKE '%Atelier%'").c, 0);
  assert.strictEqual(db.get('SELECT COUNT(*) c FROM coupons').c, 0);
});

test('public sign-up cannot create admin or vendor accounts', async () => {
  for (const role of ['admin', 'vendor']) {
    const r = await call('POST', '/api/auth/register', { body: { email: `x-${role}@t.dev`, password: 'secret123', role, vendorId: 'v-a' } });
    assert.strictEqual(r.status, 403);
  }
  const ok = await call('POST', '/api/auth/register', { body: { email: 'New@T.dev', password: 'secret123', role: 'customer', name: 'Sara', phone: '+968 9123 4567' } });
  assert.strictEqual(ok.status, 201);
  assert.strictEqual(ok.body.role, 'customer');
  const me = await call('GET', '/api/auth/me', { token: ok.body.token });
  assert.strictEqual(me.body.user.name, 'Sara');
  assert.strictEqual(me.body.user.email, 'new@t.dev');
  const login = await call('POST', '/api/auth/login', { body: { email: 'new@t.dev', password: 'secret123' } });
  assert.strictEqual(login.status, 200);
});

test('admin-only endpoints reject anonymous and non-admin callers', async () => {
  for (const url of ['/api/admin/overview', '/api/admin/stats', '/api/users']) {
    assert.strictEqual((await call('GET', url)).status, 401, url);
    assert.strictEqual((await call('GET', url, { token: tokens.customer })).status, 403, url);
    assert.strictEqual((await call('GET', url, { token: tokens.vendorA })).status, 403, url);
    assert.strictEqual((await call('GET', url, { token: tokens.admin })).status, 200, url);
  }
  const forged = require('jsonwebtoken').sign({ sub: 'nobody', role: 'admin' }, 'change_me');
  assert.strictEqual((await call('GET', '/api/admin/overview', { token: forged })).status, 401);
});

test('payouts need auth and vendors only see their own', async () => {
  await call('POST', '/api/payouts', { token: tokens.admin, body: { vendorId: 'v-a', amount: 5 } });
  await call('POST', '/api/payouts', { token: tokens.admin, body: { vendorId: 'v-b', amount: 7 } });
  assert.strictEqual((await call('GET', '/api/payouts')).status, 401);
  const mine = await call('GET', '/api/payouts?vendorId=v-b', { token: tokens.vendorA });
  assert.ok(mine.body.payouts.length >= 1);
  assert.ok(mine.body.payouts.every((p) => p.vendor_id === 'v-a'));
  assert.strictEqual((await call('POST', '/api/payouts', { token: tokens.vendorA, body: { vendorId: 'v-a', amount: 1 } })).status, 403);
});

test('vendor profile/receipts/stats are owner or admin only', async () => {
  for (const suffix of ['profile', 'receipts', 'stats']) {
    assert.strictEqual((await call('GET', `/api/vendors/v-a/${suffix}`)).status, 401);
    assert.strictEqual((await call('GET', `/api/vendors/v-a/${suffix}`, { token: tokens.vendorB })).status, 403);
    assert.strictEqual((await call('GET', `/api/vendors/v-a/${suffix}`, { token: tokens.vendorA })).status, 200);
    assert.strictEqual((await call('GET', `/api/vendors/v-a/${suffix}`, { token: tokens.admin })).status, 200);
  }
});

test('merchant contact fields: validation, update, clear, no cross-store edits', async () => {
  const bad = await call('PATCH', '/api/vendors/v-a', { token: tokens.vendorA, body: { phone: 'abc' } });
  assert.strictEqual(bad.status, 400);
  assert.strictEqual(bad.body.field, 'phone');
  assert.strictEqual((await call('PATCH', '/api/vendors/v-a', { token: tokens.vendorA, body: { email: 'nope' } })).status, 400);
  assert.strictEqual((await call('PATCH', '/api/vendors/v-a', { token: tokens.vendorA, body: { latitude: 200 } })).status, 400);

  const ok = await call('PATCH', '/api/vendors/v-a', {
    token: tokens.vendorA,
    body: { phone: '+968 9123 4567', contact_number: '24 123456', email: 'Shop@A.com', location_text: 'Muscat', latitude: 23.58, longitude: 58.4, rating: 1 },
  });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(ok.body.vendor.email, 'shop@a.com');
  assert.strictEqual(ok.body.vendor.latitude, 23.58);
  assert.notStrictEqual(ok.body.vendor.rating, 1, 'vendor cannot set own rating');

  const cleared = await call('PATCH', '/api/vendors/v-a', { token: tokens.vendorA, body: { contact_number: '' } });
  assert.strictEqual(cleared.body.vendor.contact_number, null);
  assert.strictEqual(cleared.body.vendor.phone, '+968 9123 4567', 'absent fields unchanged');

  assert.strictEqual((await call('PATCH', '/api/vendors/v-a', { token: tokens.vendorB, body: { name: 'Hacked' } })).status, 403);
  const pub = await call('GET', '/api/vendors/v-a');
  assert.strictEqual(pub.body.vendor.location_text, 'Muscat');
});

test('store Instagram: accepts @name, name or link, stores the username, clears', async () => {
  const bad = await call('PATCH', '/api/vendors/v-a', { token: tokens.vendorA, body: { instagram: 'not a handle!' } });
  assert.strictEqual(bad.status, 400);
  assert.strictEqual(bad.body.field, 'instagram');
  for (const input of ['@lavish.oman', 'lavish.oman', 'https://www.instagram.com/lavish.oman/?hl=en', 'instagram.com/lavish.oman']) {
    const res = await call('PATCH', '/api/vendors/v-a', { token: tokens.vendorA, body: { instagram: input } });
    assert.strictEqual(res.status, 200, input);
    assert.strictEqual(res.body.vendor.instagram, 'lavish.oman', input);
  }
  const pub = await call('GET', '/api/vendors/v-a');
  assert.strictEqual(pub.body.vendor.instagram, 'lavish.oman');
  const list = await call('GET', '/api/vendors');
  assert.strictEqual(list.body.vendors.find((x) => x.id === 'v-a').instagram, 'lavish.oman');
  const cleared = await call('PATCH', '/api/vendors/v-a', { token: tokens.vendorA, body: { instagram: '' } });
  assert.strictEqual(cleared.body.vendor.instagram, null);
});

test('product SKU is generated, unique per store, and kept on edit', async () => {
  const p1 = await call('POST', '/api/products', { token: tokens.vendorA, body: { name: 'Top', price: 5, sizes: ['S', 'M', 's', 'XL'], colorSwatches: [{ name: 'Navy', hex: '#1f2a44' }] } });
  assert.strictEqual(p1.status, 201);
  assert.match(p1.body.product.sku, /^LV-[A-Z0-9]{6}$/);
  assert.deepStrictEqual(p1.body.product.sizes, ['S', 'M', 'XL']);
  assert.deepStrictEqual(p1.body.product.colors, ['Navy']);
  assert.deepStrictEqual(p1.body.product.color_swatches, [{ name: 'Navy', hex: '#1F2A44' }]);
  assert.strictEqual(p1.body.product.imageUrl, null, 'no stock-photo fallback');

  const p2 = await call('POST', '/api/products', { token: tokens.vendorA, body: { name: 'Skirt', price: 5, sku: 'abc-1' } });
  assert.strictEqual(p2.body.product.sku, 'ABC-1');
  const dup = await call('POST', '/api/products', { token: tokens.vendorA, body: { name: 'Skirt 2', price: 5, sku: 'ABC-1' } });
  assert.strictEqual(dup.status, 409);
  const otherStore = await call('POST', '/api/products', { token: tokens.vendorB, body: { name: 'Skirt', price: 5, sku: 'ABC-1' } });
  assert.strictEqual(otherStore.status, 201);

  const dupEdit = await call('PATCH', `/api/products/${p1.body.product.id}`, { token: tokens.vendorA, body: { sku: 'ABC-1' } });
  assert.strictEqual(dupEdit.status, 409);
  const edit = await call('PATCH', `/api/products/${p1.body.product.id}`, { token: tokens.vendorA, body: { price: 6, sku: '' } });
  assert.strictEqual(edit.body.product.sku, p1.body.product.sku);
  assert.strictEqual(edit.body.product.price, 6);

  const long = await call('POST', '/api/products', { token: tokens.vendorA, body: { name: 'X', price: 1, description: 'a'.repeat(301) } });
  assert.strictEqual(long.status, 400);
  assert.strictEqual((await call('PATCH', `/api/products/${p1.body.product.id}`, { token: tokens.vendorB, body: { price: 1 } })).status, 403);
});

test('a product can have up to 10 photos', async () => {
  const photos = (n) => Array.from({ length: n }, (_, i) => `/uploads/p${i}.jpg`);
  const ok = await call('POST', '/api/products', { token: tokens.vendorA, body: { name: 'Story dress', price: 9, imageUrl: '/uploads/p0.jpg', gallery: photos(10) } });
  assert.strictEqual(ok.status, 201);
  assert.strictEqual(ok.body.product.gallery.length, 10);
  const tooMany = await call('POST', '/api/products', { token: tokens.vendorA, body: { name: 'Too many', price: 9, gallery: photos(11) } });
  assert.strictEqual(tooMany.status, 400);
  assert.strictEqual(tooMany.body.field, 'gallery');
  const patch = await call('PATCH', `/api/products/${ok.body.product.id}`, { token: tokens.vendorA, body: { gallery: photos(11) } });
  assert.strictEqual(patch.status, 400);
});

test('draft products are hidden from the public catalog but visible to the owner', async () => {
  const draft = await call('POST', '/api/products', { token: tokens.vendorA, body: { name: 'Secret', price: 9, status: 'draft' } });
  const id = draft.body.product.id;
  const pub = await call('GET', '/api/products');
  assert.ok(!pub.body.products.some((p) => p.id === id));
  const feed = await call('GET', '/api/orders/products?limit=100');
  assert.ok(!feed.body.products.some((p) => p.id === id));
  const own = await call('GET', '/api/products?vendorId=v-a', { token: tokens.vendorA });
  assert.ok(own.body.products.some((p) => p.id === id));
  assert.strictEqual((await call('GET', `/api/products/${id}`)).status, 404);
  const order = await call('POST', '/api/orders', { body: { items: [{ productId: id, quantity: 1 }] } });
  assert.strictEqual(order.status, 400);
});

let orderId;
test('orders: stock checked, guest sees status only, owner sees details', async () => {
  const over = await call('POST', '/api/orders', { token: tokens.customer, body: { items: [{ productId: 'p-a1', quantity: 6 }] } });
  assert.strictEqual(over.status, 400);
  const split = await call('POST', '/api/orders', { token: tokens.customer, body: { items: [{ productId: 'p-a1', quantity: 3 }, { productId: 'p-a1', quantity: 3, size: 'M' }] } });
  assert.strictEqual(split.status, 400, 'total quantity across lines is checked');

  const r = await call('POST', '/api/orders', { token: tokens.customer, body: { id: 'order-1', items: [{ productId: 'p-a1', quantity: 2 }], shippingAddress: 'Muscat' } });
  assert.strictEqual(r.status, 201);
  orderId = r.body.order.id;
  assert.strictEqual(r.body.order.total, 21.5); // 20 + 1.5 shipping (no tax unless the store has it, 1.12.0)
  assert.strictEqual(r.body.order.taxAmount, 0);
  assert.strictEqual(r.body.order.customerEmail, 'cust@test.dev');
  assert.strictEqual(db.get("SELECT stock_quantity s FROM products WHERE id = 'p-a1'").s, 3);

  const guest = await call('GET', `/api/orders/${orderId}`);
  assert.strictEqual(guest.status, 200);
  assert.strictEqual(guest.body.order.payment_status, 'initiated');
  assert.strictEqual(guest.body.order.customer_email, undefined);
  assert.strictEqual(guest.body.order.items, undefined);
  const stranger = await call('GET', `/api/orders/${orderId}`, { token: tokens.other });
  assert.strictEqual(stranger.body.order.shipping_address, undefined);
  const owner = await call('GET', `/api/orders/${orderId}`, { token: tokens.customer });
  assert.strictEqual(owner.body.order.shipping_address, 'Muscat');
  assert.strictEqual(owner.body.order.items.length, 1);
  const list = await call('GET', '/api/orders', { token: tokens.customer });
  assert.ok(list.body.orders.some((o) => o.id === orderId));

  assert.strictEqual((await call('PATCH', `/api/orders/${orderId}/status`, { token: tokens.vendorB, body: { status: 'shipped' } })).status, 403);
  assert.strictEqual((await call('PATCH', `/api/orders/${orderId}/status`, { token: tokens.vendorA, body: { status: 'bogus' } })).status, 400);
});

test('Thawani success redirect does not mark paid unless Thawani confirms', async () => {
  const stubs = { ...thawani };
  thawani.createSession = async () => ({ status: 200, body: { data: { session_id: 'sess_1' } } });
  const s = await call('POST', '/api/payments/thawani/session', { body: { orderId } });
  assert.strictEqual(s.status, 200);
  assert.match(s.body.paymentUrl, /\/pay\/sess_1\?key=/);

  // Thawani says unpaid -> stays unpaid even though the success URL was hit.
  thawani.getSession = async () => ({ status: 200, body: { data: { session_id: 'sess_1', client_reference_id: 'order1', payment_status: 'unpaid', total_amount: 21500 } } });
  let r = await call('GET', `/api/payments/thawani/return/success?order_id=${orderId}`);
  assert.match(r.text, /status=unpaid|status=pending/);
  assert.notStrictEqual(db.get('SELECT payment_status p FROM orders WHERE id = ?', [orderId]).p, 'paid');

  // Paid but wrong amount -> not paid.
  thawani.getSession = async () => ({ status: 200, body: { data: { session_id: 'sess_1', client_reference_id: 'order1', payment_status: 'paid', total_amount: 100 } } });
  await call('GET', `/api/payments/thawani/return/success?order_id=${orderId}`);
  assert.notStrictEqual(db.get('SELECT payment_status p FROM orders WHERE id = ?', [orderId]).p, 'paid');

  // Paid for the right amount -> paid.
  thawani.getSession = async () => ({ status: 200, body: { data: { session_id: 'sess_1', client_reference_id: 'order1', payment_status: 'paid', total_amount: 21500 } } });
  r = await call('GET', `/api/payments/thawani/return/success?order_id=${orderId}`);
  assert.match(r.text, /status=paid/);
  assert.strictEqual(db.get('SELECT payment_status p FROM orders WHERE id = ?', [orderId]).p, 'paid');

  // Cancel URL cannot un-pay a paid order.
  await call('GET', `/api/payments/thawani/return/cancel?order_id=${orderId}`);
  assert.strictEqual(db.get('SELECT payment_status p FROM orders WHERE id = ?', [orderId]).p, 'paid');
  Object.assign(thawani, stubs);
});

test('payment cancel restores reserved stock exactly once', async () => {
  const before = db.get("SELECT stock_quantity s FROM products WHERE id = 'p-b1'").s;
  const r = await call('POST', '/api/orders', { body: { items: [{ productId: 'p-b1', quantity: 2 }] } });
  const id = r.body.order.id;
  assert.strictEqual(db.get("SELECT stock_quantity s FROM products WHERE id = 'p-b1'").s, before - 2);
  const stubs = { ...thawani };
  thawani.getSession = async () => ({ status: 404, body: null });
  thawani.getSessionByReference = async () => ({ status: 404, body: null });
  await call('GET', `/api/payments/thawani/return/cancel?order_id=${id}`);
  await call('GET', `/api/payments/thawani/return/cancel?order_id=${id}`);
  Object.assign(thawani, stubs);
  assert.strictEqual(db.get("SELECT stock_quantity s FROM products WHERE id = 'p-b1'").s, before);
  assert.strictEqual(db.get('SELECT payment_status p FROM orders WHERE id = ?', [id]).p, 'cancelled');
});

test('saved-card endpoints are tied to the signed-in user', async () => {
  assert.strictEqual((await call('GET', '/api/payments/payment-methods?userId=u-c')).status, 401);
  assert.strictEqual((await call('GET', '/api/payments/payment-methods?userId=u-c', { token: tokens.other })).status, 403);
  const own = await call('GET', '/api/payments/payment-methods?userId=u-c', { token: tokens.customer });
  assert.deepStrictEqual(own.body, { methods: [] });
  assert.strictEqual((await call('POST', '/api/payments/thawani/setup-session', { body: { userId: 'u-c' } })).status, 401);
});

test('stats endpoints return real numbers', async () => {
  const vs = await call('GET', '/api/vendors/v-a/stats', { token: tokens.vendorA });
  assert.strictEqual(vs.status, 200);
  assert.strictEqual(vs.body.revenue.paid, 20);
  assert.strictEqual(vs.body.revenue.itemsSold, 2);
  assert.strictEqual(vs.body.revenueByDay.length, 30);
  assert.strictEqual(vs.body.revenueByDay.at(-1).revenue, 20);
  assert.ok(vs.body.products.total >= 1);
  const as = await call('GET', '/api/admin/stats', { token: tokens.admin });
  assert.strictEqual(as.body.revenue.paid, 21.5);
  assert.strictEqual(as.body.orders.paid, 1);
  assert.ok(as.body.users.admin >= 1);
});

test('suspending a store hides it and blocks its vendor account', async () => {
  assert.strictEqual((await call('PATCH', '/api/vendors/v-b/status', { token: tokens.vendorB, body: { status: 'active' } })).status, 403);
  const s = await call('PATCH', '/api/vendors/v-b/status', { token: tokens.admin, body: { status: 'suspended', reason: 'Policy' } });
  assert.strictEqual(s.body.vendor.status, 'suspended');
  const pub = await call('GET', '/api/vendors');
  assert.ok(!pub.body.vendors.some((v) => v.id === 'v-b'));
  assert.ok(!pub.body.vendors.some((v) => 'status_reason' in v));
  const feed = await call('GET', '/api/orders/products?limit=100');
  assert.ok(!feed.body.products.some((p) => p.vendor_id === 'v-b'));
  const adminList = await call('GET', '/api/vendors', { token: tokens.admin });
  assert.ok(adminList.body.vendors.some((v) => v.id === 'v-b'));

  const blocked = await call('GET', '/api/vendors/v-b/stats', { token: tokens.vendorB });
  assert.strictEqual(blocked.status, 403);
  assert.strictEqual(blocked.body.code, 'VENDOR_SUSPENDED');
  const login = await call('POST', '/api/auth/login', { body: { email: 'b@test.dev', password: 'secret123' } });
  assert.strictEqual(login.status, 403);
  await call('PATCH', '/api/vendors/v-b/status', { token: tokens.admin, body: { status: 'active' } });
  assert.strictEqual((await call('GET', '/api/vendors/v-b/stats', { token: tokens.vendorB })).status, 200);
});

test('stores with orders cannot be deleted; sold products are hidden instead', async () => {
  const del = await call('DELETE', '/api/vendors/v-a', { token: tokens.admin });
  assert.strictEqual(del.status, 409);
  const p = await call('DELETE', '/api/products/p-a1', { token: tokens.vendorA });
  assert.strictEqual(p.body.hidden, true);
  assert.ok(db.get("SELECT id FROM products WHERE id = 'p-a1'"));
});

test('disabled or deleted accounts lose access immediately', async () => {
  const t = addUser('u-tmp', 'tmp@test.dev', 'customer');
  assert.strictEqual((await call('GET', '/api/auth/me', { token: t })).status, 200);
  await call('PATCH', '/api/users/u-tmp', { token: tokens.admin, body: { status: 'disabled' } });
  assert.strictEqual((await call('GET', '/api/auth/me', { token: t })).status, 403);
  await call('DELETE', '/api/users/u-tmp', { token: tokens.admin });
  assert.strictEqual((await call('GET', '/api/auth/me', { token: t })).status, 401);
  assert.strictEqual((await call('DELETE', '/api/users/u-admin', { token: tokens.admin })).status, 400);
});

test('addresses and reviews use the signed-in account', async () => {
  const add = await call('POST', '/api/addresses', { token: tokens.customer, body: { label: 'Home', details: 'St 1', phone: '91234567', city: 'Muscat' } });
  assert.strictEqual(add.status, 201);
  assert.strictEqual(add.body.address.user_id, 'u-c');
  const list = await call('GET', '/api/addresses', { token: tokens.other });
  assert.strictEqual(list.body.addresses.length, 0);

  assert.strictEqual((await call('POST', '/api/reviews', { body: { productId: 'p-b1', userId: 'u-c', rating: 5 } })).status, 401);
  assert.strictEqual((await call('POST', '/api/reviews', { token: tokens.customer, body: { productId: 'p-b1', rating: 9 } })).status, 400);
  const ok = await call('POST', '/api/reviews', { token: tokens.customer, body: { productId: 'p-b1', userId: 'spoofed', rating: 4, userName: 'C' } });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(db.get('SELECT user_id u FROM reviews WHERE id = ?', [ok.body.id]).u, 'u-c');
});

test('landing page escapes query values', async () => {
  const r = await call('GET', '/?status=<script>x</script>&order_id=1');
  assert.ok(!r.text.includes('<script>x</script>'));
  const h = await call("GET", "/health");
  assert.strictEqual(h.body.version, require("../package.json").version);
});
