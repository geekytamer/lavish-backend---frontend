// Customer invoice PDF for an order (server 1.44.0). Sent to the customer on
// WhatsApp once the order is paid, and opened from GET /orders/:id/invoice.pdf.
//
// Like the store payment invoice (payoutInvoice.js) it uses the built-in
// Helvetica font, so it is written in English with Western numbers. Names in
// other scripts (Arabic product names) are replaced by "Item" / left out
// rather than printed as broken letters.
const crypto = require('crypto');
const PDFDocument = require('pdfkit');
const config = require('../config');

const PURPLE = '#9255C8';
const INK = '#111111';
const MUTED = '#777777';
const money = (n) => Number(n || 0).toFixed(3);
const latin = (s) => (/^[\x20-\x7E\u00A0-\u024F]*$/.test(String(s || '')) ? String(s || '').trim() : '');
const shortId = (id) => String(id || '').slice(0, 8).toUpperCase();
const day = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
};

/** Secret key in the WhatsApp link, so only someone with the link opens the PDF. */
function invoiceKey(orderId) {
  return crypto.createHmac('sha256', `${config.jwtSecret}:order-invoice`).update(String(orderId)).digest('hex').slice(0, 32);
}

function keyMatches(orderId, key) {
  const want = Buffer.from(invoiceKey(orderId));
  const got = Buffer.from(String(key || ''));
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

/** Public link to the invoice PDF (for the WhatsApp document). */
function invoiceLink(orderId) {
  const base = (config.publicUrl || 'https://api.lavishlook.app').replace(/\/$/, '');
  return `${base}/api/orders/${encodeURIComponent(orderId)}/invoice.pdf?key=${invoiceKey(orderId)}`;
}

const invoiceFileName = (orderId) => `Lavish-Look-invoice-${shortId(orderId)}.pdf`;

/** The invoice lines: one per item, with the store name. */
function invoiceLines(db, orderId) {
  return db.all(
    `SELECT oi.quantity, oi.size, oi.color, oi.line_total, oi.status, p.name AS product_name, v.name AS vendor_name
       FROM order_items oi
       LEFT JOIN products p ON p.id = oi.product_id
       LEFT JOIN vendors v ON v.id = oi.vendor_id
      WHERE oi.order_id = ? ORDER BY oi.id`,
    [orderId],
  );
}

/** Builds the PDF and resolves to a Buffer. */
function buildOrderInvoice(db, order) {
  const lines = invoiceLines(db, order.id);
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: 'Lavish Look invoice', Author: 'Lavish Look' } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = 48;
    const right = doc.page.width - 48;
    doc.lineWidth(2).strokeColor(PURPLE).roundedRect(left, 48, 30, 30, 5).stroke();
    doc.fillColor(PURPLE).font('Helvetica-Bold').fontSize(12).text('LL', left, 57, { width: 30, align: 'center' });
    doc.fillColor(INK).fontSize(18).text('LAVISH LOOK', left + 42, 54, { characterSpacing: 2 });
    doc.font('Helvetica-Bold').fontSize(11).text(`Invoice #${shortId(order.id)}`, left, 50, { width: right - left, align: 'right' });
    doc.font('Helvetica').fillColor(MUTED).fontSize(10)
      .text(`Paid ${day(order.paid_at || order.created_at)}`, left, 66, { width: right - left, align: 'right' });
    doc.fillColor(MUTED).fontSize(10).text('Order invoice', left, 92);

    let y = 122;
    const row = (label, value) => {
      if (!value) return;
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(10).text(`${label}: `, left, y, { continued: true })
        .font('Helvetica').text(value);
      y += 15;
    };
    row('Order', `#${shortId(order.id)}`);
    row('Email', latin(order.customer_email));
    row('Mobile', latin(order.customer_phone));
    if (order.is_gift) row('Gift', 'Yes');

    y += 14;
    const cols = [left, left + 220, left + 330, right - 110];
    const header = (yy) => {
      doc.font('Helvetica-Bold').fontSize(10).fillColor(INK);
      doc.text('Item', cols[0], yy).text('Store', cols[1], yy).text('Qty', cols[2], yy)
        .text('Price (OMR)', cols[3], yy, { width: 110, align: 'right' });
      doc.moveTo(left, yy + 15).lineTo(right, yy + 15).lineWidth(0.5).strokeColor('#DDDDDD').stroke();
      return yy + 22;
    };
    y = header(y);
    let subtotal = 0;
    lines.forEach((l) => {
      if (y > doc.page.height - 200) {
        doc.addPage();
        y = header(48);
      }
      subtotal += Number(l.line_total) || 0;
      const extra = [latin(l.size), latin(l.color)].filter(Boolean).join(' / ');
      const name = latin(l.product_name) || 'Item';
      doc.font('Helvetica').fontSize(10).fillColor(INK)
        .text(name.slice(0, 40), cols[0], y, { width: 210 })
        .text(latin(l.vendor_name).slice(0, 20) || '-', cols[1], y, { width: 105 })
        .text(String(l.quantity || 1), cols[2], y)
        .text(money(l.line_total), cols[3], y, { width: 110, align: 'right' });
      y += 14;
      if (extra || l.status === 'cancelled') {
        doc.fontSize(8).fillColor(MUTED).text([extra, l.status === 'cancelled' ? 'cancelled' : ''].filter(Boolean).join(' · '), cols[0], y);
        y += 12;
      }
      y += 4;
    });

    y += 6;
    doc.moveTo(left, y).lineTo(right, y).lineWidth(0.5).strokeColor('#DDDDDD').stroke();
    y += 10;
    const total = (label, value, strong = false) => {
      doc.font(strong ? 'Helvetica-Bold' : 'Helvetica').fontSize(strong ? 13 : 10).fillColor(strong ? PURPLE : INK)
        .text(label, cols[2] - 80, y).text(value, cols[3], y, { width: 110, align: 'right' });
      y += strong ? 22 : 16;
    };
    total('Subtotal', money(subtotal));
    if (Number(order.discount_amount) > 0) total(`Discount${latin(order.coupon_code) ? ` (${latin(order.coupon_code)})` : ''}`, `- ${money(order.discount_amount)}`);
    if (Number(order.loyalty_discount) > 0) total('Loyalty card', `- ${money(order.loyalty_discount)}`);
    if (Number(order.shipping_fee) > 0) total('Delivery', money(order.shipping_fee));
    if (Number(order.tax_amount) > 0) total('Tax', money(order.tax_amount));
    if (Number(order.gift_fee) > 0) total('Gift service', money(order.gift_fee));
    total('Total paid (OMR)', money(order.total), true);

    doc.font('Helvetica').fontSize(9).fillColor(MUTED)
      .text('Thank you for shopping with Lavish Look · lavishlook.app', left, doc.page.height - 70, { width: right - left, align: 'center' });
    doc.end();
  });
}

module.exports = { buildOrderInvoice, invoiceKey, keyMatches, invoiceLink, invoiceFileName };
