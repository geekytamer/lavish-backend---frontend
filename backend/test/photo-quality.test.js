// Server 1.30.0: photos are stored exactly as uploaded (no shrinking or
// re-saving) and phones may keep them, because an upload never changes.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-photo-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
delete process.env.SEED_DEMO_DATA;

const db = require('../src/db');
const { createApp } = require('../src/index');
const { signToken } = require('../src/middleware/auth');

let server;
let base;
let token;
const uploadsDir = path.join(__dirname, '..', 'uploads');
const created = [];

before(async () => {
  await db.ready;
  db.run("INSERT INTO vendors (id, name, description, tags) VALUES ('v-p', 'Store P', '', '[]')");
  db.run('INSERT INTO users (id, email, password_hash, role, vendor_id, created_at) VALUES (?, ?, ?, ?, ?, ?)', [
    'u-p', 'p@test.dev', 'x', 'vendor', 'v-p', new Date().toISOString(),
  ]);
  token = signToken({ id: 'u-p', role: 'vendor', vendor_id: 'v-p' });
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  created.forEach((f) => fs.rmSync(path.join(uploadsDir, f), { force: true }));
});

test('an uploaded photo is served byte for byte, with a long cache time', async () => {
  // A JPEG header followed by 3 MB of random bytes (a big, full-size photo).
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(3 * 1024 * 1024)]);
  const form = new FormData();
  form.append('file', new Blob([jpeg], { type: 'image/jpeg' }), 'big.jpg');
  const res = await fetch(`${base}/api/upload`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
  assert.strictEqual(res.status, 201);
  const { file } = await res.json();
  created.push(file.filename);

  const served = await fetch(`${base}${file.path}`);
  assert.strictEqual(served.status, 200);
  const body = Buffer.from(await served.arrayBuffer());
  assert.ok(body.equals(jpeg), 'photo must not be changed by the server');
  const cache = served.headers.get('cache-control') || '';
  assert.match(cache, /max-age=31536000/);
  assert.match(cache, /immutable/);
});
