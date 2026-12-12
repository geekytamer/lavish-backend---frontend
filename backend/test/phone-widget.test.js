// Server 1.22.0: phone home screen widget (dashboard "Phone widget").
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
  db.run("INSERT INTO vendors (id, name, description, tags, status) VALUES ('v-off', 'Hidden store', '', '[]', 'suspended')");
  const now = Date.now();
  ['p1', 'p2', 'p3', 'p4'].forEach((id, i) => {
    db.run(
      `INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity, created_at, likes, views)
       VALUES (?, 'v-a', ?, 10, '[]', '[]', 5, ?, ?, ?)`,
      [id, `Item ${id}`, new Date(now - i * 60000).toISOString(), i, 10 - i],
    );
  });
  db.run(`INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity, created_at)
          VALUES ('p-off', 'v-off', 'Hidden', 10, '[]', '[]', 5, ?)`, [new Date(now + 1000).toISOString()]);
  tokens.admin = addUser('u-admin', 'admin@test.dev', 'admin');
  tokens.vendor = addUser('u-va', 'a@test.dev', 'vendor', 'v-a');
  tokens.customer = addUser('u-c', 'c@test.dev', 'customer');
  tokens.other = addUser('u-c2', 'c2@test.dev', 'customer');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('widget: newest 4 products and defaults when nothing is saved', async () => {
  const res = await call('GET', '/api/content/widget');
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.look, 'white');
  assert.strictEqual(res.body.titleEn, 'New arrivals');
  assert.strictEqual(res.body.titleAr, 'وصل حديثاً');
  assert.strictEqual(res.body.banner, null, 'no live ads yet');
  assert.deepStrictEqual(res.body.products.map((p) => p.id), ['p1', 'p2', 'p3', 'p4'], 'hidden store left out');
  const admin = await call('GET', '/api/content/phone-widget', { token: tokens.admin });
  assert.strictEqual(admin.status, 200);
  assert.strictEqual(admin.body.settings.saved, false);
  assert.ok(admin.body.sources.includes('on_sale'));
});

test('widget: only the admin can change it', async () => {
  assert.strictEqual((await call('PUT', '/api/content/phone-widget', { token: tokens.vendor, body: {} })).status, 403);
  assert.strictEqual((await call('PUT', '/api/content/phone-widget', { body: {} })).status, 401);
  assert.strictEqual((await call('GET', '/api/content/phone-widget', { token: tokens.customer })).status, 403);
});

test('widget: saved settings are cleaned and used', async () => {
  const body = {
    source: 'manual', productIds: ['p3', 'p-off', 'p1', 'p3', 'p2', 'p4', 'p5'],
    bannerMode: 'custom',
    banner: { imageUrl: '/uploads/w.jpg', link: 'javascript:alert(1)', titleEn: 'Eid', titleAr: 'العيد', ctaEn: 'Shop now', style: { textColor: '#ffffff' } },
    titleEn: 'Picked', titleAr: 'مختارات', look: 'purple', showOldPrice: false, allowFollowing: false,
  };
  const saved = await call('PUT', '/api/content/phone-widget', { token: tokens.admin, body });
  assert.strictEqual(saved.status, 200);
  assert.deepStrictEqual(saved.body.settings.productIds, ['p3', 'p-off', 'p1', 'p2'], 'max 4, no repeats');
  assert.strictEqual(saved.body.settings.banner.link, '', 'unsafe link removed');
  const pub = await call('GET', '/api/content/widget');
  assert.strictEqual(pub.body.look, 'purple');
  assert.strictEqual(pub.body.showOldPrice, false);
  assert.strictEqual(pub.body.allowFollowing, false);
  assert.deepStrictEqual(pub.body.products.map((p) => p.id), ['p3', 'p1', 'p2'], 'picked order, public only');
  assert.ok(pub.body.banner.image_url.endsWith('/uploads/w.jpg'));
  assert.strictEqual(pub.body.banner.titleAr, 'العيد');
  assert.ok(pub.body.banner.style && pub.body.banner.style.textColor);

  const bad = await call('PUT', '/api/content/phone-widget', { token: tokens.admin, body: { look: 'pink', source: 'x', bannerMode: 'custom' } });
  assert.strictEqual(bad.body.settings.look, 'white');
  assert.strictEqual(bad.body.settings.source, 'newest');
  assert.strictEqual(bad.body.settings.bannerMode, 'ads', 'custom without a picture uses the ads');
  const none = await call('PUT', '/api/content/phone-widget', { token: tokens.admin, body: { bannerMode: 'none', source: 'store', vendorId: 'v-a' } });
  assert.strictEqual(none.body.preview.banner, null);
  assert.strictEqual(none.body.preview.products.length, 4);
});

test('widget: Stores I follow shows the followed store with new products', async () => {
  assert.strictEqual((await call('GET', '/api/content/widget/following')).status, 401);
  const empty = await call('GET', '/api/content/widget/following', { token: tokens.other });
  assert.strictEqual(empty.status, 200);
  assert.strictEqual(empty.body.store, null);
  const old = new Date(Date.now() - 3600 * 1000).toISOString();
  db.run('INSERT INTO store_follows (user_id, vendor_id, alerts, created_at, seen_at) VALUES (?, ?, 1, ?, ?)', ['u-c', 'v-a', old, old]);
  const res = await call('GET', '/api/content/widget/following', { token: tokens.customer });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.store.id, 'v-a');
  assert.strictEqual(res.body.newCount, 4);
  assert.strictEqual(res.body.products[0].id, 'p1');
});
