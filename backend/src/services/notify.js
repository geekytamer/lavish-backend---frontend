// Notifications (1.7.0): one place that decides who hears about what.
//
//   Order paid        -> customer: "Order placed"; each store: "New order"
//                        (+ email); admins: "New order".
//   Store sets a step -> customer: Preparing / With delivery / Delivered /
//                        Cancelled (+ email + phone push).
//   Week/month ended  -> admins: "Pay <store> OMR X"; each store: "You will
//                        receive OMR X" with sales, commission and net (+ emails).
//   Admin pays store  -> store: "Lavish paid you OMR X" (+ email).
//   Gift paid         -> recipient: WhatsApp from the Lavish Look number (+ app
//                        inbox/push if they have an account with that mobile);
//                        buyer: "Gift sent" (or "share the gift link").
//
// Every notification is stored in English and Arabic; the reader's language
// is picked when it is listed or pushed.
const { v4: uuid } = require('uuid');
const email = require('./email');
const push = require('./push');
const whatsapp = require('./whatsapp');
const config = require('../config');
const { normalizePhone, giftLink } = require('../lib/gift');
const { label, CUSTOMER_STEPS } = require('../lib/orderStatus');
const { getSetting } = require('../lib/settings');
const { statement, periodBounds, omanDay } = require('../lib/payouts');

const REMINDER_SCHEDULES = ['week', 'month', 'both', 'off'];
const omr = (n) => `OMR ${Number(n || 0).toFixed(3)}`;
const omrAr = (n) => `${Number(n || 0).toFixed(3)} ر.ع`;
const shortId = (id) => String(id || '').slice(0, 8).toUpperCase();
const logError = (what) => (e) => console.error(`${what} failed:`, e?.message || e);

function pick(row, lang) {
  const ar = lang === 'ar';
  return {
    title: (ar && row.title_ar) || row.title_en,
    body: (ar && row.body_ar) || row.body_en || '',
  };
}

function serialize(row, lang) {
  let data = {};
  try { data = row.data ? JSON.parse(row.data) : {}; } catch (_e) { data = {}; }
  return {
    id: row.id,
    type: row.type,
    ...pick(row, lang),
    titleEn: row.title_en,
    titleAr: row.title_ar,
    bodyEn: row.body_en,
    bodyAr: row.body_ar,
    data,
    orderId: data.orderId || null,
    read: Boolean(row.read_at),
    readAt: row.read_at,
    createdAt: row.created_at,
  };
}

/** Push a customer's notification to their phones (in each phone's language). */
async function pushToUser(db, userId, row) {
  if (!push.pushEnabled()) return;
  const devices = db.all('SELECT token, lang FROM device_tokens WHERE user_id = ?', [userId]);
  if (!devices.length) return;
  const byLang = devices.reduce((acc, d) => { (acc[d.lang === 'ar' ? 'ar' : 'en'] ||= []).push(d.token); return acc; }, {});
  const data = { ...(row.data ? JSON.parse(row.data) : {}), type: row.type, notificationId: row.id };
  for (const [lang, tokens] of Object.entries(byLang)) {
    const dead = await push.sendToTokens(tokens, { ...pick(row, lang), data });
    dead.forEach((t) => db.run('DELETE FROM device_tokens WHERE token = ?', [t]));
  }
}

/**
 * Store a notification. Returns the new row, or null when one with the same
 * dedupe key already exists (so reminders are never sent twice).
 */
function create(db, { audience, userId = null, vendorId = null, type, title, body = {}, data = {}, dedupeKey = null }) {
  const id = uuid();
  const now = new Date().toISOString();
  const changed = db.run(
    `INSERT OR IGNORE INTO notifications (id, audience, user_id, vendor_id, type, title_en, title_ar, body_en, body_ar,
                                          data, dedupe_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, audience, userId, vendorId, type, title.en, title.ar || null, body.en || null, body.ar || null,
      JSON.stringify(data || {}), dedupeKey, now],
  );
  if (!changed) return null;
  const row = db.get('SELECT * FROM notifications WHERE id = ?', [id]);
  if (audience === 'customer' && userId) pushToUser(db, userId, row).catch(logError('Push'));
  if (audience === 'vendor' && vendorId) whatsappToVendor(db, vendorId, row).catch(logError('WhatsApp store'));
  return row;
}

/**
 * Every store notification (new order, payouts, ...) also goes to the store's
 * own mobile on WhatsApp from the Lavish Look number: the store's phone, else
 * its contact number. Once per notification. Off with WHATSAPP_VENDOR_ALERTS=off.
 */
async function whatsappToVendor(db, vendorId, row) {
  if (!whatsapp.enabled() || !config.whatsappVendorAlerts || !row) return null;
  const vendor = db.get('SELECT phone, contact_number FROM vendors WHERE id = ?', [vendorId]);
  const to = normalizePhone(vendor?.phone) || normalizePhone(vendor?.contact_number);
  if (!to) return null;
  const lang = config.whatsappVendorLang;
  const title = (lang === 'ar' && row.title_ar) || row.title_en;
  const body = (lang === 'ar' && row.body_ar) || row.body_en || title;
  let orderId = null;
  try { orderId = JSON.parse(row.data || '{}').orderId || null; } catch { /* no order */ }
  const id = uuid();
  const claimed = db.run(
    `INSERT OR IGNORE INTO whatsapp_messages (id, dedupe_key, order_id, to_phone, template, lang, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'sending', ?)`,
    [id, `vendor:${row.id}`, orderId, to, config.whatsappOrderTemplate, lang, new Date().toISOString()],
  );
  if (!claimed) return null;
  const result = await whatsapp.sendOrderUpdate({ to, lang, title, body });
  db.run('UPDATE whatsapp_messages SET status = ?, error = ?, meta_id = ? WHERE id = ?',
    [result.status, result.error || null, result.id || null, id]);
  return result;
}

/** The app account that placed an order (by user id, else by email). */
function customerUserId(db, order) {
  if (order.user_id) return order.user_id;
  if (!order.customer_email) return null;
  const row = db.get("SELECT id FROM users WHERE lower(email) = lower(?) AND role = 'customer'", [order.customer_email]);
  return row ? row.id : null;
}

/** The customer's app language: their latest phone, else the gift's, else the default. */
function customerLang(db, userId, order) {
  const device = userId ? db.get('SELECT lang FROM device_tokens WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1', [userId]) : null;
  const lang = device?.lang || order?.gift_lang || config.whatsappDefaultLang;
  return lang === 'ar' ? 'ar' : 'en';
}

/**
 * The same order message the app shows, also sent to the customer's WhatsApp
 * number (from the Lavish Look business number). Works for guest orders too.
 * Sent once per `key`; does nothing until WhatsApp is set up.
 */
async function whatsappToCustomer(db, order, { key, title, body, userId }) {
  if (!whatsapp.enabled() || !config.whatsappOrderUpdates) return null;
  const to = normalizePhone(order?.customer_phone);
  if (!to) return null;
  const lang = customerLang(db, userId, order);
  const id = uuid();
  const claimed = db.run(
    `INSERT OR IGNORE INTO whatsapp_messages (id, dedupe_key, order_id, to_phone, template, lang, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'sending', ?)`,
    [id, key, order.id, to, config.whatsappOrderTemplate, lang, new Date().toISOString()],
  );
  if (!claimed) return null;
  const result = await whatsapp.sendOrderUpdate({ to, lang, title: title[lang] || title.en, body: body[lang] || body.en });
  db.run('UPDATE whatsapp_messages SET status = ?, error = ?, meta_id = ? WHERE id = ?',
    [result.status, result.error || null, result.id || null, id]);
  return result;
}

function orderItemsWithNames(db, orderId) {
  return db.all(
    `SELECT oi.*, p.name AS product_name FROM order_items oi
       LEFT JOIN products p ON p.id = oi.product_id WHERE oi.order_id = ?`,
    [orderId],
  );
}

/** A paid order: tell the customer, every store in it, and the admins. */
async function orderPaid(db, orderId) {
  const order = db.get('SELECT * FROM orders WHERE id = ?', [orderId]);
  if (!order) return;
  const items = orderItemsWithNames(db, orderId);
  const ref = shortId(order.id);
  const vendorIds = [...new Set(items.map((i) => i.vendor_id))];
  const vendors = Object.fromEntries(vendorIds.map((vId) => [vId, db.get('SELECT id, name, email FROM vendors WHERE id = ?', [vId]) || { id: vId, name: vId }]));

  const userId = customerUserId(db, order);
  const placed = {
    title: { en: 'Order placed', ar: 'تم استلام طلبك' },
    body: {
      en: `Thank you! Your order #${ref} (${omr(order.total)}) is confirmed. We'll tell you when it's on its way.`,
      ar: `شكراً لك! تم تأكيد طلبك رقم #${ref} بقيمة ${omrAr(order.total)}. سنخبرك عندما يكون في الطريق.`,
    },
  };
  if (userId) {
    create(db, {
      audience: 'customer', userId, type: 'order_placed', dedupeKey: `order-placed:${order.id}`, ...placed, data: { orderId: order.id },
    });
  }
  await whatsappToCustomer(db, order, { key: `order-placed:${order.id}`, userId, ...placed }).catch(logError('WhatsApp order'));

  vendorIds.forEach((vId) => {
    const mine = items.filter((i) => i.vendor_id === vId);
    const count = mine.reduce((s, i) => s + (Number(i.quantity) || 0), 0);
    const amount = mine.reduce((s, i) => s + (Number(i.line_total) || 0), 0);
    const names = mine.map((i) => i.product_name).filter(Boolean).slice(0, 3).join(', ');
    const giftEn = order.is_gift ? ' 🎁 This is a gift: wrap it, add the card message and leave out the price.' : '';
    const giftAr = order.is_gift ? ' 🎁 هذا الطلب هدية: غلّفه وأضف رسالة البطاقة ولا تضع السعر.' : '';
    create(db, {
      audience: 'vendor', vendorId: vId, type: 'new_order', dedupeKey: `new-order:${order.id}:${vId}`,
      title: { en: `New order #${ref}${order.is_gift ? ' 🎁' : ''}`, ar: `طلب جديد #${ref}${order.is_gift ? ' 🎁' : ''}` },
      body: {
        en: `${count} item(s) · ${omr(amount)}${names ? ` · ${names}` : ''}. Set it to Preparing when you start.${giftEn}`,
        ar: `${count} قطعة · ${omrAr(amount)}${names ? ` · ${names}` : ''}. غيّر الحالة إلى قيد التجهيز عند البدء.${giftAr}`,
      },
      data: { orderId: order.id },
    });
  });

  create(db, {
    audience: 'admin', type: 'new_order', dedupeKey: `new-order:${order.id}:admin`,
    title: { en: `New order #${ref}`, ar: `طلب جديد #${ref}` },
    body: {
      en: `${omr(order.total)} · ${vendorIds.map((v) => vendors[v].name).join(', ')}`,
      ar: `${omrAr(order.total)} · ${vendorIds.map((v) => vendors[v].name).join('، ')}`,
    },
    data: { orderId: order.id },
  });

  await giftPaid(db, order).catch(logError('Gift message'));

  if (order.customer_email) {
    await email.sendOrderConfirmation({
      email: order.customer_email, orderId: order.id, total: order.total, items, shippingAddress: order.shipping_address,
    });
  }
  for (const vId of vendorIds) {
    if (vendors[vId].email) {
      await email.sendSaleNotification({
        vendorEmail: vendors[vId].email, vendorName: vendors[vId].name, orderId: order.id, items: items.filter((i) => i.vendor_id === vId),
      });
    }
  }
}

/** App accounts (customers) whose saved mobile is this number. */
function customersWithPhone(db, phone) {
  if (!phone) return [];
  const last = phone.replace(/\D/g, '').slice(-7);
  return db.all("SELECT id, phone FROM users WHERE role = 'customer' AND phone IS NOT NULL AND phone != ''")
    .filter((u) => u.phone.replace(/\D/g, '').endsWith(last) && normalizePhone(u.phone) === phone)
    .map((u) => u.id);
}

/**
 * A paid gift: tell the recipient once (WhatsApp from the Lavish Look number,
 * plus the app if they have an account with that mobile), then tell the buyer
 * whether the WhatsApp message went out.
 */
async function giftPaid(db, order) {
  if (!order?.is_gift || !order.gift_token || !order.gift_recipient_phone) return;
  // The payment can be reported twice (webhook + return page): claim it once.
  const claimed = db.run('UPDATE orders SET gift_notified_at = ? WHERE id = ? AND gift_notified_at IS NULL',
    [new Date().toISOString(), order.id]);
  if (!claimed) return;

  const name = order.gift_recipient_name || '';
  const sender = order.gift_sender_name || '';
  const note = order.gift_message ? ` “${order.gift_message}”` : '';
  const link = giftLink(order.gift_token);

  customersWithPhone(db, order.gift_recipient_phone)
    .filter((userId) => userId !== order.user_id)
    .forEach((userId) => create(db, {
      audience: 'customer', userId, type: 'gift_received', dedupeKey: `gift-received:${order.id}:${userId}`,
      title: { en: 'You received a gift 🎁', ar: 'وصلتك هدية 🎁' },
      body: {
        en: `${sender || 'Someone'} sent you a gift from Lavish Look.${note}`,
        ar: `${sender || 'شخص عزيز'} أرسل لك هدية من لافيش لوك.${note}`,
      },
      data: { giftToken: order.gift_token },
    }));

  const result = await whatsapp.sendGift({
    to: order.gift_recipient_phone,
    lang: order.gift_lang,
    recipientName: name,
    senderName: sender,
    message: order.gift_message,
    token: order.gift_token,
    link,
  });
  db.run('UPDATE orders SET gift_whatsapp_status = ? WHERE id = ?', [result.status, order.id]);

  const buyerId = customerUserId(db, order);
  const sent = result.status === 'sent';
  if (sent) {
    await whatsappToCustomer(db, order, {
      key: `gift-sent:${order.id}`,
      userId: buyerId,
      title: { en: 'Your gift is on its way 🎁', ar: 'هديتك في الطريق 🎁' },
      body: { en: `We sent ${name} a WhatsApp message from Lavish Look with your note.`, ar: `أرسلنا إلى ${name} رسالة واتساب من لافيش لوك مع رسالتك.` },
    }).catch(logError('WhatsApp gift sent'));
  }
  if (!buyerId) return;
  create(db, {
    audience: 'customer', userId: buyerId, type: 'gift_sent', dedupeKey: `gift-sent:${order.id}`,
    title: sent ? { en: 'Your gift is on its way 🎁', ar: 'هديتك في الطريق 🎁' } : { en: 'Share your gift 🎁', ar: 'شارك هديتك 🎁' },
    body: sent
      ? {
        en: `We sent ${name} a WhatsApp message from Lavish Look with your note.`,
        ar: `أرسلنا إلى ${name} رسالة واتساب من لافيش لوك مع رسالتك.`,
      }
      : {
        en: `Open the order to send ${name} the gift link on WhatsApp.`,
        ar: `افتح الطلب لإرسال رابط الهدية إلى ${name} عبر واتساب.`,
      },
    data: { orderId: order.id },
  });
}

const STEP_BODY = {
  processing: {
    en: (ref, store) => `Your order #${ref}${store ? ` from ${store}` : ''} is being prepared.`,
    ar: (ref, store) => `طلبك رقم #${ref}${store ? ` من ${store}` : ''} قيد التجهيز الآن.`,
  },
  shipped: {
    en: (ref, store) => `Your order #${ref}${store ? ` from ${store}` : ''} is with the delivery company and on its way.`,
    ar: (ref, store) => `طلبك رقم #${ref}${store ? ` من ${store}` : ''} مع شركة التوصيل وفي الطريق إليك.`,
  },
  delivered: {
    en: (ref, store) => `Your order #${ref}${store ? ` from ${store}` : ''} has been delivered. Enjoy!`,
    ar: (ref, store) => `تم توصيل طلبك رقم #${ref}${store ? ` من ${store}` : ''}. نتمنى أن ينال إعجابك!`,
  },
  cancelled: {
    en: (ref, store) => `Your order #${ref}${store ? ` from ${store}` : ''} was cancelled.`,
    ar: (ref, store) => `تم إلغاء طلبك رقم #${ref}${store ? ` من ${store}` : ''}.`,
  },
};

const STEP_TITLE = {
  processing: { en: 'Your order is being prepared', ar: 'طلبك قيد التجهيز' },
  shipped: { en: 'Your order is on its way', ar: 'طلبك في الطريق إليك' },
  delivered: { en: 'Your order has arrived', ar: 'وصل طلبك' },
  cancelled: { en: 'Order cancelled', ar: 'تم إلغاء الطلب' },
};

/**
 * A store (vendorId) or an admin (vendorId null) moved an order to `status`.
 * The customer hears about the steps they care about.
 */
async function orderStepChanged(db, { order, vendorId, status, note }) {
  if (!CUSTOMER_STEPS.includes(status) || order.payment_status !== 'paid') return;
  const ref = shortId(order.id);
  const vendorCount = db.get('SELECT COUNT(DISTINCT vendor_id) AS n FROM order_items WHERE order_id = ?', [order.id])?.n || 1;
  // Name the store only when the order has several stores.
  const store = vendorId && vendorCount > 1 ? (db.get('SELECT name FROM vendors WHERE id = ?', [vendorId])?.name || '') : '';
  const userId = customerUserId(db, order);
  const extra = note ? ` (${note})` : '';
  const step = {
    title: STEP_TITLE[status],
    body: { en: STEP_BODY[status].en(ref, store) + extra, ar: STEP_BODY[status].ar(ref, store) + extra },
  };
  if (userId) {
    create(db, {
      audience: 'customer', userId, type: `order_${status}`, ...step,
      data: { orderId: order.id, status, vendorId: vendorId || null },
    });
  }
  await whatsappToCustomer(db, order, { key: `order-${status}:${order.id}:${vendorId || 'all'}`, userId, ...step })
    .catch(logError('WhatsApp order'));
  if (order.customer_email) {
    await email.sendStatusUpdate({ email: order.customer_email, orderId: order.id, status, note, storeName: store });
  }
}

function adminEmails(db) {
  return db.all("SELECT email FROM users WHERE role = 'admin' AND COALESCE(status, 'active') != 'disabled'").map((r) => r.email);
}

function vendorEmails(db, vendorId) {
  const vendor = db.get('SELECT name, email FROM vendors WHERE id = ?', [vendorId]) || {};
  const users = db.all("SELECT email FROM users WHERE vendor_id = ? AND role = 'vendor' AND COALESCE(status, 'active') != 'disabled'", [vendorId]);
  return { name: vendor.name, emails: [...new Set([vendor.email, ...users.map((u) => u.email)].filter(Boolean).map((e) => e.toLowerCase()))] };
}

/**
 * Payout reminders for one week/month (the period containing `date`).
 * Admins get "pay store X amount Y"; each store gets what it will receive.
 * Only stores with money still unpaid are included. Without `force`, each
 * period is reminded only once.
 */
async function payoutReminders(db, { period = 'week', date, force = false } = {}) {
  const st = statement(db, { period, date });
  const bounds = st.period;
  const stores = st.vendors
    .map((v) => ({ ...v, amount: Math.round((v.due + v.olderDue) * 1000) / 1000 }))
    .filter((v) => v.amount > 0);
  const stamp = force ? `:${Date.now()}` : '';
  const key = `${bounds.type}:${bounds.start}`;
  const range = `${bounds.start} → ${bounds.end}`;
  const kind = bounds.type === 'month' ? { en: 'month', ar: 'الشهر' } : { en: 'week', ar: 'الأسبوع' };
  let created = 0;
  const emailed = [];

  for (const s of stores) {
    const data = { vendorId: s.vendorId, period: bounds.type, date: bounds.start, amount: s.amount };
    const adminRow = create(db, {
      audience: 'admin', type: 'payout_due', dedupeKey: `payout-due:${key}:${s.vendorId}${stamp}`,
      title: { en: `Pay ${s.name} ${omr(s.amount)}`, ar: `ادفع لمتجر ${s.name} مبلغ ${omrAr(s.amount)}` },
      body: {
        en: `For the ${kind.en} ${range}: ${s.orders} order(s), sales ${omr(s.sales)}, Lavish commission ${omr(s.commission)}.`,
        ar: `عن ${kind.ar} ${range}: ${s.orders} طلب، المبيعات ${omrAr(s.sales)}، عمولة لافيش ${omrAr(s.commission)}.`,
      },
      data,
    });
    const vendorRow = create(db, {
      audience: 'vendor', vendorId: s.vendorId, type: 'payout_upcoming', dedupeKey: `payout-upcoming:${key}:${s.vendorId}${stamp}`,
      title: { en: `You will receive ${omr(s.amount)} from Lavish`, ar: `ستستلم ${omrAr(s.amount)} من لافيش` },
      body: {
        en: `${kind.en[0].toUpperCase()}${kind.en.slice(1)} ${range}: ${s.orders} order(s), ${s.items} item(s), sales ${omr(s.sales)}, Lavish commission (${s.commissionRate}%) ${omr(s.commission)}. You get ${omr(s.amount)}.`,
        ar: `${kind.ar} ${range}: ${s.orders} طلب، ${s.items} قطعة، المبيعات ${omrAr(s.sales)}، عمولة لافيش (${s.commissionRate}%) ${omrAr(s.commission)}. صافي مستحقاتك ${omrAr(s.amount)}.`,
      },
      data,
    });
    if (adminRow || vendorRow) created += 1;
    if (vendorRow) {
      const { name, emails } = vendorEmails(db, s.vendorId);
      if (emails.length) {
        await email.sendPayoutReminderVendor({ to: emails, vendorName: name || s.name, period: bounds, summary: s });
      }
    }
    if (adminRow) emailed.push(s);
  }
  const total = Math.round(stores.reduce((sum, s) => sum + s.amount, 0) * 1000) / 1000;
  if (emailed.length) {
    const to = adminEmails(db);
    if (to.length) await email.sendPayoutReminderAdmin({ to, period: bounds, stores: emailed, total });
  }
  return { period: bounds, stores: stores.map((s) => ({ vendorId: s.vendorId, name: s.name, amount: s.amount })), total, created };
}

function reminderSchedule(db) {
  const value = getSetting(db, 'payout_reminders', 'week');
  return REMINDER_SCHEDULES.includes(value) ? value : 'week';
}

/** The last finished week/month (Oman time) for `type`. */
function lastFinished(type, now = new Date()) {
  const current = periodBounds(type, omanDay(now));
  return periodBounds(type, current.previous);
}

/** Called on a timer: remind once for each finished period that is switched on. */
async function runDueReminders(db, now = new Date()) {
  const schedule = reminderSchedule(db);
  if (schedule === 'off') return [];
  const types = schedule === 'both' ? ['week', 'month'] : [schedule];
  const out = [];
  for (const type of types) {
    out.push(await payoutReminders(db, { period: type, date: lastFinished(type, now).start }));
  }
  return out;
}

/** Admin has paid a store. */
async function payoutPaid(db, payout) {
  if (!payout) return;
  create(db, {
    audience: 'vendor', vendorId: payout.vendor_id, type: 'payout_paid', dedupeKey: `payout-paid:${payout.id}`,
    title: { en: `Lavish paid you ${omr(payout.amount)}`, ar: `قامت لافيش بدفع ${omrAr(payout.amount)} لك` },
    body: {
      en: payout.period_start
        ? `Payment for ${payout.period_start} → ${payout.period_end}: sales ${omr(payout.sales)}, commission ${omr(payout.commission)}.${payout.reference ? ` Reference: ${payout.reference}` : ''}`
        : `Payment sent.${payout.reference ? ` Reference: ${payout.reference}` : ''}`,
      ar: payout.period_start
        ? `دفعة الفترة ${payout.period_start} → ${payout.period_end}: المبيعات ${omrAr(payout.sales)}، العمولة ${omrAr(payout.commission)}.${payout.reference ? ` المرجع: ${payout.reference}` : ''}`
        : `تم إرسال الدفعة.${payout.reference ? ` المرجع: ${payout.reference}` : ''}`,
    },
    data: { payoutId: payout.id },
  });
  const { name, emails } = vendorEmails(db, payout.vendor_id);
  if (emails.length) await email.sendPayoutPaid({ to: emails, vendorName: name, payout });
}

module.exports = {
  REMINDER_SCHEDULES,
  create,
  serialize,
  customerUserId,
  orderPaid,
  giftPaid,
  customersWithPhone,
  whatsappToCustomer,
  whatsappToVendor,
  orderStepChanged,
  payoutReminders,
  payoutPaid,
  reminderSchedule,
  lastFinished,
  runDueReminders,
  label,
};
