// Message texts the admin can change (server 1.17.0, dashboard "Messages").
//
// Each message has a title and a text in English and Arabic. The same words
// are used for the app's notification list, the phone notification (push) and,
// for customers, the email. Words in {curly brackets} are filled in by the
// server (order number, store name...). An empty field uses our default text.
//
// WhatsApp messages are not here: Meta must approve every WhatsApp text first,
// so they are changed in WhatsApp Manager, not in the dashboard.
const { getSetting, setSetting } = require('./settings');

const SETTING = 'message_texts';
const MAX_TITLE = 120;
const MAX_BODY = 400;

const FROM_STORE = '{from_store}';

const MESSAGES = [
  {
    key: 'order_placed',
    who: 'customer',
    vars: ['order', 'total'],
    title: { en: 'Order placed', ar: 'تم استلام طلبك' },
    body: {
      en: "Thank you! Your order {order} ({total}) is confirmed. We'll tell you when it's on its way.",
      ar: 'شكراً لك! تم تأكيد طلبك رقم {order} بقيمة {total}. سنخبرك عندما يكون في الطريق.',
    },
  },
  {
    key: 'order_processing',
    who: 'customer',
    vars: ['order', 'from_store', 'store'],
    title: { en: 'Your order is being prepared', ar: 'طلبك قيد التجهيز' },
    body: {
      en: `Your order {order}${FROM_STORE} is being prepared.`,
      ar: `طلبك رقم {order}${FROM_STORE} قيد التجهيز الآن.`,
    },
  },
  {
    key: 'order_shipped',
    who: 'customer',
    vars: ['order', 'from_store', 'store'],
    title: { en: 'Your order is on its way', ar: 'طلبك في الطريق إليك' },
    body: {
      en: `Your order {order}${FROM_STORE} is with the delivery company and on its way.`,
      ar: `طلبك رقم {order}${FROM_STORE} مع شركة التوصيل وفي الطريق إليك.`,
    },
  },
  {
    key: 'order_delivered',
    who: 'customer',
    vars: ['order', 'from_store', 'store'],
    title: { en: 'Your order has arrived', ar: 'وصل طلبك' },
    body: {
      en: `Your order {order}${FROM_STORE} has been delivered. Enjoy!`,
      ar: `تم توصيل طلبك رقم {order}${FROM_STORE}. نتمنى أن ينال إعجابك!`,
    },
  },
  {
    key: 'order_cancelled',
    who: 'customer',
    vars: ['order', 'from_store', 'store'],
    title: { en: 'Order cancelled', ar: 'تم إلغاء الطلب' },
    body: {
      en: `Your order {order}${FROM_STORE} was cancelled.`,
      ar: `تم إلغاء طلبك رقم {order}${FROM_STORE}.`,
    },
  },
  {
    key: 'gift_received',
    who: 'customer',
    vars: ['sender', 'gift_message'],
    title: { en: 'You received a gift 🎁', ar: 'وصلتك هدية 🎁' },
    body: {
      en: '{sender} sent you a gift from Lavish Look.{gift_message}',
      ar: '{sender} أرسل لك هدية من لافيش لوك.{gift_message}',
    },
  },
  {
    key: 'gift_sent',
    who: 'customer',
    vars: ['name'],
    title: { en: 'Your gift is on its way 🎁', ar: 'هديتك في الطريق 🎁' },
    body: {
      en: 'We sent {name} a WhatsApp message from Lavish Look with your note.',
      ar: 'أرسلنا إلى {name} رسالة واتساب من لافيش لوك مع رسالتك.',
    },
  },
  {
    key: 'gift_share',
    who: 'customer',
    vars: ['name'],
    title: { en: 'Share your gift 🎁', ar: 'شارك هديتك 🎁' },
    body: {
      en: 'Open the order to send {name} the gift link on WhatsApp.',
      ar: 'افتح الطلب لإرسال رابط الهدية إلى {name} عبر واتساب.',
    },
  },
  {
    // 1.20.0: to customers who follow a store and keep its bell on.
    key: 'store_new_products',
    who: 'customer',
    vars: ['store', 'count', 'products'],
    title: { en: '{store} · New in', ar: '{store} · وصل حديثًا' },
    body: {
      en: '{count} new piece(s) just landed: {products}. Tap to see them first.',
      ar: 'وصلت {count} قطعة جديدة: {products}. اضغط لتشاهدها أولًا.',
    },
  },
  {
    key: 'store_new_order',
    who: 'store',
    vars: ['order', 'count', 'amount', 'products', 'gift'],
    title: { en: 'New order {order}', ar: 'طلب جديد {order}' },
    body: {
      en: '{count} item(s) · {amount} · {products}. Set it to Preparing when you start.{gift}',
      ar: '{count} قطعة · {amount} · {products}. غيّر الحالة إلى قيد التجهيز عند البدء.{gift}',
    },
  },
];

const BY_KEY = Object.fromEntries(MESSAGES.map((m) => [m.key, m]));

function loadCustom(db) {
  try {
    const parsed = JSON.parse(getSetting(db, SETTING, '{}'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (e) {
    return {};
  }
}

const clean = (value, max) => String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max);

/** Keeps only known messages and fields; empty fields are dropped (= default). */
function cleanCustom(input) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  Object.entries(input).forEach(([key, t]) => {
    if (!BY_KEY[key] || !t || typeof t !== 'object') return;
    const entry = {};
    [['titleEn', MAX_TITLE], ['titleAr', MAX_TITLE], ['bodyEn', MAX_BODY], ['bodyAr', MAX_BODY]].forEach(([f, max]) => {
      const v = clean(t[f], max);
      if (v) entry[f] = v;
    });
    if (Object.keys(entry).length) out[key] = entry;
  });
  return out;
}

function saveCustom(db, input) {
  const out = cleanCustom(input);
  setSetting(db, SETTING, JSON.stringify(out));
  return out;
}

/** Puts the values into {words}. Unknown words stay as typed. */
function fill(template, values) {
  return String(template || '')
    .replace(/\{([a-z_]+)\}/g, (all, name) => (values[name] == null ? all : String(values[name])))
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ · \./g, '.')
    .replace(/ ([.,،])/g, '$1')
    .trim();
}

/**
 * The finished title and text of message `key`, in both languages.
 * `values` is `{ en: {...}, ar: {...} }`, or one object for both languages.
 */
function render(db, key, values = {}) {
  const msg = BY_KEY[key];
  if (!msg) throw new Error(`Unknown message ${key}`);
  const custom = loadCustom(db)[key] || {};
  const vals = (lang) => (values.en || values.ar ? values[lang] || {} : values);
  return {
    title: {
      en: fill(custom.titleEn || msg.title.en, vals('en')),
      ar: fill(custom.titleAr || msg.title.ar, vals('ar')),
    },
    body: {
      en: fill(custom.bodyEn || msg.body.en, vals('en')),
      ar: fill(custom.bodyAr || msg.body.ar, vals('ar')),
    },
  };
}

/** For the dashboard: every message with its default and the admin's text. */
function listForAdmin(db) {
  const custom = loadCustom(db);
  return MESSAGES.map((m) => ({
    key: m.key,
    who: m.who,
    vars: m.vars,
    defaults: { titleEn: m.title.en, titleAr: m.title.ar, bodyEn: m.body.en, bodyAr: m.body.ar },
    custom: custom[m.key] || {},
  }));
}

module.exports = { MESSAGES, render, fill, listForAdmin, saveCustom, cleanCustom };
