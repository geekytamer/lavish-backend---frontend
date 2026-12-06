import { format, subDays } from 'date-fns';
import { toDate } from './formatters.jsx';
import { LOW_STOCK, productStatus, stockOf } from './catalog.js';

// Statistics for the overview pages. The API's /stats endpoints are used when
// the server has them; older servers fall back to aggregating the existing
// endpoints in the browser. Either way every number comes from real records.

const isMissingEndpoint = (err) => err?.status === 404;

const isPaid = (o) => String(o.payment_status || o.paymentStatus || '').toLowerCase() === 'paid';

/** Zero-filled last-N-days series from a list of {created_at, amount}. */
export function dailySeries(entries, days = 30) {
  const map = new Map();
  for (let i = days - 1; i >= 0; i -= 1) {
    const key = format(subDays(new Date(), i), 'yyyy-MM-dd');
    map.set(key, { date: key, revenue: 0, orders: 0 });
  }
  entries.forEach((e) => {
    const d = toDate(e.created_at);
    if (!d) return;
    const key = format(d, 'yyyy-MM-dd');
    const bucket = map.get(key);
    if (!bucket) return;
    bucket.orders += 1;
    bucket.revenue += Number(e.amount) || 0;
  });
  return [...map.values()];
}

const countBy = (list, fn) =>
  list.reduce((acc, item) => {
    const k = fn(item);
    acc[k] = (acc[k] || 0) + 1;
    return acc;
  }, {});

/** Pages through GET /orders (admin) so charts see more than the first 20. */
export async function fetchAllOrders(api, max = 2000) {
  const all = [];
  let offset = 0;
  for (;;) {
    const res = await api.get(`/orders?limit=100&offset=${offset}`);
    const batch = res?.orders || [];
    all.push(...batch);
    if (!res?.hasMore || !batch.length || all.length >= max) break;
    offset = res.nextOffset ?? offset + batch.length;
  }
  return all;
}

function productCounts(products) {
  const byStatus = countBy(products, productStatus);
  return {
    total: products.length,
    active: byStatus.active || 0,
    draft: byStatus.draft || 0,
    hidden: byStatus.hidden || 0,
    outOfStock: products.filter((p) => stockOf(p) <= 0).length,
    lowStock: products.filter((p) => stockOf(p) > 0 && stockOf(p) < LOW_STOCK).length,
  };
}

function orderCounts(orders) {
  const byStatus = countBy(orders, (o) => String(o.status || 'pending').toLowerCase());
  return {
    total: orders.length,
    pending: byStatus.pending || 0,
    processing: byStatus.processing || 0,
    shipped: byStatus.shipped || 0,
    delivered: (byStatus.delivered || 0) + (byStatus.completed || 0),
    cancelled: (byStatus.cancelled || 0) + (byStatus.canceled || 0),
    paid: orders.filter(isPaid).length,
  };
}

export async function fetchVendorStats(api, vendorId, days = 30) {
  try {
    return await api.get(`/vendors/${vendorId}/stats?days=${days}`);
  } catch (err) {
    if (!isMissingEndpoint(err)) throw err;
  }
  const [profile, ordersRes, productsRes] = await Promise.all([
    api.get(`/vendors/${vendorId}/profile`),
    api.get(`/vendors/${vendorId}/orders`),
    api.get(`/products?vendorId=${encodeURIComponent(vendorId)}`),
  ]);
  const orders = ordersRes?.orders || [];
  const products = productsRes?.products || [];
  const paidOrders = orders.filter(isPaid);
  const paidRevenue = paidOrders.reduce((s, o) => s + (Number(o.subtotal) || 0), 0);

  const productTotals = {};
  orders.forEach((o) =>
    (o.items || []).forEach((it) => {
      const p = (productTotals[it.product_id] = productTotals[it.product_id] || {
        id: it.product_id,
        name: it.product_name || it.product_id,
        quantity: 0,
        revenue: 0,
      });
      p.quantity += Number(it.quantity) || 0;
      p.revenue += Number(it.line_total) || 0;
    }),
  );

  const payouts = profile?.payouts || [];
  const paidOut = payouts.filter((p) => p.status === 'paid').reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const pendingPayouts = payouts.filter((p) => p.status !== 'paid').reduce((s, p) => s + (Number(p.amount) || 0), 0);

  return {
    products: productCounts(products),
    orders: orderCounts(orders),
    revenue: {
      paid: paidRevenue,
      itemsSold: profile?.stats?.itemsSold || 0,
      aov: paidOrders.length ? paidRevenue / paidOrders.length : 0,
    },
    payouts: { paid: paidOut, pending: pendingPayouts, balance: paidRevenue - paidOut },
    revenueByDay: dailySeries(paidOrders.map((o) => ({ created_at: o.created_at, amount: o.subtotal }))),
    topProducts: Object.values(productTotals).sort((a, b) => b.revenue - a.revenue).slice(0, 5),
    recentActivity: orders.slice(0, 8).flatMap((o) =>
      (o.items || []).slice(0, 1).map((it) => ({
        orderId: o.id,
        productName: it.product_name,
        quantity: (o.items || []).reduce((s, x) => s + (Number(x.quantity) || 0), 0),
        lineTotal: o.subtotal,
        status: o.status,
        paymentStatus: o.payment_status,
        createdAt: o.created_at,
      })),
    ),
    _source: 'client',
  };
}

export async function fetchAdminStats(api) {
  try {
    return await api.get('/admin/stats');
  } catch (err) {
    if (!isMissingEndpoint(err)) throw err;
  }
  const [overview, usersRes, vendorsRes, productsRes, orders] = await Promise.all([
    api.get('/admin/overview'),
    api.get('/users'),
    api.get('/vendors'),
    api.get('/products'),
    fetchAllOrders(api),
  ]);
  const users = usersRes?.users || [];
  const vendors = vendorsRes?.vendors || [];
  const products = productsRes?.products || [];
  const paidOrders = orders.filter(isPaid);
  const paidRevenue = paidOrders.reduce((s, o) => s + (Number(o.total) || 0), 0);
  const roles = countBy(users, (u) => u.role);
  const vStatus = countBy(vendors, (v) => v.status || 'active');

  return {
    users: { total: users.length, customer: roles.customer || 0, vendor: roles.vendor || 0, admin: roles.admin || 0 },
    vendors: {
      total: vendors.length,
      active: vStatus.active || 0,
      pending: vStatus.pending || 0,
      suspended: vStatus.suspended || 0,
    },
    products: productCounts(products),
    orders: { ...orderCounts(orders), total: overview?.orders ?? orders.length },
    revenue: { paid: paidRevenue, aov: paidOrders.length ? paidRevenue / paidOrders.length : 0 },
    revenueByDay: dailySeries(paidOrders.map((o) => ({ created_at: o.created_at, amount: o.total }))),
    topVendors: (overview?.vendorStats || [])
      .map((s) => ({ id: s.vendor?.id, name: s.vendor?.name, orders: s.orders, revenue: s.revenue }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 6),
    recentOrders: orders.slice(0, 8).map((o) => ({
      id: o.id,
      total: o.total,
      status: o.status,
      paymentStatus: o.payment_status,
      createdAt: o.created_at,
      customerEmail: o.customer_email,
    })),
    recentUsers: users.slice(0, 5),
    lowStockProducts: products.filter((p) => stockOf(p) < LOW_STOCK).slice(0, 6),
    _source: 'client',
  };
}

/** Change from the previous period, in %. null when there is nothing to compare. */
export function percentChange(current, previous) {
  const c = Number(current) || 0;
  const p = Number(previous) || 0;
  if (!p) return c ? null : 0;
  return ((c - p) / p) * 100;
}
