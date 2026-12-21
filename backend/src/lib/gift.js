// Gifts (1.10.0): a customer pays for an order that is delivered to someone
// else. The recipient is told on WhatsApp (from the Lavish Look business
// number) and, if they have an app account with that mobile number, in the app.
const crypto = require('crypto');
const config = require('../config');
const { ValidationError, isBlank, text } = require('./validate');

const MAX_MESSAGE = 300;
const MAX_NAME = 60;
const MAX_ADDRESS = 300;
const MAX_CITY = 60;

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
  // 1.38.0: "Send anonymously" (app 2.34.0): never the account's name.
  const anonymous = input.anonymous === true;
  const senderName = anonymous ? null : (text('gift.senderName', input.senderName, MAX_NAME) || user?.name || null);
  return {
    recipientName,
    recipientPhone,
    message,
    senderName,
    hidePrices: input.hidePrices !== false,
    // 1.33.0: the receiver picks size and colour from the gift link.
    recipientChooses: input.recipientChooses === true,
    // 1.38.0: the receiver types the delivery address on the gift link.
    recipientAddress: input.recipientAddress === true,
    anonymous,
    lang: input.lang === 'ar' ? 'ar' : 'en',
    token: crypto.randomBytes(16).toString('base64url'),
  };
}

/** Public page for a gift, sent to the recipient on WhatsApp. */
function giftLink(token) {
  const base = (config.giftLinkBase || config.publicUrl || 'https://api.lavishlook.app').replace(/\/$/, '');
  return `${base}/gift/${encodeURIComponent(token)}`;
}

/** A gift whose receiver has not picked size and colour yet (stores wait). */
function waitingForChoice(order) {
  return Boolean(order && order.is_gift && order.gift_recipient_chooses && !order.gift_chosen_at);
}

/** A gift whose receiver has not typed the delivery address yet (stores wait). */
function waitingForAddress(order) {
  return Boolean(order && order.is_gift && order.gift_recipient_address && !order.gift_address_at);
}

/**
 * 1.43.0 (owner, 2026-12-21): only the receiver may pick sizes or type the
 * address, not the sender or anyone else who has the link. The receiver is
 * the signed-in customer whose mobile is the one the gift was sent to.
 * Returns 'ok', 'sign_in' (nobody signed in), 'add_mobile' (the account has
 * no mobile) or 'other_account' (another mobile, e.g. the sender's).
 */
function receiverCheck(order, user) {
  if (!user || user.role !== 'customer') return 'sign_in';
  const phone = normalizePhone(user.phone);
  if (!phone) return 'add_mobile';
  return phone === order.gift_recipient_phone ? 'ok' : 'other_account';
}

/** Last two digits of the receiver's mobile, so they know which number to sign in with. */
function phoneEnding(order) {
  const digits = String(order?.gift_recipient_phone || '').replace(/\D/g, '');
  return digits.length >= 2 ? digits.slice(-2) : null;
}

/** The stores wait while the receiver still has to pick or type the address. */
function giftOnHold(order) {
  return waitingForChoice(order) || waitingForAddress(order);
}

function listOf(json) {
  try {
    const value = JSON.parse(json || '[]');
    return Array.isArray(value) ? value : [];
  } catch (_e) {
    return [];
  }
}

/**
 * What the receiver can still pick for one order line, from its product row
 * (sizes, colors, color_swatches, sold_out_sizes). Only what the buyer left
 * open: `sizes` when the line has no size, `colors` when it has no colour.
 */
function openChoices(line, product) {
  if (!product) return null;
  const sizes = listOf(product.sizes).map(String).filter(Boolean);
  const soldOut = new Set(listOf(product.sold_out_sizes).map(String));
  const names = listOf(product.colors).map(String).filter(Boolean);
  const hex = Object.fromEntries(listOf(product.color_swatches)
    .filter((s) => s && s.name).map((s) => [String(s.name), s.hex || null]));
  const out = {};
  if (!line.size && sizes.length) out.sizes = sizes.map((s) => ({ name: s, available: !soldOut.has(s) }));
  if (!line.color && names.length) out.colors = names.map((n) => ({ name: n, hex: hex[n] || null }));
  return out.sizes || out.colors ? out : null;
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
    recipientChooses: Boolean(order.gift_recipient_chooses),
    chosenAt: order.gift_chosen_at || null,
    waitingForChoice: waitingForChoice(order),
    // 1.38.0: the receiver types the address (app 2.34.0).
    recipientAddress: Boolean(order.gift_recipient_address),
    addressAt: order.gift_address_at || null,
    waitingForAddress: waitingForAddress(order),
    anonymous: Boolean(order.gift_anonymous),
    whatsappStatus: order.gift_whatsapp_status || null,
    notifiedAt: order.gift_notified_at || null,
    ...(withToken && order.gift_token ? { token: order.gift_token, link: giftLink(order.gift_token) } : {}),
  };
}

module.exports = {
  receiverCheck, phoneEnding,
  normalizePhone, parseGift, giftLink, giftOf, waitingForChoice, waitingForAddress, giftOnHold, openChoices,
  MAX_MESSAGE, MAX_NAME, MAX_ADDRESS, MAX_CITY,
};
