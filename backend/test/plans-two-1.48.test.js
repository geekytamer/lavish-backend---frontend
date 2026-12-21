// Server 1.48.0 (owner, 2026-12-21): two store plans (Basic, Pro) and the
// new-store offer (half price for 3 months; 6 months for stores that join in the
// first 6 months after the app launch).
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-plans2-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
delete process.env.SEED_DEMO_DATA;

const db = require('../src/db');
const { createApp } = require('../src/index');
const { signToken } = require('../src/middleware/auth');
const thawani = require('../src/services/thawani');
const payouts = require('../src/lib/payouts');

let server;
let base;
const tokens = {};
// Fake Thawani: sessions are "paid" once the test says so.
const sessions = {};
thawani.createSession = async (body) => {
  const id = `sess_${Object.keys(sessions).length + 1}`;
  sessions[id] = { session_id: id, client_reference_id: body.client_reference_id, metadata: body.metadata, payment_status: 'unpaid',
    total_amount: body.products.reduce((s, p) => s + p.unit_amount * p.quantity, 0) };
  return { status: 200, body: { data: { session_id: id } } };
};
thawani.getSession = async (id) => ({ status: 200, body: { data: sessions[id] } });

async function call(method, url, { token, body, redirect } = {}) {
  const res = await fetch(base + url, {
    method,
    redirect: redirect || 'follow',
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* not json */ }
  return { status: res.status, body: json, location: res.headers.get('location') };
}

function addUser(id, email, role, vendorId = null) {
  db.run('INSERT INTO users (id, email, password_hash, role, vendor_id, created_at) VALUES (?, ?, ?, ?, ?, ?)', [
    id, email, 'x', role, vendorId, new Date().toISOString(),
  ]);
  return signToken({ id, role, vendor_id: vendorId });
}

before(async () => {
  db.run("INSERT INTO vendors (id, name, description, tags, offers_delivery, offers_pickup, delivery_fee) VALUES ('v-a', 'Store A', '', '[]', 1, 1, 2)");
  db.run("INSERT INTO vendors (id, name, description, tags) VALUES ('v-b', 'Store B', '', '[]')");
  db.run(`INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity)
          VALUES ('p-a1', 'v-a', 'Dress', 10, '[]', '[]', 50)`);
  tokens.admin = addUser('u-admin', 'admin@test.dev', 'admin');
  tokens.vendorA = addUser('u-va', 'a@test.dev', 'vendor', 'v-a');
  tokens.vendorB = addUser('u-vb', 'b@test.dev', 'vendor', 'v-b');
  tokens.sara = addUser('u-sara', 'sara@test.dev', 'customer');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});


const plans = require('../src/lib/plans');
const fees = require('../src/lib/fees');
const prices = require('../src/lib/prices');
const { getSetting, setSetting } = require('../src/lib/settings');

const ymd = (d) => d.toISOString().slice(0, 10);
const daysAgo = (n) => ymd(new Date(Date.now() - n * 86400000));

test('two plans: Basic and Pro, no product limit, the right features', async () => {
  const list = await call('GET', '/api/admin/plans', { token: tokens.admin });
  assert.deepStrictEqual(list.body.plans.map((p) => p.id), ['basic', 'pro']);
  const [basic, pro] = list.body.plans;
  assert.strictEqual(basic.maxProducts, null);
  assert.strictEqual(pro.maxProducts, null);
  ['analytics', 'follower_alerts', 'show_stock', 'old_price', 'customer_notes'].forEach((f) => {
    assert.strictEqual(basic.features[f], true, `basic has ${f}`);
    assert.strictEqual(pro.features[f], true, `pro has ${f}`);
  });
  ['page_builder', 'loyalty_cards', 'promo_codes'].forEach((f) => {
    assert.strictEqual(basic.features[f], false, `basic has no ${f}`);
    assert.strictEqual(pro.features[f], true, `pro has ${f}`);
  });
  assert.strictEqual(pro.features.delete_reviews, false, 'deleting reviews stays an admin exception');
  const p = await call('GET', '/api/admin/prices', { token: tokens.admin });
  assert.deepStrictEqual(p.body.plans, { basic: 10, pro: 20 });
  assert.deepStrictEqual(p.body.offer, { months: 3, launchMonths: 6, launchDate: null, plans: { basic: 5, pro: 10 } });
  assert.strictEqual((await call('POST', '/api/subscriptions/me/requests', { token: tokens.vendorA, body: { kind: 'plan', item: 'plus' } })).status, 400);
});

test('before the launch day is set, every store pays the offer price (at most 6 months)', async () => {
  const me = await call('GET', '/api/subscriptions/me', { token: tokens.vendorA });
  const pro = me.body.plans.find((x) => x.id === 'pro');
  assert.strictEqual(pro.price, 10);
  assert.strictEqual(pro.normalPrice, 20);
  assert.strictEqual(pro.offerPrice, 10);
  assert.strictEqual(me.body.fees.offer.active, true);
  assert.strictEqual(me.body.fees.offer.launch, true);
  assert.strictEqual(me.body.fees.offer.until, null);
  const asked = await call('POST', '/api/subscriptions/me/requests', { token: tokens.vendorA, body: { kind: 'plan', item: 'pro', months: 8 } });
  assert.strictEqual(asked.status, 201, JSON.stringify(asked.body));
  assert.strictEqual(asked.body.payment.amount, 6 * 10 + 2 * 20);
});

test('a store that joins in the launch period: 6 months from the launch day or its join day', async () => {
  await call('PUT', '/api/admin/prices', { token: tokens.admin, body: { offer: { launchDate: daysAgo(30) } } });
  db.run('UPDATE vendors SET created_at = ? WHERE id = ?', [daysAgo(60), 'v-a']); // joined before launch
  db.run('UPDATE vendors SET created_at = ? WHERE id = ?', [daysAgo(10), 'v-b']); // joined after launch
  const all = prices.loadPrices(db);
  const a = fees.offerOf(all, db.get("SELECT * FROM vendors WHERE id = 'v-a'"));
  assert.strictEqual(a.from, daysAgo(30));
  assert.strictEqual(a.months, 6);
  assert.strictEqual(a.active, true);
  const b = fees.offerOf(all, db.get("SELECT * FROM vendors WHERE id = 'v-b'"));
  assert.strictEqual(b.from, daysAgo(10));
  assert.strictEqual(b.months, 6);
  // 3 months at Basic: all inside the offer.
  const asked = await call('POST', '/api/subscriptions/me/requests', { token: tokens.vendorB, body: { kind: 'plan', item: 'basic', months: 3 } });
  assert.strictEqual(asked.body.payment.amount, 15);
});

test('after the launch period, new stores get 3 months; older ones pay the normal price', async () => {
  await call('PUT', '/api/admin/prices', { token: tokens.admin, body: { offer: { launchDate: '2020-01-01' } } });
  db.run('UPDATE vendors SET created_at = ? WHERE id = ?', [daysAgo(20), 'v-b']);
  const b = fees.offerOf(prices.loadPrices(db), db.get("SELECT * FROM vendors WHERE id = 'v-b'"));
  assert.strictEqual(b.launch, false);
  assert.strictEqual(b.months, 3);
  assert.strictEqual(b.active, true);
  const asked = await call('POST', '/api/subscriptions/me/requests', { token: tokens.vendorB, body: { kind: 'plan', item: 'pro', months: 5 } });
  // Months start today, +1, +2 (in the offer, which ends ~70 days from now), +3, +4 (normal).
  assert.strictEqual(asked.body.payment.amount, 3 * 10 + 2 * 20);

  db.run('UPDATE vendors SET created_at = ? WHERE id = ?', [daysAgo(200), 'v-b']);
  const me = await call('GET', '/api/subscriptions/me', { token: tokens.vendorB });
  assert.strictEqual(me.body.fees.offer.active, false);
  assert.strictEqual(me.body.plans.find((x) => x.id === 'basic').price, 10);
  assert.strictEqual(me.body.plans.find((x) => x.id === 'basic').offerPrice, null);

  // The admin can clear the launch day again and turn the offer off.
  const off = await call('PUT', '/api/admin/prices', { token: tokens.admin, body: { offer: { launchDate: '', months: 0, launchMonths: 0 } } });
  assert.strictEqual(off.body.offer.launchDate, null);
  assert.strictEqual(fees.offerOf(off.body, { created_at: ymd(new Date()) }).active, false);
});

test('a store\'s own package price wins over the offer', async () => {
  await call('PUT', '/api/admin/prices', { token: tokens.admin, body: { offer: { months: 3, launchMonths: 6 } } });
  await call('PUT', '/api/subscriptions/v-a', { token: tokens.admin, body: { plan: 'pro', fees: { planPrice: 12 } } });
  const me = await call('GET', '/api/subscriptions/me', { token: tokens.vendorA });
  assert.strictEqual(me.body.fees.planPrice, 12);
  assert.strictEqual(me.body.fees.planPriceFrom, 'store');
});

test('one-time move: Plus stores go to Pro, prices start from 10 and 20 OMR', async () => {
  db.run("UPDATE vendors SET plan = 'plus' WHERE id = 'v-b'");
  db.run(`INSERT INTO store_payments (id, vendor_id, kind, item, months, amount, status, created_at)
          VALUES ('sp-plus', 'v-b', 'plan', 'plus', 1, 18, 'pending', ?)`, [new Date().toISOString()]);
  setSetting(db, 'prices', JSON.stringify({ giftFee: 0.2, plans: { basic: 7, plus: 18, pro: 25 }, commission: { basic: 20, plus: 12 } }));
  setSetting(db, 'plans_two_migrated', '0');
  plans.migrateTwoPlans(db);
  assert.strictEqual(db.get("SELECT plan FROM vendors WHERE id = 'v-b'").plan, 'pro');
  assert.strictEqual(db.get("SELECT page_builder_enabled FROM vendors WHERE id = 'v-b'").page_builder_enabled, 1);
  assert.strictEqual(db.get("SELECT status FROM store_payments WHERE id = 'sp-plus'").status, 'cancelled');
  const p = prices.loadPrices(db);
  assert.strictEqual(p.giftFee, 0.2, 'other prices kept');
  assert.deepStrictEqual(p.plans, { basic: 10, pro: 20 });
  assert.deepStrictEqual(p.commission, { basic: 20, pro: 12 }, 'Plus commission moves to Pro');
  assert.strictEqual(getSetting(db, 'plans_two_migrated', null), '1');
});
