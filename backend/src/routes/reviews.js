const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { requireAuth } = require('../middleware/auth');
const v = require('../lib/validate');

const router = express.Router();

router.get('/', requireAuth(['admin']), v.handle(async (req, res) => {
  const db = req.app.locals.db;
  res.json({ reviews: db.all('SELECT * FROM reviews ORDER BY created_at DESC') });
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

router.delete('/:id', requireAuth(['admin']), v.handle(async (req, res) => {
  req.app.locals.db.run('DELETE FROM reviews WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
}));

module.exports = router;
