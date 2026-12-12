// Server 1.23.0: hidden admin door, admin email code, sign-ins that end,
// stronger passwords, sign out everywhere.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-sec123-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
process.env.ADMIN_DOOR = 'secret-door-123';
delete process.env.SEED_DEMO_DATA;

const db = require('../src/db');
const email = require('../src/services/email');
const { createApp } = require('../src/index');

let server;
let base;
const sentCodes = [];
let emailOn = false;

function addUser(id, mail, role, password, vendorId = null) {
  db.run('INSERT INTO users (id, email, password_hash, role, vendor_id, created_at) VALUES (?, ?, ?, ?, ?, ?)', [
    id, mail, bcrypt.hashSync(password, 4), role, vendorId, new Date().toISOString(),
  ]);
}

async function call(method, url, body, headers = {}) {
  const res = await fetch(`${base}${url}`, {
    method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

before(async () => {
  await db.ready;
  email.emailEnabled = () => emailOn;
  email.sendAdminLoginCode = async ({ to, code }) => { sentCodes.push({ to, code }); return true; };
  db.run("INSERT INTO vendors (id, name, description, tags) VALUES ('v-x', 'Store X', '', '[]')");
  addUser('u-admin', 'boss@test.dev', 'admin', 'admin-pass-123');
  addUser('u-store', 'shop@test.dev', 'vendor', 'store-pass-123', 'v-x');
  addUser('u-cust', 'cust@test.dev', 'customer', 'cust-pass-1');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

const DOOR = { 'X-Lavish-Door': 'secret-door-123' };

test('admins can only sign in through the hidden admin door', async () => {
  const outside = await call('POST', '/api/auth/login', { email: 'boss@test.dev', password: 'admin-pass-123' });
  assert.strictEqual(outside.status, 401);
  assert.strictEqual(outside.body.error, 'Invalid credentials');
  const wrongDoor = await call('POST', '/api/auth/login', { email: 'boss@test.dev', password: 'admin-pass-123' }, { 'X-Lavish-Door': 'guess' });
  assert.strictEqual(wrongDoor.status, 401);
  const inside = await call('POST', '/api/auth/login', { email: 'boss@test.dev', password: 'admin-pass-123' }, DOOR);
  assert.strictEqual(inside.status, 200);
  assert.ok(inside.body.token);
  // Stores still sign in without the door.
  const store = await call('POST', '/api/auth/login', { email: 'shop@test.dev', password: 'store-pass-123' });
  assert.strictEqual(store.status, 200);
});

test('admin and store sign-ins end; customers stay signed in', async () => {
  const admin = await call('POST', '/api/auth/login', { email: 'boss@test.dev', password: 'admin-pass-123' }, DOOR);
  const a = jwt.decode(admin.body.token);
  assert.ok(a.exp - a.iat <= 12 * 3600);
  const store = await call('POST', '/api/auth/login', { email: 'shop@test.dev', password: 'store-pass-123' });
  const s = jwt.decode(store.body.token);
  assert.ok(s.exp - s.iat <= 14 * 86400);
  const cust = await call('POST', '/api/auth/login', { email: 'cust@test.dev', password: 'cust-pass-1' });
  assert.strictEqual(jwt.decode(cust.body.token).exp, undefined);
});

test('old dashboard tokens without an end date are refused once', async () => {
  const old = jwt.sign({ sub: 'u-store', role: 'vendor', vendorId: 'v-x' }, 'test-secret');
  const me = await call('GET', '/api/auth/me', null, { Authorization: `Bearer ${old}` });
  assert.strictEqual(me.status, 401);
  assert.strictEqual(me.body.code, 'SESSION_ENDED');
  const oldCustomer = jwt.sign({ sub: 'u-cust', role: 'customer' }, 'test-secret');
  assert.strictEqual((await call('GET', '/api/auth/me', null, { Authorization: `Bearer ${oldCustomer}` })).status, 200);
});

test('admin email code: needed after the password, wrong codes run out', async () => {
  emailOn = true;
  try {
    const step1 = await call('POST', '/api/auth/login', { email: 'boss@test.dev', password: 'admin-pass-123' }, DOOR);
    assert.strictEqual(step1.status, 200);
    assert.strictEqual(step1.body.needsCode, true);
    assert.strictEqual(step1.body.token, undefined);
    assert.strictEqual(step1.body.sentTo, 'bo***@test.dev');
    const { code } = sentCodes.at(-1);
    const wrong = await call('POST', '/api/auth/login/code', { challenge: step1.body.challenge, code: '000000' === code ? '111111' : '000000' }, DOOR);
    assert.strictEqual(wrong.status, 401);
    const noDoor = await call('POST', '/api/auth/login/code', { challenge: step1.body.challenge, code });
    assert.strictEqual(noDoor.status, 401);
    const ok = await call('POST', '/api/auth/login/code', { challenge: step1.body.challenge, code }, DOOR);
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(ok.body.role, 'admin');
    // A code works only once.
    const again = await call('POST', '/api/auth/login/code', { challenge: step1.body.challenge, code }, DOOR);
    assert.strictEqual(again.status, 401);

    const step2 = await call('POST', '/api/auth/login', { email: 'boss@test.dev', password: 'admin-pass-123' }, DOOR);
    for (let i = 0; i < 5; i += 1) {
      await call('POST', '/api/auth/login/code', { challenge: step2.body.challenge, code: 'nope' }, DOOR);
    }
    const right = sentCodes.at(-1).code;
    const late = await call('POST', '/api/auth/login/code', { challenge: step2.body.challenge, code: right }, DOOR);
    assert.strictEqual(late.status, 401);
    assert.strictEqual(late.body.code, 'CODE_EXPIRED');
  } finally {
    emailOn = false;
  }
});

test('stronger passwords: 8 for customers, 10 for stores and admins', async () => {
  const short = await call('POST', '/api/auth/register', { email: 'new@test.dev', password: 'abc1234' });
  assert.strictEqual(short.status, 400);
  const ok = await call('POST', '/api/auth/register', { email: 'new@test.dev', password: 'abcd1234' });
  assert.strictEqual(ok.status, 201);
  const store = await call('POST', '/api/auth/login', { email: 'shop@test.dev', password: 'store-pass-123' });
  const weak = await call('POST', '/api/auth/change-password', { currentPassword: 'store-pass-123', newPassword: 'short-pw1' },
    { Authorization: `Bearer ${store.body.token}` });
  assert.strictEqual(weak.status, 400);
});

test('changing the password signs out every other device', async () => {
  const one = await call('POST', '/api/auth/login', { email: 'cust@test.dev', password: 'cust-pass-1' });
  const two = await call('POST', '/api/auth/login', { email: 'cust@test.dev', password: 'cust-pass-1' });
  const changed = await call('POST', '/api/auth/change-password', { currentPassword: 'cust-pass-1', newPassword: 'cust-pass-2' },
    { Authorization: `Bearer ${one.body.token}` });
  assert.strictEqual(changed.status, 200);
  assert.ok(changed.body.token);
  assert.strictEqual((await call('GET', '/api/auth/me', null, { Authorization: `Bearer ${two.body.token}` })).status, 401);
  assert.strictEqual((await call('GET', '/api/auth/me', null, { Authorization: `Bearer ${changed.body.token}` })).status, 200);
});

test('unknown email and wrong password get the same answer', async () => {
  const a = await call('POST', '/api/auth/login', { email: 'nobody@test.dev', password: 'whatever-123' });
  const b = await call('POST', '/api/auth/login', { email: 'cust@test.dev', password: 'whatever-123' });
  assert.strictEqual(a.status, 401);
  assert.deepStrictEqual(a.body, b.body);
});
