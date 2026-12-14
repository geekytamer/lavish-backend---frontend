// Server 1.24.0: stores design their own page + "Surprise me" widget feed.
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
  db.run("UPDATE products SET image_url = '/uploads/x.jpg'");
  db.run("INSERT INTO vendors (id, name, description, tags) VALUES ('v-b', 'Store B', '', '[]')");
  db.run(`INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity, created_at, image_url)
          VALUES ('pb1', 'v-b', 'B item', 10, '[]', '[]', 5, ?, '/uploads/b.jpg')`, [new Date(now).toISOString()]);
  tokens.admin = addUser('u-admin', 'admin@test.dev', 'admin');
  tokens.vendor = addUser('u-va', 'a@test.dev', 'vendor', 'v-a');
  tokens.vendorB = addUser('u-vb', 'b@test.dev', 'vendor', 'v-b');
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

const layout = {
  blocks: [
    { id: 'b1', type: 'banners', layout: 'three', align: 'right', banners: [
      { imageUrl: '/uploads/1.jpg', link: 'product:p2', titleEn: 'New' },
      { imageUrl: '/uploads/2.jpg', link: 'product:pb1' },
      { imageUrl: '/uploads/3.jpg', link: 'javascript:x' },
      { imageUrl: '/uploads/4.jpg' },
    ] },
    { id: 'b2', type: 'products_tall', source: 'manual', productIds: ['p3', 'pb1', 'p1'], titleEn: 'Picks' },
    { id: 'b3', type: 'products_grid', source: 'newest', limit: 99 },
    { id: 'b4', type: 'carousel' },
    { id: 'b5', type: 'products_grid', source: 'on_sale' },
  ],
  options: { showAllProducts: false },
};

test('store page: off by default, store cannot save, app gets enabled false', async () => {
  const pub = await call('GET', '/api/vendors/v-a/page');
  assert.strictEqual(pub.status, 200);
  assert.strictEqual(pub.body.enabled, false);
  const v = await call('GET', '/api/vendors/v-a');
  assert.strictEqual(v.body.vendor.pageBuilder, false);
  assert.strictEqual(v.body.vendor.page_layout, undefined);
  const put = await call('PUT', '/api/vendors/v-a/page-layout', { token: tokens.vendor, body: layout });
  assert.strictEqual(put.status, 403);
  assert.strictEqual(put.body.code, 'PAGE_BUILDER_OFF');
});

test('store page: only the admin can turn it on', async () => {
  const self = await call('PATCH', '/api/vendors/v-a', { token: tokens.vendor, body: { pageBuilder: true } });
  assert.strictEqual(self.status, 200);
  assert.strictEqual(self.body.vendor.pageBuilder, false, 'a store cannot turn it on for itself');
  const on = await call('PATCH', '/api/vendors/v-a', { token: tokens.admin, body: { pageBuilder: true } });
  assert.strictEqual(on.body.vendor.pageBuilder, true);
});

test('store page: saved layout is cleaned and only own products are used', async () => {
  assert.strictEqual((await call('PUT', '/api/vendors/v-a/page-layout', { token: tokens.vendorB, body: layout })).status, 403);
  const saved = await call('PUT', '/api/vendors/v-a/page-layout', { token: tokens.vendor, body: layout });
  assert.strictEqual(saved.status, 200);
  assert.strictEqual(saved.body.blocks.length, 4, 'unknown block type dropped');
  const [banners, tall, grid] = saved.body.blocks;
  assert.strictEqual(banners.banners.length, 3);
  assert.strictEqual(banners.align, 'right');
  assert.deepStrictEqual(banners.banners.map((b) => b.link), ['product:p2', '', ''], 'only own products');
  assert.deepStrictEqual(tall.productIds, ['p3', 'p1']);
  assert.strictEqual(grid.limit, 40);
  assert.strictEqual(saved.body.options.showAllProducts, false);

  const pub = await call('GET', '/api/vendors/v-a/page');
  assert.strictEqual(pub.body.enabled, true);
  assert.deepStrictEqual(pub.body.blocks.map((b) => b.type), ['banners', 'products_tall', 'products_grid'], 'empty on-sale block left out');
  assert.ok(pub.body.blocks[0].banners[0].image_url.endsWith('/uploads/1.jpg'));
  assert.deepStrictEqual(pub.body.blocks[1].products.map((p) => p.id), ['p3', 'p1']);
  assert.strictEqual(pub.body.blocks[2].products.length, 4);
});

test('store page: any mix of blocks can be saved, even banners only (1.28.0)', async () => {
  const banner = (id) => ({ id, type: 'banners', layout: 'one', banners: [{ imageUrl: `/uploads/${id}.jpg` }] });
  const r = await call('PUT', '/api/vendors/v-a/page-layout', { token: tokens.vendor, body: { blocks: [banner('x1'), banner('x2')] } });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  const pub = await call('GET', '/api/vendors/v-a/page');
  assert.deepStrictEqual(pub.body.blocks.map((b) => b.type), ['banners', 'banners']);
  assert.strictEqual(pub.body.enabled, true);
  await call('PUT', '/api/vendors/v-a/page-layout', { token: tokens.vendor, body: layout });
});

test('store page: photo wall block, 2 or 3 per row (1.28.0)', async () => {
  const body = { blocks: [
    { id: 'w-1', type: 'photo_wall', columns: 2, source: 'manual', productIds: ['p2', 'pb1', 'p1'] },
    { id: 'w-2', type: 'photo_wall', columns: 7, source: 'newest', limit: 99 },
    { id: 'w-3', type: 'photo_wall', source: 'on_sale' },
  ] };
  const saved = await call('PUT', '/api/vendors/v-a/page-layout', { token: tokens.vendor, body });
  assert.strictEqual(saved.status, 200, JSON.stringify(saved.body));
  const [w1, w2] = saved.body.blocks;
  assert.deepStrictEqual(w1.productIds, ['p2', 'p1'], 'only own products');
  assert.strictEqual(w1.columns, 2);
  assert.strictEqual(w2.columns, 3, 'columns must be 2, 3 or 4');
  assert.strictEqual(w2.limit, 30, 'old saves without rows: rows from the count');
  assert.strictEqual(w2.rows, 10, 'at most 10 rows');
  const pub = await call('GET', '/api/vendors/v-a/page');
  assert.deepStrictEqual(pub.body.blocks.map((b) => b.id), ['w-1', 'w-2'], 'empty wall left out');
  assert.strictEqual(pub.body.blocks[0].columns, 2);
  assert.deepStrictEqual(pub.body.blocks[0].products.map((p) => p.id), ['p2', 'p1']);
  assert.strictEqual(pub.body.blocks[1].products.length, 4);
  await call('PUT', '/api/vendors/v-a/page-layout', { token: tokens.vendor, body: layout });
});

test('store page: photo wall grid shapes, columns x rows (1.31.0)', async () => {
  const body = { blocks: [
    { id: 'g-43', type: 'photo_wall', columns: 4, rows: 3, source: 'newest', limit: 2 },
    { id: 'g-22', type: 'photo_wall', columns: 2, rows: 2, source: 'manual', productIds: ['p1', 'p2', 'p3', 'p4', 'p5'] },
    { id: 'g-big', type: 'photo_wall', columns: 4, rows: 99, source: 'newest' },
    { id: 'g-old', type: 'photo_wall', columns: 3, source: 'newest', limit: 6 },
  ] };
  const saved = await call('PUT', '/api/vendors/v-a/page-layout', { token: tokens.vendor, body });
  assert.strictEqual(saved.status, 200, JSON.stringify(saved.body));
  const [g43, g22, big, old] = saved.body.blocks;
  assert.deepStrictEqual([g43.columns, g43.rows, g43.limit], [4, 3, 12], 'limit follows the shape');
  assert.deepStrictEqual([g22.columns, g22.rows, g22.limit], [2, 2, 4]);
  assert.ok(g22.productIds.length <= 4, 'no more picks than the grid holds');
  assert.deepStrictEqual([big.rows, big.limit], [10, 32], 'at most 10 rows and 32 photos');
  assert.deepStrictEqual([old.columns, old.rows, old.limit], [3, 2, 6], 'old save: rows from its count');
  const pub = await call('GET', '/api/vendors/v-a/page');
  const first = pub.body.blocks.find((b) => b.id === 'g-43');
  assert.deepStrictEqual([first.columns, first.rows], [4, 3]);
  assert.ok(first.products.length <= 12);
  await call('PUT', '/api/vendors/v-a/page-layout', { token: tokens.vendor, body: layout });
});

test('store page: 2 banners side by side, width, and where the Collection goes (1.27.0)', async () => {
  const grid = (id) => ({ id, type: 'products_grid', source: 'newest' });
  const two = {
    id: 'w2', type: 'banners', layout: 'two', width: 'inset', align: 'left',
    banners: [{ imageUrl: '/uploads/a.jpg', link: 'product:p1' }, { imageUrl: '/uploads/b.jpg', link: 'product:p3' }, { imageUrl: '/uploads/c.jpg' }],
  };
  const r = await call('PUT', '/api/vendors/v-a/page-layout', {
    token: tokens.vendor, body: { blocks: [grid('g1'), two, grid('g2')], options: { collection: 'start' } },
  });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  const saved = r.body.blocks[1];
  assert.strictEqual(saved.layout, 'two');
  assert.strictEqual(saved.width, 'inset');
  assert.strictEqual(saved.banners.length, 2, 'two banners at most');
  assert.deepStrictEqual(r.body.options, { collection: 'start', showAllProducts: true });

  const pub = await call('GET', '/api/vendors/v-a/page');
  const row = pub.body.blocks.find((b) => b.type === 'banners');
  assert.strictEqual(row.layout, 'two');
  assert.strictEqual(row.width, 'inset');
  assert.strictEqual(pub.body.options.collection, 'start');

  // Old layouts: showAllProducts false = Collection off.
  const off = await call('PUT', '/api/vendors/v-a/page-layout', { token: tokens.vendor, body: { blocks: [grid('g1')], options: { showAllProducts: false } } });
  assert.deepStrictEqual(off.body.options, { collection: 'off', showAllProducts: false });
  await call('PUT', '/api/vendors/v-a/page-layout', { token: tokens.vendor, body: layout });
});

test('store page: turning it off brings back the normal page, layout kept', async () => {
  await call('PATCH', '/api/vendors/v-a', { token: tokens.admin, body: { pageBuilder: false } });
  assert.strictEqual((await call('GET', '/api/vendors/v-a/page')).body.enabled, false);
  const raw = await call('GET', '/api/vendors/v-a/page-layout', { token: tokens.vendor });
  assert.strictEqual(raw.body.enabled, false);
  assert.strictEqual(raw.body.blocks.length, 4, 'layout kept for when it is turned on again');
  assert.strictEqual((await call('GET', '/api/vendors/v-a/page-layout', { token: tokens.customer })).status, 403);
});

test('surprise widget: random products from followed stores, else all stores', async () => {
  const guest = await call('GET', '/api/content/widget/random?count=3');
  assert.strictEqual(guest.status, 200);
  assert.strictEqual(guest.body.mode, 'all');
  assert.strictEqual(guest.body.products.length, 3);
  const none = await call('GET', '/api/content/widget/random', { token: tokens.customer });
  assert.strictEqual(none.body.mode, 'all', 'follows nobody yet');
  assert.strictEqual(none.body.products.length, 5);

  await call('POST', '/api/vendors/v-b/follow', { token: tokens.customer, body: {} });
  const mine = await call('GET', '/api/content/widget/random', { token: tokens.customer });
  assert.strictEqual(mine.body.mode, 'following');
  assert.strictEqual(mine.body.storeCount, 1);
  assert.deepStrictEqual(mine.body.products.map((p) => p.id), ['pb1']);
  assert.strictEqual(mine.body.products[0].vendor_name, 'Store B');
});
