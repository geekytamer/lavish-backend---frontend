// Server 1.52.0: tailoring (made to measure).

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
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const abaya = {
  name: 'Crepe abaya', price: 24, stockQuantity: 5, sizes: ['S', 'M'],
  tailoring: {
    measurements: [
      { key: 'total_length' },
      { key: 'sleeve_length', min: 45, max: 70 },
      { key: 'own_1', nameEn: 'Scarf length', nameAr: 'طول الشيلة', min: 150, max: 220 },
    ],
    price: 3,
  },
};

test('a store saves a tailored product; customers see the measurements, not sizes', async () => {
  const created = await call('POST', '/api/products', { token: tokens.vendorA, body: abaya });
  assert.strictEqual(created.status, 201, JSON.stringify(created.body));
  const p = created.body.product;
  assert.deepStrictEqual(p.sizes, []);
  assert.strictEqual(p.tailoring.price, 3);
  assert.deepStrictEqual(p.tailoring.measurements.map((m) => [m.key, m.min, m.max]), [
    ['total_length', 100, 170], ['sleeve_length', 45, 70], ['own_1', 150, 220]]);
  assert.strictEqual(p.tailoring.measurements[0].nameAr, 'الطول الكامل');
  // Fixed sizes again: the sizes come back.
  const off = await call('PATCH', `/api/products/${p.id}`, { token: tokens.vendorA, body: { tailoring: null } });
  assert.strictEqual(off.body.product.tailoring, null);
  assert.deepStrictEqual(off.body.product.sizes, ['S', 'M']);
  const on = await call('PATCH', `/api/products/${p.id}`, { token: tokens.vendorA, body: { tailoring: abaya.tailoring } });
  assert.ok(on.body.product.tailoring);
  abaya.id = p.id;
});

test('wrong tailoring settings are refused', async () => {
  const bad = [
    { measurements: [] },
    { measurements: [{ key: 'waist', min: 90, max: 60 }] },
    { measurements: [{ key: 'own_1' }] },
    { measurements: [{ key: 'waist' }, { key: 'waist' }] },
    { measurements: [{ key: 'waist' }], price: -1 },
  ];
  for (const tailoring of bad) {
    const r = await call('PATCH', `/api/products/${abaya.id}`, { token: tokens.vendorA, body: { name: 'Changed', tailoring } });
    assert.strictEqual(r.status, 400, JSON.stringify(tailoring));
  }
  // Nothing was half saved.
  const still = await call('GET', `/api/products/${abaya.id}`);
  assert.strictEqual(still.body.product.name, 'Crepe abaya');
});

test('an order needs every measurement in range; price includes tailoring', async () => {
  const customer = addUser('u-c', 'c@test.dev', 'customer');
  const missing = await call('POST', '/api/orders', {
    token: customer, body: { items: [{ productId: abaya.id, quantity: 1, measurements: { total_length: 148 } }], customerEmail: 'c@test.dev' },
  });
  assert.strictEqual(missing.status, 400);
  assert.strictEqual(missing.body.code, 'MEASUREMENTS_NEEDED');
  const outside = await call('POST', '/api/orders', {
    token: customer, body: { items: [{ productId: abaya.id, quantity: 1, measurements: { total_length: 148, sleeve_length: 90, own_1: 180 } }], customerEmail: 'c@test.dev' },
  });
  assert.strictEqual(outside.status, 400);
  assert.match(outside.body.error, /between 45 and 70/);

  const ok = await call('POST', '/api/orders', {
    token: customer,
    body: { items: [{ productId: abaya.id, quantity: 2, size: 'M', measurements: { total_length: 148, sleeve_length: 58.5, own_1: '180' } }], customerEmail: 'c@test.dev' },
  });
  assert.strictEqual(ok.status, 201, JSON.stringify(ok.body));
  const orderId = ok.body.order?.id || ok.body.id;
  const line = db.get('SELECT * FROM order_items WHERE order_id = ?', [orderId]);
  assert.strictEqual(line.line_total, 54); // (24 + 3) × 2
  assert.strictEqual(line.size, null);
  assert.strictEqual(line.tailoring_price, 3);

  // The store reads the measurements on the order.
  const seen = await call('GET', `/api/orders/${orderId}`, { token: tokens.vendorA });
  assert.strictEqual(seen.status, 200);
  const item = seen.body.order.items[0];
  assert.deepStrictEqual(item.measurements.map((m) => [m.key, m.value]), [['total_length', 148], ['sleeve_length', 58.5], ['own_1', 180]]);
  assert.strictEqual(item.measurements[2].nameAr, 'طول الشيلة');
  // And the customer too.
  const mine = await call('GET', '/api/orders', { token: customer });
  const r = Object.values(mine.body.orders[0].vendorReceipts)[0];
  assert.strictEqual(r.items[0].measurements.length, 3);
});

test('discount code and loyalty preview count the tailoring price', async () => {
  const lib = require('../src/lib/tailoring');
  assert.strictEqual(lib.unitPrice({ price: 24, tailoring: JSON.stringify({ measurements: [{ key: 'waist', min: 1, max: 2 }], price: 3 }) }), 27);
  assert.strictEqual(lib.unitPrice({ price: 24, tailoring: null }), 24);
  assert.strictEqual(lib.text(JSON.stringify([{ nameEn: 'Waist', nameAr: 'الخصر', value: 76 }]), 'ar'), 'الخصر 76 سم');
});
