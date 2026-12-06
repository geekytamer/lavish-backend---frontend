import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  Eye,
  MousePointerClick,
  Package,
  Plus,
  Receipt,
  ShoppingBag,
  ShoppingCart,
  Star,
  Store,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { useApiClient } from '../lib/api.js';
import { useApp } from '../context/app-context.js';
import { fetchVendorStats, percentChange } from '../lib/stats.js';
import { formatCurrency, formatCurrencyStr, relativeTime, shortId } from '../lib/formatters.jsx';
import { StatCard } from '../components/StatCard.jsx';
import { StatusPill } from '../components/StatusPill.jsx';
import { AreaChart, DonutChart, HBarList } from '../components/Charts.jsx';
import { Segmented } from '../components/Segmented.jsx';
import { Avatar } from '../components/ImageBox.jsx';
import { EmptyState, ErrorState, Skeleton } from '../components/States.jsx';

const PERIODS = [
  { value: 7, label: '7 days' },
  { value: 30, label: '30 days' },
  { value: 90, label: '90 days' },
  { value: 365, label: '12 months' },
];

const plain = (n) => new Intl.NumberFormat('en').format(Number(n) || 0);
const pct = (n) => `${(Number(n) || 0).toLocaleString('en', { maximumFractionDigits: 1 })}%`;

// Chart choices. `get` reads a value from the merged daily rows.
const SERIES = [
  { value: 'revenue', label: 'Sales', format: formatCurrencyStr, sub: 'orders', subKey: 'orders', color: 'var(--chart-1)' },
  { value: 'earnings', label: 'Your earnings', format: formatCurrencyStr, sub: 'orders', subKey: 'orders', color: 'var(--chart-5)' },
  { value: 'orders', label: 'Orders', format: plain, sub: 'store visits', subKey: 'storeVisits', color: 'var(--chart-2)' },
  { value: 'storeVisits', label: 'Store visits', format: plain, sub: 'product views', subKey: 'productViews', color: 'var(--chart-3)' },
  { value: 'productViews', label: 'Product views', format: plain, sub: 'added to cart', subKey: 'carts', color: 'var(--chart-6)' },
];

/** Visits → views → cart → orders, each bar sized against the first step. */
function Funnel({ steps }) {
  const max = Math.max(1, ...steps.map((s) => s.value));
  return (
    <div className="funnel">
      {steps.map((s, i) => {
        const prev = i ? steps[i - 1].value : null;
        return (
          <div key={s.label} className="funnel-step">
            <div className="row between gap-sm">
              <span className="row gap-sm" style={{ minWidth: 0 }}>
                <s.icon size={15} className="muted" />
                <span className="truncate small-text font-bold">{s.label}</span>
              </span>
              <span className="row gap-sm">
                {prev != null ? <span className="muted xs">{prev ? pct((s.value / prev) * 100) : '–'}</span> : null}
                <strong>{plain(s.value)}</strong>
              </span>
            </div>
            <div className="progress-bg">
              <div className="progress-fill" style={{ width: `${Math.max(s.value ? 3 : 0, (s.value / max) * 100)}%`, background: s.color }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Stars({ value, size = 14 }) {
  return (
    <span className="stars" aria-label={`${value} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} size={size} className={n <= Math.round(value) ? 'on' : ''} />
      ))}
    </span>
  );
}

function Ratings({ rating }) {
  if (!rating?.count) {
    return <EmptyState icon={Star} title="No reviews yet" message="Customer reviews of your products will show here." compact />;
  }
  const max = Math.max(1, ...Object.values(rating.breakdown || {}));
  return (
    <div className="stack gap-md">
      <div className="row gap-md">
        <div className="rating-big">{rating.average.toFixed(1)}</div>
        <div className="stack gap-xs">
          <Stars value={rating.average} size={16} />
          <span className="muted xs">{plain(rating.count)} reviews</span>
        </div>
      </div>
      <div className="stack gap-xs">
        {[5, 4, 3, 2, 1].map((n) => (
          <div key={n} className="rating-row">
            <span className="xs muted">{n}★</span>
            <div className="progress-bg"><div className="progress-fill" style={{ width: `${((rating.breakdown?.[n] || 0) / max) * 100}%`, background: 'var(--chart-4)' }} /></div>
            <span className="xs">{rating.breakdown?.[n] || 0}</span>
          </div>
        ))}
      </div>
      {(rating.latest || []).map((r) => (
        <div key={r.id} className="review-snippet">
          <div className="row between gap-sm">
            <span className="truncate small-text font-bold">{r.productName}</span>
            <Stars value={r.rating} size={12} />
          </div>
          {r.comment ? <p className="small-text clamp-2" style={{ margin: '2px 0 0' }}>“{r.comment}”</p> : null}
          <span className="muted xs">{r.userName || 'Customer'} · {relativeTime(r.createdAt)}</span>
        </div>
      ))}
    </div>
  );
}

/** Things worth doing now, built from the store's own numbers. */
function todoList(s, vendor) {
  const items = [];
  const o = s?.orders || {};
  const p = s?.products || {};
  if (o.pending) items.push({ done: false, text: `${o.pending} order${o.pending > 1 ? 's' : ''} waiting for you`, to: '/orders' });
  if (p.outOfStock) items.push({ done: false, text: `${p.outOfStock} product${p.outOfStock > 1 ? 's are' : ' is'} out of stock`, to: '/products?stock=out' });
  if (p.draft) items.push({ done: false, text: `${p.draft} draft product${p.draft > 1 ? 's' : ''} not in the app yet`, to: '/products' });
  if (vendor) {
    const missing = [
      !vendor.logo_url && 'logo',
      !vendor.cover_image_url && 'cover photo',
      !(vendor.contact_number || vendor.phone) && 'phone',
      !vendor.instagram && 'Instagram',
      !vendor.location_text && 'location',
      !vendor.description && 'description',
    ].filter(Boolean);
    items.push(missing.length
      ? { done: false, text: `Add your ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? '…' : ''} to the store profile`, to: '/vendor/profile' }
      : { done: true, text: 'Store profile is complete', to: '/vendor/profile' });
  }
  if (!p.total) items.push({ done: false, text: 'Add your first product', to: '/products?new=1' });
  if (!items.some((i) => !i.done)) items.unshift({ done: true, text: 'Nothing waiting. Great job!', to: '/orders' });
  return items;
}

export function MerchantOverviewPage() {
  const api = useApiClient();
  const { vendorId } = useApp();
  const [days, setDays] = useState(30);
  const [series, setSeries] = useState('revenue');

  const stats = useQuery({
    queryKey: ['vendor-stats', api.base, vendorId, days],
    queryFn: () => fetchVendorStats(api, vendorId, days),
    enabled: Boolean(vendorId),
    placeholderData: (prev) => prev,
  });
  const vendorQ = useQuery({
    queryKey: ['vendor-profile', api.base, vendorId],
    queryFn: () => api.get(`/vendors/${vendorId}/profile`),
    enabled: Boolean(vendorId),
  });

  if (stats.isError && !stats.data) {
    return (
      <div className="card">
        <ErrorState error={stats.error} onRetry={() => stats.refetch()} />
      </div>
    );
  }

  const s = stats.data;
  const loading = stats.isLoading;
  const vendor = vendorQ.data?.vendor;
  const orders = s?.orders || {};
  const pay = s?.payouts || {};
  // Older servers (before 1.4.0) have no period data: fall back to all-time numbers.
  const hasPeriod = Boolean(s?.period);
  const cur = s?.period || {};
  const prev = s?.previous || {};
  const rate = pay.commissionRate ?? 0;
  const periodLabel = PERIODS.find((p) => p.value === days)?.label || `${days} days`;

  const trafficByDate = Object.fromEntries((s?.traffic?.byDay || []).map((d) => [d.date, d]));
  const daily = (s?.revenueByDay || []).map((d) => ({
    ...d,
    earnings: Math.round(d.revenue * (1 - rate / 100) * 1000) / 1000,
    storeVisits: trafficByDate[d.date]?.storeVisits || 0,
    productViews: trafficByDate[d.date]?.productViews || 0,
    carts: trafficByDate[d.date]?.carts || 0,
  }));
  const seriesOptions = hasPeriod ? SERIES : SERIES.slice(0, 3);
  const seriesDef = seriesOptions.find((x) => x.value === series) || SERIES[0];
  const chart = daily.map((d) => ({ date: d.date, value: d[seriesDef.value], sub: d[seriesDef.subKey] }));
  const chartTotal = chart.reduce((a, d) => a + (Number(d.value) || 0), 0);
  const hasChart = chart.some((d) => d.value > 0);

  const todos = todoList(s, vendor);

  return (
    <div className="stack gap-lg">
      <div className="welcome-banner">
        <div className="row gap-md" style={{ minWidth: 0 }}>
          {vendor ? <Avatar src={vendor.logo_url} name={vendor.name} size={56} /> : null}
          <div style={{ minWidth: 0 }}>
            <p className="eyebrow">
              Store dashboard
              {vendor && vendor.status !== 'active' ? <span className={`pill ${vendor.status === 'pending' ? 'amber' : 'danger'}`} style={{ marginLeft: 8 }}>{vendor.status === 'pending' ? 'Waiting for approval' : 'Suspended'}</span> : null}
            </p>
            <h1 className="clamp-2">{vendor?.name ? `Welcome back, ${vendor.name}` : 'Welcome back'}</h1>
            <p className="muted">Your store's sales, visitors and products. Only paid orders count as sales.</p>
          </div>
        </div>
        <div className="row gap-sm wrap">
          <Link to="/products?new=1" className="btn brand">
            <Plus size={16} /> Add product
          </Link>
          <Link to="/orders" className="btn" style={{ background: 'rgba(255,255,255,0.1)', color: '#fff', borderColor: 'rgba(255,255,255,0.2)' }}>
            <Receipt size={16} /> Orders{orders.pending ? ` (${orders.pending} new)` : ''}
          </Link>
        </div>
      </div>

      <div className="row between wrap gap-sm">
        <h2 className="section-title" style={{ margin: 0 }}>Last {periodLabel}</h2>
        <Segmented ariaLabel="Period" value={days} onChange={setDays} options={PERIODS} />
      </div>

      <div className="cards-4 grid">
        <StatCard
          label="Sales"
          value={formatCurrency(hasPeriod ? cur.sales : s?.revenue?.paid)}
          delta={hasPeriod ? percentChange(cur.sales, prev.sales) : undefined}
          hint={hasPeriod ? `${plain(cur.itemsSold)} items sold` : 'All time'}
          icon={TrendingUp}
          tone="accent"
          loading={loading}
        />
        <StatCard
          label="Your earnings"
          value={formatCurrency(hasPeriod ? cur.earnings : pay.earnings ?? s?.revenue?.paid)}
          delta={hasPeriod ? percentChange(cur.earnings, prev.earnings) : undefined}
          hint={rate ? `After ${pct(rate)} Lavish fee` : 'No Lavish fee'}
          icon={Wallet}
          tone="success"
          loading={loading}
        />
        <StatCard
          label="Paid orders"
          value={plain(hasPeriod ? cur.orders : orders.paid)}
          delta={hasPeriod ? percentChange(cur.orders, prev.orders) : undefined}
          hint={`Avg. ${formatCurrencyStr(hasPeriod ? cur.aov : s?.revenue?.aov)}`}
          icon={ShoppingBag}
          tone="info"
          loading={loading}
        />
        <StatCard
          label="Store visits"
          value={hasPeriod ? plain(cur.storeVisits) : '–'}
          delta={hasPeriod ? percentChange(cur.storeVisits, prev.storeVisits) : undefined}
          hint={hasPeriod ? `${pct(cur.conversion)} became orders` : 'Needs server 1.4.0'}
          icon={Eye}
          tone="amber"
          loading={loading}
        />
      </div>

      <div className="grid three-one">
        <div className="card">
          <div className="card-head wrap gap-sm">
            <div>
              <p className="eyebrow">Every day</p>
              <h3>{seriesDef.label}</h3>
            </div>
            <div className="row gap-sm">
              {!loading ? <span className="pill brand">{seriesDef.format(chartTotal)}</span> : null}
              <select className="input" style={{ width: 'auto' }} value={seriesDef.value} onChange={(e) => setSeries(e.target.value)} aria-label="Chart">
                {seriesOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
          </div>
          {loading ? (
            <Skeleton height={220} radius={12} />
          ) : hasChart ? (
            <AreaChart data={chart} valueFormat={seriesDef.format} subLabel={seriesDef.sub} color={seriesDef.color} />
          ) : (
            <EmptyState icon={TrendingUp} title={`No ${seriesDef.label.toLowerCase()} in the last ${periodLabel}`} message="The chart fills in as customers visit and buy." compact />
          )}
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">To do</p>
              <h3>Needs your attention</h3>
            </div>
          </div>
          {loading ? (
            <Skeleton height={160} radius={12} />
          ) : (
            <div className="todo-list">
              {todos.map((t) => (
                <Link key={t.text} to={t.to} className={`todo-item${t.done ? ' done' : ''}`}>
                  {t.done ? <CheckCircle2 size={17} /> : <Circle size={17} />}
                  <span>{t.text}</span>
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>

      {hasPeriod ? (
        <div className="grid two">
          <div className="card">
            <div className="card-head">
              <div>
                <p className="eyebrow">From visit to order</p>
                <h3>How shoppers buy from you</h3>
              </div>
            </div>
            <Funnel
              steps={[
                { label: 'Store visits', value: cur.storeVisits, icon: Store, color: 'var(--chart-3)' },
                { label: 'Product views', value: cur.productViews, icon: MousePointerClick, color: 'var(--chart-6)' },
                { label: 'Added to cart', value: cur.carts, icon: ShoppingCart, color: 'var(--chart-4)' },
                { label: 'Paid orders', value: cur.orders, icon: ShoppingBag, color: 'var(--chart-5)' },
              ]}
            />
            <p className="muted xs" style={{ marginBottom: 0 }}>The small % is how many moved on from the step above.</p>
          </div>

          <div className="card">
            <div className="card-head">
              <div>
                <p className="eyebrow">Most looked at</p>
                <h3>Most viewed products</h3>
              </div>
              <Link to="/analytics" className="btn small ghost">More</Link>
            </div>
            {(s.mostViewed || []).length ? (
              <HBarList
                color="var(--chart-6)"
                rows={s.mostViewed.map((p) => ({
                  key: p.id,
                  label: p.name,
                  value: p.views,
                  display: `${plain(p.views)} views`,
                  sub: `${plain(p.carts)} added to cart · ${plain(p.sold)} sold`,
                }))}
              />
            ) : (
              <EmptyState icon={Eye} title="No product views yet" message="When shoppers open your products in the app, they are counted here." compact />
            )}
          </div>
        </div>
      ) : null}

      <div className="grid two">
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">Best sellers (all time)</p>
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
                label: p.name || 'Deleted product',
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

      {hasPeriod ? (
        <div className="grid two">
          <div className="card">
            <div className="card-head">
              <div>
                <p className="eyebrow">Stock</p>
                <h3>Running low</h3>
              </div>
              <Link to="/products?stock=low" className="btn small ghost">See all</Link>
            </div>
            {(s.stockAlerts || []).length ? (
              <div className="activity">
                {s.stockAlerts.map((p) => (
                  <Link key={p.id} to={`/products?edit=${encodeURIComponent(p.id)}`} className="activity-item link-row">
                    <span className={`activity-icon ${p.stock <= 0 ? 'danger' : 'amber'}`}>
                      <AlertTriangle size={16} />
                    </span>
                    <span className="truncate font-bold small-text">{p.name}</span>
                    <span className={`pill ${p.stock <= 0 ? 'danger' : 'amber'}`}>{p.stock <= 0 ? 'Out of stock' : `${p.stock} left`}</span>
                  </Link>
                ))}
              </div>
            ) : (
              <EmptyState icon={CheckCircle2} title="Stock looks good" message="Products with 5 or fewer left will show here." compact />
            )}
          </div>

          <div className="card">
            <div className="card-head">
              <div>
                <p className="eyebrow">Customers</p>
                <h3>Who buys from you</h3>
              </div>
            </div>
            <div className="cards-2 grid" style={{ gap: 10 }}>
              <div className="mini-stat"><Users size={16} /><strong>{plain(cur.customers)}</strong><span className="muted xs">buyers, last {periodLabel}</span></div>
              <div className="mini-stat"><Users size={16} /><strong>{plain(s.customers?.repeat)}</strong><span className="muted xs">came back and bought again</span></div>
            </div>
            <p className="eyebrow" style={{ margin: '16px 0 8px' }}>Sales by category, last {periodLabel}</p>
            {(s.salesByCategory || []).length ? (
              <HBarList
                color="var(--chart-2)"
                rows={s.salesByCategory.map((c) => ({ key: c.name, label: c.name, value: c.sales, display: formatCurrencyStr(c.sales), sub: `${plain(c.items)} items` }))}
              />
            ) : (
              <p className="muted small-text" style={{ margin: 0 }}>No sales in this period yet.</p>
            )}
          </div>
        </div>
      ) : null}

      <div className="grid two">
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

        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">Reviews</p>
              <h3>What customers say</h3>
            </div>
          </div>
          {loading ? <Skeleton height={160} radius={12} /> : hasPeriod ? <Ratings rating={s.rating} /> : (
            <EmptyState icon={Star} title="Reviews need server 1.4.0" compact />
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">Money (all time)</p>
            <h3>Your money from Lavish</h3>
          </div>
        </div>
        <div className="money-strip">
          <div><span className="muted xs">Sales</span><strong>{formatCurrency(s?.revenue?.paid)}</strong></div>
          <div><span className="muted xs">Lavish fee ({pct(rate)})</span><strong>− {formatCurrency(pay.commission || 0)}</strong></div>
          <div><span className="muted xs">Your earnings</span><strong>{formatCurrency(pay.earnings ?? s?.revenue?.paid)}</strong></div>
          <div><span className="muted xs">Already paid to you</span><strong>{formatCurrency(pay.paid)}</strong></div>
          <div className="highlight"><span className="xs">Still to be paid</span><strong>{formatCurrency(pay.balance)}</strong></div>
        </div>
        {pay.pending ? <p className="muted xs" style={{ marginBottom: 0 }}>{formatCurrencyStr(pay.pending)} is on its way to you.</p> : null}
      </div>
    </div>
  );
}
