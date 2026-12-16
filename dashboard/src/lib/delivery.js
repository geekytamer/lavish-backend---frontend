// Delivery tracking (dashboard 1.34.0): words, links and the printed slip.
import { t, getLang } from '../i18n/index.js';
import { shortId } from './formatters.jsx';

export const DELIVERY_STEPS = ['ready', 'picked_up', 'on_the_way', 'delivered'];
export const STORE_STEPS = ['ready', 'picked_up', 'on_the_way', 'delivered', 'failed', 'returned'];
export const REASONS = ['no_answer', 'wrong_address', 'another_day', 'other'];

export const deliveryLabel = (step) => ({
  ready: t("Ready"),
  picked_up: t("Picked up"),
  on_the_way: t("On the way"),
  delivered: t("Delivered"),
  failed: t("Couldn't deliver"),
  returned: t("Returned to store"),
  cancelled: t("Delivery stopped"),
}[step] || step);

export const reasonLabel = (r) => ({
  no_answer: t("No answer on the phone"),
  wrong_address: t("Wrong or unclear address"),
  another_day: t("Customer asked for another day"),
  other: t("Other reason"),
}[String(r || '').split(':')[0]] || r);

export const deliveryTone = (s) => (s.late ? 'danger'
  : s.status === 'delivered' ? 'success'
    : s.status === 'failed' ? 'amber'
      : ['cancelled', 'returned'].includes(s.status) ? 'subtle' : 'info');

/** "Wed 16 Dec, 2:00–4:00 PM" in Muscat time. */
export function formatEta(from, to) {
  if (!to) return '';
  const loc = getLang() === 'ar' ? 'ar-OM' : 'en-GB';
  const o = { timeZone: 'Asia/Muscat' };
  const day = new Date(to).toLocaleDateString(loc, { ...o, weekday: 'short', day: 'numeric', month: 'short' });
  const tm = (x) => new Date(x).toLocaleTimeString(loc, { ...o, hour: 'numeric', minute: '2-digit', hour12: true });
  return `${day}, ${from && from !== to ? `${tm(from)}–${tm(to)}` : tm(to)}`;
}

/** Minutes as "3 h 10 min". */
export function formatMinutes(m) {
  if (m == null) return '—';
  const h = Math.floor(m / 60);
  const mm = Math.round(m % 60);
  return h ? t("{0} h {1} min", { 0: h, 1: mm }) : t("{0} min", { 0: mm });
}

/** WhatsApp message with the link, to a company's number or any chat. */
export function whatsappLink(shipment, phone) {
  const text = `Lavish Look · ${t("Delivery")} #${shortId(shipment.orderId)}\n${shipment.link}`;
  const digits = String(phone || '').replace(/\D/g, '');
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * The A6 slip stuck on the parcel: receiver, address, store, and a QR code
 * the driver scans to open the delivery page.
 */
export async function printSlip(s, { storeName = '', storeAddress = '', pieces = null, part = null } = {}) {
  if (!s?.link) return;
  const { default: QRCode } = await import('qrcode');
  const qr = await QRCode.toDataURL(s.link, { margin: 0, width: 360, color: { dark: '#141210', light: '#ffffff' } });
  const ar = getLang() === 'ar';
  const w = window.open('', '_blank', 'width=520,height=760');
  if (!w) return;
  w.document.write(`<!doctype html><html lang="${ar ? 'ar' : 'en'}" dir="${ar ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>#${esc(shortId(s.orderId))}</title>
<style>
@page{size:A6;margin:6mm}
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,'Segoe UI',Tahoma,sans-serif;color:#141210}
.slip{border:1.5px dashed #BDB4C8;padding:14px;max-width:105mm;margin:0 auto}
.top{display:flex;align-items:center;gap:8px;border-bottom:2px solid #141210;padding-bottom:8px;margin-bottom:10px}
.logo{width:30px;height:30px;border-radius:8px;background:#141210;color:#fff;font-weight:800;font-size:12px;display:flex;align-items:center;justify-content:center;direction:ltr}
.logo i{color:#C7A2F0;font-style:normal}
.ref{margin-inline-start:auto;font-weight:800;font-size:17px;direction:ltr}
.cols{display:flex;gap:12px}.cols>div:first-child{flex:1;min-width:0}
.lbl{font-size:9.5px;font-weight:700;letter-spacing:.6px;text-transform:uppercase;color:#66606F;margin-top:8px}
.name{font-weight:800;font-size:15px}.t{font-size:12.5px;line-height:1.4}
.qr{width:34mm;text-align:center}.qr img{width:34mm;height:34mm}.qr div{font-size:9.5px;color:#66606F;margin-top:4px}
.paid{display:inline-block;margin-top:10px;background:#E6F2EC;color:#2F6B4F;font-weight:700;font-size:11px;border-radius:10px;padding:3px 9px}
.foot{border-top:1px solid #EAE4F1;margin-top:10px;padding-top:6px;font-size:10.5px;color:#66606F}
</style></head><body><div class="slip">
<div class="top"><div class="logo">L<i>L</i></div><b>Lavish Look</b><span class="ref">#${esc(shortId(s.orderId))}</span></div>
<div class="cols"><div>
<div class="lbl" style="margin-top:0">${esc(t("To"))}</div><div class="name" dir="auto">${esc(s.customerName || '')}</div>
<div class="t" dir="auto">${esc(s.address || '')}</div><div class="t" dir="ltr" style="text-align:start">${esc(s.customerPhone || '')}</div>
<div class="lbl">${esc(t("From"))}</div><div class="t" style="font-weight:700" dir="auto">${esc(storeName || s.storeName || '')}</div>
${storeAddress ? `<div class="t" dir="auto">${esc(storeAddress)}</div>` : ''}
<span class="paid">${esc(t("Paid online · collect nothing"))}</span>
</div><div class="qr"><img src="${qr}" alt=""><div>${esc(t("Driver: scan to open the delivery page"))}</div></div></div>
<div class="foot">${s.isGift ? `🎁 ${esc(t("Gift · no prices inside"))} · ` : ''}${pieces ? esc(t("{0} pieces", { 0: pieces })) : ''}${part ? ` · ${esc(part)}` : ''}</div>
</div><script>window.onload=function(){setTimeout(function(){window.print()},200)}<${'/'}script></body></html>`);
  w.document.close();
}
