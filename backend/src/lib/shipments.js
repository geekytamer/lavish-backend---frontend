// Delivery tracking (server 1.33.0).
//
// When a store's parcel is ready it makes a delivery link (a "shipment") and
// sends it to the delivery company or driver. The driver opens /d/<token> in
// any phone browser (no app, no sign-in) and moves the parcel forward:
//
//   ready -> picked_up -> on_the_way -> delivered
//                              |  ^
//                              v  |  (new time, try again)
//                             failed -> returned (store or admin decides)
//
// Customers follow and manage it in the app only (owner, 2026-12-16). A gift's
// receiver sees it on their gift page. The order lines keep the old steps so
// older apps still work: ready = processing, picked_up / on_the_way / failed =
// shipped, delivered = delivered, returned = processing.
const crypto = require('crypto');
const { v4: uuid } = require('uuid');
const config = require('../config');
const { resolveUrl } = require('./url');
const { overallStatus } = require('./orderStatus');
const { ValidationError, isBlank, text } = require('./validate');
const v = require('./validate');

const STEPS = ['ready', 'picked_up', 'on_the_way', 'delivered', 'failed', 'returned', 'cancelled'];
const OPEN_STEPS = ['ready', 'picked_up', 'on_the_way', 'failed'];
const DRIVER_STEPS = ['picked_up', 'on_the_way', 'delivered', 'failed'];
const STORE_STEPS = ['ready', 'picked_up', 'on_the_way', 'delivered', 'failed', 'returned'];
const REASONS = ['no_answer', 'wrong_address', 'another_day', 'other'];

const LABELS = {
  ready: { en: 'Ready', ar: 'جاهز' },
  picked_up: { en: 'Picked up', ar: 'تم الاستلام' },
  on_the_way: { en: 'On the way', ar: 'في الطريق' },
  delivered: { en: 'Delivered', ar: 'تم التوصيل' },
  failed: { en: "Couldn't deliver", ar: 'تعذّر التوصيل' },
  returned: { en: 'Returned to store', ar: 'أُرجع للمتجر' },
  cancelled: { en: 'Delivery stopped', ar: 'تم إيقاف التوصيل' },
};
const REASON_LABELS = {
  no_answer: { en: 'no answer on the phone', ar: 'ما يرد على الجوال' },
  wrong_address: { en: 'wrong or unclear address', ar: 'العنوان غلط أو غير واضح' },
  another_day: { en: 'the customer asked for another day', ar: 'العميل طلب يوم ثاني' },
  other: { en: 'other reason', ar: 'سبب آخر' },
};

// The order line step each delivery step stands for (older apps read these).
const ITEM_STATUS = {
  ready: 'processing',
  picked_up: 'shipped',
  on_the_way: 'shipped',
  failed: 'shipped',
  delivered: 'delivered',
  returned: 'processing',
};

const MAX_PHOTOS = 3;
const LINK_DAYS_AFTER_DELIVERY = 2;
const LIVE_FRESH_MS = 10 * 60 * 1000; // a location older than this is not shown
const LIVE_MAX_MS = 6 * 60 * 60 * 1000; // live sharing stops by itself after 6 h
const CODE_MAX_TRIES = 5;
const CODE_LOCK_MS = 15 * 60 * 1000;

const label = (step, lang = 'en') => (LABELS[step] || { en: step, ar: step })[lang === 'ar' ? 'ar' : 'en'];
const reasonLabel = (r, lang = 'en') => (REASON_LABELS[r] || REASON_LABELS.other)[lang === 'ar' ? 'ar' : 'en'];

/** A long random code nobody can guess (32 characters). */
const newToken = () => crypto.randomBytes(24).toString('base64url');
/** The 4-digit delivery code the receiver gives at the door. */
const newCode = () => String(crypto.randomInt(0, 10000)).padStart(4, '0');

function linkBase() {
  return (config.deliveryLinkBase || config.giftLinkBase || config.publicUrl || 'https://api.lavishlook.app').replace(/\/$/, '');
}
const driverLink = (token) => (token ? `${linkBase()}/d/${encodeURIComponent(token)}` : null);

function parsePhotos(value) {
  try {
    const list = JSON.parse(value || '[]');
    return Array.isArray(list) ? list.filter((p) => typeof p === 'string') : [];
  } catch (_e) {
    return [];
  }
}

const isOpen = (s) => OPEN_STEPS.includes(s.status);

/** Past its expected time and not delivered yet. */
function isLate(s, now = Date.now()) {
  return isOpen(s) && Boolean(s.eta_to) && Date.parse(s.eta_to) < now;
}

/** The link no longer works: stopped, cancelled, returned, or 2 days after delivery. */
function linkEnded(s, now = Date.now()) {
  if (!s || !s.token) return true;
  if (['cancelled', 'returned'].includes(s.status)) return true;
  return Boolean(s.ends_at) && Date.parse(s.ends_at) < now;
}

function liveLocation(s, now = Date.now()) {
  if (!s.live_on || s.last_lat == null || s.last_lng == null || !s.last_at) return null;
  if (now - Date.parse(s.last_at) > LIVE_FRESH_MS) return null;
  return { lat: s.last_lat, lng: s.last_lng, at: s.last_at };
}

/** Who gets the parcel: the gift's receiver, else the customer. */
function receiverOf(db, order) {
  if (order.is_gift) {
    return { name: order.gift_recipient_name || '', phone: order.gift_recipient_phone || '', email: null, isGift: true };
  }
  const user = order.user_id ? db.get('SELECT name, phone, email FROM users WHERE id = ?', [order.user_id]) : null;
  return {
    name: user?.name || '',
    phone: order.customer_phone || user?.phone || '',
    email: order.customer_email || user?.email || null,
    isGift: false,
  };
}

function events(db, shipmentId) {
  return db.all('SELECT status, note, by_role, by_name, created_at FROM shipment_events WHERE shipment_id = ? ORDER BY id', [shipmentId])
    .map((e) => ({
      status: e.status, label: label(e.status, 'en'), labelAr: label(e.status, 'ar'),
      note: e.note || null, by: e.by_role || null, byName: e.by_name || null, at: e.created_at,
    }));
}

/**
 * A shipment as each reader may see it:
 *   driver   what the delivery needs (receiver contact + address), no prices
 *   customer the buyer in the app: driver, time, live map, code, photos
 *   gift     the gift's receiver: like customer, without the buyer's details
 *   store    the store / admin: everything, with the link
 */
function serialize(db, s, { view = 'store', req = null, now = Date.now() } = {}) {
  const photos = parsePhotos(s.photos).map((p) => resolveUrl(req, p));
  const base = {
    id: s.id,
    orderId: s.order_id,
    vendorId: s.vendor_id,
    status: s.status,
    label: label(s.status, 'en'),
    labelAr: label(s.status, 'ar'),
    companyName: s.company_name || null,
    driverName: s.driver_name || null,
    driverPhone: s.driver_phone || null,
    etaFrom: s.eta_from || null,
    etaTo: s.eta_to || null,
    late: isLate(s, now),
    failReason: s.fail_reason || null,
    failReasonLabel: s.fail_reason ? reasonLabel(s.fail_reason.split(':')[0], 'en') : null,
    failReasonLabelAr: s.fail_reason ? reasonLabel(s.fail_reason.split(':')[0], 'ar') : null,
    customerNote: s.customer_note || null,
    live: liveLocation(s, now),
    photos: s.status === 'delivered' || view === 'store' || view === 'driver' ? photos : [],
    receivedBy: s.received_by || null,
    needCode: Boolean(s.need_code),
    pickedUpAt: s.picked_up_at || null,
    deliveredAt: s.delivered_at || null,
    createdAt: s.created_at,
    updatedAt: s.updated_at,
  };
  if (view === 'customer' || view === 'gift') {
    // The code is for the receiver to give at the door; only while it is open.
    return { ...base, code: s.need_code && isOpen(s) ? s.code : null, history: events(db, s.id) };
  }
  if (view === 'driver') {
    const { customerNote, ...rest } = base;
    return { ...rest, customerNote, linkEnded: linkEnded(s, now) };
  }
  return {
    ...base,
    link: linkEnded(s, now) ? null : driverLink(s.token),
    linkEnded: linkEnded(s, now),
    endsAt: s.ends_at || null,
    history: events(db, s.id),
  };
}

/** Shipments of an order (one store's only when vendorId is given). */
function forOrder(db, orderId, vendorId = null) {
  return vendorId
    ? db.all('SELECT * FROM shipments WHERE order_id = ? AND vendor_id = ? ORDER BY created_at', [orderId, vendorId])
    : db.all('SELECT * FROM shipments WHERE order_id = ? ORDER BY created_at', [orderId]);
}

/** The store's current parcel for an order (not a stopped one). */
function activeFor(db, orderId, vendorId) {
  return db.get(
    "SELECT * FROM shipments WHERE order_id = ? AND vendor_id = ? AND status != 'cancelled' ORDER BY created_at DESC LIMIT 1",
    [orderId, vendorId],
  );
}

// ---------- input ----------

function isoTime(field, value) {
  if (isBlank(value)) return null;
  const t = Date.parse(String(value));
  if (!Number.isFinite(t)) throw new ValidationError(field, `${field} must be a date and time`);
  const now = Date.now();
  if (t < now - 2 * 86400000 || t > now + 30 * 86400000) throw new ValidationError(field, `${field} must be within the next 30 days`);
  return new Date(t).toISOString();
}

/**
 * Expected arrival from `etaFrom`/`etaTo` (a time window) or `etaMinutes`
 * ("in about 45 min"). Returns {} when none was sent.
 */
function parseEta(body, now = Date.now()) {
  if (!body) return {};
  if (!isBlank(body.etaMinutes)) {
    const minutes = v.number('etaMinutes', body.etaMinutes, { min: 1, max: 24 * 60 });
    const at = new Date(now + minutes * 60000).toISOString();
    return { eta_from: at, eta_to: at };
  }
  if (isBlank(body.etaFrom) && isBlank(body.etaTo)) return {};
  const from = isoTime('etaFrom', body.etaFrom || body.etaTo);
  const to = isoTime('etaTo', body.etaTo || body.etaFrom);
  if (Date.parse(to) < Date.parse(from)) throw new ValidationError('etaTo', 'etaTo must be after etaFrom');
  return { eta_from: from, eta_to: to };
}

/** Driver details typed on the page (or by the store). Only sent fields change. */
function parseDriver(body) {
  const out = {};
  if (!body) return out;
  if (body.driverName !== undefined) out.driver_name = text('driverName', body.driverName, 60);
  if (body.driverPhone !== undefined) out.driver_phone = v.phone('driverPhone', body.driverPhone);
  if (body.companyName !== undefined) out.company_name = text('companyName', body.companyName, 60);
  return out;
}

function parseReason(body) {
  const reason = body?.reason || 'other';
  v.oneOf('reason', reason, REASONS);
  const extra = text('reasonText', body?.reasonText, 200);
  return extra ? `${reason}:${extra}` : reason;
}

function parseLocation(body) {
  const lat = v.number('lat', body?.lat, { min: -90, max: 90 });
  const lng = v.number('lng', body?.lng, { min: -180, max: 180 });
  if (lat == null || lng == null) throw new ValidationError('lat', 'lat and lng are required');
  return { lat, lng };
}

// ---------- writes ----------

function updateRow(db, id, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  db.run(`UPDATE shipments SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...keys.map((k) => fields[k]), id]);
}

function addEvent(db, shipmentId, status, { note = null, byRole = null, byName = null, at = new Date().toISOString() } = {}) {
  db.run('INSERT INTO shipment_events (shipment_id, status, note, by_role, by_name, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [shipmentId, status, note, byRole, byName, at]);
}

/**
 * Moves the store's order lines to the step this delivery step stands for,
 * with the same history and overall order status as the store's own button.
 * Returns true when the lines' step changed.
 */
function syncOrderLines(db, order, vendorId, step, { note = null, byRole = 'vendor' } = {}) {
  const itemStatus = ITEM_STATUS[step];
  if (!itemStatus) return false;
  const lines = db.all('SELECT status FROM order_items WHERE order_id = ? AND vendor_id = ?', [order.id, vendorId]);
  const changed = lines.some((l) => l.status !== itemStatus);
  if (!changed) return false;
  const now = new Date().toISOString();
  db.transaction((exec) => {
    exec('UPDATE order_items SET status = ?, status_note = ?, status_updated_at = ? WHERE order_id = ? AND vendor_id = ?',
      [itemStatus, note, now, order.id, vendorId]);
    const all = db.all('SELECT status FROM order_items WHERE order_id = ?', [order.id]);
    if (order.payment_status === 'paid') exec('UPDATE orders SET status = ? WHERE id = ?', [overallStatus(all), order.id]);
    exec('INSERT INTO order_status_history (order_id, vendor_id, status, note, by_role, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [order.id, vendorId, itemStatus, note, byRole, now]);
  });
  return true;
}

/** Makes a new delivery link for a store's parcel. */
function create(db, { order, vendorId, companyId = null, companyName = null, driverName = null, driverPhone = null, needCode = false, byRole, byName }) {
  const now = new Date().toISOString();
  const id = uuid();
  db.run(
    `INSERT INTO shipments (id, order_id, vendor_id, token, status, company_id, company_name, driver_name, driver_phone,
                            need_code, code, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'ready', ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, order.id, vendorId, newToken(), companyId, companyName, driverName, driverPhone, needCode ? 1 : 0, newCode(), now, now],
  );
  addEvent(db, id, 'ready', { note: companyName ? `Link sent to ${companyName}` : null, byRole, byName, at: now });
  return db.get('SELECT * FROM shipments WHERE id = ?', [id]);
}

/**
 * Sets a delivery step. `who` is 'driver' | 'vendor' | 'admin'. Checks what
 * a driver may do (order of steps, photo, receiver name, delivery code).
 * Returns { shipment, linesChanged }.
 */
function setStep(db, shipment, step, { who, byName = null, body = {}, now = Date.now() }) {
  const allowed = who === 'driver' ? DRIVER_STEPS : STORE_STEPS;
  v.oneOf('status', step, allowed);
  if (!isOpen(shipment) && who === 'driver') {
    throw v.httpError(409, 'This delivery is finished', 'DELIVERY_FINISHED');
  }
  if (who === 'driver') {
    const order = { ready: 0, picked_up: 1, on_the_way: 2, failed: 2, delivered: 3 };
    if (step !== 'failed' && order[step] < order[shipment.status]) {
      throw v.httpError(409, `This parcel is already ${label(shipment.status)}`, 'STEP_BACK');
    }
  }
  const iso = new Date(now).toISOString();
  const fields = { ...parseDriver(body), ...parseEta(body, now), status: step, updated_at: iso };
  let note = null;

  if (step === 'picked_up' && !shipment.picked_up_at) fields.picked_up_at = iso;
  if (step === 'on_the_way' && !shipment.picked_up_at) fields.picked_up_at = iso;
  if (step === 'on_the_way' || step === 'picked_up') fields.fail_reason = null;
  if (step === 'failed') {
    fields.fail_reason = parseReason(body);
    note = reasonLabel(fields.fail_reason.split(':')[0]);
    const extra = fields.fail_reason.split(':').slice(1).join(':');
    if (extra) note += ` (${extra})`;
  }
  if (step === 'delivered') {
    const receivedBy = text('receivedBy', body.receivedBy, 60);
    if (who === 'driver') {
      if (!parsePhotos(shipment.photos).length) throw new ValidationError('photos', 'Please add a photo of the delivered parcel');
      if (!receivedBy) throw new ValidationError('receivedBy', 'Please write who received the parcel');
      if (shipment.need_code) checkCode(db, shipment, body.code, now);
    }
    fields.received_by = receivedBy || shipment.received_by || null;
    fields.delivered_at = iso;
    fields.ends_at = new Date(now + LINK_DAYS_AFTER_DELIVERY * 86400000).toISOString();
    note = fields.received_by ? `Received by ${fields.received_by}` : null;
  }
  if (['delivered', 'returned'].includes(step)) {
    // Location is only kept while the parcel is on its way.
    Object.assign(fields, { live_on: 0, last_lat: null, last_lng: null, last_at: null });
  }
  if (step === 'returned') fields.ends_at = iso;

  updateRow(db, shipment.id, fields);
  const driverName = fields.driver_name !== undefined ? fields.driver_name : shipment.driver_name;
  addEvent(db, shipment.id, step, { note, byRole: who, byName: byName || (who === 'driver' ? driverName : null), at: iso });
  const updated = db.get('SELECT * FROM shipments WHERE id = ?', [shipment.id]);
  const order = db.get('SELECT * FROM orders WHERE id = ?', [shipment.order_id]);
  const lineNote = step === 'failed' ? `${label('failed')}: ${note}` : (driverName ? `${label(step)} · ${driverName}` : label(step));
  const linesChanged = order ? syncOrderLines(db, order, shipment.vendor_id, step, { note: lineNote, byRole: who }) : false;
  return { shipment: updated, order, linesChanged };
}

function checkCode(db, shipment, code, now) {
  if (shipment.code_locked_until && Date.parse(shipment.code_locked_until) > now) {
    throw v.httpError(429, 'Too many wrong codes. Try again in 15 minutes or call the store.', 'CODE_LOCKED');
  }
  if (String(code || '').trim() === shipment.code) {
    db.run('UPDATE shipments SET code_tries = 0, code_locked_until = NULL WHERE id = ?', [shipment.id]);
    return;
  }
  const tries = (shipment.code_tries || 0) + 1;
  const lock = tries >= CODE_MAX_TRIES ? new Date(now + CODE_LOCK_MS).toISOString() : null;
  db.run('UPDATE shipments SET code_tries = ?, code_locked_until = ? WHERE id = ?', [lock ? 0 : tries, lock, shipment.id]);
  throw new ValidationError('code', 'The delivery code is not right. Ask the receiver to check it in their app.');
}

/** Saves the driver's live position (only while picked up / on the way). */
function setLocation(db, shipment, body, now = Date.now()) {
  if (!['picked_up', 'on_the_way', 'failed'].includes(shipment.status)) {
    throw v.httpError(409, 'Live location is only shared while the parcel is on its way', 'NOT_ON_WAY');
  }
  const iso = new Date(now).toISOString();
  if (body?.live !== false && shipment.picked_up_at && now - Date.parse(shipment.picked_up_at) > LIVE_MAX_MS) {
    throw v.httpError(409, 'Live location stops by itself 6 hours after pick-up', 'LIVE_ENDED');
  }
  if (body?.live === false) {
    updateRow(db, shipment.id, { live_on: 0, last_lat: null, last_lng: null, last_at: null, updated_at: iso });
    return db.get('SELECT * FROM shipments WHERE id = ?', [shipment.id]);
  }
  const { lat, lng } = parseLocation(body);
  updateRow(db, shipment.id, { live_on: 1, last_lat: lat, last_lng: lng, last_at: iso });
  return db.get('SELECT * FROM shipments WHERE id = ?', [shipment.id]);
}

/** Turns off live sharing that was left on (6 hours), and clears it. */
function stopOldLiveSharing(db, now = Date.now()) {
  const cutoff = new Date(now - LIVE_MAX_MS).toISOString();
  const staleCutoff = new Date(now - LIVE_FRESH_MS).toISOString();
  return db.run(
    `UPDATE shipments SET live_on = 0, last_lat = NULL, last_lng = NULL, last_at = NULL
      WHERE live_on = 1 AND (picked_up_at < ? OR last_at < ?)`,
    [cutoff, staleCutoff],
  );
}

/** Numbers for the admin "Deliveries" page. */
function stats(db, now = Date.now()) {
  const rows = db.all(`SELECT * FROM shipments WHERE status IN (${OPEN_STEPS.map(() => '?').join(',')})`, OPEN_STEPS);
  const muscatDay = new Date(now + 4 * 3600000).toISOString().slice(0, 10);
  const startOfDay = new Date(Date.parse(`${muscatDay}T00:00:00Z`) - 4 * 3600000).toISOString();
  const deliveredToday = db.get("SELECT COUNT(*) AS n FROM shipments WHERE status = 'delivered' AND delivered_at >= ?", [startOfDay])?.n || 0;
  const done = db.all(
    "SELECT created_at, delivered_at, company_name FROM shipments WHERE status = 'delivered' AND delivered_at >= ?",
    [new Date(now - 30 * 86400000).toISOString()],
  );
  const minutes = (r) => (Date.parse(r.delivered_at) - Date.parse(r.created_at)) / 60000;
  const avg = done.length ? Math.round(done.reduce((sum, r) => sum + minutes(r), 0) / done.length) : null;
  return {
    open: rows.length,
    late: rows.filter((s) => isLate(s, now)).length,
    failed: rows.filter((s) => s.status === 'failed').length,
    sharingLocation: rows.filter((s) => liveLocation(s, now)).length,
    deliveredToday,
    averageMinutes: avg,
  };
}

/** Delivered count and on-time share per company over the last 90 days. */
function companyStats(db, now = Date.now()) {
  const rows = db.all(
    "SELECT company_name, eta_to, delivered_at FROM shipments WHERE status = 'delivered' AND company_name IS NOT NULL AND delivered_at >= ?",
    [new Date(now - 90 * 86400000).toISOString()],
  );
  const by = {};
  rows.forEach((r) => {
    const k = r.company_name;
    by[k] ||= { name: k, delivered: 0, onTime: 0 };
    by[k].delivered += 1;
    if (!r.eta_to || Date.parse(r.delivered_at) <= Date.parse(r.eta_to) + 15 * 60000) by[k].onTime += 1;
  });
  return Object.values(by).map((c) => ({ ...c, onTimeShare: c.delivered ? Math.round((c.onTime / c.delivered) * 100) : null }))
    .sort((a, b) => b.delivered - a.delivered);
}

/** "Expected today, 2–4 PM" in Muscat time, for messages. */
function etaText(s, lang = 'en') {
  if (!s?.eta_to) return '';
  const fmt = (iso, opts) => new Intl.DateTimeFormat(lang === 'ar' ? 'ar-OM' : 'en-GB', { timeZone: 'Asia/Muscat', ...opts }).format(new Date(iso));
  const day = fmt(s.eta_to, { weekday: 'long', day: 'numeric', month: 'short' });
  const time = (iso) => fmt(iso, { hour: 'numeric', minute: '2-digit', hour12: true });
  const range = s.eta_from && s.eta_from !== s.eta_to ? `${time(s.eta_from)}–${time(s.eta_to)}` : time(s.eta_to);
  return lang === 'ar' ? `الوصول المتوقع: ${day}، ${range}` : `Expected ${day}, ${range}.`;
}

module.exports = {
  STEPS,
  OPEN_STEPS,
  DRIVER_STEPS,
  STORE_STEPS,
  REASONS,
  ITEM_STATUS,
  MAX_PHOTOS,
  LABELS,
  label,
  reasonLabel,
  newToken,
  newCode,
  driverLink,
  parsePhotos,
  isOpen,
  isLate,
  linkEnded,
  liveLocation,
  receiverOf,
  events,
  serialize,
  forOrder,
  activeFor,
  parseEta,
  parseDriver,
  create,
  setStep,
  setLocation,
  stopOldLiveSharing,
  stats,
  companyStats,
  etaText,
  updateRow,
  addEvent,
};
