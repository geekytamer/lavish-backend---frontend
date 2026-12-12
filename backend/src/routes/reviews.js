const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { requireAuth } = require('../middleware/auth');
const v = require('../lib/validate');
const { resolveUrl } = require('../lib/url');

const router = express.Router();

// Admin: every review. Store: reviews of its own products only (1.14.0),
// plus whether the admin allowed this store to delete them.
router.get('/', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const isVendor = req.user.role === 'vendor';
  const rows = db.all(
    `SELECT r.id, r.product_id, r.user_name, r.rating, r.comment, r.created_at,
            p.name AS product_name, p.image_url AS product_image, p.vendor_id, vd.name AS vendor_name
       FROM reviews r
       LEFT JOIN products p ON p.id = r.product_id
       LEFT JOIN vendors vd ON vd.id = p.vendor_id
      ${isVendor ? 'WHERE p.vendor_id = ?' : ''}
      ORDER BY r.created_at DESC`,
    isVendor ? [req.user.vendorId] : [],
  );
  const reviews = rows.map((r) => ({ ...r, product_image: r.product_image ? resolveUrl(req, r.product_image) : null }));
  const canDelete = isVendor ? !!db.get('SELECT can_delete_reviews AS c FROM vendors WHERE id = ?', [req.user.vendorId])?.c : true;
  res.json({ reviews, canDelete });
}));

router.get('/product/:productId', v.handle(async (req, res) => {
  const db = req.app.locals.db;
  const reviews = db.all(
    'SELECT id, product_id, user_name, rating, comment, created_at FROM reviews WHERE product_id = ? ORDER BY created_at DESC',
    [req.params.productId],
  );
  res.json({ reviews });
}));

// Reviews are tied to the signed-in account (the app already requires login).
router.post('/', requireAuth(), v.handle(async (req, res) => {
  const { productId, userName, rating, comment } = req.body || {};
  if (!productId || rating == null) return res.status(400).json({ error: 'Missing required fields' });
  const cleanRating = Number(rating);
  if (!Number.isInteger(cleanRating) || cleanRating < 1 || cleanRating > 5) {
    return res.status(400).json({ error: 'rating must be a whole number from 1 to 5', field: 'rating' });
  }
  const db = req.app.locals.db;
  if (!db.get('SELECT id FROM products WHERE id = ?', [productId])) return res.status(404).json({ error: 'Product not found' });

  const id = `rev-${uuidv4().substring(0, 8)}`;
  const createdAt = new Date().toISOString();
  db.run(
    'INSERT INTO reviews (id, product_id, user_id, user_name, rating, comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [id, productId, req.user.id, v.text('userName', userName, 60) || req.user.name || 'Anonymous', cleanRating,
      v.text('comment', comment, 1000) || '', createdAt],
  );
  res.json({ id, createdAt });
}));

// Admin deletes any review. A store deletes reviews of its own products only
// when the admin turned on "Can delete reviews" for that store.
router.delete('/:id', requireAuth(['admin', 'vendor']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  if (req.user.role === 'vendor') {
    const review = db.get(
      'SELECT r.id, p.vendor_id FROM reviews r LEFT JOIN products p ON p.id = r.product_id WHERE r.id = ?',
      [req.params.id],
    );
    if (!review || review.vendor_id !== req.user.vendorId) return res.status(404).json({ error: 'Review not found' });
    const store = db.get('SELECT can_delete_reviews FROM vendors WHERE id = ?', [req.user.vendorId]);
    if (!store?.can_delete_reviews) {
      return res.status(403).json({ error: 'Lavish has not allowed your store to delete reviews.', code: 'REVIEW_DELETE_NOT_ALLOWED' });
    }
  }
  db.run('DELETE FROM reviews WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
}));

module.exports = router;
