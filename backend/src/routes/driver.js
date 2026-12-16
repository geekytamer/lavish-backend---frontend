// The delivery company's / driver's side of a delivery link (1.33.0). No
// sign-in: the secret code in the link is the key, and it reaches only that
// one parcel (no prices, no other orders, no payment details).
//
//   GET    /api/driver/:token                 the parcel: receiver, address, store, step
//   POST   /api/driver/:token/details         driver name/phone/company and arrival time
//   POST   /api/driver/:token/step            picked_up | on_the_way | delivered | failed
//   POST   /api/driver/:token/location        live location {lat, lng} or {live: false}
//   POST   /api/driver/:token/photos          delivery photo (multipart "file", max 3)
//   DELETE /api/driver/:token/photos/:n       remove a photo before delivering
const express = require('express');
const multer = require('multer');
const v = require('../lib/validate');
const sh = require('../lib/shipments');
const notify = require('../services/notify');
const storage = require('../services/storage');
const { resolveUrl } = require('../lib/url');
const { createLimiter } = require('../lib/rateLimit');
const { clientIp } = require('../lib/adGuard');
const { sniffImageType } = require('./upload');

const router = express.Router();

const badLinkLimiter = createLimiter({ windowMs: 10 * 60000, max: 20 });
const readLimiter = createLimiter({ windowMs: 60000, max: 120 });
const writeLimiter = createLimiter({ windowMs: 60000, max: 40 });
const locationLimiter = createLimiter({ windowMs: 60000, max: 20 });
const logError = (what) => (e) => console.error(`${what} failed:`, e?.message || e);

const photoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
});

const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;

// Guessing links: an address that tries 20 unknown codes in 10 minutes is
// blocked for 10 minutes.
const blockedUntil = new Map();
function isBlocked(ip) {
  const until = blockedUntil.get(ip);
  if (until && until > Date.now()) return true;
  if (until) blockedUntil.delete(ip);
  return false;
}
function noteBadLink(ip) {
  if (!badLinkLimiter.hit(ip).allowed) blockedUntil.set(ip, Date.now() + 10 * 60000);
}

/** The parcel for a link code, or null (an unknown code counts against the address). */
function findByToken(db, token, ip) {
  const s = typeof token === 'string' && TOKEN_RE.test(token) ? db.get('SELECT * FROM shipments WHERE token = ?', [token]) : null;
  if (!s) noteBadLink(ip);
  return s || null;
}

/** Middleware: loads req.shipment from the link, with rate limits. */
function withLink(limiter) {
  return (req, res, next) => {
    const ip = clientIp(req);
    if (isBlocked(ip)) return res.status(429).json({ error: 'Too many wrong links. Try again later.', code: 'BLOCKED' });
    if (!limiter.hit(`${ip}:${String(req.params.token).slice(0, 64)}`).allowed) {
      return res.status(429).json({ error: 'Too many requests. Please wait a moment.', code: 'RATE_LIMITED' });
    }
    const s = findByToken(req.app.locals.db, req.params.token, ip);
    if (!s) return res.status(404).json({ error: 'This delivery link is not valid', code: 'NO_LINK' });
    if (sh.linkEnded(s)) {
      return res.status(410).json({ error: 'This delivery is finished', code: 'LINK_ENDED', status: s.status, label: sh.label(s.status), labelAr: sh.label(s.status, 'ar') });
    }
    req.shipment = s;
    res.set('Cache-Control', 'no-store');
    res.set('X-Robots-Tag', 'noindex, nofollow');
    next();
  };
}

/** Everything the driver needs to deliver this parcel, and nothing more. */
function driverView(db, s, req) {
  const order = db.get('SELECT * FROM orders WHERE id = ?', [s.order_id]) || {};
  const vendor = db.get('SELECT name, logo_url, phone, contact_number, pickup_address, pickup_hours, location_text, latitude, longitude FROM vendors WHERE id = ?', [s.vendor_id]) || {};
  const items = db.all('SELECT quantity FROM order_items WHERE order_id = ? AND vendor_id = ?', [order.id, s.vendor_id]);
  const receiver = sh.receiverOf(db, order);
  return {
    ...sh.serialize(db, s, { view: 'driver', req }),
    orderRef: String(order.id || '').slice(0, 8).toUpperCase(),
    pieces: items.reduce((n, i) => n + (Number(i.quantity) || 0), 0),
    paid: order.payment_status === 'paid',
    isGift: Boolean(order.is_gift),
    receiver: { name: receiver.name || null, phone: receiver.phone || null, email: receiver.email || null },
    address: order.shipping_address || null,
    location: order.delivery_lat != null && order.delivery_lng != null ? { lat: order.delivery_lat, lng: order.delivery_lng } : null,
    store: {
      name: vendor.name || null,
      logoUrl: vendor.logo_url ? resolveUrl(req, vendor.logo_url) : null,
      phone: vendor.phone || vendor.contact_number || null,
      address: vendor.pickup_address || vendor.location_text || null,
      hours: vendor.pickup_hours || null,
      location: vendor.latitude != null && vendor.longitude != null ? { lat: vendor.latitude, lng: vendor.longitude } : null,
    },
    steps: sh.DRIVER_STEPS,
    reasons: sh.REASONS.map((r) => ({ id: r, label: sh.reasonLabel(r, 'en'), labelAr: sh.reasonLabel(r, 'ar') })),
    maxPhotos: sh.MAX_PHOTOS,
  };
}

router.get('/:token', withLink(readLimiter), v.handle(async (req, res) => {
  res.json({ delivery: driverView(req.app.locals.db, req.shipment, req) });
}));

router.post('/:token/details', withLink(writeLimiter), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const s = req.shipment;
  if (!sh.isOpen(s)) throw v.httpError(409, 'This delivery is finished', 'DELIVERY_FINISHED');
  const fields = { ...sh.parseDriver(req.body), ...sh.parseEta(req.body) };
  if (Object.keys(fields).length) {
    const now = new Date().toISOString();
    sh.updateRow(db, s.id, { ...fields, updated_at: now });
    if (fields.eta_to && fields.eta_to !== s.eta_to) {
      const updated = db.get('SELECT * FROM shipments WHERE id = ?', [s.id]);
      sh.addEvent(db, s.id, s.status, { note: `New time: ${sh.etaText(updated, 'en')}`, byRole: 'driver', byName: updated.driver_name, at: now });
    }
  }
  res.json({ delivery: driverView(db, db.get('SELECT * FROM shipments WHERE id = ?', [s.id]), req) });
}));

router.post('/:token/step', withLink(writeLimiter), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const result = sh.setStep(db, req.shipment, String(req.body?.status || ''), { who: 'driver', body: req.body || {} });
  notify.deliveryStep(db, { order: result.order, shipment: result.shipment, step: result.shipment.status, linesChanged: result.linesChanged, who: 'driver' })
    .catch(logError('Delivery notification'));
  res.json({ delivery: driverView(db, result.shipment, req) });
}));

router.post('/:token/location', withLink(locationLimiter), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const s = sh.setLocation(db, req.shipment, req.body || {});
  res.json({ live: sh.liveLocation(s), liveOn: Boolean(s.live_on) });
}));

router.post('/:token/photos', withLink(writeLimiter), (req, res) => {
  photoUpload.single('file')(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Photo is too large (max 5MB)' : 'Upload failed' });
    }
    const db = req.app.locals.db;
    const s = req.shipment;
    if (!sh.isOpen(s)) return res.status(409).json({ error: 'This delivery is finished', code: 'DELIVERY_FINISHED' });
    if (!req.file) return res.status(400).json({ error: 'file is required' });
    const type = sniffImageType(req.file.buffer);
    if (!type) return res.status(400).json({ error: 'The photo must be a JPG, PNG or WebP picture' });
    const photos = sh.parsePhotos(s.photos);
    if (photos.length >= sh.MAX_PHOTOS) return res.status(400).json({ error: `Up to ${sh.MAX_PHOTOS} photos` });
    try {
      const saved = storage.saveFile(req.file.buffer, type, req);
      photos.push(saved.path);
      sh.updateRow(db, s.id, { photos: JSON.stringify(photos), updated_at: new Date().toISOString() });
      return res.status(201).json({ photos: photos.map((p) => resolveUrl(req, p)) });
    } catch (e) {
      console.error('Delivery photo failed', e);
      return res.status(500).json({ error: 'Upload failed' });
    }
  });
});

router.delete('/:token/photos/:n', withLink(writeLimiter), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const s = req.shipment;
  if (s.status === 'delivered') throw v.httpError(409, 'Photos of a delivered parcel stay', 'DELIVERED');
  const photos = sh.parsePhotos(s.photos);
  const n = Number(req.params.n);
  if (!Number.isInteger(n) || n < 0 || n >= photos.length) throw v.httpError(404, 'Not found');
  photos.splice(n, 1);
  sh.updateRow(db, s.id, { photos: JSON.stringify(photos), updated_at: new Date().toISOString() });
  res.json({ photos: photos.map((p) => resolveUrl(req, p)) });
}));

module.exports = router;
module.exports.findByToken = findByToken;
module.exports.driverView = driverView;
module.exports.isBlocked = isBlocked;
