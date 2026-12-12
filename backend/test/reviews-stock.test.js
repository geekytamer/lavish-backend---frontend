// Server 1.14.0: "show stock count" per product, stores read their reviews,
// and delete them only when the admin allows it.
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

test('show stock count: off by default, store turns it on per product', async () => {
  const pub = await call('GET', '/api/products/p-a1');
  assert.strictEqual(pub.body.product?.show_stock ?? pub.body.show_stock, false);
  const created = await call('POST', '/api/products', { token: tokens.vendorA, body: { name: 'Abaya', price: 30, stockQuantity: 3, showStock: true } });
  assert.strictEqual(created.status, 201);
  assert.strictEqual(created.body.product.show_stock, true);
  const off = await call('PATCH', `/api/products/${created.body.product.id}`, { token: tokens.vendorA, body: { showStock: false } });
  assert.strictEqual(off.body.product.show_stock, false);
  const kept = await call('PATCH', `/api/products/${created.body.product.id}`, { token: tokens.vendorA, body: { price: 31 } });
  assert.strictEqual(kept.body.product.show_stock, false, 'other edits keep the choice');
});

test('reviews: each store sees only its own, deletes only when the admin allows', async () => {
  const now = new Date().toISOString();
  db.run("INSERT INTO reviews (id, product_id, user_id, user_name, rating, comment, created_at) VALUES ('r-a', 'p-a1', 'u1', 'Sara', 1, 'bad', ?)", [now]);
  db.run("INSERT INTO reviews (id, product_id, user_id, user_name, rating, comment, created_at) VALUES ('r-b', 'p-b1', 'u2', 'Huda', 5, 'great', ?)", [now]);

  const mine = await call('GET', '/api/reviews', { token: tokens.vendorA });
  assert.strictEqual(mine.status, 200);
  assert.deepStrictEqual(mine.body.reviews.map((r) => r.id), ['r-a']);
  assert.strictEqual(mine.body.reviews[0].product_name, 'Dress');
  assert.strictEqual(mine.body.canDelete, false);

  const adminList = await call('GET', '/api/reviews', { token: tokens.admin });
  assert.strictEqual(adminList.body.reviews.length, 2);

  // Not allowed yet.
  assert.strictEqual((await call('DELETE', '/api/reviews/r-a', { token: tokens.vendorA })).status, 403);
  // A store cannot grant itself the permission.
  await call('PATCH', '/api/vendors/v-a', { token: tokens.vendorA, body: { canDeleteReviews: true } });
  assert.strictEqual((await call('DELETE', '/api/reviews/r-a', { token: tokens.vendorA })).status, 403);
  // Public store data never shows it.
  assert.strictEqual((await call('GET', '/api/vendors/v-a')).body.vendor.canDeleteReviews, undefined);

  // Admin grants it.
  const grant = await call('PATCH', '/api/vendors/v-a', { token: tokens.admin, body: { canDeleteReviews: true } });
  assert.strictEqual(grant.body.vendor.canDeleteReviews, true);
  assert.strictEqual((await call('GET', '/api/reviews', { token: tokens.vendorA })).body.canDelete, true);
  // Still never another store's review.
  assert.strictEqual((await call('DELETE', '/api/reviews/r-b', { token: tokens.vendorA })).status, 404);
  assert.strictEqual((await call('DELETE', '/api/reviews/r-a', { token: tokens.vendorA })).status, 200);
  assert.strictEqual(db.get("SELECT COUNT(*) n FROM reviews WHERE id = 'r-a'").n, 0);
  // Customers cannot list or delete.
  const cust = addUser('u-c', 'c@test.dev', 'customer');
  assert.strictEqual((await call('GET', '/api/reviews', { token: cust })).status, 403);
  assert.strictEqual((await call('DELETE', '/api/reviews/r-b', { token: cust })).status, 403);
});
