// Gifts (1.10.0): a customer pays for an order that is delivered to someone
// else. The recipient is told on WhatsApp (from the Lavish Look business
// number) and, if they have an app account with that mobile number, in the app.
const crypto = require('crypto');
const config = require('../config');
const { ValidationError, isBlank, text } = require('./validate');

const MAX_MESSAGE = 300;
const MAX_NAME = 60;

/**
 * A mobile number in international form (+96891234567), or null.
 * Local Omani mobiles (8 digits starting with 7 or 9) get +968 in front;
 * numbers written with + or 00 are kept as they are.
 */
function normalizePhone(value) {
  if (isBlank(value)) return null;
  const raw = String(value).trim();
  if (!/^\+?[0-9\s\-().]+$/.test(raw)) return null;
  let digits = raw.replace(/\D/g, '');
  const international = raw.startsWith('+') || digits.startsWith('00');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (!international) {
    if (/^[79]\d{7}$/.test(digits)) return `+968${digits}`;
    if (/^968[79]\d{7}$/.test(digits)) return `+${digits}`;
    return null;
  }
  if (digits.startsWith('968') && !/^968[79]\d{7}$/.test(digits)) return null;
  if (digits.length < 8 || digits.length > 15) return null;
  return `+${digits}`;
}

/** The gift part of a new order (`body.gift`), cleaned, or null for a normal order. */
function parseGift(input, user) {
  if (!input || typeof input !== 'object' || input.enabled === false) return null;
  const recipientName = text('gift.recipientName', input.recipientName, MAX_NAME);
  if (!recipientName) throw new ValidationError('gift.recipientName', "Please enter the recipient's name");
  const recipientPhone = normalizePhone(input.recipientPhone);
  if (!recipientPhone) {
    throw new ValidationError('gift.recipientPhone', "Please enter the recipient's mobile number, e.g. 9123 4567");
  }
  const message = text('gift.message', input.message, MAX_MESSAGE);
  const senderName = text('gift.senderName', input.senderName, MAX_NAME) || user?.name || null;
  return {
    recipientName,
    recipientPhone,
    message,
    senderName,
    hidePrices: input.hidePrices !== false,
    lang: input.lang === 'ar' ? 'ar' : 'en',
    token: crypto.randomBytes(16).toString('base64url'),
  };
}

/** Public page for a gift, sent to the recipient on WhatsApp. */
function giftLink(token) {
  const base = (config.giftLinkBase || config.publicUrl || 'https://api.lavishlook.app').replace(/\/$/, '');
  return `${base}/gift/${encodeURIComponent(token)}`;
}

/** Gift fields of an order row for its owner, admin or store (never the token to stores). */
function giftOf(order, { withToken = true } = {}) {
  if (!order || !order.is_gift) return null;
  return {
    recipientName: order.gift_recipient_name,
    recipientPhone: order.gift_recipient_phone,
    senderName: order.gift_sender_name || null,
    message: order.gift_message || null,
    hidePrices: Boolean(order.gift_hide_prices),
    whatsappStatus: order.gift_whatsapp_status || null,
    notifiedAt: order.gift_notified_at || null,
    ...(withToken && order.gift_token ? { token: order.gift_token, link: giftLink(order.gift_token) } : {}),
  };
}

module.exports = { normalizePhone, parseGift, giftLink, giftOf, MAX_MESSAGE, MAX_NAME };
