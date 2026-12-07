import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  BadgePercent,
  Download,
  Eye,
  Megaphone,
  MousePointerClick,
  Percent,
  Receipt,
  Search,
  ShoppingBag,
  Smartphone,
  Store,
  Truck,
  TrendingUp,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import { errorMessage, useApiClient } from '../lib/api.js';
import { formatCurrency, formatCurrencyStr } from '../lib/formatters.jsx';
import { downloadCsv } from '../lib/invoice.js';
import { useToast } from '../context/toast-context.js';
import { StatCard } from '../components/StatCard.jsx';
import { StatusPill } from '../components/StatusPill.jsx';
import { AreaChart, HBarList } from '../components/Charts.jsx';
import { Segmented, SearchBox } from '../components/Segmented.jsx';
import { Modal } from '../components/Modal.jsx';
import { Avatar } from '../components/ImageBox.jsx';
import { EmptyState, ErrorState, Skeleton, SkeletonRows } from '../components/States.jsx';
import { t } from '../i18n/index.js';

const PERIODS = [
  { value: 7, label: t("7 days") },
  { value: 30, label: t("30 days") },
  { value: 90, label: t("90 days") },
  { value: 365, label: t("12 months") },
];

const STORE_SORTS = [
  { value: 'sales', label: t("Most sales") },
  { value: 'visits', label: t("Most visits") },
  { value: 'orders', label: t("Most orders") },
  { value: 'commission', label: t("Most commission") },
  { value: 'balance', label: t("Most owed") },
  { value: 'name', label: t("Name A-Z") },
];

const TRAFFIC_SERIES = [
  { value: 'visitors', label: t("Visitors"), sub: 'opens', subKey: 'opens' },
  { value: 'opens', label: t("App opens"), sub: 'visitors', subKey: 'visitors' },
  { value: 'storeVisits', label: t("Store visits"), sub: t("product views"), subKey: 'productViews' },
  { value: 'productViews', label: t("Product views"), sub: t("add to cart"), subKey: 'carts' },
];

const plain = (n) => new Intl.NumberFormat('en').format(Number(n) || 0);
const pct = (n) => `${(Number(n) || 0).toLocaleString('en', { maximumFractionDigits: 1 })}%`;
const sortValue = (s, key) => (key === 'balance' ? s.allTime.balance : s[key]);

/** Admin-only: statistics for everything that happens in the app and dashboard. */
export function StatisticsPage() {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const [days, setDays] = useState(30);
  const [series, setSeries] = useState('visitors');
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState('sales');
  const [editing, setEditing] = useState(null); // { id, name, value } or { id: 'default', value }

  const insights = useQuery({
    queryKey: ['admin-insights', api.base, days],
    queryFn: () => api.get(`/admin/insights?days=${days}`),
    placeholderData: (prev) => prev,
  });

  const saveRate = useMutation({
    mutationFn: ({ id, value }) => {
      const rate = value === '' ? null : Number(value);
      return id === 'default'
        ? api.patch('/admin/settings', { commissionRate: rate ?? 0 })
        : api.patch(`/admin/vendors/${encodeURIComponent(id)}/commission`, { commissionRate: rate });
    },
    onSuccess: () => {
      notify({ type: 'success', message: t("Commission saved") });
      setEditing(null);
      qc.invalidateQueries({ queryKey: ['admin-insights'] });
    },
    onError: (err) => notify({ type: 'error', message: errorMessage(err) }),
  });

  const d = insights.data;
  const loading = insights.isLoading;
  const f = d?.finance?.period || {};
  const all = d?.finance?.allTime || {};
  const tItem = d?.traffic?.totals || {};
  const ads = d?.ads || {};
  const defaultRate = d?.commission?.defaultRate ?? 0;
  const periodLabel = PERIODS.find((p) => p.value === days)?.label || t("{0} days", { 0: days });

  const stores = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (d?.stores || []).filter((s) => !q || (s.name || '').toLowerCase().includes(q));
    return list.sort((a, b) => (sortKey === 'name'
      ? (a.name || '').localeCompare(b.name || '')
      : (Number(sortValue(b, sortKey)) || 0) - (Number(sortValue(a, sortKey)) || 0)));
  }, [d, search, sortKey]);

  const seriesDef = TRAFFIC_SERIES.find((s) => s.value === series);
  const chart = (d?.traffic?.byDay || []).map((r) => ({ date: r.date, value: r[series], sub: r[seriesDef.subKey] }));
  const hasTraffic = chart.some((r) => r.value > 0);
  const totalStores = d?.stores?.length || 0;
  const sellingStores = (d?.stores || []).filter((s) => s.orders > 0).length;
  const owed = (d?.stores || []).reduce((sum, s) => sum + Math.max(0, s.allTime.balance), 0);

  const exportCsv = () => {
    downloadCsv(`lavish-stores-${days}d.csv`, [
      [t("Store"), t("Status"), t("Products"), `${t('Orders')} (${periodLabel})`, `${t('Items sold')} (${periodLabel})`, `${t('Sales OMR')} (${periodLabel})`, t("Commission %"),
        `${t('Commission OMR')} (${periodLabel})`, `${t('Store earnings OMR')} (${periodLabel})`, `${t('Store visits')} (${periodLabel})`, `${t('Product views')} (${periodLabel})`,
        t("Visit to order %"), t("All-time sales OMR"), t("Paid out OMR"), t("Still owed OMR")],
      ...stores.map((s) => [s.name, s.status, s.products, s.orders, s.itemsSold, s.sales, s.commissionRate, s.commission, s.earnings,
        s.visits, s.productViews, s.conversion, s.allTime.sales, s.allTime.paidOut, s.allTime.balance]),
    ]);
  };

  if (insights.isError && !d) {
    return <div className="card"><ErrorState error={insights.error} onRetry={() => insights.refetch()} /></div>;
  }

  return (
    <div className="stack gap-lg">
      <div className="row between wrap gap-sm">
        <p className="muted" style={{ margin: 0 }}>{t("Money, stores, app visits and ads in one place. Only paid orders count as sales.")}</p>
        <Segmented ariaLabel={t("Period")} value={days} onChange={setDays} options={PERIODS} />
      </div>

      {/* ---------------- Money ---------------- */}
      <div className="cards-4 grid">
        <StatCard label={t("Sales, {0}", { 0: periodLabel })} value={formatCurrency(f.gross)} hint={t("{0} paid orders · avg {1}", { 0: plain(f.orders), 1: formatCurrencyStr(f.aov) })} icon={TrendingUp} tone="accent" loading={loading} />
        <StatCard label={t("Your commission")} value={formatCurrency(f.commission)} hint={t("Default rate {0}", { 0: pct(defaultRate) })} icon={BadgePercent} tone="success" loading={loading} onClick={() => setEditing({ id: 'default', value: String(defaultRate) })} />
        <StatCard label={t("Stores' share")} value={formatCurrency(f.vendorShare)} hint={t("Product sales {0}", { 0: formatCurrencyStr(f.itemSales) })} icon={Store} tone="info" loading={loading} />
        <StatCard label={t("Delivery fees")} value={formatCurrency(f.shipping)} hint={t("Discounts given {0}", { 0: formatCurrencyStr(f.discounts) })} icon={Truck} loading={loading} />
      </div>
      <div className="cards-4 grid">
        <StatCard label={t("Ad income (estimate)")} value={formatCurrency(ads.income)} hint={t("{0} live of {1} campaigns", { 0: plain(ads.live), 1: plain(ads.campaigns) })} icon={Megaphone} loading={loading} />
        <StatCard label={t("Still owed to stores")} value={formatCurrency(owed)} hint={t("All time, after commission and payouts")} icon={Wallet} tone="danger" loading={loading} />
        <StatCard label={t("Buyers")} value={plain(f.buyers)} hint={t("{0} new sign-ups", { 0: plain(tItem.newCustomers) })} icon={Users} loading={loading} />
        <StatCard label={t("All-time sales")} value={formatCurrency(all.gross)} hint={t("Commission {0}", { 0: formatCurrencyStr(all.commission) })} icon={Receipt} loading={loading} />
      </div>

      {/* ---------------- Traffic ---------------- */}
      <div className="cards-4 grid">
        <StatCard label={t("App visitors")} value={plain(tItem.visitors)} hint={t("Different phones, counted once a day")} icon={Smartphone} tone="info" loading={loading} onClick={() => setSeries('visitors')} />
        <StatCard label={t("App opens")} value={plain(tItem.opens)} hint={t("At most once per phone every 30 min")} icon={MousePointerClick} loading={loading} onClick={() => setSeries('opens')} />
        <StatCard label={t("Store visits")} value={plain(tItem.storeVisits)} hint={t("{0} of {1} stores sold", { 0: sellingStores, 1: totalStores })} icon={Store} loading={loading} onClick={() => setSeries('storeVisits')} />
        <StatCard label={t("Product views")} value={plain(tItem.productViews)} hint={t("{0} added to cart", { 0: plain(tItem.carts) })} icon={Eye} loading={loading} onClick={() => setSeries('productViews')} />
      </div>

      <div className="grid three-one">
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("App traffic")}</p>
              <h3>{seriesDef.label}, {periodLabel}</h3>
            </div>
            <select className="input" style={{ width: 'auto' }} value={series} onChange={(e) => setSeries(e.target.value)} aria-label={t("Chart")}>
              {TRAFFIC_SERIES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </div>
          {loading ? (
            <Skeleton height={220} radius={12} />
          ) : hasTraffic ? (
            <AreaChart data={chart} valueFormat={plain} subLabel={seriesDef.sub} color="var(--chart-2)" />
          ) : (
            <EmptyState icon={Smartphone} title={t("No visits recorded in this period")} message={t("Visits are counted from app version 1.5.1 and server 1.3.0. Older visits only show as totals per store.")} compact />
          )}
        </div>
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("Most visited")}</p>
              <h3>{t("Top stores")}</h3>
            </div>
          </div>
          {loading ? <SkeletonRows rows={4} /> : d?.traffic?.topStores?.length ? (
            <HBarList rows={d.traffic.topStores.map((s) => ({ key: s.id, label: s.name, value: s.visits, display: t("{0} visits", { 0: plain(s.visits) }), sub: t("{0} paid orders", { 0: plain(s.orders) }) }))} />
          ) : (
            <EmptyState icon={Store} title={t("No store visits yet")} compact />
          )}
        </div>
      </div>

      <div className="grid two">
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("Most viewed")}</p>
              <h3>{t("Top products,")} {periodLabel}</h3>
            </div>
          </div>
          {loading ? <SkeletonRows rows={4} /> : d?.traffic?.topProducts?.length ? (
            <HBarList rows={d.traffic.topProducts.map((p) => ({ key: p.id, label: p.name, value: p.views, display: t("{0} views", { 0: plain(p.views) }), sub: p.vendorName }))} />
          ) : (
            <EmptyState icon={Eye} title={t("No product views in this period")} compact />
          )}
        </div>
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("Banners")}</p>
              <h3>{t("Ads performance")}</h3>
            </div>
            <Link to="/content" className="btn ghost small">{t("Manage ads")}</Link>
          </div>
          {loading ? <SkeletonRows rows={3} /> : ads.top?.length ? (
            <>
              <p className="muted xs" style={{ marginTop: 0 }}>
                {plain(ads.impressions)} {t("times shown ·")} {plain(ads.clicks)} {t("taps ·")} {pct(ads.ctr)} {t("tap rate (all time)")}
              </p>
              <HBarList rows={ads.top.map((a) => ({ key: a.id, label: a.title || t("Untitled"), value: a.clicks, display: t("{0} taps", { 0: plain(a.clicks) }), sub: t("{0} shown · {1}", { 0: plain(a.impressions), 1: a.status }) }))} />
            </>
          ) : (
            <EmptyState icon={Megaphone} title={t("No ad campaigns yet")} compact />
          )}
        </div>
      </div>

      {/* ---------------- Every store ---------------- */}
      <div className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">{t("Every store,")} {periodLabel}</p>
            <h3>{t("Store statistics")}</h3>
            <p className="muted xs">{t("Tap a commission % to change it for that store. \"Still owed\" is all time: earnings minus payouts already paid.")}</p>
          </div>
          <div className="row gap-sm wrap">
            <SearchBox value={search} onChange={setSearch} placeholder={t("Search stores")} icon={Search} />
            <select className="input" style={{ width: 'auto' }} value={sortKey} onChange={(e) => setSortKey(e.target.value)} aria-label={t("Sort stores")}>
              {STORE_SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
            <button type="button" className="btn" onClick={exportCsv} disabled={!stores.length}><Download size={15} /> {t("CSV")}</button>
          </div>
        </div>
        {loading ? (
          <SkeletonRows rows={5} />
        ) : !stores.length ? (
          <EmptyState icon={Store} title={search ? t("No store matches") : t("No stores yet")} compact />
        ) : (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t("Store")}</th>
                  <th className="num">{t("Products")}</th>
                  <th className="num">{t("Orders")}</th>
                  <th className="num">{t("Sales")}</th>
                  <th className="num">{t("Commission")}</th>
                  <th className="num">{t("Store earns")}</th>
                  <th className="num">{t("Visits")}</th>
                  <th className="num">{t("Visit → order")}</th>
                  <th className="num">{t("Still owed")}</th>
                </tr>
              </thead>
              <tbody>
                {stores.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <Link to={`/vendors/${encodeURIComponent(s.id)}`} className="row gap-sm" style={{ color: 'inherit' }}>
                        <Avatar src={s.logoUrl} name={s.name} size={28} />
                        <span className="stack" style={{ minWidth: 0 }}>
                          <span className="font-bold truncate">{s.name}</span>
                          {s.status !== 'active' ? <StatusPill value={s.status} /> : null}
                        </span>
                      </Link>
                    </td>
                    <td className="num">{plain(s.activeProducts)}<span className="muted xs"> / {plain(s.products)}</span></td>
                    <td className="num">{plain(s.orders)}<div className="muted xs">{plain(s.itemsSold)} {t("items")}</div></td>
                    <td className="num font-bold">{formatCurrencyStr(s.sales)}</td>
                    <td className="num">
                      <button type="button" className="pill subtle" style={{ cursor: 'pointer', border: 'none' }} title={t("Change commission")} onClick={() => setEditing({ id: s.id, name: s.name, value: s.customCommission ? String(s.commissionRate) : '' })}>
                        <Percent size={11} /> {pct(s.commissionRate)}{s.customCommission ? ' *' : ''}
                      </button>
                      <div className="muted xs">{formatCurrencyStr(s.commission)}</div>
                    </td>
                    <td className="num">{formatCurrencyStr(s.earnings)}</td>
                    <td className="num">{plain(s.visits)}<div className="muted xs">{plain(s.allTime.visits)} {t("all time")}</div></td>
                    <td className="num">{s.visits ? pct(s.conversion) : '—'}</td>
                    <td className="num font-bold">{formatCurrencyStr(s.allTime.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted xs" style={{ marginBottom: 0 }}>{t("* This store has its own commission rate. Others use the default (")}{pct(defaultRate)}).</p>
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">{t("How the numbers work")}</p>
            <h3>{t("Notes")}</h3>
          </div>
        </div>
        <ul className="muted xs" style={{ margin: 0, paddingInlineStart: 18, lineHeight: 1.7 }}>
          <li><strong>{t("Sales")}</strong> {t("is what customers paid (products + delivery + tax, after discounts). Unpaid or failed orders are not counted.")}</li>
          <li><strong>{t("Commission")}</strong> {t("is your % of each store's product sales. The store earns the rest.")}</li>
          <li><strong>{t("Ad income")}</strong> {t("is estimated from each campaign's price (flat, per 1000 views or per tap).")}</li>
          <li><strong>{t("Visitors")}</strong> {t("are phones that opened the app that day.")} <UserPlus size={11} /> {t("New sign-ups are new customer accounts.")}</li>
          <li>{t("Visits per day start from server 1.3.0 and app 1.5.1. Older visits only appear in the \"all time\" store totals.")}</li>
        </ul>
      </div>

      <Modal
        open={Boolean(editing)}
        title={editing?.id === 'default' ? t("Default commission") : t("Commission for {0}", { 0: editing?.name || '' })}
        subtitle={editing?.id === 'default' ? t("Used for every store that has no rate of its own.") : t("Leave empty to use the default ({0}).", { 0: pct(defaultRate) })}
        onClose={() => setEditing(null)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setEditing(null)}>{t("Cancel")}</button>
            <button
              type="button"
              className="btn brand"
              disabled={saveRate.isPending || (editing?.value !== '' && !(Number(editing?.value) >= 0 && Number(editing?.value) <= 100))}
              onClick={() => saveRate.mutate(editing)}
            >
              {saveRate.isPending ? <span className="spinner" /> : null} {t("Save")}
            </button>
          </>
        }
      >
        <label className="label">
          {t("Commission")}
          <div className="input-group">
            <input
              className="input"
              type="number"
              min="0"
              max="100"
              step="0.5"
              autoFocus
              placeholder={editing?.id === 'default' ? '0' : String(defaultRate)}
              value={editing?.value ?? ''}
              onChange={(e) => setEditing((cur) => ({ ...cur, value: e.target.value }))}
            />
            <span className="input-addon" style={{ borderInlineEnd: 'none', borderInlineStart: '1px solid var(--border)' }}>%</span>
          </div>
          <span className="field-hint">{t("A number from 0 to 100. Example: 10 means you keep 10% of each sale.")}</span>
        </label>
      </Modal>
      {insights.isFetching && !loading ? <span className="muted xs" aria-live="polite"><ShoppingBag size={11} /> {t("Updating…")}</span> : null}
    </div>
  );
}
