// WhatsApp messages from the Lavish Look business number (Meta WhatsApp Cloud API).
//
// Turned on by WHATSAPP_TOKEN + WHATSAPP_PHONE_NUMBER_ID. Without them nothing is
// sent and everything else works (the app still lets the buyer share the gift link).
//
// WhatsApp only lets a business start a chat with an approved *template*. The
// gift template (WHATSAPP_GIFT_TEMPLATE, default "lavish_gift_notice") must exist in
// English (en) and Arabic (ar) with this shape — see docs/WHATSAPP_GIFTS.md:
//   body   {{1}} recipient name, {{2}} sender name, {{3}} sender's message
//   button URL  https://<site>/gift/{{1}}   (the gift's token)   [WHATSAPP_GIFT_LINK=button, default]
//   or the full link as body {{4}} instead of a button           [WHATSAPP_GIFT_LINK=body]
const config = require('../config');

// Two ways to reach WhatsApp, same message format (Cloud API):
//   meta       straight to Meta: WHATSAPP_TOKEN + WHATSAPP_PHONE_NUMBER_ID
//   360dialog  through the partner 360dialog (needed to keep the number in the
//              WhatsApp Business app on the phone, "coexistence"): WHATSAPP_TOKEN
//              is the 360dialog API key; no phone number ID needed.
const via360 = () => config.whatsappProvider === '360dialog';
const enabled = () => Boolean(config.whatsappToken && (via360() || config.whatsappPhoneNumberId));

function endpoint() {
  if (via360()) {
    return { url: `${config.whatsapp360Url}/messages`, auth: { 'D360-API-KEY': config.whatsappToken } };
  }
  return {
    url: `https://graph.facebook.com/${config.whatsappApiVersion}/${config.whatsappPhoneNumberId}/messages`,
    auth: { Authorization: `Bearer ${config.whatsappToken}` },
  };
}

// Template values may not contain new lines, tabs or more than 4 spaces in a
// row, and may not be empty.
function param(value, fallback, max = 300) {
  const clean = String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim()
    .slice(0, max);
  return { type: 'text', text: clean || fallback };
}

/** The request body for the gift template (exported for tests). */
function giftTemplatePayload({ to, lang, recipientName, senderName, message, token, link }) {
  const ar = lang === 'ar';
  const body = [
    param(recipientName, ar ? 'صديقنا' : 'there', 60),
    param(senderName, ar ? 'شخص يحبك' : 'someone special', 60),
    param(message, '🎁'),
  ];
  const linkInBody = config.whatsappGiftLink === 'body';
  if (linkInBody) body.push(param(link, link, 500));
  const components = [{ type: 'body', parameters: body }];
  if (!linkInBody) {
    components.push({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: token }] });
  }
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: String(to).replace(/\D/g, ''),
    type: 'template',
    template: {
      name: config.whatsappGiftTemplate,
      language: { code: ar ? config.whatsappLangAr : config.whatsappLangEn },
      components,
    },
  };
}

/**
 * Order update template (1.18.0), the same words as the app notification:
 *   body {{1}} title (e.g. "Your order is on its way"), {{2}} the message.
 */
function orderUpdatePayload({ to, lang, title, body }) {
  const ar = lang === 'ar';
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: String(to).replace(/\D/g, ''),
    type: 'template',
    template: {
      name: config.whatsappOrderTemplate,
      language: { code: ar ? config.whatsappLangAr : config.whatsappLangEn },
      components: [{
        type: 'body',
        parameters: [param(title, ar ? 'تحديث طلبك' : 'Order update', 100), param(body, ar ? 'تحديث على طلبك' : 'Your order was updated', 600)],
      }],
    },
  };
}

/** Send a template message. Never throws. Returns { status: 'sent' | 'off' | 'failed', id?, error? }. */
async function send(payload, what) {
  if (!enabled()) return { status: 'off' };
  try {
    const { url, auth } = endpoint();
    const res = await fetch(
      url,
      {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15000),
      },
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = data?.error?.message || `HTTP ${res.status}`;
      console.error(`[whatsapp] ${what} message failed:`, error);
      return { status: 'failed', error: String(error).slice(0, 200) };
    }
    return { status: 'sent', id: data?.messages?.[0]?.id || null };
  } catch (e) {
    console.error(`[whatsapp] ${what} message failed:`, e.message);
    return { status: 'failed', error: String(e.message).slice(0, 200) };
  }
}

/** Tell a gift's recipient on WhatsApp. Never throws. */
const sendGift = (gift) => send(giftTemplatePayload(gift), 'gift');

/**
 * Customer order message with a button (1.47.0, template `lavish_order_info`,
 * Utility): body {{1}} order ref ("#A1B2C3D4"), {{2}} status title, {{3}} text,
 * and a URL button https://api.lavishlook.app/open/order/{{1}} that opens the
 * app on the order. The order ref keeps it a service message (not an advert).
 */
function orderStatusPayload({ to, lang, ref, title, body, orderId }) {
  const ar = lang === 'ar';
  const p = orderUpdatePayload({ to, lang, title, body });
  p.template.name = config.whatsappOrderStatusTemplate;
  p.template.components[0].parameters.unshift(param(ref, ar ? 'طلبك' : 'your order', 30));
  p.template.components.push({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: String(orderId) }] });
  return p;
}

/** Admin message to many (1.44.0, Marketing template): {{1}} title, {{2}} text. */
function announcementPayload({ to, lang, title, body }) {
  const p = orderUpdatePayload({ to, lang, title, body });
  p.template.name = config.whatsappAnnouncementTemplate;
  return p;
}

const sendOrderStatus = (msg) => send(orderStatusPayload(msg), 'order status');
const sendAnnouncement = (msg) => send(announcementPayload(msg), 'announcement');

/** Send an order update (same text as the app notification) to a customer. Never throws. */
const sendOrderUpdate = (msg) => send(orderUpdatePayload(msg), 'order update');

/**
 * Invoice template (1.44.0): a PDF document header with the order's invoice,
 *   body {{1}} the order number (e.g. "#A1B2C3D4"), {{2}} the total (e.g. "12.500 OMR").
 */
function invoicePayload({ to, lang, ref, total, link, filename }) {
  const ar = lang === 'ar';
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: String(to).replace(/\D/g, ''),
    type: 'template',
    template: {
      name: config.whatsappInvoiceTemplate,
      language: { code: ar ? config.whatsappLangAr : config.whatsappLangEn },
      components: [
        { type: 'header', parameters: [{ type: 'document', document: { link, filename } }] },
        { type: 'body', parameters: [param(ref, '#', 20), param(total, ar ? 'طلبك' : 'your order', 40)] },
      ],
    },
  };
}

/**
 * Store's new order (1.44.0): a PDF of its part (document header), and
 *   body {{1}} order number, {{2}} customer name, {{3}} customer mobile,
 *        {{4}} the pieces, {{5}} the store's total.
 */
function storeOrderPayload({ to, lang, ref, customer, mobile, items, total, link, filename }) {
  const ar = lang === 'ar';
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: String(to).replace(/\D/g, ''),
    type: 'template',
    template: {
      name: config.whatsappStoreOrderTemplate,
      language: { code: ar ? config.whatsappLangAr : config.whatsappLangEn },
      components: [
        { type: 'header', parameters: [{ type: 'document', document: { link, filename } }] },
        {
          type: 'body',
          parameters: [
            param(ref, '#', 20),
            param(customer, ar ? 'عميل' : 'Customer', 60),
            param(mobile, '-', 30),
            param(items, ar ? 'انظر الملف' : 'see the file', 300),
            param(total, '-', 40),
          ],
        },
      ],
    },
  };
}

/** Send a store its new order with the PDF. Never throws. */
const sendStoreOrder = (msg) => send(storeOrderPayload(msg), 'store order');

/** Send the customer's invoice PDF. Never throws. */
const sendInvoice = (msg) => send(invoicePayload(msg), 'invoice');

/**
 * One-time code for store and admin accounts (1.57.0). An Authentication
 * template with a "Copy code" button: Meta writes the words itself
 * ("123456 is your verification code"), we only send the code, once for the
 * body and once for the button.
 */
function loginCodePayload({ to, lang, code }) {
  const ar = lang === 'ar';
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: String(to).replace(/\D/g, ''),
    type: 'template',
    template: {
      name: config.whatsappCodeTemplate,
      language: { code: ar ? config.whatsappLangAr : config.whatsappLangEn },
      components: [
        { type: 'body', parameters: [{ type: 'text', text: String(code) }] },
        { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: String(code) }] },
      ],
    },
  };
}

/** Send a one-time code. Never throws. */
const sendLoginCode = (msg) => send(loginCodePayload(msg), 'code');

module.exports = {
  loginCodePayload, sendLoginCode,
  enabled, endpoint, sendGift, sendOrderUpdate, sendInvoice, sendStoreOrder, sendOrderStatus, sendAnnouncement,
  giftTemplatePayload, orderUpdatePayload, invoicePayload, storeOrderPayload, orderStatusPayload, announcementPayload,
};
