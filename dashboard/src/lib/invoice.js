import { llMarkSvg } from './llMark.js';
import { measurementsText } from './tailoring.js';
import { formatCurrencyStr, formatDateTime, shortId } from './formatters.jsx';
import { getLang, isRTL, t } from '../i18n/index.js';

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const invoiceNumber = (orderId) => `INV-${shortId(orderId)}`;

export const paymentLabel = (s) => {
  const v = String(s || '').toLowerCase();
  if (v === 'paid') return t("Paid");
  if (v === 'failed' || v === 'cancelled') return t("Failed");
  return t("Awaiting payment");
};

/**
 * Totals shown on an invoice, using only stored values. A merchant's invoice
 * covers their own items; the platform invoice shows the full order with
 * discount, tax and shipping exactly as charged.
 */
export function invoiceTotals(order, isAdmin) {
  const itemsTotal = order.itemsTotal ?? (order.items || []).reduce((s, it) => s + (Number(it.line_total) || 0), 0);
  if (!isAdmin) {
    // A store's part: its items, plus its own delivery fee and tax when it has them.
    const lines = [[t("Items"), itemsTotal]];
    if (Number(order.ownDeliveryFee)) lines.push([t("Delivery fee"), Number(order.ownDeliveryFee)]);
    if (Number(order.ownTax)) lines.push([t("Tax"), Number(order.ownTax)]);
    return { lines, total: order.amount ?? itemsTotal };
  }
  const lines = [[t("Subtotal"), itemsTotal]];
  if (Number(order.discount_amount)) lines.push([t('Discount') + (order.coupon_code ? ` (${order.coupon_code})` : ''), -Number(order.discount_amount)]);
  if (Number(order.tax_amount)) lines.push([t("Tax"), Number(order.tax_amount)]);
  if (order.shipping_fee != null) lines.push([t("Delivery"), Number(order.shipping_fee) || 0]);
  if (Number(order.gift_fee)) lines.push([t("Gift service"), Number(order.gift_fee)]);
  return { lines, total: Number(order.total) || 0 };
}

/** Opens a print-ready invoice; the browser's print dialog can save it as PDF. */
export function printInvoice(order, { isAdmin, storeName } = {}) {
  const win = window.open('', '_blank');
  if (!win) return false;
  const { lines, total } = invoiceTotals(order, isAdmin);
  const rows = (order.items || [])
    .map(
      (it) => `<tr>
        <td>${esc(it.product_name)}${[it.color, it.size].filter(Boolean).length ? `<div class="muted">${esc([it.color, it.size].filter(Boolean).join(' / '))}</div>` : ''}${it.note ? `<div class="muted">${esc(t('Customer note:'))} “${esc(it.note)}”</div>` : ''}${Array.isArray(it.measurements) && it.measurements.length ? `<div class="muted">${esc(t('Tailoring'))}: ${esc(measurementsText(it.measurements))}</div>` : ''}</td>
        <td class="num">${esc(it.quantity)}</td>
        <td class="num">${esc(formatCurrencyStr(it.line_total))}</td>
      </tr>`,
    )
    .join('');
  const totalRows = lines
    .map(([label, value]) => `<tr><td colspan="2">${esc(label)}</td><td class="num">${esc(formatCurrencyStr(value))}</td></tr>`)
    .join('');
  win.document.write(`<!doctype html><html lang="${getLang()}" dir="${isRTL() ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>${esc(invoiceNumber(order.id))}</title>
<style>
  body{font-family:'IBM Plex Sans Arabic',-apple-system,'Segoe UI',Roboto,sans-serif;color:#14141a;margin:0;padding:40px;font-size:14px}
  .head{display:flex;justify-content:space-between;gap:24px;border-bottom:2px solid #14141a;padding-bottom:18px;margin-bottom:24px}
  .brand{font-size:22px;font-weight:800;letter-spacing:-.02em}.brand span{color:#9255c8}
  h2{margin:0 0 4px;font-size:20px}.muted{color:#6b6b78;font-size:12px}
  .grid{display:flex;gap:40px;margin-bottom:24px;flex-wrap:wrap}.grid div{min-width:180px}
  .label{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:#6b6b78;margin-bottom:4px}
  table{width:100%;border-collapse:collapse}th{text-align:start;font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#6b6b78;border-bottom:1px solid #ddd;padding:8px 0}
  td{padding:10px 0;border-bottom:1px solid #eee;vertical-align:top;word-break:break-word}.num{text-align:end;white-space:nowrap}
  tfoot td{border:none;padding:4px 0}tfoot tr.grand td{font-weight:800;font-size:16px;border-top:2px solid #14141a;padding-top:10px}
  .status{display:inline-block;padding:2px 10px;border-radius:99px;font-size:12px;font-weight:700;background:#f1f1f4}
  .paid{background:#ecfdf3;color:#166534}.foot{margin-top:40px;color:#6b6b78;font-size:12px}
  @media print{body{padding:0}}
</style></head><body>
<div class="head"><div><div class="brand">${llMarkSvg(30)} Lavish <span>Look</span></div><div class="muted">${esc(storeName || 'lavishlook.app')}</div></div>
<div style="text-align:end"><h2>${t('Invoice')}</h2><div class="muted" style="font-size:11px">${t('No.')} ${esc(invoiceNumber(order.id))} · ${t('Order no.')} ${esc(shortId(order.id))}</div>
<div class="muted">${esc(formatDateTime(order.created_at))}</div><div style="margin-top:6px"><span class="status ${order.payment_status === 'paid' ? 'paid' : ''}">${esc(paymentLabel(order.payment_status))}</span></div></div></div>
<div class="grid"><div><div class="label">${t('Bill to')}</div>${esc(order.customer_email || '—')}<br>${esc(order.customer_phone || '')}</div>
<div><div class="label">${t('Ship to')}</div>${esc(order.shipping_address || '—')}</div></div>
<table><thead><tr><th>${t('Item')}</th><th class="num">${t('Qty')}</th><th class="num">${t('Amount')}</th></tr></thead><tbody>${rows}</tbody>
<tfoot>${totalRows}<tr class="grand"><td colspan="2">${t('Total')}</td><td class="num">${esc(formatCurrencyStr(total))}</td></tr></tfoot></table>
<div class="foot">${t('Thank you for shopping with Lavish Look.')}</div>
</body></html>`);
  win.document.close();
  openPrintDialog(win);
  return true;
}

// Opens the print dialog from here (no script inside the printed page, which
// the dashboard's security policy would block).
function openPrintDialog(win) {
  const go = () => { try { win.focus(); win.print(); } catch { /* window closed */ } };
  if (win.document.readyState === 'complete') setTimeout(go, 250);
  else win.addEventListener('load', go, { once: true });
}

// Spreadsheet apps run cells that start with = + - @ as formulas. Text typed
// by customers or stores (addresses, names) is kept as plain text.
const csvCell = (v) => {
  const s = String(v ?? '');
  return /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
};

/** CSV export of the visible invoices. */
export function downloadCsv(filename, rows) {
  const csv = rows
    .map((r) => r.map((v) => `"${csvCell(v).replace(/"/g, '""')}"`).join(','))
    .join('\n');
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const statementStatus = (s) => (s === 'paid_out' ? t("Paid out") : s === 'part_paid' ? t("Part paid") : t("To pay"));

/**
 * Opens a print-ready payout statement for one store (like a bank statement):
 * each order with its items, sales, discount, commission and what the store
 * gets. The browser's print dialog can save it as PDF.
 */
export function printStatement(data, { periodLabel } = {}) {
  const win = window.open('', '_blank');
  if (!win) return false;
  const money = (v) => esc(formatCurrencyStr(v));
  const orderRows = (orders) => orders.map((o) => `
    <tr class="order"><td><strong>#${esc(shortId(o.orderId))}</strong><div class="muted">${esc(formatDateTime(o.date))}</div></td>
      <td>${o.items.map((it) => `${esc(it.name || t('Removed product'))} × ${esc(it.quantity)}`).join('<br>')}</td>
      <td class="num">${money(o.sales)}</td><td class="num">${o.discount ? money(-o.discount) : '—'}</td>
      <td class="num">${o.commission ? money(-o.commission) : '—'}</td><td class="num"><strong>${money(o.net)}</strong></td>
      <td><span class="status ${o.status === 'paid_out' ? 'paid' : ''}">${esc(statementStatus(o.status))}</span></td></tr>`).join('');
  const tt = data.totals || {};
  const head = `<tr><th>${t('Order')}</th><th>${t('Items')}</th><th class="num">${t('Sales')}</th><th class="num">${t('Discount')}</th><th class="num">${t('Commission')}</th><th class="num">${t('Store gets')}</th><th>${t('Status')}</th></tr>`;
  win.document.write(`<!doctype html><html lang="${getLang()}" dir="${isRTL() ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>${esc(t('Statement'))} · ${esc(data.vendor?.name)}</title>
<style>
  body{font-family:'IBM Plex Sans Arabic',-apple-system,'Segoe UI',Roboto,sans-serif;color:#14141a;margin:0;padding:40px;font-size:13px}
  .head{display:flex;justify-content:space-between;gap:24px;border-bottom:2px solid #14141a;padding-bottom:18px;margin-bottom:20px}
  .brand{font-size:22px;font-weight:800}.brand span{color:#9255c8}h2{margin:0 0 4px;font-size:20px}h3{margin:24px 0 8px;font-size:15px}
  .muted{color:#6b6b78;font-size:11px}
  table{width:100%;border-collapse:collapse}th{text-align:start;font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:#6b6b78;border-bottom:1px solid #ddd;padding:6px 4px}
  td{padding:8px 4px;border-bottom:1px solid #eee;vertical-align:top}.num{text-align:end;white-space:nowrap}
  .status{display:inline-block;padding:2px 8px;border-radius:99px;font-size:11px;font-weight:700;background:#fff4e5;color:#92400e}.paid{background:#ecfdf3;color:#166534}
  .sum{margin-top:24px;margin-inline-start:auto;width:320px}.sum div{display:flex;justify-content:space-between;padding:4px 0}
  .sum .grand{font-weight:800;font-size:16px;border-top:2px solid #14141a;padding-top:8px;margin-top:4px}
  @media print{body{padding:0}}
</style></head><body>
<div class="head"><div><div class="brand">${llMarkSvg(30)} Lavish <span>Look</span></div><div class="muted">lavishlook.app</div></div>
<div style="text-align:end"><h2>${t('Payout statement')}</h2><div><strong>${esc(data.vendor?.name)}</strong></div><div class="muted">${esc(periodLabel || '')}</div>
<div class="muted">${t('Commission')}: ${esc(data.vendor?.commissionRate)}%</div></div></div>
<table><thead>${head}</thead><tbody>${orderRows(data.orders || []) || `<tr><td colspan="7" class="muted">${t('No paid orders in this period.')}</td></tr>`}</tbody></table>
${(data.olderOrders || []).length ? `<h3>${t('Older orders not paid yet')}</h3><table><thead>${head}</thead><tbody>${orderRows(data.olderOrders)}</tbody></table>` : ''}
<div class="sum">
  <div><span>${t('Sales')}</span><span>${money(tt.sales)}</span></div>
  ${tt.discount ? `<div><span>${t('Store coupon discount')}</span><span>${money(-tt.discount)}</span></div>` : ''}
  <div><span>${t('Lavish commission')}</span><span>${money(-tt.commission)}</span></div>
  <div><span>${t('Store gets')}</span><span>${money(tt.net)}</span></div>
  ${tt.paid ? `<div><span>${t('Already paid')}</span><span>${money(-tt.paid)}</span></div>` : ''}
  ${tt.olderDue ? `<div><span>${t('Older unpaid')}</span><span>${money(tt.olderDue)}</span></div>` : ''}
  <div class="grand"><span>${t('To pay')}</span><span>${money((tt.due || 0) + (tt.olderDue || 0))}</span></div>
</div>
</body></html>`);
  win.document.close();
  openPrintDialog(win);
  return true;
}
