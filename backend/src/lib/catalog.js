// Shared visibility rules for the public catalog.
// A product is public when it is active AND its store is active.
// 1.40.0: a store that hid itself (Lavish Business app) is not public either.
const ACTIVE_VENDOR_SQL = "((status IS NULL OR status = 'active') AND COALESCE(away_mode, '') != 'hidden')";
const PUBLIC_PRODUCT_SQL =
  `(products.status IS NULL OR products.status = 'active') AND products.vendor_id IN (SELECT id FROM vendors WHERE ${ACTIVE_VENDOR_SQL})`;


// Pieces sold: paid orders, lines not cancelled/refunded. Used by the app's
// "Best-selling" sort. Select it next to the product: `SELECT ${PRODUCT_COLUMNS} FROM products`.
const SOLD_SQL = `(SELECT COALESCE(SUM(oi.quantity), 0) FROM order_items oi JOIN orders o ON o.id = oi.order_id
   WHERE oi.product_id = products.id AND o.payment_status = 'paid'
     AND COALESCE(oi.status, '') NOT IN ('cancelled', 'refunded'))`;
// Average stars and number of reviews (1.17.0): the app's rating pill.
const RATING_SQL = `(SELECT ROUND(AVG(r.rating), 1) FROM reviews r WHERE r.product_id = products.id)`;
const REVIEW_COUNT_SQL = `(SELECT COUNT(*) FROM reviews r WHERE r.product_id = products.id)`;
const PRODUCT_COLUMNS = `products.*, ${SOLD_SQL} AS sold, ${RATING_SQL} AS rating, ${REVIEW_COUNT_SQL} AS review_count`;

// Longest product name (owner, 2026-12-10: long names spoil the app design).
const PRODUCT_NAME_MAX = 40;

module.exports = { ACTIVE_VENDOR_SQL, PUBLIC_PRODUCT_SQL, PRODUCT_COLUMNS, PRODUCT_NAME_MAX };
