// 1.18.0: the same order messages the app shows also go to the customer's WhatsApp.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-wa-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
process.env.WHATSAPP_TOKEN = 'test-token';
process.env.WHATSAPP_PHONE_NUMBER_ID = '1234567890';
delete process.env.SEED_DEMO_DATA;
delete process.env.RESEND_API_KEY;
delete process.env.FIREBASE_SERVICE_ACCOUNT;
delete process.env.FIREBASE_SERVICE_ACCOUNT_FILE;

const db = require('../src/db');
const notify = require('../src/services/notify');

const sent = [];
const realFetch = global.fetch;

before(() => {
  global.fetch = async (url, opts) => {
    if (String(url).startsWith('https://graph.facebook.com/')) {
      sent.push({ url: String(url), body: JSON.parse(opts.body), auth: opts.headers.Authorization });
      return new Response(JSON.stringify({ messages: [{ id: `wamid.${sent.length}` }] }), { status: 200 });
    }
    return realFetch(url, opts);
  };
  const now = new Date().toISOString();
  db.run("INSERT INTO vendors (id, name, description, tags, status) VALUES ('v-a', 'Store A', '', '[]', 'active')");
  db.run("INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity) VALUES ('p-a', 'v-a', 'Abaya', 10, '[]', '[]', 50)");
  db.run("INSERT INTO users (id, email, password_hash, role, name, phone, created_at) VALUES ('u-ar', 'ar@t.dev', 'x', 'customer', 'Huda', '9111 2222', ?)", [now]);
  db.run("INSERT INTO device_tokens (token, user_id, platform, lang, updated_at) VALUES ('tok-1', 'u-ar', 'android', 'ar', ?)", [now]);
  const addOrder = (id, phone, userId) => {
    db.run(`INSERT INTO orders (id, customer_email, customer_phone, shipping_address, total, payment_status, status, created_at, user_id)
            VALUES (?, ?, ?, 'Muscat', 10.5, 'paid', 'paid', ?, ?)`, [id, `${id}@t.dev`, phone, now, userId]);
    db.run(`INSERT INTO order_items (order_id, product_id, vendor_id, quantity, line_total, status)
            VALUES (?, 'p-a', 'v-a', 1, 10, 'paid')`, [id]);
  };
  addOrder('order-guest-1', '9123 4567', null);
  addOrder('order-ar-1', '+968 9111 2222', 'u-ar');
  addOrder('order-nophone', '', null);
});

after(() => {
  global.fetch = realFetch;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('a paid guest order gets the "Order placed" message on WhatsApp, once', async () => {
  await notify.orderPaid(db, 'order-guest-1');
  await notify.orderPaid(db, 'order-guest-1'); // payment reported twice
  const mine = sent.filter((m) => m.body.to === '96891234567' && m.body.template.name === 'lavish_order_info');
  assert.strictEqual(mine.length, 1);
  const msg = mine[0];
  assert.match(msg.url, /\/1234567890\/messages$/);
  assert.strictEqual(msg.auth, 'Bearer test-token');
  assert.strictEqual(msg.body.template.name, 'lavish_order_info');
  // 1.44.0: "See my order" button: /open/order/<id> opens the app on the order.
  const button = msg.body.template.components.find((c) => c.type === 'button');
  assert.deepStrictEqual(button.parameters, [{ type: 'text', text: 'order-guest-1' }]);
  assert.strictEqual(msg.body.template.language.code, 'en');
  // 1.47.0: {{1}} the order number, {{2}} status, {{3}} text (Utility template).
  const [ref, title, body] = msg.body.template.components[0].parameters.map((p) => p.text);
  assert.strictEqual(ref, '#ORDER-GU');
  assert.strictEqual(title, 'Order placed');
  assert.match(body, /Your order #ORDER-GU/);
  assert.match(body, /Report it in the Lavish Look app/); // 1.44.0: complaints go through the app
  const row = db.get("SELECT * FROM whatsapp_messages WHERE dedupe_key = 'order-placed:order-guest-1'");
  assert.strictEqual(row.status, 'sent');
  assert.strictEqual(row.meta_id, 'wamid.1');
});

test('order steps follow the app language of the customer (Arabic) and each step is sent', async () => {
  const order = db.get("SELECT * FROM orders WHERE id = 'order-ar-1'");
  await notify.orderStepChanged(db, { order, vendorId: 'v-a', status: 'shipped' });
  await notify.orderStepChanged(db, { order, vendorId: 'v-a', status: 'delivered' });
  await new Promise((r) => setTimeout(r, 20));
  const mine = sent.filter((m) => m.body.to === '96891112222' && m.body.template.name === 'lavish_order_info');
  assert.strictEqual(mine.length, 2);
  assert.strictEqual(mine[0].body.template.language.code, 'ar');
  assert.strictEqual(mine[0].body.template.components[0].parameters[1].text, 'طلبك في الطريق إليك');
  // The app inbox got the same words.
  const inbox = db.all("SELECT title_ar FROM notifications WHERE user_id = 'u-ar' ORDER BY created_at");
  assert.ok(inbox.some((n) => n.title_ar === 'طلبك في الطريق إليك'));
});

test('no message without a valid mobile number, and none when updates are turned off', async () => {
  const before = sent.length;
  await notify.orderPaid(db, 'order-nophone');
  assert.strictEqual(sent.length, before);
  const config = require('../src/config');
  config.whatsappOrderUpdates = false;
  const order = db.get("SELECT * FROM orders WHERE id = 'order-guest-1'");
  await notify.orderStepChanged(db, { order, vendorId: null, status: 'processing' });
  assert.strictEqual(sent.length, before);
  config.whatsappOrderUpdates = true;
});

test('a failed send is kept with Meta\'s reason and never breaks the order', async () => {
  const ok = global.fetch;
  global.fetch = async () => new Response(JSON.stringify({ error: { message: 'Template name does not exist in the translation' } }), { status: 404 });
  const order = db.get("SELECT * FROM orders WHERE id = 'order-guest-1'");
  await notify.orderStepChanged(db, { order, vendorId: null, status: 'cancelled' });
  global.fetch = ok;
  const row = db.get("SELECT * FROM whatsapp_messages WHERE dedupe_key = 'order-cancelled:order-guest-1:all'");
  assert.strictEqual(row.status, 'failed');
  assert.match(row.error, /Template name/);
});

test('360dialog: same message, sent to 360dialog with its API key (coexistence)', () => {
  const config = require('../src/config');
  const wa = require('../src/services/whatsapp');
  const before = { p: config.whatsappProvider, id: config.whatsappPhoneNumberId };
  try {
    assert.match(wa.endpoint().url, /^https:\/\/graph\.facebook\.com\/v\d+\.0\/1234567890\/messages$/);
    config.whatsappProvider = '360dialog';
    config.whatsappPhoneNumberId = '';
    assert.equal(wa.enabled(), true);
    const { url, auth } = wa.endpoint();
    assert.equal(url, 'https://waba-v2.360dialog.io/messages');
    assert.deepEqual(auth, { 'D360-API-KEY': 'test-token' });
  } finally {
    config.whatsappProvider = before.p;
    config.whatsappPhoneNumberId = before.id;
  }
});

test('stores get their notifications on WhatsApp too (new order), once, on the store phone', async () => {
  const now = new Date().toISOString();
  db.run("INSERT INTO vendors (id, name, description, tags, status, phone) VALUES ('v-b', 'Store B', '', '[]', 'active', '9555 6666')");
  db.run("INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity) VALUES ('p-b', 'v-b', 'Dress', 20, '[]', '[]', 5)");
  db.run(`INSERT INTO orders (id, customer_email, customer_phone, shipping_address, total, payment_status, status, created_at)
          VALUES ('order-vb', 'vb@t.dev', '', 'Muscat', 20, 'paid', 'paid', ?)`, [now]);
  db.run("INSERT INTO order_items (order_id, product_id, vendor_id, quantity, line_total, status) VALUES ('order-vb', 'p-b', 'v-b', 1, 20, 'paid')");
  await notify.orderPaid(db, 'order-vb');
  await notify.orderPaid(db, 'order-vb');
  await new Promise((r) => setTimeout(r, 20));
  const mine = sent.filter((m) => m.body.to === '96895556666');
  assert.strictEqual(mine.length, 1);
  // 1.44.0: its own template with the store's PDF, the customer's name and mobile.
  assert.strictEqual(mine[0].body.template.name, 'lavish_store_order');
  const [header, body] = mine[0].body.template.components;
  assert.match(header.parameters[0].document.link, /\/api\/orders\/order-vb\/invoice\.pdf\?store=v-b&key=[0-9a-f]{32}$/);
  const [ref, customer, mobile, items, total] = body.parameters.map((p) => p.text);
  assert.match(ref, /^#ORDER-VB$/);
  assert.strictEqual(customer, 'Customer'); // guest: no account name
  assert.strictEqual(mobile, '-'); // this guest typed no mobile
  assert.strictEqual(items, '1 × Dress');
  assert.strictEqual(total, 'OMR 20.000');
  const row = db.get("SELECT * FROM whatsapp_messages WHERE dedupe_key = 'store-order:order-vb:v-b'");
  assert.ok(row && row.order_id === 'order-vb');
});

// --- 1.44.0 ------------------------------------------------------------------
const wait = () => new Promise((r) => setTimeout(r, 20));

test('1.44.0: the paid order\'s invoice PDF goes to the customer on WhatsApp, once', async () => {
  const inv = sent.filter((m) => m.body.to === '96891234567' && m.body.template.name === 'lavish_order_invoice');
  assert.strictEqual(inv.length, 1); // orderPaid ran twice in the first test
  const [header, body] = inv[0].body.template.components;
  assert.strictEqual(header.type, 'header');
  const { link, filename } = header.parameters[0].document;
  assert.match(link, /\/api\/orders\/order-guest-1\/invoice\.pdf\?key=[0-9a-f]{32}$/);
  assert.strictEqual(filename, 'Lavish-Look-invoice-ORDER-GU.pdf');
  assert.deepStrictEqual(body.parameters.map((p) => p.text), ['#ORDER-GU', 'OMR 10.500']);
});

test('1.44.0: the invoice PDF opens with the WhatsApp key, not without it', async () => {
  const express = require('express');
  const app = express();
  app.locals.db = db;
  app.use('/api/orders', require('../src/routes/orders'));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/orders/order-guest-1/invoice.pdf`;
  try {
    const { invoiceKey } = require('../src/lib/orderInvoice');
    const ok = await realFetch(`${base}?key=${invoiceKey('order-guest-1')}`);
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(ok.headers.get('content-type'), 'application/pdf');
    const pdf = Buffer.from(await ok.arrayBuffer());
    assert.strictEqual(pdf.subarray(0, 5).toString(), '%PDF-');
    assert.strictEqual((await realFetch(`${base}?key=${'0'.repeat(32)}`)).status, 404);
    assert.strictEqual((await realFetch(base)).status, 404);
    // A store's copy opens only with the store's own key, and only for its order.
    const storeKey = invoiceKey('order-guest-1', 'v-a');
    assert.strictEqual((await realFetch(`${base}?store=v-a&key=${storeKey}`)).status, 200);
    assert.strictEqual((await realFetch(`${base}?store=v-a&key=${invoiceKey('order-guest-1')}`)).status, 404);
    assert.strictEqual((await realFetch(`${base}?key=${storeKey}`)).status, 404);
    const other = `http://127.0.0.1:${server.address().port}/api/orders/order-guest-1/invoice.pdf?store=v-b&key=${invoiceKey('order-guest-1', 'v-b')}`;
    assert.strictEqual((await realFetch(other)).status, 404); // v-b has nothing in this order
  } finally {
    server.close();
  }
});

test('1.44.0: a complaint reaches the store on WhatsApp', async () => {
  notify.create(db, {
    audience: 'vendor', vendorId: 'v-b', type: 'problem_new', dedupeKey: 'problem-new:t1',
    title: { en: 'New problem on order #ABC', ar: 'مشكلة جديدة' }, body: { en: 'Damaged', ar: 'تالف' },
  });
  await wait();
  const msg = sent.filter((m) => m.body.to === '96895556666').pop();
  assert.strictEqual(msg.body.template.components[0].parameters[0].text, 'New problem on order #ABC');
});

test('1.44.0: other customer messages (a problem answer) go to the account\'s mobile', async () => {
  const before = sent.length;
  notify.create(db, {
    audience: 'customer', userId: 'u-ar', type: 'problem_answered', dedupeKey: 'problem-answered:t1',
    title: { en: 'The store answered', ar: 'ردّ المتجر' }, body: { en: 'We will refund', ar: 'سنعيد المبلغ' },
  });
  await wait();
  assert.strictEqual(sent.length, before + 1);
  assert.strictEqual(sent[sent.length - 1].body.to, '96891112222');
});

test('1.44.0: a gift receiver is never sent the buyer\'s messages, and gift_received skips WhatsApp', async () => {
  const now = new Date().toISOString();
  db.run("INSERT INTO users (id, email, password_hash, role, name, created_at) VALUES ('u-rcv', 'rcv@t.dev', 'x', 'customer', 'Mona', ?)", [now]);
  const before = sent.length;
  notify.create(db, {
    audience: 'customer', userId: 'u-rcv', type: 'gift_chosen', dedupeKey: 'x:1',
    title: { en: 'Hi' }, body: { en: 'x' }, data: { orderId: 'order-guest-1' },
  });
  notify.create(db, {
    audience: 'customer', userId: 'u-ar', type: 'gift_received', dedupeKey: 'x:2', title: { en: 'A gift' }, body: { en: 'x' },
  });
  await wait();
  assert.strictEqual(sent.length, before); // u-rcv has no mobile; not the buyer's order
});

test('1.44.0: the admin can switch WhatsApp off per message; "New in" is off unless switched on', async () => {
  const texts = require('../src/lib/messageTexts');
  assert.strictEqual(texts.isOn(db, 'order_shipped', 'whatsapp'), true);
  assert.strictEqual(texts.isOn(db, 'store_new_products', 'whatsapp'), false);
  texts.saveCustom(db, { store_new_order: { waOff: true }, store_new_products: { waOn: true } });
  assert.strictEqual(texts.isOn(db, 'store_new_order', 'whatsapp'), false);
  assert.strictEqual(texts.isOn(db, 'store_new_products', 'whatsapp'), true);
  const before = sent.length;
  notify.create(db, {
    audience: 'vendor', vendorId: 'v-b', type: 'new_order', dedupeKey: 'new-order:t9:v-b', title: { en: 'New order' }, body: { en: 'x' },
  });
  await wait();
  assert.strictEqual(sent.length, before);
  texts.saveCustom(db, {});
});

test('1.44.0: admin "Send to many" can also go on WhatsApp (customers with a mobile, stores with a phone)', async () => {
  const before = sent.length;
  const result = await notify.broadcast(db, {
    to: 'everyone', title: { en: 'Eid sale', ar: 'تخفيضات العيد' }, body: { en: '20% off this week', ar: 'خصم 20% هذا الأسبوع' }, viaWhatsapp: true,
  });
  assert.ok(result.whatsapp >= 2);
  await new Promise((r) => setTimeout(r, 250 * (result.whatsapp + 1)));
  const mine = sent.slice(before);
  assert.strictEqual(mine.length, result.whatsapp);
  assert.deepStrictEqual(notify.broadcastProgress(db, result.broadcastId), { sent: result.whatsapp, waiting: 0, failed: 0 });
  assert.ok(mine.every((m) => m.body.template.name === 'lavish_announcement'));
  const huda = mine.find((m) => m.body.to === '96891112222');
  assert.strictEqual(huda.body.template.language.code, 'ar');
  assert.strictEqual(huda.body.template.components[0].parameters[0].text, 'تخفيضات العيد');
  // Without the tick, nothing goes on WhatsApp.
  const again = await notify.broadcast(db, { to: 'customers', title: { en: 'x' }, body: { en: 'y' } });
  assert.strictEqual(again.whatsapp, undefined);
});

test('1.44.0: "Send to many" on WhatsApp never goes over the daily limit; the rest waits for the next day', async () => {
  const config = require('../src/config');
  const before = { limit: config.whatsappDailyLimit };
  const now = new Date().toISOString();
  for (let i = 0; i < 5; i += 1) {
    db.run("INSERT INTO users (id, email, password_hash, role, name, phone, created_at) VALUES (?, ?, 'x', 'customer', 'Q', ?, ?)",
      [`u-q${i}`, `q${i}@t.dev`, `9700 000${i}`, now]);
  }
  const people = db.get("SELECT COUNT(DISTINCT to_phone) AS n FROM whatsapp_messages WHERE status = 'sent'").n;
  config.whatsappDailyLimit = people + 2; // room for 2 more people today
  try {
    const out = await notify.broadcast(db, { to: 'customers', title: { en: 'News' }, body: { en: 'Hello' }, viaWhatsapp: true });
    await new Promise((r) => setTimeout(r, 1200));
    const p = notify.broadcastProgress(db, out.broadcastId);
    assert.ok(p.sent <= 2, `sent ${p.sent}`);
    assert.ok(p.waiting >= out.whatsapp - 2);
    // The next day there is room again.
    const later = await notify.runWhatsappQueue(db, { now: new Date(Date.now() + 25 * 3600000), pauseMs: 0 });
    assert.ok(later > 0);
  } finally {
    config.whatsappDailyLimit = before.limit;
  }
});
