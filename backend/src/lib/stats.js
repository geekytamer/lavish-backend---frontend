// Dashboard statistics computed from real records only. "Revenue" counts
// orders whose payment_status is 'paid' (verified with Thawani).

const ORDER_STATUSES = ['pending', 'processing', 'shipped', 'delivered', 'cancelled'];
const LOW_STOCK = 5;

const { defaultCommissionRate } = require('./settings');
const { estimateSpend, derivePromoStatus } = require('./ads');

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

function effectiveRate(row, fallback) {
  const r = row && row.commission_rate;
  return r == null || r === '' || !Number.isFinite(Number(r)) ? fallback : Number(r);
}

function commissionRateFor(db, vendorId) {
  const row = db.get('SELECT commission_rate FROM vendors WHERE id = ?', [vendorId]);
  return effectiveRate(row, defaultCommissionRate(db));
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
  const rate = commissionRateFor(db, vendorId);
  const commission = round3((paidRevenue * rate) / 100);
  const earnings = round3(paidRevenue - commission);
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
      commissionRate: rate,
      commission,
      earnings,
      balance: round3(earnings - (pay.paid || 0)),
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

// Everything the admin "Statistics" page needs for one period (last N days):
// money (sales, commission, fees), every store's numbers, app traffic and ads.
function adminInsights(db, { days = 30, now = new Date() } = {}) {
  const dayList = lastNDays(days, now);
  const from = dayList[0];
  const defaultRate = defaultCommissionRate(db);

  // ---- Money --------------------------------------------------------------
  const orderMoney = (where, params) => db.get(
    `SELECT COUNT(*) AS orders, SUM(total) AS gross, SUM(shipping_fee) AS shipping,
            SUM(tax_amount) AS tax, SUM(discount_amount) AS discounts,
            COUNT(DISTINCT LOWER(customer_email)) AS buyers
       FROM orders WHERE payment_status = 'paid' ${where}`,
    params,
  ) || {};

  const vendorRows = db.all('SELECT id, name, status, logo_url, commission_rate, clicks, views FROM vendors ORDER BY name');
  const salesBy = (where, params) => Object.fromEntries(db.all(
    `SELECT oi.vendor_id AS id, SUM(oi.line_total) AS sales, SUM(oi.quantity) AS items,
            COUNT(DISTINCT oi.order_id) AS orders
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE o.payment_status = 'paid' ${where}
      GROUP BY oi.vendor_id`,
    params,
  ).map((r) => [r.id, r]));
  const periodSales = salesBy('AND substr(o.created_at, 1, 10) >= ?', [from]);
  const allSales = salesBy('', []);
  const paidOut = Object.fromEntries(db.all(
    `SELECT vendor_id AS id, SUM(CASE WHEN status = 'paid' THEN amount ELSE 0 END) AS paid,
            SUM(CASE WHEN status != 'paid' THEN amount ELSE 0 END) AS pending
       FROM payouts GROUP BY vendor_id`,
  ).map((r) => [r.id, r]));
  const productCounts = Object.fromEntries(db.all(
    `SELECT vendor_id AS id, COUNT(*) AS total,
            SUM(CASE WHEN status IS NULL OR status = 'active' THEN 1 ELSE 0 END) AS active
       FROM products GROUP BY vendor_id`,
  ).map((r) => [r.id, r]));

  // ---- Traffic --------------------------------------------------------------
  const daily = db.all(
    `SELECT day, entity_type AS type, entity_id AS id, action, SUM(count) AS count
       FROM analytics_daily WHERE day >= ?
      GROUP BY day, entity_type, entity_id, action`,
    [from],
  );
  const storeVisitsPeriod = {};
  const productViewsPeriod = {};
  const byDay = Object.fromEntries(dayList.map((d) => [d, { date: d, opens: 0, visitors: 0, storeVisits: 0, productViews: 0, carts: 0 }]));
  daily.forEach((r) => {
    const slot = byDay[r.day];
    if (r.type === 'app' && slot && (r.action === 'opens' || r.action === 'visitors')) slot[r.action] += r.count;
    if (r.type === 'vendors' && r.action === 'clicks') {
      storeVisitsPeriod[r.id] = (storeVisitsPeriod[r.id] || 0) + r.count;
      if (slot) slot.storeVisits += r.count;
    }
    if (r.type === 'products' && r.action === 'clicks') {
      productViewsPeriod[r.id] = (productViewsPeriod[r.id] || 0) + r.count;
      if (slot) slot.productViews += r.count;
    }
    if (r.type === 'products' && r.action === 'carts' && slot) slot.carts += r.count;
  });
  const productVendor = Object.fromEntries(db.all('SELECT id, vendor_id, name, image_url FROM products').map((p) => [p.id, p]));
  const productViewsByVendor = {};
  Object.entries(productViewsPeriod).forEach(([pid, n]) => {
    const vid = productVendor[pid]?.vendor_id;
    if (vid) productViewsByVendor[vid] = (productViewsByVendor[vid] || 0) + n;
  });

  // ---- Stores ---------------------------------------------------------------
  let periodCommission = 0;
  let allCommission = 0;
  const stores = vendorRows.map((v) => {
    const rate = effectiveRate(v, defaultRate);
    const ps = periodSales[v.id] || {};
    const as = allSales[v.id] || {};
    const sales = round3(ps.sales);
    const salesAll = round3(as.sales);
    const commission = round3((sales * rate) / 100);
    const commissionAll = round3((salesAll * rate) / 100);
    periodCommission += commission;
    allCommission += commissionAll;
    const visits = storeVisitsPeriod[v.id] || 0;
    const po = paidOut[v.id] || {};
    return {
      id: v.id,
      name: v.name,
      status: v.status || 'active',
      logoUrl: v.logo_url || null,
      commissionRate: rate,
      customCommission: v.commission_rate != null,
      products: productCounts[v.id]?.total || 0,
      activeProducts: productCounts[v.id]?.active || 0,
      orders: ps.orders || 0,
      itemsSold: ps.items || 0,
      sales,
      commission,
      earnings: round3(sales - commission),
      visits,
      productViews: productViewsByVendor[v.id] || 0,
      conversion: visits ? round3(((ps.orders || 0) / visits) * 100) : 0,
      allTime: {
        orders: as.orders || 0,
        sales: salesAll,
        commission: commissionAll,
        earnings: round3(salesAll - commissionAll),
        visits: v.clicks || 0,
        paidOut: round3(po.paid),
        pendingPayouts: round3(po.pending),
        balance: round3(salesAll - commissionAll - (po.paid || 0)),
      },
    };
  });

  // ---- Ads ------------------------------------------------------------------
  const promos = db.all('SELECT * FROM promos');
  const ads = promos.reduce((acc, p) => {
    acc.impressions += Number(p.impressions) || 0;
    acc.clicks += Number(p.clicks) || 0;
    acc.income += estimateSpend(p);
    if (derivePromoStatus(p) === 'active') acc.live += 1;
    return acc;
  }, { campaigns: promos.length, live: 0, impressions: 0, clicks: 0, income: 0 });
  ads.income = round3(ads.income);
  ads.ctr = ads.impressions ? round3((ads.clicks / ads.impressions) * 100) : 0;
  ads.top = promos
    .map((p) => ({ id: p.id, title: p.title, impressions: p.impressions || 0, clicks: p.clicks || 0, status: derivePromoStatus(p) }))
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
    .slice(0, 5);

  // itemSales = what the stores sold (product prices x quantity, before any
  // promo-code discount). Commission and the stores' share are based on it.
  const money = (m, commission, salesMap) => {
    const gross = round3(m.gross);
    const itemSales = round3(Object.values(salesMap).reduce((a, r) => a + (r.sales || 0), 0));
    return {
      orders: m.orders || 0,
      buyers: m.buyers || 0,
      gross,
      itemSales,
      shipping: round3(m.shipping),
      tax: round3(m.tax),
      discounts: round3(m.discounts),
      commission: round3(commission),
      vendorShare: round3(itemSales - commission),
      aov: m.orders ? round3(gross / m.orders) : 0,
    };
  };

  const series = dayList.map((d) => byDay[d]);
  const sumSeries = (k) => series.reduce((a, r) => a + r[k], 0);
  const newCustomers = db.get(
    "SELECT COUNT(*) AS n FROM users WHERE role = 'customer' AND substr(created_at, 1, 10) >= ?",
    [from],
  )?.n || 0;

  const topProductsByViews = Object.entries(productViewsPeriod)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([id, views]) => ({
      id,
      name: productVendor[id]?.name || 'Deleted product',
      vendorName: vendorRows.find((v) => v.id === productVendor[id]?.vendor_id)?.name || '',
      views,
    }));

  return {
    days,
    from,
    commission: { defaultRate },
    finance: {
      period: money(orderMoney('AND substr(created_at, 1, 10) >= ?', [from]), periodCommission, periodSales),
      allTime: money(orderMoney('', []), allCommission, allSales),
    },
    stores,
    traffic: {
      byDay: series,
      totals: {
        opens: sumSeries('opens'),
        visitors: sumSeries('visitors'),
        storeVisits: sumSeries('storeVisits'),
        productViews: sumSeries('productViews'),
        carts: sumSeries('carts'),
        newCustomers,
      },
      topStores: [...stores].filter((x) => x.visits > 0).sort((a, b) => b.visits - a.visits).slice(0, 8)
        .map((x) => ({ id: x.id, name: x.name, visits: x.visits, orders: x.orders })),
      topProducts: topProductsByViews,
    },
    ads,
  };
}

module.exports = { vendorStats, adminStats, adminInsights, effectiveRate, lastNDays, ORDER_STATUSES };
