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
import { t } from '../i18n/index.js';

const PERIODS = [
  { value: 7, label: t("7 days") },
  { value: 30, label: t("30 days") },
  { value: 90, label: t("90 days") },
  { value: 365, label: t("12 months") },
];

const plain = (n) => new Intl.NumberFormat('en').format(Number(n) || 0);
const pct = (n) => `${(Number(n) || 0).toLocaleString('en', { maximumFractionDigits: 1 })}%`;

// Chart choices. `get` reads a value from the merged daily rows.
const SERIES = [
  { value: 'revenue', label: t("Sales"), format: formatCurrencyStr, sub: 'orders', subKey: 'orders', color: 'var(--chart-1)' },
  { value: 'earnings', label: t("Your earnings"), format: formatCurrencyStr, sub: 'orders', subKey: 'orders', color: 'var(--chart-5)' },
  { value: 'orders', label: t("Orders"), format: plain, sub: t("store visits"), subKey: 'storeVisits', color: 'var(--chart-2)' },
  { value: 'storeVisits', label: t("Store visits"), format: plain, sub: t("product views"), subKey: 'productViews', color: 'var(--chart-3)' },
  { value: 'productViews', label: t("Product views"), format: plain, sub: t("added to cart"), subKey: 'carts', color: 'var(--chart-6)' },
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
    <span className="stars" aria-label={t("{0} out of 5", { 0: value })}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} size={size} className={n <= Math.round(value) ? 'on' : ''} />
      ))}
    </span>
  );
}

function Ratings({ rating }) {
  if (!rating?.count) {
    return <EmptyState icon={Star} title={t("No reviews yet")} message={t("Customer reviews of your products will show here.")} compact />;
  }
  const max = Math.max(1, ...Object.values(rating.breakdown || {}));
  return (
    <div className="stack gap-md">
      <div className="row gap-md">
        <div className="rating-big">{rating.average.toFixed(1)}</div>
        <div className="stack gap-xs">
          <Stars value={rating.average} size={16} />
          <span className="muted xs">{plain(rating.count)} {t("reviews")}</span>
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
          <span className="muted xs">{r.userName || t("Customer")} · {relativeTime(r.createdAt)}</span>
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
  if (o.pending) items.push({ done: false, text: t(o.pending > 1 ? "{0} orders waiting for you" : "{0} order waiting for you", { 0: o.pending }), to: '/orders' });
  if (p.outOfStock) items.push({ done: false, text: t(p.outOfStock > 1 ? "{0} products are out of stock" : "{0} product is out of stock", { 0: p.outOfStock }), to: '/products?stock=out' });
  if (p.draft) items.push({ done: false, text: t(p.draft > 1 ? "{0} draft products not in the app yet" : "{0} draft product not in the app yet", { 0: p.draft }), to: '/products' });
  if (vendor) {
    const missing = [
      !vendor.logo_url && t('logo'),
      !vendor.cover_image_url && t("cover photo"),
      !(vendor.contact_number || vendor.phone) && t('phone'),
      !vendor.instagram && t("Instagram"),
      !vendor.location_text && t('location'),
      !vendor.description && t('description'),
    ].filter(Boolean);
    items.push(missing.length
      ? { done: false, text: t("Add your {0}{1} to the store profile", { 0: missing.slice(0, 3).join(t(', ')), 1: missing.length > 3 ? '…' : '' }), to: '/vendor/profile' }
      : { done: true, text: t("Store profile is complete"), to: '/vendor/profile' });
  }
  if (!p.total) items.push({ done: false, text: t("Add your first product"), to: '/products?new=1' });
  if (!items.some((i) => !i.done)) items.unshift({ done: true, text: t("Nothing waiting. Great job!"), to: '/orders' });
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
  const periodLabel = PERIODS.find((p) => p.value === days)?.label || t("{0} days", { 0: days });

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
              {t("Store dashboard")}
              {vendor && vendor.status !== 'active' ? <span className={`pill ${vendor.status === 'pending' ? 'amber' : 'danger'}`} style={{ marginLeft: 8 }}>{vendor.status === 'pending' ? t("Waiting for approval") : t("Suspended")}</span> : null}
            </p>
            <h1 className="clamp-2">{vendor?.name ? t("Welcome back, {0}", { 0: vendor.name }) : t("Welcome back")}</h1>
            <p className="muted">{t("Your store's sales, visitors and products. Only paid orders count as sales.")}</p>
            {s?.followers ? (
              <p className="row gap-sm wrap" style={{ marginTop: 6 }}>
                <span className="pill brand"><Users size={13} /> {t("{0} followers", { 0: plain(s.followers.total) })}</span>
                {s.followers.newInPeriod ? <span className="muted small">{t("+{0} in the last {1}", { 0: plain(s.followers.newInPeriod), 1: periodLabel })}</span> : null}
                <span className="muted small">{t("Followers with the bell on get a phone notification when you add new products.")}</span>
              </p>
            ) : null}
          </div>
        </div>
        <div className="row gap-sm wrap">
          <Link to="/products?new=1" className="btn brand">
            <Plus size={16} /> {t("Add product")}
          </Link>
          <Link to="/orders" className="btn" style={{ background: 'rgba(255,255,255,0.1)', color: '#fff', borderColor: 'rgba(255,255,255,0.2)' }}>
            <Receipt size={16} /> {t("Orders")}{orders.pending ? t(" ({0} new)", { 0: orders.pending }) : ''}
          </Link>
        </div>
      </div>

      <div className="row between wrap gap-sm">
        <h2 className="section-title" style={{ margin: 0 }}>{t("Last")} {periodLabel}</h2>
        <Segmented ariaLabel={t("Period")} value={days} onChange={setDays} options={PERIODS} />
      </div>

      <div className="cards-4 grid">
        <StatCard
          label={t("Sales")}
          value={formatCurrency(hasPeriod ? cur.sales : s?.revenue?.paid)}
          delta={hasPeriod ? percentChange(cur.sales, prev.sales) : undefined}
          hint={hasPeriod ? t("{0} items sold", { 0: plain(cur.itemsSold) }) : t("All time")}
          icon={TrendingUp}
          tone="accent"
          loading={loading}
        />
        <StatCard
          label={t("Your earnings")}
          value={formatCurrency(hasPeriod ? cur.earnings : pay.earnings ?? s?.revenue?.paid)}
          delta={hasPeriod ? percentChange(cur.earnings, prev.earnings) : undefined}
          hint={rate ? t("After {0} Lavish fee", { 0: pct(rate) }) : t("No Lavish fee")}
          icon={Wallet}
          tone="success"
          loading={loading}
        />
        <StatCard
          label={t("Paid orders")}
          value={plain(hasPeriod ? cur.orders : orders.paid)}
          delta={hasPeriod ? percentChange(cur.orders, prev.orders) : undefined}
          hint={t("Avg. {0}", { 0: formatCurrencyStr(hasPeriod ? cur.aov : s?.revenue?.aov) })}
          icon={ShoppingBag}
          tone="info"
          loading={loading}
        />
        <StatCard
          label={t("Store visits")}
          value={hasPeriod ? plain(cur.storeVisits) : '–'}
          delta={hasPeriod ? percentChange(cur.storeVisits, prev.storeVisits) : undefined}
          hint={hasPeriod ? t("{0} became orders", { 0: pct(cur.conversion) }) : t("Needs server 1.4.0")}
          icon={Eye}
          tone="amber"
          loading={loading}
        />
      </div>

      <div className="grid three-one">
        <div className="card">
          <div className="card-head wrap gap-sm">
            <div>
              <p className="eyebrow">{t("Every day")}</p>
              <h3>{seriesDef.label}</h3>
            </div>
            <div className="row gap-sm">
              {!loading ? <span className="pill brand">{seriesDef.format(chartTotal)}</span> : null}
              <select className="input" style={{ width: 'auto' }} value={seriesDef.value} onChange={(e) => setSeries(e.target.value)} aria-label={t("Chart")}>
                {seriesOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
          </div>
          {loading ? (
            <Skeleton height={220} radius={12} />
          ) : hasChart ? (
            <AreaChart data={chart} valueFormat={seriesDef.format} subLabel={seriesDef.sub} color={seriesDef.color} />
          ) : (
            <EmptyState icon={TrendingUp} title={t("No {0} in the last {1}", { 0: seriesDef.label.toLowerCase(), 1: periodLabel })} message={t("The chart fills in as customers visit and buy.")} compact />
          )}
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("To do")}</p>
              <h3>{t("Needs your attention")}</h3>
            </div>
          </div>
          {loading ? (
            <Skeleton height={160} radius={12} />
          ) : (
            <div className="todo-list">
              {todos.map((tItem) => (
                <Link key={tItem.text} to={tItem.to} className={`todo-item${tItem.done ? ' done' : ''}`}>
                  {tItem.done ? <CheckCircle2 size={17} /> : <Circle size={17} />}
                  <span>{tItem.text}</span>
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
                <p className="eyebrow">{t("From visit to order")}</p>
                <h3>{t("How shoppers buy from you")}</h3>
              </div>
            </div>
            <Funnel
              steps={[
                { label: t("Store visits"), value: cur.storeVisits, icon: Store, color: 'var(--chart-3)' },
                { label: t("Product views"), value: cur.productViews, icon: MousePointerClick, color: 'var(--chart-6)' },
                { label: t("Added to cart"), value: cur.carts, icon: ShoppingCart, color: 'var(--chart-4)' },
                { label: t("Paid orders"), value: cur.orders, icon: ShoppingBag, color: 'var(--chart-5)' },
              ]}
            />
            <p className="muted xs" style={{ marginBottom: 0 }}>{t("The small % is how many moved on from the step above.")}</p>
          </div>

          <div className="card">
            <div className="card-head">
              <div>
                <p className="eyebrow">{t("Most looked at")}</p>
                <h3>{t("Most viewed products")}</h3>
              </div>
              <Link to="/analytics" className="btn small ghost">{t("More")}</Link>
            </div>
            {(s.mostViewed || []).length ? (
              <HBarList
                color="var(--chart-6)"
                rows={s.mostViewed.map((p) => ({
                  key: p.id,
                  label: p.name,
                  value: p.views,
                  display: t("{0} views", { 0: plain(p.views) }),
                  sub: t("{0} added to cart · {1} sold", { 0: plain(p.carts), 1: plain(p.sold) }),
                }))}
              />
            ) : (
              <EmptyState icon={Eye} title={t("No product views yet")} message={t("When shoppers open your products in the app, they are counted here.")} compact />
            )}
          </div>
        </div>
      ) : null}

      <div className="grid two">
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("Best sellers (all time)")}</p>
              <h3>{t("Top products")}</h3>
            </div>
            <Link to="/products" className="btn small ghost">{t("All products")}</Link>
          </div>
          {loading ? (
            <Skeleton height={160} radius={12} />
          ) : (s?.topProducts || []).length ? (
            <HBarList
              rows={s.topProducts.map((p) => ({
                key: p.id,
                label: p.name || t("Deleted product"),
                value: p.revenue,
                display: formatCurrencyStr(p.revenue),
                sub: t("{0} sold{1}", { 0: p.quantity, 1: p.sku ? ` · ${p.sku}` : '' }),
              }))}
            />
          ) : (
            <EmptyState icon={Package} title={t("No sales yet")} message={t("Your best-selling products will be ranked here.")} compact />
          )}
        </div>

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
            <EmptyState icon={ShoppingBag} title={t("No orders yet")} message={t("Orders appear here once customers buy from your store.")} compact />
          )}
        </div>
      </div>

      {hasPeriod ? (
        <div className="grid two">
          <div className="card">
            <div className="card-head">
              <div>
                <p className="eyebrow">{t("Stock")}</p>
                <h3>{t("Running low")}</h3>
              </div>
              <Link to="/products?stock=low" className="btn small ghost">{t("See all")}</Link>
            </div>
            {(s.stockAlerts || []).length ? (
              <div className="activity">
                {s.stockAlerts.map((p) => (
                  <Link key={p.id} to={`/products?edit=${encodeURIComponent(p.id)}`} className="activity-item link-row">
                    <span className={`activity-icon ${p.stock <= 0 ? 'danger' : 'amber'}`}>
                      <AlertTriangle size={16} />
                    </span>
                    <span className="truncate font-bold small-text">{p.name}</span>
                    <span className={`pill ${p.stock <= 0 ? 'danger' : 'amber'}`}>{p.stock <= 0 ? t("Out of stock") : t("{0} left", { 0: p.stock })}</span>
                  </Link>
                ))}
              </div>
            ) : (
              <EmptyState icon={CheckCircle2} title={t("Stock looks good")} message={t("Products with 5 or fewer left will show here.")} compact />
            )}
          </div>

          <div className="card">
            <div className="card-head">
              <div>
                <p className="eyebrow">{t("Customers")}</p>
                <h3>{t("Who buys from you")}</h3>
              </div>
            </div>
            <div className="cards-2 grid" style={{ gap: 10 }}>
              <div className="mini-stat"><Users size={16} /><strong>{plain(cur.customers)}</strong><span className="muted xs">{t("buyers, last")} {periodLabel}</span></div>
              <div className="mini-stat"><Users size={16} /><strong>{plain(s.customers?.repeat)}</strong><span className="muted xs">{t("came back and bought again")}</span></div>
            </div>
            <p className="eyebrow" style={{ margin: '16px 0 8px' }}>{t("Sales by category, last")} {periodLabel}</p>
            {(s.salesByCategory || []).length ? (
              <HBarList
                color="var(--chart-2)"
                rows={s.salesByCategory.map((c) => ({ key: c.name, label: t(c.name), value: c.sales, display: formatCurrencyStr(c.sales), sub: t("{0} items", { 0: plain(c.items) }) }))}
              />
            ) : (
              <p className="muted small-text" style={{ margin: 0 }}>{t("No sales in this period yet.")}</p>
            )}
          </div>
        </div>
      ) : null}

      <div className="grid two">
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("Activity")}</p>
              <h3>{t("Recent orders")}</h3>
            </div>
            <Link to="/orders" className="btn small ghost">{t("All orders")}</Link>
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
                      {a.quantity}× {a.productName || t("Product")}
                    </div>
                    <div className="muted xs truncate">
                      {t("Order")} <span className="mono">#{shortId(a.orderId)}</span> · {relativeTime(a.createdAt)}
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
            <EmptyState icon={Receipt} title={t("No recent activity")} message={t("New orders will show up here.")} compact />
          )}
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("Reviews")}</p>
              <h3>{t("What customers say")}</h3>
            </div>
          </div>
          {loading ? <Skeleton height={160} radius={12} /> : hasPeriod ? <Ratings rating={s.rating} /> : (
            <EmptyState icon={Star} title={t("Reviews need server 1.4.0")} compact />
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">{t("Money (all time)")}</p>
            <h3>{t("Your money from Lavish")}</h3>
          </div>
        </div>
        <div className="money-strip">
          <div><span className="muted xs">{t("Sales")}</span><strong>{formatCurrency(s?.revenue?.paid)}</strong></div>
          <div><span className="muted xs">{t("Lavish fee (")}{pct(rate)})</span><strong>− {formatCurrency(pay.commission || 0)}</strong></div>
          <div><span className="muted xs">{t("Your earnings")}</span><strong>{formatCurrency(pay.earnings ?? s?.revenue?.paid)}</strong></div>
          <div><span className="muted xs">{t("Already paid to you")}</span><strong>{formatCurrency(pay.paid)}</strong></div>
          <div className="highlight"><span className="xs">{t("Still to be paid")}</span><strong>{formatCurrency(pay.balance)}</strong></div>
        </div>
        {pay.pending ? <p className="muted xs" style={{ marginBottom: 0 }}>{formatCurrencyStr(pay.pending)} {t("is on its way to you.")}</p> : null}
      </div>
    </div>
  );
}
