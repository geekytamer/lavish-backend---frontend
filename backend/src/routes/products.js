const express = require('express');
const plans = require('../lib/plans');
const crypto = require('crypto');
const { v4: uuid } = require('uuid');
const { requireAuth, optionalAuth, isAdmin, ownsVendor } = require('../middleware/auth');
const { toRelative } = require('../lib/url');
const { serializeProduct } = require('../lib/serialize');
const { PUBLIC_PRODUCT_SQL, PRODUCT_COLUMNS, PRODUCT_NAME_MAX } = require('../lib/catalog');
const v = require('../lib/validate');
const tailoring = require('../lib/tailoring');

const router = express.Router();

const PRODUCT_STATUSES = ['active', 'draft', 'hidden'];
const MAX_DESCRIPTION = 300;
const SKU_RE = /^[A-Z0-9][A-Z0-9._-]{0,39}$/;
const SKU_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I

function normalizeSku(value) {
  if (v.isBlank(value)) return null;
  const sku = String(value).trim().toUpperCase().replace(/\s+/g, '-');
  if (!SKU_RE.test(sku)) {
    throw new v.ValidationError('sku', 'SKU may only use letters, numbers, dots, dashes and underscores (max 40)');
  }
  return sku;
}

function generateSku(db, vendorId) {
  for (let i = 0; i < 10; i += 1) {
    const bytes = crypto.randomBytes(6);
    const code = Array.from(bytes, (b) => SKU_ALPHABET[b % SKU_ALPHABET.length]).join('');
    const sku = `LV-${code}`;
    if (!db.get('SELECT id FROM products WHERE vendor_id = ? AND sku = ?', [vendorId, sku])) return sku;
  }
  throw new Error('Could not generate a unique SKU');
}

function skuTaken(db, vendorId, sku, exceptId = null) {
  return !!db.get('SELECT id FROM products WHERE vendor_id = ? AND sku = ? AND id != ?', [vendorId, sku, exceptId || '']);
}

// Product name: at most PRODUCT_NAME_MAX letters (Arabic or emoji count as one).
function productName(value) {
  const name = v.text('name', value, 500);
  if (name && [...name].length > PRODUCT_NAME_MAX) {
    throw new v.ValidationError('name', `Product name must be at most ${PRODUCT_NAME_MAX} characters`);
  }
  return name;
}

const flag = (value) => (value === undefined || value === null ? null : (value === true || value === 1 || value === '1' || value === 'true' ? 1 : 0));
const pick = (body, ...keys) => {
  const key = keys.find((k) => Object.prototype.hasOwnProperty.call(body, k));
  return key === undefined ? undefined : body[key];
};

// Sizes the store marked as sold out; only sizes the product has.
function soldOutSizes(value, sizes) {
  if (value === undefined || value === null) return null;
  const list = v.stringList('soldOutSizes', value, { maxItems: 30, maxLen: 20 });
  return Array.isArray(sizes) ? list.filter((s) => sizes.includes(s)) : list;
}

// Old price ("was" price). Empty or 0 clears it; it must be above the price.
function compareAtPrice(body, price) {
  const value = pick(body, 'compareAtPrice', 'compare_at_price');
  if (value === undefined) return undefined;
  if (value === null || value === '' || Number(value) === 0) return null;
  const n = v.number('compareAtPrice', value, { min: 0, max: 1000000 });
  if (price != null && n <= Number(price)) {
    throw new v.ValidationError('compareAtPrice', 'The old price must be higher than the price');
  }
  return n;
}

const isUniqueViolation = (err) => err && /UNIQUE constraint failed/.test(err.message || '');

// Admin sees everything; a vendor sees all of its own products; everyone else
// sees only public (active product + active store) items.
function listProducts(req, vendorId) {
  const db = req.app.locals.db;
  const where = [];
  const params = [];
  if (vendorId) {
    where.push('products.vendor_id = ?');
    params.push(vendorId);
  }
  const privileged = isAdmin(req) || (vendorId && ownsVendor(req, vendorId));
  if (!privileged) where.push(PUBLIC_PRODUCT_SQL);
  const sql = `SELECT ${PRODUCT_COLUMNS} FROM products${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`;
  return db.all(sql, params).map((row) => serializeProduct(row, req));
}

router.get('/', optionalAuth, v.handle(async (req, res) => {
  res.json({ products: listProducts(req, req.query.vendorId) });
}));

router.get('/vendor/:vendorId', optionalAuth, v.handle(async (req, res) => {
  res.json({ products: listProducts(req, req.params.vendorId) });
}));

router.get('/:id', optionalAuth, v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const row = db.get(`SELECT ${PRODUCT_COLUMNS} FROM products WHERE id = ?`, [req.params.id]);
  if (!row) return res.status(404).json({ error: 'Product not found' });
  const privileged = ownsVendor(req, row.vendor_id);
  if (!privileged && !db.get(`SELECT id FROM products WHERE id = ? AND ${PUBLIC_PRODUCT_SQL}`, [row.id])) {
    return res.status(404).json({ error: 'Product not found' });
  }
  res.json({ product: serializeProduct(row, req) });
}));

function readColors(body) {
  // colorSwatches [{name, hex}] wins; colors stays a plain list of names.
  const swatchInput = body.colorSwatches ?? body.color_swatches;
  if (swatchInput !== undefined && swatchInput !== null) {
    const swatches = v.colorSwatches('colorSwatches', swatchInput);
    return { colors: swatches.map((s) => s.name), swatches };
  }
  if (body.colors !== undefined && body.colors !== null) {
    return { colors: v.stringList('colors', body.colors, { maxItems: 30, maxLen: 30 }), swatches: undefined };
  }
  return { colors: undefined, swatches: undefined };
}

// A product can have up to MAX_PRODUCT_PHOTOS photos in total (cover + gallery).
const MAX_PRODUCT_PHOTOS = 10;
function checkPhotoCount(gallery) {
  if (!Array.isArray(gallery)) return;
  const count = new Set(gallery.filter(Boolean)).size;
  if (count > MAX_PRODUCT_PHOTOS) {
    throw new v.ValidationError('gallery', `A product can have at most ${MAX_PRODUCT_PHOTOS} photos`);
  }
}

router.post('/', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
  const body = req.body || {};
  const {
    id, vendorId, name, description = '', price, categoryId = null, imageUrl = '', gallery = [],
    isFeatured = false, stockQuantity = 0, tags = [], status = 'active',
  } = body;
  if (!name || price == null || price === '') return res.status(400).json({ error: 'name and price required' });
  checkPhotoCount(gallery);
  const resolvedVendorId = req.user.role === 'vendor' ? req.user.vendorId : vendorId;
  if (!resolvedVendorId) return res.status(400).json({ error: 'vendorId required' });

  const db = req.app.locals.db;
  if (!db.get('SELECT id FROM vendors WHERE id = ?', [resolvedVendorId])) {
    throw new v.ValidationError('vendorId', 'Store not found');
  }
  // 1.32.0: the store's plan may limit how many products it has.
  if (req.user.role === 'vendor') {
    const { maxProducts } = plans.vendorAccess(db, resolvedVendorId);
    const count = db.get('SELECT COUNT(*) AS n FROM products WHERE vendor_id = ?', [resolvedVendorId]).n;
    if (maxProducts && count >= maxProducts) {
      return res.status(403).json({
        error: `Your plan allows ${maxProducts} products. Ask Lavish Look for a bigger plan to add more.`,
        code: 'PRODUCT_LIMIT', limit: maxProducts,
      });
    }
  }
  const cleanName = productName(name);
  const cleanPrice = v.number('price', price, { min: 0, max: 1000000 });
  const cleanDescription = v.text('description', description, MAX_DESCRIPTION) || '';
  const cleanStock = Math.trunc(v.number('stockQuantity', stockQuantity, { min: 0, max: 1000000 }) ?? 0);
  v.oneOf('status', status, PRODUCT_STATUSES);
  const sizes = v.stringList('sizes', body.sizes, { maxItems: 30, maxLen: 20 });
  const { colors = [], swatches } = readColors(body);
  const allowNotes = flag(pick(body, 'allowNotes', 'allow_notes')) || 0;
  const showStock = flag(pick(body, 'showStock', 'show_stock')) || 0;
  const soldOut = flag(pick(body, 'soldOut', 'sold_out')) || 0;
  const soldOutSizesList = soldOutSizes(pick(body, 'soldOutSizes', 'sold_out_sizes'), sizes) || [];
  const oldPrice = compareAtPrice(body, cleanPrice) ?? null;
  // 1.52.0: made to measure instead of fixed sizes.
  const tailored = tailoring.clean(body.tailoring);

  let sku = normalizeSku(body.sku);
  if (sku && skuTaken(db, resolvedVendorId, sku)) {
    return res.status(409).json({ error: `SKU ${sku} is already used by another of your products`, field: 'sku' });
  }
  if (!sku) sku = generateSku(db, resolvedVendorId);

  const productId = id || `p-${uuid().slice(0, 8)}`;
  if (db.get('SELECT id FROM products WHERE id = ?', [productId])) {
    return res.status(409).json({ error: 'A product with this id already exists' });
  }
  const now = new Date().toISOString();
  // Featured placement is home-page curation, which only admins control.
  const featured = isAdmin(req) && isFeatured ? 1 : 0;
  try {
    db.run(
      `INSERT INTO products (id, vendor_id, name, description, price, sizes, colors, color_swatches, category_id, image_url,
                             gallery, is_featured, stock_quantity, tags, sku, status, created_at, updated_at,
                             allow_notes, sold_out, sold_out_sizes, show_stock, compare_at_price, tailoring)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        productId, resolvedVendorId, cleanName, cleanDescription, cleanPrice,
        JSON.stringify(sizes), JSON.stringify(colors), swatches ? JSON.stringify(swatches) : null,
        categoryId || null, imageUrl ? toRelative(imageUrl) : '',
        JSON.stringify((Array.isArray(gallery) ? gallery : []).filter(Boolean).map((g) => toRelative(g))),
        featured, cleanStock, JSON.stringify(Array.isArray(tags) ? tags : []), sku, status, now, now,
        allowNotes, soldOut, JSON.stringify(soldOutSizesList), showStock, oldPrice,
        tailored ? JSON.stringify(tailored) : null,
      ],
    );
  } catch (err) {
    if (isUniqueViolation(err)) return res.status(409).json({ error: `SKU ${sku} is already in use`, field: 'sku' });
    throw err;
  }
  res.status(201).json({ product: serializeProduct(db.get(`SELECT ${PRODUCT_COLUMNS} FROM products WHERE id = ?`, [productId]), req) });
}));

router.patch('/:id', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
  const body = req.body || {};
  const { name, description, price, categoryId, imageUrl, gallery, isFeatured, vendorId, stockQuantity, tags, status } = body;
  const db = req.app.locals.db;
  const existing = db.get('SELECT * FROM products WHERE id = ?', [req.params.id]);
  if (!existing) return res.status(404).json({ error: 'Product not found' });
  if (!ownsVendor(req, existing.vendor_id)) return res.status(403).json({ error: 'Forbidden' });
  checkPhotoCount(gallery);

  const targetVendor = req.user.role === 'vendor' ? existing.vendor_id : (vendorId || existing.vendor_id);
  if (targetVendor !== existing.vendor_id && !db.get('SELECT id FROM vendors WHERE id = ?', [targetVendor])) {
    throw new v.ValidationError('vendorId', 'Store not found');
  }
  // Older names longer than the limit don't block other edits.
  const cleanName = name == null ? null : (name === existing.name ? existing.name : productName(name));
  if (name != null && !cleanName) throw new v.ValidationError('name', 'Product name cannot be empty');
  // Only enforce the length cap when the description actually changes, so
  // older long descriptions don't block unrelated edits.
  let cleanDescription = null;
  if (description != null) {
    cleanDescription = description === existing.description
      ? existing.description
      : (v.text('description', description, MAX_DESCRIPTION) ?? '');
  }
  const cleanPrice = price == null || price === '' ? null : v.number('price', price, { min: 0, max: 1000000 });
  const cleanStock = stockQuantity == null || stockQuantity === ''
    ? null : Math.trunc(v.number('stockQuantity', stockQuantity, { min: 0, max: 1000000 }));
  if (status != null) v.oneOf('status', status, PRODUCT_STATUSES);
  const sizes = body.sizes == null ? null : v.stringList('sizes', body.sizes, { maxItems: 30, maxLen: 20 });
  const { colors, swatches } = readColors(body);
  const allowNotes = flag(pick(body, 'allowNotes', 'allow_notes'));
  const showStock = flag(pick(body, 'showStock', 'show_stock'));
  const soldOut = flag(pick(body, 'soldOut', 'sold_out'));
  const soldOutSizesList = soldOutSizes(pick(body, 'soldOutSizes', 'sold_out_sizes'), sizes || JSON.parse(existing.sizes || '[]'));
  const oldPrice = compareAtPrice(body, cleanPrice ?? existing.price);
  // 1.52.0: tailoring on (settings) or off (null / false = fixed sizes).
  const tailoringSent = Object.prototype.hasOwnProperty.call(body, 'tailoring');
  const tailored = tailoringSent ? tailoring.clean(body.tailoring) : null;

  let sku = null;
  if (Object.prototype.hasOwnProperty.call(body, 'sku')) {
    sku = normalizeSku(body.sku);
    if (!sku) sku = existing.sku || generateSku(db, targetVendor); // the SKU can be changed, never removed
    if (skuTaken(db, targetVendor, sku, existing.id)) {
      return res.status(409).json({ error: `SKU ${sku} is already used by another of your products`, field: 'sku' });
    }
  }

  const featured = isAdmin(req) && isFeatured != null ? (isFeatured ? 1 : 0) : null;
  try {
    db.run(
      `UPDATE products
          SET name = COALESCE(?, name),
              description = COALESCE(?, description),
              price = COALESCE(?, price),
              sizes = COALESCE(?, sizes),
              colors = COALESCE(?, colors),
              color_swatches = COALESCE(?, color_swatches),
              category_id = COALESCE(?, category_id),
              image_url = COALESCE(?, image_url),
              gallery = COALESCE(?, gallery),
              is_featured = COALESCE(?, is_featured),
              vendor_id = ?,
              stock_quantity = COALESCE(?, stock_quantity),
              tags = COALESCE(?, tags),
              sku = COALESCE(?, sku),
              status = COALESCE(?, status),
              allow_notes = COALESCE(?, allow_notes),
              sold_out = COALESCE(?, sold_out),
              sold_out_sizes = COALESCE(?, sold_out_sizes),
              show_stock = COALESCE(?, show_stock),
              updated_at = ?
        WHERE id = ?`,
      [
        cleanName, cleanDescription, cleanPrice,
        sizes ? JSON.stringify(sizes) : null,
        colors ? JSON.stringify(colors) : null,
        swatches ? JSON.stringify(swatches) : null,
        categoryId === undefined ? null : categoryId,
        imageUrl == null ? null : toRelative(imageUrl),
        Array.isArray(gallery) ? JSON.stringify(gallery.filter(Boolean).map((g) => toRelative(g))) : null,
        featured, targetVendor, cleanStock,
        Array.isArray(tags) ? JSON.stringify(tags) : null,
        sku, status ?? null, allowNotes, soldOut, soldOutSizesList ? JSON.stringify(soldOutSizesList) : null,
        showStock,
        new Date().toISOString(), existing.id,
      ],
    );
  } catch (err) {
    if (isUniqueViolation(err)) return res.status(409).json({ error: `SKU ${sku} is already in use`, field: 'sku' });
    throw err;
  }
  if (tailoringSent) {
    db.run('UPDATE products SET tailoring = ? WHERE id = ?', [tailored ? JSON.stringify(tailored) : null, existing.id]);
  }
  if (oldPrice !== undefined) {
    db.run('UPDATE products SET compare_at_price = ? WHERE id = ?', [oldPrice, existing.id]);
  } else if (cleanPrice != null && Number(existing.compare_at_price) > 0 && Number(existing.compare_at_price) <= cleanPrice) {
    // The new price reached the old price: the sale is over.
    db.run('UPDATE products SET compare_at_price = NULL WHERE id = ?', [existing.id]);
  }
  res.json({ product: serializeProduct(db.get(`SELECT ${PRODUCT_COLUMNS} FROM products WHERE id = ?`, [existing.id]), req) });
}));

router.delete('/:id', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const existing = db.get('SELECT * FROM products WHERE id = ?', [req.params.id]);
  if (!existing) return res.status(404).json({ error: 'Product not found' });
  if (!ownsVendor(req, existing.vendor_id)) return res.status(403).json({ error: 'Forbidden' });
  // Products that were sold are referenced by order history (and deleting
  // would cascade-delete those order lines). Hide them instead.
  const sold = db.get('SELECT COUNT(*) AS count FROM order_items WHERE product_id = ?', [existing.id]);
  if (sold && sold.count > 0) {
    db.run("UPDATE products SET status = 'hidden', updated_at = ? WHERE id = ?", [new Date().toISOString(), existing.id]);
    return res.json({ ok: true, hidden: true, message: 'Product has orders, so it was hidden instead of deleted.' });
  }
  db.run('DELETE FROM products WHERE id = ?', [existing.id]);
  res.json({ ok: true });
}));

module.exports = router;
