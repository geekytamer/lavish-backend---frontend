// Message texts the admin can change (dashboard "Messages").
//
// 1.17.0: one title + text per message, English and Arabic.
// 1.19.0 (owner, 2026-12-12): one set of words per channel:
//   app       the phone notification (push) and the app/dashboard bell, for
//             every message. Customers get everything here.
//   email     only for stores: "New order" and "We paid you" (with the PDF
//             invoice). Customers get no emails.
//   whatsapp  OFF for now. The admin can already write the words; they are
//             the text sent to Meta for approval when WhatsApp is turned on.
// Each message has a "Send" switch per channel (appOff / emailOff).
// Words in {curly brackets} are filled in by the server. An empty field uses
// our default words.
const { getSetting, setSetting } = require('./settings');

const SETTING = 'message_texts';
const MAX_TITLE = 120;
const MAX_BODY = 400;

const FROM_STORE = '{from_store}';

// WhatsApp (1.44.0): on once WHATSAPP_TOKEN is in the server .env (owner,
// 2026-12-21: "connect my application with the WhatsApp"). Each message can be
// switched off in the dashboard "Messages" (stored as waOff). Messages with
// `waOffByDefault` (advert-like ones) only go when the admin switches them on.
// WhatsApp sends the phone app's title and text inside one approved template.
const whatsapp = require('../services/whatsapp');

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
  // 1.34.0: delivery tracking (driver link). "Picked up" uses order_shipped
  // and "Delivered" uses order_delivered above.
  {
    key: 'delivery_on_way',
    who: 'customer',
    vars: ['order', 'from_store', 'store', 'driver', 'eta'],
    title: { en: 'Your order is coming now', ar: 'طلبك قادم الآن' },
    body: {
      en: `{driver} is on the way with your order {order}${FROM_STORE}. {eta}`,
      ar: `{driver} في الطريق إليك بطلبك رقم {order}${FROM_STORE}. {eta}`,
    },
  },
  {
    key: 'delivery_failed',
    who: 'customer',
    vars: ['order', 'from_store', 'store', 'reason', 'eta'],
    title: { en: "We couldn't deliver your order", ar: 'ما قدرنا نوصل طلبك' },
    body: {
      en: `Your order {order}${FROM_STORE} wasn't delivered: {reason}. {eta}`,
      ar: `ما تم توصيل طلبك رقم {order}${FROM_STORE}: {reason}. {eta}`,
    },
  },
  {
    key: 'store_delivery_update',
    who: 'store',
    vars: ['order', 'step', 'driver', 'note'],
    title: { en: 'Delivery {order}: {step}', ar: 'التوصيل {order}: {step}' },
    body: {
      en: '{driver} · {note}',
      ar: '{driver} · {note}',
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
    // 1.21.0: to customers who follow a store and keep its bell on.
    key: 'store_new_products',
    who: 'customer',
    // WhatsApp counts "New in" as an advert: off unless the admin turns it on.
    waOffByDefault: true,
    vars: ['store', 'count', 'products'],
    title: { en: '{store} · New in', ar: '{store} · وصل حديثًا' },
    body: {
      en: '{count} new piece(s) just landed: {products}. Tap to see them first.',
      ar: 'وصلت {count} قطعة جديدة: {products}. اضغط لتشاهدها أولًا.',
    },
  },
  {
    // 1.37.0: order problems (complaints, returns, refunds).
    key: 'problem_answered',
    who: 'customer',
    vars: ['order', 'store', 'answer'],
    title: { en: '{store} answered your problem', ar: 'ردّ {store} على مشكلتك' },
    body: {
      en: 'Order {order}: {answer} Open the order to accept it or ask Lavish to help.',
      ar: 'الطلب {order}: {answer} افتح الطلب لقبول الرد أو اطلب مساعدة لافيش.',
    },
  },
  {
    key: 'problem_resolved',
    who: 'customer',
    vars: ['order', 'outcome'],
    title: { en: 'Your problem is solved', ar: 'تم حل مشكلتك' },
    body: {
      en: 'Order {order}: {outcome}',
      ar: 'الطلب {order}: {outcome}',
    },
  },
  {
    key: 'problem_refund_sent',
    who: 'customer',
    vars: ['order', 'amount'],
    title: { en: 'Your refund is on its way', ar: 'تم إرسال المبلغ المسترد' },
    body: {
      en: 'We sent back {amount} for order {order} to the card you paid with. Banks can take a few days to show it.',
      ar: 'أعدنا {amount} للطلب {order} إلى البطاقة التي دفعت بها. قد يستغرق ظهوره بضعة أيام حسب البنك.',
    },
  },
  {
    key: 'store_problem_new',
    who: 'store',
    vars: ['order', 'product', 'reason', 'due'],
    title: { en: 'A customer reported a problem', ar: 'عميل أبلغ عن مشكلة' },
    body: {
      en: 'Order {order} · {product}: {reason}. Please answer by {due}. The money for this item is held until it is solved.',
      ar: 'الطلب {order} · {product}: {reason}. يرجى الرد قبل {due}. مبلغ هذه القطعة محجوز حتى تُحل المشكلة.',
    },
  },
  {
    // 1.39.0: chat messages on a problem.
    key: 'problem_message',
    who: 'customer',
    vars: ['from', 'order', 'message'],
    title: { en: 'New message from {from}', ar: 'رسالة جديدة من {from}' },
    body: {
      en: 'Order {order}: {message}',
      ar: 'الطلب {order}: {message}',
    },
  },
  {
    key: 'store_problem_message',
    who: 'store',
    vars: ['from', 'order', 'product', 'message'],
    title: { en: 'New message from {from}', ar: 'رسالة جديدة من {from}' },
    body: {
      en: 'Order {order} · {product}: {message}',
      ar: 'الطلب {order} · {product}: {message}',
    },
  },
  {
    key: 'store_problem_decided',
    who: 'store',
    vars: ['order', 'product', 'outcome'],
    title: { en: 'Lavish decided a problem', ar: 'لافيش قررت في مشكلة' },
    body: {
      en: 'Order {order} · {product}: {outcome}',
      ar: 'الطلب {order} · {product}: {outcome}',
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
    email: {
      subject: { en: 'New order {order}', ar: 'طلب جديد {order}' },
      heading: { en: 'You have a new order {order}', ar: 'لديك طلب جديد {order}' },
      body: {
        en: 'Hi {store}, a customer just paid for these pieces. Open your dashboard and set the order to Preparing when you start.{gift}',
        ar: 'مرحباً {store}، قام عميل بدفع ثمن هذه القطع. افتح لوحة التحكم وغيّر حالة الطلب إلى قيد التجهيز عند البدء.{gift}',
      },
    },
  },
  {
    key: 'store_payout_paid',
    who: 'store',
    vars: ['store', 'amount', 'period', 'reference'],
    title: { en: 'Lavish Look paid you {amount}', ar: 'تم تحويل {amount} لك' },
    body: {
      en: 'Payment for {period}.{reference} The invoice is in your email.',
      ar: 'دفعة {period}.{reference} الفاتورة في بريدك.',
    },
    email: {
      subject: { en: 'Lavish Look paid you {amount}', ar: 'تم تحويل مستحقاتك' },
      heading: { en: 'We paid you {amount}', ar: 'تم تحويل {amount} لك' },
      body: {
        en: 'Hi {store}, Lavish Look has sent your payment for {period}. The invoice is attached.',
        ar: 'مرحباً {store}، قامت لافيش لوك بتحويل مستحقاتك عن {period}. الفاتورة مرفقة.',
      },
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

// Every field the admin can type, per channel.
const TEXT_FIELDS = [
  ['titleEn', MAX_TITLE], ['titleAr', MAX_TITLE], ['bodyEn', MAX_BODY], ['bodyAr', MAX_BODY],
  ['emailSubjectEn', MAX_TITLE], ['emailSubjectAr', MAX_TITLE], ['emailHeadingEn', MAX_TITLE], ['emailHeadingAr', MAX_TITLE],
  ['emailBodyEn', MAX_BODY * 2], ['emailBodyAr', MAX_BODY * 2],
  ['waBodyEn', MAX_BODY], ['waBodyAr', MAX_BODY],
];

const clean = (value, max) => String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max);

/** Keeps only known messages and fields; empty fields are dropped (= default). */
function cleanCustom(input) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  Object.entries(input).forEach(([key, t]) => {
    if (!BY_KEY[key] || !t || typeof t !== 'object') return;
    const entry = {};
    TEXT_FIELDS.forEach(([f, max]) => {
      const v = clean(t[f], max);
      if (v) entry[f] = v;
    });
    // "Send" switches: stored only when switched off.
    if (t.appOff === true) entry.appOff = true;
    if (t.emailOff === true && BY_KEY[key].email) entry.emailOff = true;
    if (t.waOff === true && !BY_KEY[key].waOffByDefault) entry.waOff = true;
    if (t.waOn === true && BY_KEY[key].waOffByDefault) entry.waOn = true;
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

/** The email words of message `key` (stores only): subject, heading, text. */
function renderEmail(db, key, values = {}) {
  const msg = BY_KEY[key];
  if (!msg || !msg.email) throw new Error(`No email for ${key}`);
  const c = loadCustom(db)[key] || {};
  const vals = (lang) => (values.en || values.ar ? values[lang] || {} : values);
  const pick = (field, lang) => fill(c[`email${field}${lang === 'ar' ? 'Ar' : 'En'}`] || msg.email[field.toLowerCase()][lang], vals(lang));
  return {
    subject: { en: pick('Subject', 'en'), ar: pick('Subject', 'ar') },
    heading: { en: pick('Heading', 'en'), ar: pick('Heading', 'ar') },
    body: { en: pick('Body', 'en'), ar: pick('Body', 'ar') },
  };
}

/** Is the "Send" switch of this channel on for message `key`? */
function isOn(db, key, channel) {
  const msg = BY_KEY[key];
  if (!msg) return false;
  const c = loadCustom(db)[key] || {};
  if (channel === 'whatsapp') return whatsappWanted(msg, c) && whatsapp.enabled();
  if (channel === 'email') return Boolean(msg.email) && !c.emailOff;
  return !c.appOff;
}

/** The admin's WhatsApp switch for a message (ignores whether WhatsApp is set up). */
function whatsappWanted(msg, c) {
  return msg.waOffByDefault ? c.waOn === true : !c.waOff;
}

/** For the dashboard: every message with its defaults, channels and the admin's text. */
function listForAdmin(db) {
  const custom = loadCustom(db);
  return MESSAGES.map((m) => ({
    key: m.key,
    who: m.who,
    vars: m.vars,
    channels: { app: true, email: Boolean(m.email), whatsapp: true },
    whatsappOn: whatsappWanted(m, custom[m.key] || {}),
    waOffByDefault: Boolean(m.waOffByDefault),
    defaults: {
      titleEn: m.title.en, titleAr: m.title.ar, bodyEn: m.body.en, bodyAr: m.body.ar,
      ...(m.email ? {
        emailSubjectEn: m.email.subject.en, emailSubjectAr: m.email.subject.ar,
        emailHeadingEn: m.email.heading.en, emailHeadingAr: m.email.heading.ar,
        emailBodyEn: m.email.body.en, emailBodyAr: m.email.body.ar,
      } : {}),
      // WhatsApp starts from the app words: title and text in one message.
      waBodyEn: `${m.title.en}\n${m.body.en}`, waBodyAr: `${m.title.ar}\n${m.body.ar}`,
    },
    custom: custom[m.key] || {},
  }));
}

module.exports = { MESSAGES, render, renderEmail, isOn, fill, listForAdmin, saveCustom, cleanCustom };
