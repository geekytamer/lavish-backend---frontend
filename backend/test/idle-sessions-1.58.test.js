// Server 1.58.0: a store or admin sign-in ends after 2 hours without use.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const bcrypt = require('bcryptjs');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-idle158-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
delete process.env.ADMIN_DOOR;
delete process.env.DASHBOARD_IDLE_MINUTES;
delete process.env.SEED_DEMO_DATA;

const db = require('../src/db');
const email = require('../src/services/email');
const { createApp } = require('../src/index');
const { clearIdleSessions } = require('../src/middleware/auth');

let server;
let base;
const HOUR = 60 * 60000;

function addUser(id, mail, role, password, vendorId = null) {
  db.run('INSERT INTO users (id, email, password_hash, role, vendor_id, created_at) VALUES (?, ?, ?, ?, ?, ?)', [
    id, mail, bcrypt.hashSync(password, 4), role, vendorId, new Date().toISOString(),
  ]);
}

async function call(method, url, body, token, headers = {}) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

const signIn = async (mail, password) => (await call('POST', '/api/auth/login', { email: mail, password })).body;
// Pretend the last thing done with every sign-in of this account was `ms` ago.
const lastUsed = (userId, ms) => db.run('UPDATE dashboard_sessions SET last_seen = ? WHERE user_id = ?', [Date.now() - ms, userId]);

before(async () => {
  await db.ready;
  email.emailEnabled = () => false; // no email = admins sign in without the code step
  db.run("INSERT INTO vendors (id, name, description, tags) VALUES ('v-x', 'Store X', '', '[]')");
  addUser('u-admin', 'boss@test.dev', 'admin', 'admin-pass-123');
  addUser('u-store', 'shop@test.dev', 'vendor', 'store-pass-123', 'v-x');
  addUser('u-cust', 'cust@test.dev', 'customer', 'cust-pass-1');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

test('a store sign-in works while it is used and ends after 2 hours without use', async () => {
  const login = await signIn('shop@test.dev', 'store-pass-123');
  assert.ok(login.token);
  assert.strictEqual(login.idleMinutes, 120);
  assert.strictEqual((await call('GET', '/api/auth/me', null, login.token)).status, 200);

  // 1 hour 59 minutes of nothing: still in, and that request starts the 2 hours again.
  lastUsed('u-store', 2 * HOUR - 60000);
  assert.strictEqual((await call('GET', '/api/auth/me', null, login.token)).status, 200);
  const row = db.get("SELECT last_seen FROM dashboard_sessions WHERE user_id = 'u-store'");
  assert.ok(Date.now() - row.last_seen < 5000);

  // A little over 2 hours of nothing: out, and it stays out.
  lastUsed('u-store', 2 * HOUR + 60000);
  const ended = await call('GET', '/api/auth/me', null, login.token);
  assert.strictEqual(ended.status, 401);
  assert.strictEqual(ended.body.code, 'SESSION_IDLE');
  assert.strictEqual((await call('GET', '/api/auth/me', null, login.token)).status, 401);

  // Signing in again works.
  const again = await signIn('shop@test.dev', 'store-pass-123');
  assert.strictEqual((await call('GET', '/api/auth/me', null, again.token)).status, 200);
});

test('the same rule for an admin', async () => {
  const login = await signIn('boss@test.dev', 'admin-pass-123');
  assert.ok(login.token);
  assert.strictEqual((await call('GET', '/api/users', null, login.token)).status, 200);
  lastUsed('u-admin', 2 * HOUR + 1000);
  const ended = await call('GET', '/api/users', null, login.token);
  assert.strictEqual(ended.status, 401);
  assert.strictEqual(ended.body.code, 'SESSION_IDLE');
});

test('each sign-in is counted by itself: one browser left alone does not end another', async () => {
  const laptop = await signIn('shop@test.dev', 'store-pass-123');
  lastUsed('u-store', 3 * HOUR);
  const phone = await signIn('shop@test.dev', 'store-pass-123');
  assert.strictEqual((await call('GET', '/api/auth/me', null, laptop.token)).status, 401);
  assert.strictEqual((await call('GET', '/api/auth/me', null, phone.token)).status, 200);
});

test('the dashboard checking for notifications by itself does not count as use', async () => {
  const login = await signIn('shop@test.dev', 'store-pass-123');
  const QUIET = { 'X-Lavish-Background': '1' };
  db.run("UPDATE dashboard_sessions SET last_seen = ? WHERE user_id = 'u-store'", [Date.now() - (2 * HOUR - 60000)]);
  assert.strictEqual((await call('GET', '/api/notifications/unread-count', null, login.token, QUIET)).status, 200);
  const row = db.get("SELECT last_seen FROM dashboard_sessions WHERE user_id = 'u-store' ORDER BY last_seen DESC");
  assert.ok(Date.now() - row.last_seen > HOUR);
  lastUsed('u-store', 2 * HOUR + 1000);
  assert.strictEqual((await call('GET', '/api/notifications/unread-count', null, login.token, QUIET)).status, 401);
});

test('Sign out ends the sign-in on the server at once', async () => {
  const login = await signIn('shop@test.dev', 'store-pass-123');
  assert.strictEqual((await call('POST', '/api/auth/logout', {}, login.token)).status, 200);
  assert.strictEqual((await call('GET', '/api/auth/me', null, login.token)).status, 401);
  // Without a sign-in it answers the same.
  assert.strictEqual((await call('POST', '/api/auth/logout', {})).status, 200);
});

test('customers in the app are never signed out for not using it', async () => {
  const login = await signIn('cust@test.dev', 'cust-pass-1');
  assert.ok(login.token);
  assert.strictEqual(login.idleMinutes, undefined);
  assert.strictEqual(db.get("SELECT COUNT(*) AS n FROM dashboard_sessions WHERE user_id = 'u-cust'").n, 0);
  assert.strictEqual((await call('GET', '/api/auth/me', null, login.token)).status, 200);
});

test('ended sign-ins are cleaned away', async () => {
  await signIn('shop@test.dev', 'store-pass-123');
  lastUsed('u-store', 5 * HOUR);
  clearIdleSessions();
  assert.strictEqual(db.get("SELECT COUNT(*) AS n FROM dashboard_sessions WHERE user_id = 'u-store'").n, 0);
});
