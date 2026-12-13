// Home page blocks (server 1.15.0): the admin builds the app's home page from
// blocks, in any order and as many as they like (dashboard "Home page").
//
// Block types:
//   banner_slider  big banners that swipe left / right (empty = live ads)
//   stores         a row of store photos (1 or 2 lines)
//   categories     the category chips
//   banner_pair    two tall banners side by side
//   banner_full    one wide banner
//   product_row    products that scroll sideways, with "See all"
//   product_grid   up to 20 products, 2 per row, with "See all"
// Product blocks fill themselves from `source` or use the products the admin
// picked by hand (`manual`).
const crypto = require('crypto');
const { resolveUrl, toRelative } = require('./url');
const { serializeVendor, serializeProduct } = require('./serialize');
const { ACTIVE_VENDOR_SQL, PUBLIC_PRODUCT_SQL, PRODUCT_COLUMNS } = require('./catalog');
const { getSetting, setSetting } = require('./settings');
const { readStyle, fullStyle } = require('./bannerStyle');

const BLOCK_TYPES = ['banner_slider', 'stores', 'categories', 'banner_pair', 'banner_full', 'product_row', 'product_grid'];
const PRODUCT_SOURCES = ['manual', 'newest', 'trending', 'most_liked', 'best_selling', 'on_sale', 'store'];
const PRODUCT_TYPES = ['product_row', 'product_grid'];
const MAX_BLOCKS = 40;
const MAX_PRODUCTS = 20; // per block on the home page
const SEE_ALL_MAX = 100; // "See all" list for automatic sources
const MAX_STORES = 20;
const MAX_BANNERS = { banner_slider: 10, banner_pair: 2, banner_full: 1 };
const LINK_RE = /^(store|vendor|product|tag):[^\s]{1,120}$/;

const str = (value, max) => String(value == null ? '' : value).trim().slice(0, max);
const newId = () => `hb-${crypto.randomBytes(5).toString('hex')}`;

function cleanBanner(b) {
  if (!b || typeof b !== 'object') return null;
  const imageUrl = str(b.imageUrl ?? b.image_url, 500);
  if (!imageUrl) return null;
  const link = str(b.link, 140);
  return {
    imageUrl: toRelative(imageUrl),
    link: LINK_RE.test(link) ? link : '',
    titleEn: str(b.titleEn, 60),
    titleAr: str(b.titleAr, 60),
    // 1.20.0: words under the title, button text and colours.
    subtitleEn: str(b.subtitleEn, 120),
    subtitleAr: str(b.subtitleAr, 120),
    ctaEn: str(b.ctaEn, 30),
    ctaAr: str(b.ctaAr, 30),
    style: readStyle(b.style || {}),
  };
}

const idList = (value, max) => {
  if (!Array.isArray(value)) return [];
  const out = [];
  value.forEach((id) => {
    const s = str(id, 80);
    if (s && !out.includes(s) && out.length < max) out.push(s);
  });
  return out;
};

// Keeps only known fields with safe values. Unknown types are dropped.
function cleanBlock(input) {
  if (!input || typeof input !== 'object' || !BLOCK_TYPES.includes(input.type)) return null;
  const type = input.type;
  const id = /^[a-z0-9-]{3,40}$/i.test(String(input.id || '')) ? String(input.id) : newId();
  const block = {
    id,
    type,
    visible: input.visible !== false,
    titleEn: str(input.titleEn, 60),
    titleAr: str(input.titleAr, 60),
  };
  if (type in MAX_BANNERS) {
    block.banners = (Array.isArray(input.banners) ? input.banners : [])
      .map(cleanBanner).filter(Boolean).slice(0, MAX_BANNERS[type]);
  }
  if (type === 'stores') {
    block.vendorIds = idList(input.vendorIds, MAX_STORES);
    block.rows = Number(input.rows) === 2 ? 2 : 1;
    block.seeAll = input.seeAll !== false;
  }
  if (PRODUCT_TYPES.includes(type)) {
    block.source = PRODUCT_SOURCES.includes(input.source) ? input.source : 'manual';
    block.productIds = idList(input.productIds, MAX_PRODUCTS);
    block.vendorId = str(input.vendorId, 80) || null;
    const limit = Math.trunc(Number(input.limit));
    block.limit = Number.isFinite(limit) && limit >= 2 ? Math.min(limit, MAX_PRODUCTS) : (type === 'product_grid' ? MAX_PRODUCTS : 12);
    block.seeAll = input.seeAll !== false;
  }
  return block;
}

function cleanBlocks(input) {
  if (!Array.isArray(input)) return null;
  const seen = new Set();
  const out = [];
  input.forEach((raw) => {
    const block = cleanBlock(raw);
    if (!block || out.length >= MAX_BLOCKS) return;
    if (seen.has(block.id)) block.id = newId();
    seen.add(block.id);
    out.push(block);
  });
  return out;
}

function cleanOptions(input = {}) {
  return { showProductName: input.showProductName !== false };
}

// First time (nothing saved yet): start from the older home layout so nothing
// the admin set up before disappears.
function defaultBlocks(db) {
  let sections = [];
  try {
    sections = JSON.parse(getSetting(db, 'home_sections', '[]'));
  } catch (e) {
    sections = [];
  }
  const sec = (key) => (Array.isArray(sections) ? sections.find((s) => s && s.key === key) : null) || {};
  const visible = (key) => sec(key).visible !== false;
  const featuredIds = db
    .all('SELECT id FROM products WHERE is_featured = 1 ORDER BY featured_order ASC LIMIT ?', [MAX_PRODUCTS])
    .map((r) => r.id);
  const newArrivals = getSetting(db, 'new_arrivals_enabled', '1') !== '0';
  return cleanBlocks([
    { id: 'hb-banners', type: 'banner_slider', visible: visible('banners') },
    {
      id: 'hb-stores', type: 'stores', visible: visible('brands'), rows: 1,
      titleEn: sec('brands').titleEn || 'Most popular stores', titleAr: sec('brands').titleAr || 'المتاجر الأكثر شهرة',
    },
    { id: 'hb-categories', type: 'categories', visible: visible('categories'), titleEn: sec('categories').titleEn, titleAr: sec('categories').titleAr },
    { id: 'hb-trending', type: 'product_row', source: 'trending', titleEn: 'Trending now', titleAr: 'الأكثر رواجاً' },
    { id: 'hb-liked', type: 'product_row', source: 'most_liked', titleEn: 'Most liked', titleAr: 'الأكثر إعجاباً' },
    {
      id: 'hb-picked', type: 'product_grid', source: featuredIds.length ? 'manual' : 'best_selling', productIds: featuredIds,
      visible: visible('featured'), titleEn: sec('featured').titleEn || 'Picked for you', titleAr: sec('featured').titleAr || 'مختارات لك',
    },
    {
      id: 'hb-new', type: 'product_row', source: 'newest', visible: newArrivals && visible('new_arrivals'),
      titleEn: sec('new_arrivals').titleEn || 'New arrivals', titleAr: sec('new_arrivals').titleAr || 'وصل حديثاً',
    },
  ]);
}

function loadHome(db) {
  const raw = getSetting(db, 'home_blocks', null);
  let blocks = null;
  let options = {};
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      blocks = cleanBlocks(parsed.blocks);
      options = parsed.options || {};
    } catch (e) {
      blocks = null;
    }
  }
  return { blocks: blocks || defaultBlocks(db), options: cleanOptions(options), saved: !!blocks };
}

function saveHome(db, { blocks, options }) {
  const clean = cleanBlocks(blocks);
  if (!clean) return null;
  const opts = cleanOptions(options || {});
  setSetting(db, 'home_blocks', JSON.stringify({ blocks: clean, options: opts }));
  return { blocks: clean, options: opts, saved: true };
}

// ---------------------------------------------------------------------------
// Filling blocks for the app
// ---------------------------------------------------------------------------
function weekAgo(now = new Date()) {
  return new Date(now.getTime() - 7 * 24 * 3600 * 1000).toISOString().slice(0, 10);
}

function blockProducts(db, req, block, { limit } = {}) {
  const max = limit || block.limit || MAX_PRODUCTS;
  const pub = `SELECT ${PRODUCT_COLUMNS} FROM products WHERE ${PUBLIC_PRODUCT_SQL}`;
  let rows = [];
  switch (block.source) {
    case 'manual': {
      const ids = (block.productIds || []).slice(0, MAX_PRODUCTS);
      if (!ids.length) return [];
      const found = db.all(`${pub} AND products.id IN (${ids.map(() => '?').join(',')})`, ids);
      const byId = new Map(found.map((r) => [r.id, r]));
      rows = ids.map((id) => byId.get(id)).filter(Boolean);
      break;
    }
    case 'trending':
      // Most viewed in the last 7 days, then most viewed ever.
      rows = db.all(
        `${pub} ORDER BY (SELECT COALESCE(SUM(a.count), 0) FROM analytics_daily a
            WHERE a.entity_type = 'products' AND a.entity_id = products.id AND a.action = 'views' AND a.day >= ?) DESC,
          COALESCE(products.views, 0) DESC, products.created_at DESC LIMIT ?`,
        [weekAgo(), max],
      );
      break;
    case 'most_liked':
      rows = db.all(`${pub} ORDER BY COALESCE(products.likes, 0) DESC, products.created_at DESC LIMIT ?`, [max]);
      break;
    case 'best_selling':
      rows = db.all(`${pub} ORDER BY sold DESC, COALESCE(products.views, 0) DESC LIMIT ?`, [max]);
      break;
    case 'on_sale':
      rows = db.all(
        `${pub} AND products.compare_at_price > products.price
          ORDER BY (products.compare_at_price - products.price) / products.compare_at_price DESC LIMIT ?`,
        [max],
      );
      break;
    case 'store':
      if (!block.vendorId) return [];
      rows = db.all(`${pub} AND products.vendor_id = ? ORDER BY products.created_at DESC LIMIT ?`, [block.vendorId, max]);
      break;
    case 'newest':
    default:
      rows = db.all(`${pub} ORDER BY products.created_at DESC, products.rowid DESC LIMIT ?`, [max]);
  }
  return rows.slice(0, max).map((r) => serializeProduct(r, req));
}

function blockVendors(db, req, block) {
  const ids = block.vendorIds || [];
  let rows;
  if (ids.length) {
    const found = db.all(`SELECT * FROM vendors WHERE ${ACTIVE_VENDOR_SQL} AND id IN (${ids.map(() => '?').join(',')})`, ids);
    const byId = new Map(found.map((r) => [r.id, r]));
    rows = ids.map((id) => byId.get(id)).filter(Boolean);
  } else {
    // Nothing picked: the featured stores, then the most visited ones.
    rows = db.all(
      `SELECT * FROM vendors WHERE ${ACTIVE_VENDOR_SQL}
        ORDER BY is_featured DESC, featured_order ASC, COALESCE(views, 0) DESC LIMIT ?`,
      [block.rows === 2 ? 12 : 8],
    );
  }
  return rows.map((r) => serializeVendor(r, req));
}

// Dashboards (1.27.0): saved banner pictures are kept as /uploads/... paths;
// send them as full links so the dashboard (another address) can show them.
function withBannerUrls(req, blocks) {
  return (blocks || []).map((b) => (Array.isArray(b.banners)
    ? { ...b, banners: b.banners.map((x) => ({ ...x, imageUrl: x.imageUrl ? resolveUrl(req, x.imageUrl) : '' })) }
    : b));
}

function publicBanner(req, b) {
  return {
    image_url: resolveUrl(req, b.imageUrl),
    link: b.link,
    titleEn: b.titleEn,
    titleAr: b.titleAr,
    subtitleEn: b.subtitleEn || '',
    subtitleAr: b.subtitleAr || '',
    ctaEn: b.ctaEn || '',
    ctaAr: b.ctaAr || '',
    style: fullStyle(b.style || {}),
  };
}

// The blocks as the app gets them: only visible ones, already filled, and
// never an empty block (a block with nothing in it is left out).
function resolveBlocks(db, req, blocks, { promos = [] } = {}) {
  const out = [];
  blocks.forEach((block) => {
    if (!block.visible) return;
    const base = { id: block.id, type: block.type, titleEn: block.titleEn, titleAr: block.titleAr };
    if (block.type in MAX_BANNERS) {
      const banners = block.banners.map((b) => publicBanner(req, b));
      // An empty slider shows the live ads from "Banners & ads".
      if (block.type === 'banner_slider' && !banners.length) {
        if (promos.length) out.push({ ...base, banners: [], usePromos: true });
        return;
      }
      if (block.type === 'banner_pair' && banners.length < 2) return;
      if (banners.length) out.push({ ...base, banners, usePromos: false });
      return;
    }
    if (block.type === 'stores') {
      const vendors = blockVendors(db, req, block);
      if (vendors.length) out.push({ ...base, rows: block.rows, seeAll: block.seeAll, vendors });
      return;
    }
    if (block.type === 'categories') {
      out.push(base);
      return;
    }
    const products = blockProducts(db, req, block);
    if (products.length) out.push({ ...base, source: block.source, seeAll: block.seeAll, products });
  });
  return out;
}

module.exports = {
  withBannerUrls,
  BLOCK_TYPES,
  PRODUCT_SOURCES,
  MAX_PRODUCTS,
  SEE_ALL_MAX,
  cleanBlock,
  cleanBlocks,
  loadHome,
  saveHome,
  resolveBlocks,
  blockProducts,
  cleanBanner,
  publicBanner,
};
