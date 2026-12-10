// WhatsApp messages from the Lavish Look business number (Meta WhatsApp Cloud API).
//
// Turned on by WHATSAPP_TOKEN + WHATSAPP_PHONE_NUMBER_ID. Without them nothing is
// sent and everything else works (the app still lets the buyer share the gift link).
//
// WhatsApp only lets a business start a chat with an approved *template*. The
// gift template (WHATSAPP_GIFT_TEMPLATE, default "lavish_gift") must exist in
// English (en) and Arabic (ar) with this shape — see docs/WHATSAPP_GIFTS.md:
//   body   {{1}} recipient name, {{2}} sender name, {{3}} sender's message
//   button URL  https://<site>/gift/{{1}}   (the gift's token)   [WHATSAPP_GIFT_LINK=button, default]
//   or the full link as body {{4}} instead of a button           [WHATSAPP_GIFT_LINK=body]
const config = require('../config');

const enabled = () => Boolean(config.whatsappToken && config.whatsappPhoneNumberId);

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
 * Tell a gift's recipient on WhatsApp. Never throws.
 * Returns { status: 'sent' | 'off' | 'failed', id?, error? }.
 */
async function sendGift(gift) {
  if (!enabled()) return { status: 'off' };
  try {
    const res = await fetch(
      `https://graph.facebook.com/${config.whatsappApiVersion}/${config.whatsappPhoneNumberId}/messages`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.whatsappToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(giftTemplatePayload(gift)),
        signal: AbortSignal.timeout(15000),
      },
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = data?.error?.message || `HTTP ${res.status}`;
      console.error('[whatsapp] gift message failed:', error);
      return { status: 'failed', error: String(error).slice(0, 200) };
    }
    return { status: 'sent', id: data?.messages?.[0]?.id || null };
  } catch (e) {
    console.error('[whatsapp] gift message failed:', e.message);
    return { status: 'failed', error: String(e.message).slice(0, 200) };
  }
}

module.exports = { enabled, sendGift, giftTemplatePayload };
