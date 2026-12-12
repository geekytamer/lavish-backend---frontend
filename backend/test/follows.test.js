// 1.20.0: customers follow stores and hear about new products.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-follow-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
delete process.env.SEED_DEMO_DATA;
delete process.env.RESEND_API_KEY;
delete process.env.FIREBASE_SERVICE_ACCOUNT;

const db = require('../src/db');
const { createApp } = require('../src/index');
const { signToken } = require('../src/middleware/auth');
const notify = require('../src/services/notify');

let server;
let base;
const vendorA = signToken({ id: 'u-va', role: 'vendor', vendor_id: 'v-a' });
const customer = signToken({ id: 'u-c', role: 'customer' });
const quiet = signToken({ id: 'u-q', role: 'customer' });

async function call(method, url, token, body) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const silence = console.log;
before(async () => {
  console.log = () => {};
  const now = new Date().toISOString();
  db.run("INSERT INTO users (id, email, password_hash, role, vendor_id, created_at) VALUES ('u-va', 'a@t.dev', 'x', 'vendor', 'v-a', ?)", [now]);
  db.run("INSERT INTO users (id, email, password_hash, role, created_at) VALUES ('u-c', 'c@t.dev', 'x', 'customer', ?)", [now]);
  db.run("INSERT INTO users (id, email, password_hash, role, created_at) VALUES ('u-q', 'q@t.dev', 'x', 'customer', ?)", [now]);
  db.run("INSERT INTO vendors (id, name, description, tags, status) VALUES ('v-a', 'Atelier Nova', '', '[]', 'active')");
  db.run("INSERT INTO vendors (id, name, description, tags, status) VALUES ('v-hidden', 'Hidden', '', '[]', 'pending')");
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(() => {
  console.log = silence;
  if (server) server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const customerAlerts = (userId) => db.all("SELECT * FROM notifications WHERE user_id = ? AND type = 'store_new_products'", [userId]);

test('follow, bell off, list and unfollow', async () => {
  assert.equal((await call('POST', '/vendors/v-a/follow', null)).status, 401);
  assert.equal((await call('POST', '/vendors/v-a/follow', vendorA)).status, 403);
  assert.equal((await call('POST', '/vendors/v-hidden/follow', customer)).status, 404);

  let r = await call('POST', '/vendors/v-a/follow', customer);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { followerCount: 1, following: true, alerts: true });

  r = await call('POST', '/vendors/v-a/follow', quiet, { alerts: false });
  assert.deepEqual(r.body, { followerCount: 2, following: true, alerts: false });

  r = await call('GET', '/vendors/v-a', customer);
  assert.equal(r.body.vendor.followerCount, 2);
  assert.equal(r.body.vendor.following, true);
  assert.equal(r.body.vendor.alerts, true);
  assert.equal(r.body.vendor.followers_notified_at, undefined);

  r = await call('GET', '/vendors', customer);
  const a = r.body.vendors.find((x) => x.id === 'v-a');
  assert.equal(a.followerCount, 2);
  assert.equal(a.following, true);

  r = await call('GET', '/vendors/following', customer);
  assert.equal(r.body.stores.length, 1);
  assert.equal(r.body.stores[0].vendor.id, 'v-a');
  assert.equal(r.body.stores[0].alerts, true);

  r = await call('PATCH', '/vendors/v-a/follow', customer, { alerts: false });
  assert.equal(r.body.alerts, false);
  r = await call('PATCH', '/vendors/v-a/follow', customer, { alerts: true });
  assert.equal(r.body.alerts, true);

  // The store sees its followers in its stats.
  r = await call('GET', '/vendors/v-a/stats', vendorA);
  assert.deepEqual(r.body.followers, { total: 2, withAlerts: 1, newInPeriod: 2 });
});

test('new products: one batched alert, only to followers with the bell on', async () => {
  const t0 = new Date();
  // First run starts the count from now (no old products are announced).
  await notify.runFollowAlerts(db, t0);
  db.run('UPDATE vendors SET followers_notified_at = ? WHERE id = ?', [new Date(t0 - 4 * 3600000).toISOString(), 'v-a']);

  for (const name of ['Linen wrap dress', 'Noor abaya', 'Silk scarf']) {
    const r = await call('POST', '/products', vendorA, { name, price: 10 });
    assert.equal(r.status, 201);
  }
  // A draft is not announced.
  await call('POST', '/products', vendorA, { name: 'Secret', price: 10, status: 'draft' });

  // Still adding (less than 10 minutes since the last one): wait.
  assert.deepEqual(await notify.runFollowAlerts(db, new Date()), []);
  assert.equal(customerAlerts('u-c').length, 0);

  const later = new Date(Date.now() + 11 * 60000);
  const sent = await notify.runFollowAlerts(db, later);
  assert.deepEqual(sent, [{ vendorId: 'v-a', count: 3, followers: 1 }]);
  const [n] = customerAlerts('u-c');
  assert.equal(n.title_en, 'Atelier Nova · New in');
  assert.match(n.body_en, /^3 new piece\(s\) just landed: Silk scarf, Noor abaya, Linen wrap dress/);
  assert.equal(JSON.parse(n.data).vendorId, 'v-a');
  assert.equal(customerAlerts('u-q').length, 0, 'bell off = no alert');

  // Nothing new: nothing sent again.
  assert.deepEqual(await notify.runFollowAlerts(db, new Date(later.getTime() + 60000)), []);

  // The Following list shows the 3 new pieces until the store is opened.
  let r = await call('GET', '/vendors/following', customer);
  assert.equal(r.body.stores[0].newCount, 3);
  await call('POST', '/vendors/v-a/follow/seen', customer);
  r = await call('GET', '/vendors/following', customer);
  assert.equal(r.body.stores[0].newCount, 0);
});

test('at most one alert per store every few hours', async () => {
  await call('POST', '/products', vendorA, { name: 'Another one', price: 10 });
  const soon = new Date(Date.now() + 20 * 60000);
  assert.deepEqual(await notify.runFollowAlerts(db, soon), []);
  const nextDay = new Date(Date.now() + 5 * 3600000);
  const sent = await notify.runFollowAlerts(db, nextDay);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].count, 1);
  assert.equal(customerAlerts('u-c').length, 2);
});

test('unfollow removes the store', async () => {
  const r = await call('DELETE', '/vendors/v-a/follow', customer);
  assert.deepEqual(r.body, { followerCount: 1, following: false, alerts: false });
  const list = await call('GET', '/vendors/following', customer);
  assert.equal(list.body.stores.length, 0);
});
