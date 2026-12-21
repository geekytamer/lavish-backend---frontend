// Gifts (1.10.0) as the recipient sees them: who sent it, their message, the
// pieces (photos, size, colour) and how far delivery is. Never the buyer's
// contact details or the address, and no prices when the buyer hid them.
//
//   GET /api/gifts/received   gifts to the signed-in customer's mobile number
//   GET /api/gifts/:token     one gift by its private code (from the WhatsApp link)
//   POST /api/gifts/:token/choose   the receiver picks size and colour (1.33.0)
//   POST /api/gifts/:token/address  the receiver types where to deliver (1.38.0)
const express = require('express');
const { requireAuth, optionalAuth } = require('../middleware/auth');
const { resolveUrl } = require('../lib/url');
const {
  normalizePhone, giftLink, openChoices, waitingForChoice, waitingForAddress, receiverCheck, phoneEnding,
  MAX_ADDRESS, MAX_CITY,
} = require('../lib/gift');
const notify = require('../services/notify');
const { createLimiter } = require('../lib/rateLimit');
const { clientIp } = require('../lib/adGuard');
const v = require('../lib/validate');
const shipments = require('../lib/shipments');

const router = express.Router();
const lookupLimiter = createLimiter({ windowMs: 60000, max: 60 });
const chooseLimiter = createLimiter({ windowMs: 60000, max: 20 });

// Wording for the person receiving (not the store's "New order").
const RECIPIENT_STEPS = {
  paid: { en: 'Confirmed', ar: 'تم التأكيد' },
  processing: { en: 'Being prepared', ar: 'قيد التجهيز' },
  shipped: { en: 'On its way', ar: 'في الطريق إليك' },
  delivered: { en: 'Delivered', ar: 'تم التوصيل' },
  completed: { en: 'Delivered', ar: 'تم التوصيل' },
  cancelled: { en: 'Cancelled', ar: 'ملغاة' },
  refunded: { en: 'Cancelled', ar: 'ملغاة' },
};

function serializeGift(db, order, req) {
  const items = db.all(
    `SELECT oi.id, oi.product_id, oi.quantity, oi.size, oi.color, oi.line_total, oi.vendor_id,
            p.name AS product_name, p.image_url, p.sizes, p.colors, p.color_swatches, p.sold_out_sizes,
            v.name AS vendor_name
       FROM order_items oi
       LEFT JOIN products p ON p.id = oi.product_id
       LEFT JOIN vendors v ON v.id = oi.vendor_id
      WHERE oi.order_id = ?`,
    [order.id],
  );
  const hidePrices = Boolean(order.gift_hide_prices);
  const step = RECIPIENT_STEPS[order.status] || RECIPIENT_STEPS.paid;
  const needsChoice = waitingForChoice(order);
  return {
    token: order.gift_token,
    link: giftLink(order.gift_token),
    recipientName: order.gift_recipient_name,
    senderName: order.gift_sender_name || null,
    message: order.gift_message || null,
    lang: order.gift_lang || 'en',
    hidePrices,
    // 1.33.0: the receiver picks size and colour on the gift page.
    needsChoice,
    chosenAt: order.gift_chosen_at || null,
    // 1.38.0: the receiver types the delivery address (app 2.34.0). The
    // address itself is never sent back here (the buyer has this link too).
    needsAddress: waitingForAddress(order),
    addressAt: order.gift_address_at || null,
    // 1.43.0: only the receiver (signed in with the gift's mobile) may pick or
    // type the address. `receiver` is 'ok', 'sign_in', 'add_mobile' or
    // 'other_account' for whoever asked; `phoneEnding` = last 2 digits.
    receiverOnly: true,
    receiver: receiverCheck(order, req?.user),
    phoneEnding: phoneEnding(order),
    status: order.status,
    statusLabel: step.en,
    statusLabelAr: step.ar,
    sentAt: order.paid_at || order.created_at,
    stores: [...new Set(items.map((i) => i.vendor_name).filter(Boolean))],
    // 1.34.0: each store's parcel as the receiver follows it (no prices, no links).
    deliveries: shipments.forOrder(db, order.id)
      .filter((s) => s.status !== 'cancelled')
      .map((s) => ({
        ...shipments.serialize(db, s, { view: 'gift', req }),
        storeName: items.find((i) => i.vendor_id === s.vendor_id)?.vendor_name || null,
        etaText: shipments.etaText(s, 'en') || null,
        etaTextAr: shipments.etaText(s, 'ar') || null,
      })),
    items: items.map((i) => ({
      id: i.id,
      productId: i.product_id,
      name: i.product_name || '',
      imageUrl: i.image_url ? resolveUrl(req, i.image_url) : '',
      quantity: i.quantity,
      size: i.size || null,
      color: i.color || null,
      storeName: i.vendor_name || null,
      ...(hidePrices ? {} : { price: i.line_total }),
      ...(needsChoice && openChoices(i, i) ? { choose: openChoices(i, i) } : {}),
    })),
  };
}

/** A paid gift by its private code, or null. */
function findGift(db, token) {
  if (!token || typeof token !== 'string' || token.length > 64) return null;
  const order = db.get("SELECT * FROM orders WHERE gift_token = ? AND is_gift = 1 AND payment_status = 'paid'", [token]);
  return order || null;
}

const RECEIVER_ERRORS = {
  sign_in: { code: 'GIFT_SIGN_IN', error: 'Please sign in with the mobile number this gift was sent to.' },
  add_mobile: { code: 'GIFT_ADD_MOBILE', error: 'Please add your mobile number to your account first.' },
  other_account: { code: 'GIFT_NOT_RECEIVER', error: 'Only the person receiving this gift can do this. Sign in with the mobile number it was sent to.' },
};

/** Null when the signed-in customer is the receiver, else the 403 answer. */
function receiverError(order, user) {
  const check = receiverCheck(order, user);
  return check === 'ok' ? null : RECEIVER_ERRORS[check];
}

class ChoiceError extends Error {
  constructor(message, code = 'missing') {
    super(message);
    this.code = code; // missing | sold_out | done
  }
}

/**
 * The receiver's picks: [{ id, size, color }] by order line id. Every open
 * size/colour must be picked from what the product offers (sizes not sold
 * out). Saves once, then tells the stores. Returns the updated order row.
 */
async function chooseGift(db, order, picks) {
  if (!waitingForChoice(order)) throw new ChoiceError('This gift is already chosen.', 'done');
  if (!Array.isArray(picks)) throw new ChoiceError('items are required');
  const lines = db.all(
    `SELECT oi.id, oi.size, oi.color, p.name, p.sizes, p.colors, p.color_swatches, p.sold_out_sizes
       FROM order_items oi LEFT JOIN products p ON p.id = oi.product_id WHERE oi.order_id = ?`,
    [order.id],
  );
  const byId = Object.fromEntries(picks.filter((p) => p && p.id != null).map((p) => [String(p.id), p]));
  const updates = [];
  for (const line of lines) {
    const open = openChoices(line, line);
    if (!open) continue;
    const pick = byId[String(line.id)] || {};
    const update = { id: line.id, size: line.size || null, color: line.color || null };
    if (open.sizes) {
      const size = pick.size == null ? '' : String(pick.size);
      const ok = open.sizes.find((s) => s.name === size);
      if (!ok) throw new ChoiceError(`Please choose a size for ${line.name || 'each piece'}`);
      if (!ok.available) throw new ChoiceError(`${line.name || 'This piece'} is sold out in size ${size}`, 'sold_out');
      update.size = size;
    }
    if (open.colors) {
      const color = pick.color == null ? '' : String(pick.color);
      if (!open.colors.some((c) => c.name === color)) throw new ChoiceError(`Please choose a colour for ${line.name || 'each piece'}`);
      update.color = color;
    }
    updates.push(update);
  }
  const now = new Date().toISOString();
  let saved = false;
  db.transaction((exec) => {
    // Claim it once (two taps, or the app and the web page at the same time).
    saved = exec('UPDATE orders SET gift_chosen_at = ? WHERE id = ? AND gift_chosen_at IS NULL', [now, order.id]) > 0;
    if (!saved) return;
    updates.forEach((u) => exec('UPDATE order_items SET size = ?, color = ? WHERE id = ?', [u.size, u.color, u.id]));
  });
  if (!saved) throw new ChoiceError('This gift is already chosen.', 'done');
  await notify.giftChosen(db, order.id).catch((e) => console.error('Gift chosen notification failed', e?.message || e));
  return db.get('SELECT * FROM orders WHERE id = ?', [order.id]);
}

/**
 * 1.38.0: the receiver's delivery address (and the spot on the map, if they
 * picked one). Saved once, then the stores are told. Returns the order row.
 */
async function saveGiftAddress(db, order, input) {
  if (!order.gift_recipient_address) throw new ChoiceError('This gift already has its delivery address.', 'done');
  if (!waitingForAddress(order)) throw new ChoiceError('The delivery address is already saved.', 'done');
  const body = input && typeof input === 'object' ? input : {};
  let address;
  let city;
  try {
    address = v.text('address', body.address, MAX_ADDRESS);
    city = v.text('city', body.city, MAX_CITY);
  } catch (e) {
    throw new ChoiceError(e.message, 'address');
  }
  if (!address || address.length < 5) throw new ChoiceError('Please write the delivery address (area, street, house).', 'address');
  if (!city) throw new ChoiceError('Please write the city.', 'address');
  const num = (x, min, max) => {
    if (x == null || x === '') return null;
    const n = Number(x);
    return Number.isFinite(n) && n >= min && n <= max ? n : null;
  };
  const lat = num(body.latitude, -90, 90);
  const lng = num(body.longitude, -180, 180);
  const spot = lat != null && lng != null;
  const now = new Date().toISOString();
  let saved = false;
  db.transaction((exec) => {
    saved = exec(
      `UPDATE orders SET shipping_address = ?, delivery_lat = ?, delivery_lng = ?, gift_address_at = ?
        WHERE id = ? AND gift_address_at IS NULL`,
      [`${address}, ${city}`, spot ? lat : null, spot ? lng : null, now, order.id],
    ) > 0;
  });
  if (!saved) throw new ChoiceError('The delivery address is already saved.', 'done');
  await notify.giftAddressAdded(db, order.id).catch((e) => console.error('Gift address notification failed', e?.message || e));
  return db.get('SELECT * FROM orders WHERE id = ?', [order.id]);
}

router.get('/received', requireAuth(['customer']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const phone = normalizePhone(req.user.phone);
  if (!phone) return res.json({ gifts: [], needsPhone: true });
  const rows = db.all(
    `SELECT * FROM orders WHERE is_gift = 1 AND payment_status = 'paid' AND gift_recipient_phone = ?
      ORDER BY datetime(COALESCE(paid_at, created_at)) DESC LIMIT 50`,
    [phone],
  );
  res.json({ gifts: rows.map((o) => serializeGift(db, o, req)) });
}));

router.get('/:token', optionalAuth, v.handle(async (req, res) => {
  if (!lookupLimiter.hit(clientIp(req)).allowed) return res.status(429).json({ error: 'Too many requests' });
  const db = req.app.locals.db;
  const order = findGift(db, req.params.token);
  if (!order) return res.status(404).json({ error: 'Gift not found' });
  res.json({ gift: serializeGift(db, order, req) });
}));

router.post('/:token/choose', optionalAuth, v.handle(async (req, res) => {
  if (!chooseLimiter.hit(clientIp(req)).allowed) return res.status(429).json({ error: 'Too many requests' });
  const db = req.app.locals.db;
  const order = findGift(db, req.params.token);
  if (!order) return res.status(404).json({ error: 'Gift not found' });
  const notReceiver = waitingForChoice(order) ? receiverError(order, req.user) : null;
  if (notReceiver) return res.status(403).json(notReceiver);
  try {
    const updated = await chooseGift(db, order, req.body?.items);
    res.json({ gift: serializeGift(db, updated, req) });
  } catch (e) {
    if (e instanceof ChoiceError) return res.status(400).json({ error: e.message, code: `GIFT_CHOICE_${e.code.toUpperCase()}` });
    throw e;
  }
}));

router.post('/:token/address', optionalAuth, v.handle(async (req, res) => {
  if (!chooseLimiter.hit(clientIp(req)).allowed) return res.status(429).json({ error: 'Too many requests' });
  const db = req.app.locals.db;
  const order = findGift(db, req.params.token);
  if (!order) return res.status(404).json({ error: 'Gift not found' });
  const notReceiver = waitingForAddress(order) ? receiverError(order, req.user) : null;
  if (notReceiver) return res.status(403).json(notReceiver);
  try {
    const updated = await saveGiftAddress(db, order, req.body);
    res.json({ gift: serializeGift(db, updated, req) });
  } catch (e) {
    if (e instanceof ChoiceError) return res.status(400).json({ error: e.message, code: `GIFT_ADDRESS_${e.code.toUpperCase()}` });
    throw e;
  }
}));

module.exports = router;
module.exports.saveGiftAddress = saveGiftAddress;
module.exports.chooseGift = chooseGift;
module.exports.ChoiceError = ChoiceError;
module.exports.chooseLimiter = chooseLimiter;
module.exports.serializeGift = serializeGift;
module.exports.findGift = findGift;
module.exports.RECEIVER_ERRORS = RECEIVER_ERRORS;
module.exports.waitingForChoice = waitingForChoice;
module.exports.waitingForAddress = waitingForAddress;
