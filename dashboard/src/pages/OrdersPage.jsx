import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock, Receipt, RefreshCw, Search, ShoppingBag, Truck } from 'lucide-react';
import { useApiClient } from '../lib/api.js';
import { useApp } from '../context/app-context.js';
import { useToast } from '../context/toast-context.js';
import { useOrders } from '../hooks/useOrders.js';
import { ORDER_STATUSES } from '../lib/catalog.js';
import { formatCurrency, formatDateTime, shortId, toDate } from '../lib/formatters.jsx';
import { paymentLabel } from '../lib/invoice.js';
import { StatCard } from '../components/StatCard.jsx';
import { StatusPill } from '../components/StatusPill.jsx';
import { SearchBox, Segmented } from '../components/Segmented.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/States.jsx';
import { OrderDetails } from '../components/OrderDetails.jsx';
import { t } from '../i18n/index.js';

export function OrdersPage() {
  const api = useApiClient();
  const { isAdmin } = useApp();
  const { notify } = useToast();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const orders = useOrders();

  const [status, setStatus] = useState(params.get('status') || 'all');
  const [payment, setPayment] = useState('all');
  const [search, setSearch] = useState(params.get('q') || '');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [openId, setOpenId] = useState(null);

  const list = orders.data;
  const counts = useMemo(
    () => list.reduce((acc, o) => ({ ...acc, [o.status]: (acc[o.status] || 0) + 1 }), {}),
    [list],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const fromDate = from ? new Date(`${from}T00:00:00`) : null;
    const toDateEnd = to ? new Date(`${to}T23:59:59`) : null;
    return list.filter((o) => {
      if (status !== 'all' && o.status !== status) return false;
      if (payment === 'paid' && o.payment_status !== 'paid') return false;
      if (payment === 'unpaid' && o.payment_status === 'paid') return false;
      const d = toDate(o.created_at);
      if (fromDate && (!d || d < fromDate)) return false;
      if (toDateEnd && (!d || d > toDateEnd)) return false;
      if (!q) return true;
      return [o.id, o.customer_email, o.customer_phone, o.shipping_address, ...o.items.map((i) => i.product_name)]
        .some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [list, status, payment, search, from, to]);

  const updateStatus = useMutation({
    mutationFn: ({ id, next }) => api.patch(`/orders/${id}/status`, { status: next }),
    onSuccess: (_d, { id, next }) => {
      notify({ type: 'success', message: t("Order #{0} marked {1}. The customer gets an email.", { 0: shortId(id), 1: t(next[0].toUpperCase() + next.slice(1)) }) });
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['vendor-stats'] });
      qc.invalidateQueries({ queryKey: ['admin-stats'] });
    },
    onError: (err) => notify({ type: 'error', message: err?.data?.error || err.message }),
  });

  const open = list.find((o) => o.id === openId);
  const statusOptions = [
    { value: 'all', label: t("All"), count: list.length },
    ...ORDER_STATUSES.map((s) => ({ value: s, label: t(s[0].toUpperCase() + s.slice(1)), count: counts[s] || 0 })),
  ];

  const renderStatusSelect = (order) => (
    <select
      className="input small-select"
      value={ORDER_STATUSES.includes(order.status) ? order.status : 'pending'}
      onChange={(e) => updateStatus.mutate({ id: order.id, next: e.target.value })}
      onClick={(e) => e.stopPropagation()}
      disabled={updateStatus.isPending && updateStatus.variables?.id === order.id}
      aria-label={t("Status of order {0}", { 0: shortId(order.id) })}
    >
      {ORDER_STATUSES.map((s) => (
        <option key={s} value={s}>{t(s[0].toUpperCase() + s.slice(1))}</option>
      ))}
    </select>
  );

  return (
    <div className="stack gap-lg">
      <div className="cards-4 grid">
        <StatCard label={isAdmin ? t("All orders") : t("Your orders")} value={list.length} icon={ShoppingBag} tone="info" loading={orders.isLoading} onClick={() => setStatus('all')} />
        <StatCard label={t("Pending")} value={counts.pending || 0} hint={t("Waiting to be prepared")} icon={Clock} tone="amber" loading={orders.isLoading} onClick={() => setStatus('pending')} />
        <StatCard label={t("On the way")} value={(counts.processing || 0) + (counts.shipped || 0)} hint={t("Processing or shipped")} icon={Truck} loading={orders.isLoading} onClick={() => setStatus('shipped')} />
        <StatCard label={t("Delivered")} value={counts.delivered || 0} icon={CheckCircle2} tone="success" loading={orders.isLoading} onClick={() => setStatus('delivered')} />
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">{t("Orders")}</p>
            <h3>{filtered.length === list.length ? t("{0} orders", { 0: list.length }) : t("{0} of {1} orders", { 0: filtered.length, 1: list.length })}</h3>
          </div>
          <button type="button" className="btn small" onClick={() => orders.refetch()} disabled={orders.isFetching}>
            <RefreshCw size={14} className={orders.isFetching ? 'spin' : ''} /> {t("Refresh")}
          </button>
        </div>

        <div className="stack gap-md" style={{ marginBottom: 16 }}>
          <Segmented options={statusOptions} value={status} onChange={setStatus} ariaLabel={t("Filter by status")} />
          <div className="toolbar">
            <SearchBox value={search} onChange={setSearch} placeholder={t("Order, customer, phone or product")} icon={Search} />
            <select className="input" value={payment} onChange={(e) => setPayment(e.target.value)} aria-label={t("Payment")}>
              <option value="all">{t("Any payment")}</option>
              <option value="paid">{t("Paid")}</option>
              <option value="unpaid">{t("Not paid")}</option>
            </select>
            <label className="row gap-xs muted xs">{t("From")} <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label className="row gap-xs muted xs">{t("To")} <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
          </div>
        </div>

        {orders.isLoading ? (
          <SkeletonRows rows={6} />
        ) : orders.isError ? (
          <ErrorState error={orders.error} onRetry={() => orders.refetch()} />
        ) : !list.length ? (
          <EmptyState icon={Receipt} title={t("No orders yet")} message={t("When customers buy from the app, their orders appear here.")} />
        ) : !filtered.length ? (
          <EmptyState icon={Search} title={t("No matching orders")} message={t("Try a different search, status or date range.")} compact />
        ) : (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t("Order")}</th>
                  <th>{t("Customer")}</th>
                  <th>{t("Items")}</th>
                  <th className="num">{isAdmin ? t("Total") : t("Your amount")}</th>
                  <th>{t("Payment")}</th>
                  <th>{t("Status")}</th>
                  <th>{t("Placed")}</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((o) => (
                  <tr key={o.id} className="clickable" onClick={() => setOpenId(o.id)}>
                    <td className="mono font-bold nowrap">#{shortId(o.id)}</td>
                    <td>
                      <div className="truncate" style={{ maxWidth: 220 }}>{o.customer_email || '—'}</div>
                      {o.customer_phone ? <div className="muted xs">{o.customer_phone}</div> : null}
                    </td>
                    <td>
                      <div className="truncate" style={{ maxWidth: 220 }}>{o.items.map((i) => i.product_name).join(', ') || '—'}</div>
                      <div className="muted xs">{t(o.itemCount === 1 ? "{0} item" : "{0} items", { 0: o.itemCount })}</div>
                    </td>
                    <td className="num font-bold">{formatCurrency(o.amount)}</td>
                    <td><StatusPill value={o.payment_status} label={paymentLabel(o.payment_status)} /></td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <div className="row gap-sm">
                        <StatusPill value={o.status} />
                        {renderStatusSelect(o)}
                      </div>
                    </td>
                    <td className="nowrap muted">{formatDateTime(o.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {open ? (
        <OrderDetails
          order={open}
          isAdmin={isAdmin}
          onClose={() => setOpenId(null)}
          footerExtra={
            <label className="row gap-sm small-text" style={{ marginInlineEnd: 'auto' }}>
              {t("Status")} {renderStatusSelect(open)}
            </label>
          }
        />
      ) : null}
    </div>
  );
}
