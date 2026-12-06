import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, CheckCircle, CheckCircle2, Clock, Download, Eye, Plus, Wallet, XCircle } from 'lucide-react';
import { useApiClient, buildQuery } from '../lib/api.js';
import { useApp } from '../context/app-context.js';
import { useToast } from '../context/toast-context.js';
import { formatCurrency, formatCurrencyStr, formatDate, formatDateTime, shortId } from '../lib/formatters.jsx';
import { downloadCsv } from '../lib/invoice.js';
import { StatCard } from '../components/StatCard.jsx';
import { StatusPill } from '../components/StatusPill.jsx';
import { Segmented } from '../components/Segmented.jsx';
import { Modal } from '../components/Modal.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/States.jsx';

const periodName = (p) => {
  if (!p) return '';
  if (p.type === 'month') {
    return new Date(`${p.start}T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  }
  return `${formatDate(`${p.start}T12:00:00Z`)} – ${formatDate(`${p.end}T12:00:00Z`)}`;
};

/**
 * Payouts. Admin: what each store earned in a week or month (after
 * commission), what is still to pay, and a one-click "Pay" that records the
 * payment for exactly those sales. Store: the same view for itself only.
 */
export function PayoutsPage() {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const { isAdmin } = useApp();
  const [period, setPeriod] = useState('week');
  const [date, setDate] = useState('');
  const [paying, setPaying] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [filterVendor, setFilterVendor] = useState('');

  const statement = useQuery({
    queryKey: ['payout-statement', api.base, period, date],
    queryFn: () => api.get(`/payouts/statement${buildQuery({ period, date: date || undefined })}`),
  });
  const payouts = useQuery({
    queryKey: ['payouts', api.base, filterVendor],
    queryFn: () => api.get(`/payouts${buildQuery({ vendorId: filterVendor || undefined })}`).then((d) => d.payouts || []),
  });
  const vendors = useQuery({
    queryKey: ['vendors', api.base],
    queryFn: () => api.get('/vendors').then((d) => d.vendors || []),
    enabled: isAdmin,
  });
  const vendorName = useMemo(() => Object.fromEntries((vendors.data || []).map((v) => [v.id, v.name])), [vendors.data]);

  const refresh = () => {
    ['payouts', 'payout-statement', 'order-split', 'vendor-stats', 'vendor-profile', 'admin-insights'].forEach((key) =>
      qc.invalidateQueries({ queryKey: [key] }));
  };

  const updateStatus = useMutation({
    mutationFn: ({ id, status }) => api.patch(`/payouts/${id}`, { status }),
    onSuccess: (_d, vars) => {
      notify({ type: 'success', message: vars.status === 'paid' ? 'Payout marked as paid.' : 'Payout cancelled. Its sales are "to pay" again.' });
      refresh();
    },
    onError: (err) => notify({ type: 'error', message: err?.data?.error || err.message }),
  });

  const p = statement.data?.period;
  const t = statement.data?.totals || {};
  const rows = statement.data?.vendors || [];
  const me = !isAdmin ? rows[0] : null;

  const exportCsv = () => {
    downloadCsv(`lavish-payouts-${p.type}-${p.start}.csv`, [
      ['Store', 'Period start', 'Period end', 'Orders', 'Items', 'Sales (OMR)', 'Store discount', 'Commission %', 'Commission', 'Store gets', 'Already paid', 'To pay', 'Older unpaid'],
      ...rows.map((r) => [r.name, p.start, p.end, r.orders, r.items, r.sales, r.discount, r.commissionRate, r.commission, r.net, r.paid, r.due, r.olderDue]),
    ]);
  };

  return (
    <div className="stack gap-lg">
      <div className="card">
        <div className="toolbar wrap">
          <Segmented
            ariaLabel="Period"
            value={period}
            onChange={(v) => { setPeriod(v); setDate(''); }}
            options={[{ value: 'week', label: 'Weekly' }, { value: 'month', label: 'Monthly' }]}
          />
          <div className="row gap-sm">
            <button type="button" className="icon-btn" aria-label="Previous" disabled={!p} onClick={() => setDate(p.previous)}><ChevronLeft size={16} /></button>
            <strong className="nowrap">{periodName(p) || '…'}</strong>
            <button type="button" className="icon-btn" aria-label="Next" disabled={!p} onClick={() => setDate(p.next)}><ChevronRight size={16} /></button>
            {date ? <button type="button" className="btn small" onClick={() => setDate('')}>This {period}</button> : null}
          </div>
          {isAdmin && rows.length ? (
            <button type="button" className="btn small" onClick={exportCsv}><Download size={14} /> Export CSV</button>
          ) : null}
        </div>
        <p className="muted xs mt-xs">
          Counts paid orders only (Oman time{period === 'week' ? ', weeks start Monday' : ''}). Cancelled items are left out.
          {isAdmin ? ' A store gets its sales minus its own coupon discount and the commission.' : ' You get your sales minus your coupon discounts and the Lavish commission.'}
        </p>
      </div>

      <div className="cards-4 grid">
        <StatCard label={isAdmin ? 'Sales by stores' : 'Your sales'} value={formatCurrency(t.sales)} icon={Wallet} loading={statement.isLoading} hint={`${t.orders || 0} paid orders`} />
        <StatCard label={isAdmin ? 'Lavish commission' : 'Lavish commission'} value={formatCurrency(t.commission)} loading={statement.isLoading} hint={me ? `${me.commissionRate}% of your sales` : undefined} />
        <StatCard label={isAdmin ? 'Stores get' : 'You get'} value={formatCurrency(t.net)} icon={CheckCircle2} tone="success" loading={statement.isLoading} hint={`Paid ${formatCurrencyStr(t.paid)}`} />
        <StatCard
          label={isAdmin ? 'Still to pay' : 'Waiting to be paid'}
          value={formatCurrency((t.due || 0) + (t.olderDue || 0))}
          icon={Clock}
          tone="amber"
          highlight={(t.due || 0) + (t.olderDue || 0) > 0}
          loading={statement.isLoading}
          hint={t.olderDue ? `Includes ${formatCurrencyStr(t.olderDue)} from earlier` : 'For this period'}
        />
      </div>

      {isAdmin ? (
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{period === 'week' ? 'Weekly' : 'Monthly'} payouts</p>
              <h3>What to pay each store</h3>
            </div>
          </div>
          {statement.isLoading ? (
            <SkeletonRows rows={4} />
          ) : statement.isError ? (
            <ErrorState error={statement.error} onRetry={() => statement.refetch()} />
          ) : !rows.length ? (
            <EmptyState icon={Wallet} title="Nothing to pay" message="No store had paid sales in this period, and nothing older is waiting." compact />
          ) : (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Store</th><th className="num">Orders</th><th className="num">Sales</th><th className="num">Commission</th>
                    <th className="num">Store gets</th><th className="num">Paid</th><th className="num">To pay</th><th className="actions" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const owed = r.due + r.olderDue;
                    return (
                      <tr key={r.vendorId}>
                        <td className="font-bold truncate">{r.name}</td>
                        <td className="num">{r.orders}</td>
                        <td className="num">{formatCurrency(r.sales)}</td>
                        <td className="num">{formatCurrency(r.commission)} <span className="muted xs">({r.commissionRate}%)</span></td>
                        <td className="num">{formatCurrency(r.net)}</td>
                        <td className="num">{formatCurrency(r.paid)}</td>
                        <td className="num font-bold">
                          {formatCurrency(r.due)}
                          {r.olderDue ? <div className="muted xs">+ {formatCurrency(r.olderDue)} older</div> : null}
                        </td>
                        <td className="actions">
                          {owed > 0 ? (
                            <button type="button" className="btn small primary" onClick={() => setPaying(r)}>
                              <CheckCircle size={14} /> Pay
                            </button>
                          ) : <span className="pill success">Paid</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}

      <div className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">Payouts</p>
            <h3>{isAdmin ? 'Payment history' : 'Payments you received'}</h3>
          </div>
          {isAdmin ? (
            <select className="input" style={{ width: 'auto' }} value={filterVendor} onChange={(e) => setFilterVendor(e.target.value)} aria-label="Store">
              <option value="">All stores</option>
              {(vendors.data || []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          ) : null}
        </div>
        {payouts.isLoading ? (
          <SkeletonRows rows={4} />
        ) : payouts.isError ? (
          <ErrorState error={payouts.error} onRetry={() => payouts.refetch()} />
        ) : !(payouts.data || []).length ? (
          <EmptyState icon={Wallet} title="No payouts yet" message={isAdmin ? 'Press "Pay" above after you transfer money to a store.' : 'Payments from Lavish will show here.'} compact />
        ) : (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Payout</th>{isAdmin ? <th>Store</th> : null}<th>For</th><th className="num">Amount</th><th>Status</th><th>Date</th><th>Reference</th><th className="actions" />
                </tr>
              </thead>
              <tbody>
                {payouts.data.map((po) => (
                  <tr key={po.id}>
                    <td className="mono">#{shortId(po.id)}</td>
                    {isAdmin ? <td className="truncate">{vendorName[po.vendor_id] || po.vendor_id}</td> : null}
                    <td className="nowrap muted">{po.period_start ? periodName({ type: po.period_type, start: po.period_start, end: po.period_end }) : 'Manual'}</td>
                    <td className="num font-bold">{formatCurrency(po.amount)}</td>
                    <td><StatusPill value={po.status} /></td>
                    <td className="nowrap muted">{formatDateTime(po.paid_at || po.created_at)}</td>
                    <td className="truncate muted">{po.reference || '—'}</td>
                    <td className="actions row gap-xs">
                      {po.period_start ? (
                        <button type="button" className="btn small" onClick={() => setViewing(po)}><Eye size={14} /> Sales</button>
                      ) : null}
                      {isAdmin && po.status !== 'paid' && po.status !== 'cancelled' ? (
                        <button type="button" className="btn small" disabled={updateStatus.isPending} onClick={() => updateStatus.mutate({ id: po.id, status: 'paid' })}>
                          <CheckCircle size={14} /> Mark paid
                        </button>
                      ) : null}
                      {isAdmin && po.period_start && po.status === 'paid' ? (
                        <button type="button" className="btn small ghost" disabled={updateStatus.isPending} onClick={() => updateStatus.mutate({ id: po.id, status: 'cancelled' })}>
                          <XCircle size={14} /> Undo
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {isAdmin ? <ManualPayout vendors={vendors.data || []} onDone={refresh} /> : null}

      {paying ? <PayDialog row={paying} period={p} onClose={() => setPaying(null)} onDone={() => { setPaying(null); refresh(); }} /> : null}
      {viewing ? <PayoutLines payout={viewing} onClose={() => setViewing(null)} /> : null}
    </div>
  );
}

function PayDialog({ row, period, onClose, onDone }) {
  const api = useApiClient();
  const { notify } = useToast();
  const [includeOlder, setIncludeOlder] = useState(row.due <= 0 && row.olderDue > 0);
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const amount = row.due + (includeOlder ? row.olderDue : 0);

  const settle = useMutation({
    mutationFn: () => api.post('/payouts/settle', {
      vendorId: row.vendorId, period: period.type, date: period.start, includeOlder, reference, note,
    }),
    onSuccess: (d) => {
      notify({ type: 'success', message: `Saved: paid ${formatCurrencyStr(d.payout?.amount)} to ${row.name}.` });
      onDone();
    },
    onError: (err) => notify({ type: 'error', message: err?.data?.error || err.message }),
  });

  return (
    <Modal
      open
      title={`Pay ${row.name}`}
      subtitle={periodName(period)}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn primary" disabled={settle.isPending || amount <= 0} onClick={() => settle.mutate()}>
            {settle.isPending ? <span className="spinner" /> : <CheckCircle size={14} />} I have paid {formatCurrency(amount)}
          </button>
        </>
      }
    >
      <div className="stack gap-md">
        <div className="invoice-totals" style={{ marginLeft: 0, width: '100%' }}>
          <div><span className="muted">Sales</span><span>{formatCurrency(row.sales)}</span></div>
          {row.discount ? <div><span className="muted">Store coupon discount</span><span>{formatCurrency(-row.discount)}</span></div> : null}
          <div><span className="muted">Commission ({row.commissionRate}%)</span><span>{formatCurrency(-row.commission)}</span></div>
          {row.paid ? <div><span className="muted">Already paid</span><span>{formatCurrency(-row.paid)}</span></div> : null}
          {includeOlder && row.olderDue ? <div><span className="muted">Older unpaid sales</span><span>{formatCurrency(row.olderDue)}</span></div> : null}
          <div className="grand"><span>Pay now</span><span>{formatCurrency(amount)}</span></div>
        </div>
        {row.olderDue > 0 ? (
          <label className="row gap-sm small-text">
            <input type="checkbox" checked={includeOlder} onChange={(e) => setIncludeOlder(e.target.checked)} />
            Also pay {formatCurrency(row.olderDue)} from earlier periods
          </label>
        ) : null}
        <label className="label">
          Transfer reference (optional)
          <input className="input" maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="e.g. bank transfer number" />
        </label>
        <label className="label">
          Note (optional)
          <input className="input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <p className="muted xs">This only records the payment in Lavish. Send the money from your bank first.</p>
      </div>
    </Modal>
  );
}

function PayoutLines({ payout, onClose }) {
  const api = useApiClient();
  const q = useQuery({
    queryKey: ['payout-lines', api.base, payout.id],
    queryFn: () => api.get(`/payouts/${payout.id}/lines`),
  });
  const lines = q.data?.lines || [];
  return (
    <Modal open size="wide" title={`Payout #${shortId(payout.id)}`} subtitle={`${formatCurrencyStr(payout.amount)} · ${periodName({ type: payout.period_type, start: payout.period_start, end: payout.period_end })}`} onClose={onClose}
      footer={<button type="button" className="btn primary" onClick={onClose}>Done</button>}>
      {q.isLoading ? <SkeletonRows rows={3} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !lines.length ? (
        <EmptyState icon={Wallet} title="No sales linked" message="This payout was undone, so its sales are waiting to be paid again." compact />
      ) : (
        <div className="data-table-wrap">
          <table className="data-table">
            <thead><tr><th>Order</th><th>Item</th><th className="num">Qty</th><th className="num">Sales</th><th className="num">Commission</th><th className="num">Store gets</th><th>Paid by customer</th></tr></thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.id}>
                  <td className="mono">#{shortId(l.orderId)}</td>
                  <td className="truncate">{l.productName || 'Removed product'}</td>
                  <td className="num">{l.quantity}</td>
                  <td className="num">{formatCurrency(l.sales - l.discount)}</td>
                  <td className="num">{formatCurrency(l.commission)}</td>
                  <td className="num font-bold">{formatCurrency(l.net)}</td>
                  <td className="nowrap muted">{formatDateTime(l.paidAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {payout.note ? <p className="muted small-text mt-sm">Note: {payout.note}</p> : null}
    </Modal>
  );
}

/** Any other payment (bonus, correction). Not linked to sales. */
function ManualPayout({ vendors, onDone }) {
  const api = useApiClient();
  const { notify } = useToast();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ vendorId: '', amount: '', status: 'paid' });
  const create = useMutation({
    mutationFn: () => api.post('/payouts', { vendorId: form.vendorId, amount: Number(form.amount), status: form.status }),
    onSuccess: () => {
      notify({ type: 'success', message: 'Payment recorded.' });
      setForm({ vendorId: '', amount: '', status: 'paid' });
      setOpen(false);
      onDone();
    },
    onError: (err) => notify({ type: 'error', message: err?.data?.error || err.message }),
  });
  const valid = form.vendorId && Number(form.amount) > 0;
  if (!open) {
    return (
      <div>
        <button type="button" className="btn small ghost" onClick={() => setOpen(true)}><Plus size={14} /> Record another payment (not linked to sales)</button>
      </div>
    );
  }
  return (
    <div className="card">
      <div className="card-head"><div><p className="eyebrow">Other payment</p><h3>Bonus or correction</h3></div></div>
      <form className="form" onSubmit={(e) => { e.preventDefault(); if (valid) create.mutate(); }}>
        <div className="grid three">
          <label className="label">
            Store
            <select className="input" value={form.vendorId} onChange={(e) => setForm((f) => ({ ...f, vendorId: e.target.value }))}>
              <option value="">Choose a store</option>
              {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          </label>
          <label className="label">
            Amount
            <div className="input-group">
              <span className="input-addon">OMR</span>
              <input className="input" type="number" min="0" step="0.001" value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} />
            </div>
          </label>
          <label className="label">
            Status
            <select className="input" value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}>
              <option value="paid">Paid (already sent)</option>
              <option value="pending">Pending (not sent yet)</option>
            </select>
          </label>
        </div>
        <div className="row gap-sm">
          <button className="btn primary" type="submit" disabled={create.isPending || !valid}>
            {create.isPending ? <span className="spinner" /> : <Plus size={14} />} Record payment
          </button>
          <button className="btn" type="button" onClick={() => setOpen(false)}>Cancel</button>
        </div>
      </form>
    </div>
  );
}
