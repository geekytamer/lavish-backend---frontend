// Server 1.42.0: the admin edits the customer policies; the app reads them.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-policies-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
delete process.env.SEED_DEMO_DATA;

const db = require('../src/db');
const { createApp } = require('../src/index');
const { signToken } = require('../src/middleware/auth');

let server;
let base;
const tokens = {};

async function call(method, url, { token, body } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

function addUser(id, email, role) {
  db.run('INSERT INTO users (id, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)', [id, email, 'x', role, new Date().toISOString()]);
  return signToken({ id, role });
}

before(async () => {
  tokens.admin = addUser('u-admin', 'admin@test.dev', 'admin');
  tokens.customer = addUser('u-c', 'c@test.dev', 'customer');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(() => {
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('everyone gets the original policies until the admin saves', async () => {
  const r = await call('GET', '/content/policies');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.version, 1);
  assert.strictEqual(r.body.sections.length, 5);
  assert.strictEqual(r.body.summary.length, 5);
  assert.strictEqual(r.body.sections[0].id, 'refunds');
  assert.ok(r.body.sections[0].items.some((i) => i.type === 'row' && i.badgeEn === '7 days' && i.badgeAr));
  assert.strictEqual(r.body.custom, undefined);
});

test('only the admin can read the editor copy or save', async () => {
  assert.strictEqual((await call('GET', '/content/policies/admin')).status, 401);
  assert.strictEqual((await call('GET', '/content/policies/admin', { token: tokens.customer })).status, 403);
  assert.strictEqual((await call('PUT', '/content/policies', { token: tokens.customer, body: { sections: [] } })).status, 403);
  const r = await call('GET', '/content/policies/admin', { token: tokens.admin });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.policies.custom, false);
  assert.ok(r.body.icons.includes('refunds'));
});

test('the admin adds, changes and deletes; the app gets the new words', async () => {
  const { body } = await call('GET', '/content/policies/admin', { token: tokens.admin });
  const p = body.policies;
  p.sections.splice(1, 1); // delete "Terms of use"
  p.sections[0].titleEn = 'Returns';
  p.sections.push({
    id: 'Shipping!', icon: 'truck', titleEn: 'Delivery', titleAr: 'التوصيل',
    items: [
      { type: 'bullet', textEn: 'Inside Oman only.', textAr: 'داخل عُمان فقط.', boldEn: 'Where:', boldAr: 'أين:' },
      { type: 'step', textEn: '', textAr: '' }, // empty: dropped
      { type: 'strange', textEn: 'Becomes a paragraph', textAr: '' },
    ],
  });
  const saved = await call('PUT', '/content/policies', { token: tokens.admin, body: p });
  assert.strictEqual(saved.status, 200);
  assert.strictEqual(saved.body.policies.version, 1);
  const r = await call('GET', '/content/policies');
  assert.strictEqual(r.body.sections.length, 5);
  assert.strictEqual(r.body.sections[0].titleEn, 'Returns');
  assert.ok(!r.body.sections.some((s) => s.id === 'terms'));
  const last = r.body.sections[4];
  assert.strictEqual(last.id, 'shipping');
  assert.strictEqual(last.icon, 'truck');
  assert.deepStrictEqual(last.items.map((i) => i.type), ['bullet', 'paragraph']);
  assert.strictEqual(last.items[0].boldAr, 'أين:');
});

test('a section needs a title; "ask again" raises the version; reset keeps it', async () => {
  const bad = await call('PUT', '/content/policies', { token: tokens.admin, body: { sections: [{ titleEn: '', titleAr: '', items: [] }] } });
  assert.strictEqual(bad.status, 400);
  const { body } = await call('GET', '/content/policies/admin', { token: tokens.admin });
  const again = await call('PUT', '/content/policies', { token: tokens.admin, body: { ...body.policies, askAgain: true } });
  assert.strictEqual(again.body.policies.version, 2);
  const reset = await call('POST', '/content/policies/reset', { token: tokens.admin });
  assert.strictEqual(reset.body.policies.version, 2);
  const r = await call('GET', '/content/policies');
  assert.strictEqual(r.body.version, 2);
  assert.strictEqual(r.body.sections[1].id, 'terms');
});
