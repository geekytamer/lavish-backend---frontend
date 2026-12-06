import { useQuery } from '@tanstack/react-query';
import { FileText, Mail, MapPin, Phone, Printer, Split } from 'lucide-react';
import { useApiClient } from '../lib/api.js';
import { Modal } from './Modal.jsx';
import { StatusPill } from './StatusPill.jsx';
import { formatCurrency, formatDateTime, shortId } from '../lib/formatters.jsx';
import { invoiceNumber, invoiceTotals, paymentLabel, printInvoice } from '../lib/invoice.js';
import { telHref } from '../lib/validation.js';

/** Order / invoice detail modal shared by the Orders and Invoices pages. */
export function OrderDetails({ order, onClose, isAdmin, mode = 'order', footerExtra, storeName }) {
  if (!order) return null;
  const { lines, total } = invoiceTotals(order, isAdmin);
  const asInvoice = mode === 'invoice';
  return (
    <Modal
      open
      size="wide"
      title={asInvoice ? invoiceNumber(order.id) : `Order #${shortId(order.id)}`}
      subtitle={`${formatDateTime(order.created_at)} · ${order.id}`}
      onClose={onClose}
      footer={
        <>
          {footerExtra}
          <button type="button" className="btn" onClick={() => printInvoice(order, { isAdmin, storeName })}>
            <Printer size={15} /> Print / save PDF
          </button>
          <button type="button" className="btn primary" onClick={onClose}>Done</button>
        </>
      }
    >
      <div className="invoice">
        <div className="invoice-head">
          <div className="row gap-sm wrap">
            <StatusPill value={order.status} />
            <StatusPill value={order.payment_status} label={paymentLabel(order.payment_status)} />
            {order.coupon_code ? <span className="pill brand">Coupon {order.coupon_code}</span> : null}
          </div>
          {asInvoice ? null : (
            <span className="muted xs row gap-xs"><FileText size={13} /> Invoice {invoiceNumber(order.id)}</span>
          )}
        </div>

        <div className="grid two">
          <div className="card subtle">
            <p className="eyebrow">Customer</p>
            <div className="contact-list mt-sm">
              {order.customer_email ? (
                <a className="row gap-sm small-text break" href={`mailto:${order.customer_email}`}><Mail size={14} /> {order.customer_email}</a>
              ) : null}
              {order.customer_phone ? (
                <a className="row gap-sm small-text" href={telHref(order.customer_phone)}><Phone size={14} /> {order.customer_phone}</a>
              ) : null}
              {!order.customer_email && !order.customer_phone ? <span className="muted small-text">No contact details on this order.</span> : null}
            </div>
          </div>
          <div className="card subtle">
            <p className="eyebrow">Ship to</p>
            <p className="row gap-sm small-text mt-sm break" style={{ alignItems: 'flex-start' }}>
              <MapPin size={14} style={{ flex: '0 0 auto', marginTop: 3 }} />
              {order.shipping_address || 'No address on this order.'}
            </p>
            {order.shipping_option ? <p className="muted xs mt-xs">Delivery: {order.shipping_option}</p> : null}
          </div>
        </div>

        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Item</th>
                {isAdmin ? <th>Merchant</th> : null}
                <th>Options</th>
                <th className="num">Qty</th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {(order.items || []).map((it, i) => (
                <tr key={it.id || i}>
                  <td className="font-bold">{it.product_name}</td>
                  {isAdmin ? <td className="truncate">{it.vendor_name}</td> : null}
                  <td className="muted">{[it.color, it.size].filter(Boolean).join(' / ') || '—'}</td>
                  <td className="num">{it.quantity}</td>
                  <td className="num">{formatCurrency(it.line_total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="invoice-totals">
          {lines.map(([label, value]) => (
            <div key={label}><span className="muted">{label}</span><span>{formatCurrency(value)}</span></div>
          ))}
          <div className="grand"><span>{isAdmin ? 'Total charged' : 'Your total'}</span><span>{formatCurrency(total)}</span></div>
          {!isAdmin ? <p className="muted xs">Your items only. Shipping, tax and discounts are handled by Lavish.</p> : null}
        </div>

        <MoneySplit orderId={order.id} isAdmin={isAdmin} paid={order.payment_status === 'paid'} />
      </div>
    </Modal>
  );
}

const payoutLabel = {
  not_paid_yet: ['Customer has not paid', 'amber'],
  to_pay: ['To pay', 'info'],
  paid_out: ['Paid to store', 'success'],
};

/**
 * Who gets what from this order. Admin: every store's share and what Lavish
 * keeps. Store: only its own share after commission.
 */
function MoneySplit({ orderId, isAdmin, paid }) {
  const api = useApiClient();
  const q = useQuery({
    queryKey: ['order-split', api.base, orderId],
    queryFn: () => api.get(`/orders/${orderId}`).then((d) => d.order?.split || null),
  });
  const split = q.data;
  if (q.isLoading || !split || !split.vendors?.length) return null;
  return (
    <div className="card subtle">
      <div className="card-head">
        <div>
          <p className="eyebrow row gap-xs"><Split size={13} /> Money split</p>
          <h3>{isAdmin ? (split.vendors.length > 1 ? `${split.vendors.length} stores in this order` : 'Store share') : 'Your share'}</h3>
        </div>
      </div>
      <div className="data-table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              {isAdmin ? <th>Store</th> : null}
              <th className="num">Sales</th>
              <th className="num">Store discount</th>
              <th className="num">Commission</th>
              <th className="num">{isAdmin ? 'Store gets' : 'You get'}</th>
              <th>Payout</th>
            </tr>
          </thead>
          <tbody>
            {split.vendors.map((v) => {
              const [label, tone] = payoutLabel[v.payoutStatus] || [v.payoutStatus, 'info'];
              return (
                <tr key={v.vendorId}>
                  {isAdmin ? <td className="font-bold truncate">{v.name}</td> : null}
                  <td className="num">{formatCurrency(v.sales)}</td>
                  <td className="num">{v.discount ? formatCurrency(-v.discount) : '—'}</td>
                  <td className="num">{formatCurrency(-v.commission)} <span className="muted xs">({v.commissionRate}%)</span></td>
                  <td className="num font-bold">{formatCurrency(v.net)}</td>
                  <td><span className={`pill ${tone}`}>{label}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {isAdmin && split.lavish ? (
        <div className="invoice-totals">
          <div><span className="muted">Stores get</span><span>{formatCurrency(split.storesGet)}</span></div>
          <div><span className="muted">Lavish commission</span><span>{formatCurrency(split.lavish.commission)}</span></div>
          <div><span className="muted">Delivery fee</span><span>{formatCurrency(split.lavish.shipping)}</span></div>
          <div><span className="muted">Tax</span><span>{formatCurrency(split.lavish.tax)}</span></div>
          {split.lavish.discount ? <div><span className="muted">Lavish-wide discount</span><span>{formatCurrency(-split.lavish.discount)}</span></div> : null}
          <div className="grand"><span>Lavish keeps</span><span>{formatCurrency(split.lavish.keeps)}</span></div>
          {!paid ? <p className="muted xs">Nothing is owed until the customer has paid.</p> : null}
        </div>
      ) : null}
    </div>
  );
}
