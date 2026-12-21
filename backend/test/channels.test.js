// Server 1.19.0: channels (app for customers, email only to stores), PDF invoice, broadcasts.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-notify-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
delete process.env.SEED_DEMO_DATA;
delete process.env.RESEND_API_KEY;
delete process.env.FIREBASE_SERVICE_ACCOUNT;

const db = require('../src/db');
const { createApp } = require('../src/index');
const { signToken } = require('../src/middleware/auth');
const notify = require('../src/services/notify');
const { omanDay } = require('../src/lib/payouts');

let server;
let base;
const vendorA = signToken({ id: 'u-va', role: 'vendor', vendor_id: 'v-a' });
const customer = signToken({ id: 'u-c', role: 'customer' });

async function call(method, url, token, body, headers = {}) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const admin = signToken({ id: 'u-admin', role: 'admin' });
const logs = [];
const silence = console.log;
before(async () => {
  console.log = (...a) => logs.push(a.join(' '));
  const now = new Date().toISOString();
  db.run("INSERT INTO users (id, email, password_hash, role, created_at) VALUES ('u-admin', 'admin@t.dev', 'x', 'admin', ?)", [now]);
  db.run("INSERT INTO users (id, email, password_hash, role, vendor_id, created_at) VALUES ('u-va', 'a@t.dev', 'x', 'vendor', 'v-a', ?)", [now]);
  db.run("INSERT INTO users (id, email, password_hash, role, created_at) VALUES ('u-c', 'c@t.dev', 'x', 'customer', ?)", [now]);
  db.run("INSERT INTO users (id, email, password_hash, role, created_at) VALUES ('u-d', 'x@demo.lavishlook.app', 'x', 'customer', ?)", [now]);
  db.run("INSERT INTO vendors (id, name, description, tags, status, email) VALUES ('v-a', 'Store A', '', '[]', 'active', 'shop-a@t.dev')");
  db.run("INSERT INTO vendors (id, name, description, tags, status) VALUES ('v-demo-x', 'Demo', '', '[]', 'active')");
  db.run("INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity) VALUES ('p-a', 'v-a', 'Abaya', 10, '[]', '[]', 50)");
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(() => {
  console.log = silence;
  if (server) server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const emails = () => logs.filter((l) => l.startsWith('[EMAIL-MOCK]'));

test('paid order: customer gets the app only, the store gets the bell (no email since 1.40.0)', async () => {
  const texts = require('../src/lib/messageTexts');
  assert.strictEqual(texts.isOn(db, 'store_new_order', 'email'), false);
  assert.strictEqual(texts.isOn(db, 'store_payout_paid', 'email'), true);
  // Done once: the admin can switch it back on, and a restart keeps that.
  await call('PUT', '/admin/messages', admin, { texts: {} });
  assert.strictEqual(texts.storeEmailsOnlyForPayments(db), false);
  assert.strictEqual(texts.isOn(db, 'store_new_order', 'email'), true);
  const created = await call('POST', '/orders', customer, { id: 'o-1', items: [{ productId: 'p-a', quantity: 2 }], shippingAddress: 'Muscat' });
  assert.strictEqual(created.status, 201);
  db.run("UPDATE orders SET payment_status = 'paid', status = 'paid', paid_at = ? WHERE id = 'o-1'", [new Date().toISOString()]);
  db.run("UPDATE order_items SET status = 'paid' WHERE order_id = 'o-1'");
  logs.length = 0;
  await notify.orderPaid(db, 'o-1');
  const sent = emails();
  assert.strictEqual(sent.length, 1, sent.join('\n'));
  assert.match(sent[0], /To: shop-a@t\.dev \| Subject: New order #O-1/);
  const mine = (await call('GET', '/notifications', customer)).body.notifications.map((n) => n.type);
  assert.deepStrictEqual(mine, ['order_placed']);
});

test('order steps reach the customer in the app, never by email', async () => {
  logs.length = 0;
  const r = await call('PATCH', '/orders/o-1/status', vendorA, { status: 'shipped' });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  await new Promise((res) => setTimeout(res, 50));
  assert.strictEqual(emails().length, 0);
  const mine = (await call('GET', '/notifications', customer)).body.notifications.map((n) => n.type);
  assert.ok(mine.includes('order_shipped'));
});

test('the "Send" switch stops a message', async () => {
  await call('PUT', '/admin/messages', admin, { texts: { order_delivered: { appOff: true }, store_new_order: { emailOff: true } } });
  const texts = require('../src/lib/messageTexts');
  assert.strictEqual(texts.isOn(db, 'order_delivered', 'app'), false);
  assert.strictEqual(texts.isOn(db, 'store_new_order', 'email'), false);
  assert.strictEqual(texts.isOn(db, 'order_placed', 'email'), false); // customers: no email at all
  assert.strictEqual(texts.isOn(db, 'gift_received', 'whatsapp'), false); // WhatsApp off
  await call('PATCH', '/orders/o-1/status', vendorA, { status: 'delivered' });
  await new Promise((res) => setTimeout(res, 50));
  const mine = (await call('GET', '/notifications', customer)).body.notifications.map((n) => n.type);
  assert.ok(!mine.includes('order_delivered'));
  const list = (await call('GET', '/admin/messages', admin)).body.messages;
  assert.deepStrictEqual(list.find((m) => m.key === 'store_new_order').channels, { app: true, email: true, whatsapp: false });
  await call('PUT', '/admin/messages', admin, { texts: {} });
});

test('paying a store sends its email with the PDF invoice', async () => {
  logs.length = 0;
  const r = await call('POST', '/payouts/settle', admin, { vendorId: 'v-a', period: 'week', date: new Date().toISOString().slice(0, 10), reference: 'BM-1' });
  assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  await new Promise((res) => setTimeout(res, 300));
  const sent = emails();
  assert.strictEqual(sent.length, 1, sent.join('\n'));
  assert.match(sent[0], /Subject: Lavish Look paid you OMR/);
  assert.match(sent[0], /Attached: Lavish-Look-payment-.*\.pdf/);
  const { buildPayoutInvoice } = require('../src/lib/payoutInvoice');
  const pdf = await buildPayoutInvoice(db, r.body.payout, { name: 'Store A' });
  assert.strictEqual(pdf.slice(0, 5).toString(), '%PDF-');
  const bell = (await call('GET', '/notifications', vendorA)).body.notifications.map((n) => n.type);
  assert.ok(bell.includes('payout_paid'));
});

test('admin sends a message to all customers, all stores or everyone (demo accounts left out)', async () => {
  let r = await call('POST', '/admin/broadcast', admin, { to: 'everyone', titleEn: 'Eid sale', titleAr: 'تخفيضات العيد', bodyEn: 'Up to 30% off' });
  assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  assert.strictEqual(r.body.customers, 1);
  assert.strictEqual(r.body.stores, 1);
  const c = (await call('GET', '/notifications?lang=ar', customer)).body.notifications[0];
  assert.strictEqual(c.type, 'announcement');
  assert.strictEqual(c.title, 'تخفيضات العيد');
  const s = (await call('GET', '/notifications', vendorA)).body.notifications[0];
  assert.strictEqual(s.title, 'Eid sale');
  r = await call('POST', '/admin/broadcast', admin, { to: 'stores', titleEn: '' });
  assert.strictEqual(r.status, 400);
  r = await call('POST', '/admin/broadcast', vendorA, { to: 'stores', titleEn: 'x' });
  assert.strictEqual(r.status, 403);
  r = await call('GET', '/admin/broadcast', admin);
  assert.strictEqual(r.body.sent.length, 1);
  assert.strictEqual(r.body.reach.customers, 1);
  // 1.27.0: resend a past message (link kept, marked as a resend).
  const first = r.body.sent[0];
  r = await call('POST', '/admin/broadcast', admin, { ...first, link: 'store:v-a', resendOf: first.at });
  assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  r = await call('GET', '/admin/broadcast', admin);
  assert.strictEqual(r.body.sent.length, 2);
  assert.strictEqual(r.body.sent[0].resendOf, first.at);
  assert.strictEqual(r.body.sent[0].link, 'store:v-a');
});
