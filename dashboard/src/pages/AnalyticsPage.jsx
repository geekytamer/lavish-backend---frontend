import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Heart, Lock, MousePointerClick, Search, Share2, ShoppingCart } from 'lucide-react';
import { useApiClient } from '../lib/api.js';
import { useApp } from '../context/app-context.js';
import { StatCard } from '../components/StatCard.jsx';
import { HBarList } from '../components/Charts.jsx';
import { SearchBox } from '../components/Segmented.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/States.jsx';
import { StoreInsights } from '../components/StoreInsights.jsx';
import { t } from '../i18n/index.js';

const sum = (list, key) => list.reduce((acc, x) => acc + (Number(x[key]) || 0), 0);

export function AnalyticsPage() {
  const api = useApiClient();
  const { role, vendorId, isAdmin } = useApp();
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState('clicks');

  const analytics = useQuery({
    queryKey: ['analytics', api.base, role, vendorId],
    queryFn: () => api.get(role === 'vendor' ? `/analytics?vendorId=${encodeURIComponent(vendorId)}` : '/analytics'),
  });

  const products = useMemo(() => analytics.data?.products || [], [analytics.data]);
  const vendors = analytics.data?.vendors || [];
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products
      .filter((p) => !q || (p.name || '').toLowerCase().includes(q))
      .sort((a, b) => (Number(b[sortKey]) || 0) - (Number(a[sortKey]) || 0));
  }, [products, search, sortKey]);

  const totals = { clicks: sum(products, 'clicks'), likes: sum(products, 'likes'), shares: sum(products, 'shares'), carts: sum(products, 'carts') };
  const conversion = totals.clicks ? ((totals.carts / totals.clicks) * 100).toFixed(1) : '0.0';
  const top = [...products].sort((a, b) => (b.clicks || 0) - (a.clicks || 0)).filter((p) => p.clicks > 0).slice(0, 6);
  const loading = analytics.isLoading;

  const locked = analytics.isError && analytics.error?.code === 'FEATURE_NOT_IN_PLAN';

  return (
    <div className="stack gap-lg">
      {/* 1.35.0: the store's sales charts and lists moved here from its Home. */}
      {!isAdmin && !locked ? <StoreInsights /> : null}
      {!isAdmin && !locked ? <h2 className="section-title" style={{ margin: '8px 0 0' }}>{t("Product taps, likes and shares")}</h2> : null}
      <div className="cards-4 grid">
        <StatCard label={t("Product taps")} value={totals.clicks} icon={MousePointerClick} tone="info" loading={loading} />
        <StatCard label={t("Added to cart")} value={totals.carts} hint={t("{0}% of taps", { 0: conversion })} icon={ShoppingCart} tone="accent" loading={loading} />
        <StatCard label={t("Likes")} value={totals.likes} icon={Heart} tone="danger" loading={loading} />
        <StatCard label={t("Shares")} value={totals.shares} icon={Share2} tone="success" loading={loading} />
      </div>

      {analytics.isError && analytics.error?.code === 'FEATURE_NOT_IN_PLAN' ? (
        <div className="locked-note">
          <Lock size={20} className="muted" />
          <div>
            <div className="font-bold">{t("Analytics is not part of your plan")}</div>
            <div className="muted small-text">{t("Ask Lavish Look to add the Analytics page to your plan.")} <Link to="/subscription">{t("My subscription")}</Link></div>
          </div>
        </div>
      ) : analytics.isError ? (
        <div className="card"><ErrorState error={analytics.error} onRetry={() => analytics.refetch()} /></div>
      ) : (
        <div className="grid three-one">
          <div className="card">
            <div className="card-head">
              <div>
                <p className="eyebrow">{t("Engagement")}</p>
                <h3>{t("Products")}</h3>
              </div>
              <div className="row gap-sm wrap">
                <SearchBox value={search} onChange={setSearch} placeholder={t("Search products")} icon={Search} />
                <select className="input" style={{ width: 'auto' }} value={sortKey} onChange={(e) => setSortKey(e.target.value)} aria-label={t("Sort by")}>
                  <option value="clicks">{t("Most taps")}</option>
                  <option value="carts">{t("Most carts")}</option>
                  <option value="likes">{t("Most likes")}</option>
                  <option value="shares">{t("Most shares")}</option>
                </select>
              </div>
            </div>
            {loading ? (
              <SkeletonRows rows={5} />
            ) : !products.length ? (
              <EmptyState icon={MousePointerClick} title={t("No product activity yet")} message={t("Taps, likes, shares and carts from the app are counted here.")} compact />
            ) : (
              <div className="data-table-wrap" style={{ maxHeight: 520 }}>
                <table className="data-table">
                  <thead>
                    <tr><th>{t("Product")}</th><th className="num">{t("Taps")}</th><th className="num">{t("Carts")}</th><th className="num">{t("Likes")}</th><th className="num">{t("Shares")}</th></tr>
                  </thead>
                  <tbody>
                    {rows.map((p) => (
                      <tr key={p.id}>
                        <td><span className="clamp-2 font-bold">{p.name}</span></td>
                        <td className="num">{p.clicks || 0}</td>
                        <td className="num">{p.carts || 0}</td>
                        <td className="num">{p.likes || 0}</td>
                        <td className="num">{p.shares || 0}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <div className="card">
            <div className="card-head">
              <div>
                <p className="eyebrow">{t("Most viewed")}</p>
                <h3>{t("Top products")}</h3>
              </div>
            </div>
            {loading ? <SkeletonRows rows={4} /> : top.length ? (
              <HBarList rows={top.map((p) => ({ key: p.id, label: p.name, value: p.clicks, display: t("{0} taps", { 0: p.clicks }), sub: t("{0} carts", { 0: p.carts || 0 }) }))} />
            ) : (
              <EmptyState icon={MousePointerClick} title={t("No taps yet")} compact />
            )}
          </div>
        </div>
      )}

      {isAdmin && !analytics.isError ? (
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("Engagement")}</p>
              <h3>{t("Merchants")}</h3>
            </div>
          </div>
          {loading ? <SkeletonRows rows={3} /> : vendors.some((v) => v.clicks || v.shares) ? (
            <HBarList
              rows={[...vendors].sort((a, b) => (b.clicks || 0) - (a.clicks || 0)).slice(0, 10).map((v) => ({ key: v.id, label: v.name, value: v.clicks || 0, display: t("{0} visits", { 0: v.clicks || 0 }), sub: t("{0} shares", { 0: v.shares || 0 }) }))}
            />
          ) : (
            <EmptyState icon={Share2} title={t("No store visits recorded yet")} compact />
          )}
        </div>
      ) : null}
    </div>
  );
}
