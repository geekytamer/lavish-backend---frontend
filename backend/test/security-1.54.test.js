// 1.54.0: more sign-in limits, order limits, unpaid orders give stock back,
// and a settled problem's chat is deleted.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-153-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
delete process.env.SEED_DEMO_DATA;

const bcrypt = require('bcryptjs');
const db = require('../src/db');
const { createApp } = require('../src/index');
const { signToken } = require('../src/middleware/auth');
const authRoutes = require('../src/routes/auth');
const orderRoutes = require('../src/routes/orders');
const paymentRoutes = require('../src/routes/payments');
const problemRoutes = require('../src/routes/problems');
const thawani = require('../src/services/thawani');

let server;
let base;
const admin = signToken({ id: 'u-admin', role: 'admin' });
const vendor = signToken({ id: 'u-v', role: 'vendor', vendor_id: 'v-a' });
const customer = signToken({ id: 'u-c', role: 'customer' });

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
  const hash = bcrypt.hashSync('right-password', 4);
  [['u-admin', 'admin', null], ['u-v', 'vendor', 'v-a'], ['u-c', 'customer', null]].forEach(([id, role, vid]) => db.run(
    'INSERT INTO users (id, email, password_hash, role, vendor_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [id, `${id}@t.dev`, hash, role, vid, now],
  ));
  db.run("INSERT INTO app_settings (key, value) VALUES ('commission_rate', '10')");
  db.run("INSERT INTO vendors (id, name, description, tags, status) VALUES ('v-a', 'Store A', '', '[]', 'active')");
  db.run("INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity) VALUES ('p-a', 'v-a', 'Dress', 10, '[]', '[]', 10)");
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(() => {
  if (server) server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('wrong passwords are counted per account from any network, and per network for any account', async () => {
  const { accountFailLimiter, networkFailLimiter, loginLimiter } = authRoutes._limiters;
  // 30 wrong tries on one account (as if from many phones) stop that account for a while.
  for (let i = 0; i < 30; i += 1) accountFailLimiter.hit('u-c@t.dev');
  const blocked = await call('POST', '/auth/login', null, { email: 'u-c@t.dev', password: 'right-password' });
  assert.strictEqual(blocked.status, 429);
  assert.strictEqual(blocked.body.code, 'TOO_MANY_TRIES');
  accountFailLimiter.reset('u-c@t.dev');
  loginLimiter.reset('127.0.0.1:u-c@t.dev');
  loginLimiter.reset('::ffff:127.0.0.1:u-c@t.dev');
  const ok = await call('POST', '/auth/login', null, { email: 'u-c@t.dev', password: 'right-password' });
  assert.strictEqual(ok.status, 200);

  // Many different emails from one network: stopped after 100 wrong tries.
  for (let i = 0; i < 100; i += 1) {
    const r = await call('POST', '/auth/login', null, { email: `nobody${i}@t.dev`, password: 'wrong' });
    assert.strictEqual(r.status, 401);
  }
  const next = await call('POST', '/auth/login', null, { email: 'other@t.dev', password: 'wrong' });
  assert.strictEqual(next.status, 429);
  ['127.0.0.1', '::ffff:127.0.0.1', '::1'].forEach((ip) => networkFailLimiter.reset(ip));
});

test('changing the password: at most 10 tries in 15 minutes', async () => {
  for (let i = 0; i < 10; i += 1) {
    const r = await call('POST', '/auth/change-password', customer, { currentPassword: 'wrong', newPassword: 'new-password-1' });
    assert.strictEqual(r.status, 400);
  }
  const r = await call('POST', '/auth/change-password', customer, { currentPassword: 'right-password', newPassword: 'new-password-1' });
  assert.strictEqual(r.status, 429);
});

test('one account cannot place orders without end (stock would be held)', async () => {
  const { orderAccountLimiter } = orderRoutes._limiters;
  for (let i = 0; i < 15; i += 1) orderAccountLimiter.hit('u-c');
  const r = await call('POST', '/orders', customer, { items: [{ productId: 'p-a', quantity: 1 }], shippingAddress: 'Muscat' });
  assert.strictEqual(r.status, 429);
  assert.strictEqual(r.body.code, 'TOO_MANY_ORDERS');
  orderAccountLimiter.reset('u-c');
});

test('unpaid orders give their pieces back; paid ones are kept', async () => {
  const stock = () => db.get("SELECT stock_quantity AS n FROM products WHERE id = 'p-a'").n;
  const start = stock();
  for (const id of ['o-left', 'o-page', 'o-paid', 'o-new']) {
    const r = await call('POST', '/orders', customer, { id, items: [{ productId: 'p-a', quantity: 1 }], shippingAddress: 'Muscat' });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  }
  assert.strictEqual(stock(), start - 4);
  const hoursAgo = (h) => new Date(Date.now() - h * 3600000).toISOString();
  // Never opened the payment page, 3 hours ago.
  db.run("UPDATE orders SET created_at = ? WHERE id = 'o-left'", [hoursAgo(3)]);
  // Opened it 2 days ago and left; and one that was paid on Thawani.
  db.run("UPDATE orders SET created_at = ?, session_id = 's-page', payment_status = 'pending' WHERE id = 'o-page'", [hoursAgo(48)]);
  db.run("UPDATE orders SET created_at = ?, session_id = 's-paid', payment_status = 'pending' WHERE id = 'o-paid'", [hoursAgo(48)]);
  const total = (id) => Math.round(db.get('SELECT total FROM orders WHERE id = ?', [id]).total * 1000);
  const real = thawani.getSession;
  thawani.getSession = async (sid) => ({
    status: 200,
    body: { data: sid === 's-paid'
      ? { session_id: sid, client_reference_id: 'opaid', payment_status: 'paid', total_amount: total('o-paid') }
      : { session_id: sid, client_reference_id: 'opage', payment_status: 'unpaid' } },
  });
  try {
    const n = await paymentRoutes.releaseAbandoned(db);
    assert.strictEqual(n, 2);
  } finally {
    thawani.getSession = real;
  }
  const st = (id) => db.get('SELECT payment_status FROM orders WHERE id = ?', [id]).payment_status;
  assert.strictEqual(st('o-left'), 'cancelled');
  assert.strictEqual(st('o-page'), 'cancelled');
  assert.strictEqual(st('o-paid'), 'paid');
  assert.strictEqual(st('o-new'), 'initiated'); // just placed: still held
  assert.strictEqual(stock(), start - 2);

  // Paid after all (an old payment page): the pieces are taken again.
  const { markPaid } = paymentRoutes._internal;
  markPaid(db, db.get("SELECT * FROM orders WHERE id = 'o-page'"), 's-page');
  assert.strictEqual(stock(), start - 3);
});

async function problemWithChat(orderId) {
  const r = await call('POST', '/orders', customer, { id: orderId, items: [{ productId: 'p-a', quantity: 1 }], shippingAddress: 'Muscat' });
  assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  db.run("UPDATE orders SET payment_status = 'paid', paid_at = ? WHERE id = ?", [new Date().toISOString(), orderId]);
  const item = db.get('SELECT id FROM order_items WHERE order_id = ?', [orderId]);
  // A photo the customer uploaded.
  const name = `${Date.now()}-${orderId}.jpg`;
  const file = path.join(__dirname, '..', 'uploads', name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from([0xff, 0xd8, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
  db.run('INSERT INTO uploads (path, user_id, role, created_at) VALUES (?, ?, ?, ?)', [`/uploads/${name}`, 'u-c', 'customer', new Date().toISOString()]);
  const rep = await call('POST', '/problems', customer, {
    orderId, itemId: item.id, reason: 'not_arrived', wants: 'refund', details: 'My home address is ...', photos: [`/uploads/${name}`],
  });
  assert.strictEqual(rep.status, 201, JSON.stringify(rep.body));
  const id = rep.body.problem.id;
  assert.strictEqual((await call('POST', `/problems/${id}/messages`, customer, { text: 'Where is it?' })).status, 201);
  assert.strictEqual((await call('POST', `/problems/${id}/messages`, vendor, { text: 'Sorry, checking' })).status, 201);
  return { id, file };
}

test('both sides agree: the chat is deleted, the decision stays', async () => {
  const { id, file } = await problemWithChat('o-chat1');
  const ans = await call('POST', `/problems/${id}/answer`, vendor, { action: 'replacement', message: 'We send a new one' });
  assert.strictEqual(ans.status, 200);
  const acc = await call('POST', `/problems/${id}/accept`, customer);
  assert.strictEqual(acc.status, 200);
  const p = acc.body.problem;
  assert.strictEqual(p.status, 'resolved');
  assert.strictEqual(p.outcome, 'replacement');
  assert.ok(p.chatDeletedAt);
  assert.strictEqual(p.details, '');
  assert.deepStrictEqual(p.photos, []);
  assert.strictEqual(p.chat.filter((m) => m.kind === 'message').length, 0);
  assert.strictEqual(p.canMessage, false);
  assert.strictEqual(db.get('SELECT COUNT(*) AS n FROM problem_messages WHERE problem_id = ?', [id]).n, 0);
  assert.strictEqual(fs.existsSync(file), false, 'customer photo removed');
  // Admin still sees what was decided.
  const seen = await call('GET', `/problems/${id}`, admin);
  assert.strictEqual(seen.body.problem.storeAnswer.action, 'replacement');
  assert.strictEqual((await call('POST', `/problems/${id}/messages`, admin, { text: 'hi' })).status, 400);
});

test('agreed refund: chat kept until the refund is marked sent', async () => {
  const { id } = await problemWithChat('o-chat2');
  await call('POST', `/problems/${id}/answer`, vendor, { action: 'refund', amount: 1 });
  const acc = await call('POST', `/problems/${id}/accept`, customer);
  assert.strictEqual(acc.body.problem.chatDeletedAt, null);
  const sent = await call('POST', `/problems/${id}/refund-sent`, admin, { reference: 'T-1' });
  assert.strictEqual(sent.status, 200);
  assert.ok(sent.body.problem.chatDeletedAt);
  assert.strictEqual(sent.body.problem.refund.reference, 'T-1');
  assert.strictEqual(sent.body.problem.refund.amount, 1);
});

test('Lavish decided: chat kept 90 days for disputes, then deleted', async () => {
  const { id } = await problemWithChat('o-chat3');
  const d = await call('POST', `/problems/${id}/decide`, admin, { outcome: 'rejected', note: 'Delivered, photo on file' });
  assert.strictEqual(d.status, 200);
  assert.strictEqual(d.body.problem.chatDeletedAt, null);
  assert.strictEqual(problemRoutes.clearSettledChats(db), 0);
  db.run('UPDATE order_problems SET closed_at = ? WHERE id = ?', [new Date(Date.now() - 91 * 86400000).toISOString(), id]);
  assert.strictEqual(problemRoutes.clearSettledChats(db), 1);
  const after90 = await call('GET', `/problems/${id}`, admin);
  assert.ok(after90.body.problem.chatDeletedAt);
  assert.strictEqual(after90.body.problem.adminNote, 'Delivered, photo on file');
});

test('withdrawn by the customer: chat deleted at once', async () => {
  const { id } = await problemWithChat('o-chat4');
  const w = await call('POST', `/problems/${id}/withdraw`, customer);
  assert.ok(w.body.problem.chatDeletedAt);
});

test('uploads: a real photo is saved and remembered; a fake one and a too-big one are refused', async () => {
  const send = async (bytes, type, name) => {
    const form = new FormData();
    form.append('file', new Blob([bytes], { type }), name);
    const res = await fetch(`${base}/upload`, { method: 'POST', headers: { Authorization: `Bearer ${customer}` }, body: form });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
  const ok = await send(jpeg, 'image/jpeg', 'photo.html');
  assert.strictEqual(ok.status, 201, JSON.stringify(ok.body));
  assert.match(ok.body.file.path, /^\/uploads\/[\w.-]+\.jpg$/);
  assert.strictEqual(db.get('SELECT role FROM uploads WHERE path = ?', [ok.body.file.path]).role, 'customer');
  fs.rmSync(path.join(__dirname, '..', ok.body.file.path), { force: true });

  const fake = await send(Buffer.from('<script>alert(1)</script>'.padEnd(64)), 'image/jpeg', 'x.jpg');
  assert.strictEqual(fake.status, 400);
  const big = await send(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(5 * 1024 * 1024 + 10)]), 'image/jpeg', 'big.jpg');
  assert.strictEqual(big.status, 400);
  const nobody = await fetch(`${base}/upload`, { method: 'POST' });
  assert.strictEqual(nobody.status, 401);
});

test('1.55.0: the public store list never shows a store\'s plan, card or payment ids', async () => {
  db.run("UPDATE vendors SET thawani_customer_id = 'cus_secret', card_id = 'card_secret', card_label = 'Visa 4242', plan_until = '2027-01-01', services = '{\"delivery\":true}', fee_overrides = '{\"commission\":5}' WHERE id = 'v-a'");
  const hidden = ['thawani_customer_id', 'card_id', 'card_label', 'plan_until', 'services', 'fee_overrides', 'fees_until', 'renew_months', 'cancel_at_end', 'cancelled_at'];
  for (const token of [null, customer]) {
    const list = await call('GET', '/vendors', token);
    const one = await call('GET', '/vendors/v-a', token);
    for (const v of [list.body.vendors.find((x) => x.id === 'v-a'), one.body.vendor]) {
      hidden.forEach((k) => assert.ok(!(k in v), `${k} must not be public`));
      assert.strictEqual(v.fulfillment.deliveredBy, 'lavish'); // still worked out from services
    }
  }
  const own = await call('GET', '/vendors/v-a', vendor);
  assert.strictEqual(own.body.vendor.card_label, 'Visa 4242');
  assert.ok(!('thawani_customer_id' in own.body.vendor) && !('card_id' in own.body.vendor));
});
