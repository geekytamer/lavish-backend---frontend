import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  Package,
  PackageCheck,
  Plus,
  Receipt,
  ShoppingBag,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { useApiClient } from '../lib/api.js';
import { useApp } from '../context/app-context.js';
import { fetchVendorStats } from '../lib/stats.js';
import { formatCurrency, formatCurrencyStr, relativeTime, shortId } from '../lib/formatters.jsx';
import { StatCard } from '../components/StatCard.jsx';
import { StatusPill } from '../components/StatusPill.jsx';
import { AreaChart, DonutChart, HBarList } from '../components/Charts.jsx';
import { EmptyState, ErrorState, Skeleton } from '../components/States.jsx';

export function MerchantOverviewPage() {
  const api = useApiClient();
  const { vendorId } = useApp();

  const stats = useQuery({
    queryKey: ['vendor-stats', api.base, vendorId],
    queryFn: () => fetchVendorStats(api, vendorId),
    enabled: Boolean(vendorId),
  });
  const vendor = useQuery({
    queryKey: ['vendor-profile', api.base, vendorId],
    queryFn: () => api.get(`/vendors/${vendorId}/profile`),
    enabled: Boolean(vendorId),
  });

  if (stats.isError) {
    return (
      <div className="card">
        <ErrorState error={stats.error} onRetry={() => stats.refetch()} />
      </div>
    );
  }

  const s = stats.data;
  const loading = stats.isLoading;
  const products = s?.products || {};
  const orders = s?.orders || {};
  const revenue = s?.revenue || {};
  const series = (s?.revenueByDay || []).map((d) => ({ date: d.date, value: d.revenue, sub: d.orders }));
  const last30 = series.reduce((sum, d) => sum + (Number(d.value) || 0), 0);
  const hasSales = series.some((d) => d.value > 0);
  const storeName = vendor.data?.vendor?.name;
  const completed = orders.delivered || 0;
  const inProgress = (orders.processing || 0) + (orders.shipped || 0);
  const unpaidInvoices = Math.max(0, (orders.total || 0) - (orders.paid || 0));

  return (
    <div className="stack gap-lg">
      <div className="welcome-banner">
        <div style={{ minWidth: 0 }}>
          <p className="eyebrow">Merchant dashboard</p>
          <h1 className="truncate">{storeName ? `Welcome back, ${storeName}` : 'Welcome back'}</h1>
          <p className="muted">Everything below comes from your store's real orders and products.</p>
        </div>
        <div className="row gap-sm wrap">
          <Link to="/products?new=1" className="btn brand">
            <Plus size={16} /> Add product
          </Link>
          <Link to="/orders" className="btn" style={{ background: 'rgba(255,255,255,0.1)', color: '#fff', borderColor: 'rgba(255,255,255,0.2)' }}>
            <Receipt size={16} /> View orders
          </Link>
        </div>
      </div>

      <div className="cards-4 grid">
        <StatCard label="Paid revenue" value={formatCurrency(revenue.paid)} hint={`Avg. order ${formatCurrencyStr(revenue.aov)}`} icon={TrendingUp} tone="accent" loading={loading} />
        <StatCard label="Total orders" value={orders.total ?? 0} hint={`${orders.paid ?? 0} paid`} icon={ShoppingBag} tone="info" loading={loading} />
        <StatCard label="Pending orders" value={orders.pending ?? 0} hint={`${inProgress} processing or shipped`} icon={Clock} tone="amber" loading={loading} />
        <StatCard label="Completed orders" value={completed} hint={`${orders.cancelled ?? 0} cancelled`} icon={CheckCircle2} tone="success" loading={loading} />
        <StatCard label="Total products" value={products.total ?? 0} hint={`${products.draft ?? 0} draft · ${products.hidden ?? 0} hidden`} icon={Package} loading={loading} />
        <StatCard label="Active products" value={products.active ?? 0} hint="Visible in the app" icon={PackageCheck} tone="success" loading={loading} />
        <StatCard
          label="Stock alerts"
          value={(products.outOfStock ?? 0) + (products.lowStock ?? 0)}
          hint={`${products.outOfStock ?? 0} out · ${products.lowStock ?? 0} low`}
          icon={AlertTriangle}
          tone={(products.outOfStock || products.lowStock) ? 'danger' : 'neutral'}
          loading={loading}
        />
        <StatCard label="Invoices" value={orders.total ?? 0} hint={`${unpaidInvoices} awaiting payment`} icon={FileText} loading={loading} />
      </div>

      <div className="grid three-one">
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">Sales</p>
              <h3>Paid revenue, last 30 days</h3>
            </div>
            {!loading ? <span className="pill brand">{formatCurrencyStr(last30)}</span> : null}
          </div>
          {loading ? (
            <Skeleton height={220} radius={12} />
          ) : hasSales ? (
            <AreaChart data={series} />
          ) : (
            <EmptyState icon={TrendingUp} title="No paid sales in the last 30 days" message="Your sales chart fills in as customers pay for orders." compact />
          )}
        </div>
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
            <EmptyState icon={ShoppingBag} title="No orders yet" message="Orders appear here once customers buy from your store." compact />
          )}
        </div>
      </div>

      <div className="grid two">
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">Best sellers</p>
              <h3>Top products</h3>
            </div>
            <Link to="/products" className="btn small ghost">All products</Link>
          </div>
          {loading ? (
            <Skeleton height={160} radius={12} />
          ) : (s?.topProducts || []).length ? (
            <HBarList
              rows={s.topProducts.map((p) => ({
                key: p.id,
                label: p.name,
                value: p.revenue,
                display: formatCurrencyStr(p.revenue),
                sub: `${p.quantity} sold${p.sku ? ` · ${p.sku}` : ''}`,
              }))}
            />
          ) : (
            <EmptyState icon={Package} title="No sales yet" message="Your best-selling products will be ranked here." compact />
          )}
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">Activity</p>
              <h3>Recent orders</h3>
            </div>
            <Link to="/orders" className="btn small ghost">All orders</Link>
          </div>
          {loading ? (
            <Skeleton height={160} radius={12} />
          ) : (s?.recentActivity || []).length ? (
            <div className="activity">
              {s.recentActivity.slice(0, 6).map((a, i) => (
                <div key={`${a.orderId}-${i}`} className="activity-item">
                  <span className="activity-icon brand">
                    <ShoppingBag size={16} />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div className="truncate font-bold small-text">
                      {a.quantity}× {a.productName || 'Product'}
                    </div>
                    <div className="muted xs truncate">
                      Order <span className="mono">#{shortId(a.orderId)}</span> · {relativeTime(a.createdAt)}
                    </div>
                  </div>
                  <div className="stack gap-xs" style={{ alignItems: 'flex-end' }}>
                    <strong className="small-text">{formatCurrency(a.lineTotal)}</strong>
                    <StatusPill value={a.status} />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState icon={Receipt} title="No recent activity" message="New orders will show up here." compact />
          )}
        </div>
      </div>

      {s?.payouts ? (
        <div className="cards-3 grid">
          <StatCard label="Paid out to you" value={formatCurrency(s.payouts.paid)} icon={Wallet} tone="success" />
          <StatCard label="Payouts pending" value={formatCurrency(s.payouts.pending)} icon={Clock} tone="amber" />
          <StatCard label="Balance" value={formatCurrency(s.payouts.balance)} hint="Paid revenue minus payouts" icon={TrendingUp} />
        </div>
      ) : null}
    </div>
  );
}
