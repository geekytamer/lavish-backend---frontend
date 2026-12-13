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
const crypto = require('crypto');
const { serializeProduct } = require('./serialize');
const { PUBLIC_PRODUCT_SQL, PRODUCT_COLUMNS } = require('./catalog');
const { cleanBanner, publicBanner } = require('./homeBlocks');

const BLOCK_TYPES = ['products_tall', 'products_grid', 'banners'];
const PRODUCT_TYPES = ['products_tall', 'products_grid'];
const SOURCES = ['manual', 'newest', 'best_selling', 'most_liked', 'on_sale', 'all'];
const BANNER_LAYOUTS = ['one', 'two', 'three'];
const BANNER_COUNT = { one: 1, two: 2, three: 3 };
const WIDTHS = ['full', 'inset'];
const COLLECTION = ['start', 'end', 'off'];
const ALIGNS = ['left', 'right'];
const MAX_BLOCKS = 30;
const MAX_PRODUCTS = { products_tall: 20, products_grid: 40 };
const DEFAULT_LIMIT = { products_tall: 6, products_grid: 10 };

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

// Owner rule (server 1.26.0): a store page is mostly products. Banners are
// welcome, but among the blocks the app shows (visible ones):
//   - there must be fewer banner rows than product blocks, and
//   - two banner rows may not sit right next to each other.
// Returns null when the layout is fine, or { code, error }.
function balanceProblem(blocks) {
  const shown = blocks.filter((b) => b.visible !== false);
  const banners = shown.filter((b) => b.type === 'banners').length;
  const products = shown.length - banners;
  if (banners && banners >= products) {
    return {
      code: 'TOO_MANY_BANNERS',
      error: `Most of the page must be products: ${banners} banner row(s) need at least ${banners + 1} product block(s) (now ${products}).`,
    };
  }
  for (let i = 1; i < shown.length; i += 1) {
    if (shown[i].type === 'banners' && shown[i - 1].type === 'banners') {
      return { code: 'BANNERS_TOGETHER', error: 'Put a product block between two banner rows.' };
    }
  }
  return null;
}

// Same rule for what the app gets (a product block can turn out empty, e.g.
// nothing on sale): banner rows that would break it are left out.
function keepBalance(blocks) {
  const out = [];
  const products = blocks.filter((b) => b.type !== 'banners').length;
  let banners = 0;
  const groups = new Set();
  blocks.forEach((b) => {
    if (b.type !== 'banners') { out.push(b); return; }
    const group = b.group || b.id;
    const prev = out[out.length - 1];
    if (prev && prev.type === 'banners' && (prev.group || prev.id) !== group) return;
    if (!groups.has(group)) {
      if (banners >= products - 1) return; // at most products - 1 banner rows
      groups.add(group);
      banners += 1;
    }
    out.push(b);
  });
  return out.map(({ group, ...b }) => b);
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
  const problem = balanceProblem(clean.blocks);
  if (problem) return { problem };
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
    if (products.length) blocks.push({ ...base, source: block.source, products });
  });
  const kept = keepBalance(blocks);
  return { enabled: kept.length > 0, blocks: kept, options: layout.options };
}

module.exports = {
  BLOCK_TYPES,
  SOURCES,
  MAX_BLOCKS,
  MAX_PRODUCTS,
  cleanLayout,
  balanceProblem,
  keepBalance,
  loadLayout,
  saveLayout,
  publicPage,
};
