const express = require('express');
const prices = require('../lib/prices');
const { v4: uuid } = require('uuid');
const { requireAuth, optionalAuth } = require('../middleware/auth');
const { resolveUrl } = require('../lib/url');
const { serializeVendor, serializeProduct } = require('../lib/serialize');
const { ACTIVE_VENDOR_SQL, PUBLIC_PRODUCT_SQL, PRODUCT_COLUMNS } = require('../lib/catalog');
const { estimateSpend, derivePromoStatus, isServable } = require('../lib/ads');
const { rateLimit, firstSeen, clientId } = require('../lib/adGuard');
const { getSetting, setSetting } = require('../lib/settings');
const home = require('../lib/homeBlocks');
const phoneWidget = require('../lib/phoneWidget');
const { readStyle, fullStyle } = require('../lib/bannerStyle');
const policies = require('../lib/policies');

const router = express.Router();

// ---------------------------------------------------------------------------
// Serializers + settings helpers (home page curation)
// ---------------------------------------------------------------------------
// Home page sections, in the order the app shows them. The admin can reorder,
// hide, and retitle each one (titles are optional, English and Arabic).
const HOME_SECTION_KEYS = ['banners', 'categories', 'brands', 'featured', 'new_arrivals'];

function homeSections(db) {
  let saved = [];
  try {
    saved = JSON.parse(getSetting(db, 'home_sections', '[]'));
  } catch (e) {
    saved = [];
  }
  if (!Array.isArray(saved)) saved = [];
  const newArrivalsOn = getSetting(db, 'new_arrivals_enabled', '1') !== '0';
  const out = [];
  const seen = new Set();
  saved.forEach((sec) => {
    if (!sec || !HOME_SECTION_KEYS.includes(sec.key) || seen.has(sec.key)) return;
    seen.add(sec.key);
    out.push(sec);
  });
  // Sections missing from the saved list keep their default place at the end.
  HOME_SECTION_KEYS.forEach((key) => {
    if (!seen.has(key)) out.push({ key, visible: true });
  });
  return out.map((sec) => ({
    key: sec.key,
    // The older on/off switch for New arrivals stays the source of truth for it.
    visible: sec.key === 'new_arrivals' ? newArrivalsOn : sec.visible !== false,
    titleEn: typeof sec.titleEn === 'string' ? sec.titleEn : '',
    titleAr: typeof sec.titleAr === 'string' ? sec.titleAr : '',
  }));
}

function homeSettings(db) {
  return {
    newArrivalsEnabled: getSetting(db, 'new_arrivals_enabled', '1') !== '0',
    sections: homeSections(db),
  };
}

function cleanSections(input) {
  if (!Array.isArray(input)) return null;
  const seen = new Set();
  const out = [];
  input.forEach((sec) => {
    if (!sec || !HOME_SECTION_KEYS.includes(sec.key) || seen.has(sec.key)) return;
    seen.add(sec.key);
    out.push({
      key: sec.key,
      visible: sec.visible !== false,
      titleEn: String(sec.titleEn || '').trim().slice(0, 60),
      titleAr: String(sec.titleAr || '').trim().slice(0, 60),
    });
  });
  return out;
}

// The public home feed only includes live stores/products; the admin curation
// screen (`all`) sees every featured item so it can be un-featured.
function featuredVendors(db, req, { all = false } = {}) {
  return db
    .all(`SELECT * FROM vendors WHERE is_featured = 1${all ? '' : ` AND ${ACTIVE_VENDOR_SQL}`} ORDER BY featured_order ASC`)
    .map((r) => serializeVendor(r, req, { full: all }));
}

function featuredProducts(db, req, { all = false } = {}) {
  return db
    .all(`SELECT ${PRODUCT_COLUMNS} FROM products WHERE is_featured = 1${all ? '' : ` AND ${PUBLIC_PRODUCT_SQL}`} ORDER BY featured_order ASC`)
    .map((row) => serializeProduct(row, req));
}

// Ad campaign lifecycle/spend logic lives in ../lib/ads (unit-tested).

// Public shape sent to the mobile app (no revenue/metric internals).
function publicPromo(row, db, req) {
  let sponsoredBy = null;
  if (row.vendor_id) {
    const v = db.get('SELECT name FROM vendors WHERE id = ?', [row.vendor_id]);
    sponsoredBy = v ? v.name : null;
  }
  return {
    id: row.id,
    title: row.title,
    subtitle: row.subtitle,
    // 1.17.0: Arabic text, empty when the admin left it blank (the app then
    // shows the English text).
    title_ar: row.title_ar || '',
    subtitle_ar: row.subtitle_ar || '',
    image_url: resolveUrl(req, row.image_url),
    cta: row.cta,
    cta_ar: row.cta_ar || '',
    // 1.20.0: colours chosen in the dashboard (defaults when not set).
    style: fullStyle(row),
    link: row.link,
    location: row.location || 'home',
    vendor_id: row.vendor_id || null,
    sponsored_by: sponsoredBy,
  };
}

// Admin shape: full campaign record with derived status + performance metrics.
function adminPromo(row, db) {
  const impressions = row.impressions || 0;
  const clicks = row.clicks || 0;
  let advertiser = null;
  if (row.vendor_id) {
    const v = db.get('SELECT name FROM vendors WHERE id = ?', [row.vendor_id]);
    advertiser = v ? v.name : null;
  }
  const spend = estimateSpend(row);
  return {
    ...row,
    advertiser,
    status: derivePromoStatus(row),
    ctr: impressions > 0 ? clicks / impressions : 0,
    spend,
    budget_used: row.budget > 0 ? Math.min(spend / row.budget, 1) : null,
  };
}

// Optional text from the dashboard: trimmed and cut to `max`; `undefined`
// (not sent) becomes null so COALESCE keeps the saved value.
const optText = (value, max) => (value === undefined || value === null ? null : String(value).trim().slice(0, max));

// Categories and store tags as the app gets them: `name` (English, as typed)
// and `name_ar` (Arabic, empty when not set).
const publicCategory = (req, c) => ({ ...c, name_ar: c.name_ar || '', image_url: resolveUrl(req, c.image_url) });
const publicTag = (tag) => ({ ...tag, name_ar: tag.name_ar || '' });

// categories CRUD
router.get('/categories', (req, res) => {
  const db = req.app.locals.db;
  const rows = db.all('SELECT * FROM categories ORDER BY sort_order').map((c) => publicCategory(req, c));
  res.json({ categories: rows });
});

router.post('/categories', requireAuth(['admin']), (req, res) => {
  const { name, nameAr, imageUrl, sortOrder = 0 } = req.body || {};
  const cleanName = optText(name, 40);
  if (!cleanName) return res.status(400).json({ error: 'Name required' });
  const db = req.app.locals.db;
  db.run('INSERT INTO categories (id, name, name_ar, image_url, sort_order) VALUES (?, ?, ?, ?, ?)', [
    uuid(), cleanName, optText(nameAr, 40) || '', imageUrl || '', Number(sortOrder) || 0,
  ]);
  res.status(201).json({ ok: true });
});

router.patch('/categories/:id', requireAuth(['admin']), (req, res) => {
  const { name, nameAr, imageUrl, sortOrder } = req.body || {};
  const db = req.app.locals.db;
  db.run(
    `UPDATE categories SET name = COALESCE(?, name), name_ar = COALESCE(?, name_ar), image_url = COALESCE(?, image_url),
       sort_order = COALESCE(?, sort_order) WHERE id = ?`,
    [optText(name, 40) || null, optText(nameAr, 40), imageUrl ?? null, sortOrder ?? null, req.params.id],
  );
  res.json({ ok: true });
});

router.delete('/categories/:id', requireAuth(['admin']), (req, res) => {
  const db = req.app.locals.db;
  db.run('DELETE FROM categories WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
});

// promos
router.get('/promos', (req, res) => {
  const db = req.app.locals.db;
  const rows = db.all('SELECT * FROM promos ORDER BY priority DESC, sort_order ASC');
  const servable = rows.filter((r) => isServable(r)).map((r) => publicPromo(r, db, req));
  res.json({ promos: servable });
});

// Admin: full campaign list including paused / scheduled / expired, with metrics.
router.get('/promos/all', requireAuth(['admin']), (req, res) => {
  const db = req.app.locals.db;
  const rows = db.all('SELECT * FROM promos ORDER BY priority DESC, sort_order ASC');
  res.json({ promos: rows.map((r) => adminPromo(r, db)) });
});

// Impression / click tracking (public — called by the app when a banner is
// shown/tapped). Protected against inflation: per-IP rate limiting, only counts
// for campaigns that are actually live, and de-duplicates repeat events from the
// same client within a window.
const IMPRESSION_DEDUP_MS = 30 * 60 * 1000; // 30 min
const CLICK_DEDUP_MS = 10 * 60 * 1000; // 10 min

function trackEvent(req, res, { column, dedupMs, prefix }) {
  const db = req.app.locals.db;
  if (!rateLimit(req)) return res.status(429).json({ error: 'Too many requests' });
  const promo = db.get('SELECT * FROM promos WHERE id = ?', [req.params.id]);
  // Silently accept but don't count events for missing or non-live campaigns.
  if (!promo || !isServable(promo)) return res.json({ ok: true, counted: false });
  const key = `${prefix}:${req.params.id}:${clientId(req)}`;
  if (!firstSeen(key, dedupMs)) return res.json({ ok: true, counted: false, deduped: true });
  db.run(`UPDATE promos SET ${column} = COALESCE(${column}, 0) + 1 WHERE id = ?`, [req.params.id]);
  return res.json({ ok: true, counted: true });
}

router.post('/promos/:id/impression', (req, res) =>
  trackEvent(req, res, { column: 'impressions', dedupMs: IMPRESSION_DEDUP_MS, prefix: 'imp' }),
);

router.post('/promos/:id/click', (req, res) =>
  trackEvent(req, res, { column: 'clicks', dedupMs: CLICK_DEDUP_MS, prefix: 'clk' }),
);

router.post('/promos', requireAuth(['admin']), (req, res) => {
  const {
    title, subtitle, imageUrl, cta, link, sortOrder = 0, active = true, location = 'home',
    startAt = null, endAt = null, priority = 0, vendorId = null,
    pricingModel = 'flat', rate = 0, budget = 0, titleAr, subtitleAr, ctaAr,
  } = req.body || {};
  if (!title) return res.status(400).json({ error: 'Title required' });
  const db = req.app.locals.db;
  const style = readStyle(req.body || {});
  db.run(
    `INSERT INTO promos
       (id, title, subtitle, image_url, cta, link, sort_order, active, location,
        start_at, end_at, priority, vendor_id, pricing_model, rate, budget, impressions, clicks,
        title_ar, subtitle_ar, cta_ar, text_color, cover_color, cover_strength, button_color)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?)`,
    [
      uuid(), title, subtitle || '', imageUrl || '', cta || '', link || '', sortOrder,
      active ? 1 : 0, location, startAt || null, endAt || null, Number(priority) || 0,
      vendorId || null, pricingModel || 'flat', Number(rate) || 0, Number(budget) || 0,
      optText(titleAr, 80) || '', optText(subtitleAr, 120) || '', optText(ctaAr, 30) || '',
      style.textColor, style.coverColor, style.coverStrength, style.buttonColor,
    ],
  );
  res.status(201).json({ ok: true });
});

router.patch('/promos/:id', requireAuth(['admin']), (req, res) => {
  const {
    title, subtitle, imageUrl, cta, link, sortOrder, active, location,
    startAt, endAt, priority, vendorId, pricingModel, rate, budget, titleAr, subtitleAr, ctaAr,
  } = req.body || {};
  const db = req.app.locals.db;
  // sql.js throws on `undefined` bindings, so a partial PATCH must coerce
  // omitted fields to null.
  const nz = (v) => (v === undefined ? null : v);
  const style = readStyle(req.body || {});
  db.run(
    `UPDATE promos SET
       title = COALESCE(?, title),
       subtitle = COALESCE(?, subtitle),
       image_url = COALESCE(?, image_url),
       cta = COALESCE(?, cta),
       link = COALESCE(?, link),
       sort_order = COALESCE(?, sort_order),
       active = COALESCE(?, active),
       location = COALESCE(?, location),
       start_at = COALESCE(?, start_at),
       end_at = COALESCE(?, end_at),
       priority = COALESCE(?, priority),
       vendor_id = COALESCE(?, vendor_id),
       pricing_model = COALESCE(?, pricing_model),
       rate = COALESCE(?, rate),
       budget = COALESCE(?, budget),
       title_ar = COALESCE(?, title_ar),
       subtitle_ar = COALESCE(?, subtitle_ar),
       cta_ar = COALESCE(?, cta_ar),
       text_color = COALESCE(?, text_color),
       cover_color = COALESCE(?, cover_color),
       cover_strength = COALESCE(?, cover_strength),
       button_color = COALESCE(?, button_color)
     WHERE id = ?`,
    [
      nz(title), nz(subtitle), nz(imageUrl), nz(cta), nz(link), nz(sortOrder),
      active == null ? null : (active ? 1 : 0), nz(location),
      nz(startAt), nz(endAt), priority == null ? null : Number(priority),
      nz(vendorId), nz(pricingModel), rate == null ? null : Number(rate),
      budget == null ? null : Number(budget),
      optText(titleAr, 80), optText(subtitleAr, 120), optText(ctaAr, 30),
      style.textColor, style.coverColor, style.coverStrength, style.buttonColor, req.params.id,
    ],
  );
  res.json({ ok: true });
});

router.delete('/promos/:id', requireAuth(['admin']), (req, res) => {
  const db = req.app.locals.db;
  db.run('DELETE FROM promos WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
});

// featured blocks
router.get('/featured', (req, res) => {
  const db = req.app.locals.db;
  const rows = db.all('SELECT * FROM featured_blocks WHERE active = 1 ORDER BY sort_order');
  res.json({ blocks: rows.map((b) => ({ ...b, items: b.items ? JSON.parse(b.items) : [] })) });
});

router.post('/featured', requireAuth(['admin']), (req, res) => {
  const { title, type, items = [], sortOrder = 0, active = true } = req.body || {};
  if (!type) return res.status(400).json({ error: 'type required' });
  const db = req.app.locals.db;
  db.run(
    'INSERT INTO featured_blocks (id, title, type, items, sort_order, active) VALUES (?, ?, ?, ?, ?, ?)',
    [uuid(), title || '', type, JSON.stringify(items), sortOrder, active ? 1 : 0],
  );
  res.status(201).json({ ok: true });
});

router.patch('/featured/:id', requireAuth(['admin']), (req, res) => {
  const { title, type, items, sortOrder, active } = req.body || {};
  const db = req.app.locals.db;
  db.run(
    'UPDATE featured_blocks SET title = COALESCE(?, title), type = COALESCE(?, type), items = COALESCE(?, items), sort_order = COALESCE(?, sort_order), active = COALESCE(?, active) WHERE id = ?',
    [title, type, items ? JSON.stringify(items) : null, sortOrder, active == null ? null : (active ? 1 : 0), req.params.id],
  );
  res.json({ ok: true });
});

router.delete('/featured/:id', requireAuth(['admin']), (req, res) => {
  const db = req.app.locals.db;
  db.run('DELETE FROM featured_blocks WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
});

// home bundle
router.get('/home', (req, res) => {
  const db = req.app.locals.db;
  const promos = db
    .all('SELECT * FROM promos ORDER BY priority DESC, sort_order ASC')
    .filter((r) => isServable(r))
    .map((r) => publicPromo(r, db, req));
  const categories = db.all('SELECT * FROM categories ORDER BY sort_order').map((c) => publicCategory(req, c));
  const featured = db.all('SELECT * FROM featured_blocks WHERE active = 1 ORDER BY sort_order').map((b) => ({ ...b, items: b.items ? JSON.parse(b.items) : [] }));
  const vendorTags = db.all('SELECT * FROM vendor_tags ORDER BY sort_order').map(publicTag);
  const layout = home.loadHome(db);
  res.json({
    promos,
    categories,
    featured,
    vendorTags,
    featuredVendors: featuredVendors(db, req),
    featuredProducts: featuredProducts(db, req),
    homeSettings: homeSettings(db),
    // 1.15.0: the home page built from blocks in the dashboard "Home page".
    homeBlocks: home.resolveBlocks(db, req, layout.blocks, { promos }),
    homeOptions: layout.options,
    // 1.35.0: what the customer pays to send an order as a gift (admin "Prices").
    giftFee: prices.giftFee(db),
    // 1.38.0 (app 2.34.0): the gift's receiver types the delivery address
    // on the gift link (POST /gifts/:token/address); the buyer doesn't.
    giftAddressByRecipient: true,
  });
});

// 1.42.0 (app 2.38.0): customer policies, edited by the admin in the
// dashboard page "Policies". The app keeps the last copy for offline use.
router.get('/policies', (req, res) => {
  const db = req.app.locals.db;
  res.set('Cache-Control', 'no-cache');
  res.json(policies.publicPolicy(policies.load(db)));
});

// Admin: the policies as saved, the original words (for "Start again from
// the original"), and the icon names the app knows.
router.get('/policies/admin', requireAuth(['admin']), (req, res) => {
  const db = req.app.locals.db;
  res.json({ policies: policies.load(db), icons: policies.ICONS, types: policies.ITEM_TYPES });
});

router.put('/policies', requireAuth(['admin']), (req, res) => {
  const db = req.app.locals.db;
  const saved = policies.save(db, req.body || {});
  if (saved.error) return res.status(400).json({ error: saved.error });
  res.json({ ok: true, policies: saved });
});

router.post('/policies/reset', requireAuth(['admin']), (req, res) => {
  const db = req.app.locals.db;
  res.json({ ok: true, policies: policies.reset(db) });
});

// "See all" for one home block: its full list of products.
router.get('/home/blocks/:id/products', (req, res) => {
  const db = req.app.locals.db;
  const block = home.loadHome(db).blocks.find((b) => b.id === req.params.id);
  if (!block || !block.visible || !['product_row', 'product_grid'].includes(block.type)) {
    return res.status(404).json({ error: 'Block not found' });
  }
  const limit = block.source === 'manual' ? home.MAX_PRODUCTS : home.SEE_ALL_MAX;
  res.json({
    block: { id: block.id, type: block.type, titleEn: block.titleEn, titleAr: block.titleAr, source: block.source },
    products: home.blockProducts(db, req, block, { limit }),
  });
});

// 1.22.0: phone home screen widget. The app reads this and draws the widget.
function livePromos(db, req) {
  return db
    .all('SELECT * FROM promos ORDER BY priority DESC, sort_order ASC')
    .filter((r) => isServable(r))
    .map((r) => publicPromo(r, db, req));
}

router.get('/widget', (req, res) => {
  const db = req.app.locals.db;
  res.json(phoneWidget.widgetFeed(db, req, livePromos(db, req)));
});

// "Stores I follow" widget for the signed-in customer.
router.get('/widget/following', requireAuth(['customer']), (req, res) => {
  const db = req.app.locals.db;
  res.json(phoneWidget.followingFeed(db, req, req.user.id));
});

// 1.24.0: "Surprise me" widget: random products from followed stores
// (everyone else: random new products). ?count= 1-24, default 12.
router.get('/widget/random', optionalAuth, (req, res) => {
  const db = req.app.locals.db;
  const userId = req.user?.role === 'customer' ? req.user.id : null;
  res.set('Cache-Control', 'no-store');
  res.json(phoneWidget.randomFeed(db, req, userId, req.query.count));
});

// Admin: the widget settings as saved, plus what the widget shows right now.
router.get('/phone-widget', requireAuth(['admin']), (req, res) => {
  const db = req.app.locals.db;
  res.json({
    settings: phoneWidget.adminSettings(req, phoneWidget.loadSettings(db)),
    preview: phoneWidget.widgetFeed(db, req, livePromos(db, req)),
    sources: phoneWidget.SOURCES,
    looks: phoneWidget.LOOKS,
  });
});

router.put('/phone-widget', requireAuth(['admin']), (req, res) => {
  const db = req.app.locals.db;
  const settings = phoneWidget.saveSettings(db, req.body || {});
  if (!settings) return res.status(400).json({ error: 'settings must be an object' });
  res.json({ ok: true, settings: phoneWidget.adminSettings(req, settings), preview: phoneWidget.widgetFeed(db, req, livePromos(db, req)) });
});

// Admin: the home page blocks as saved (all of them, hidden ones too).
router.get('/home-blocks', requireAuth(['admin']), (req, res) => {
  const db = req.app.locals.db;
  const data = home.loadHome(db);
  const promoCount = db.all('SELECT * FROM promos').filter((r) => isServable(r)).length;
  // How many items each block shows right now, for the dashboard list.
  const counts = {};
  data.blocks.forEach((b) => {
    const [r] = home.resolveBlocks(db, req, [{ ...b, visible: true }], { promos: promoCount ? [1] : [] });
    counts[b.id] = r ? (r.products || r.vendors || r.banners || []).length || (r.usePromos ? promoCount : 0) : 0;
  });
  res.json({ ...data, blocks: home.withBannerUrls(req, data.blocks), counts, types: home.BLOCK_TYPES, sources: home.PRODUCT_SOURCES });
});

router.put('/home-blocks', requireAuth(['admin']), (req, res) => {
  const db = req.app.locals.db;
  const saved = home.saveHome(db, req.body || {});
  if (!saved) return res.status(400).json({ error: 'blocks must be a list' });
  res.json({ ok: true, ...saved, blocks: home.withBannerUrls(req, saved.blocks) });
});

// ---------------------------------------------------------------------------
// Home page curation (admin): pick & order featured brands / products, toggle
// the auto "New arrivals" section.
// ---------------------------------------------------------------------------
router.get('/home-settings', requireAuth(['admin']), (req, res) => {
  const db = req.app.locals.db;
  res.json({
    settings: homeSettings(db),
    featuredVendors: featuredVendors(db, req, { all: true }),
    featuredProducts: featuredProducts(db, req, { all: true }),
  });
});

router.patch('/home-settings', requireAuth(['admin']), (req, res) => {
  const db = req.app.locals.db;
  const { newArrivalsEnabled, sections } = req.body || {};
  if (sections != null) {
    const clean = cleanSections(sections);
    if (!clean) return res.status(400).json({ error: 'sections must be a list' });
    setSetting(db, 'home_sections', JSON.stringify(clean));
    const na = clean.find((sec) => sec.key === 'new_arrivals');
    if (na && newArrivalsEnabled == null) setSetting(db, 'new_arrivals_enabled', na.visible ? '1' : '0');
  }
  if (newArrivalsEnabled != null) {
    setSetting(db, 'new_arrivals_enabled', newArrivalsEnabled ? '1' : '0');
  }
  res.json({ ok: true, settings: homeSettings(db) });
});

// Replace the full featured-brands selection with an ordered list of vendor ids.
// Atomic: either the whole new selection applies or nothing changes.
router.post('/featured-brands', requireAuth(['admin']), (req, res) => {
  const db = req.app.locals.db;
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
  db.transaction((exec) => {
    exec('UPDATE vendors SET is_featured = 0, featured_order = 0');
    ids.forEach((id, i) => {
      exec('UPDATE vendors SET is_featured = 1, featured_order = ? WHERE id = ?', [i, id]);
    });
  });
  res.json({ ok: true, featuredVendors: featuredVendors(db, req, { all: true }) });
});

// Replace the full featured-products selection with an ordered list of product ids.
router.post('/featured-products', requireAuth(['admin']), (req, res) => {
  const db = req.app.locals.db;
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
  db.transaction((exec) => {
    exec('UPDATE products SET is_featured = 0, featured_order = 0');
    ids.forEach((id, i) => {
      exec('UPDATE products SET is_featured = 1, featured_order = ? WHERE id = ?', [i, id]);
    });
  });
  res.json({ ok: true, featuredProducts: featuredProducts(db, req, { all: true }) });
});

// vendor tags
function renameStoreTag(db, from, to) {
  db.all("SELECT id, tags FROM vendors WHERE tags LIKE ?", [`%${from}%`]).forEach((v) => {
    let tags;
    try {
      tags = JSON.parse(v.tags || '[]');
    } catch (e) {
      return;
    }
    if (!Array.isArray(tags) || !tags.includes(from)) return;
    const next = [...new Set(tags.map((x) => (x === from ? to : x)))];
    db.run('UPDATE vendors SET tags = ? WHERE id = ?', [JSON.stringify(next), v.id]);
  });
}

router.get('/vendor-tags', (req, res) => {
  const db = req.app.locals.db;
  const rows = db.all('SELECT * FROM vendor_tags ORDER BY sort_order').map(publicTag);
  res.json({ tags: rows });
});

router.post('/vendor-tags', requireAuth(['admin']), (req, res) => {
  const { name, nameAr, sortOrder = 0 } = req.body || {};
  const cleanName = optText(name, 30);
  if (!cleanName) return res.status(400).json({ error: 'Name required' });
  const db = req.app.locals.db;
  db.run('INSERT INTO vendor_tags (id, name, name_ar, sort_order) VALUES (?, ?, ?, ?)', [
    uuid(), cleanName, optText(nameAr, 30) || '', Number(sortOrder) || 0,
  ]);
  res.status(201).json({ ok: true });
});

// Renaming a tag also renames it on every store that has it, so the app's
// store filter keeps working.
router.patch('/vendor-tags/:id', requireAuth(['admin']), (req, res) => {
  const { name, nameAr, sortOrder } = req.body || {};
  const db = req.app.locals.db;
  const before = db.get('SELECT name FROM vendor_tags WHERE id = ?', [req.params.id]);
  const newName = optText(name, 30) || null;
  db.run(
    'UPDATE vendor_tags SET name = COALESCE(?, name), name_ar = COALESCE(?, name_ar), sort_order = COALESCE(?, sort_order) WHERE id = ?',
    [newName, optText(nameAr, 30), sortOrder ?? null, req.params.id],
  );
  if (before && newName && newName !== before.name) renameStoreTag(db, before.name, newName);
  res.json({ ok: true });
});

router.delete('/vendor-tags/:id', requireAuth(['admin']), (req, res) => {
  const db = req.app.locals.db;
  db.run('DELETE FROM vendor_tags WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
});

module.exports = router;
