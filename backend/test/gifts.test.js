// 1.10.0: gifts — an order delivered to someone else, who is told on WhatsApp.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-gifts-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
process.env.GIFT_LINK_BASE = 'https://lavishlook.app';
delete process.env.SEED_DEMO_DATA;
delete process.env.RESEND_API_KEY;
delete process.env.FIREBASE_SERVICE_ACCOUNT;
delete process.env.WHATSAPP_TOKEN;

const db = require('../src/db');
const { createApp } = require('../src/index');
const { signToken } = require('../src/middleware/auth');
const notify = require('../src/services/notify');
const { normalizePhone } = require('../src/lib/gift');
const { giftTemplatePayload } = require('../src/services/whatsapp');

let server;
let origin;
let base;
const buyer = signToken({ id: 'u-buyer', role: 'customer' });
const friend = signToken({ id: 'u-friend', role: 'customer' });
const stranger = signToken({ id: 'u-stranger', role: 'customer' });
const vendorA = signToken({ id: 'u-va', role: 'vendor', vendor_id: 'v-a' });

async function call(method, url, token, body) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

before(async () => {
  const now = new Date().toISOString();
  db.run("INSERT INTO users (id, email, password_hash, role, name, phone, created_at) VALUES ('u-buyer', 'buyer@t.dev', 'x', 'customer', 'Mahmoud', '+968 9000 0000', ?)", [now]);
  db.run("INSERT INTO users (id, email, password_hash, role, name, phone, created_at) VALUES ('u-friend', 'friend@t.dev', 'x', 'customer', 'Sara', '9123 4567', ?)", [now]);
  db.run("INSERT INTO users (id, email, password_hash, role, created_at) VALUES ('u-stranger', 's@t.dev', 'x', 'customer', ?)", [now]);
  db.run("INSERT INTO users (id, email, password_hash, role, vendor_id, created_at) VALUES ('u-va', 'a@t.dev', 'x', 'vendor', 'v-a', ?)", [now]);
  db.run("INSERT INTO vendors (id, name, description, tags, status) VALUES ('v-a', 'Store A', '', '[]', 'active')");
  db.run("INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity) VALUES ('p-a', 'v-a', 'Abaya', 10, '[]', '[]', 50)");
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  origin = `http://127.0.0.1:${server.address().port}`;
  base = `${origin}/api`;
});

after(() => {
  if (server) server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const order = (id, gift) => ({ id, items: [{ productId: 'p-a', quantity: 1, size: 'M' }], shippingAddress: 'Al Khuwair, Muscat', gift });

test('mobile numbers: local Omani numbers get +968, others must be international', () => {
  assert.strictEqual(normalizePhone('9123 4567'), '+96891234567');
  assert.strictEqual(normalizePhone('+968 7123 4567'), '+96871234567');
  assert.strictEqual(normalizePhone('0096891234567'), '+96891234567');
  assert.strictEqual(normalizePhone('+971 50 123 4567'), '+971501234567');
  assert.strictEqual(normalizePhone('2412 3456'), null);
  assert.strictEqual(normalizePhone('hello'), null);
});

test('a gift needs a name and a valid mobile', async () => {
  const noName = await call('POST', '/orders', buyer, order('g-bad-1', { recipientPhone: '91234567' }));
  assert.strictEqual(noName.status, 400);
  assert.strictEqual(noName.body.field, 'gift.recipientName');
  const badPhone = await call('POST', '/orders', buyer, order('g-bad-2', { recipientName: 'Sara', recipientPhone: '123' }));
  assert.strictEqual(badPhone.status, 400);
  assert.strictEqual(badPhone.body.field, 'gift.recipientPhone');
  const longNote = await call('POST', '/orders', buyer, order('g-bad-3', { recipientName: 'Sara', recipientPhone: '91234567', message: 'x'.repeat(301) }));
  assert.strictEqual(longNote.status, 400);
});

test('a gift order is saved and its link is returned to the buyer', async () => {
  const created = await call('POST', '/orders', buyer, order('g-1', {
    recipientName: 'Sara', recipientPhone: '9123 4567', message: 'Happy birthday!', lang: 'ar',
  }));
  assert.strictEqual(created.status, 201);
  const { gift } = created.body.order;
  assert.strictEqual(gift.recipientPhone, '+96891234567');
  assert.strictEqual(gift.senderName, 'Mahmoud'); // from the account
  assert.strictEqual(gift.hidePrices, true);
  assert.match(gift.link, /^https:\/\/lavishlook\.app\/gift\/[\w-]{20,}$/);

  // Not paid yet: the gift link shows nothing.
  assert.strictEqual((await call('GET', `/gifts/${gift.token}`)).status, 404);
});

test('once paid: the recipient is told in the app, the buyer hears back, only once', async () => {
  db.run("UPDATE orders SET payment_status = 'paid', status = 'paid', paid_at = ? WHERE id = 'g-1'", [new Date().toISOString()]);
  await notify.orderPaid(db, 'g-1');
  await notify.orderPaid(db, 'g-1');

  const friendNotes = (await call('GET', '/notifications', friend)).body.notifications;
  assert.deepStrictEqual(friendNotes.map((n) => n.type), ['gift_received']);
  assert.match(friendNotes[0].body, /Mahmoud.*Happy birthday/);
  assert.strictEqual(friendNotes[0].orderId, null); // the recipient never gets the buyer's order
  assert.ok(friendNotes[0].data.giftToken);

  const buyerTypes = (await call('GET', '/notifications', buyer)).body.notifications.map((n) => n.type).sort();
  assert.deepStrictEqual(buyerTypes, ['gift_sent', 'order_placed']);
  assert.strictEqual(db.get("SELECT gift_whatsapp_status FROM orders WHERE id = 'g-1'").gift_whatsapp_status, 'off');
  assert.deepStrictEqual((await call('GET', '/notifications', stranger)).body.notifications, []);

  const storeNote = (await call('GET', '/notifications', vendorA)).body.notifications[0];
  assert.match(storeNote.title, /🎁/);
});

test('the recipient sees the gift without prices or the buyer\'s details', async () => {
  const received = await call('GET', '/gifts/received', friend);
  assert.strictEqual(received.status, 200);
  assert.strictEqual(received.body.gifts.length, 1);
  const gift = received.body.gifts[0];
  assert.strictEqual(gift.senderName, 'Mahmoud');
  assert.strictEqual(gift.message, 'Happy birthday!');
  assert.strictEqual(gift.items[0].name, 'Abaya');
  assert.strictEqual(gift.items[0].size, 'M');
  assert.strictEqual(gift.items[0].price, undefined);
  const text = JSON.stringify(gift);
  assert.ok(!text.includes('buyer@t.dev') && !text.includes('Khuwair') && !text.includes('9000'));

  const byLink = await call('GET', `/gifts/${gift.token}`);
  assert.strictEqual(byLink.body.gift.recipientName, 'Sara');
  assert.deepStrictEqual((await call('GET', '/gifts/received', stranger)).body, { gifts: [], needsPhone: true });

  const page = await fetch(`${origin}/gift/${gift.token}`);
  assert.strictEqual(page.status, 200);
  const html = await page.text();
  assert.match(html, /dir="rtl"/); // sent in Arabic
  assert.match(html, /Happy birthday!/);
  assert.match(html, /lavish:\/\/gift\//);
  assert.strictEqual((await fetch(`${origin}/gift/nope`)).status, 404);
});

test('the store sees it is a gift, but never the private link', async () => {
  const detail = (await call('GET', '/orders/g-1', vendorA)).body.order;
  assert.strictEqual(detail.gift.recipientName, 'Sara');
  assert.strictEqual(detail.gift.recipientPhone, '+96891234567');
  assert.strictEqual(detail.gift.token, undefined);
  assert.strictEqual(detail.gift_token, undefined);

  const list = (await call('GET', '/vendors/v-a/orders', vendorA)).body.orders;
  assert.strictEqual(list.find((o) => o.id === 'g-1').gift.message, 'Happy birthday!');

  const moved = (await call('PATCH', '/orders/g-1/status', vendorA, { status: 'processing' })).body.order;
  assert.strictEqual(moved.gift_token, undefined);
  assert.strictEqual(moved.gift.link, undefined);

  const own = (await call('GET', '/orders/g-1', buyer)).body.order;
  assert.ok(own.gift.link);
});

test('WhatsApp template: clean values, gift code on the button', () => {
  const payload = giftTemplatePayload({
    to: '+96891234567', lang: 'en', recipientName: 'Sara', senderName: '', message: 'line 1\n\nline   2', token: 'abc', link: 'x',
  });
  assert.strictEqual(payload.to, '96891234567');
  assert.strictEqual(payload.template.name, 'lavish_gift');
  const [body, button] = payload.template.components;
  assert.deepStrictEqual(body.parameters.map((p) => p.text), ['Sara', 'someone special', 'line 1 line 2']);
  assert.strictEqual(button.parameters[0].text, 'abc');
});
