// 1.34.0: delivery tracking with a driver link.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-delivery-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
process.env.GIFT_LINK_BASE = 'https://lavishlook.app';
delete process.env.SEED_DEMO_DATA;
delete process.env.RESEND_API_KEY;
delete process.env.FIREBASE_SERVICE_ACCOUNT;
delete process.env.WHATSAPP_TOKEN;
delete process.env.DELIVERY_LINK_BASE;

const db = require('../src/db');
const { createApp } = require('../src/index');
const { signToken } = require('../src/middleware/auth');
const sh = require('../src/lib/shipments');

let server;
let origin;
let base;
const admin = signToken({ id: 'u-admin', role: 'admin' });
const buyer = signToken({ id: 'u-buyer', role: 'customer' });
const stranger = signToken({ id: 'u-stranger', role: 'customer' });
const vendorA = signToken({ id: 'u-va', role: 'vendor', vendor_id: 'v-a' });
const vendorB = signToken({ id: 'u-vb', role: 'vendor', vendor_id: 'v-b' });
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);

async function call(method, url, token, body) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
}

async function photo(token) {
  const fd = new FormData();
  fd.append('file', new Blob([JPEG], { type: 'image/jpeg' }), 'p.jpg');
  const res = await fetch(`${base}/driver/${token}/photos`, { method: 'POST', body: fd });
  return { status: res.status, body: await res.json() };
}

const tokenOf = (link) => link.split('/d/')[1];

function addOrder(id, { userId = 'u-buyer', paid = true, fulfillment = { 'v-a': { mode: 'delivery' }, 'v-b': { mode: 'pickup' } }, gift = null } = {}) {
  const now = new Date().toISOString();
  db.run(
    `INSERT INTO orders (id, customer_email, customer_phone, shipping_address, total, payment_status, status, created_at, user_id, fulfillment,
                         is_gift, gift_recipient_name, gift_recipient_phone, gift_token, delivery_lat, delivery_lng)
     VALUES (?, 'buyer@t.dev', '+968 9000 0000', 'Al Khuwair, Way 3021, House 14', 30, ?, 'paid', ?, ?, ?, ?, ?, ?, ?, 23.59, 58.41)`,
    [id, paid ? 'paid' : 'initiated', now, userId, JSON.stringify(fulfillment), gift ? 1 : 0, gift?.name || null, gift?.phone || null, gift?.token || null],
  );
  db.run("INSERT INTO order_items (order_id, product_id, quantity, line_total, status, vendor_id) VALUES (?, 'p-a', 2, 20, 'paid', 'v-a')", [id]);
  db.run("INSERT INTO order_items (order_id, product_id, quantity, line_total, status, vendor_id) VALUES (?, 'p-b', 1, 10, 'paid', 'v-b')", [id]);
}

const notes = (type) => db.all("SELECT * FROM notifications WHERE type = ? ORDER BY created_at", [type]);

before(async () => {
  const now = new Date().toISOString();
  db.run("INSERT INTO users (id, email, password_hash, role, name, created_at) VALUES ('u-admin', 'admin@t.dev', 'x', 'admin', 'Admin', ?)", [now]);
  db.run("INSERT INTO users (id, email, password_hash, role, name, phone, created_at) VALUES ('u-buyer', 'buyer@t.dev', 'x', 'customer', 'Maryam', '+968 9000 0000', ?)", [now]);
  db.run("INSERT INTO users (id, email, password_hash, role, created_at) VALUES ('u-stranger', 's@t.dev', 'x', 'customer', ?)", [now]);
  db.run("INSERT INTO users (id, email, password_hash, role, vendor_id, created_at) VALUES ('u-va', 'a@t.dev', 'x', 'vendor', 'v-a', ?)", [now]);
  db.run("INSERT INTO users (id, email, password_hash, role, vendor_id, created_at) VALUES ('u-vb', 'b@t.dev', 'x', 'vendor', 'v-b', ?)", [now]);
  db.run("INSERT INTO vendors (id, name, description, tags, status, pickup_address) VALUES ('v-a', 'Atelier Nova', '', '[]', 'active', 'Qurum')");
  db.run("INSERT INTO vendors (id, name, description, tags, status) VALUES ('v-b', 'Luna Studio', '', '[]', 'active')");
  db.run("INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity) VALUES ('p-a', 'v-a', 'Dress', 10, '[]', '[]', 50)");
  db.run("INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity) VALUES ('p-b', 'v-b', 'Bag', 10, '[]', '[]', 50)");
  addOrder('ord-1');
  addOrder('ord-unpaid', { paid: false });
  addOrder('ord-gift', { gift: { name: 'Sara', phone: '+96891234567', token: 'gift-token-abcdefghijklmnop' } });
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  origin = `http://127.0.0.1:${server.address().port}`;
  base = `${origin}/api`;
});

after(() => {
  if (server) server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

let ship;
let token;

test('store makes a delivery link; pickup, unpaid and duplicates are refused', async () => {
  let r = await call('POST', '/shipments', vendorB, { orderId: 'ord-1' });
  assert.strictEqual(r.status, 400);
  assert.strictEqual(r.body.code, 'PICKUP');
  r = await call('POST', '/shipments', vendorA, { orderId: 'ord-unpaid' });
  assert.strictEqual(r.body.code, 'NOT_PAID');

  r = await call('POST', '/shipments', vendorA, { orderId: 'ord-1', companyName: 'Speedy Muscat', needCode: true });
  assert.strictEqual(r.status, 201);
  ship = r.body.shipment;
  assert.strictEqual(ship.status, 'ready');
  assert.match(ship.link, /^https:\/\/lavishlook\.app\/d\/[A-Za-z0-9_-]{32}$/);
  assert.strictEqual(ship.needCode, true);
  token = tokenOf(ship.link);
  // Ready = "Preparing" on the order lines (older apps), for this store only.
  const lines = db.all("SELECT vendor_id, status FROM order_items WHERE order_id = 'ord-1' ORDER BY vendor_id");
  assert.deepStrictEqual(lines.map((l) => l.status), ['processing', 'paid']);
  // The store's choice becomes its default.
  assert.strictEqual(db.get("SELECT delivery_code_on FROM vendors WHERE id = 'v-a'").delivery_code_on, 1);

  r = await call('POST', '/shipments', vendorA, { orderId: 'ord-1' });
  assert.strictEqual(r.status, 409);
  r = await call('GET', `/shipments/${ship.id}`, vendorB);
  assert.strictEqual(r.status, 404);
});

test('the driver page shows what the delivery needs and no prices', async () => {
  const r = await call('GET', `/driver/${token}`);
  assert.strictEqual(r.status, 200);
  const d = r.body.delivery;
  assert.strictEqual(d.receiver.name, 'Maryam');
  assert.strictEqual(d.receiver.phone, '+968 9000 0000');
  assert.strictEqual(d.address, 'Al Khuwair, Way 3021, House 14');
  assert.deepStrictEqual(d.location, { lat: 23.59, lng: 58.41 });
  assert.strictEqual(d.store.name, 'Atelier Nova');
  assert.strictEqual(d.pieces, 2);
  assert.strictEqual(d.paid, true);
  const json = JSON.stringify(d);
  assert.ok(!/total|line_total|price|"code"|token|link"/.test(json), json);
  assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, nofollow');

  const page = await fetch(`${origin}/d/${token}`);
  assert.strictEqual(page.status, 200);
  assert.match(page.headers.get('permissions-policy'), /geolocation=\(self\)/);
  assert.match(await page.text(), /Lavish Look/);
});

test('picked up and on the way: order lines, customer messages, no going back', async () => {
  let r = await call('POST', `/driver/${token}/step`, null, { status: 'picked_up', driverName: 'Ali', driverPhone: '9555 0142', companyName: 'Speedy Muscat' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.delivery.status, 'picked_up');
  assert.strictEqual(db.get("SELECT status FROM order_items WHERE order_id = 'ord-1' AND vendor_id = 'v-a'").status, 'shipped');
  await new Promise((res) => setTimeout(res, 30));
  assert.strictEqual(notes('order_shipped').length, 1);
  assert.strictEqual(notes('store_delivery_update').length, 1);

  r = await call('POST', `/driver/${token}/step`, null, { status: 'on_the_way', etaMinutes: 45 });
  assert.strictEqual(r.body.delivery.status, 'on_the_way');
  assert.ok(r.body.delivery.etaTo);
  await new Promise((res) => setTimeout(res, 30));
  const onWay = notes('delivery_on_way');
  assert.strictEqual(onWay.length, 1);
  assert.match(onWay[0].body_en, /^Ali is on the way/);

  r = await call('POST', `/driver/${token}/step`, null, { status: 'picked_up' });
  assert.strictEqual(r.status, 409);
  r = await call('POST', `/driver/${token}/step`, null, { status: 'returned' });
  assert.strictEqual(r.status, 400);
});

test('live location reaches the customer only; the customer manages the time in the app', async () => {
  let r = await call('POST', `/driver/${token}/location`, null, { lat: 23.6, lng: 58.4 });
  assert.strictEqual(r.status, 200);
  r = await call('GET', `/shipments/${ship.id}/track`, buyer);
  assert.deepStrictEqual([r.body.shipment.live.lat, r.body.shipment.live.lng], [23.6, 58.4]);
  assert.match(r.body.shipment.code, /^\d{4}$/);
  assert.strictEqual(r.body.shipment.link, undefined);
  r = await call('GET', `/shipments/${ship.id}/track`, stranger);
  assert.strictEqual(r.status, 404);

  // The order page lists the delivery without any driver link.
  r = await call('GET', '/orders/ord-1', buyer);
  assert.strictEqual(r.body.order.shipments.length, 1);
  assert.ok(!JSON.stringify(r.body.order.shipments).includes('/d/'));

  const from = new Date(Date.now() + 86400000).toISOString();
  const to = new Date(Date.now() + 86400000 + 7200000).toISOString();
  r = await call('PATCH', `/shipments/${ship.id}/customer`, buyer, { etaFrom: from, etaTo: to, note: 'Grey gate' });
  assert.strictEqual(r.status, 200);
  r = await call('GET', `/driver/${token}`);
  assert.strictEqual(r.body.delivery.customerNote, 'Grey gate');
  assert.strictEqual(r.body.delivery.etaTo, to);
  r = await call('PATCH', `/shipments/${ship.id}/customer`, stranger, { note: 'x' });
  assert.strictEqual(r.status, 404);
});

test('delivered needs a photo, the receiver and the right code; then the link ends', async () => {
  const code = db.get('SELECT code FROM shipments WHERE id = ?', [ship.id]).code;
  let r = await call('POST', `/driver/${token}/step`, null, { status: 'delivered', receivedBy: 'Maryam', code });
  assert.strictEqual(r.status, 400);
  assert.strictEqual(r.body.field, 'photos');

  r = await photo(token);
  assert.strictEqual(r.status, 201);
  assert.strictEqual(r.body.photos.length, 1);

  r = await call('POST', `/driver/${token}/step`, null, { status: 'delivered', code });
  assert.strictEqual(r.body.field, 'receivedBy');
  const wrong = code === '0000' ? '1111' : '0000';
  r = await call('POST', `/driver/${token}/step`, null, { status: 'delivered', receivedBy: 'Maryam', code: wrong });
  assert.strictEqual(r.body.field, 'code');

  r = await call('POST', `/driver/${token}/step`, null, { status: 'delivered', receivedBy: 'Maryam', code });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.delivery.status, 'delivered');
  const row = db.get('SELECT * FROM shipments WHERE id = ?', [ship.id]);
  assert.strictEqual(row.last_lat, null);
  assert.strictEqual(row.live_on, 0);
  assert.strictEqual(db.get("SELECT status FROM order_items WHERE order_id = 'ord-1' AND vendor_id = 'v-a'").status, 'delivered');
  await new Promise((res) => setTimeout(res, 30));
  assert.strictEqual(notes('order_delivered').length, 1);

  r = await call('GET', `/shipments/${ship.id}/track`, buyer);
  assert.strictEqual(r.body.shipment.code, null);
  assert.strictEqual(r.body.shipment.photos.length, 1);
  assert.strictEqual(r.body.shipment.receivedBy, 'Maryam');

  // Two days after delivery the link stops working.
  db.run('UPDATE shipments SET ends_at = ? WHERE id = ?', [new Date(Date.now() - 1000).toISOString(), ship.id]);
  r = await call('GET', `/driver/${token}`);
  assert.strictEqual(r.status, 410);
});

test('the delivery code locks after 5 wrong tries', async () => {
  addOrder('ord-code');
  let r = await call('POST', '/shipments', vendorA, { orderId: 'ord-code', needCode: true });
  const t = tokenOf(r.body.shipment.link);
  await call('POST', `/driver/${t}/step`, null, { status: 'on_the_way' });
  await photo(t);
  const code = db.get('SELECT code FROM shipments WHERE token = ?', [t]).code;
  const wrong = code === '0000' ? '1111' : '0000';
  for (let i = 0; i < 5; i += 1) await call('POST', `/driver/${t}/step`, null, { status: 'delivered', receivedBy: 'X', code: wrong });
  r = await call('POST', `/driver/${t}/step`, null, { status: 'delivered', receivedBy: 'X', code });
  assert.strictEqual(r.status, 429);
  assert.strictEqual(r.body.code, 'CODE_LOCKED');
});

test("couldn't deliver, a new link, stopping and the store doing it itself", async () => {
  addOrder('ord-2');
  let r = await call('POST', '/shipments', vendorA, { orderId: 'ord-2', needCode: false });
  const s2 = r.body.shipment;
  const t1 = tokenOf(s2.link);
  await call('POST', `/driver/${t1}/step`, null, { status: 'on_the_way' });
  const from = new Date(Date.now() + 86400000).toISOString();
  r = await call('POST', `/driver/${t1}/step`, null, { status: 'failed', reason: 'no_answer', etaFrom: from, etaTo: from });
  assert.strictEqual(r.body.delivery.status, 'failed');
  await new Promise((res) => setTimeout(res, 30));
  assert.match(notes('delivery_failed')[0].body_en, /no answer on the phone/);

  r = await call('POST', `/shipments/${s2.id}/link`, vendorA);
  const t2 = tokenOf(r.body.shipment.link);
  assert.notStrictEqual(t1, t2);
  assert.strictEqual((await call('GET', `/driver/${t1}`)).status, 404);
  assert.strictEqual((await call('GET', `/driver/${t2}`)).status, 200);

  r = await call('POST', `/shipments/${s2.id}/stop-link`, vendorA);
  assert.strictEqual(r.body.shipment.link, null);
  assert.strictEqual((await call('GET', `/driver/${t2}`)).status, 404);

  // A store that delivers itself moves the steps from the dashboard (no photo needed).
  r = await call('PATCH', `/shipments/${s2.id}`, vendorA, { status: 'delivered', receivedBy: 'Guard' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.shipment.status, 'delivered');

  addOrder('ord-3');
  r = await call('POST', '/shipments', vendorA, { orderId: 'ord-3' });
  r = await call('POST', `/shipments/${r.body.shipment.id}/cancel`, vendorA);
  assert.strictEqual(r.body.shipment.status, 'cancelled');
  // After stopping, a new link can be made for the same parcel.
  r = await call('POST', '/shipments', vendorA, { orderId: 'ord-3' });
  assert.strictEqual(r.status, 201);
});

test('admin list puts late parcels first, with numbers', async () => {
  addOrder('ord-late');
  const r0 = await call('POST', '/shipments', vendorA, { orderId: 'ord-late' });
  db.run('UPDATE shipments SET eta_from = ?, eta_to = ? WHERE id = ?',
    [new Date(Date.now() - 7200000).toISOString(), new Date(Date.now() - 3600000).toISOString(), r0.body.shipment.id]);
  const r = await call('GET', '/shipments', admin);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.shipments[0].id, r0.body.shipment.id);
  assert.strictEqual(r.body.shipments[0].late, true);
  assert.ok(r.body.stats.open >= 2);
  assert.ok(r.body.stats.late >= 1);
  assert.ok(r.body.stats.deliveredToday >= 2);
  const late = await call('GET', '/shipments?status=late', admin);
  assert.deepStrictEqual(late.body.shipments.map((s) => s.id), [r0.body.shipment.id]);
  const mine = await call('GET', '/shipments?status=all', vendorB);
  assert.strictEqual(mine.body.shipments.length, 0);
  assert.strictEqual(mine.body.stats, undefined);
});

test('delivery companies: shared by the admin, own per store', async () => {
  let r = await call('POST', '/delivery-companies', admin, { name: 'Aramex Oman', phone: '2400 0000' });
  assert.strictEqual(r.status, 201);
  const shared = r.body.company;
  r = await call('POST', '/delivery-companies', vendorA, { name: 'Speedy Muscat' });
  const own = r.body.company;
  r = await call('GET', '/delivery-companies', vendorA);
  assert.deepStrictEqual(r.body.companies.map((c) => c.name), ['Speedy Muscat', 'Aramex Oman']);
  // The last link was made without the code, so that is the default now.
  assert.strictEqual(r.body.needCodeDefault, false);
  r = await call('GET', '/delivery-companies', vendorB);
  assert.deepStrictEqual(r.body.companies.map((c) => c.name), ['Aramex Oman']);
  assert.strictEqual((await call('PATCH', `/delivery-companies/${shared.id}`, vendorA, { name: 'Mine' })).status, 404);
  assert.strictEqual((await call('DELETE', `/delivery-companies/${own.id}`, vendorB)).status, 404);
  assert.strictEqual((await call('PATCH', `/delivery-companies/${own.id}`, vendorA, { name: 'Speedy' })).body.company.name, 'Speedy');

  addOrder('ord-4');
  r = await call('POST', '/shipments', vendorA, { orderId: 'ord-4', companyId: shared.id });
  assert.strictEqual(r.body.shipment.companyName, 'Aramex Oman');
  r = await call('POST', '/shipments', vendorB, { orderId: 'ord-4', companyId: own.id });
  assert.strictEqual(r.status, 400);
});

test("a gift's receiver follows the parcel on the gift page", async () => {
  let r = await call('POST', '/shipments', vendorA, { orderId: 'ord-gift', needCode: true });
  const t = tokenOf(r.body.shipment.link);
  r = await call('GET', `/driver/${t}`);
  assert.strictEqual(r.body.delivery.receiver.name, 'Sara');
  assert.strictEqual(r.body.delivery.receiver.phone, '+96891234567');
  assert.strictEqual(r.body.delivery.receiver.email, null);
  assert.strictEqual(r.body.delivery.isGift, true);
  await call('POST', `/driver/${t}/step`, null, { status: 'on_the_way', driverName: 'Ali' });
  const code = db.get('SELECT code FROM shipments WHERE token = ?', [t]).code;
  const page = await (await fetch(`${origin}/gift/gift-token-abcdefghijklmnop`)).text();
  assert.match(page, /On the way/);
  assert.ok(page.includes(code));
  assert.ok(!page.includes(`/d/${t}`));
});

test('guessing links gets an address blocked', async () => {
  let last;
  for (let i = 0; i < 22; i += 1) last = await call('GET', `/driver/notARealCodeButLongEnough${i}`);
  assert.strictEqual(last.status, 429);
  assert.strictEqual(last.body.code, 'BLOCKED');
});

test('helpers: late, link end, ETA text', () => {
  const now = Date.now();
  assert.strictEqual(sh.isLate({ status: 'on_the_way', eta_to: new Date(now - 1000).toISOString() }, now), true);
  assert.strictEqual(sh.isLate({ status: 'delivered', eta_to: new Date(now - 1000).toISOString() }, now), false);
  assert.strictEqual(sh.linkEnded({ token: 'x', status: 'returned' }), true);
  assert.strictEqual(sh.linkEnded({ token: null, status: 'ready' }), true);
  assert.match(sh.etaText({ eta_from: '2026-12-16T10:00:00Z', eta_to: '2026-12-16T12:00:00Z' }), /^Expected Wednesday,? 16 Dec, 2:00 pm–4:00 pm\.$/i);
});
