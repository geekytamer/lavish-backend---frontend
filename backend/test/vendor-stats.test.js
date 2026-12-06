// Store dashboard stats (1.4.0): period vs previous period, store traffic,
// most viewed products, stock alerts, ratings. A store only sees its own data.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-vstats-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
delete process.env.SEED_DEMO_DATA;

const db = require('../src/db');
const { createApp } = require('../src/index');
const { signToken } = require('../src/middleware/auth');

let server;
let base;
const vendorA = signToken({ id: 'u-va', role: 'vendor', vendor_id: 'v-a' });

const day = (n) => new Date(Date.now() - n * 86400000).toISOString();
const dayKey = (n) => day(n).slice(0, 10);

async function get(url, token) {
  const res = await fetch(base + url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return { status: res.status, body: await res.json().catch(() => null) };
}

before(async () => {
  const now = day(0);
  db.run("INSERT INTO users (id, email, password_hash, role, vendor_id, created_at) VALUES ('u-va', 'a@t.dev', 'x', 'vendor', 'v-a', ?)", [now]);
  db.run("INSERT INTO vendors (id, name, description, tags, clicks, commission_rate) VALUES ('v-a', 'Store A', '', '[]', 40, 10)");
  db.run("INSERT INTO vendors (id, name, description, tags) VALUES ('v-b', 'Store B', '', '[]')");
  db.run("INSERT INTO categories (id, name) VALUES ('c-dress', 'Dresses')");
  db.run("INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity, category_id) VALUES ('p-a', 'v-a', 'Dress', 10, '[]', '[]', 2, 'c-dress')");
  db.run("INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity) VALUES ('p-a2', 'v-a', 'Abaya', 30, '[]', '[]', 50)");
  db.run("INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity) VALUES ('p-b', 'v-b', 'Shirt', 20, '[]', '[]', 0)");

  // This period: one order with both stores (A sells 20), one A-only order (30).
  db.run("INSERT INTO orders (id, customer_email, total, created_at, payment_status) VALUES ('o1', 'c@t.dev', 40, ?, 'paid')", [day(1)]);
  db.run("INSERT INTO order_items (order_id, product_id, vendor_id, quantity, line_total) VALUES ('o1', 'p-a', 'v-a', 2, 20)");
  db.run("INSERT INTO order_items (order_id, product_id, vendor_id, quantity, line_total) VALUES ('o1', 'p-b', 'v-b', 1, 20)");
  db.run("INSERT INTO orders (id, customer_email, total, created_at, payment_status) VALUES ('o2', 'C@t.dev', 30, ?, 'paid')", [day(2)]);
  db.run("INSERT INTO order_items (order_id, product_id, vendor_id, quantity, line_total) VALUES ('o2', 'p-a2', 'v-a', 1, 30)");
  // Previous 7-day window: 10. Unpaid order never counts.
  db.run("INSERT INTO orders (id, customer_email, total, created_at, payment_status) VALUES ('o3', 'd@t.dev', 10, ?, 'paid')", [day(10)]);
  db.run("INSERT INTO order_items (order_id, product_id, vendor_id, quantity, line_total) VALUES ('o3', 'p-a', 'v-a', 1, 10)");
  db.run("INSERT INTO orders (id, customer_email, total, created_at, payment_status) VALUES ('o4', 'e@t.dev', 99, ?, 'unpaid')", [day(1)]);
  db.run("INSERT INTO order_items (order_id, product_id, vendor_id, quantity, line_total) VALUES ('o4', 'p-a', 'v-a', 9, 99)");

  const bump = (d, type, id, action, count) => db.run(
    'INSERT INTO analytics_daily (day, entity_type, entity_id, action, count) VALUES (?, ?, ?, ?, ?)', [d, type, id, action, count],
  );
  bump(dayKey(1), 'vendors', 'v-a', 'clicks', 8);
  bump(dayKey(2), 'vendors', 'v-a', 'clicks', 2);
  bump(dayKey(9), 'vendors', 'v-a', 'clicks', 5);
  bump(dayKey(1), 'products', 'p-a', 'clicks', 6);
  bump(dayKey(1), 'products', 'p-a', 'carts', 3);
  bump(dayKey(1), 'products', 'p-a2', 'clicks', 4);
  bump(dayKey(1), 'vendors', 'v-b', 'clicks', 100);
  bump(dayKey(1), 'products', 'p-b', 'clicks', 100);

  db.run("INSERT INTO reviews (id, product_id, user_id, user_name, rating, comment, created_at) VALUES ('r1', 'p-a', 'u1', 'Sara', 5, 'Lovely', ?)", [now]);
  db.run("INSERT INTO reviews (id, product_id, user_id, user_name, rating, comment, created_at) VALUES ('r2', 'p-a2', 'u2', 'Huda', 4, '', ?)", [now]);
  db.run("INSERT INTO reviews (id, product_id, user_id, user_name, rating, comment, created_at) VALUES ('r3', 'p-b', 'u3', 'X', 1, 'bad', ?)", [now]);

  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(() => {
  if (server) server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('store sees this period, previous period and earnings after commission', async () => {
  const { status, body } = await get('/vendors/v-a/stats?days=7', vendorA);
  assert.strictEqual(status, 200);
  assert.strictEqual(body.days, 7);
  assert.strictEqual(body.period.sales, 50);
  assert.strictEqual(body.period.orders, 2);
  assert.strictEqual(body.period.itemsSold, 3);
  assert.strictEqual(body.period.customers, 1, 'emails are matched without case');
  assert.strictEqual(body.period.commission, 5);
  assert.strictEqual(body.period.earnings, 45);
  assert.strictEqual(body.previous.sales, 10);
  assert.strictEqual(body.previous.earnings, 9);
  assert.strictEqual(body.customers.total, 2);
  assert.strictEqual(body.customers.repeat, 1);
});

test('store traffic and funnel only include its own store and products', async () => {
  const { body } = await get('/vendors/v-a/stats?days=7', vendorA);
  assert.strictEqual(body.period.storeVisits, 10);
  assert.strictEqual(body.period.productViews, 10);
  assert.strictEqual(body.period.carts, 3);
  assert.strictEqual(body.period.conversion, 20);
  assert.strictEqual(body.previous.storeVisits, 5);
  assert.strictEqual(body.traffic.byDay.length, 7);
  assert.strictEqual(body.traffic.byDay.find((d) => d.date === dayKey(1)).storeVisits, 8);
  assert.strictEqual(body.traffic.allTimeStoreVisits, 40);
  assert.deepStrictEqual(body.mostViewed.map((p) => p.id), ['p-a', 'p-a2']);
  assert.deepStrictEqual(body.mostViewed[0], { id: 'p-a', name: 'Dress', views: 6, carts: 3, sold: 2 });
});

test('categories, stock alerts and ratings', async () => {
  const { body } = await get('/vendors/v-a/stats?days=7', vendorA);
  assert.deepStrictEqual(body.salesByCategory.map((c) => [c.name, c.sales]), [['No category', 30], ['Dresses', 20]]);
  assert.deepStrictEqual(body.stockAlerts, [{ id: 'p-a', name: 'Dress', stock: 2 }]);
  assert.strictEqual(body.rating.count, 2);
  assert.strictEqual(body.rating.average, 4.5);
  assert.strictEqual(body.rating.breakdown['1'], 0);
  assert.strictEqual(body.rating.latest.length, 2);
});

test('a store cannot read another store\'s stats', async () => {
  const { status } = await get('/vendors/v-b/stats', vendorA);
  assert.strictEqual(status, 403);
  const anon = await get('/vendors/v-a/stats');
  assert.strictEqual(anon.status, 401);
});
