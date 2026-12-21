// Server 1.12.0: pickup/delivery + tax per store, customer notes, sold out,
// `sold` counts and the 40-letter product name (for app 2.3.0+).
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
const { vendorStatement, orderSplit } = require('../src/lib/payouts');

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

test('product name: at most 40 letters, older long names still editable', async () => {
  const long = 'x'.repeat(41);
  const r = await call('POST', '/api/products', { token: tokens.vendorA, body: { name: long, price: 5 } });
  assert.strictEqual(r.status, 400);
  assert.strictEqual(r.body.field, 'name');
  const arabic = 'ف'.repeat(40);
  const ok = await call('POST', '/api/products', { token: tokens.vendorA, body: { name: arabic, price: 5 } });
  assert.strictEqual(ok.status, 201);
  db.run(`UPDATE products SET name = ? WHERE id = ?`, [long, ok.body.product.id]);
  const edit = await call('PATCH', `/api/products/${ok.body.product.id}`, { token: tokens.vendorA, body: { name: long, price: 6 } });
  assert.strictEqual(edit.status, 200, 'unchanged old name does not block');
});

test('store settings: pickup/delivery by the store, tax by the admin only', async () => {
  const r = await call('PATCH', '/api/vendors/v-a', {
    token: tokens.vendorA,
    body: {
      fulfillment: { pickup: true, delivery: true, deliveryFee: 2, freeDeliveryOver: 50, deliveryEta: '1-2 days', pickupAddress: 'Al Khuwair', pickupHours: '10am-10pm' },
      taxEnabled: true, taxRate: 5,
    },
  });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(r.body.vendor.fulfillment, {
    delivery: true, pickup: true, deliveryFee: 2, freeDeliveryOver: 50, deliveryEta: null, deliveredBy: 'store', pickupAddress: 'Al Khuwair', pickupHours: '10am-10pm',
  });
  assert.strictEqual(r.body.vendor.taxEnabled, false, 'a store cannot turn tax on');
  const none = await call('PATCH', '/api/vendors/v-a', { token: tokens.vendorA, body: { fulfillment: { pickup: false, delivery: false } } });
  assert.strictEqual(none.status, 400);
  const admin = await call('PATCH', '/api/vendors/v-a', { token: tokens.admin, body: { taxEnabled: true, taxRate: 5 } });
  assert.strictEqual(admin.body.vendor.taxEnabled, true);
  assert.strictEqual(admin.body.vendor.taxRate, 5);
  const pub = await call('GET', '/api/vendors/v-b');
  assert.deepStrictEqual(pub.body.vendor.fulfillment.delivery, true);
  assert.deepStrictEqual(pub.body.vendor.fulfillment.pickup, false);
  assert.strictEqual(pub.body.vendor.fulfillment.deliveryFee, 1.5);
});

test('notes, sold out and sold', async () => {
  await call('PATCH', '/api/products/p-a1', { token: tokens.vendorA, body: { allowNotes: true, soldOutSizes: ['M', 'XXL'] } });
  const p = (await call('GET', '/api/products/p-a1')).body.product;
  assert.strictEqual(p.allow_notes, true);
  assert.deepStrictEqual(p.sold_out_sizes, ['M']);
  assert.strictEqual(p.in_stock, true);
  assert.strictEqual(p.sold, 0);

  const bad = await call('POST', '/api/orders', { body: { items: [{ productId: 'p-a1', quantity: 1, size: 'M' }] } });
  assert.strictEqual(bad.status, 400, 'sold-out size');

  await call('PATCH', '/api/products/p-b1', { token: tokens.vendorB, body: { soldOut: true } });
  const b = (await call('GET', '/api/products/p-b1')).body.product;
  assert.strictEqual(b.in_stock, false);
  assert.strictEqual(b.stock_quantity, 0, 'customers see 0');
  const own = (await call('GET', '/api/products/p-b1', { token: tokens.vendorB })).body.product;
  assert.strictEqual(own.stock_quantity, 20, 'the store sees the real count');
  assert.strictEqual((await call('POST', '/api/orders', { body: { items: [{ productId: 'p-b1' }] } })).status, 400);
  await call('PATCH', '/api/products/p-b1', { token: tokens.vendorB, body: { soldOut: false } });
});

test('order: pickup for one store, delivery for another, tax only where on', async () => {
  const r = await call('POST', '/api/orders', {
    body: {
      id: 'o-mix',
      items: [
        { productId: 'p-a1', quantity: 2, size: 'S', note: 'length 56' },
        { productId: 'p-b1', quantity: 1, note: 'ignored: store B does not allow notes' },
      ],
      fulfillment: { 'v-a': 'pickup', 'v-b': 'delivery' },
    },
  });
  assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  const o = r.body.order;
  assert.strictEqual(o.shippingAmount, 1.5); // store B default fee, store A pickup
  assert.strictEqual(o.taxAmount, 1); // 5% of store A's 20
  assert.strictEqual(o.total, 42.5); // 20 + 20 + 1.5 + 1
  assert.strictEqual(o.vendorReceipts['v-a'].fulfillment, 'pickup');
  assert.strictEqual(o.vendorReceipts['v-a'].items[0].note, 'length 56');
  assert.strictEqual(o.vendorReceipts['v-b'].items[0].note, null);
  assert.strictEqual(o.fulfillment['v-a'].pickupAddress, 'Al Khuwair');

  const noPickup = await call('POST', '/api/orders', { body: { items: [{ productId: 'p-b1' }], fulfillment: { 'v-b': 'pickup' } } });
  assert.strictEqual(noPickup.status, 400);

  // Free delivery over 50 for store A.
  const free = await call('POST', '/api/orders', { body: { items: [{ productId: 'p-a1', quantity: 5, size: 'S' }], fulfillment: { 'v-a': 'delivery' } } });
  assert.strictEqual(free.body.order.shippingAmount, 0);

  // Older app: no fulfillment, flat 1.5, tax still only for store A.
  const old = await call('POST', '/api/orders', { body: { items: [{ productId: 'p-b1' }], shippingOption: 'standard' } });
  assert.strictEqual(old.body.order.total, 21.5);

  // Store A's view: its part only, with the note.
  const va = await call('GET', '/api/orders/o-mix', { token: tokens.vendorA });
  assert.strictEqual(va.body.order.items.length, 1);
  assert.strictEqual(va.body.order.items[0].note, 'length 56');
  assert.deepStrictEqual(Object.keys(va.body.order.fulfillment), ['v-a']);
  const list = await call('GET', '/api/vendors/v-a/orders', { token: tokens.vendorA });
  const mine = list.body.orders.find((x) => x.id === 'o-mix');
  assert.strictEqual(mine.fulfillment.mode, 'pickup');
  assert.strictEqual(mine.fulfillment.taxAmount, 1);
  assert.strictEqual(mine.items[0].note, 'length 56');

  // Paid: sold counts and money split (store keeps its tax and delivery).
  db.run("UPDATE orders SET payment_status = 'paid', paid_at = ? WHERE id = 'o-mix'", [new Date().toISOString()]);
  assert.strictEqual((await call('GET', '/api/products/p-a1')).body.product.sold, 2);
  const order = db.get("SELECT * FROM orders WHERE id = 'o-mix'");
  const split = orderSplit(db, order, db.all("SELECT * FROM order_items WHERE order_id = 'o-mix'"));
  const a = split.vendors.find((x) => x.vendorId === 'v-a');
  const b = split.vendors.find((x) => x.vendorId === 'v-b');
  assert.strictEqual(a.net, 21); // 20 + 1 tax
  assert.strictEqual(b.net, 21.5); // 20 + 1.5 delivery
  assert.strictEqual(split.lavish.keeps, 0);
  const st = vendorStatement(db, { vendorId: 'v-b', period: 'week' });
  assert.strictEqual(st.totals.delivery, 1.5);
});
