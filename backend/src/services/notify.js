// Notifications (1.7.0): one place that decides who hears about what.
//
// Channels (owner, 2026-12-12, server 1.19.0):
//   - Phone app (push + the app's list) for everything customers hear about.
//   - Email ONLY to stores: "New order" and "We paid you" (+ PDF invoice).
//     No emails to customers, no payout-reminder emails.
//   - WhatsApp off for now.
// The words and a "Send" switch per channel are in the dashboard "Messages".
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
const plans = require('../lib/plans');
const tailoring = require('../lib/tailoring');
const { v4: uuid } = require('uuid');
const email = require('./email');
const push = require('./push');
const whatsapp = require('./whatsapp');
const orderInvoice = require('../lib/orderInvoice');
const { normalizePhone, giftLink, waitingForChoice, waitingForAddress, giftOnHold } = require('../lib/gift');
const { label, CUSTOMER_STEPS } = require('../lib/orderStatus');
const { getSetting } = require('../lib/settings');
const { statement, periodBounds, omanDay } = require('../lib/payouts');
const texts = require('../lib/messageTexts');
const config = require('../config');
const { PUBLIC_PRODUCT_SQL } = require('../lib/catalog');
const { buildPayoutInvoice } = require('../lib/payoutInvoice');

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
  if (audience === 'customer' && userId) whatsappForCustomerNotification(db, userId, row).catch(logError('WhatsApp'));
  if (audience === 'vendor' && vendorId) whatsappToVendor(db, vendorId, row).catch(logError('WhatsApp store'));
  return row;
}

// --- WhatsApp (1.18.0 order updates + store alerts, 1.44.0 everything) ------
//
// Every message goes from the one Lavish Look WhatsApp number set up in the
// server .env (WHATSAPP_PROVIDER / WHATSAPP_TOKEN). Business-started chats need
// templates approved by Meta, so the phone app's title and text are sent inside
// the template `lavish_account_notice` (`lavish_order_info` with the order ref) ({{1}} title, {{2}} text), and the invoice
// inside `lavish_order_invoice` (PDF). See docs/WHATSAPP_GIFTS.md.

// 1.44.0 (owner): customers learn on WhatsApp that problems are reported in the app.
const COMPLAIN_IN_APP = {
  en: 'Anything wrong with a piece? Report it in the Lavish Look app: open the order and tap Report a problem under that piece, so it goes straight to its store.',
  ar: 'هل هناك مشكلة في قطعة؟ أبلغ عنها في تطبيق لافيش لوك: افتح الطلب واضغط الإبلاغ عن مشكلة تحت تلك القطعة لتصل إلى متجرها مباشرة.',
};
const WITH_COMPLAIN_NOTE = new Set(['order_placed', 'order_delivered']);

// Customer notifications that never go to WhatsApp: the receiver already got
// the gift template message (`lavish_gift`).
const WHATSAPP_SKIP = new Set(['gift_received']);

/** The "Messages" key behind a notification type (stores use "store_..." keys). */
function messageKeyFor(audience, type) {
  const known = (k) => texts.MESSAGES.some((m) => m.key === k);
  if (audience === 'vendor' && known(`store_${type}`)) return `store_${type}`;
  return known(type) ? type : null;
}

/** WhatsApp is set up, and the admin has not switched this message off. */
function whatsappWanted(db, audience, type) {
  if (!whatsapp.enabled()) return false;
  const key = messageKeyFor(audience, type);
  return key ? texts.isOn(db, key, 'whatsapp') : true;
}

/** Saves the message once per `key`, sends it, and saves Meta's answer. */
async function sendWhatsappOnce(db, { key, orderId = null, to, template, lang, send }) {
  const id = uuid();
  const claimed = db.run(
    `INSERT OR IGNORE INTO whatsapp_messages (id, dedupe_key, order_id, to_phone, template, lang, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'sending', ?)`,
    [id, key, orderId, to, template, lang, new Date().toISOString()],
  );
  if (!claimed) return null;
  const result = await send();
  db.run('UPDATE whatsapp_messages SET status = ?, error = ?, meta_id = ?, sent_at = ? WHERE id = ?',
    [result.status, result.error || null, result.id || null, new Date().toISOString(), id]);
  return result;
}

const orderIdOf = (row) => {
  try { return JSON.parse(row.data || '{}').orderId || null; } catch { return null; }
};

/**
 * Every store notification (new order, problems/complaints and their messages,
 * deliveries, payouts, ...) also goes to the store's own mobile on WhatsApp:
 * the store's phone, else its contact number. Once per notification.
 * Off with WHATSAPP_VENDOR_ALERTS=off, or per message in the dashboard.
 */
async function whatsappToVendor(db, vendorId, row) {
  if (!row || !config.whatsappVendorAlerts || !whatsappWanted(db, 'vendor', row.type)) return null;
  // A new order has its own message with the PDF and the customer's mobile (whatsappStoreOrder).
  if (row.type === 'new_order') return null;
  const vendor = db.get('SELECT phone, contact_number FROM vendors WHERE id = ?', [vendorId]);
  const to = normalizePhone(vendor?.phone) || normalizePhone(vendor?.contact_number);
  if (!to) return null;
  const lang = config.whatsappVendorLang;
  const title = (lang === 'ar' && row.title_ar) || row.title_en;
  const body = (lang === 'ar' && row.body_ar) || row.body_en || title;
  return sendWhatsappOnce(db, {
    key: `vendor:${row.id}`, orderId: orderIdOf(row), to, template: config.whatsappOrderTemplate, lang,
    send: () => whatsapp.sendOrderUpdate({ to, lang, title, body }),
  });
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
 * The customer's WhatsApp number: the mobile on their account, else (for their
 * own order) the mobile typed at checkout. Guests: the order's mobile.
 */
function customerPhone(db, userId, order) {
  const user = userId ? db.get('SELECT phone FROM users WHERE id = ?', [userId]) : null;
  const own = !userId || !order || order.user_id === userId || customerUserId(db, order) === userId;
  return normalizePhone(user?.phone) || (own ? normalizePhone(order?.customer_phone) : null);
}

/**
 * The same words as an app notification, sent to the customer's WhatsApp from
 * the Lavish Look number. Works for guest orders too (no userId: the order's
 * mobile). Sent once per `key`; does nothing until WhatsApp is set up.
 */
async function whatsappToCustomer(db, order, { key, type, title, body, userId }) {
  if (!config.whatsappOrderUpdates || WHATSAPP_SKIP.has(type) || !whatsappWanted(db, 'customer', type)) return null;
  const to = customerPhone(db, userId, order);
  if (!to) return null;
  const lang = customerLang(db, userId, order);
  const text = body[lang] || body.en;
  const words = WITH_COMPLAIN_NOTE.has(type) ? `${text} ${COMPLAIN_IN_APP[lang]}` : text;
  // 1.44.0: with an order, the message has a "See my order" button that opens the app on it.
  const withButton = Boolean(order?.id);
  return sendWhatsappOnce(db, {
    key, orderId: order?.id || null, to, lang,
    template: withButton ? config.whatsappOrderStatusTemplate : config.whatsappOrderTemplate,
    send: () => (withButton
      ? whatsapp.sendOrderStatus({ to, lang, ref: `#${shortId(order.id)}`, title: title[lang] || title.en, body: words, orderId: order.id })
      : whatsapp.sendOrderUpdate({ to, lang, title: title[lang] || title.en, body: words })),
  });
}

/** A customer's app notification, also on WhatsApp. */
async function whatsappForCustomerNotification(db, userId, row) {
  if (!row) return null;
  const orderId = orderIdOf(row);
  const order = orderId ? db.get('SELECT * FROM orders WHERE id = ?', [orderId]) : null;
  return whatsappToCustomer(db, order, {
    key: `customer:${row.id}`,
    type: row.type,
    userId,
    title: { en: row.title_en, ar: row.title_ar || row.title_en },
    body: { en: row.body_en || row.title_en, ar: row.body_ar || row.body_en || row.title_ar || row.title_en },
  });
}

/** Guests have no app: their order messages go only to WhatsApp. */
function whatsappToGuest(db, order, userId, msg) {
  if (userId) return Promise.resolve(null); // the app notification sends it
  return whatsappToCustomer(db, order, { ...msg, userId: null }).catch(logError('WhatsApp guest'));
}

/**
 * 1.44.0 (owner): a store's new order on WhatsApp: the PDF of its own part,
 * the customer's name and mobile (to reach them on WhatsApp), the pieces and
 * its total. Same switch as "New order (to the store)".
 */
async function whatsappStoreOrder(db, order, vendorId, mine) {
  if (!config.whatsappVendorAlerts || !whatsappWanted(db, 'vendor', 'new_order')) return null;
  const vendor = db.get('SELECT phone, contact_number FROM vendors WHERE id = ?', [vendorId]);
  const to = normalizePhone(vendor?.phone) || normalizePhone(vendor?.contact_number);
  if (!to) return null;
  const lang = config.whatsappVendorLang;
  const ar = lang === 'ar';
  let how = {};
  try { how = (JSON.parse(order.fulfillment || '{}') || {})[vendorId] || {}; } catch { how = {}; }
  const amount = mine.reduce((s, i) => s + (Number(i.line_total) || 0), 0) + (Number(how.fee) || 0);
  // 1.52.0: made-to-measure lines list every measurement.
  const made = (i) => { const t = tailoring.text(i.measurements, lang); return t ? ` [${ar ? 'تفصيل' : 'Tailoring'}: ${t}]` : ''; };
  const items = mine.map((i) => `${Number(i.quantity) || 1} × ${i.product_name || (ar ? 'قطعة' : 'Item')}${[i.size, i.color].filter(Boolean).length ? ` (${[i.size, i.color].filter(Boolean).join(', ')})` : ''}${made(i)}`)
    .join(ar ? '، ' : ', ');
  const name = orderInvoice.customerName(db, order) || (ar ? 'عميل' : 'Customer');
  const giftFor = order.is_gift ? (ar ? ` (هدية لـ ${order.gift_recipient_name || ''})` : ` (gift for ${order.gift_recipient_name || 'someone'})`) : '';
  const pickup = how.mode === 'pickup' ? (ar ? ' · استلام من المتجر' : ' · pickup') : '';
  return sendWhatsappOnce(db, {
    key: `store-order:${order.id}:${vendorId}`, orderId: order.id, to, template: config.whatsappStoreOrderTemplate, lang,
    send: () => whatsapp.sendStoreOrder({
      to, lang, ref: `#${shortId(order.id)}`,
      customer: `${name}${giftFor}`,
      mobile: normalizePhone(order.customer_phone) || '-',
      items: `${items}${pickup}`,
      total: ar ? omrAr(amount) : omr(amount),
      link: orderInvoice.invoiceLink(order.id, vendorId), filename: orderInvoice.invoiceFileName(order.id, vendorId),
    }),
  });
}

/**
 * 1.44.0: the invoice PDF on WhatsApp once an order is paid (buyer only,
 * gifts too). Off with WHATSAPP_INVOICES=off.
 */
async function whatsappInvoice(db, order, userId) {
  if (!whatsapp.enabled() || !config.whatsappInvoices || order.payment_status !== 'paid') return null;
  const to = customerPhone(db, userId, order);
  if (!to) return null;
  const lang = customerLang(db, userId, order);
  const total = lang === 'ar' ? omrAr(order.total) : omr(order.total);
  return sendWhatsappOnce(db, {
    key: `invoice:${order.id}`, orderId: order.id, to, template: config.whatsappInvoiceTemplate, lang,
    send: () => whatsapp.sendInvoice({
      to, lang, ref: `#${shortId(order.id)}`, total,
      link: orderInvoice.invoiceLink(order.id), filename: orderInvoice.invoiceFileName(order.id),
    }),
  });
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
  // Words the admin can change in the dashboard "Messages" (1.17.0).
  const placed = texts.render(db, 'order_placed', {
    en: { order: `#${ref}`, total: omr(order.total) },
    ar: { order: `#${ref}`, total: omrAr(order.total) },
  });
  if (userId && texts.isOn(db, 'order_placed', 'app')) {
    create(db, {
      audience: 'customer', userId, type: 'order_placed', dedupeKey: `order-placed:${order.id}`,
      ...placed,
      data: { orderId: order.id },
    });
  }
  await whatsappToGuest(db, order, userId, { key: `order-placed:${order.id}`, type: 'order_placed', ...placed });
  await whatsappInvoice(db, order, userId).catch(logError('WhatsApp invoice'));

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

  // A gift whose receiver picks size and colour: stores hear once they have
  // picked (1.33.0, giftChosen), so nobody prepares the wrong size. Same
  // while the receiver has not typed the address (1.38.0, giftAddressAdded).
  if (giftOnHold(order)) return;
  await tellStores(db, order, items);
}

/** Every store in a paid order: "New order" in the dashboard and by email. */
async function tellStores(db, order, items) {
  const ref = shortId(order.id);
  const vendorIds = [...new Set(items.map((i) => i.vendor_id))];
  const vendors = Object.fromEntries(vendorIds.map((vId) => [vId, db.get('SELECT id, name, email FROM vendors WHERE id = ?', [vId]) || { id: vId, name: vId }]));
  vendorIds.forEach((vId) => {
    const mine = items.filter((i) => i.vendor_id === vId);
    const count = mine.reduce((s, i) => s + (Number(i.quantity) || 0), 0);
    const amount = mine.reduce((s, i) => s + (Number(i.line_total) || 0), 0);
    const names = mine.map((i) => i.product_name).filter(Boolean).slice(0, 3).join(', ');
    const giftEn = order.is_gift ? ' 🎁 This is a gift: wrap it, add the card message and leave out the price.' : '';
    const giftAr = order.is_gift ? ' 🎁 هذا الطلب هدية: غلّفه وأضف رسالة البطاقة ولا تضع السعر.' : '';
    const msg = texts.render(db, 'store_new_order', {
      en: { order: `#${ref}`, count, amount: omr(amount), products: names, gift: giftEn },
      ar: { order: `#${ref}`, count, amount: omrAr(amount), products: names, gift: giftAr },
    });
    if (order.is_gift) {
      msg.title.en = `${msg.title.en} 🎁`;
      msg.title.ar = `${msg.title.ar} 🎁`;
    }
    if (texts.isOn(db, 'store_new_order', 'app')) {
      create(db, {
        audience: 'vendor', vendorId: vId, type: 'new_order', dedupeKey: `new-order:${order.id}:${vId}`,
        ...msg,
        data: { orderId: order.id },
      });
    }
    whatsappStoreOrder(db, order, vId, mine).catch(logError('WhatsApp store order'));
  });

  // Customers get no email (owner, 2026-12-12): only the phone app.
  if (!texts.isOn(db, 'store_new_order', 'email')) return;
  let how = {};
  try { how = JSON.parse(order.fulfillment || '{}') || {}; } catch (_e) { how = {}; }
  for (const vId of vendorIds) {
    if (!vendors[vId].email) continue;
    const giftEn = order.is_gift ? ' This order is a gift: wrap it, add the card message and leave out the price.' : '';
    const giftAr = order.is_gift ? ' هذا الطلب هدية: غلّفه وأضف رسالة البطاقة ولا تضع السعر.' : '';
    const mail = texts.renderEmail(db, 'store_new_order', {
      en: { order: `#${ref}`, store: vendors[vId].name || '', gift: giftEn },
      ar: { order: `#${ref}`, store: vendors[vId].name || '', gift: giftAr },
    });
    await email.sendSaleNotification({
      vendorEmail: vendors[vId].email, orderId: order.id, items: items.filter((i) => i.vendor_id === vId), texts: mail,
      fulfillment: how[vId] === 'pickup' ? 'pickup' : 'delivery',
    });
  }
}

/** The gift's receiver picked size and colour: now the stores can prepare it. */
async function giftChosen(db, orderId) {
  const order = db.get('SELECT * FROM orders WHERE id = ?', [orderId]);
  if (!order || order.payment_status !== 'paid') return;
  // 1.38.0: still waiting for the address: the stores hear after that.
  if (!waitingForAddress(order)) await tellStores(db, order, orderItemsWithNames(db, orderId));
  const buyerId = customerUserId(db, order);
  if (buyerId) {
    const name = order.gift_recipient_name || '';
    create(db, {
      audience: 'customer', userId: buyerId, type: 'gift_chosen', dedupeKey: `gift-chosen:${order.id}`,
      title: { en: `${name} chose the size 🎁`, ar: 'تم اختيار المقاس للهدية 🎁' },
      body: { en: 'The store is preparing your gift now.', ar: 'المتجر يجهّز هديتك الآن.' },
      data: { orderId: order.id },
    });
  }
}

/** 1.38.0: the gift's receiver typed where to deliver it. */
async function giftAddressAdded(db, orderId) {
  const order = db.get('SELECT * FROM orders WHERE id = ?', [orderId]);
  if (!order || order.payment_status !== 'paid') return;
  if (!waitingForChoice(order)) await tellStores(db, order, orderItemsWithNames(db, orderId));
  const buyerId = customerUserId(db, order);
  if (buyerId) {
    const name = order.gift_recipient_name || '';
    create(db, {
      audience: 'customer', userId: buyerId, type: 'gift_chosen', dedupeKey: `gift-address:${order.id}`,
      title: { en: `${name} added the address 🎁`, ar: 'تمت إضافة عنوان التوصيل للهدية 🎁' },
      body: { en: 'The store can now prepare and deliver your gift.', ar: 'يمكن للمتجر الآن تجهيز هديتك وتوصيلها.' },
      data: { orderId: order.id },
    });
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

/** "You received a gift" on one account's phones (once per gift and account). */
function tellGiftReceiver(db, order, userId, received = null) {
  if (!texts.isOn(db, 'gift_received', 'app')) return null;
  const sender = order.gift_sender_name || '';
  const note = order.gift_message ? ` “${order.gift_message}”` : '';
  const words = received || texts.render(db, 'gift_received', {
    en: { sender: sender || 'Someone', gift_message: note },
    ar: { sender: sender || 'شخص عزيز', gift_message: note },
  });
  return create(db, {
    audience: 'customer', userId, type: 'gift_received', dedupeKey: `gift-received:${order.id}:${userId}`,
    ...words,
    data: { giftToken: order.gift_token },
  });
}

/**
 * 1.33.0: gifts sent to this account's mobile before the person had the app,
 * had signed in, or had added that number. Called when a phone signs up for
 * push and when the account's mobile changes. Only paid gifts from the last
 * 30 days that are not delivered or cancelled; each is told once.
 */
function catchUpGifts(db, userId) {
  const user = db.get("SELECT phone FROM users WHERE id = ? AND role = 'customer'", [userId]);
  const phone = normalizePhone(user?.phone);
  if (!phone) return 0;
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
  const orders = db.all(
    `SELECT * FROM orders WHERE is_gift = 1 AND payment_status = 'paid' AND gift_recipient_phone = ?
        AND COALESCE(status, '') NOT IN ('delivered', 'completed', 'cancelled', 'refunded')
        AND COALESCE(paid_at, created_at) >= ?`,
    [phone, since],
  );
  return orders.filter((o) => tellGiftReceiver(db, o, userId)).length;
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
  const received = texts.render(db, 'gift_received', {
    en: { sender: sender || 'Someone', gift_message: note },
    ar: { sender: sender || 'شخص عزيز', gift_message: note },
  });

  // Everyone signed in to the app with that mobile, the buyer too when they
  // sent it to their own number (1.33.0: before, the buyer was left out).
  customersWithPhone(db, order.gift_recipient_phone)
    .forEach((userId) => tellGiftReceiver(db, order, userId, received));

  // WhatsApp is off for now (owner, 2026-12-12): the buyer shares the link.
  const result = !texts.isOn(db, 'gift_received', 'whatsapp') ? { status: 'off' } : await whatsapp.sendGift({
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
    await whatsappToGuest(db, order, buyerId, { key: `gift-sent:${order.id}`, type: 'gift_sent', ...texts.render(db, 'gift_sent', { name }) });
  }
  if (!buyerId) return;
  if (!texts.isOn(db, sent ? 'gift_sent' : 'gift_share', 'app')) return;
  create(db, {
    audience: 'customer', userId: buyerId, type: 'gift_sent', dedupeKey: `gift-sent:${order.id}`,
    ...texts.render(db, sent ? 'gift_sent' : 'gift_share', { name }),
    data: { orderId: order.id },
  });
}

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
  // Words the admin can change in the dashboard "Messages" (1.17.0).
  const msg = texts.render(db, `order_${status}`, {
    en: { order: `#${ref}`, store, from_store: store ? ` from ${store}` : '' },
    ar: { order: `#${ref}`, store, from_store: store ? ` من ${store}` : '' },
  });
  const extra = note ? ` (${note})` : '';
  const step = { title: msg.title, body: { en: msg.body.en + extra, ar: msg.body.ar + extra } };
  if (userId && texts.isOn(db, `order_${status}`, 'app')) {
    create(db, {
      audience: 'customer', userId, type: `order_${status}`,
      title: msg.title,
      body: { en: msg.body.en + extra, ar: msg.body.ar + extra },
      data: { orderId: order.id, status, vendorId: vendorId || null },
    });
  }
  await whatsappToGuest(db, order, userId, { key: `order-${status}:${order.id}:${vendorId || 'all'}`, type: `order_${status}`, ...step });
  // No email to the customer (owner, 2026-12-12): the phone app only.
}

/**
 * 1.34.0: a delivery step from the driver link (or the store). Picked up and
 * Delivered reuse the order step messages (when the order lines moved); On
 * the way and Couldn't deliver have their own. The store's bell hears about
 * what the driver did.
 */
async function deliveryStep(db, { order, shipment, step, linesChanged, who }) {
  if (!order || order.payment_status !== 'paid') return;
  const { label: stepLabel, etaText, reasonLabel } = require('../lib/shipments');
  if (linesChanged && (step === 'picked_up' || step === 'delivered')) {
    await orderStepChanged(db, { order, vendorId: shipment.vendor_id, status: step === 'delivered' ? 'delivered' : 'shipped', note: null });
  }
  const ref = shortId(order.id);
  const vendorCount = db.get('SELECT COUNT(DISTINCT vendor_id) AS n FROM order_items WHERE order_id = ?', [order.id])?.n || 1;
  const store = vendorCount > 1 ? (db.get('SELECT name FROM vendors WHERE id = ?', [shipment.vendor_id])?.name || '') : '';
  const userId = customerUserId(db, order);
  const key = step === 'on_the_way' ? 'delivery_on_way' : step === 'failed' ? 'delivery_failed' : null;
  if (key && (!userId || texts.isOn(db, key, 'app'))) {
    const reason = (shipment.fail_reason || 'other').split(':')[0];
    const vals = (lang) => ({
      order: `#${ref}`,
      store,
      from_store: store ? (lang === 'ar' ? ` من ${store}` : ` from ${store}`) : '',
      driver: shipment.driver_name || (lang === 'ar' ? 'السائق' : 'The driver'),
      eta: etaText(shipment, lang),
      reason: reasonLabel(reason, lang),
    });
    const msg = texts.render(db, key, { en: vals('en'), ar: vals('ar') });
    if (userId) {
      create(db, {
        audience: 'customer', userId, type: key, title: msg.title, body: msg.body,
        data: { orderId: order.id, vendorId: shipment.vendor_id, shipmentId: shipment.id, status: step },
      });
    } else {
      await whatsappToGuest(db, order, null, { key: `${key}:${shipment.id}:${shipment.updated_at || Date.now()}`, type: key, ...msg });
    }
  }
  if (who === 'driver' && ['picked_up', 'delivered', 'failed'].includes(step) && texts.isOn(db, 'store_delivery_update', 'app')) {
    const note = step === 'failed'
      ? { en: reasonLabel((shipment.fail_reason || 'other').split(':')[0], 'en'), ar: reasonLabel((shipment.fail_reason || 'other').split(':')[0], 'ar') }
      : step === 'delivered' && shipment.received_by
        ? { en: `Received by ${shipment.received_by}`, ar: `استلمها ${shipment.received_by}` }
        : { en: etaText(shipment, 'en'), ar: etaText(shipment, 'ar') };
    const vals = (lang) => ({
      order: `#${ref}`, step: stepLabel(step, lang), driver: shipment.driver_name || shipment.company_name || (lang === 'ar' ? 'السائق' : 'Driver'), note: note[lang] || '',
    });
    const msg = texts.render(db, 'store_delivery_update', { en: vals('en'), ar: vals('ar') });
    create(db, {
      audience: 'vendor', vendorId: shipment.vendor_id, type: 'store_delivery_update', title: msg.title, body: msg.body,
      data: { orderId: order.id, shipmentId: shipment.id, status: step },
    });
  }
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
  }
  // Reminders stay in the dashboard bell; no reminder emails (owner, 2026-12-12).
  const total = Math.round(stores.reduce((sum, s) => sum + s.amount, 0) * 1000) / 1000;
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

/** Admin has paid a store: the store's bell, and an email with the PDF invoice. */
async function payoutPaid(db, payout) {
  if (!payout) return;
  const vendor = db.get('SELECT name FROM vendors WHERE id = ?', [payout.vendor_id]) || {};
  const period = payout.period_start
    ? { en: `${payout.period_start} to ${payout.period_end}`, ar: `${payout.period_start} إلى ${payout.period_end}` }
    : { en: 'your sales', ar: 'مبيعاتك' };
  const values = {
    en: { store: vendor.name || '', amount: omr(payout.amount), period: period.en, reference: payout.reference ? ` Reference: ${payout.reference}.` : '' },
    ar: { store: vendor.name || '', amount: omrAr(payout.amount), period: period.ar, reference: payout.reference ? ` المرجع: ${payout.reference}.` : '' },
  };
  if (texts.isOn(db, 'store_payout_paid', 'app')) {
    create(db, {
      audience: 'vendor', vendorId: payout.vendor_id, type: 'payout_paid', dedupeKey: `payout-paid:${payout.id}`,
      ...texts.render(db, 'store_payout_paid', values),
      data: { payoutId: payout.id },
    });
  }
  if (!texts.isOn(db, 'store_payout_paid', 'email')) return;
  const { emails } = vendorEmails(db, payout.vendor_id);
  if (!emails.length) return;
  let invoicePdf = null;
  try {
    invoicePdf = await buildPayoutInvoice(db, payout, vendor);
  } catch (e) {
    console.error('Payout invoice PDF failed:', e?.message || e);
  }
  const orders = db.get('SELECT COUNT(DISTINCT order_id) AS n FROM order_items WHERE payout_id = ?', [payout.id])?.n;
  await email.sendPayoutPaid({ to: emails, payout, texts: texts.renderEmail(db, 'store_payout_paid', values), invoicePdf, orders });
}

/**
 * Admin message to many people at once (1.19.0): all customers (phone app
 * list + push), all stores (dashboard bell) or everyone. Returns the counts.
 */
async function broadcast(db, { to, title, body, link = '', viaWhatsapp = false }) {
  const id = uuid();
  const now = new Date().toISOString();
  const data = JSON.stringify(link ? { broadcastId: id, link } : { broadcastId: id });
  const row = (audience, userId, vendorId) => [uuid(), audience, userId, vendorId, 'announcement', title.en, title.ar || null,
    body.en || null, body.ar || null, data, null, now];
  const sql = `INSERT INTO notifications (id, audience, user_id, vendor_id, type, title_en, title_ar, body_en, body_ar, data, dedupe_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
  const customers = ['customers', 'everyone'].includes(to)
    ? db.all("SELECT id FROM users WHERE role = 'customer' AND COALESCE(status, 'active') != 'disabled' AND email NOT LIKE '%@demo.lavishlook.app'").map((r) => r.id)
    : [];
  const stores = ['stores', 'everyone'].includes(to)
    ? db.all("SELECT id FROM vendors WHERE (status IS NULL OR status = 'active') AND id NOT LIKE 'v-demo-%'").map((r) => r.id)
    : [];
  db.transaction((exec) => {
    customers.forEach((uid) => exec(sql, row('customer', uid, null)));
    stores.forEach((vid) => exec(sql, row('vendor', null, vid)));
  });
  let phones = 0;
  if (customers.length && push.pushEnabled()) {
    const devices = db.all(
      `SELECT token, lang FROM device_tokens WHERE user_id IN (SELECT id FROM users WHERE role = 'customer' AND COALESCE(status, 'active') != 'disabled')`,
    );
    phones = devices.length;
    const byLang = devices.reduce((acc, d) => { (acc[d.lang === 'ar' ? 'ar' : 'en'] ||= []).push(d.token); return acc; }, {});
    const pushData = { type: 'announcement', ...(link ? { link } : {}) };
    for (const [lang, tokens] of Object.entries(byLang)) {
      for (let i = 0; i < tokens.length; i += 400) {
        const dead = await push.sendToTokens(tokens.slice(i, i + 400), {
          title: (lang === 'ar' && title.ar) || title.en,
          body: (lang === 'ar' && body.ar) || body.en || '',
          data: pushData,
        }).catch(() => []);
        dead.forEach((t) => db.run('DELETE FROM device_tokens WHERE token = ?', [t]));
      }
    }
  }
  // 1.44.0: also on WhatsApp from the Lavish Look number (Marketing template).
  const wa = viaWhatsapp && whatsapp.enabled() ? broadcastWhatsapp(db, id, { customers, stores, title, body }) : 0;
  return { broadcastId: id, customers: customers.length, stores: stores.length, phones, ...(viaWhatsapp ? { whatsapp: wa } : {}) };
}

/** Who "Send to many" reaches on WhatsApp: customers with a mobile, stores with a phone. */
function broadcastPhones(db, { customers = [], stores = [] }) {
  const seen = new Set();
  const out = [];
  customers.forEach((uid) => {
    const to = normalizePhone(db.get('SELECT phone FROM users WHERE id = ?', [uid])?.phone);
    if (to && !seen.has(to)) { seen.add(to); out.push({ to, lang: customerLang(db, uid, null) }); }
  });
  stores.forEach((vid) => {
    const v = db.get('SELECT phone, contact_number FROM vendors WHERE id = ?', [vid]);
    const to = normalizePhone(v?.phone) || normalizePhone(v?.contact_number);
    if (to && !seen.has(to)) { seen.add(to); out.push({ to, lang: config.whatsappVendorLang }); }
  });
  return out;
}

/**
 * The admin's message on WhatsApp: every number is put in a queue (saved in
 * the database, so a restart loses nothing) and `runWhatsappQueue` sends them
 * at a steady pace within Meta's daily limit. Returns how many are queued.
 */
function broadcastWhatsapp(db, id, { customers, stores, title, body }) {
  const list = broadcastPhones(db, { customers, stores });
  const now = new Date().toISOString();
  db.transaction((exec) => {
    list.forEach(({ to, lang }) => exec(
      `INSERT OR IGNORE INTO whatsapp_messages (id, dedupe_key, to_phone, template, lang, status, payload, broadcast_id, created_at)
       VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?)`,
      [uuid(), `broadcast:${id}:${to}`, to, config.whatsappAnnouncementTemplate, lang,
        JSON.stringify({ title: (lang === 'ar' && title.ar) || title.en, body: (lang === 'ar' && body.ar) || body.en || title.en }), id, now],
    ));
  });
  setImmediate(() => runWhatsappQueue(db).catch(logError('WhatsApp queue')));
  return list.length;
}

/** Different people we started a WhatsApp chat with in the last 24 hours. */
function whatsappPeopleToday(db, now = new Date()) {
  const since = new Date(now.getTime() - 24 * 3600000).toISOString();
  return db.get("SELECT COUNT(DISTINCT to_phone) AS n FROM whatsapp_messages WHERE status = 'sent' AND sent_at > ?", [since])?.n || 0;
}

let queueRunning = false;
/**
 * Sends queued "Send to many" messages, about 5 a second, and never more than
 * the daily limit of different people (orders and gifts count too and always
 * go first). What is left waits for the next run (every minute). Server load
 * is tiny: one small web request per message.
 */
async function runWhatsappQueue(db, { now = new Date(), pauseMs = 200 } = {}) {
  if (queueRunning || !whatsapp.enabled()) return 0;
  queueRunning = true;
  let sent = 0;
  try {
    const room = Math.max(0, config.whatsappDailyLimit - whatsappPeopleToday(db, now));
    if (!room) return 0;
    const rows = db.all("SELECT * FROM whatsapp_messages WHERE status = 'queued' ORDER BY created_at LIMIT ?", [Math.min(room, 600)]);
    for (const row of rows) {
      let p = {};
      try { p = JSON.parse(row.payload || '{}'); } catch { p = {}; }
      db.run("UPDATE whatsapp_messages SET status = 'sending' WHERE id = ? AND status = 'queued'", [row.id]);
      const result = await whatsapp.sendAnnouncement({ to: row.to_phone, lang: row.lang, title: p.title, body: p.body });
      db.run('UPDATE whatsapp_messages SET status = ?, error = ?, meta_id = ?, sent_at = ? WHERE id = ?',
        [result.status, result.error || null, result.id || null, new Date().toISOString(), row.id]);
      sent += 1;
      if (pauseMs) await new Promise((r) => setTimeout(r, pauseMs));
    }
  } finally {
    queueRunning = false;
  }
  return sent;
}

/** How a "Send to many" is doing on WhatsApp: sent, waiting, failed. */
function broadcastProgress(db, broadcastId) {
  const rows = db.all('SELECT status, COUNT(*) AS n FROM whatsapp_messages WHERE broadcast_id = ? GROUP BY status', [broadcastId]);
  const by = Object.fromEntries(rows.map((r) => [r.status, r.n]));
  return { sent: by.sent || 0, waiting: (by.queued || 0) + (by.sending || 0), failed: by.failed || 0 };
}

/**
 * Followers of a store hear about its new products (1.21.0).
 *
 * Products are announced in batches: we wait until the store has not added
 * anything for `waitMinutes` (so 5 pieces added in one sitting make ONE
 * notification), and a store alerts its followers at most once every
 * `gapHours`. Only followers who keep the store's bell on get it.
 */
async function runFollowAlerts(db, now = new Date(), {
  waitMinutes = config.followAlertWaitMinutes,
  gapHours = config.followAlertGapHours,
} = {}) {
  const nowIso = now.toISOString();
  const sent = [];
  const vendors = db.all("SELECT id, name, followers_notified_at FROM vendors WHERE status IS NULL OR status = 'active'");
  const planCache = plans.loadPlans(db);
  for (const vendor of vendors) {
    // 1.32.0: "New in" alerts are part of the store's plan.
    if (!plans.vendorAccess(db, vendor.id, planCache).features.follower_alerts) continue;
    const followers = db.all('SELECT user_id FROM store_follows WHERE vendor_id = ? AND alerts = 1', [vendor.id]).map((r) => r.user_id);
    // No one to tell (or first time we see the store): start counting from now,
    // so a later follower is never sent a pile of old products.
    if (!followers.length || !vendor.followers_notified_at) {
      db.run('UPDATE vendors SET followers_notified_at = ? WHERE id = ?', [nowIso, vendor.id]);
      continue;
    }
    const since = vendor.followers_notified_at;
    const products = db.all(
      `SELECT id, name, created_at FROM products WHERE vendor_id = ? AND ${PUBLIC_PRODUCT_SQL} AND created_at > ?
        ORDER BY created_at ASC`,
      [vendor.id, since],
    );
    if (!products.length) continue;
    const newest = products[products.length - 1].created_at;
    if (now - new Date(newest) < waitMinutes * 60000) continue; // still adding
    if (now - new Date(since) < gapHours * 3600000) continue; // told them recently
    const count = products.length;
    const names = products.slice(-3).reverse().map((p) => p.name).filter(Boolean);
    const msg = texts.render(db, 'store_new_products', {
      en: { store: vendor.name, count, products: names.join(', ') },
      ar: { store: vendor.name, count, products: names.join('، ') },
    });
    const data = { vendorId: vendor.id, ...(count === 1 ? { productId: products[0].id } : {}), count };
    followers.forEach((userId) => create(db, {
      audience: 'customer', userId, type: 'store_new_products',
      dedupeKey: `follow:${vendor.id}:${newest}:${userId}`,
      ...msg,
      data,
    }));
    db.run('UPDATE vendors SET followers_notified_at = ? WHERE id = ?', [newest, vendor.id]);
    sent.push({ vendorId: vendor.id, count, followers: followers.length });
  }
  return sent;
}

// --- 1.37.0: order problems (complaints, returns, refunds) ---------------

const REASON_WORDS = {
  not_arrived: { en: "didn't arrive", ar: 'لم يصل' },
  wrong_item: { en: 'wrong item', ar: 'قطعة خاطئة' },
  damaged: { en: 'damaged', ar: 'تالف' },
  not_as_described: { en: 'not as described', ar: 'ليس كما في الوصف' },
  wrong_size: { en: 'wrong size or colour', ar: 'مقاس أو لون خاطئ' },
  missing_parts: { en: 'something is missing', ar: 'ينقصه شيء' },
  other: { en: 'other problem', ar: 'مشكلة أخرى' },
};

function problemContext(db, problem) {
  const order = db.get('SELECT * FROM orders WHERE id = ?', [problem.order_id]) || { id: problem.order_id };
  const item = db.get(
    'SELECT oi.*, p.name AS product_name FROM order_items oi LEFT JOIN products p ON p.id = oi.product_id WHERE oi.id = ?',
    [problem.item_id],
  ) || {};
  const store = db.get('SELECT name FROM vendors WHERE id = ?', [problem.vendor_id])?.name || '';
  return { order, item, store, ref: `#${shortId(order.id)}`, product: item.product_name || '' };
}

/** Words for how a problem ended, in both languages. */
function outcomeWords(problem) {
  const amount = Number(problem.refund_amount) || 0;
  if (problem.outcome === 'refund') {
    return { en: `${omr(amount)} will be refunded to you.`, ar: `سيتم رد ${omrAr(amount)} لك.` };
  }
  if (problem.outcome === 'replacement') {
    return { en: 'The store will send you a replacement.', ar: 'سيرسل المتجر لك قطعة بديلة.' };
  }
  return { en: 'No refund or replacement this time.', ar: 'لا يوجد استرداد أو استبدال هذه المرة.' };
}

/** New problem: the store's bell (with the answer-by date) and the admins. */
function problemReported(db, problem) {
  const c = problemContext(db, problem);
  const r = REASON_WORDS[problem.reason] || REASON_WORDS.other;
  const due = String(problem.store_due_at || '').slice(0, 10);
  if (texts.isOn(db, 'store_problem_new', 'app')) {
    create(db, {
      audience: 'vendor', vendorId: problem.vendor_id, type: 'problem_new', dedupeKey: `problem-new:${problem.id}`,
      ...texts.render(db, 'store_problem_new', {
        en: { order: c.ref, product: c.product, reason: r.en, due },
        ar: { order: c.ref, product: c.product, reason: r.ar, due },
      }),
      data: { orderId: problem.order_id, problemId: problem.id },
    });
  }
  create(db, {
    audience: 'admin', type: 'problem_new', dedupeKey: `problem-new:${problem.id}:admin`,
    title: { en: `Problem reported · ${c.store}`, ar: `بلاغ مشكلة · ${c.store}` },
    body: { en: `Order ${c.ref} · ${c.product}: ${r.en}`, ar: `الطلب ${c.ref} · ${c.product}: ${r.ar}` },
    data: { orderId: problem.order_id, problemId: problem.id },
  });
}

/** The store answered: tell the customer what it offers. */
function problemAnswered(db, problem) {
  const c = problemContext(db, problem);
  const userId = problem.user_id || customerUserId(db, c.order);
  if (!userId || !texts.isOn(db, 'problem_answered', 'app')) return;
  const amount = Number(problem.store_amount) || 0;
  const answer = problem.store_action === 'refund'
    ? { en: `the store offers a refund of ${omr(amount)}.`, ar: `يعرض المتجر استرداد ${omrAr(amount)}.` }
    : problem.store_action === 'replacement'
      ? { en: 'the store will send you a replacement.', ar: 'سيرسل المتجر لك قطعة بديلة.' }
      : { en: 'the store does not agree.', ar: 'المتجر لا يوافق.' };
  create(db, {
    audience: 'customer', userId, type: 'problem_answered',
    ...texts.render(db, 'problem_answered', {
      en: { order: c.ref, store: c.store, answer: answer.en },
      ar: { order: c.ref, store: c.store, answer: answer.ar },
    }),
    data: { orderId: problem.order_id, problemId: problem.id },
  });
}

/** Customer asked Lavish to help: the admins' bell. */
function problemEscalated(db, problem) {
  const c = problemContext(db, problem);
  create(db, {
    audience: 'admin', type: 'problem_escalated', dedupeKey: `problem-escalated:${problem.id}`,
    title: { en: `Customer asks Lavish to decide · ${c.store}`, ar: `العميل يطلب قرار لافيش · ${c.store}` },
    body: { en: `Order ${c.ref} · ${c.product}`, ar: `الطلب ${c.ref} · ${c.product}` },
    data: { orderId: problem.order_id, problemId: problem.id },
  });
}

/** Closed with an outcome: tell the customer (and the store when Lavish decided). */
function problemResolved(db, problem) {
  const c = problemContext(db, problem);
  const words = outcomeWords(problem);
  const userId = problem.user_id || customerUserId(db, c.order);
  if (userId && texts.isOn(db, 'problem_resolved', 'app')) {
    create(db, {
      audience: 'customer', userId, type: 'problem_resolved', dedupeKey: `problem-resolved:${problem.id}`,
      ...texts.render(db, 'problem_resolved', { en: { order: c.ref, outcome: words.en }, ar: { order: c.ref, outcome: words.ar } }),
      data: { orderId: problem.order_id, problemId: problem.id },
    });
  }
  if (problem.decided_by === 'admin' && texts.isOn(db, 'store_problem_decided', 'app')) {
    const note = problem.admin_note ? ` ${problem.admin_note}` : '';
    const fromStore = problem.outcome === 'refund' && (problem.refund_paid_by || 'store') === 'store';
    const extra = fromStore
      ? { en: ' It comes off your payment for this item.', ar: ' يُخصم من مستحقاتك عن هذه القطعة.' }
      : { en: '', ar: '' };
    create(db, {
      audience: 'vendor', vendorId: problem.vendor_id, type: 'problem_decided', dedupeKey: `problem-decided:${problem.id}`,
      ...texts.render(db, 'store_problem_decided', {
        en: { order: c.ref, product: c.product, outcome: `${words.en.replace('to you', 'to the customer').replace('send you', 'send the customer')}${extra.en}${note}` },
        ar: { order: c.ref, product: c.product, outcome: `${words.ar}${extra.ar}${note}` },
      }),
      data: { orderId: problem.order_id, problemId: problem.id },
    });
  }
}

/** The admin sent the money back. */
function problemRefundSent(db, problem) {
  const c = problemContext(db, problem);
  const userId = problem.user_id || customerUserId(db, c.order);
  if (!userId || !texts.isOn(db, 'problem_refund_sent', 'app')) return;
  create(db, {
    audience: 'customer', userId, type: 'problem_refund_sent', dedupeKey: `problem-refund-sent:${problem.id}`,
    ...texts.render(db, 'problem_refund_sent', {
      en: { order: c.ref, amount: omr(problem.refund_amount) },
      ar: { order: c.ref, amount: omrAr(problem.refund_amount) },
    }),
    data: { orderId: problem.order_id, problemId: problem.id },
  });
}

/**
 * 1.39.0: a chat message on a problem. Customer writes -> the store's bell;
 * store writes -> the customer's phone; Lavish writes -> both. The admins'
 * bell hears from customer and store only while Lavish is deciding.
 */
function problemMessage(db, problem, { from, text = '', photos = 0 }) {
  const c = problemContext(db, problem);
  const short = String(text || '').replace(/\s+/g, ' ').trim();
  const preview = short.length > 120 ? `${short.slice(0, 117)}...` : short;
  const words = {
    en: preview || (photos ? 'Sent a photo.' : ''),
    ar: preview || (photos ? 'أرسل صورة.' : ''),
  };
  const sender = {
    customer: { en: 'The customer', ar: 'العميل' },
    store: { en: c.store || 'The store', ar: c.store || 'المتجر' },
    lavish: { en: 'Lavish', ar: 'لافيش' },
  }[from] || { en: '', ar: '' };
  const data = { orderId: problem.order_id, problemId: problem.id };
  if (from !== 'customer') {
    const userId = problem.user_id || customerUserId(db, c.order);
    if (userId && texts.isOn(db, 'problem_message', 'app')) {
      create(db, {
        audience: 'customer', userId, type: 'problem_message',
        ...texts.render(db, 'problem_message', {
          en: { from: sender.en, order: c.ref, message: words.en },
          ar: { from: sender.ar, order: c.ref, message: words.ar },
        }),
        data,
      });
    }
  }
  if (from !== 'store' && texts.isOn(db, 'store_problem_message', 'app')) {
    create(db, {
      audience: 'vendor', vendorId: problem.vendor_id, type: 'problem_message',
      ...texts.render(db, 'store_problem_message', {
        en: { from: sender.en, order: c.ref, product: c.product, message: words.en },
        ar: { from: sender.ar, order: c.ref, product: c.product, message: words.ar },
      }),
      data,
    });
  }
  if (from !== 'lavish' && problem.status === 'escalated') {
    create(db, {
      audience: 'admin', type: 'problem_message',
      title: { en: `New message · ${c.store}`, ar: `رسالة جديدة · ${c.store}` },
      body: { en: `${sender.en} · Order ${c.ref}: ${words.en}`, ar: `${sender.ar} · الطلب ${c.ref}: ${words.ar}` },
      data,
    });
  }
}

module.exports = {
  REMINDER_SCHEDULES,
  problemMessage,
  problemReported,
  problemAnswered,
  problemEscalated,
  problemResolved,
  problemRefundSent,
  REASON_WORDS,
  runFollowAlerts,
  create,
  serialize,
  customerUserId,
  orderPaid,
  giftChosen,
  giftAddressAdded,
  giftPaid,
  catchUpGifts,
  customersWithPhone,
  whatsappToCustomer,
  whatsappInvoice,
  whatsappStoreOrder,
  broadcastPhones,
  broadcastProgress,
  runWhatsappQueue,
  whatsappToVendor,
  orderStepChanged,
  deliveryStep,
  payoutReminders,
  payoutPaid,
  broadcast,
  reminderSchedule,
  lastFinished,
  runDueReminders,
  label,
};
