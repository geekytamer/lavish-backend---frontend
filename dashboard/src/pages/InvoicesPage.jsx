import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, Download, Eye, FileText, Printer, Search, Wallet } from 'lucide-react';
import { useApiClient } from '../lib/api.js';
import { useApp } from '../context/app-context.js';
import { useOrders } from '../hooks/useOrders.js';
import { formatCurrency, formatDate, toDate } from '../lib/formatters.jsx';
import { downloadCsv, invoiceNumber, paymentLabel, printInvoice } from '../lib/invoice.js';
import { StatCard } from '../components/StatCard.jsx';
import { StatusPill } from '../components/StatusPill.jsx';
import { SearchBox, Segmented } from '../components/Segmented.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/States.jsx';
import { OrderDetails } from '../components/OrderDetails.jsx';
import { t } from '../i18n/index.js';

const isPaid = (o) => o.payment_status === 'paid';
const isFailed = (o) => ['failed', 'cancelled'].includes(o.payment_status);

/**
 * Every order has an invoice. Amounts are the stored order values (admin) or
 * the merchant's own item totals (vendor); nothing is recalculated here.
 */
export function InvoicesPage() {
  const api = useApiClient();
  const { isAdmin, vendorId } = useApp();
  const orders = useOrders();
  const store = useQuery({
    queryKey: ['vendor-profile', api.base, vendorId],
    queryFn: () => api.get(`/vendors/${vendorId}/profile`),
    enabled: !isAdmin && Boolean(vendorId),
  });
  const storeName = store.data?.vendor?.name;

  const [tab, setTab] = useState('all');
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sort, setSort] = useState('newest');
  const [openId, setOpenId] = useState(null);

  const list = orders.data;
  const summary = useMemo(() => {
    const paid = list.filter(isPaid);
    const open = list.filter((o) => !isPaid(o) && !isFailed(o));
    const sum = (arr) => arr.reduce((s, o) => s + o.amount, 0);
    return { paid: paid.length, paidAmount: sum(paid), open: open.length, openAmount: sum(open), failed: list.filter(isFailed).length };
  }, [list]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const fromDate = from ? new Date(`${from}T00:00:00`) : null;
    const toEnd = to ? new Date(`${to}T23:59:59`) : null;
    const out = list.filter((o) => {
      if (tab === 'paid' && !isPaid(o)) return false;
      if (tab === 'open' && (isPaid(o) || isFailed(o))) return false;
      if (tab === 'failed' && !isFailed(o)) return false;
      const d = toDate(o.created_at);
      if (fromDate && (!d || d < fromDate)) return false;
      if (toEnd && (!d || d > toEnd)) return false;
      if (!q) return true;
      return [invoiceNumber(o.id), o.id, o.customer_email, o.customer_phone].some((v) => String(v || '').toLowerCase().includes(q));
    });
    const byDate = (o) => toDate(o.created_at)?.getTime() || 0;
    const sorters = {
      newest: (a, b) => byDate(b) - byDate(a),
      oldest: (a, b) => byDate(a) - byDate(b),
      high: (a, b) => b.amount - a.amount,
      low: (a, b) => a.amount - b.amount,
    };
    return [...out].sort(sorters[sort]);
  }, [list, tab, search, from, to, sort]);

  const exportCsv = () => {
    downloadCsv(`lavish-invoices-${new Date().toISOString().slice(0, 10)}.csv`, [
      [t("Invoice"), t("Order ID"), t("Date"), t("Customer email"), t("Customer phone"), t("Items"), t("Amount (OMR)"), t("Payment"), t("Order status")],
      ...filtered.map((o) => [
        invoiceNumber(o.id),
        o.id,
        o.created_at,
        o.customer_email,
        o.customer_phone,
        o.itemCount,
        o.amount.toFixed(3),
        paymentLabel(o.payment_status),
        o.status,
      ]),
    ]);
  };

  const open = list.find((o) => o.id === openId);

  return (
    <div className="stack gap-lg">
      <div className="cards-4 grid">
        <StatCard label={t("Invoices")} value={list.length} icon={FileText} loading={orders.isLoading} onClick={() => setTab('all')} />
        <StatCard label={t("Paid")} value={formatCurrency(summary.paidAmount)} hint={t("{0} invoices", { 0: summary.paid })} icon={CheckCircle2} tone="success" loading={orders.isLoading} onClick={() => setTab('paid')} />
        <StatCard label={t("Awaiting payment")} value={formatCurrency(summary.openAmount)} hint={t("{0} invoices", { 0: summary.open })} icon={Wallet} tone="amber" loading={orders.isLoading} onClick={() => setTab('open')} />
        <StatCard label={t("Failed or cancelled")} value={summary.failed} icon={AlertCircle} tone={summary.failed ? 'danger' : 'neutral'} loading={orders.isLoading} onClick={() => setTab('failed')} />
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">{t("Invoices")}</p>
            <h3>{filtered.length === list.length ? t("{0} invoices", { 0: list.length }) : t("{0} of {1} invoices", { 0: filtered.length, 1: list.length })}</h3>
          </div>
          <button type="button" className="btn small" onClick={exportCsv} disabled={!filtered.length}>
            <Download size={14} /> {t("Export CSV")}
          </button>
        </div>

        <div className="stack gap-md" style={{ marginBottom: 16 }}>
          <Segmented
            ariaLabel={t("Payment status")}
            value={tab}
            onChange={setTab}
            options={[
              { value: 'all', label: t("All"), count: list.length },
              { value: 'paid', label: t("Paid"), count: summary.paid },
              { value: 'open', label: t("Awaiting payment"), count: summary.open },
              { value: 'failed', label: t("Failed"), count: summary.failed },
            ]}
          />
          <div className="toolbar">
            <SearchBox value={search} onChange={setSearch} placeholder={t("Invoice no., order, email or phone")} icon={Search} />
            <label className="row gap-xs muted xs">{t("From")} <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label className="row gap-xs muted xs">{t("To")} <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            <select className="input" value={sort} onChange={(e) => setSort(e.target.value)} aria-label={t("Sort")}>
              <option value="newest">{t("Newest first")}</option>
              <option value="oldest">{t("Oldest first")}</option>
              <option value="high">{t("Highest amount")}</option>
              <option value="low">{t("Lowest amount")}</option>
            </select>
          </div>
        </div>

        {orders.isLoading ? (
          <SkeletonRows rows={6} />
        ) : orders.isError ? (
          <ErrorState error={orders.error} onRetry={() => orders.refetch()} />
        ) : !list.length ? (
          <EmptyState icon={FileText} title={t("No invoices yet")} message={t("An invoice is created for every order. They appear here after the first sale.")} />
        ) : !filtered.length ? (
          <EmptyState icon={Search} title={t("No matching invoices")} message={t("Try a different search, status or date range.")} compact />
        ) : (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t("Invoice")}</th>
                  <th>{t("Date")}</th>
                  <th>{t("Billed to")}</th>
                  <th className="num">{t("Amount")}</th>
                  <th>{t("Payment")}</th>
                  <th className="actions" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((o) => (
                  <tr key={o.id} className="clickable" onClick={() => setOpenId(o.id)}>
                    <td>
                      <div className="mono font-bold nowrap">{invoiceNumber(o.id)}</div>
                      <div className="muted xs">{t(o.itemCount === 1 ? "{0} item" : "{0} items", { 0: o.itemCount })}</div>
                    </td>
                    <td className="nowrap">{formatDate(o.created_at)}</td>
                    <td><div className="truncate" style={{ maxWidth: 240 }}>{o.customer_email || '—'}</div></td>
                    <td className="num font-bold">{formatCurrency(o.amount)}</td>
                    <td><StatusPill value={isPaid(o) ? 'paid' : isFailed(o) ? 'failed' : 'pending'} label={paymentLabel(o.payment_status)} /></td>
                    <td className="actions" onClick={(e) => e.stopPropagation()}>
                      <div className="row gap-xs" style={{ justifyContent: 'flex-end' }}>
                        <button type="button" className="icon-btn" title={t("View")} aria-label={t("View {0}", { 0: invoiceNumber(o.id) })} onClick={() => setOpenId(o.id)}>
                          <Eye size={15} />
                        </button>
                        <button type="button" className="icon-btn" title={t("Print or save as PDF")} aria-label={t("Print {0}", { 0: invoiceNumber(o.id) })} onClick={() => printInvoice(o, { isAdmin, storeName })}>
                          <Printer size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {open ? <OrderDetails order={open} isAdmin={isAdmin} mode="invoice" storeName={storeName} onClose={() => setOpenId(null)} /> : null}
    </div>
  );
}
