import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Ban,
  Clock,
  Package,
  Receipt,
  ShoppingBag,
  Store,
  TrendingUp,
  UserPlus,
  Users,
} from 'lucide-react';
import { useApiClient } from '../lib/api.js';
import { fetchAdminStats } from '../lib/stats.js';
import { formatCurrency, formatCurrencyStr, relativeTime, shortId } from '../lib/formatters.jsx';
import { stockOf } from '../lib/catalog.js';
import { StatCard } from '../components/StatCard.jsx';
import { StatusPill } from '../components/StatusPill.jsx';
import { AreaChart, DonutChart, HBarList } from '../components/Charts.jsx';
import { EmptyState, ErrorState, Skeleton } from '../components/States.jsx';

export function OverviewPage() {
  const api = useApiClient();
  const navigate = useNavigate();
  const stats = useQuery({ queryKey: ['admin-stats', api.base], queryFn: () => fetchAdminStats(api) });

  if (stats.isError) {
    return (
      <div className="card">
        <ErrorState error={stats.error} onRetry={() => stats.refetch()} />
      </div>
    );
  }

  const s = stats.data;
  const loading = stats.isLoading;
  const users = s?.users || {};
  const vendors = s?.vendors || {};
  const products = s?.products || {};
  const orders = s?.orders || {};
  const revenue = s?.revenue || {};
  const series = (s?.revenueByDay || []).map((d) => ({ date: d.date, value: d.revenue, sub: d.orders }));
  const last30 = series.reduce((sum, d) => sum + (Number(d.value) || 0), 0);
  const hasSales = series.some((d) => d.value > 0);

  // Things that need the admin's attention, built only from real counts.
  const alerts = [];
  if (vendors.pending) alerts.push({ icon: Store, tone: 'amber', text: `${vendors.pending} merchant application${vendors.pending > 1 ? 's' : ''} waiting for approval`, to: '/vendors?status=pending' });
  if (orders.pending) alerts.push({ icon: Clock, tone: 'amber', text: `${orders.pending} order${orders.pending > 1 ? 's' : ''} still pending`, to: '/orders?status=pending' });
  if (vendors.suspended) alerts.push({ icon: Ban, tone: 'danger', text: `${vendors.suspended} merchant${vendors.suspended > 1 ? 's are' : ' is'} suspended`, to: '/vendors?status=suspended' });
  if (products.outOfStock) alerts.push({ icon: AlertTriangle, tone: 'danger', text: `${products.outOfStock} product${products.outOfStock > 1 ? 's are' : ' is'} out of stock`, to: '/products?stock=out' });

  return (
    <div className="stack gap-lg">
      <div className="cards-4 grid">
        <StatCard label="Paid revenue" value={formatCurrency(revenue.paid)} hint={`Avg. order ${formatCurrencyStr(revenue.aov)}`} icon={TrendingUp} tone="accent" loading={loading} />
        <StatCard label="Orders" value={orders.total ?? 0} hint={`${orders.paid ?? 0} paid · ${orders.pending ?? 0} pending`} icon={ShoppingBag} tone="info" loading={loading} onClick={() => navigate('/orders')} />
        <StatCard label="Merchants" value={vendors.total ?? 0} hint={`${vendors.active ?? 0} active · ${vendors.pending ?? 0} pending · ${vendors.suspended ?? 0} suspended`} icon={Store} tone="success" loading={loading} onClick={() => navigate('/vendors')} />
        <StatCard label="Customers" value={users.customer ?? 0} hint={`${users.total ?? 0} accounts in total`} icon={Users} loading={loading} onClick={() => navigate('/users')} />
      </div>

      <div className="grid three-one">
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">Platform sales</p>
              <h3>Paid revenue, last 30 days</h3>
            </div>
            {!loading ? <span className="pill brand">{formatCurrencyStr(last30)}</span> : null}
          </div>
          {loading ? (
            <Skeleton height={220} radius={12} />
          ) : hasSales ? (
            <AreaChart data={series} />
          ) : (
            <EmptyState icon={TrendingUp} title="No paid sales in the last 30 days" message="The chart fills in as customers pay for orders." compact />
          )}
        </div>
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">Needs attention</p>
              <h3>Notifications</h3>
            </div>
          </div>
          {loading ? (
            <Skeleton height={150} radius={12} />
          ) : alerts.length ? (
            <div className="activity">
              {alerts.map((a) => (
                <Link key={a.text} to={a.to} className="activity-item" style={{ gridTemplateColumns: '34px minmax(0,1fr)' }}>
                  <span className={`activity-icon ${a.tone}`}>
                    <a.icon size={16} />
                  </span>
                  <span className="small-text font-bold">{a.text}</span>
                </Link>
              ))}
            </div>
          ) : (
            <EmptyState icon={AlertTriangle} title="All clear" message="No pending merchants, pending orders or stock problems." compact />
          )}
        </div>
      </div>

      <div className="grid two">
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">Orders</p>
              <h3>By status</h3>
            </div>
          </div>
          {loading ? (
            <Skeleton height={150} radius={12} />
          ) : orders.total ? (
            <DonutChart
              centerLabel="orders"
              segments={[
                { label: 'Pending', value: orders.pending, color: 'var(--chart-4)' },
                { label: 'Processing', value: orders.processing, color: 'var(--chart-2)' },
                { label: 'Shipped', value: orders.shipped, color: 'var(--chart-3)' },
                { label: 'Delivered', value: orders.delivered, color: 'var(--chart-5)' },
                { label: 'Cancelled', value: orders.cancelled, color: 'var(--chart-1)' },
              ]}
            />
          ) : (
            <EmptyState icon={ShoppingBag} title="No orders yet" compact />
          )}
        </div>
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">Catalog</p>
              <h3>Products</h3>
            </div>
            <Link to="/products" className="btn small ghost">Manage</Link>
          </div>
          {loading ? (
            <Skeleton height={150} radius={12} />
          ) : products.total ? (
            <DonutChart
              centerLabel="products"
              segments={[
                { label: 'Active', value: products.active, color: 'var(--chart-5)' },
                { label: 'Draft', value: products.draft, color: 'var(--chart-4)' },
                { label: 'Hidden', value: products.hidden, color: 'var(--faint)' },
              ]}
            />
          ) : (
            <EmptyState icon={Package} title="No products yet" message="Merchants' products will be counted here." compact />
          )}
        </div>
      </div>

      <div className="grid two">
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">Merchants</p>
              <h3>Top by revenue</h3>
            </div>
            <Link to="/vendors" className="btn small ghost">All merchants</Link>
          </div>
          {loading ? (
            <Skeleton height={180} radius={12} />
          ) : (s?.topVendors || []).some((v) => v.revenue > 0) ? (
            <HBarList
              rows={s.topVendors
                .filter((v) => v.revenue > 0)
                .map((v) => ({ key: v.id, label: v.name, value: v.revenue, display: formatCurrencyStr(v.revenue), sub: `${v.orders} orders` }))}
            />
          ) : (
            <EmptyState icon={Store} title="No merchant sales yet" compact />
          )}
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">Live</p>
              <h3>Recent orders</h3>
            </div>
            <Link to="/orders" className="btn small ghost">All orders</Link>
          </div>
          {loading ? (
            <Skeleton height={180} radius={12} />
          ) : (s?.recentOrders || []).length ? (
            <div className="activity">
              {s.recentOrders.slice(0, 6).map((o) => (
                <Link key={o.id} to={`/orders?q=${o.id}`} className="activity-item">
                  <span className="activity-icon info">
                    <Receipt size={16} />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div className="font-bold small-text mono">#{shortId(o.id)}</div>
                    <div className="muted xs truncate">
                      {o.customerEmail ? `${o.customerEmail} · ` : ''}
                      {relativeTime(o.createdAt)}
                    </div>
                  </div>
                  <div className="stack gap-xs" style={{ alignItems: 'flex-end' }}>
                    <strong className="small-text">{formatCurrency(o.total)}</strong>
                    <StatusPill value={o.paymentStatus || o.status} />
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <EmptyState icon={Receipt} title="No orders yet" compact />
          )}
        </div>
      </div>

      {(s?.recentUsers || []).length || (s?.lowStockProducts || []).length ? (
        <div className="grid two">
          {(s?.recentUsers || []).length ? (
            <div className="card">
              <div className="card-head">
                <div>
                  <p className="eyebrow">People</p>
                  <h3>Newest accounts</h3>
                </div>
                <Link to="/users" className="btn small ghost">All users</Link>
              </div>
              <div className="activity">
                {s.recentUsers.map((u) => (
                  <div key={u.id} className="activity-item">
                    <span className="activity-icon"><UserPlus size={16} /></span>
                    <span className="truncate small-text font-bold">{u.email}</span>
                    <span className="row gap-sm">
                      <span className="pill subtle">{u.role}</span>
                      <span className="muted xs">{relativeTime(u.created_at)}</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          {(s?.lowStockProducts || []).length ? (
            <div className="card">
              <div className="card-head">
                <div>
                  <p className="eyebrow">Inventory</p>
                  <h3>Low or no stock</h3>
                </div>
              </div>
              <div className="activity">
                {s.lowStockProducts.map((p) => (
                  <div key={p.id} className="activity-item">
                    <span className={`activity-icon ${stockOf(p) ? 'amber' : 'danger'}`}><Package size={16} /></span>
                    <span className="truncate small-text font-bold">{p.name}</span>
                    <span className={`pill ${stockOf(p) ? 'amber' : 'danger'}`}>{stockOf(p) ? `${stockOf(p)} left` : 'Out of stock'}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
