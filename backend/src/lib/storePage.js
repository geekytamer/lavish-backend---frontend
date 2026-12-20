// Store page builder (server 1.24.0): a store lays out its own page in the
// app, like the admin does for the home page. Only stores the admin allowed
// (vendors.page_builder_enabled) can save a layout, and the app only uses it
// while the switch is on.
//
// Block types (everything scrolls down only: no sideways rows or arrows):
//   products_tall  1 product per row, big and tall
//   products_grid  2 products per row
//   banners        1 wide banner, 2 banners side by side (1.27.0), or 3
//                  banners together (one big + two small); `align` puts the
//                  words (1 banner) or the big banner (3) on the left or the
//                  right; `width` full (edge to edge) or inset (in the middle
//                  of the screen, narrower) (1.27.0)
// Options: `collection` start | end | off: where the store's full Collection
// (every product) shows (1.27.0); `showAllProducts` is still sent for
// apps before 2.19.0 (they always put it at the end).
//
// 1.28.0 (app 2.20.0): the store page has two tabs at the bottom, "Home" (these
// blocks, shown first) and "Collection" (every product, as before). New block:
//   photo_wall     product photos touching, no gaps or borders, no words,
//                  like Instagram; `columns` 2 or 3 per row
// No more "mostly products" rule: any mix of blocks.
//
// 1.31.0 (app 2.23.0): photo walls have a shape, `columns` 2, 3 or 4 across
// and `rows` 1 to 10 down (e.g. 4 x 3). The wall holds columns x rows photos
// (at most 30); `limit` follows the shape. Older saves without `rows` keep
// their count (rows = limit / columns, rounded up).
const crypto = require('crypto');
const { serializeProduct } = require('./serialize');
const { PUBLIC_PRODUCT_SQL, PRODUCT_COLUMNS } = require('./catalog');
const { cleanBanner, publicBanner } = require('./homeBlocks');

const BLOCK_TYPES = ['products_tall', 'products_grid', 'photo_wall', 'banners'];
const SOURCES = ['manual', 'newest', 'best_selling', 'most_liked', 'on_sale', 'all'];
const BANNER_LAYOUTS = ['one', 'two', 'three'];
const BANNER_COUNT = { one: 1, two: 2, three: 3 };
const WIDTHS = ['full', 'inset'];
const COLLECTION = ['start', 'end', 'off'];
const ALIGNS = ['left', 'right'];
const WALL_COLUMNS = [2, 3, 4];
const WALL_ROWS = { min: 1, max: 10 };
const MAX_BLOCKS = 30;
const MAX_PRODUCTS = { products_tall: 20, products_grid: 40, photo_wall: 30 };
const DEFAULT_LIMIT = { products_tall: 6, products_grid: 10, photo_wall: 9 };

const str = (value, max) => String(value == null ? '' : value).trim().slice(0, max);
const newId = () => `sp-${crypto.randomBytes(5).toString('hex')}`;

const idList = (value, max) => {
  if (!Array.isArray(value)) return [];
  const out = [];
  value.forEach((id) => {
    const s = str(id, 80);
    if (s && !out.includes(s) && out.length < max) out.push(s);
  });
  return out;
};

// `ownProduct(id)` says whether a product belongs to this store: banners may
// only open the store's own products, and hand-picked lists only hold them.
function cleanBlock(input, ownProduct) {
  if (!input || typeof input !== 'object' || !BLOCK_TYPES.includes(input.type)) return null;
  const type = input.type;
  const block = {
    id: /^[a-z0-9-]{3,40}$/i.test(String(input.id || '')) ? String(input.id) : newId(),
    type,
    visible: input.visible !== false,
    titleEn: str(input.titleEn, 60),
    titleAr: str(input.titleAr, 60),
  };
  if (type === 'banners') {
    block.layout = BANNER_LAYOUTS.includes(input.layout) ? input.layout : 'one';
    block.align = ALIGNS.includes(input.align) ? input.align : 'left';
    block.width = WIDTHS.includes(input.width) ? input.width : 'full';
    const max = BANNER_COUNT[block.layout];
    block.banners = (Array.isArray(input.banners) ? input.banners : [])
      .map(cleanBanner)
      .filter(Boolean)
      .map((b) => {
        const m = /^product:(.+)$/.exec(b.link || '');
        return { ...b, link: m && ownProduct(m[1]) ? b.link : '' };
      })
      .slice(0, max);
    return block;
  }
  const max = MAX_PRODUCTS[type];
  block.source = SOURCES.includes(input.source) ? input.source : 'newest';
  block.productIds = idList(input.productIds, max).filter(ownProduct);
  const limit = Math.trunc(Number(input.limit));
  block.limit = Number.isFinite(limit) && limit >= 1 ? Math.min(limit, max) : DEFAULT_LIMIT[type];
  if (type === 'photo_wall') {
    block.columns = WALL_COLUMNS.includes(Number(input.columns)) ? Number(input.columns) : 3;
    let rows = Math.trunc(Number(input.rows));
    if (!Number.isFinite(rows) || rows < WALL_ROWS.min) rows = Math.ceil(block.limit / block.columns);
    block.rows = Math.max(WALL_ROWS.min, Math.min(WALL_ROWS.max, rows));
    // The shape decides how many photos: a 4 x 3 wall holds 12.
    block.limit = Math.min(block.columns * block.rows, max);
    block.productIds = block.productIds.slice(0, block.limit);
  }
  return block;
}

function cleanLayout(input, ownProduct = () => true) {
  if (!input || typeof input !== 'object' || !Array.isArray(input.blocks)) return null;
  const seen = new Set();
  const blocks = [];
  input.blocks.forEach((raw) => {
    const block = cleanBlock(raw, ownProduct);
    if (!block || blocks.length >= MAX_BLOCKS) return;
    if (seen.has(block.id)) block.id = newId();
    seen.add(block.id);
    blocks.push(block);
  });
  return { blocks, options: cleanOptions(input.options) };
}

// Where the full Collection (every product, with sort) shows: above or under
// the store's blocks, or not at all. Older layouts only had showAllProducts.
function cleanOptions(input) {
  const opts = input && typeof input === 'object' ? input : {};
  let collection = COLLECTION.includes(opts.collection) ? opts.collection : null;
  if (!collection) collection = opts.showAllProducts === false ? 'off' : 'end';
  return { collection, showAllProducts: collection !== 'off' };
}

function ownProductCheck(db, vendorId) {
  const ids = new Set(db.all('SELECT id FROM products WHERE vendor_id = ?', [vendorId]).map((r) => r.id));
  return (id) => ids.has(id);
}

function loadLayout(db, vendorId) {
  const row = db.get('SELECT page_builder_enabled, page_layout FROM vendors WHERE id = ?', [vendorId]);
  if (!row) return null;
  let layout = null;
  if (row.page_layout) {
    try {
      layout = cleanLayout(JSON.parse(row.page_layout));
    } catch (e) {
      layout = null;
    }
  }
  return {
    enabled: !!row.page_builder_enabled,
    saved: !!layout,
    blocks: layout ? layout.blocks : [],
    options: layout ? layout.options : cleanOptions({}),
  };
}

function saveLayout(db, vendorId, input) {
  const clean = cleanLayout(input, ownProductCheck(db, vendorId));
  if (!clean) return null;
  db.run('UPDATE vendors SET page_layout = ?, updated_at = ? WHERE id = ?', [
    JSON.stringify(clean), new Date().toISOString(), vendorId,
  ]);
  return loadLayout(db, vendorId);
}

function blockProducts(db, req, vendorId, block) {
  const pub = `SELECT ${PRODUCT_COLUMNS} FROM products WHERE ${PUBLIC_PRODUCT_SQL} AND products.vendor_id = ?`;
  const max = block.limit;
  let rows;
  switch (block.source) {
    case 'manual': {
      const ids = block.productIds || [];
      if (!ids.length) return [];
      const found = db.all(`${pub} AND products.id IN (${ids.map(() => '?').join(',')})`, [vendorId, ...ids]);
      const byId = new Map(found.map((r) => [r.id, r]));
      rows = ids.map((id) => byId.get(id)).filter(Boolean);
      break;
    }
    case 'best_selling':
      rows = db.all(`${pub} ORDER BY sold DESC, COALESCE(products.views, 0) DESC LIMIT ?`, [vendorId, max]);
      break;
    case 'most_liked':
      rows = db.all(`${pub} ORDER BY COALESCE(products.likes, 0) DESC, products.created_at DESC LIMIT ?`, [vendorId, max]);
      break;
    case 'on_sale':
      rows = db.all(
        `${pub} AND products.compare_at_price > products.price
          ORDER BY (products.compare_at_price - products.price) / products.compare_at_price DESC LIMIT ?`,
        [vendorId, max],
      );
      break;
    case 'newest':
    case 'all':
    default:
      rows = db.all(`${pub} ORDER BY products.created_at DESC, products.rowid DESC LIMIT ?`, [vendorId, max]);
  }
  return rows.slice(0, max).map((r) => serializeProduct(r, req));
}

// What the app gets: only visible blocks, filled, and never an empty block.
// `enabled: false` (or no blocks) = the app shows the normal store page.
function publicPage(db, req, vendorId) {
  const layout = loadLayout(db, vendorId);
  if (!layout || !layout.enabled || !layout.saved) {
    return { enabled: false, blocks: [], options: cleanOptions({}) };
  }
  const blocks = [];
  layout.blocks.forEach((block) => {
    if (!block.visible) return;
    const base = { id: block.id, type: block.type, titleEn: block.titleEn, titleAr: block.titleAr };
    if (block.type === 'banners') {
      const banners = block.banners.map((b) => publicBanner(req, b));
      if (block.layout !== 'one' && banners.length < BANNER_COUNT[block.layout]) {
        // Not all three photos yet: show what is there as single banners.
        banners.forEach((b, i) => blocks.push({ ...base, id: `${block.id}-${i}`, group: block.id, layout: 'one', align: block.align, width: block.width, banners: [b] }));
        return;
      }
      if (banners.length) blocks.push({ ...base, layout: block.layout, align: block.align, width: block.width, banners });
      return;
    }
    const products = blockProducts(db, req, vendorId, block);
    if (!products.length) return;
    const extra = block.type === 'photo_wall' ? { columns: block.columns, rows: block.rows } : {};
    blocks.push({ ...base, source: block.source, ...extra, products });
  });
  // 1.28.0: no "mostly products" rule any more: in the app (2.20.0) the
  // store's design is its own "Home" tab and every product is in "Collection".
  return { enabled: blocks.length > 0, blocks: blocks.map(({ group, ...b }) => b), options: layout.options };
}

module.exports = {
  BLOCK_TYPES,
  WALL_COLUMNS,
  WALL_ROWS,
  SOURCES,
  MAX_BLOCKS,
  MAX_PRODUCTS,
  cleanLayout,
  loadLayout,
  saveLayout,
  publicPage,
};
