// Customers follow stores (server 1.21.0).
//
// A follower can keep the bell on (a phone notification when the store adds
// new products) or off (the store stays in their "Following" list only).
// `seen_at` is when the customer last opened the store: products added after
// it count as "new" in the app's Following list.
const { PUBLIC_PRODUCT_SQL } = require('./catalog');

function followerCount(db, vendorId) {
  return db.get('SELECT COUNT(*) AS n FROM store_follows WHERE vendor_id = ?', [vendorId])?.n || 0;
}

/** { vendorId: count } for every store with followers. */
function followerCounts(db) {
  return Object.fromEntries(
    db.all('SELECT vendor_id, COUNT(*) AS n FROM store_follows GROUP BY vendor_id').map((r) => [r.vendor_id, r.n]),
  );
}

function getFollow(db, userId, vendorId) {
  if (!userId) return null;
  return db.get('SELECT * FROM store_follows WHERE user_id = ? AND vendor_id = ?', [userId, vendorId]) || null;
}

/** Follow (or change the bell of) a store. Returns the follow row. */
function follow(db, userId, vendorId, { alerts } = {}) {
  const now = new Date().toISOString();
  const existing = getFollow(db, userId, vendorId);
  if (existing) {
    if (alerts != null) db.run('UPDATE store_follows SET alerts = ? WHERE user_id = ? AND vendor_id = ?', [alerts ? 1 : 0, userId, vendorId]);
  } else {
    db.run(
      'INSERT INTO store_follows (user_id, vendor_id, alerts, created_at, seen_at) VALUES (?, ?, ?, ?, ?)',
      [userId, vendorId, alerts === false ? 0 : 1, now, now],
    );
  }
  return getFollow(db, userId, vendorId);
}

function unfollow(db, userId, vendorId) {
  return db.run('DELETE FROM store_follows WHERE user_id = ? AND vendor_id = ?', [userId, vendorId]);
}

function markSeen(db, userId, vendorId) {
  return db.run('UPDATE store_follows SET seen_at = ? WHERE user_id = ? AND vendor_id = ?', [new Date().toISOString(), userId, vendorId]);
}

/** Public products a store added after `since` (ISO time). */
function newProductCount(db, vendorId, since) {
  return db.get(
    `SELECT COUNT(*) AS n FROM products WHERE vendor_id = ? AND ${PUBLIC_PRODUCT_SQL} AND created_at > ?`,
    [vendorId, since || ''],
  )?.n || 0;
}

/** What the app shows about the signed-in customer and this store. */
function followState(db, userId, vendorId) {
  const row = getFollow(db, userId, vendorId);
  return {
    followerCount: followerCount(db, vendorId),
    following: Boolean(row),
    alerts: row ? Boolean(row.alerts) : false,
  };
}

module.exports = {
  followerCount, followerCounts, getFollow, follow, unfollow, markSeen, newProductCount, followState,
};
