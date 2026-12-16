// Gifts (1.10.0) as the recipient sees them: who sent it, their message, the
// pieces (photos, size, colour) and how far delivery is. Never the buyer's
// contact details or the address, and no prices when the buyer hid them.
//
//   GET /api/gifts/received   gifts to the signed-in customer's mobile number
//   GET /api/gifts/:token     one gift by its private code (from the WhatsApp link)
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { resolveUrl } = require('../lib/url');
const { normalizePhone, giftLink } = require('../lib/gift');
const { createLimiter } = require('../lib/rateLimit');
const { clientIp } = require('../lib/adGuard');
const v = require('../lib/validate');
const shipments = require('../lib/shipments');

const router = express.Router();
const lookupLimiter = createLimiter({ windowMs: 60000, max: 60 });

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
    `SELECT oi.product_id, oi.quantity, oi.size, oi.color, oi.line_total, oi.vendor_id,
            p.name AS product_name, p.image_url, v.name AS vendor_name
       FROM order_items oi
       LEFT JOIN products p ON p.id = oi.product_id
       LEFT JOIN vendors v ON v.id = oi.vendor_id
      WHERE oi.order_id = ?`,
    [order.id],
  );
  const hidePrices = Boolean(order.gift_hide_prices);
  const step = RECIPIENT_STEPS[order.status] || RECIPIENT_STEPS.paid;
  return {
    token: order.gift_token,
    link: giftLink(order.gift_token),
    recipientName: order.gift_recipient_name,
    senderName: order.gift_sender_name || null,
    message: order.gift_message || null,
    lang: order.gift_lang || 'en',
    hidePrices,
    status: order.status,
    statusLabel: step.en,
    statusLabelAr: step.ar,
    sentAt: order.paid_at || order.created_at,
    stores: [...new Set(items.map((i) => i.vendor_name).filter(Boolean))],
    // 1.33.0: each store's parcel as the receiver follows it (no prices, no links).
    deliveries: shipments.forOrder(db, order.id)
      .filter((s) => s.status !== 'cancelled')
      .map((s) => ({
        ...shipments.serialize(db, s, { view: 'gift', req }),
        storeName: items.find((i) => i.vendor_id === s.vendor_id)?.vendor_name || null,
        etaText: shipments.etaText(s, 'en') || null,
        etaTextAr: shipments.etaText(s, 'ar') || null,
      })),
    items: items.map((i) => ({
      productId: i.product_id,
      name: i.product_name || '',
      imageUrl: i.image_url ? resolveUrl(req, i.image_url) : '',
      quantity: i.quantity,
      size: i.size || null,
      color: i.color || null,
      storeName: i.vendor_name || null,
      ...(hidePrices ? {} : { price: i.line_total }),
    })),
  };
}

/** A paid gift by its private code, or null. */
function findGift(db, token) {
  if (!token || typeof token !== 'string' || token.length > 64) return null;
  const order = db.get("SELECT * FROM orders WHERE gift_token = ? AND is_gift = 1 AND payment_status = 'paid'", [token]);
  return order || null;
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

router.get('/:token', v.handle(async (req, res) => {
  if (!lookupLimiter.hit(clientIp(req)).allowed) return res.status(429).json({ error: 'Too many requests' });
  const db = req.app.locals.db;
  const order = findGift(db, req.params.token);
  if (!order) return res.status(404).json({ error: 'Gift not found' });
  res.json({ gift: serializeGift(db, order, req) });
}));

module.exports = router;
module.exports.serializeGift = serializeGift;
module.exports.findGift = findGift;
