// Security checks added in server 1.9.0.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-sec-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
delete process.env.SEED_DEMO_DATA;

const db = require('../src/db');
const { createApp } = require('../src/index');
const { signToken } = require('../src/middleware/auth');

let server;
let base;
const tokens = {};
const uploadsDir = path.join(__dirname, '..', 'uploads');
const created = [];

function addUser(id, email, role, vendorId = null) {
  db.run('INSERT INTO users (id, email, password_hash, role, vendor_id, created_at) VALUES (?, ?, ?, ?, ?, ?)', [
    id, email, 'x', role, vendorId, new Date().toISOString(),
  ]);
  return signToken({ id, role, vendor_id: vendorId });
}

before(async () => {
  await db.ready;
  db.run("INSERT INTO vendors (id, name, description, tags) VALUES ('v-s', 'Store S', '', '[]')");
  tokens.vendor = addUser('u-sv', 'sv@test.dev', 'vendor', 'v-s');
  tokens.victim = addUser('u-victim', 'victim@test.dev', 'customer');
  tokens.attacker = addUser('u-att', 'att@test.dev', 'customer');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  created.forEach((f) => fs.rmSync(path.join(uploadsDir, f), { force: true }));
});

test('uploads are saved with an image extension, never the name the client sent', async () => {
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from('<html><script>alert(1)</script></html>'),
  ]);
  const form = new FormData();
  form.append('file', new Blob([png], { type: 'image/png' }), 'evil.html');
  const res = await fetch(`${base}/api/upload`, {
    method: 'POST', headers: { Authorization: `Bearer ${tokens.vendor}` }, body: form,
  });
  assert.strictEqual(res.status, 201);
  const { file } = await res.json();
  created.push(file.filename);
  assert.match(file.filename, /\.png$/);
  const served = await fetch(`${base}${file.path}`);
  assert.match(served.headers.get('content-security-policy') || '', /sandbox/);
  assert.strictEqual(served.headers.get('x-content-type-options'), 'nosniff');
});

test('orders are only matched by account, never by a typed email (1.23.0)', async () => {
  db.run(`INSERT INTO orders (id, user_id, customer_email, total, status, payment_status, created_at)
          VALUES ('o-att', 'u-att', 'victim@test.dev', 5, 'pending', 'pending', ?)`, [new Date().toISOString()]);
  db.run(`INSERT INTO orders (id, user_id, customer_email, total, status, payment_status, created_at)
          VALUES ('o-guest', NULL, 'victim@test.dev', 7, 'pending', 'pending', ?)`, [new Date().toISOString()]);
  const list = await (await fetch(`${base}/api/orders`, { headers: { Authorization: `Bearer ${tokens.victim}` } })).json();
  const ids = list.orders.map((o) => o.id);
  // A guest order with your email is not yours: emails are not verified.
  assert.ok(!ids.includes('o-guest'));
  assert.ok(!ids.includes('o-att'));
  const one = await (await fetch(`${base}/api/orders/o-att`, { headers: { Authorization: `Bearer ${tokens.victim}` } })).json();
  assert.strictEqual(one.order.items, undefined); // status only
});

test('promo code guessing is rate limited and a fake X-Forwarded-For does not reset it', async () => {
  // nginx appends the real address to whatever the caller sent:
  // "fake, real". Only the last one (added by nginx) counts.
  let last;
  for (let i = 0; i < 25; i += 1) {
    last = await fetch(`${base}/api/coupons/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `9.9.9.${i}, 5.5.5.5` },
      body: JSON.stringify({ code: `GUESS${i}`, total: 10 }),
    });
  }
  assert.strictEqual(last.status, 429);
});

test('security headers are sent', async () => {
  const res = await fetch(`${base}/health`);
  assert.match(res.headers.get('strict-transport-security') || '', /max-age=/);
  assert.strictEqual(res.headers.get('x-frame-options'), 'DENY');
});
