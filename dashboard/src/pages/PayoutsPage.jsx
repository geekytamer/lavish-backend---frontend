import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { BellRing, ChevronLeft, ChevronRight, CheckCircle, CheckCircle2, Clock, Download, Eye, FileText, Plus, Printer, Send, Wallet, XCircle } from 'lucide-react';
import { useApiClient, buildQuery } from '../lib/api.js';
import { useApp } from '../context/app-context.js';
import { useToast } from '../context/toast-context.js';
import { formatCurrency, formatCurrencyStr, formatDate, formatDateTime, shortId } from '../lib/formatters.jsx';
import { downloadCsv, printStatement } from '../lib/invoice.js';
import { StatCard } from '../components/StatCard.jsx';
import { StatusPill } from '../components/StatusPill.jsx';
import { Segmented } from '../components/Segmented.jsx';
import { Modal } from '../components/Modal.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/States.jsx';
import { intlLocale, t } from '../i18n/index.js';

const periodName = (p) => {
  if (!p) return '';
  if (p.type === 'month') {
    return new Date(`${p.start}T12:00:00Z`).toLocaleDateString(intlLocale(), { month: 'long', year: 'numeric', timeZone: 'UTC' });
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
  // A payout reminder opens /payouts?period=week&date=2026-11-30
  const [params] = useSearchParams();
  const [period, setPeriod] = useState(params.get('period') === 'month' ? 'month' : 'week');
  const [date, setDate] = useState(/^\d{4}-\d{2}-\d{2}$/.test(params.get('date') || '') ? params.get('date') : '');
  const [paying, setPaying] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [statementFor, setStatementFor] = useState(null);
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
    ['payouts', 'payout-statement', 'order-full', 'vendor-stats', 'vendor-profile', 'admin-insights'].forEach((key) =>
      qc.invalidateQueries({ queryKey: [key] }));
  };

  const updateStatus = useMutation({
    mutationFn: ({ id, status }) => api.patch(`/payouts/${id}`, { status }),
    onSuccess: (_d, vars) => {
      notify({ type: 'success', message: vars.status === 'paid' ? t("Payout marked as paid.") : t("Payout cancelled. Its sales are \"to pay\" again.") });
      refresh();
    },
    onError: (err) => notify({ type: 'error', message: err?.data?.error || err.message }),
  });

  const p = statement.data?.period;
  const tItem = statement.data?.totals || {};
  const rows = statement.data?.vendors || [];
  const me = !isAdmin ? rows[0] : null;

  const exportCsv = () => {
    downloadCsv(`lavish-payouts-${p.type}-${p.start}.csv`, [
      [t("Store"), t("Period start"), t("Period end"), t("Orders"), t("Items"), t("Sales (OMR)"), t("Store discount"), t("Commission %"), t("Commission"), t("Store gets"), t("Already paid"), t("To pay"), t("Older unpaid")],
      ...rows.map((r) => [r.name, p.start, p.end, r.orders, r.items, r.sales, r.discount, r.commissionRate, r.commission, r.net, r.paid, r.due, r.olderDue]),
    ]);
  };

  return (
    <div className="stack gap-lg">
      <div className="card">
        <div className="toolbar wrap">
          <Segmented
            ariaLabel={t("Period")}
            value={period}
            onChange={(v) => { setPeriod(v); setDate(''); }}
            options={[{ value: 'week', label: t("Weekly") }, { value: 'month', label: t("Monthly") }]}
          />
          <div className="row gap-sm">
            <button type="button" className="icon-btn" aria-label={t("Previous")} disabled={!p} onClick={() => setDate(p.previous)}><ChevronLeft size={16} /></button>
            <strong className="nowrap">{periodName(p) || '…'}</strong>
            <button type="button" className="icon-btn" aria-label={t("Next")} disabled={!p} onClick={() => setDate(p.next)}><ChevronRight size={16} /></button>
            {date ? <button type="button" className="btn small" onClick={() => setDate('')}>{t("This")} {period}</button> : null}
          </div>
          {isAdmin && rows.length ? (
            <button type="button" className="btn small" onClick={exportCsv}><Download size={14} /> {t("Export CSV")}</button>
          ) : null}
        </div>
        <p className="muted xs mt-xs">
          {period === 'week' ? t("Counts paid orders only (Oman time, weeks start Monday). Cancelled items are left out.") : t("Counts paid orders only (Oman time). Cancelled items are left out.")}
          {isAdmin ? t(" A store gets its sales minus its own coupon discount and the commission.") : t(" You get your sales minus your coupon discounts and the Lavish commission.")}
        </p>
      </div>

      <div className="cards-4 grid">
        <StatCard label={isAdmin ? t("Sales by stores") : t("Your sales")} value={formatCurrency(tItem.sales)} icon={Wallet} loading={statement.isLoading} hint={t("{0} paid orders", { 0: tItem.orders || 0 })} />
        <StatCard label={isAdmin ? t("Lavish commission") : t("Lavish commission")} value={formatCurrency(tItem.commission)} loading={statement.isLoading} hint={me ? t("{0}% of your sales", { 0: me.commissionRate }) : undefined} />
        <StatCard label={isAdmin ? t("Stores get") : t("You get")} value={formatCurrency(tItem.net)} icon={CheckCircle2} tone="success" loading={statement.isLoading} hint={t("Paid {0}", { 0: formatCurrencyStr(tItem.paid) })} />
        <StatCard
          label={isAdmin ? t("Still to pay") : t("Waiting to be paid")}
          value={formatCurrency((tItem.due || 0) + (tItem.olderDue || 0))}
          icon={Clock}
          tone="amber"
          highlight={(tItem.due || 0) + (tItem.olderDue || 0) > 0}
          loading={statement.isLoading}
          hint={tItem.olderDue ? t("Includes {0} from earlier", { 0: formatCurrencyStr(tItem.olderDue) }) : t("For this period")}
        />
      </div>

      {isAdmin ? <PayoutReminders period={period} date={p?.start} label={periodName(p)} /> : null}

      {isAdmin ? (
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{period === 'week' ? t("Weekly payouts") : t("Monthly payouts")}</p>
              <h3>{t("What to pay each store")}</h3>
            </div>
          </div>
          {statement.isLoading ? (
            <SkeletonRows rows={4} />
          ) : statement.isError ? (
            <ErrorState error={statement.error} onRetry={() => statement.refetch()} />
          ) : !rows.length ? (
            <EmptyState icon={Wallet} title={t("Nothing to pay")} message={t("No store had paid sales in this period, and nothing older is waiting.")} compact />
          ) : (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t("Store")}</th><th className="num">{t("Orders")}</th><th className="num">{t("Sales")}</th><th className="num">{t("Commission")}</th>
                    <th className="num">{t("Store gets")}</th><th className="num">{t("Paid")}</th><th className="num">{t("To pay")}</th><th className="actions" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const owed = r.due + r.olderDue - (r.refundsToTakeOff || 0);
                    return (
                      <tr key={r.vendorId}>
                        <td className="font-bold truncate">{r.name}</td>
                        <td className="num">{r.orders}</td>
                        <td className="num">{formatCurrency(r.sales)}</td>
                        <td className="num">{formatCurrency(r.commission)} <span className="muted xs">({r.commissionRate}%)</span></td>
                        <td className="num">{formatCurrency(r.net)}</td>
                        <td className="num">{formatCurrency(r.paid)}</td>
                        <td className="num font-bold">
                          <button type="button" className="link-btn font-bold" title={t("See the orders behind this amount")} onClick={() => setStatementFor(r)}>
                            {formatCurrency(r.due)}
                          </button>
                          {r.olderDue ? <div className="muted xs">+ {formatCurrency(r.olderDue)} {t("older")}</div> : null}
                          {r.refundsToTakeOff ? <div className="muted xs">− {formatCurrency(r.refundsToTakeOff)} {t("refunds")}</div> : null}
                          {r.held ? <div className="muted xs" title={t("Items with an open problem are paid once the problem is closed")}>{formatCurrency(r.held)} {t("held (problems)")}</div> : null}
                        </td>
                        <td className="actions row gap-xs">
                          <button type="button" className="btn small" onClick={() => setStatementFor(r)}>
                            <FileText size={14} /> {t("Statement")}
                          </button>
                          {owed > 0 ? (
                            <button type="button" className="btn small primary" onClick={() => setPaying(r)}>
                              <CheckCircle size={14} /> {t("Pay")}
                            </button>
                          ) : <span className="pill success">{t("Paid")}</span>}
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

      {!isAdmin && me ? (
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("Statement")}</p>
              <h3>{t("Your orders for {0}", { 0: periodName(p) })}</h3>
            </div>
            <button type="button" className="btn small primary" onClick={() => setStatementFor(me)}>
              <FileText size={14} /> {t("Open statement")}
            </button>
          </div>
          <p className="muted small-text">{t("See every order behind your money: date, items, sales, Lavish commission and what you get. You can print it or save it as PDF.")}</p>
        </div>
      ) : null}

      <div className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">{t("Payouts")}</p>
            <h3>{isAdmin ? t("Payment history") : t("Payments you received")}</h3>
          </div>
          {isAdmin ? (
            <select className="input" style={{ width: 'auto' }} value={filterVendor} onChange={(e) => setFilterVendor(e.target.value)} aria-label={t("Store")}>
              <option value="">{t("All stores")}</option>
              {(vendors.data || []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          ) : null}
        </div>
        {payouts.isLoading ? (
          <SkeletonRows rows={4} />
        ) : payouts.isError ? (
          <ErrorState error={payouts.error} onRetry={() => payouts.refetch()} />
        ) : !(payouts.data || []).length ? (
          <EmptyState icon={Wallet} title={t("No payouts yet")} message={isAdmin ? t("Press \"Pay\" above after you transfer money to a store.") : t("Payments from Lavish will show here.")} compact />
        ) : (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t("Payout")}</th>{isAdmin ? <th>{t("Store")}</th> : null}<th>{t("For")}</th><th className="num">{t("Amount")}</th><th>{t("Status")}</th><th>{t("Date")}</th><th>{t("Reference")}</th><th className="actions" />
                </tr>
              </thead>
              <tbody>
                {payouts.data.map((po) => (
                  <tr key={po.id}>
                    <td className="mono">#{shortId(po.id)}</td>
                    {isAdmin ? <td className="truncate">{vendorName[po.vendor_id] || po.vendor_id}</td> : null}
                    <td className="nowrap muted">{po.period_start ? periodName({ type: po.period_type, start: po.period_start, end: po.period_end }) : t("Manual")}</td>
                    <td className="num font-bold">{formatCurrency(po.amount)}</td>
                    <td><StatusPill value={po.status} /></td>
                    <td className="nowrap muted">{formatDateTime(po.paid_at || po.created_at)}</td>
                    <td className="truncate muted">{po.reference || '—'}</td>
                    <td className="actions row gap-xs">
                      {po.period_start ? (
                        <button type="button" className="btn small" onClick={() => setViewing(po)}><Eye size={14} /> {t("Sales")}</button>
                      ) : null}
                      {isAdmin && po.status !== 'paid' && po.status !== 'cancelled' ? (
                        <button type="button" className="btn small" disabled={updateStatus.isPending} onClick={() => updateStatus.mutate({ id: po.id, status: 'paid' })}>
                          <CheckCircle size={14} /> {t("Mark paid")}
                        </button>
                      ) : null}
                      {isAdmin && po.period_start && po.status === 'paid' ? (
                        <button type="button" className="btn small ghost" disabled={updateStatus.isPending} onClick={() => updateStatus.mutate({ id: po.id, status: 'cancelled' })}>
                          <XCircle size={14} /> {t("Undo")}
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
      {statementFor && p ? (
        <StatementDialog
          row={statementFor}
          period={p}
          isAdmin={isAdmin}
          onClose={() => setStatementFor(null)}
          onPay={isAdmin && (statementFor.due + statementFor.olderDue) > 0 ? () => { setPaying(statementFor); setStatementFor(null); } : undefined}
        />
      ) : null}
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
  const amount = row.due + (includeOlder ? row.olderDue : 0) - (row.refundsToTakeOff || 0);

  const settle = useMutation({
    mutationFn: () => api.post('/payouts/settle', {
      vendorId: row.vendorId, period: period.type, date: period.start, includeOlder, reference, note,
    }),
    onSuccess: (d) => {
      notify({ type: 'success', message: t("Saved: paid {0} to {1}.", { 0: formatCurrencyStr(d.payout?.amount), 1: row.name }) });
      onDone();
    },
    onError: (err) => notify({ type: 'error', message: err?.data?.error || err.message }),
  });

  return (
    <Modal
      open
      title={t("Pay {0}", { 0: row.name })}
      subtitle={periodName(period)}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>{t("Cancel")}</button>
          <button type="button" className="btn primary" disabled={settle.isPending || amount <= 0} onClick={() => settle.mutate()}>
            {settle.isPending ? <span className="spinner" /> : <CheckCircle size={14} />} {t("I have paid")} {formatCurrency(amount)}
          </button>
        </>
      }
    >
      <div className="stack gap-md">
        <div className="invoice-totals" style={{ marginInlineStart: 0, width: '100%' }}>
          <div><span className="muted">{t("Sales")}</span><span>{formatCurrency(row.sales)}</span></div>
          {row.discount ? <div><span className="muted">{t("Store coupon discount")}</span><span>{formatCurrency(-row.discount)}</span></div> : null}
          <div><span className="muted">{t("Commission (")}{row.commissionRate}%)</span><span>{formatCurrency(-row.commission)}</span></div>
          {row.services ? <div><span className="muted">{t("Lavish services (delivery, packing)")}</span><span>{formatCurrency(-row.services)}</span></div> : null}
          {row.paid ? <div><span className="muted">{t("Already paid")}</span><span>{formatCurrency(-row.paid)}</span></div> : null}
          {includeOlder && row.olderDue ? <div><span className="muted">{t("Older unpaid sales")}</span><span>{formatCurrency(row.olderDue)}</span></div> : null}
          {row.refundsToTakeOff ? <div><span className="muted">{t("Refunds to customers (items paid before)")}</span><span>{formatCurrency(-row.refundsToTakeOff)}</span></div> : null}
          {row.held ? <div><span className="muted">{t("Held for open problems (paid later)")}</span><span>{formatCurrency(row.held)}</span></div> : null}
          <div className="grand"><span>{t("Pay now")}</span><span>{formatCurrency(amount)}</span></div>
        </div>
        {row.olderDue > 0 ? (
          <label className="row gap-sm small-text">
            <input type="checkbox" checked={includeOlder} onChange={(e) => setIncludeOlder(e.target.checked)} />
            {t("Also pay")} {formatCurrency(row.olderDue)} {t("from earlier periods")}
          </label>
        ) : null}
        <label className="label">
          {t("Transfer reference (optional)")}
          <input className="input" maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} placeholder={t("e.g. bank transfer number")} />
        </label>
        <label className="label">
          {t("Note (optional)")}
          <input className="input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <p className="muted xs">{t("This only records the payment in Lavish. Send the money from your bank first.")}</p>
      </div>
    </Modal>
  );
}

const orderStatusPill = (s) => (
  <span className={`pill ${s === 'paid_out' ? 'success' : s === 'held' ? 'info' : 'amber'}`}>
    {s === 'paid_out' ? t("Paid out") : s === 'held' ? t("Held (problem)") : s === 'part_paid' ? t("Part paid") : t("To pay")}
  </span>
);

function StatementOrders({ orders }) {
  return (
    <div className="data-table-wrap">
      <table className="data-table">
        <thead>
          <tr>
            <th>{t("Order")}</th><th>{t("Items")}</th><th className="num">{t("Sales")}</th><th className="num">{t("Discount")}</th>
            <th className="num">{t("Commission")}</th><th className="num">{t("Store gets")}</th><th>{t("Status")}</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((o) => (
            <tr key={o.orderId}>
              <td className="nowrap">
                <span className="mono font-bold">#{shortId(o.orderId)}</span>
                <div className="muted xs">{formatDateTime(o.date)}</div>
              </td>
              <td style={{ minWidth: 160 }}>
                {o.items.map((it) => (
                  <div key={it.id} className="small-text">{it.name || t("Removed product")} <span className="muted">× {it.quantity}</span></div>
                ))}
              </td>
              <td className="num">{formatCurrency(o.sales)}</td>
              <td className="num">{o.discount ? formatCurrency(-o.discount) : '—'}</td>
              <td className="num">{o.commission ? formatCurrency(-o.commission) : '—'}</td>
              <td className="num font-bold">{formatCurrency(o.net)}</td>
              <td>{orderStatusPill(o.status)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * A store's statement for the period, order by order, like a bank statement:
 * which orders make up the amount, the commission taken from each and what
 * is paid out or still to pay. Printable / savable as PDF, or CSV.
 */
function StatementDialog({ row, period, isAdmin, onClose, onPay }) {
  const api = useApiClient();
  const q = useQuery({
    queryKey: ['payout-statement-orders', api.base, row.vendorId, period.type, period.start],
    queryFn: () => api.get(`/payouts/statement/orders${buildQuery({ vendorId: isAdmin ? row.vendorId : undefined, period: period.type, date: period.start })}`),
  });
  const d = q.data;
  const tt = d?.totals || {};
  const owed = (tt.due || 0) + (tt.olderDue || 0) - (tt.refundsToTakeOff || 0);
  const label = periodName(period);

  const exportCsv = () => {
    const all = [...(d.orders || []), ...(d.olderOrders || [])];
    downloadCsv(`lavish-statement-${d.vendor.name}-${period.start}.csv`, [
      [t("Order"), t("Date"), t("Item"), t("Qty"), t("Sales (OMR)"), t("Store discount"), t("Commission %"), t("Commission"), t("Store gets"), t("Status")],
      ...all.flatMap((o) => o.items.map((it) => [
        shortId(o.orderId), formatDateTime(o.date), it.name || t("Removed product"), it.quantity, it.sales, it.discount, it.rate, it.commission, it.net,
        it.payoutId ? t("Paid out") : t("To pay"),
      ])),
      [],
      [t("Total"), '', '', tt.items, tt.sales, tt.discount, '', tt.commission, tt.net, ''],
      [t("Already paid"), '', '', '', '', '', '', '', tt.paid, ''],
      [t("Older unpaid"), '', '', '', '', '', '', '', tt.olderDue, ''],
      [t("To pay"), '', '', '', '', '', '', '', round3(owed), ''],
    ]);
  };

  return (
    <Modal
      open
      size="wide"
      title={t("Statement: {0}", { 0: row.name })}
      subtitle={label}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" disabled={!d} onClick={exportCsv}><Download size={14} /> {t("CSV")}</button>
          <button type="button" className="btn" disabled={!d} onClick={() => printStatement(d, { periodLabel: label })}><Printer size={14} /> {t("Print / PDF")}</button>
          {onPay ? (
            <button type="button" className="btn primary" onClick={onPay}><CheckCircle size={14} /> {t("Pay")} {formatCurrency(owed)}</button>
          ) : (
            <button type="button" className="btn primary" onClick={onClose}>{t("Done")}</button>
          )}
        </>
      }
    >
      {q.isLoading ? <SkeletonRows rows={4} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        <div className="stack gap-md">
          {d.orders.length ? <StatementOrders orders={d.orders} /> : (
            <EmptyState icon={Wallet} title={t("No paid orders in this period")} message={t("Orders count here once the customer has paid.")} compact />
          )}
          {d.olderOrders.length ? (
            <>
              <h4 style={{ margin: 0 }}>{t("Older orders not paid yet")}</h4>
              <StatementOrders orders={d.olderOrders} />
            </>
          ) : null}
          <div className="invoice-totals" style={{ marginInlineStart: 'auto', width: '100%', maxWidth: 360 }}>
            <div><span className="muted">{t("Sales")}</span><span>{formatCurrency(tt.sales)}</span></div>
            {tt.discount ? <div><span className="muted">{t("Store coupon discount")}</span><span>{formatCurrency(-tt.discount)}</span></div> : null}
            <div><span className="muted">{t("Lavish commission")} ({d.vendor.commissionRate}%)</span><span>{formatCurrency(-tt.commission)}</span></div>
            {tt.services ? <div><span className="muted">{t("Lavish services (delivery, packing)")}</span><span>{formatCurrency(-tt.services)}</span></div> : null}
            {tt.refunds ? <div><span className="muted">{t("Refunds to customers")}</span><span>{formatCurrency(-tt.refunds)}</span></div> : null}
            <div><span className="muted">{t("Store gets")}</span><span>{formatCurrency(tt.net)}</span></div>
            {tt.paid ? <div><span className="muted">{t("Already paid")}</span><span>{formatCurrency(-tt.paid)}</span></div> : null}
            {tt.olderDue ? <div><span className="muted">{t("Older unpaid sales")}</span><span>{formatCurrency(tt.olderDue)}</span></div> : null}
            {tt.refundsToTakeOff ? <div><span className="muted">{t("Refunds to customers (items paid before)")}</span><span>{formatCurrency(-tt.refundsToTakeOff)}</span></div> : null}
            {tt.held ? <div><span className="muted">{t("Held for open problems (paid later)")}</span><span>{formatCurrency(tt.held)}</span></div> : null}
            <div className="grand"><span>{t("To pay")}</span><span>{formatCurrency(owed)}</span></div>
          </div>
        </div>
      )}
    </Modal>
  );
}

const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

function PayoutLines({ payout, onClose }) {
  const api = useApiClient();
  const q = useQuery({
    queryKey: ['payout-lines', api.base, payout.id],
    queryFn: () => api.get(`/payouts/${payout.id}/lines`),
  });
  const lines = q.data?.lines || [];
  return (
    <Modal open size="wide" title={t("Payout #{0}", { 0: shortId(payout.id) })} subtitle={`${formatCurrencyStr(payout.amount)} · ${periodName({ type: payout.period_type, start: payout.period_start, end: payout.period_end })}`} onClose={onClose}
      footer={<button type="button" className="btn primary" onClick={onClose}>{t("Done")}</button>}>
      {q.isLoading ? <SkeletonRows rows={3} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !lines.length ? (
        <EmptyState icon={Wallet} title={t("No sales linked")} message={t("This payout was undone, so its sales are waiting to be paid again.")} compact />
      ) : (
        <div className="data-table-wrap">
          <table className="data-table">
            <thead><tr><th>{t("Order")}</th><th>{t("Item")}</th><th className="num">{t("Qty")}</th><th className="num">{t("Sales")}</th><th className="num">{t("Commission")}</th><th className="num">{t("Store gets")}</th><th>{t("Paid by customer")}</th></tr></thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.id}>
                  <td className="mono">#{shortId(l.orderId)}</td>
                  <td className="truncate">{l.productName || t("Removed product")}</td>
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
      {payout.note ? <p className="muted small-text mt-sm">{t("Note:")} {payout.note}</p> : null}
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
      notify({ type: 'success', message: t("Payment recorded.") });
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
        <button type="button" className="btn small ghost" onClick={() => setOpen(true)}><Plus size={14} /> {t("Record another payment (not linked to sales)")}</button>
      </div>
    );
  }
  return (
    <div className="card">
      <div className="card-head"><div><p className="eyebrow">{t("Other payment")}</p><h3>{t("Bonus or correction")}</h3></div></div>
      <form className="form" onSubmit={(e) => { e.preventDefault(); if (valid) create.mutate(); }}>
        <div className="grid three">
          <label className="label">
            {t("Store")}
            <select className="input" value={form.vendorId} onChange={(e) => setForm((f) => ({ ...f, vendorId: e.target.value }))}>
              <option value="">{t("Choose a store")}</option>
              {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          </label>
          <label className="label">
            {t("Amount")}
            <div className="input-group">
              <span className="input-addon">{t("OMR")}</span>
              <input className="input" type="number" min="0" step="0.001" value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} />
            </div>
          </label>
          <label className="label">
            {t("Status")}
            <select className="input" value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}>
              <option value="paid">{t("Paid (already sent)")}</option>
              <option value="pending">{t("Pending (not sent yet)")}</option>
            </select>
          </label>
        </div>
        <div className="row gap-sm">
          <button className="btn primary" type="submit" disabled={create.isPending || !valid}>
            {create.isPending ? <span className="spinner" /> : <Plus size={14} />} {t("Record payment")}
          </button>
          <button className="btn" type="button" onClick={() => setOpen(false)}>{t("Cancel")}</button>
        </div>
      </form>
    </div>
  );
}

/**
 * Admin: when Lavish reminds you (and each store) about payouts. After each
 * finished week or month, you get "Pay store X amount Y" and every store gets
 * "You will receive Y" with its sales, the Lavish commission and the net.
 */
function PayoutReminders({ period, date, label }) {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const settings = useQuery({ queryKey: ['notification-settings', api.base], queryFn: () => api.get('/notifications/settings') });
  const save = useMutation({
    mutationFn: (value) => api.put('/notifications/settings', { payoutReminders: value }),
    onSuccess: () => {
      notify({ type: 'success', message: t("Reminder schedule saved.") });
      qc.invalidateQueries({ queryKey: ['notification-settings'] });
    },
    onError: (err) => notify({ type: 'error', message: err?.data?.error || err.message }),
  });
  const sendNow = useMutation({
    mutationFn: () => api.post('/notifications/payout-reminders', { period, date }),
    onSuccess: (d) => {
      notify({
        type: 'success',
        message: d.stores?.length
          ? t("Reminders sent for {0} store(s), {1} in total.", { 0: d.stores.length, 1: formatCurrencyStr(d.total) })
          : t("No store is waiting for money for that period, so nothing was sent."),
      });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      qc.invalidateQueries({ queryKey: ['notifications-count'] });
    },
    onError: (err) => notify({ type: 'error', message: err?.data?.error || err.message }),
  });
  const value = settings.data?.payoutReminders || 'week';
  return (
    <div className="card">
      <div className="card-head">
        <div>
          <p className="eyebrow row gap-xs"><BellRing size={13} /> {t("Payout reminders")}</p>
          <h3>{t("Tell me and the stores when money is due")}</h3>
        </div>
      </div>
      <div className="toolbar wrap">
        <Segmented
          ariaLabel={t("Reminder schedule")}
          value={value}
          onChange={(v) => save.mutate(v)}
          options={[
            { value: 'week', label: t("Every week") },
            { value: 'month', label: t("Every month") },
            { value: 'both', label: t("Both") },
            { value: 'off', label: t("Off") },
          ]}
        />
        <button type="button" className="btn small" disabled={sendNow.isPending || !date} onClick={() => sendNow.mutate()}>
          <Send size={14} /> {t("Send reminders now for {0}", { 0: label || '…' })}
        </button>
      </div>
      <p className="muted xs mt-xs">
        {t("Weeks end on Sunday night and months on the last day (Oman time). You get a notification and an email for each store to pay; each store gets its sales, the Lavish commission and what it will receive.")}
        {settings.data && !settings.data.emailEnabled ? ` ${t("Emails are off on the server right now (no email key), so only dashboard notifications are sent.")}` : ''}
      </p>
    </div>
  );
}
