// Server 1.25.0: every push names the app's icon for its kind of notification.
const { test } = require('node:test');
const assert = require('node:assert');
const { messageFor } = require('../src/services/push');
const { signFor, androidIcon } = require('../src/lib/notifIcons');

test('each type gets its LL logo sign', () => {
  assert.strictEqual(signFor('gift_received'), 'gift');
  assert.strictEqual(signFor('order_shipped'), 'truck');
  assert.strictEqual(signFor('store_new_products'), 'sparkle');
  assert.strictEqual(signFor('announcement'), 'megaphone');
  assert.strictEqual(androidIcon('something_new'), 'ic_notif_general');
  assert.strictEqual(androidIcon(undefined), 'ic_notif_general');
});

test('push message carries the icon and purple colour', () => {
  const m = messageFor('tok', { title: 'Hi', body: 'x', data: { type: 'gift_received', orderId: 5 } });
  assert.strictEqual(m.android.notification.icon, 'ic_notif_gift');
  assert.strictEqual(m.android.notification.color, '#9255C8');
  assert.strictEqual(m.android.notification.channel_id, 'lavish_orders');
  assert.deepStrictEqual(m.data, { type: 'gift_received', orderId: '5' });
});
