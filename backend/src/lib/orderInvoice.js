// Customer invoice PDF for an order (server 1.44.0). Sent to the customer on
// WhatsApp once the order is paid, and opened from GET /orders/:id/invoice.pdf.
//
// Like the store payment invoice (payoutInvoice.js) it uses the built-in
// Helvetica font, so it is written in English with Western numbers. Names in
// other scripts (Arabic product names) are replaced by "Item" / left out
// rather than printed as broken letters.
const crypto = require('crypto');
const tailoring = require('./tailoring');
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

/**
 * Secret key in the WhatsApp link, so only someone with the link opens the PDF.
 * A store's copy (1.44.0) has its own key: it opens only that store's part.
 */
function invoiceKey(orderId, vendorId = null) {
  const scope = vendorId ? `${orderId}:store:${vendorId}` : String(orderId);
  return crypto.createHmac('sha256', `${config.jwtSecret}:order-invoice`).update(scope).digest('hex').slice(0, 32);
}

function keyMatches(orderId, key, vendorId = null) {
  const want = Buffer.from(invoiceKey(orderId, vendorId));
  const got = Buffer.from(String(key || ''));
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

/** Public link to the invoice PDF (for the WhatsApp document). `vendorId` = a store's copy. */
function invoiceLink(orderId, vendorId = null) {
  const base = (config.publicUrl || 'https://api.lavishlook.app').replace(/\/$/, '');
  const store = vendorId ? `store=${encodeURIComponent(vendorId)}&` : '';
  return `${base}/api/orders/${encodeURIComponent(orderId)}/invoice.pdf?${store}key=${invoiceKey(orderId, vendorId)}`;
}

const invoiceFileName = (orderId, vendorId = null) => `Lavish-Look-${vendorId ? 'order' : 'invoice'}-${shortId(orderId)}.pdf`;

/** The customer's name: their account name, else the email. */
function customerName(db, order) {
  const user = order.user_id ? db.get('SELECT name FROM users WHERE id = ?', [order.user_id]) : null;
  return String(user?.name || '').trim();
}

/** The invoice lines: one per item, with the store name. */
function invoiceLines(db, orderId, vendorId = null) {
  return db.all(
    `SELECT oi.quantity, oi.size, oi.color, oi.line_total, oi.status, oi.note, oi.measurements, p.name AS product_name, v.name AS vendor_name
       FROM order_items oi
       LEFT JOIN products p ON p.id = oi.product_id
       LEFT JOIN vendors v ON v.id = oi.vendor_id
      WHERE oi.order_id = ? ${vendorId ? 'AND oi.vendor_id = ?' : ''} ORDER BY oi.id`,
    vendorId ? [orderId, vendorId] : [orderId],
  );
}

/** This store's delivery choice on the order: { mode, fee }. */
function storeFulfillment(order, vendorId) {
  try { return (JSON.parse(order.fulfillment || '{}') || {})[vendorId] || {}; } catch { return {}; }
}

/**
 * Builds the PDF and resolves to a Buffer. With `vendorId`: the store's copy
 * (1.44.0), only its own pieces, with the customer's name and mobile so the
 * store can reach them, and no other store or Lavish discount.
 */
function buildOrderInvoice(db, order, { vendorId = null } = {}) {
  const lines = invoiceLines(db, order.id, vendorId);
  const storeCopy = Boolean(vendorId);
  const how = storeCopy ? storeFulfillment(order, vendorId) : {};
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
    doc.font('Helvetica-Bold').fontSize(11).text(`${storeCopy ? 'Order' : 'Invoice'} #${shortId(order.id)}`, left, 50, { width: right - left, align: 'right' });
    doc.font('Helvetica').fillColor(MUTED).fontSize(10)
      .text(`Paid ${day(order.paid_at || order.created_at)}`, left, 66, { width: right - left, align: 'right' });
    doc.fillColor(MUTED).fontSize(10).text(storeCopy ? `Store copy · ${latin(lines[0]?.vendor_name) || 'your store'}` : 'Order invoice', left, 92);

    let y = 122;
    const row = (label, value) => {
      if (!value) return;
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(10).text(`${label}: `, left, y, { continued: true })
        .font('Helvetica').text(value);
      y += 15;
    };
    row('Order', `#${shortId(order.id)}`);
    if (storeCopy) row('Customer', latin(customerName(db, order)));
    row('Mobile', latin(order.customer_phone));
    row('Email', latin(order.customer_email));
    if (storeCopy) {
      row('How', how.mode === 'pickup' ? 'Pickup from the store' : 'Delivery');
      row('Address', latin(order.shipping_address).slice(0, 90));
    }
    if (order.is_gift) {
      row('Gift', storeCopy ? `Yes, for ${latin(order.gift_recipient_name) || 'the receiver'}: wrap it and leave out the price` : 'Yes');
      if (storeCopy) row('Receiver mobile', latin(order.gift_recipient_phone));
    }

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
      const note = storeCopy ? latin(l.note).slice(0, 80) : '';
      if (extra || note || l.status === 'cancelled') {
        doc.fontSize(8).fillColor(MUTED).text([extra, note ? `Note: ${note}` : '', l.status === 'cancelled' ? 'cancelled' : ''].filter(Boolean).join(' · '), cols[0], y);
        y += 12;
      }
      // 1.52.0: made to measure: every measurement, on both copies.
      const sizes = latin(tailoring.text(l.measurements, 'en'));
      if (sizes) {
        doc.fontSize(8).fillColor(MUTED).text(`Tailoring: ${sizes}`, cols[0], y, { width: 330 });
        y = doc.y + 2;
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
    if (storeCopy) {
      total('Your pieces', money(subtotal));
      if (Number(how.fee) > 0) total('Delivery (paid by the customer)', money(how.fee));
      total('Order total (OMR)', money(subtotal + (Number(how.fee) || 0)), true);
      doc.font('Helvetica').fontSize(9).fillColor(MUTED)
        .text('Open your Lavish Look dashboard to prepare this order · lavishlook.app', left, doc.page.height - 70, { width: right - left, align: 'center' });
      doc.end();
      return;
    }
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

module.exports = { buildOrderInvoice, invoiceKey, keyMatches, invoiceLink, invoiceFileName, customerName };
