// Server 1.17.0: Arabic for banners, categories and store tags, store tags
// renamed everywhere, and the product rating sent to the app.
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
const { arabicFor } = require('../src/lib/arabicNames');

let server;
let base;
let admin;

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

before(async () => {
  db.run("INSERT INTO vendors (id, name, description, tags) VALUES ('v-a', 'Store A', '', '[\"Abayas\",\"Evening\"]')");
  db.run(`INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity)
          VALUES ('p-a1', 'v-a', 'Dress', 10, '[]', '[]', 5)`);
  db.run('INSERT INTO users (id, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)', [
    'u-admin', 'admin@test.dev', 'x', 'admin', new Date().toISOString(),
  ]);
  admin = signToken({ id: 'u-admin', role: 'admin' });
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('common names have Arabic', () => {
  assert.strictEqual(arabicFor(' Makeup and Beauty '), 'المكياج والجمال');
  assert.strictEqual(arabicFor('Abayas'), 'عبايات');
  assert.strictEqual(arabicFor('Something new'), null);
});

test('categories keep an English and an Arabic name', async () => {
  let r = await call('POST', '/api/content/categories', { token: admin, body: { name: 'Dresses', nameAr: 'فساتين' } });
  assert.strictEqual(r.status, 201);
  r = await call('GET', '/api/content/home');
  const cat = r.body.categories.find((c) => c.name === 'Dresses');
  assert.strictEqual(cat.name_ar, 'فساتين');

  // Editing only the English name keeps the Arabic one.
  await call('PATCH', `/api/content/categories/${cat.id}`, { token: admin, body: { name: 'Gowns' } });
  r = await call('GET', '/api/content/categories');
  const after1 = r.body.categories.find((c) => c.id === cat.id);
  assert.strictEqual(after1.name, 'Gowns');
  assert.strictEqual(after1.name_ar, 'فساتين');

  // An empty Arabic name clears it.
  await call('PATCH', `/api/content/categories/${cat.id}`, { token: admin, body: { nameAr: '' } });
  r = await call('GET', '/api/content/categories');
  assert.strictEqual(r.body.categories.find((c) => c.id === cat.id).name_ar, '');
});

test('store tags have Arabic and renaming updates the stores', async () => {
  await call('POST', '/api/content/vendor-tags', { token: admin, body: { name: 'Abayas', nameAr: 'عبايات' } });
  let r = await call('GET', '/api/content/home');
  const tag = r.body.vendorTags.find((x) => x.name === 'Abayas');
  assert.strictEqual(tag.name_ar, 'عبايات');

  await call('PATCH', `/api/content/vendor-tags/${tag.id}`, { token: admin, body: { name: 'Abaya' } });
  r = await call('GET', '/api/vendors/v-a');
  const vendor = r.body.vendor || r.body;
  assert.deepStrictEqual(vendor.tags, ['Abaya', 'Evening']);
  r = await call('GET', '/api/content/vendor-tags');
  assert.strictEqual(r.body.tags.find((x) => x.id === tag.id).name_ar, 'عبايات');
});

test('banners carry Arabic title, subtitle and button text', async () => {
  let r = await call('POST', '/api/content/promos', {
    token: admin,
    body: { title: 'Eid Edit', subtitle: 'New abayas', cta: 'Shop now', titleAr: 'تشكيلة العيد', subtitleAr: 'عبايات جديدة', ctaAr: 'تسوقي الآن' },
  });
  assert.strictEqual(r.status, 201);
  r = await call('GET', '/api/content/home');
  const promo = r.body.promos.find((p) => p.title === 'Eid Edit');
  assert.strictEqual(promo.title_ar, 'تشكيلة العيد');
  assert.strictEqual(promo.subtitle_ar, 'عبايات جديدة');
  assert.strictEqual(promo.cta_ar, 'تسوقي الآن');

  // Pausing (a partial edit) keeps the Arabic text.
  await call('PATCH', `/api/content/promos/${promo.id}`, { token: admin, body: { titleAr: 'عيدكم مبارك' } });
  r = await call('GET', '/api/content/promos/all', { token: admin });
  const saved = r.body.promos.find((p) => p.id === promo.id);
  assert.strictEqual(saved.title_ar, 'عيدكم مبارك');
  assert.strictEqual(saved.cta_ar, 'تسوقي الآن');
});

test('products carry their average rating and review count', async () => {
  let r = await call('GET', '/api/products/p-a1');
  assert.strictEqual(r.body.product.rating, 0);
  assert.strictEqual(r.body.product.review_count, 0);
  const now = new Date().toISOString();
  db.run('INSERT INTO reviews (id, product_id, user_id, user_name, rating, comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', ['r1', 'p-a1', 'u-admin', 'A', 5, '', now]);
  db.run('INSERT INTO reviews (id, product_id, user_id, user_name, rating, comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', ['r2', 'p-a1', 'u-admin', 'B', 4, '', now]);
  r = await call('GET', '/api/products/p-a1');
  assert.strictEqual(r.body.product.rating, 4.5);
  assert.strictEqual(r.body.product.review_count, 2);
});

test('message texts: defaults, admin changes in both languages, back to default', async () => {
  const texts = require('../src/lib/messageTexts');
  let msg = texts.render(db, 'order_shipped', {
    en: { order: '#AB12', store: '', from_store: '' },
    ar: { order: '#AB12', store: '', from_store: '' },
  });
  assert.strictEqual(msg.body.en, 'Your order #AB12 is with the delivery company and on its way.');
  assert.strictEqual(msg.body.ar, 'طلبك رقم #AB12 مع شركة التوصيل وفي الطريق إليك.');

  let r = await call('GET', '/api/admin/messages', { token: admin });
  assert.strictEqual(r.status, 200);
  assert.ok(r.body.messages.some((m) => m.key === 'order_placed' && m.vars.includes('order')));

  r = await call('PUT', '/api/admin/messages', {
    token: admin,
    body: { texts: { order_shipped: { titleEn: 'On the way!', bodyAr: 'طلبك {order} خرج للتوصيل' }, unknown: { titleEn: 'x' } } },
  });
  assert.strictEqual(r.status, 200);
  const shipped = r.body.messages.find((m) => m.key === 'order_shipped');
  assert.deepStrictEqual(shipped.custom, { titleEn: 'On the way!', bodyAr: 'طلبك {order} خرج للتوصيل' });
  msg = texts.render(db, 'order_shipped', { order: '#AB12', from_store: '' });
  assert.strictEqual(msg.title.en, 'On the way!');
  assert.strictEqual(msg.title.ar, 'طلبك في الطريق إليك');
  assert.strictEqual(msg.body.ar, 'طلبك #AB12 خرج للتوصيل');

  // Only admins.
  r = await call('GET', '/api/admin/messages');
  assert.strictEqual(r.status, 401);

  await call('PUT', '/api/admin/messages', { token: admin, body: { texts: {} } });
  msg = texts.render(db, 'order_shipped', { order: '#AB12', from_store: '' });
  assert.strictEqual(msg.title.en, 'Your order is on its way');
});

test('store new order text drops the empty product list neatly', () => {
  const texts = require('../src/lib/messageTexts');
  const msg = texts.render(db, 'store_new_order', { order: '#X', count: 2, amount: 'OMR 5.000', products: '', gift: '' });
  assert.strictEqual(msg.body.en, '2 item(s) · OMR 5.000. Set it to Preparing when you start.');
});
