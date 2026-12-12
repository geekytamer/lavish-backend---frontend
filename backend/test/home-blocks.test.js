// Server 1.15.0: home page blocks (dashboard "Home page") and old price for sales.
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
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('home: starts from the older layout when nothing is saved', async () => {
  const res = await call('GET', '/api/content/home-blocks', { token: tokens.admin });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.saved, false);
  const types = res.body.blocks.map((b) => b.type);
  assert.ok(types.includes('banner_slider') && types.includes('stores') && types.includes('product_row'));
  const pub = await call('GET', '/api/content/home');
  assert.ok(Array.isArray(pub.body.homeBlocks));
  assert.strictEqual(pub.body.homeOptions.showProductName, true);
  // Old apps still get the older fields.
  assert.ok(pub.body.homeSettings && Array.isArray(pub.body.featuredProducts));
});

test('home: only the admin can save blocks', async () => {
  const blocked = await call('PUT', '/api/content/home-blocks', { token: tokens.vendor, body: { blocks: [] } });
  assert.strictEqual(blocked.status, 403);
  const anon = await call('PUT', '/api/content/home-blocks', { body: { blocks: [] } });
  assert.strictEqual(anon.status, 401);
});

test('home: saved blocks come back in order, filled, hidden and empty ones left out', async () => {
  const blocks = [
    { id: 'hb-grid', type: 'product_grid', source: 'manual', productIds: ['p3', 'p-off', 'p1', 'nope'], titleEn: 'Picked', titleAr: 'مختارات' },
    { id: 'hb-pair', type: 'banner_pair', banners: [{ imageUrl: '/uploads/a.jpg', link: 'store:v-a' }, { imageUrl: '/uploads/b.jpg', link: 'javascript:alert(1)' }] },
    { id: 'hb-full', type: 'banner_full', banners: [] },
    { id: 'hb-new', type: 'product_row', source: 'newest', limit: 2 },
    { id: 'hb-liked', type: 'product_row', source: 'most_liked', visible: false },
    { id: 'hb-sale', type: 'product_row', source: 'on_sale' },
    { id: 'hb-stores', type: 'stores', vendorIds: ['v-off', 'v-a'], rows: 2 },
    { type: 'weird' },
  ];
  const saved = await call('PUT', '/api/content/home-blocks', { token: tokens.admin, body: { blocks, options: { showProductName: false } } });
  assert.strictEqual(saved.status, 200);
  assert.strictEqual(saved.body.blocks.length, 7, 'unknown block types are dropped');
  assert.strictEqual(saved.body.blocks[1].banners[1].link, '', 'unsafe links are removed');

  const pub = await call('GET', '/api/content/home');
  const ids = pub.body.homeBlocks.map((b) => b.id);
  assert.deepStrictEqual(ids, ['hb-grid', 'hb-pair', 'hb-new', 'hb-stores']);
  assert.deepStrictEqual(pub.body.homeBlocks[0].products.map((p) => p.id), ['p3', 'p1'], 'picked order, public only');
  assert.deepStrictEqual(pub.body.homeBlocks[2].products.map((p) => p.id), ['p1', 'p2']);
  assert.deepStrictEqual(pub.body.homeBlocks[3].vendors.map((v) => v.id), ['v-a']);
  assert.ok(pub.body.homeBlocks[1].banners[0].image_url.endsWith('/uploads/a.jpg'));
  assert.strictEqual(pub.body.homeOptions.showProductName, false);
});

test('home: See all lists more than the home row, hidden blocks give 404', async () => {
  const all = await call('GET', '/api/content/home/blocks/hb-new/products');
  assert.strictEqual(all.status, 200);
  assert.strictEqual(all.body.products.length, 4);
  const hidden = await call('GET', '/api/content/home/blocks/hb-liked/products');
  assert.strictEqual(hidden.status, 404);
});

test('old price: store sets it, it must be above the price, on-sale block uses it', async () => {
  const bad = await call('PATCH', '/api/products/p2', { token: tokens.vendor, body: { compareAtPrice: 5 } });
  assert.strictEqual(bad.status, 400);
  const ok = await call('PATCH', '/api/products/p2', { token: tokens.vendor, body: { compareAtPrice: 15 } });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(ok.body.product.compare_at_price, 15);
  const kept = await call('PATCH', '/api/products/p2', { token: tokens.vendor, body: { name: 'Item two' } });
  assert.strictEqual(kept.body.product.compare_at_price, 15, 'other edits keep it');

  const pub = await call('GET', '/api/content/home');
  const sale = pub.body.homeBlocks.find((b) => b.id === 'hb-sale');
  assert.deepStrictEqual(sale.products.map((p) => p.id), ['p2']);

  const ended = await call('PATCH', '/api/products/p2', { token: tokens.vendor, body: { price: 15 } });
  assert.strictEqual(ended.body.product.compare_at_price, null, 'sale ends when the price reaches the old price');
  const created = await call('POST', '/api/products', { token: tokens.vendor, body: { name: 'Bag', price: 20, compareAtPrice: 30 } });
  assert.strictEqual(created.body.product.compare_at_price, 30);
  const cleared = await call('PATCH', `/api/products/${created.body.product.id}`, { token: tokens.vendor, body: { compareAtPrice: '' } });
  assert.strictEqual(cleared.body.product.compare_at_price, null);
});

test('banner colours (1.20.0): ads and home banners keep the chosen colours, bad values fall back', async () => {
  const made = await call('POST', '/api/content/promos', {
    token: tokens.admin,
    body: { title: 'Sale', titleAr: 'تخفيضات', textColor: '#fde68a', coverColor: '#3b1a55', coverStrength: 40, buttonColor: 'red' },
  });
  assert.strictEqual(made.status, 201);
  let pub = await call('GET', '/api/content/home');
  let ad = pub.body.promos.find((p) => p.title === 'Sale');
  assert.deepStrictEqual(ad.style, { textColor: '#FDE68A', coverColor: '#3B1A55', coverStrength: 40, buttonColor: '#FFFFFF' });
  await call('PATCH', `/api/content/promos/${ad.id}`, { token: tokens.admin, body: { coverStrength: 150 } });
  pub = await call('GET', '/api/content/home');
  ad = pub.body.promos.find((p) => p.title === 'Sale');
  assert.strictEqual(ad.style.coverStrength, 100, 'strength is kept between 0 and 100');
  assert.strictEqual(ad.style.textColor, '#FDE68A', 'other colours stay');

  const saved = await call('PUT', '/api/content/home-blocks', {
    token: tokens.admin,
    body: {
      blocks: [{
        id: 'hb-full2', type: 'banner_full',
        banners: [{
          imageUrl: '/uploads/c.jpg', titleEn: 'New in', titleAr: 'وصل حديثاً', subtitleEn: 'This week', ctaAr: 'تسوقي',
          style: { textColor: '#141210', coverColor: '#ffffff', coverStrength: 30 },
        }],
      }],
    },
  });
  assert.strictEqual(saved.status, 200);
  pub = await call('GET', '/api/content/home');
  const b = pub.body.homeBlocks.find((x) => x.id === 'hb-full2').banners[0];
  assert.strictEqual(b.subtitleEn, 'This week');
  assert.strictEqual(b.ctaAr, 'تسوقي');
  assert.deepStrictEqual(b.style, { textColor: '#141210', coverColor: '#FFFFFF', coverStrength: 30, buttonColor: '#FFFFFF' });
});
