// 1.35.0 (owner, 2026-12-17: "the dashboard is heavy"): the store Home shows
// only what needs the store today: a to-do list, new orders, three numbers,
// the money coming and the package. Charts and lists are on Analytics.
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { CheckCircle2, Circle, Crown, Plus, Receipt, ShoppingBag } from 'lucide-react';
import { useApiClient } from '../lib/api.js';
import { useApp } from '../context/app-context.js';
import { fetchVendorStats } from '../lib/stats.js';
import { formatCurrency, formatCurrencyStr, formatDate, relativeTime } from '../lib/formatters.jsx';
import { StatusPill } from '../components/StatusPill.jsx';
import { EmptyState, ErrorState, Skeleton } from '../components/States.jsx';
import { SERVICE_INFO } from '../lib/subscriptions.js';
import { getLang, t } from '../i18n/index.js';

const plain = (n) => new Intl.NumberFormat('en').format(Number(n) || 0);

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

  const stats = useQuery({
    queryKey: ['vendor-stats', api.base, vendorId, 30],
    queryFn: () => fetchVendorStats(api, vendorId, 30),
    enabled: Boolean(vendorId),
  });
  const vendorQ = useQuery({
    queryKey: ['vendor-profile', api.base, vendorId],
    queryFn: () => api.get(`/vendors/${vendorId}/profile`),
    enabled: Boolean(vendorId),
  });
  // Older servers (before 1.35.0) have no subscriptions: the card just hides.
  const subQ = useQuery({
    queryKey: ['my-subscription', api.base],
    queryFn: () => api.get('/subscriptions/me'),
    enabled: Boolean(vendorId),
    retry: false,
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
  const pay = s?.payouts || {};
  const cur = s?.period || {};
  const hasPeriod = Boolean(s?.period);
  const todos = todoList(s, vendor);
  const sub = subQ.data;
  const plan = sub?.plans?.find((p) => p.id === sub.plan);
  const planLabel = plan ? (getLang() === 'ar' && plan.nameAr ? plan.nameAr : plan.name) : t("No package");
  const services = sub ? SERVICE_INFO.filter((x) => sub.services[x.key]) : [];

  return (
    <div className="stack gap-lg">
      <div className="row between wrap gap-md">
        <div style={{ minWidth: 0 }}>
          <h1 className="page-hello clamp-2">{vendor?.name ? t("Hello, {0}", { 0: vendor.name }) : t("Hello")}</h1>
          <p className="muted" style={{ margin: 0 }}>
            {t("Here is what needs you today.")}
            {vendor && vendor.status !== 'active' ? <span className={`pill ${vendor.status === 'pending' ? 'amber' : 'danger'}`} style={{ marginInlineStart: 8 }}>{vendor.status === 'pending' ? t("Waiting for approval") : t("Suspended")}</span> : null}
          </p>
        </div>
        <Link to="/products?new=1" className="btn brand"><Plus size={16} /> {t("Add product")}</Link>
      </div>

      <div className="home-grid">
        <div className="stack gap-lg">
          <div className="card">
            <p className="eyebrow">{t("To do")}</p>
            <h3>{t("Needs your attention")}</h3>
            {loading ? <Skeleton height={120} radius={12} /> : (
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

          <div className="card">
            <div className="card-head">
              <div>
                <p className="eyebrow">{t("Latest")}</p>
                <h3>{t("New orders")}</h3>
              </div>
              <Link to="/orders" className="btn small">{t("All orders")}</Link>
            </div>
            {loading ? <Skeleton height={160} radius={12} /> : (s?.recentActivity || []).length ? (
              <div className="activity">
                {s.recentActivity.slice(0, 5).map((a, i) => (
                  <Link key={`${a.orderId}-${i}`} to="/orders" className="activity-item link-row">
                    <span className="activity-icon brand"><ShoppingBag size={16} /></span>
                    <div style={{ minWidth: 0 }}>
                      <div className="truncate font-bold small-text">{a.quantity}× {a.productName || t("Product")}</div>
                      <div className="muted xs truncate">{relativeTime(a.createdAt)}</div>
                    </div>
                    <div className="stack gap-xs" style={{ alignItems: 'flex-end' }}>
                      <strong className="small-text">{formatCurrency(a.lineTotal)}</strong>
                      <StatusPill value={a.status} />
                    </div>
                  </Link>
                ))}
              </div>
            ) : (
              <EmptyState icon={Receipt} title={t("No orders yet")} message={t("New orders will show up here.")} compact />
            )}
          </div>
        </div>

        <div className="stack gap-lg">
          <div className="card">
            <p className="eyebrow">{t("Last 30 days")}</p>
            <div className="home-numbers">
              <div><span className="muted small-text">{t("Sales")}</span><strong>{loading ? '–' : formatCurrency(hasPeriod ? cur.sales : s?.revenue?.paid)}</strong></div>
              <div><span className="muted small-text">{t("Orders")}</span><strong>{loading ? '–' : plain(hasPeriod ? cur.orders : s?.orders?.paid)}</strong></div>
              <div><span className="muted small-text">{t("Visits")}</span><strong>{loading || !hasPeriod ? '–' : plain(cur.storeVisits)}</strong></div>
            </div>
            <Link to="/analytics" className="muted xs">{t("More numbers in Analytics")}</Link>
          </div>

          <Link to="/payouts" className="card home-money">
            <p className="eyebrow">{t("My payments")}</p>
            <span className="small-text">{t("Still to be paid to you. Lavish pays every week.")}</span>
            <strong>{formatCurrencyStr(pay.balance || 0)}</strong>
            {pay.pending ? <span className="xs">{t("{0} is on its way to you.", { 0: formatCurrencyStr(pay.pending) })}</span> : null}
          </Link>

          {sub ? (
            <Link to="/subscription" className="card">
              <p className="eyebrow">{t("My subscription")}</p>
              <div className="row gap-sm wrap">
                <span className="pill brand"><Crown size={13} /> {planLabel}</span>
                {sub.planUntil ? <span className="muted xs">{sub.expired ? t("Ended on {0}", { 0: formatDate(sub.planUntil) }) : t("until {0}", { 0: formatDate(sub.planUntil) })}</span> : null}
              </div>
              <p className="muted xs" style={{ margin: '8px 0 0' }}>
                {services.length ? services.map((x) => x.label).join(' · ') : t("You deliver and pack your orders")}
              </p>
            </Link>
          ) : null}
        </div>
      </div>
    </div>
  );
}
