// Admin statistics (1.3.0): commission, per-store numbers, app traffic, home sections.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-insights-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
delete process.env.SEED_DEMO_DATA;

const db = require('../src/db');
const { createApp } = require('../src/index');
const { signToken } = require('../src/middleware/auth');

let server;
let base;
const admin = signToken({ id: 'u-admin', role: 'admin', vendor_id: null });
const vendor = signToken({ id: 'u-va', role: 'vendor', vendor_id: 'v-a' });

async function call(method, url, { token, body, headers = {} } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

before(async () => {
  const now = new Date().toISOString();
  db.run("INSERT INTO users (id, email, password_hash, role, created_at) VALUES ('u-admin', 'admin@t.dev', 'x', 'admin', ?)", [now]);
  db.run("INSERT INTO users (id, email, password_hash, role, vendor_id, created_at) VALUES ('u-va', 'a@t.dev', 'x', 'vendor', 'v-a', ?)", [now]);
  db.run("INSERT INTO vendors (id, name, description, tags) VALUES ('v-a', 'Store A', '', '[]')");
  db.run("INSERT INTO vendors (id, name, description, tags) VALUES ('v-b', 'Store B', '', '[]')");
  db.run("INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity) VALUES ('p-a', 'v-a', 'Dress', 10, '[]', '[]', 5)");
  db.run("INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity) VALUES ('p-b', 'v-b', 'Shirt', 20, '[]', '[]', 5)");
  // One paid order with items from both stores: 2 x 10 (A) + 1 x 20 (B) + 2 shipping.
  db.run(`INSERT INTO orders (id, customer_email, total, created_at, payment_status, shipping_fee, tax_amount)
          VALUES ('o1', 'c@t.dev', 42, ?, 'paid', 2, 0)`, [now]);
  db.run("INSERT INTO order_items (order_id, product_id, vendor_id, quantity, line_total) VALUES ('o1', 'p-a', 'v-a', 2, 20)");
  db.run("INSERT INTO order_items (order_id, product_id, vendor_id, quantity, line_total) VALUES ('o1', 'p-b', 'v-b', 1, 20)");
  // An unpaid order must not count.
  db.run("INSERT INTO orders (id, customer_email, total, created_at, payment_status) VALUES ('o2', 'c@t.dev', 99, ?, 'unpaid')", [now]);
  db.run("INSERT INTO order_items (order_id, product_id, vendor_id, quantity, line_total) VALUES ('o2', 'p-a', 'v-a', 9, 99)");

  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(() => {
  if (server) server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('only admins can read insights or change commission', async () => {
  assert.strictEqual((await call('GET', '/admin/insights')).status, 401);
  assert.strictEqual((await call('GET', '/admin/insights', { token: vendor })).status, 403);
  assert.strictEqual((await call('PATCH', '/admin/settings', { token: vendor, body: { commissionRate: 50 } })).status, 403);
});

test('commission: platform default plus a per-store override', async () => {
  const bad = await call('PATCH', '/admin/settings', { token: admin, body: { commissionRate: 150 } });
  assert.strictEqual(bad.status, 400);
  const s = await call('PATCH', '/admin/settings', { token: admin, body: { commissionRate: 10 } });
  assert.strictEqual(s.body.commissionRate, 10);
  const o = await call('PATCH', '/admin/vendors/v-b/commission', { token: admin, body: { commissionRate: 25 } });
  assert.strictEqual(o.body.commissionRate, 25);

  const r = await call('GET', '/admin/insights?days=30', { token: admin });
  assert.strictEqual(r.status, 200);
  const a = r.body.stores.find((x) => x.id === 'v-a');
  const b = r.body.stores.find((x) => x.id === 'v-b');
  assert.deepStrictEqual([a.sales, a.commission, a.earnings, a.commissionRate], [20, 2, 18, 10]);
  assert.deepStrictEqual([b.sales, b.commission, b.earnings, b.customCommission], [20, 5, 15, true]);
  const f = r.body.finance.period;
  assert.deepStrictEqual([f.orders, f.gross, f.itemSales, f.shipping, f.commission, f.vendorShare], [1, 42, 40, 2, 7, 33]);

  // The store's own stats use the same commission; the public store list hides it.
  const vs = await call('GET', '/vendors/v-b/stats', { token: admin });
  assert.strictEqual(vs.body.payouts.earnings, 15);
  const pub = await call('GET', '/vendors/v-b');
  assert.ok(!('commission_rate' in pub.body.vendor));

  // Back to the default.
  await call('PATCH', '/admin/vendors/v-b/commission', { token: admin, body: { commissionRate: null } });
  const r2 = await call('GET', '/admin/insights', { token: admin });
  assert.strictEqual(r2.body.stores.find((x) => x.id === 'v-b').commission, 2);
});

test('app opens, visitors and store visits are counted per day', async () => {
  const dev1 = { 'X-Client-Id': 'device-1' };
  const dev2 = { 'X-Client-Id': 'device-2' };
  await call('POST', '/analytics/app/open', { headers: dev1 });
  await call('POST', '/analytics/app/open', { headers: dev1 }); // same device, within 30 min: not counted again
  await call('POST', '/analytics/app/open', { headers: dev2 });
  await call('POST', '/analytics/vendors/v-a/clicks', { headers: dev1 });
  await call('POST', '/analytics/vendors/v-a/clicks', { headers: dev2 });
  await call('POST', '/analytics/vendors/v-b/clicks', { headers: dev1 });
  await call('POST', '/analytics/products/p-a/clicks', { headers: dev1 });
  await call('POST', '/analytics/vendors/missing/clicks', { headers: dev1 }); // unknown store: ignored

  const r = await call('GET', '/admin/insights?days=7', { token: admin });
  const t = r.body.traffic;
  assert.strictEqual(r.body.traffic.byDay.length, 7);
  assert.deepStrictEqual([t.totals.opens, t.totals.visitors, t.totals.storeVisits, t.totals.productViews], [2, 2, 3, 1]);
  assert.strictEqual(t.topStores[0].id, 'v-a');
  assert.strictEqual(t.topStores[0].visits, 2);
  assert.strictEqual(t.topProducts[0].id, 'p-a');
});

test('home sections: order, hide and rename', async () => {
  const def = await call('GET', '/content/home');
  assert.deepStrictEqual(def.body.homeSettings.sections.map((s) => s.key), ['banners', 'categories', 'brands', 'featured', 'new_arrivals']);

  const save = await call('PATCH', '/content/home-settings', {
    token: admin,
    body: { sections: [
      { key: 'featured', visible: true, titleEn: 'Eid picks', titleAr: 'مختارات العيد' },
      { key: 'banners', visible: true },
      { key: 'new_arrivals', visible: false },
      { key: 'bogus', visible: true },
    ] },
  });
  assert.strictEqual(save.status, 200);
  const home = (await call('GET', '/content/home')).body.homeSettings;
  assert.deepStrictEqual(home.sections.map((s) => s.key), ['featured', 'banners', 'new_arrivals', 'categories', 'brands']);
  assert.strictEqual(home.sections[0].titleEn, 'Eid picks');
  assert.strictEqual(home.newArrivalsEnabled, false); // older apps still follow the switch
  assert.strictEqual((await call('PATCH', '/content/home-settings', { token: vendor, body: { sections: [] } })).status, 403);
});
