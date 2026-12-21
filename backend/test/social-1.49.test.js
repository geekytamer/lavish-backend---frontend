// Server 1.49.0: customers sign in / sign up with Google and Apple.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-social-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
process.env.GOOGLE_WEB_CLIENT_ID = 'web-client.apps.googleusercontent.com';
process.env.GOOGLE_IOS_CLIENT_ID = 'ios-client.apps.googleusercontent.com';
process.env.APPLE_BUNDLE_ID = 'app.lavishlook.ios';
process.env.APPLE_SERVICE_ID = 'app.lavishlook.signin';
delete process.env.SEED_DEMO_DATA;

const db = require('../src/db');
const social = require('../src/lib/socialAuth');
const { createApp } = require('../src/index');

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const otherKeys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };

let server;
let base;
let keyLoads = 0;

function googleToken(claims = {}, opts = {}) {
  return jwt.sign(
    { iss: 'https://accounts.google.com', aud: 'web-client.apps.googleusercontent.com', sub: 'g-1', email: 'sara@gmail.com', email_verified: true, ...claims },
    opts.key || privateKey,
    { algorithm: 'RS256', keyid: opts.kid || 'k1', expiresIn: opts.expiresIn || '10m' },
  );
}
function appleToken(claims = {}) {
  return jwt.sign(
    { iss: 'https://appleid.apple.com', aud: 'app.lavishlook.ios', sub: 'a-1', email: 'x7@privaterelay.appleid.com', email_verified: 'true', is_private_email: 'true', ...claims },
    privateKey,
    { algorithm: 'RS256', keyid: 'k1', expiresIn: '10m' },
  );
}

async function call(method, url, body, headers = {}) {
  const res = await fetch(`${base}${url}`, {
    method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual',
  });
  return { status: res.status, body: await res.json().catch(() => ({})), headers: res.headers };
}

before(async () => {
  await db.ready;
  social.setKeyFetcher(async () => { keyLoads += 1; return [jwk]; });
  db.run("INSERT INTO vendors (id, name, description, tags) VALUES ('v-x', 'Store X', '', '[]')");
  const add = (id, mail, role, vendorId = null, phone = null) => db.run(
    'INSERT INTO users (id, email, password_hash, role, vendor_id, created_at, phone) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [id, mail, bcrypt.hashSync('pass-12345', 4), role, vendorId, new Date().toISOString(), phone],
  );
  add('u-old', 'old@gmail.com', 'customer', null, '+96891234567');
  add('u-shop', 'shop@gmail.com', 'vendor', 'v-x');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

test('providers tells the app which buttons to show', async () => {
  const r = await call('GET', '/api/auth/providers');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.google.serverClientId, 'web-client.apps.googleusercontent.com');
  assert.strictEqual(r.body.google.iosClientId, 'ios-client.apps.googleusercontent.com');
  assert.strictEqual(r.body.apple.ios, true);
  assert.strictEqual(r.body.apple.android.clientId, 'app.lavishlook.signin');
  assert.match(r.body.apple.android.redirectUri, /\/api\/auth\/apple\/callback$/);
});

test('first Google sign-in makes a customer account, the next one signs in', async () => {
  const first = await call('POST', '/api/auth/social', { provider: 'google', idToken: googleToken() });
  assert.strictEqual(first.status, 201);
  assert.strictEqual(first.body.isNew, true);
  assert.strictEqual(first.body.needsMobile, true);
  assert.strictEqual(first.body.role, 'customer');
  assert.strictEqual(first.body.user.email, 'sara@gmail.com');
  const me = await call('GET', '/api/auth/me', null, { Authorization: `Bearer ${first.body.token}` });
  assert.strictEqual(me.status, 200);

  const again = await call('POST', '/api/auth/social', { provider: 'google', idToken: googleToken() });
  assert.strictEqual(again.status, 200);
  assert.strictEqual(again.body.isNew, false);
  assert.strictEqual(again.body.userId, first.body.userId);
  // No password works on it.
  const pw = await call('POST', '/api/auth/login', { email: 'sara@gmail.com', password: 'anything-123' });
  assert.strictEqual(pw.status, 401);
});

test('Google with the email of a password account opens that same account', async () => {
  const r = await call('POST', '/api/auth/social', { provider: 'google', idToken: googleToken({ sub: 'g-old', email: 'OLD@gmail.com' }) });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.userId, 'u-old');
  assert.strictEqual(r.body.linked, true);
  assert.strictEqual(r.body.needsMobile, false);
  // The password still works too.
  const pw = await call('POST', '/api/auth/login', { email: 'old@gmail.com', password: 'pass-12345' });
  assert.strictEqual(pw.status, 200);
});

test('an unverified email is never joined to an existing account', async () => {
  const r = await call('POST', '/api/auth/social', { provider: 'google', idToken: googleToken({ sub: 'g-x', email: 'old@gmail.com', email_verified: false }) });
  assert.strictEqual(r.status, 409);
  assert.strictEqual(r.body.code, 'SOCIAL_EMAIL_TAKEN');
});

test('store accounts cannot be opened with Google', async () => {
  const r = await call('POST', '/api/auth/social', { provider: 'google', idToken: googleToken({ sub: 'g-shop', email: 'shop@gmail.com' }) });
  assert.strictEqual(r.status, 409);
  assert.strictEqual(r.body.code, 'SOCIAL_EMAIL_NOT_CUSTOMER');
});

test('tokens for another app, expired, or signed by someone else are refused', async () => {
  const wrongAud = await call('POST', '/api/auth/social', { provider: 'google', idToken: googleToken({ aud: 'someone-else' }) });
  assert.strictEqual(wrongAud.status, 401);
  const expired = await call('POST', '/api/auth/social', { provider: 'google', idToken: googleToken({}, { expiresIn: -120 }) });
  assert.strictEqual(expired.status, 401);
  const forged = await call('POST', '/api/auth/social', { provider: 'google', idToken: googleToken({}, { key: otherKeys.privateKey }) });
  assert.strictEqual(forged.status, 401);
  const unknownKey = await call('POST', '/api/auth/social', { provider: 'google', idToken: googleToken({}, { kid: 'nope' }) });
  assert.strictEqual(unknownKey.status, 401);
  const hs = jwt.sign({ iss: 'https://accounts.google.com', aud: 'web-client.apps.googleusercontent.com', sub: 'g-1' }, 'x', { keyid: 'k1' });
  const wrongAlg = await call('POST', '/api/auth/social', { provider: 'google', idToken: hs });
  assert.strictEqual(wrongAlg.status, 401);
  const appleAsGoogle = await call('POST', '/api/auth/social', { provider: 'google', idToken: appleToken() });
  assert.strictEqual(appleAsGoogle.status, 401);
  const bad = await call('POST', '/api/auth/social', { provider: 'facebook', idToken: 'x' });
  assert.strictEqual(bad.status, 400);
});

test('Apple: nonce must match, name saved the first time, hidden email kept', async () => {
  const nonce = 'raw-nonce-123';
  const token = appleToken({ nonce: social.sha256(nonce) });
  const wrong = await call('POST', '/api/auth/social', { provider: 'apple', idToken: token, nonce: 'other' });
  assert.strictEqual(wrong.status, 401);
  const ok = await call('POST', '/api/auth/social', { provider: 'apple', idToken: token, nonce, name: 'Maryam Al Balushi' });
  assert.strictEqual(ok.status, 201);
  assert.strictEqual(ok.body.user.name, 'Maryam Al Balushi');
  assert.strictEqual(ok.body.user.email, 'x7@privaterelay.appleid.com');
  // Android web sign-in: token made for the Services ID.
  const web = await call('POST', '/api/auth/social', { provider: 'apple', idToken: appleToken({ aud: 'app.lavishlook.signin', nonce: social.sha256(nonce) }), nonce });
  assert.strictEqual(web.status, 200);
  assert.strictEqual(web.body.userId, ok.body.userId);
});

test('Apple with no email at all gets a placeholder that is never shown or mailed', async () => {
  const r = await call('POST', '/api/auth/social', { provider: 'apple', idToken: appleToken({ sub: 'a-noemail', email: undefined, email_verified: undefined, is_private_email: undefined }) });
  assert.strictEqual(r.status, 201);
  assert.strictEqual(r.body.user.email, null);
  const row = db.get('SELECT email FROM users WHERE id = ?', [r.body.userId]);
  assert.match(row.email, /@no-email\.lavishlook\.app$/);
});

test('adding the mobile after a social sign-up', async () => {
  const r = await call('POST', '/api/auth/social', { provider: 'google', idToken: googleToken({ sub: 'g-new', email: 'noor@gmail.com' }) });
  const auth = { Authorization: `Bearer ${r.body.token}` };
  const saved = await call('PATCH', '/api/auth/me', { phone: '+96899887766' }, auth);
  assert.strictEqual(saved.status, 200);
  const again = await call('POST', '/api/auth/social', { provider: 'google', idToken: googleToken({ sub: 'g-new', email: 'noor@gmail.com' }) });
  assert.strictEqual(again.body.needsMobile, false);
});

test('disabled accounts stay out', async () => {
  const r = await call('POST', '/api/auth/social', { provider: 'google', idToken: googleToken({ sub: 'g-dis', email: 'dis@gmail.com' }) });
  db.run("UPDATE users SET status = 'disabled' WHERE id = ?", [r.body.userId]);
  const again = await call('POST', '/api/auth/social', { provider: 'google', idToken: googleToken({ sub: 'g-dis', email: 'dis@gmail.com' }) });
  assert.strictEqual(again.status, 403);
});

test('Apple web answer is handed to the Android app', async () => {
  const res = await fetch(`${base}/api/auth/apple/callback`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'code=abc&id_token=tok&state=s1&evil=1',
    redirect: 'manual',
  });
  assert.strictEqual(res.status, 303);
  const loc = res.headers.get('location');
  assert.ok(loc.startsWith('intent://callback?code=abc&id_token=tok&state=s1#Intent;package=app.lavishlook;scheme=signinwithapple;end'), loc);
  assert.ok(!loc.includes('evil'));
});

test('keys are loaded once and reused', () => {
  assert.ok(keyLoads <= 3, `loaded ${keyLoads} times`);
});
