// 1.57.0: stores and admins choose their own username and password with a
// 2-minute code (WhatsApp, else email), and "Forgot password".
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-157-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
process.env.ADMIN_DOOR = 'door-word';
process.env.ADMIN_EMAIL_CODE = 'off';
delete process.env.SEED_DEMO_DATA;

const bcrypt = require('bcryptjs');
const db = require('../src/db');
const { createApp } = require('../src/index');
const { signToken } = require('../src/middleware/auth');
const authRoutes = require('../src/routes/auth');
const accountCodes = require('../src/lib/accountCodes');
const codeSender = require('../src/services/accountCodeSender');
const whatsapp = require('../src/services/whatsapp');
const mailer = require('../src/services/email');

let server;
let base;
let sentCodes = [];
const realSend = codeSender.sendCode;
const DOOR = { 'X-Lavish-Door': 'door-word' };
const admin = signToken({ id: 'u-admin', role: 'admin' });

async function call(method, url, body, { token, headers } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(headers || {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const lastCode = () => sentCodes[sentCodes.length - 1].code;
const resetLimits = () => Object.values(authRoutes._limiters).forEach((l) => {
  ['127.0.0.1', '::1', '::ffff:127.0.0.1', 'u-old', 'u-admin'].forEach((k) => l.reset(k));
});

before(async () => {
  const now = new Date().toISOString();
  const hash = bcrypt.hashSync('old-password-1', 4);
  db.run("INSERT INTO vendors (id, name, description, tags, status, phone) VALUES ('v-a', 'Store A', '', '[]', 'active', '92345678')");
  db.run("INSERT INTO vendors (id, name, description, tags, status) VALUES ('v-b', 'Store B', '', '[]', 'active')");
  db.run('INSERT INTO users (id, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)', ['u-admin', 'boss@t.dev', hash, 'admin', now]);
  db.run('INSERT INTO users (id, email, password_hash, role, vendor_id, created_at) VALUES (?, ?, ?, ?, ?, ?)', ['u-old', 'old@t.dev', hash, 'vendor', 'v-b', now]);
  db.run('INSERT INTO users (id, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)', ['u-c', 'cust@t.dev', hash, 'customer', now]);
  codeSender.sendCode = async (_db, user, code, opts) => {
    sentCodes.push({ userId: user.id, code, ...opts });
    return { channel: 'whatsapp', sentTo: '•••• ••78' };
  };
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(() => {
  codeSender.sendCode = realSend;
  if (server) server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('a new store must choose its own username and password with a code before anything opens', async () => {
  const made = await call('POST', '/users', { email: 'new@t.dev', password: 'first-password', role: 'vendor', vendorId: 'v-a' }, { token: admin });
  assert.strictEqual(made.status, 201);
  assert.strictEqual(made.body.user.must_setup, 1);

  const first = await call('POST', '/auth/login', { email: 'new@t.dev', password: 'first-password' });
  assert.strictEqual(first.status, 200);
  assert.strictEqual(first.body.needsSetup, true);
  assert.ok(first.body.setupToken);
  assert.strictEqual(first.body.token, undefined, 'no sign-in yet');
  const setupToken = first.body.setupToken;

  // Rules for the username and the password.
  const bad = async (body, code) => {
    const r = await call('POST', '/auth/setup/start', { setupToken, ...body });
    assert.strictEqual(r.body.code, code, JSON.stringify(r.body));
  };
  await bad({ username: 'ab', newPassword: 'my-own-secret-1' }, 'USERNAME_INVALID');
  await bad({ username: 'me@store', newPassword: 'my-own-secret-1' }, 'USERNAME_INVALID');
  await bad({ username: 'mystore', newPassword: 'short' }, 'PASSWORD_WEAK');
  await bad({ username: 'mystore', newPassword: 'first-password' }, 'PASSWORD_WEAK'); // the one the admin gave
  await bad({ username: 'mystore12345', newPassword: 'MyStore12345' }, 'PASSWORD_WEAK'); // same as the username
  assert.strictEqual(sentCodes.length, 0);

  const start = await call('POST', '/auth/setup/start', { setupToken, username: 'MyStore', newPassword: 'my-own-secret-1', lang: 'ar' });
  assert.strictEqual(start.status, 200);
  assert.strictEqual(start.body.expiresInSec, 120);
  assert.strictEqual(start.body.channel, 'whatsapp');
  assert.strictEqual(sentCodes[0].lang, 'ar');
  const code = lastCode();

  // Nothing changed yet: the first password still only leads to setup.
  assert.strictEqual(db.get("SELECT username FROM users WHERE email = 'new@t.dev'").username, null);

  const wrong = await call('POST', '/auth/setup/confirm', { challenge: start.body.challenge, code: code === '000000' ? '111111' : '000000' });
  assert.strictEqual(wrong.body.code, 'WRONG_CODE');
  const ok = await call('POST', '/auth/setup/confirm', { challenge: start.body.challenge, code });
  assert.strictEqual(ok.status, 200);
  assert.ok(ok.body.token);
  assert.strictEqual(ok.body.role, 'vendor');
  const again = await call('POST', '/auth/setup/confirm', { challenge: start.body.challenge, code });
  assert.strictEqual(again.body.code, 'CODE_EXPIRED', 'a code works once');

  // The first password is dead; the username and the email both sign in.
  assert.strictEqual((await call('POST', '/auth/login', { email: 'new@t.dev', password: 'first-password' })).status, 401);
  const byName = await call('POST', '/auth/login', { email: 'MYSTORE', password: 'my-own-secret-1' });
  assert.ok(byName.body.token);
  const byEmail = await call('POST', '/auth/login', { email: 'new@t.dev', password: 'my-own-secret-1' });
  assert.ok(byEmail.body.token);
  assert.strictEqual((await call('GET', '/auth/me', null, { token: byEmail.body.token })).body.user.username, 'mystore');
  // The setup ticket can't be used again.
  const reuse = await call('POST', '/auth/setup/start', { setupToken, username: 'other', newPassword: 'another-secret-1' });
  assert.strictEqual(reuse.body.code, 'SETUP_EXPIRED');
  resetLimits();
});

test('the code stops working after 2 minutes and after 5 wrong tries', async () => {
  db.run("UPDATE users SET must_setup = 1 WHERE id = 'u-old'");
  const first = await call('POST', '/auth/login', { email: 'old@t.dev', password: 'old-password-1' });
  const start = await call('POST', '/auth/setup/start', { setupToken: first.body.setupToken, username: 'oldstore', newPassword: 'brand-new-secret' });
  accountCodes._pending.get(start.body.challenge).expiresAt = Date.now() - 1;
  const late = await call('POST', '/auth/setup/confirm', { challenge: start.body.challenge, code: lastCode() });
  assert.strictEqual(late.body.code, 'CODE_EXPIRED');

  const second = await call('POST', '/auth/setup/start', { setupToken: first.body.setupToken, username: 'oldstore', newPassword: 'brand-new-secret' });
  const right = lastCode();
  const wrongCode = right === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i += 1) await call('POST', '/auth/setup/confirm', { challenge: second.body.challenge, code: wrongCode });
  const locked = await call('POST', '/auth/setup/confirm', { challenge: second.body.challenge, code: right });
  assert.strictEqual(locked.body.code, 'CODE_EXPIRED');

  // A username another account has is refused.
  const taken = await call('POST', '/auth/setup/start', { setupToken: first.body.setupToken, username: 'mystore', newPassword: 'brand-new-secret' });
  assert.strictEqual(taken.body.code, 'USERNAME_TAKEN');
  db.run("UPDATE users SET must_setup = 0 WHERE id = 'u-old'");
  resetLimits();
});

test('a password typed by the admin is only a first password; the admin can ask every store to choose', async () => {
  const before = db.get("SELECT token_version FROM users WHERE id = 'u-old'").token_version || 0;
  const all = await call('POST', '/users/require-setup', {}, { token: admin });
  assert.strictEqual(all.body.count, 1, 'only the store that never chose its own password');
  const row = db.get("SELECT must_setup, token_version FROM users WHERE id = 'u-old'");
  assert.strictEqual(row.must_setup, 1);
  assert.strictEqual(row.token_version, before + 1, 'signed out everywhere');
  assert.strictEqual(db.get("SELECT must_setup FROM users WHERE email = 'new@t.dev'").must_setup, 0);

  const reset = await call('PATCH', '/users/' + db.get("SELECT id FROM users WHERE email = 'new@t.dev'").id, { password: 'admin-gave-this-1' }, { token: admin });
  assert.strictEqual(reset.body.user.must_setup, 1);
  const login = await call('POST', '/auth/login', { email: 'mystore', password: 'admin-gave-this-1' });
  assert.strictEqual(login.body.needsSetup, true);
  assert.strictEqual(login.body.username, 'mystore');
  // Customers are never asked.
  const cust = await call('POST', '/auth/login', { email: 'cust@t.dev', password: 'old-password-1' });
  assert.ok(cust.body.token);
  // The admin's own password change is their own.
  await call('PATCH', '/users/u-admin', { password: 'old-password-1' }, { token: admin });
  assert.strictEqual(db.get("SELECT must_setup FROM users WHERE id = 'u-admin'").must_setup, 0);
  resetLimits();
});

test('forgot password: same answer for any email, code + new password signs in', async () => {
  sentCodes = [];
  const unknown = await call('POST', '/auth/forgot', { email: 'nobody@t.dev' });
  const customer = await call('POST', '/auth/forgot', { email: 'cust@t.dev' });
  const adminNoDoor = await call('POST', '/auth/forgot', { email: 'boss@t.dev' });
  const real = await call('POST', '/auth/forgot', { email: 'old@t.dev' });
  for (const r of [unknown, customer, adminNoDoor, real]) {
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(Object.keys(r.body).sort(), ['challenge', 'expiresInSec', 'ok']);
  }
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(sentCodes.length, 1, 'only the real store got a code');
  assert.strictEqual(sentCodes[0].userId, 'u-old');
  assert.strictEqual(sentCodes[0].purpose, 'forgot');

  const decoy = await call('POST', '/auth/forgot/confirm', { challenge: unknown.body.challenge, code: lastCode(), newPassword: 'forgotten-then-new' });
  assert.strictEqual(decoy.status, 401);
  const short = await call('POST', '/auth/forgot/confirm', { challenge: real.body.challenge, code: lastCode(), newPassword: 'short' });
  assert.strictEqual(short.body.code, 'PASSWORD_WEAK');
  const ok = await call('POST', '/auth/forgot/confirm', { challenge: real.body.challenge, code: lastCode(), newPassword: 'forgotten-then-new' });
  assert.strictEqual(ok.status, 200, 'a short password did not use up the code');
  assert.ok(ok.body.token);
  assert.strictEqual(db.get("SELECT must_setup FROM users WHERE id = 'u-old'").must_setup, 0);
  assert.ok((await call('POST', '/auth/login', { email: 'old@t.dev', password: 'forgotten-then-new' })).body.token);
  assert.strictEqual((await call('POST', '/auth/login', { email: 'old@t.dev', password: 'old-password-1' })).status, 401);

  // Admins: only through the admin door.
  const adminReal = await call('POST', '/auth/forgot', { email: 'boss@t.dev' }, { headers: DOOR });
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(sentCodes[sentCodes.length - 1].userId, 'u-admin');
  const noDoor = await call('POST', '/auth/forgot/confirm', { challenge: adminReal.body.challenge, code: lastCode(), newPassword: 'admin-new-secret-1' });
  assert.strictEqual(noDoor.status, 401);
  resetLimits();
});

test('the code goes to WhatsApp first, then email; the WhatsApp message is an authentication template', async () => {
  const payload = whatsapp.loginCodePayload({ to: '+968 9234 5678', lang: 'ar', code: '123456' });
  assert.strictEqual(payload.to, '96892345678');
  assert.strictEqual(payload.template.name, 'lavish_login_code');
  assert.strictEqual(payload.template.language.code, 'ar');
  assert.deepStrictEqual(payload.template.components[0], { type: 'body', parameters: [{ type: 'text', text: '123456' }] });
  assert.strictEqual(payload.template.components[1].sub_type, 'url');
  assert.strictEqual(payload.template.components[1].parameters[0].text, '123456');

  const user = { id: 'x', email: 'new@t.dev', role: 'vendor', vendor_id: 'v-a', phone: null };
  assert.strictEqual(codeSender.phoneFor(db, user), '+96892345678', 'the store mobile when the account has none');
  const keep = { enabled: whatsapp.enabled, send: whatsapp.sendLoginCode, mail: mailer.sendAccountCode };
  const log = [];
  const config = require('../src/config');
  const keepChannel = config.codeChannel;
  whatsapp.enabled = () => true;
  mailer.sendAccountCode = async (m) => { log.push(['email', m.to]); return true; };
  try {
    whatsapp.sendLoginCode = async (m) => { log.push(['whatsapp', m.to]); return { status: 'sent' }; };
    // 1.60.0: email only unless CODE_CHANNEL=whatsapp. WhatsApp is not tried.
    assert.strictEqual(config.codeChannel, 'email');
    assert.deepStrictEqual(await realSend(db, user, '123456', {}), { channel: 'email', sentTo: 'ne***@t.dev' });
    assert.deepStrictEqual(log, [['email', 'new@t.dev']]);
    log.length = 0;
    config.codeChannel = 'whatsapp';
    assert.deepStrictEqual(await realSend(db, user, '123456', {}), { channel: 'whatsapp', sentTo: '•••• ••78' });
    whatsapp.sendLoginCode = async () => ({ status: 'failed', error: 'template not approved' });
    assert.deepStrictEqual(await realSend(db, user, '123456', {}), { channel: 'email', sentTo: 'ne***@t.dev' });
    assert.deepStrictEqual(log, [['whatsapp', '+96892345678'], ['email', 'new@t.dev']]);
    mailer.sendAccountCode = async () => false;
    assert.strictEqual(await realSend(db, user, '123456', {}), null);
  } finally {
    config.codeChannel = keepChannel;
    whatsapp.enabled = keep.enabled; whatsapp.sendLoginCode = keep.send; mailer.sendAccountCode = keep.mail;
  }
});
