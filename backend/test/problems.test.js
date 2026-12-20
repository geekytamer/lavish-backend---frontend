// 1.37.0: order problems (complaints, returns, refunds), held store money,
// refunds taken from the store's payment.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lavish-problems-'));
process.env.DB_PATH = path.join(tmpDir, 'test.sqlite');
process.env.JWT_SECRET = 'test-secret';
delete process.env.SEED_DEMO_DATA;

const db = require('../src/db');
const { createApp } = require('../src/index');
const { signToken } = require('../src/middleware/auth');
const P = require('../src/lib/problems');

let server;
let base;
const admin = signToken({ id: 'u-admin', role: 'admin' });
const vendorA = signToken({ id: 'u-va', role: 'vendor', vendor_id: 'v-a' });
const vendorB = signToken({ id: 'u-vb', role: 'vendor', vendor_id: 'v-b' });
const customer = signToken({ id: 'u-c', role: 'customer' });
const stranger = signToken({ id: 'u-x', role: 'customer' });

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
  const users = [['u-admin', 'admin', null], ['u-va', 'vendor', 'v-a'], ['u-vb', 'vendor', 'v-b'], ['u-c', 'customer', null], ['u-x', 'customer', null]];
  users.forEach(([id, role, vid]) => db.run('INSERT INTO users (id, email, password_hash, role, vendor_id, created_at, name) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, `${id}@t.dev`, 'x', role, vid, now, id === 'u-c' ? 'Sara' : null]));
  db.run("INSERT INTO app_settings (key, value) VALUES ('commission_rate', '10')");
  db.run("INSERT INTO vendors (id, name, description, tags, status) VALUES ('v-a', 'Store A', '', '[]', 'active')");
  db.run("INSERT INTO vendors (id, name, description, tags, status) VALUES ('v-b', 'Store B', '', '[]', 'active')");
  db.run("INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity) VALUES ('p-a', 'v-a', 'Dress', 10, '[]', '[]', 50)");
  db.run("INSERT INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity) VALUES ('p-b', 'v-b', 'Shirt', 20, '[]', '[]', 50)");
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(() => {
  if (server) server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function paidOrder(id) {
  const created = await call('POST', '/orders', customer, {
    id, items: [{ productId: 'p-a', quantity: 2 }, { productId: 'p-b', quantity: 1 }], shippingAddress: 'Muscat',
  });
  assert.strictEqual(created.status, 201, JSON.stringify(created.body));
  db.run("UPDATE orders SET payment_status = 'paid', paid_at = ? WHERE id = ?", [new Date().toISOString(), id]);
  const items = db.all('SELECT * FROM order_items WHERE order_id = ? ORDER BY id', [id]);
  return { a: items.find((i) => i.vendor_id === 'v-a'), b: items.find((i) => i.vendor_id === 'v-b') };
}

const deliver = (orderId, vendorId) => call('PATCH', `/orders/${orderId}/status`, vendorId === 'v-a' ? vendorA : vendorB, { status: 'delivered' });

test('working days skip Friday and Saturday (Oman)', () => {
  // Thursday 2026-12-17 10:00 Oman -> 2 working days = Monday 2026-12-21.
  const due = P.addWorkingDays('2026-12-17T06:00:00.000Z', 2);
  assert.strictEqual(due.slice(0, 10), '2026-12-21');
});

test('before delivery only "did not arrive"; others cannot see the order item', async () => {
  const { a } = await paidOrder('o-1');
  const order = await call('GET', '/orders/o-1', customer);
  const item = order.body.order.items.find((i) => i.id === a.id);
  assert.deepStrictEqual(item.report.reasons, ['not_arrived', 'other']);
  assert.strictEqual(item.problem, null);

  const damaged = await call('POST', '/problems', customer, { orderId: 'o-1', itemId: a.id, reason: 'damaged' });
  assert.strictEqual(damaged.status, 400);
  const other = await call('POST', '/problems', stranger, { orderId: 'o-1', itemId: a.id, reason: 'not_arrived' });
  assert.strictEqual(other.status, 404);
  const fakePhoto = await call('POST', '/problems', customer, { orderId: 'o-1', itemId: a.id, reason: 'not_arrived', photos: ['https://evil.example/x.png'] });
  assert.strictEqual(fakePhoto.status, 400);
});

test('report -> store answers part refund -> customer asks Lavish -> admin refunds, store pays', async () => {
  const { a, b } = await paidOrder('o-2');
  await deliver('o-2', 'v-a');
  const rep = await call('POST', '/problems', customer, {
    orderId: 'o-2', itemId: a.id, reason: 'damaged', wants: 'refund', details: 'Torn sleeve', photos: ['/uploads/123-abc.jpg'],
  });
  assert.strictEqual(rep.status, 201, JSON.stringify(rep.body));
  const id = rep.body.problem.id;
  assert.strictEqual(rep.body.problem.status, 'open');
  assert.ok(rep.body.problem.storeDueAt);
  assert.strictEqual(rep.body.problem.maxRefund, 20);
  // Second report on the same item is refused while open.
  assert.strictEqual((await call('POST', '/problems', customer, { orderId: 'o-2', itemId: a.id, reason: 'damaged' })).status, 400);

  // Store A sees it (with the customer's name), Store B does not.
  const listA = await call('GET', '/problems', vendorA);
  assert.ok(listA.body.problems.some((p) => p.id === id && p.customer.name === 'Sara'));
  assert.strictEqual(listA.body.counts.open, 1);
  assert.strictEqual((await call('GET', `/problems/${id}`, vendorB)).status, 404);
  const storeBell = db.get("SELECT * FROM notifications WHERE audience = 'vendor' AND vendor_id = 'v-a' AND type = 'problem_new'");
  assert.ok(storeBell);

  // Money for the item is held: not in the store's "to pay".
  const st = await call('GET', '/payouts/statement?vendorId=v-a', admin);
  const va = st.body.vendors.find((v) => v.vendorId === 'v-a');
  assert.strictEqual(va.held, 18); // 20 - 10% commission
  assert.strictEqual(va.due, 18); // only order o-1's dress is free to pay
  const vb = st.body.vendors.find((v) => v.vendorId === 'v-b');
  assert.ok(vb === undefined || vb.held === 0);
  void b;

  // The customer can't ask Lavish yet: the store still has time.
  assert.strictEqual((await call('POST', `/problems/${id}/escalate`, customer)).status, 400);

  const ans = await call('POST', `/problems/${id}/answer`, vendorA, { action: 'refund', amount: 5, message: 'Small tear, 5 OMR back' });
  assert.strictEqual(ans.status, 200, JSON.stringify(ans.body));
  assert.strictEqual(ans.body.problem.status, 'answered');
  assert.deepStrictEqual([ans.body.problem.storeAnswer.action, ans.body.problem.storeAnswer.amount, ans.body.problem.store.name], ['refund', 5, 'Store A']);
  assert.ok(db.get("SELECT id FROM notifications WHERE audience = 'customer' AND user_id = 'u-c' AND type = 'problem_answered'"));

  const esc = await call('POST', `/problems/${id}/escalate`, customer, { message: 'It cannot be worn' });
  assert.strictEqual(esc.body.problem.status, 'escalated');
  // The store can't change its answer while Lavish decides.
  assert.strictEqual((await call('POST', `/problems/${id}/answer`, vendorA, { action: 'replacement' })).status, 400);

  const dec = await call('POST', `/problems/${id}/decide`, admin, { outcome: 'refund', amount: 20, note: 'Photos show damage' });
  assert.strictEqual(dec.status, 200, JSON.stringify(dec.body));
  assert.strictEqual(dec.body.problem.status, 'resolved');
  assert.deepStrictEqual([dec.body.problem.refund.amount, dec.body.problem.refund.status, dec.body.problem.refund.paidBy], [20, 'to_send', 'store']);

  // The item is no longer held; the store gets nothing for it and no commission is taken.
  const st2 = await call('GET', '/payouts/statement?vendorId=v-a', admin);
  const va2 = st2.body.vendors.find((v) => v.vendorId === 'v-a');
  assert.deepStrictEqual([va2.held, va2.refunds, va2.due], [0, 20, 18]);
  const split = (await call('GET', '/orders/o-2', admin)).body.order.split;
  assert.strictEqual(split.vendors.find((v) => v.vendorId === 'v-a').net, 0);

  // Refund sent by the admin -> customer told.
  const sent = await call('POST', `/problems/${id}/refund-sent`, admin, { reference: 'TH-123' });
  assert.strictEqual(sent.body.problem.refund.status, 'sent');
  assert.ok(db.get("SELECT id FROM notifications WHERE user_id = 'u-c' AND type = 'problem_refund_sent'"));
  // The customer view hides who pays.
  const mine = await call('GET', `/problems/${id}`, customer);
  assert.strictEqual(mine.body.problem.refund.paidBy, undefined);
  assert.strictEqual(mine.body.problem.customer, undefined);
});

test('full refund from the store closes at once; replacement the customer wanted too', async () => {
  const { a, b } = await paidOrder('o-3');
  await deliver('o-3', 'v-a');
  await deliver('o-3', 'v-b');
  const p1 = (await call('POST', '/problems', customer, { orderId: 'o-3', itemId: a.id, reason: 'wrong_item' })).body.problem;
  const r1 = await call('POST', `/problems/${p1.id}/answer`, vendorA, { action: 'refund' });
  assert.deepStrictEqual([r1.body.problem.status, r1.body.problem.outcome, r1.body.problem.decidedBy], ['resolved', 'refund', 'store']);

  const p2 = (await call('POST', '/problems', customer, { orderId: 'o-3', itemId: b.id, reason: 'wrong_size', wants: 'replacement' })).body.problem;
  const r2 = await call('POST', `/problems/${p2.id}/answer`, vendorB, { action: 'replacement', message: 'Sending size M tomorrow' });
  assert.deepStrictEqual([r2.body.problem.status, r2.body.problem.outcome], ['resolved', 'replacement']);
  // A store must say why when it says no.
  const p3 = await call('POST', '/problems', customer, { orderId: 'o-3', itemId: b.id, reason: 'damaged' });
  assert.strictEqual(p3.status, 201);
  assert.strictEqual((await call('POST', `/problems/${p3.body.problem.id}/answer`, vendorB, { action: 'reject' })).status, 400);
  const acc = await call('POST', `/problems/${p3.body.problem.id}/answer`, vendorB, { action: 'reject', message: 'It was fine when sent' });
  assert.strictEqual(acc.body.problem.status, 'answered');
  const ok = await call('POST', `/problems/${p3.body.problem.id}/accept`, customer);
  assert.deepStrictEqual([ok.body.problem.status, ok.body.problem.outcome], ['resolved', 'rejected']);
});

test('refund on an item already paid out comes off the next payment', async () => {
  const { b } = await paidOrder('o-4');
  await deliver('o-4', 'v-b');
  const settle = await call('POST', '/payouts/settle', admin, { vendorId: 'v-b', includeOlder: true });
  assert.strictEqual(settle.status, 201, JSON.stringify(settle.body));

  const p = (await call('POST', '/problems', customer, { orderId: 'o-4', itemId: b.id, reason: 'not_as_described' })).body.problem;
  await call('POST', `/problems/${p.id}/decide`, admin, { outcome: 'refund', amount: 8 });
  const st = await call('GET', '/payouts/statement?vendorId=v-b', admin);
  assert.strictEqual(st.body.vendors[0].refundsToTakeOff, 8);

  // New sale for store B: next payment is 18 - 8 = 10.
  await paidOrder('o-5');
  const s2 = await call('POST', '/payouts/settle', admin, { vendorId: 'v-b', includeOlder: true });
  assert.strictEqual(s2.status, 201, JSON.stringify(s2.body));
  // o-3's store-B item had a replacement (no money change) and o-5 has 1 shirt: 18 each.
  const paid = s2.body.payout.amount;
  const lines = await call('GET', `/payouts/${s2.body.payout.id}/lines`, vendorB);
  assert.strictEqual(lines.body.refundsTakenOff[0].amount, 8);
  const linesNet = lines.body.lines.reduce((s, l) => s + l.net, 0);
  assert.strictEqual(Math.round((linesNet - 8) * 1000) / 1000, paid);
  assert.strictEqual(P.pendingDeductions(db, 'v-b').length, 0);
});

test('Lavish can pay a refund itself; rules can be changed by the admin only', async () => {
  const { a } = await paidOrder('o-6');
  const p = (await call('POST', '/problems', customer, { orderId: 'o-6', itemId: a.id, reason: 'not_arrived' })).body.problem;
  const d = await call('POST', `/problems/${p.id}/decide`, admin, { outcome: 'refund', paidBy: 'lavish' });
  assert.strictEqual(d.body.problem.refund.paidBy, 'lavish');
  const split = (await call('GET', '/orders/o-6', admin)).body.order.split;
  assert.strictEqual(split.vendors.find((v) => v.vendorId === 'v-a').net, 18);
  assert.strictEqual(split.lavish.refunds, 20);

  assert.strictEqual((await call('PUT', '/problems/rules', vendorA, { returnDays: 14 })).status, 403);
  const r = await call('PUT', '/problems/rules', admin, { returnDays: 14, storeDays: 3 });
  assert.deepStrictEqual([r.body.rules.returnDays, r.body.rules.storeDays], [14, 3]);
  assert.strictEqual((await call('PUT', '/problems/rules', admin, { returnDays: 0 })).status, 400);
  assert.strictEqual((await call('GET', '/problems/rules')).body.rules.returnDays, 14);
});

test('too late after the return days; late store lets the customer ask Lavish', async () => {
  const { a, b } = await paidOrder('o-7');
  await deliver('o-7', 'v-a');
  db.run("UPDATE order_status_history SET created_at = '2020-01-01T00:00:00.000Z' WHERE order_id = 'o-7'");
  const late = await call('POST', '/problems', customer, { orderId: 'o-7', itemId: a.id, reason: 'damaged' });
  assert.strictEqual(late.status, 400);
  assert.strictEqual(late.body.code, 'too_late');

  const p = (await call('POST', '/problems', customer, { orderId: 'o-7', itemId: b.id, reason: 'not_arrived' })).body.problem;
  db.run("UPDATE order_problems SET store_due_at = '2020-01-01T00:00:00.000Z' WHERE id = ?", [p.id]);
  const list = await call('GET', '/problems', admin);
  assert.ok(list.body.counts.late >= 1);
  assert.strictEqual((await call('POST', `/problems/${p.id}/escalate`, customer)).body.problem.status, 'escalated');
  assert.ok(db.get("SELECT id FROM notifications WHERE audience = 'admin' AND type = 'problem_escalated'"));
  // Withdraw closes it and frees the money.
  const w = await call('POST', `/problems/${p.id}/withdraw`, customer);
  assert.strictEqual(w.body.problem.status, 'withdrawn');
});

test('answered problems close by themselves after the customer days', async () => {
  const { a } = await paidOrder('o-8');
  const p = (await call('POST', '/problems', customer, { orderId: 'o-8', itemId: a.id, reason: 'not_arrived' })).body.problem;
  await call('POST', `/problems/${p.id}/answer`, vendorA, { action: 'replacement', message: 'Sending again' });
  db.run("UPDATE order_problems SET store_answered_at = '2020-01-01T00:00:00.000Z' WHERE id = ?", [p.id]);
  await call('GET', '/problems', customer);
  const row = db.get('SELECT status, outcome, decided_by FROM order_problems WHERE id = ?', [p.id]);
  assert.deepStrictEqual([row.status, row.outcome, row.decided_by], ['resolved', 'replacement', 'auto']);
});

test('customers can upload problem photos', async () => {
  const png = Buffer.from('89504E470D0A1A0A0000000D49484452000000010000000108060000001F15C4890000000D4944415478DA63F8FFFF3F0005FE02FEA7D6A4E00000000049454E44AE426082', 'hex');
  const form = new FormData();
  form.append('file', new Blob([png], { type: 'image/png' }), 'x.png');
  const res = await fetch(`${base}/upload`, { method: 'POST', headers: { Authorization: `Bearer ${customer}` }, body: form });
  assert.strictEqual(res.status, 201);
  const body = await res.json();
  assert.match(body.file.path, /^\/uploads\//);
  fs.rmSync(path.join(__dirname, '..', 'uploads', body.file.filename), { force: true });
});

// 1.39.0: each problem reads as a chat between the customer, the store and Lavish.
test('chat: messages from customer, store and Lavish, with the steps in order', async () => {
  const { a } = await paidOrder('o-chat');
  await deliver('o-chat', 'v-a');
  const rep = await call('POST', '/problems', customer, { orderId: 'o-chat', itemId: a.id, reason: 'wrong_size', details: 'Too small' });
  const id = rep.body.problem.id;
  assert.deepStrictEqual(rep.body.problem.chat.map((m) => [m.from, m.kind]), [['customer', 'report']]);
  assert.strictEqual(rep.body.problem.canMessage, true);

  const s1 = await call('POST', `/problems/${id}/messages`, vendorA, { text: 'Which size do you need?' });
  assert.strictEqual(s1.status, 201, JSON.stringify(s1.body));
  assert.ok(db.get("SELECT id FROM notifications WHERE audience = 'customer' AND user_id = 'u-c' AND type = 'problem_message'"));
  const c1 = await call('POST', `/problems/${id}/messages`, customer, { text: 'Medium please', photos: ['/uploads/9-size.jpg'] });
  assert.strictEqual(c1.status, 201);
  assert.ok(db.get("SELECT id FROM notifications WHERE audience = 'vendor' AND vendor_id = 'v-a' AND type = 'problem_message'"));
  assert.ok(c1.body.problem.chat.at(-1).photos[0].endsWith('/uploads/9-size.jpg'));

  // Empty, foreign photos and other stores are refused.
  assert.strictEqual((await call('POST', `/problems/${id}/messages`, customer, { text: '  ' })).status, 400);
  assert.strictEqual((await call('POST', `/problems/${id}/messages`, customer, { photos: ['https://x.example/a.png'] })).status, 400);
  assert.strictEqual((await call('POST', `/problems/${id}/messages`, vendorB, { text: 'hi' })).status, 404);
  assert.strictEqual((await call('POST', `/problems/${id}/messages`, stranger, { text: 'hi' })).status, 404);

  await call('POST', `/problems/${id}/answer`, vendorA, { action: 'refund', amount: 2, message: 'We can give 2 OMR' });
  const esc = await call('POST', `/problems/${id}/escalate`, customer, { message: 'I want a full refund' });
  assert.strictEqual(esc.body.problem.details, 'Too small');
  await call('POST', `/problems/${id}/messages`, vendorA, { text: 'She wore it' });
  assert.ok(db.get("SELECT id FROM notifications WHERE audience = 'admin' AND type = 'problem_message'"));
  await call('POST', `/problems/${id}/messages`, admin, { text: 'Looking at the photos' });
  const dec = await call('POST', `/problems/${id}/decide`, admin, { outcome: 'refund', amount: 4, paidBy: 'lavish', note: 'Half back' });

  const kinds = dec.body.problem.chat.map((m) => `${m.from}:${m.kind}`);
  assert.deepStrictEqual(kinds, [
    'customer:report', 'store:message', 'customer:message', 'store:answer', 'system:escalated',
    'customer:message', 'store:message', 'lavish:message', 'lavish:decision',
  ]);
  assert.strictEqual(dec.body.problem.chat.at(-1).paidBy, 'lavish');
  // The customer doesn't see who pays; once closed only Lavish can write.
  const mine = await call('GET', `/problems/${id}`, customer);
  assert.strictEqual(mine.body.problem.chat.at(-1).paidBy, undefined);
  assert.strictEqual(mine.body.problem.canMessage, false);
  assert.strictEqual((await call('POST', `/problems/${id}/messages`, customer, { text: 'thanks' })).status, 400);
  assert.strictEqual((await call('POST', `/problems/${id}/messages`, admin, { text: 'Sent today' })).status, 201);
  await call('POST', `/problems/${id}/refund-sent`, admin, { reference: 'T-1' });
  const last = (await call('GET', `/problems/${id}`, customer)).body.problem.chat.at(-1);
  assert.deepStrictEqual([last.from, last.kind, last.amount, last.reference], ['lavish', 'refund_sent', 4, undefined]);
});
