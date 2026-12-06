// Dashboard statistics computed from real records only. "Revenue" counts
// orders whose payment_status is 'paid' (verified with Thawani).

const ORDER_STATUSES = ['pending', 'processing', 'shipped', 'delivered', 'cancelled'];
const LOW_STOCK = 5;

const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

function lastNDays(n, now = new Date()) {
  const days = [];
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  for (let i = n - 1; i >= 0; i -= 1) {
    days.push(new Date(end - i * 86400000).toISOString().slice(0, 10));
  }
  return days;
}

function zeroFill(rows, days) {
  const map = Object.fromEntries(rows.map((r) => [r.day, r]));
  return days.map((d) => ({
    date: d,
    revenue: round3(map[d]?.revenue || 0),
    orders: map[d]?.orders || 0,
  }));
}

function statusCounts(rows) {
  const byStatus = Object.fromEntries(rows.map((r) => [r.status || 'pending', r.count]));
  const out = { byStatus };
  ORDER_STATUSES.forEach((s) => { out[s] = byStatus[s] || 0; });
  return out;
}

function vendorStats(db, vendorId, { days = 30, now = new Date() } = {}) {
  const p = db.get(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN status IS NULL OR status = 'active' THEN 1 ELSE 0 END) AS active,
            SUM(CASE WHEN status = 'draft' THEN 1 ELSE 0 END) AS draft,
            SUM(CASE WHEN status = 'hidden' THEN 1 ELSE 0 END) AS hidden,
            SUM(CASE WHEN COALESCE(stock_quantity, 0) <= 0 THEN 1 ELSE 0 END) AS outOfStock,
            SUM(CASE WHEN COALESCE(stock_quantity, 0) > 0 AND stock_quantity <= ? THEN 1 ELSE 0 END) AS lowStock
       FROM products WHERE vendor_id = ?`,
    [LOW_STOCK, vendorId],
  ) || {};

  // One status per (order, vendor): the vendor's item status.
  const perOrder = db.all(
    `SELECT oi.order_id, MAX(oi.status) AS status, o.payment_status
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE oi.vendor_id = ?
      GROUP BY oi.order_id`,
    [vendorId],
  );
  const counts = {};
  perOrder.forEach((r) => { counts[r.status || 'pending'] = (counts[r.status || 'pending'] || 0) + 1; });
  const orders = {
    total: perOrder.length,
    paid: perOrder.filter((r) => r.payment_status === 'paid').length,
    ...statusCounts(Object.entries(counts).map(([status, count]) => ({ status, count }))),
  };

  const rev = db.get(
    `SELECT SUM(oi.line_total) AS revenue, SUM(oi.quantity) AS items, COUNT(DISTINCT oi.order_id) AS orders
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE oi.vendor_id = ? AND o.payment_status = 'paid'`,
    [vendorId],
  ) || {};

  const pay = db.get(
    `SELECT SUM(CASE WHEN status = 'paid' THEN amount ELSE 0 END) AS paid,
            SUM(CASE WHEN status != 'paid' THEN amount ELSE 0 END) AS pending
       FROM payouts WHERE vendor_id = ?`,
    [vendorId],
  ) || {};

  const dayList = lastNDays(days, now);
  const byDay = db.all(
    `SELECT substr(o.created_at, 1, 10) AS day, SUM(oi.line_total) AS revenue, COUNT(DISTINCT oi.order_id) AS orders
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE oi.vendor_id = ? AND o.payment_status = 'paid' AND substr(o.created_at, 1, 10) >= ?
      GROUP BY day`,
    [vendorId, dayList[0]],
  );

  const topProducts = db.all(
    `SELECT oi.product_id AS id, p.name, p.sku, SUM(oi.quantity) AS quantity, SUM(oi.line_total) AS revenue
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       LEFT JOIN products p ON p.id = oi.product_id
      WHERE oi.vendor_id = ? AND o.payment_status = 'paid'
      GROUP BY oi.product_id ORDER BY revenue DESC LIMIT 5`,
    [vendorId],
  ).map((r) => ({ ...r, revenue: round3(r.revenue) }));

  const recentActivity = db.all(
    `SELECT oi.order_id AS orderId, p.name AS productName, oi.quantity, oi.line_total AS lineTotal,
            oi.status, o.payment_status AS paymentStatus, o.created_at AS createdAt
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       LEFT JOIN products p ON p.id = oi.product_id
      WHERE oi.vendor_id = ?
      ORDER BY datetime(o.created_at) DESC LIMIT 10`,
    [vendorId],
  );

  const paidRevenue = round3(rev.revenue);
  return {
    products: {
      total: p.total || 0, active: p.active || 0, draft: p.draft || 0, hidden: p.hidden || 0,
      outOfStock: p.outOfStock || 0, lowStock: p.lowStock || 0, lowStockThreshold: LOW_STOCK,
    },
    orders,
    revenue: {
      paid: paidRevenue,
      itemsSold: rev.items || 0,
      aov: rev.orders ? round3(paidRevenue / rev.orders) : 0,
    },
    payouts: {
      paid: round3(pay.paid),
      pending: round3(pay.pending),
      balance: round3(paidRevenue - (pay.paid || 0)),
    },
    revenueByDay: zeroFill(byDay, dayList),
    topProducts,
    recentActivity,
  };
}

function adminStats(db, { days = 30, now = new Date() } = {}) {
  const users = db.get(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN role = 'customer' THEN 1 ELSE 0 END) AS customer,
            SUM(CASE WHEN role = 'vendor' THEN 1 ELSE 0 END) AS vendor,
            SUM(CASE WHEN role = 'admin' THEN 1 ELSE 0 END) AS admin
       FROM users`,
  ) || {};
  const vendors = db.get(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN status IS NULL OR status = 'active' THEN 1 ELSE 0 END) AS active,
            SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
            SUM(CASE WHEN status = 'suspended' THEN 1 ELSE 0 END) AS suspended
       FROM vendors`,
  ) || {};
  const products = db.get(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN status IS NULL OR status = 'active' THEN 1 ELSE 0 END) AS active,
            SUM(CASE WHEN status = 'draft' THEN 1 ELSE 0 END) AS draft,
            SUM(CASE WHEN status = 'hidden' THEN 1 ELSE 0 END) AS hidden
       FROM products`,
  ) || {};
  const orderRows = db.all('SELECT status, COUNT(*) AS count FROM orders GROUP BY status');
  const paid = db.get("SELECT COUNT(*) AS count, SUM(total) AS revenue FROM orders WHERE payment_status = 'paid'") || {};
  const total = orderRows.reduce((s, r) => s + r.count, 0);

  const dayList = lastNDays(days, now);
  const byDay = db.all(
    `SELECT substr(created_at, 1, 10) AS day, SUM(total) AS revenue, COUNT(*) AS orders
       FROM orders WHERE payment_status = 'paid' AND substr(created_at, 1, 10) >= ?
      GROUP BY day`,
    [dayList[0]],
  );
  const topVendors = db.all(
    `SELECT v.id, v.name, COUNT(DISTINCT oi.order_id) AS orders, SUM(oi.line_total) AS revenue
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       JOIN vendors v ON v.id = oi.vendor_id
      WHERE o.payment_status = 'paid'
      GROUP BY v.id ORDER BY revenue DESC LIMIT 5`,
  ).map((r) => ({ ...r, revenue: round3(r.revenue) }));
  const recentOrders = db.all(
    `SELECT id, total, status, payment_status AS paymentStatus, created_at AS createdAt
       FROM orders ORDER BY datetime(created_at) DESC LIMIT 10`,
  );
  const paidRevenue = round3(paid.revenue);
  return {
    users: { total: users.total || 0, customer: users.customer || 0, vendor: users.vendor || 0, admin: users.admin || 0 },
    vendors: { total: vendors.total || 0, active: vendors.active || 0, pending: vendors.pending || 0, suspended: vendors.suspended || 0 },
    products: { total: products.total || 0, active: products.active || 0, draft: products.draft || 0, hidden: products.hidden || 0 },
    orders: { total, paid: paid.count || 0, ...statusCounts(orderRows) },
    revenue: { paid: paidRevenue, aov: paid.count ? round3(paidRevenue / paid.count) : 0 },
    revenueByDay: zeroFill(byDay, dayList),
    topVendors,
    recentOrders,
  };
}

module.exports = { vendorStats, adminStats, lastNDays, ORDER_STATUSES };
