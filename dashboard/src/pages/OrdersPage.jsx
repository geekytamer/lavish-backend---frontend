import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Receipt, RefreshCw, Scissors, Search, Sparkles, Truck } from 'lucide-react';
import { useApp } from '../context/app-context.js';
import { useOrders } from '../hooks/useOrders.js';
import { ORDER_FILTERS, nextStep, stepLabel } from '../lib/orderSteps.js';
import { formatCurrency, formatDateTime, shortId, toDate } from '../lib/formatters.jsx';
import { paymentLabel } from '../lib/invoice.js';
import { StatCard } from '../components/StatCard.jsx';
import { StatusPill } from '../components/StatusPill.jsx';
import { SearchBox, Segmented } from '../components/Segmented.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/States.jsx';
import { OrderDetails } from '../components/OrderDetails.jsx';
import { OrderStepDialog } from '../components/OrderStepDialog.jsx';
import { t } from '../i18n/index.js';

export function OrdersPage() {
  const { isAdmin } = useApp();
  const [params, setParams] = useSearchParams();
  const orders = useOrders();

  const [status, setStatus] = useState(params.get('status') || 'all');
  const [payment, setPayment] = useState('all');
  const [search, setSearch] = useState(params.get('q') || '');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [openId, setOpenId] = useState(params.get('open'));
  const [stepFor, setStepFor] = useState(null);

  // Opened from a notification: /orders?open=<orderId>
  const openParam = params.get('open');
  const [lastOpenParam, setLastOpenParam] = useState(openParam);
  if (openParam !== lastOpenParam) {
    setLastOpenParam(openParam);
    if (openParam) setOpenId(openParam);
  }
  const closeDetails = () => {
    setOpenId(null);
    if (openParam) setParams((p) => { p.delete('open'); return p; }, { replace: true });
  };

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

  const open = list.find((o) => o.id === openId);
  const stepping = list.find((o) => o.id === stepFor);
  const statusOptions = [
    { value: 'all', label: t("All"), count: list.length },
    ...ORDER_FILTERS.map((s) => ({ value: s, label: stepLabel(s), count: counts[s] || 0 })),
  ];

  // One button that moves the order on: "Start preparing", "Send with delivery", "Mark delivered".
  const stepButton = (order, big = false) => {
    const next = nextStep(order.status);
    const text = next?.value === 'processing' ? t("Start preparing")
      : next?.value === 'shipped' ? t("Send with delivery")
        : next?.value === 'delivered' ? t("Mark delivered")
          : t("Update step");
    return (
      <button
        type="button"
        className={`btn ${big ? '' : 'small'} ${next ? 'primary' : ''}`}
        onClick={(e) => { e.stopPropagation(); if (openId) closeDetails(); setStepFor(order.id); }}
        aria-label={t("Update order {0}", { 0: shortId(order.id) })}
      >
        {text} {next ? <ArrowRight size={14} className="flip-rtl" /> : null}
      </button>
    );
  };

  return (
    <div className="stack gap-lg">
      <div className="cards-4 grid">
        <StatCard label={t("New orders")} value={counts.paid || 0} hint={t("Paid, not started yet")} icon={Sparkles} tone="amber" loading={orders.isLoading} onClick={() => setStatus('paid')} />
        <StatCard label={t("Preparing")} value={counts.processing || 0} hint={t("At the tailor or in the boutique")} icon={Scissors} tone="info" loading={orders.isLoading} onClick={() => setStatus('processing')} />
        <StatCard label={t("With delivery")} value={counts.shipped || 0} hint={t("At the delivery office or with the driver")} icon={Truck} loading={orders.isLoading} onClick={() => setStatus('shipped')} />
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
                  <th>{t("No.")}</th>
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
                    <td className="nowrap"><span className="order-no">{shortId(o.id)}</span>{o.gift ? <span title={t("Gift")}> 🎁</span> : null}{o.gift?.waitingForChoice || o.gift?.waitingForAddress ? <span className="pill amber xs" style={{ marginInlineStart: 6 }}>{t("Waiting for receiver")}</span> : null}</td>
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
                      <div className="row gap-sm wrap">
                        <StatusPill value={o.status} label={stepLabel(o.status)} />
                        {o.payment_status === 'paid' || isAdmin ? stepButton(o) : null}
                      </div>
                      {o.items[0]?.status_note && !isAdmin ? <div className="muted xs mt-xs">{o.items[0].status_note}</div> : null}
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
          onClose={closeDetails}
          footerExtra={<span style={{ marginInlineEnd: 'auto' }}>{stepButton(open, true)}</span>}
        />
      ) : null}
      {stepping ? <OrderStepDialog order={stepping} onClose={() => setStepFor(null)} /> : null}
    </div>
  );
}
