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
      notify({ type: 'success', message: `Order #${shortId(id)} marked ${next}. The customer gets an email.` });
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['vendor-stats'] });
      qc.invalidateQueries({ queryKey: ['admin-stats'] });
    },
    onError: (err) => notify({ type: 'error', message: err?.data?.error || err.message }),
  });

  const open = list.find((o) => o.id === openId);
  const statusOptions = [
    { value: 'all', label: 'All', count: list.length },
    ...ORDER_STATUSES.map((s) => ({ value: s, label: s[0].toUpperCase() + s.slice(1), count: counts[s] || 0 })),
  ];

  const renderStatusSelect = (order) => (
    <select
      className="input small-select"
      value={ORDER_STATUSES.includes(order.status) ? order.status : 'pending'}
      onChange={(e) => updateStatus.mutate({ id: order.id, next: e.target.value })}
      onClick={(e) => e.stopPropagation()}
      disabled={updateStatus.isPending && updateStatus.variables?.id === order.id}
      aria-label={`Status of order ${shortId(order.id)}`}
    >
      {ORDER_STATUSES.map((s) => (
        <option key={s} value={s}>{s}</option>
      ))}
    </select>
  );

  return (
    <div className="stack gap-lg">
      <div className="cards-4 grid">
        <StatCard label={isAdmin ? 'All orders' : 'Your orders'} value={list.length} icon={ShoppingBag} tone="info" loading={orders.isLoading} onClick={() => setStatus('all')} />
        <StatCard label="Pending" value={counts.pending || 0} hint="Waiting to be prepared" icon={Clock} tone="amber" loading={orders.isLoading} onClick={() => setStatus('pending')} />
        <StatCard label="On the way" value={(counts.processing || 0) + (counts.shipped || 0)} hint="Processing or shipped" icon={Truck} loading={orders.isLoading} onClick={() => setStatus('shipped')} />
        <StatCard label="Delivered" value={counts.delivered || 0} icon={CheckCircle2} tone="success" loading={orders.isLoading} onClick={() => setStatus('delivered')} />
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">Orders</p>
            <h3>{filtered.length === list.length ? `${list.length} orders` : `${filtered.length} of ${list.length} orders`}</h3>
          </div>
          <button type="button" className="btn small" onClick={() => orders.refetch()} disabled={orders.isFetching}>
            <RefreshCw size={14} className={orders.isFetching ? 'spin' : ''} /> Refresh
          </button>
        </div>

        <div className="stack gap-md" style={{ marginBottom: 16 }}>
          <Segmented options={statusOptions} value={status} onChange={setStatus} ariaLabel="Filter by status" />
          <div className="toolbar">
            <SearchBox value={search} onChange={setSearch} placeholder="Order, customer, phone or product" icon={Search} />
            <select className="input" value={payment} onChange={(e) => setPayment(e.target.value)} aria-label="Payment">
              <option value="all">Any payment</option>
              <option value="paid">Paid</option>
              <option value="unpaid">Not paid</option>
            </select>
            <label className="row gap-xs muted xs">From <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label className="row gap-xs muted xs">To <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
          </div>
        </div>

        {orders.isLoading ? (
          <SkeletonRows rows={6} />
        ) : orders.isError ? (
          <ErrorState error={orders.error} onRetry={() => orders.refetch()} />
        ) : !list.length ? (
          <EmptyState icon={Receipt} title="No orders yet" message="When customers buy from the app, their orders appear here." />
        ) : !filtered.length ? (
          <EmptyState icon={Search} title="No matching orders" message="Try a different search, status or date range." compact />
        ) : (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Customer</th>
                  <th>Items</th>
                  <th className="num">{isAdmin ? 'Total' : 'Your amount'}</th>
                  <th>Payment</th>
                  <th>Status</th>
                  <th>Placed</th>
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
                      <div className="muted xs">{o.itemCount} item{o.itemCount === 1 ? '' : 's'}</div>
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
            <label className="row gap-sm small-text" style={{ marginRight: 'auto' }}>
              Status {renderStatusSelect(open)}
            </label>
          }
        />
      ) : null}
    </div>
  );
}
