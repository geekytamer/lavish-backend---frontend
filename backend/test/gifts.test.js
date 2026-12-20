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
  db.run(`INSERT INTO products (id, vendor_id, name, price, sizes, colors, color_swatches, sold_out_sizes, stock_quantity)
          VALUES ('p-dress', 'v-a', 'Silk Dress', 25, '["S","M","L"]', '["Rose","Navy"]', '[{"name":"Rose","hex":"#E8A0B4"}]', '["L"]', 10)`);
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

// 1.33.0: the receiver picks size and colour from the gift link.
test('receiver picks: stores wait, the page asks, the pick is checked and saved once', async () => {
  const created = await call('POST', '/orders', buyer, {
    id: 'g-pick', items: [{ productId: 'p-dress', quantity: 1 }], shippingAddress: 'Al Khuwair, Muscat',
    gift: { recipientName: 'Sara', recipientPhone: '9123 4567', recipientChooses: true },
  });
  assert.strictEqual(created.status, 201);
  assert.strictEqual(created.body.order.gift.recipientChooses, true);
  const { token } = created.body.order.gift;

  // Nothing to choose (no sizes/colours, or already picked): a normal gift.
  const plain = await call('POST', '/orders', buyer, order('g-pick-plain', { recipientName: 'Sara', recipientPhone: '91234567', recipientChooses: true }));
  assert.strictEqual(plain.body.order.gift.recipientChooses, false);

  db.run("UPDATE orders SET payment_status = 'paid', status = 'paid', paid_at = ? WHERE id = 'g-pick'", [new Date().toISOString()]);
  await notify.orderPaid(db, 'g-pick');
  const storeNotes = () => db.all("SELECT * FROM notifications WHERE audience = 'vendor' AND dedupe_key LIKE 'new-order:g-pick:%'");
  assert.strictEqual(storeNotes().length, 0, 'the store is not told yet');
  const blocked = await call('PATCH', '/orders/g-pick/status', vendorA, { status: 'processing' });
  assert.strictEqual(blocked.status, 400);
  assert.strictEqual(blocked.body.code, 'GIFT_WAITING_FOR_CHOICE');
  assert.strictEqual((await call('GET', '/orders/g-pick', vendorA)).body.order.gift.waitingForChoice, true);

  const gift = (await call('GET', `/gifts/${token}`)).body.gift;
  assert.strictEqual(gift.needsChoice, true);
  assert.strictEqual(gift.items[0].price, undefined);
  assert.deepStrictEqual(gift.items[0].choose.sizes, [
    { name: 'S', available: true }, { name: 'M', available: true }, { name: 'L', available: false },
  ]);
  assert.deepStrictEqual(gift.items[0].choose.colors, [{ name: 'Rose', hex: '#E8A0B4' }, { name: 'Navy', hex: null }]);

  const html = await (await fetch(`${origin}/gift/${token}`)).text();
  assert.match(html, /Choose your size and colour/);
  assert.match(html, /name="size_\d+" value="L" required disabled/);
  assert.ok(!/25\.000|OMR/.test(html), 'no price on the page');

  const id = gift.items[0].id;
  const soldOut = await call('POST', `/gifts/${token}/choose`, null, { items: [{ id, size: 'L', color: 'Rose' }] });
  assert.strictEqual(soldOut.status, 400);
  assert.strictEqual(soldOut.body.code, 'GIFT_CHOICE_SOLD_OUT');
  const missing = await call('POST', `/gifts/${token}/choose`, null, { items: [{ id, size: 'M' }] });
  assert.strictEqual(missing.body.code, 'GIFT_CHOICE_MISSING');

  // The web page form (no app needed).
  const form = await fetch(`${origin}/gift/${token}/choose`, {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `size_${id}=M&color_${id}=Navy`,
  });
  assert.strictEqual(form.status, 303);
  assert.match(form.headers.get('location'), /chosen=1/);
  const line = db.get("SELECT size, color FROM order_items WHERE order_id = 'g-pick'");
  assert.deepStrictEqual({ ...line }, { size: 'M', color: 'Navy' });
  assert.strictEqual(storeNotes().length, 1, 'now the store is told');
  const buyerNote = db.get("SELECT * FROM notifications WHERE dedupe_key = 'gift-chosen:g-pick'");
  assert.ok(buyerNote);

  const again = await call('POST', `/gifts/${token}/choose`, null, { items: [{ id, size: 'S', color: 'Rose' }] });
  assert.strictEqual(again.body.code, 'GIFT_CHOICE_DONE');
  assert.strictEqual((await call('GET', `/gifts/${token}`)).body.gift.needsChoice, false);
  assert.strictEqual((await call('PATCH', '/orders/g-pick/status', vendorA, { status: 'processing' })).status, 200);
});

// 1.33.0: "You received a gift" reaches whoever signs in with that mobile, even later.
test('gift to your own number: you are told too', async () => {
  await call('POST', '/orders', buyer, order('g-self', { recipientName: 'Me', recipientPhone: '+968 9000 0000' }));
  db.run("UPDATE orders SET payment_status = 'paid', status = 'paid', paid_at = ? WHERE id = 'g-self'", [new Date().toISOString()]);
  await notify.orderPaid(db, 'g-self');
  assert.ok(db.get("SELECT id FROM notifications WHERE dedupe_key = 'gift-received:g-self:u-buyer'"));
});

test('added the mobile later, or signed in later: told once', async () => {
  await call('POST', '/orders', buyer, order('g-late', { recipientName: 'Huda', recipientPhone: '9555 1234' }));
  db.run("UPDATE orders SET payment_status = 'paid', status = 'paid', paid_at = ? WHERE id = 'g-late'", [new Date().toISOString()]);
  await notify.orderPaid(db, 'g-late');
  const key = "SELECT COUNT(*) AS n FROM notifications WHERE dedupe_key = 'gift-received:g-late:u-stranger'";
  assert.strictEqual(db.get(key).n, 0);

  const me = await call('PATCH', '/auth/me', stranger, { phone: '9555 1234', name: 'Huda' });
  assert.strictEqual(me.status, 200);
  assert.strictEqual(me.body.user.phone, '9555 1234');
  assert.strictEqual(db.get(key).n, 1);
  // Signing in on another phone later does not repeat it.
  assert.strictEqual((await call('POST', '/notifications/devices', stranger, { token: 'tok-huda', platform: 'ios' })).status, 201);
  assert.strictEqual(db.get(key).n, 1);
  assert.strictEqual((await call('GET', '/gifts/received', stranger)).body.gifts.length, 1);

  // A store login can't use it.
  assert.strictEqual((await call('PATCH', '/auth/me', vendorA, { phone: '9555 1234' })).status, 403);
  assert.strictEqual((await call('PATCH', '/auth/me', stranger, { phone: 'abc' })).status, 400);
});

test('signs in with that mobile already saved: told when the phone registers for push', async () => {
  db.run("INSERT INTO users (id, email, password_hash, role, phone, created_at) VALUES ('u-noor', 'n@t.dev', 'x', 'customer', '+96897771234', ?)", [new Date().toISOString()]);
  await call('POST', '/orders', buyer, order('g-noor', { recipientName: 'Noor', recipientPhone: '97771234' }));
  db.run("DELETE FROM users WHERE id = 'u-noor'"); // not signed up yet when it is paid
  db.run("UPDATE orders SET payment_status = 'paid', status = 'paid', paid_at = ? WHERE id = 'g-noor'", [new Date().toISOString()]);
  await notify.orderPaid(db, 'g-noor');
  db.run("INSERT INTO users (id, email, password_hash, role, phone, created_at) VALUES ('u-noor', 'n@t.dev', 'x', 'customer', '9777 1234', ?)", [new Date().toISOString()]);
  const noor = signToken({ id: 'u-noor', role: 'customer' });
  await call('POST', '/notifications/devices', noor, { token: 'tok-noor', platform: 'android' });
  assert.ok(db.get("SELECT id FROM notifications WHERE dedupe_key = 'gift-received:g-noor:u-noor'"));
});
