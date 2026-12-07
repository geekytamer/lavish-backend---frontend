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
import { t } from '../i18n/index.js';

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
  if (vendors.pending) alerts.push({ icon: Store, tone: 'amber', text: t(vendors.pending > 1 ? "{0} merchant applications waiting for approval" : "{0} merchant application waiting for approval", { 0: vendors.pending }), to: '/vendors?status=pending' });
  if (orders.pending) alerts.push({ icon: Clock, tone: 'amber', text: t(orders.pending > 1 ? "{0} orders still pending" : "{0} order still pending", { 0: orders.pending }), to: '/orders?status=pending' });
  if (vendors.suspended) alerts.push({ icon: Ban, tone: 'danger', text: t(vendors.suspended > 1 ? "{0} merchants are suspended" : "{0} merchant is suspended", { 0: vendors.suspended }), to: '/vendors?status=suspended' });
  if (products.outOfStock) alerts.push({ icon: AlertTriangle, tone: 'danger', text: t(products.outOfStock > 1 ? "{0} products are out of stock" : "{0} product is out of stock", { 0: products.outOfStock }), to: '/products?stock=out' });

  return (
    <div className="stack gap-lg">
      <div className="cards-4 grid">
        <StatCard label={t("Paid revenue")} value={formatCurrency(revenue.paid)} hint={t("Avg. order {0}", { 0: formatCurrencyStr(revenue.aov) })} icon={TrendingUp} tone="accent" loading={loading} />
        <StatCard label={t("Orders")} value={orders.total ?? 0} hint={t("{0} paid · {1} pending", { 0: orders.paid ?? 0, 1: orders.pending ?? 0 })} icon={ShoppingBag} tone="info" loading={loading} onClick={() => navigate('/orders')} />
        <StatCard label={t("Merchants")} value={vendors.total ?? 0} hint={t("{0} active · {1} pending · {2} suspended", { 0: vendors.active ?? 0, 1: vendors.pending ?? 0, 2: vendors.suspended ?? 0 })} icon={Store} tone="success" loading={loading} onClick={() => navigate('/vendors')} />
        <StatCard label={t("Customers")} value={users.customer ?? 0} hint={t("{0} accounts in total", { 0: users.total ?? 0 })} icon={Users} loading={loading} onClick={() => navigate('/users')} />
      </div>

      <div className="grid three-one">
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("Platform sales")}</p>
              <h3>{t("Paid revenue, last 30 days")}</h3>
            </div>
            {!loading ? <span className="pill brand">{formatCurrencyStr(last30)}</span> : null}
          </div>
          {loading ? (
            <Skeleton height={220} radius={12} />
          ) : hasSales ? (
            <AreaChart data={series} />
          ) : (
            <EmptyState icon={TrendingUp} title={t("No paid sales in the last 30 days")} message={t("The chart fills in as customers pay for orders.")} compact />
          )}
        </div>
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("Needs attention")}</p>
              <h3>{t("Notifications")}</h3>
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
            <EmptyState icon={AlertTriangle} title={t("All clear")} message={t("No pending merchants, pending orders or stock problems.")} compact />
          )}
        </div>
      </div>

      <div className="grid two">
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("Orders")}</p>
              <h3>{t("By status")}</h3>
            </div>
          </div>
          {loading ? (
            <Skeleton height={150} radius={12} />
          ) : orders.total ? (
            <DonutChart
              centerLabel={t("orders")}
              segments={[
                { label: t("Pending"), value: orders.pending, color: 'var(--chart-4)' },
                { label: t("Processing"), value: orders.processing, color: 'var(--chart-2)' },
                { label: t("Shipped"), value: orders.shipped, color: 'var(--chart-3)' },
                { label: t("Delivered"), value: orders.delivered, color: 'var(--chart-5)' },
                { label: t("Cancelled"), value: orders.cancelled, color: 'var(--chart-1)' },
              ]}
            />
          ) : (
            <EmptyState icon={ShoppingBag} title={t("No orders yet")} compact />
          )}
        </div>
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("Catalog")}</p>
              <h3>{t("Products")}</h3>
            </div>
            <Link to="/products" className="btn small ghost">{t("Manage")}</Link>
          </div>
          {loading ? (
            <Skeleton height={150} radius={12} />
          ) : products.total ? (
            <DonutChart
              centerLabel={t("products")}
              segments={[
                { label: t("Active"), value: products.active, color: 'var(--chart-5)' },
                { label: t("Draft"), value: products.draft, color: 'var(--chart-4)' },
                { label: t("Hidden"), value: products.hidden, color: 'var(--faint)' },
              ]}
            />
          ) : (
            <EmptyState icon={Package} title={t("No products yet")} message={t("Merchants' products will be counted here.")} compact />
          )}
        </div>
      </div>

      <div className="grid two">
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("Merchants")}</p>
              <h3>{t("Top by revenue")}</h3>
            </div>
            <Link to="/vendors" className="btn small ghost">{t("All merchants")}</Link>
          </div>
          {loading ? (
            <Skeleton height={180} radius={12} />
          ) : (s?.topVendors || []).some((v) => v.revenue > 0) ? (
            <HBarList
              rows={s.topVendors
                .filter((v) => v.revenue > 0)
                .map((v) => ({ key: v.id, label: v.name, value: v.revenue, display: formatCurrencyStr(v.revenue), sub: t("{0} orders", { 0: v.orders }) }))}
            />
          ) : (
            <EmptyState icon={Store} title={t("No merchant sales yet")} compact />
          )}
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("Live")}</p>
              <h3>{t("Recent orders")}</h3>
            </div>
            <Link to="/orders" className="btn small ghost">{t("All orders")}</Link>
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
            <EmptyState icon={Receipt} title={t("No orders yet")} compact />
          )}
        </div>
      </div>

      {(s?.recentUsers || []).length || (s?.lowStockProducts || []).length ? (
        <div className="grid two">
          {(s?.recentUsers || []).length ? (
            <div className="card">
              <div className="card-head">
                <div>
                  <p className="eyebrow">{t("People")}</p>
                  <h3>{t("Newest accounts")}</h3>
                </div>
                <Link to="/users" className="btn small ghost">{t("All users")}</Link>
              </div>
              <div className="activity">
                {s.recentUsers.map((u) => (
                  <div key={u.id} className="activity-item">
                    <span className="activity-icon"><UserPlus size={16} /></span>
                    <span className="truncate small-text font-bold">{u.email}</span>
                    <span className="row gap-sm">
                      <span className="pill subtle">{t(u.role === "vendor" ? "merchant" : u.role)}</span>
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
                  <p className="eyebrow">{t("Inventory")}</p>
                  <h3>{t("Low or no stock")}</h3>
                </div>
              </div>
              <div className="activity">
                {s.lowStockProducts.map((p) => (
                  <div key={p.id} className="activity-item">
                    <span className={`activity-icon ${stockOf(p) ? 'amber' : 'danger'}`}><Package size={16} /></span>
                    <span className="truncate small-text font-bold">{p.name}</span>
                    <span className={`pill ${stockOf(p) ? 'amber' : 'danger'}`}>{stockOf(p) ? t("{0} left", { 0: stockOf(p) }) : t("Out of stock")}</span>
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
