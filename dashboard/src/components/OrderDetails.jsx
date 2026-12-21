import { useQuery } from '@tanstack/react-query';
import { measurementName } from '../lib/tailoring.js';
import { Link } from 'react-router-dom';
import { FileText, Gift, History, LifeBuoy, Mail, MapPin, Phone, Printer, Split, Store, Truck } from 'lucide-react';
import { stepLabel } from '../lib/orderSteps.js';
import { useApiClient } from '../lib/api.js';
import { Modal } from './Modal.jsx';
import { StatusPill } from './StatusPill.jsx';
import { formatCurrency, formatDateTime, shortId } from '../lib/formatters.jsx';
import { invoiceNumber, invoiceTotals, paymentLabel, printInvoice } from '../lib/invoice.js';
import { telHref } from '../lib/validation.js';
import { t } from '../i18n/index.js';
import { DeliveryPanel } from './DeliveryPanel.jsx';

// 1.35.0: Lavish services on this order (any store), from the order's fulfillment.
function lavishServices(order) {
  const f = order.fulfillment && typeof order.fulfillment === 'object' ? order.fulfillment : {};
  return [...new Set(Object.values(f).flatMap((x) => (x && Array.isArray(x.lavish) ? x.lavish : [])))];
}

/** Order / invoice detail modal shared by the Orders and Invoices pages. */
export function OrderDetails({ order, onClose, isAdmin, mode = 'order', footerExtra, storeName }) {
  if (!order) return null;
  const { lines, total } = invoiceTotals(order, isAdmin);
  const asInvoice = mode === 'invoice';
  return (
    <Modal
      open
      size="wide"
      // 1.35.0 (owner): the number is small information, never the title.
      title={asInvoice ? t("Invoice") : t("Order details")}
      subtitle={`${formatDateTime(order.created_at)} · ${asInvoice ? t("No. {0}", { 0: invoiceNumber(order.id) }) : t("No. {0}", { 0: shortId(order.id) })}`}
      onClose={onClose}
      footer={
        <>
          {footerExtra}
          <button type="button" className="btn" onClick={() => printInvoice(order, { isAdmin, storeName })}>
            <Printer size={15} /> {t("Print / save PDF")}
          </button>
          <button type="button" className="btn primary" onClick={onClose}>{t("Done")}</button>
        </>
      }
    >
      <div className="invoice">
        <div className="invoice-head">
          <div className="row gap-sm wrap">
            <StatusPill value={order.status} label={stepLabel(order.status)} />
            <StatusPill value={order.payment_status} label={paymentLabel(order.payment_status)} />
            {order.coupon_code ? <span className="pill brand">{t("Coupon")} {order.coupon_code}</span> : null}
            {order.gift ? <span className="pill brand row gap-xs"><Gift size={13} /> {t("Gift")}</span> : null}
            {lavishServices(order).includes('delivery') ? <span className="pill brand row gap-xs"><Truck size={13} /> {t("Lavish delivers")}</span> : null}
            {lavishServices(order).includes('packing') ? <span className="pill brand row gap-xs"><Gift size={13} /> {t("Lavish packs")}</span> : null}
          </div>
          {asInvoice ? null : (
            <span className="muted xs row gap-xs"><FileText size={13} /> {t("Invoice")} {invoiceNumber(order.id)}</span>
          )}
        </div>

        <div className="grid two">
          <div className="card subtle">
            <p className="eyebrow">{t("Customer")}</p>
            <div className="contact-list mt-sm">
              {order.customer_email ? (
                <a className="row gap-sm small-text break" href={`mailto:${order.customer_email}`}><Mail size={14} /> {order.customer_email}</a>
              ) : null}
              {order.customer_phone ? (
                <a className="row gap-sm small-text" href={telHref(order.customer_phone)}><Phone size={14} /> {order.customer_phone}</a>
              ) : null}
              {!order.customer_email && !order.customer_phone ? <span className="muted small-text">{t("No contact details on this order.")}</span> : null}
            </div>
          </div>
          <div className="card subtle">
            <p className="eyebrow">{t("Ship to")}</p>
            <p className="row gap-sm small-text mt-sm break" style={{ alignItems: 'flex-start' }}>
              <MapPin size={14} style={{ flex: '0 0 auto', marginTop: 3 }} />
              {order.gift?.waitingForAddress
                ? t("Waiting for the gift receiver to add the address.")
                : (order.shipping_address || t("No address on this order."))}
            </p>
            {order.delivery_lat != null && order.delivery_lng != null ? (
              <a
                className="btn small mt-sm"
                href={`https://www.google.com/maps?q=${Number(order.delivery_lat)},${Number(order.delivery_lng)}`}
                target="_blank"
                rel="noreferrer"
              >
                <MapPin size={14} /> {t("Open the spot on the map")}
              </a>
            ) : null}
            <FulfilmentList order={order} isAdmin={isAdmin} />
          </div>
        </div>

        {order.gift ? <GiftCard gift={order.gift} /> : null}

        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>{t("Item")}</th>
                {isAdmin ? <th>{t("Merchant")}</th> : null}
                <th>{t("Options")}</th>
                <th className="num">{t("Qty")}</th>
                <th className="num">{t("Amount")}</th>
              </tr>
            </thead>
            <tbody>
              {(order.items || []).map((it, i) => (
                <tr key={it.id || i}>
                  <td className="font-bold">
                    {it.product_name}
                    {it.note ? <div className="customer-note"><b>{t("Customer note:")}</b> {it.note}</div> : null}
                    {Array.isArray(it.measurements) && it.measurements.length ? (
                      <div className="measurements" aria-label={t("Tailoring")}>
                        {it.measurements.map((m) => (
                          <span key={m.key} style={{ display: 'contents' }}>
                            <span>{measurementName(m)}</span>
                            <b>{m.value} {t("cm")}</b>
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </td>
                  {isAdmin ? <td className="truncate">{it.vendor_name}</td> : null}
                  <td className="muted">{[it.color, it.size, Array.isArray(it.measurements) && it.measurements.length ? t("Tailoring") : null].filter(Boolean).join(' / ') || '—'}</td>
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
          <div className="grand"><span>{isAdmin ? t("Total charged") : t("Your total")}</span><span>{formatCurrency(total)}</span></div>
          {!isAdmin ? <p className="muted xs">{t("Your part of the order only. Discounts on the whole order are handled by Lavish Look.")}</p> : null}
        </div>

        {asInvoice ? null : <DeliveryPanel order={order} isAdmin={isAdmin} storeName={storeName} />}
        <OrderTimeline orderId={order.id} isAdmin={isAdmin} />
        <OrderProblems orderId={order.id} names={Object.fromEntries((order.items || []).map((it) => [String(it.id), it.product_name]))} />
        <MoneySplit orderId={order.id} isAdmin={isAdmin} paid={order.payment_status === 'paid'} />
      </div>
    </Modal>
  );
}

/** The full order from the API (split + step history), shared by both panels. */
function useFullOrder(orderId) {
  const api = useApiClient();
  return useQuery({
    queryKey: ['order-full', api.base, orderId],
    queryFn: () => api.get(`/orders/${orderId}`).then((d) => d.order || null),
  });
}

// 1.37.0: problems customers reported on this order's items.
const PROBLEM_WORDS = {
  open: t("Waiting for the store's answer"),
  answered: t("Waiting for the customer"),
  escalated: t("Lavish is deciding"),
  resolved: t("Closed"),
  withdrawn: t("Closed by the customer"),
};
function OrderProblems({ orderId, names }) {
  const q = useFullOrder(orderId);
  const items = (q.data?.items || []).filter((it) => it.problem);
  if (!items.length) return null;
  return (
    <div className="card subtle">
      <p className="eyebrow row gap-xs"><LifeBuoy size={13} /> {t("Problems reported")}</p>
      <ul className="stack gap-xs mt-sm" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {items.map((it) => (
          <li key={it.id} className="row gap-sm wrap" style={{ justifyContent: 'space-between' }}>
            <span className="font-bold">{names[String(it.id)] || t("Item")}</span>
            <span className="row gap-sm">
              <span className="muted xs">{PROBLEM_WORDS[it.problem.status]}</span>
              <Link className="btn small" to={`/problems?id=${encodeURIComponent(it.problem.id)}`}>{t("Open")}</Link>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Every step the order went through: who moved it, when, and their note. */
function OrderTimeline({ orderId, isAdmin }) {
  const q = useFullOrder(orderId);
  const steps = q.data?.timeline || [];
  const placed = q.data?.created_at;
  const paidAt = q.data?.paid_at;
  if (q.isLoading) return null;
  return (
    <div className="card subtle">
      <p className="eyebrow row gap-xs"><History size={13} /> {t("Order steps")}</p>
      <ol className="timeline mt-sm">
        {placed ? <li><strong>{t("Order placed")}</strong><span className="muted xs">{formatDateTime(placed)}</span></li> : null}
        {paidAt ? <li><strong>{t("Paid · New order")}</strong><span className="muted xs">{formatDateTime(paidAt)}</span></li> : null}
        {steps.map((s, i) => (
          <li key={`${s.at}-${i}`} className={s.status === 'cancelled' ? 'danger' : ''}>
            <strong>{stepLabel(s.status)}{isAdmin && s.vendorName ? ` · ${s.vendorName}` : ''}</strong>
            {s.note ? <span className="small-text">{s.note}</span> : null}
            <span className="muted xs">{formatDateTime(s.at)}</span>
          </li>
        ))}
      </ol>
      {!steps.length && paidAt ? <p className="muted xs mt-xs">{t("Not started yet. Use the button below to start preparing.")}</p> : null}
    </div>
  );
}

const payoutLabel = {
  not_paid_yet: [t("Customer has not paid"), 'amber'],
  to_pay: [t("To pay"), 'info'],
  paid_out: [t("Paid to store"), 'success'],
};

/**
 * Who gets what from this order. Admin: every store's share and what Lavish
 * keeps. Store: only its own share after commission.
 */
function MoneySplit({ orderId, isAdmin, paid }) {
  const q = useFullOrder(orderId);
  const split = q.data?.split;
  if (q.isLoading || !split || !split.vendors?.length) return null;
  const hasServices = split.vendors.some((v) => v.services);
  return (
    <div className="card subtle">
      <div className="card-head">
        <div>
          <p className="eyebrow row gap-xs"><Split size={13} /> {t("Money split")}</p>
          <h3>{isAdmin ? (split.vendors.length > 1 ? t("{0} stores in this order", { 0: split.vendors.length }) : t("Store share")) : t("Your share")}</h3>
        </div>
      </div>
      <div className="data-table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              {isAdmin ? <th>{t("Store")}</th> : null}
              <th className="num">{t("Sales")}</th>
              <th className="num">{t("Store discount")}</th>
              <th className="num">{t("Commission")}</th>
              <th className="num">{t("Delivery + tax")}</th>
              {hasServices ? <th className="num">{t("Lavish services")}</th> : null}
              <th className="num">{isAdmin ? t("Store gets") : t("You get")}</th>
              <th>{t("Payout")}</th>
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
                  <td className="num">{(v.delivery || 0) + (v.tax || 0) ? formatCurrency((v.delivery || 0) + (v.tax || 0)) : '—'}</td>
                  {hasServices ? <td className="num">{v.services ? formatCurrency(-v.services) : '—'}</td> : null}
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
          <div><span className="muted">{t("Stores get")}</span><span>{formatCurrency(split.storesGet)}</span></div>
          <div><span className="muted">{t("Lavish commission")}</span><span>{formatCurrency(split.lavish.commission)}</span></div>
          <div><span className="muted">{t("Delivery fee")}</span><span>{formatCurrency(split.lavish.shipping)}</span></div>
          <div><span className="muted">{t("Tax")}</span><span>{formatCurrency(split.lavish.tax)}</span></div>
          {split.lavish.services ? <div><span className="muted">{t("Lavish services")}</span><span>{formatCurrency(split.lavish.services)}</span></div> : null}
          {split.lavish.giftFee ? <div><span className="muted">{t("Gift service")}</span><span>{formatCurrency(split.lavish.giftFee)}</span></div> : null}
          {split.lavish.discount ? <div><span className="muted">{t("Lavish-wide discount")}</span><span>{formatCurrency(-split.lavish.discount)}</span></div> : null}
          <div className="grand"><span>{t("Lavish keeps")}</span><span>{formatCurrency(split.lavish.keeps)}</span></div>
          {!paid ? <p className="muted xs">{t("Nothing is owed until the customer has paid.")}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

/** Pickup or delivery for each store in the order. */
function FulfilmentList({ order, isAdmin }) {
  const stores = order.stores || [];
  if (!stores.length) return null;
  return (
    <div className="stack gap-xs mt-sm">
      {stores.map((s) => (
        <div key={s.vendorId} className="row gap-sm wrap small-text">
          {isAdmin && stores.length > 1 ? <span className="font-bold truncate">{s.name}</span> : null}
          <span className={`fulfil-chip ${s.mode === 'pickup' ? 'pickup' : ''}`}>
            {s.mode === 'pickup' ? <Store size={12} /> : <Truck size={12} />}
            {s.mode === 'pickup' ? t("Customer picks up") : t("Delivery")}
          </span>
          {s.mode === 'delivery' && s.deliveryFee ? <span className="muted xs">{t("Delivery fee")} {formatCurrency(s.deliveryFee)}</span> : null}
          {s.taxAmount ? <span className="muted xs">{t("Tax")} {formatCurrency(s.taxAmount)}</span> : null}
        </div>
      ))}
    </div>
  );
}

/** Gift orders: who receives it, the card message, and how to pack it. */
function GiftCard({ gift }) {
  return (
    <div className="card subtle mt-sm" style={{ borderInlineStart: '4px solid var(--brand, #9255C8)' }}>
      <p className="eyebrow row gap-xs"><Gift size={14} /> {t("This order is a gift")}</p>
      {gift.waitingForChoice ? (
        <p className="pill amber mt-sm">{t("Waiting for the receiver to choose size and colour. Don't prepare it yet: you'll get a notification.")}</p>
      ) : gift.recipientChooses ? (
        <p className="pill success mt-sm">{t("The receiver chose the size and colour (shown in the items).")}</p>
      ) : null}
      {gift.waitingForAddress ? (
        <p className="pill amber mt-sm">{t("Waiting for the receiver to add the delivery address. Don't send it yet: you'll get a notification.")}</p>
      ) : gift.recipientAddress ? (
        <p className="pill success mt-sm">{t("The receiver added the delivery address (under Ship to).")}</p>
      ) : null}
      <div className="contact-list mt-sm">
        <span className="small-text"><strong>{t("Deliver to:")}</strong> {gift.recipientName}</span>
        {gift.recipientPhone ? (
          <a className="row gap-sm small-text" href={telHref(gift.recipientPhone)}><Phone size={14} /> {gift.recipientPhone}</a>
        ) : null}
        {gift.senderName ? <span className="small-text"><strong>{t("From:")}</strong> {gift.senderName}</span> : null}
        {gift.anonymous ? <span className="small-text"><strong>{t("From:")}</strong> {t("Sent anonymously: don't say who it is from.")}</span> : null}
      </div>
      {gift.message ? (
        <>
          <p className="eyebrow mt-sm">{t("Card message")}</p>
          <p className="small-text break" style={{ whiteSpace: 'pre-wrap' }}>“{gift.message}”</p>
        </>
      ) : null}
      <p className="muted xs mt-sm">
        {gift.hidePrices
          ? t("Gift-wrap it, add the card message and do not put the invoice or any price in the package.")
          : t("Gift-wrap it and add the card message.")}
      </p>
    </div>
  );
}
