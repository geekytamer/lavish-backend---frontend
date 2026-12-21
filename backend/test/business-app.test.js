// 1.40.0: what the Lavish Business (store) phone app needs from the server.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-business-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
delete process.env.SEED_DEMO_DATA;
delete process.env.RESEND_API_KEY;
delete process.env.FIREBASE_SERVICE_ACCOUNT;

const db = require('../src/db');
const { createApp } = require('../src/index');
const { signToken } = require('../src/middleware/auth');
const away = require('../src/lib/away');

let server;
let base;
const vendorA = signToken({ id: 'u-va', role: 'vendor', vendor_id: 'v-a' });
const vendorB = signToken({ id: 'u-vb', role: 'vendor', vendor_id: 'v-b' });
const customer = signToken({ id: 'u-c', role: 'customer' });

async function call(method, url, token, body, headers = {}) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const silence = console.log;
before(async () => {
  console.log = () => {};
  const now = new Date().toISOString();
  db.run("INSERT INTO users (id, email, password_hash, role, vendor_id, created_at) VALUES ('u-va', 'a@t.dev', ?, 'vendor', 'v-a', ?)", [bcrypt.hashSync('store-pass-1', 4), now]);
  db.run("INSERT INTO users (id, email, password_hash, role, vendor_id, created_at) VALUES ('u-vb', 'b@t.dev', 'x', 'vendor', 'v-b', ?)", [now]);
  db.run("INSERT INTO users (id, email, password_hash, role, created_at) VALUES ('u-c', 'c@t.dev', 'x', 'customer', ?)", [now]);
  db.run("INSERT INTO vendors (id, name, description, tags, status) VALUES ('v-a', 'Atelier Nova', '', '[]', 'active')");
  db.run("INSERT INTO vendors (id, name, description, tags, status) VALUES ('v-b', 'Other', '', '[]', 'active')");
  db.run("INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity) VALUES ('p-a', 'v-a', 'Dress', 10, '[]', '[]', 50)");
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(() => {
  console.log = silence;
  if (server) server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

let orderN = 0;
const order = () => call('POST', '/orders', customer, {
  id: `o-${++orderN}`, items: [{ productId: 'p-a', quantity: 1 }], shippingAddress: 'Muscat',
});

test('only the store itself (or the admin) changes its open state', async () => {
  assert.equal((await call('PUT', '/vendors/v-a/away', customer, { mode: 'hidden' })).status, 403);
  assert.equal((await call('PUT', '/vendors/v-a/away', vendorB, { mode: 'hidden' })).status, 403);
  assert.equal((await call('PUT', '/vendors/v-a/away', vendorA, { mode: 'sleep' })).status, 400);
  assert.equal((await call('PUT', '/vendors/v-a/away', vendorA, { mode: 'paused', hours: -1 })).status, 400);
  assert.equal((await call('PUT', '/vendors/v-a/away', vendorA, { mode: 'paused', until: '2001-01-01T00:00:00Z' })).status, 400);
});

test('paused: store and products stay visible, buying stops, then it opens again', async () => {
  let r = await call('PUT', '/vendors/v-a/away', vendorA, { mode: 'paused', hours: 2 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.vendor.away.mode, 'paused');
  assert.ok(r.body.vendor.away.until);
  assert.equal(r.body.vendor.away_mode, undefined);

  r = await call('GET', '/vendors/v-a', customer);
  assert.equal(r.status, 200);
  assert.equal(r.body.vendor.paused, true);
  assert.equal((await call('GET', '/products/p-a', customer)).status, 200);

  r = await order();
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'STORE_PAUSED');

  // Paused "until I open" has no end time.
  r = await call('PUT', '/vendors/v-a/away', vendorA, { mode: 'paused' });
  assert.equal(r.body.vendor.away.until, null);
  assert.equal((await order()).body.code, 'STORE_PAUSED');

  r = await call('PUT', '/vendors/v-a/away', vendorA, { mode: 'open' });
  assert.equal(r.body.vendor.away.mode, 'open');
  assert.equal(r.body.vendor.paused, false);
  r = await order();
  assert.equal(r.status, 201, JSON.stringify(r.body));
});

test('a pause that has ended counts as open', () => {
  const past = new Date(Date.now() - 1000).toISOString();
  assert.deepEqual(away.stateOf({ away_mode: 'paused', away_until: past }), { mode: 'open', until: null });
  assert.equal(away.canBuy({ status: 'active', away_mode: 'paused', away_until: past }), true);
});

test('hidden: the store and its products leave the app, the store still sees itself', async () => {
  let r = await call('PUT', '/vendors/v-a/away', vendorA, { mode: 'hidden' });
  assert.equal(r.body.vendor.away.mode, 'hidden');

  assert.equal((await call('GET', '/vendors/v-a', customer)).status, 404);
  r = await call('GET', '/vendors', customer);
  assert.ok(!r.body.vendors.some((x) => x.id === 'v-a'));
  assert.equal((await call('GET', '/products/p-a', customer)).status, 404);
  r = await call('GET', '/products', null);
  assert.ok(!r.body.products.some((x) => x.id === 'p-a'));
  assert.equal((await order()).status, 400);

  r = await call('GET', '/vendors/v-a', vendorA);
  assert.equal(r.status, 200);
  assert.equal(r.body.vendor.away.mode, 'hidden');
  assert.equal((await call('GET', '/products/p-a', vendorA)).status, 200);

  await call('PUT', '/vendors/v-a/away', vendorA, { mode: 'open' });
  assert.equal((await call('GET', '/vendors/v-a', customer)).status, 200);
});

test('the business app sign-in lasts longer than the dashboard one', async () => {
  const dash = await call('POST', '/auth/login', null, { email: 'a@t.dev', password: 'store-pass-1' });
  const app = await call('POST', '/auth/login', null, { email: 'a@t.dev', password: 'store-pass-1' }, { 'X-Lavish-App': 'business' });
  assert.equal(dash.status, 200);
  assert.equal(app.status, 200);
  const days = (t) => { const d = jwt.decode(t); return (d.exp - d.iat) / 86400; };
  assert.equal(days(dash.body.token), 14);
  assert.equal(days(app.body.token), 180);
  assert.equal(app.body.vendorId, 'v-a');
});
