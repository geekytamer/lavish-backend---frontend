// Phone home screen widget (server 1.22.0): the admin chooses what the app's
// widget shows in the dashboard page "Phone widget".
//
// Settings (saved as `phone_widget`):
//   source        which products: newest, trending, best_selling, most_liked,
//                 on_sale, store (one store) or manual (picked by hand)
//   productIds    for manual, vendorId for store
//   bannerMode    'ads' (first live ad), 'custom' (banner below) or 'none'
//   banner        { imageUrl, link, titleEn/Ar, subtitleEn/Ar, ctaEn/Ar, style }
//   titleEn/Ar    words at the top of the large widget
//   look          'white' | 'black' | 'purple'
//   showPrice, showOldPrice, showStore
//   allowFollowing  customers may add the "Stores I follow" widget
const home = require('./homeBlocks');
const { resolveUrl, toRelative } = require('./url');
const { readStyle, fullStyle } = require('./bannerStyle');
const { getSetting, setSetting } = require('./settings');
const { PUBLIC_PRODUCT_SQL, PRODUCT_COLUMNS } = require('./catalog');
const { serializeProduct, serializeVendor } = require('./serialize');
const follows = require('./follows');

const SOURCES = ['newest', 'trending', 'best_selling', 'most_liked', 'on_sale', 'store', 'manual'];
const LOOKS = ['white', 'black', 'purple'];
const BANNER_MODES = ['ads', 'custom', 'none'];
const MAX_PRODUCTS = 4;
const LINK_RE = /^(store|vendor|product|tag):[^\s]{1,120}$/;

const str = (value, max) => String(value == null ? '' : value).trim().slice(0, max);

const DEFAULTS = {
  source: 'newest',
  productIds: [],
  vendorId: null,
  bannerMode: 'ads',
  banner: null,
  titleEn: 'New arrivals',
  titleAr: 'وصل حديثاً',
  look: 'white',
  showPrice: true,
  showOldPrice: true,
  showStore: true,
  allowFollowing: true,
};

function cleanBanner(b) {
  if (!b || typeof b !== 'object') return null;
  const imageUrl = str(b.imageUrl ?? b.image_url, 500);
  if (!imageUrl) return null;
  const link = str(b.link, 140);
  return {
    imageUrl: toRelative(imageUrl),
    link: LINK_RE.test(link) ? link : '',
    titleEn: str(b.titleEn, 40),
    titleAr: str(b.titleAr, 40),
    subtitleEn: str(b.subtitleEn, 60),
    subtitleAr: str(b.subtitleAr, 60),
    ctaEn: str(b.ctaEn, 20),
    ctaAr: str(b.ctaAr, 20),
    style: readStyle(b.style || {}),
  };
}

/** Keeps only known fields with safe values. */
function cleanSettings(input = {}) {
  const ids = Array.isArray(input.productIds) ? input.productIds : [];
  const productIds = [];
  ids.forEach((id) => {
    const s = str(id, 80);
    if (s && !productIds.includes(s) && productIds.length < MAX_PRODUCTS) productIds.push(s);
  });
  const bannerMode = BANNER_MODES.includes(input.bannerMode) ? input.bannerMode : DEFAULTS.bannerMode;
  const banner = cleanBanner(input.banner);
  return {
    source: SOURCES.includes(input.source) ? input.source : DEFAULTS.source,
    productIds,
    vendorId: str(input.vendorId, 80) || null,
    // "custom" without a picture falls back to the live ads.
    bannerMode: bannerMode === 'custom' && !banner ? 'ads' : bannerMode,
    banner,
    titleEn: str(input.titleEn, 30) || DEFAULTS.titleEn,
    titleAr: str(input.titleAr, 30) || DEFAULTS.titleAr,
    look: LOOKS.includes(input.look) ? input.look : DEFAULTS.look,
    showPrice: input.showPrice !== false,
    showOldPrice: input.showOldPrice !== false,
    showStore: input.showStore !== false,
    allowFollowing: input.allowFollowing !== false,
  };
}

function loadSettings(db) {
  const raw = getSetting(db, 'phone_widget', null);
  if (!raw) return { ...cleanSettings(DEFAULTS), saved: false };
  try {
    return { ...cleanSettings(JSON.parse(raw)), saved: true };
  } catch (e) {
    return { ...cleanSettings(DEFAULTS), saved: false };
  }
}

/** Settings for the dashboard: the banner picture as a full address. */
function adminSettings(req, settings) {
  if (!settings.banner) return settings;
  return { ...settings, banner: { ...settings.banner, imageUrl: resolveUrl(req, settings.banner.imageUrl) } };
}

function saveSettings(db, input) {
  if (!input || typeof input !== 'object') return null;
  const clean = cleanSettings(input);
  setSetting(db, 'phone_widget', JSON.stringify(clean));
  return { ...clean, saved: true };
}

function widgetProducts(db, req, settings) {
  return home.blockProducts(db, req, {
    source: settings.source,
    productIds: settings.productIds,
    vendorId: settings.vendorId,
    limit: MAX_PRODUCTS,
  }, { limit: MAX_PRODUCTS });
}

/** The banner the widget shows, or null. `promos` = live ads (public shape). */
function widgetBanner(req, settings, promos = []) {
  if (settings.bannerMode === 'none') return null;
  if (settings.bannerMode === 'custom' && settings.banner) {
    const b = settings.banner;
    return {
      image_url: resolveUrl(req, b.imageUrl),
      link: b.link,
      titleEn: b.titleEn,
      titleAr: b.titleAr,
      subtitleEn: b.subtitleEn,
      subtitleAr: b.subtitleAr,
      ctaEn: b.ctaEn,
      ctaAr: b.ctaAr,
      style: fullStyle(b.style || {}),
    };
  }
  const p = promos[0];
  if (!p || !p.image_url) return null;
  return {
    image_url: p.image_url,
    link: p.link || (p.vendor_id ? `store:${p.vendor_id}` : ''),
    titleEn: p.title || '',
    titleAr: p.title_ar || '',
    subtitleEn: p.subtitle || '',
    subtitleAr: p.subtitle_ar || '',
    ctaEn: p.cta || '',
    ctaAr: p.cta_ar || '',
    style: p.style || fullStyle({}),
  };
}

/** Everything the app needs to draw the widget. */
function widgetFeed(db, req, promos = []) {
  const settings = loadSettings(db);
  delete settings.saved;
  return {
    look: settings.look,
    titleEn: settings.titleEn,
    titleAr: settings.titleAr,
    showPrice: settings.showPrice,
    showOldPrice: settings.showOldPrice,
    showStore: settings.showStore,
    allowFollowing: settings.allowFollowing,
    banner: widgetBanner(req, settings, promos),
    products: widgetProducts(db, req, settings),
  };
}

/**
 * "Stores I follow" widget for one customer: the followed store with the most
 * new products (then the latest follow), its newest products and how many are new.
 */
function followingFeed(db, req, userId) {
  const rows = db.all(
    `SELECT f.created_at AS followed_at, f.seen_at, v.* FROM store_follows f
       JOIN vendors v ON v.id = f.vendor_id
      WHERE f.user_id = ? AND (v.status IS NULL OR v.status = 'active')
      ORDER BY datetime(f.created_at) DESC`,
    [userId],
  );
  const stores = rows.map((r) => ({
    row: r,
    newCount: follows.newProductCount(db, r.id, r.seen_at || r.followed_at),
  }));
  stores.sort((a, b) => b.newCount - a.newCount);
  const top = stores[0];
  if (!top) return { store: null, newCount: 0, products: [] };
  const products = db
    .all(
      `SELECT ${PRODUCT_COLUMNS} FROM products WHERE ${PUBLIC_PRODUCT_SQL} AND products.vendor_id = ?
        ORDER BY products.created_at DESC, products.rowid DESC LIMIT ?`,
      [top.row.id, MAX_PRODUCTS],
    )
    .map((r) => serializeProduct(r, req));
  return { store: serializeVendor(top.row, req), newCount: top.newCount, products };
}

// 1.24.0: "Surprise me" widget. Not set up by the admin: random products from
// the stores the customer follows. The app saves several pictures and the
// phone shows a new one every 30 minutes. A guest, or a customer who follows
// no store (or whose stores have nothing for sale), gets random new products
// from every store instead (`mode: 'all'`).
const RANDOM_MAX = 24;
function randomFeed(db, req, userId, count = 12) {
  const n = Math.max(1, Math.min(RANDOM_MAX, Math.trunc(Number(count)) || 12));
  const withStore = (r) => ({ ...serializeProduct(r, req), vendor_name: r.vendor_name || '' });
  const pick = (extraSql, params) => db.all(
    `SELECT ${PRODUCT_COLUMNS}, (SELECT name FROM vendors WHERE vendors.id = products.vendor_id) AS vendor_name
       FROM products WHERE ${PUBLIC_PRODUCT_SQL} AND products.image_url IS NOT NULL AND products.image_url != ''
       ${extraSql} ORDER BY RANDOM() LIMIT ?`,
    [...params, n],
  );
  let storeCount = 0;
  if (userId) {
    storeCount = db.get(
      `SELECT COUNT(*) AS c FROM store_follows f JOIN vendors v ON v.id = f.vendor_id
        WHERE f.user_id = ? AND (v.status IS NULL OR v.status = 'active')`,
      [userId],
    ).c;
    if (storeCount) {
      const rows = pick('AND products.vendor_id IN (SELECT vendor_id FROM store_follows WHERE user_id = ?)', [userId]);
      if (rows.length) return { mode: 'following', storeCount, products: rows.map(withStore) };
    }
  }
  // Fallback: random picks among the 60 newest products of all stores.
  const rows = pick(
    `AND products.id IN (SELECT id FROM products p2 WHERE p2.status IS NULL OR p2.status = 'active'
       ORDER BY p2.created_at DESC LIMIT 60)`,
    [],
  );
  return { mode: 'all', storeCount, products: rows.map(withStore) };
}

module.exports = {
  randomFeed,
  SOURCES,
  LOOKS,
  BANNER_MODES,
  MAX_PRODUCTS,
  cleanSettings,
  loadSettings,
  saveSettings,
  adminSettings,
  widgetFeed,
  followingFeed,
};
