// 1.17.0: the same order messages the app shows also go to the customer's WhatsApp.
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
  const mine = sent.filter((m) => m.body.to === '96891234567');
  assert.strictEqual(mine.length, 1);
  const msg = mine[0];
  assert.match(msg.url, /\/1234567890\/messages$/);
  assert.strictEqual(msg.auth, 'Bearer test-token');
  assert.strictEqual(msg.body.template.name, 'lavish_order_update');
  assert.strictEqual(msg.body.template.language.code, 'en');
  const [title, body] = msg.body.template.components[0].parameters.map((p) => p.text);
  assert.strictEqual(title, 'Order placed');
  assert.match(body, /Your order #ORDER-GU/);
  const row = db.get("SELECT * FROM whatsapp_messages WHERE dedupe_key = 'order-placed:order-guest-1'");
  assert.strictEqual(row.status, 'sent');
  assert.strictEqual(row.meta_id, 'wamid.1');
});

test('order steps follow the app language of the customer (Arabic) and each step is sent', async () => {
  const order = db.get("SELECT * FROM orders WHERE id = 'order-ar-1'");
  await notify.orderStepChanged(db, { order, vendorId: 'v-a', status: 'shipped' });
  await notify.orderStepChanged(db, { order, vendorId: 'v-a', status: 'delivered' });
  const mine = sent.filter((m) => m.body.to === '96891112222');
  assert.strictEqual(mine.length, 2);
  assert.strictEqual(mine[0].body.template.language.code, 'ar');
  assert.strictEqual(mine[0].body.template.components[0].parameters[0].text, 'طلبك في الطريق إليك');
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
  const [title, body] = mine[0].body.template.components[0].parameters.map((p) => p.text);
  assert.match(title, /^New order #/);
  assert.match(body, /Dress/);
  const row = db.get("SELECT * FROM whatsapp_messages WHERE to_phone = '+96895556666' OR to_phone = '96895556666'");
  assert.ok(row && row.order_id === 'order-vb');
});
