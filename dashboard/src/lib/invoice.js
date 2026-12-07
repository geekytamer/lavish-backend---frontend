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
  if (!isAdmin) return { lines: [[t("Items"), itemsTotal]], total: order.amount ?? itemsTotal };
  const lines = [[t("Subtotal"), itemsTotal]];
  if (Number(order.discount_amount)) lines.push([t('Discount') + (order.coupon_code ? ` (${order.coupon_code})` : ''), -Number(order.discount_amount)]);
  if (Number(order.tax_amount)) lines.push([t("Tax"), Number(order.tax_amount)]);
  if (order.shipping_fee != null) lines.push([t("Shipping"), Number(order.shipping_fee) || 0]);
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
        <td>${esc(it.product_name)}${[it.color, it.size].filter(Boolean).length ? `<div class="muted">${esc([it.color, it.size].filter(Boolean).join(' / '))}</div>` : ''}</td>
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
  .brand{font-size:22px;font-weight:800;letter-spacing:-.02em}.brand span{color:#fd3a69}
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
<div class="head"><div><div class="brand">Lavish<span>.</span></div><div class="muted">${esc(storeName || 'lavishlook.app')}</div></div>
<div style="text-align:end"><h2>${t('Invoice')}</h2><div>${esc(invoiceNumber(order.id))}</div><div class="muted">${t('Order')} ${esc(order.id)}</div>
<div class="muted">${esc(formatDateTime(order.created_at))}</div><div style="margin-top:6px"><span class="status ${order.payment_status === 'paid' ? 'paid' : ''}">${esc(paymentLabel(order.payment_status))}</span></div></div></div>
<div class="grid"><div><div class="label">${t('Bill to')}</div>${esc(order.customer_email || '—')}<br>${esc(order.customer_phone || '')}</div>
<div><div class="label">${t('Ship to')}</div>${esc(order.shipping_address || '—')}</div></div>
<table><thead><tr><th>${t('Item')}</th><th class="num">${t('Qty')}</th><th class="num">${t('Amount')}</th></tr></thead><tbody>${rows}</tbody>
<tfoot>${totalRows}<tr class="grand"><td colspan="2">${t('Total')}</td><td class="num">${esc(formatCurrencyStr(total))}</td></tr></tfoot></table>
<div class="foot">${t('Thank you for shopping with Lavish.')}</div>
<script>window.onload=function(){window.print()}</script></body></html>`);
  win.document.close();
  return true;
}

/** CSV export of the visible invoices. */
export function downloadCsv(filename, rows) {
  const csv = rows
    .map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))
    .join('\n');
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
