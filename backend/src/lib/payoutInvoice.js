// Payment invoice PDF for a store (server 1.19.0). Attached to the "We paid
// you" email the store gets when the admin marks a payment as paid.
//
// The PDF uses the built-in Helvetica font, so it is written in English with
// Western numbers (the email itself has English and Arabic). Names in other
// scripts are left out of the PDF rather than printed as broken letters.
const PDFDocument = require('pdfkit');
const { currentRates, lineMoney } = require('./payouts');

const PURPLE = '#9255C8';
const INK = '#111111';
const MUTED = '#777777';
const money = (n) => Number(n || 0).toFixed(3);
const latin = (s) => (/^[\x20-\x7E -ɏ]*$/.test(String(s || '')) ? String(s || '') : '');
const shortId = (id) => String(id || '').slice(0, 8).toUpperCase();
const day = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
};

/** The orders behind a payout, one row per order (newest last). */
function invoiceRows(db, payout) {
  const rateFor = currentRates(db);
  const lines = db.all(
    `SELECT oi.*, COALESCE(o.paid_at, o.created_at) AS paid_at FROM order_items oi
       JOIN orders o ON o.id = oi.order_id WHERE oi.payout_id = ? ORDER BY COALESCE(o.paid_at, o.created_at), oi.id`,
    [payout.id],
  );
  const byOrder = new Map();
  lines.forEach((l) => {
    const m = lineMoney(l, rateFor(l.vendor_id));
    const row = byOrder.get(l.order_id) || { orderId: l.order_id, date: day(l.paid_at), items: 0, sales: 0 };
    row.items += Number(l.quantity) || 0;
    row.sales += Number(m.sales ?? m.gross ?? l.line_total) || 0;
    byOrder.set(l.order_id, row);
  });
  return [...byOrder.values()];
}

/** Builds the PDF and resolves to a Buffer. */
function buildPayoutInvoice(db, payout, vendor = {}) {
  const rows = invoiceRows(db, payout);
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: 'Lavish Look payment invoice', Author: 'Lavish Look' } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = 48;
    const right = doc.page.width - 48;
    // Header: LL frame + name, invoice number on the right.
    doc.lineWidth(2).strokeColor(PURPLE).roundedRect(left, 48, 30, 30, 5).stroke();
    doc.fillColor(PURPLE).font('Helvetica-Bold').fontSize(12).text('LL', left, 57, { width: 30, align: 'center' });
    doc.fillColor(INK).fontSize(18).text('LAVISH LOOK', left + 42, 54, { characterSpacing: 2 });
    doc.font('Helvetica-Bold').fontSize(11).text(`No. PAY-${shortId(payout.id)}`, left, 50, { width: right - left, align: 'right' });
    doc.font('Helvetica').fillColor(MUTED).fontSize(10)
      .text(`Paid ${day(payout.paid_at || payout.created_at)}`, left, 66, { width: right - left, align: 'right' });
    doc.fillColor(MUTED).fontSize(10).text('Payment invoice', left, 92);

    // To / period
    let y = 122;
    const name = latin(vendor.name);
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(11).text('To: ', left, y, { continued: true })
      .font('Helvetica').text(name || 'Store');
    y += 16;
    if (payout.period_start) {
      doc.font('Helvetica-Bold').text('Period: ', left, y, { continued: true })
        .font('Helvetica').text(`${payout.period_start} to ${payout.period_end}`);
      y += 16;
    }
    if (latin(payout.reference)) {
      doc.font('Helvetica-Bold').text('Bank reference: ', left, y, { continued: true }).font('Helvetica').text(latin(payout.reference));
      y += 16;
    }

    // Table of orders
    y += 14;
    const cols = [left, left + 150, left + 280, right - 120];
    const header = (yy) => {
      doc.font('Helvetica-Bold').fontSize(10).fillColor(INK);
      doc.text('Order', cols[0], yy).text('Date', cols[1], yy).text('Pieces', cols[2], yy)
        .text('Sales (OMR)', cols[3], yy, { width: 120, align: 'right' });
      doc.moveTo(left, yy + 15).lineTo(right, yy + 15).lineWidth(0.5).strokeColor('#DDDDDD').stroke();
      return yy + 22;
    };
    y = header(y);
    doc.font('Helvetica').fontSize(10);
    rows.forEach((r) => {
      if (y > doc.page.height - 160) {
        doc.addPage();
        y = header(48);
        doc.font('Helvetica').fontSize(10);
      }
      doc.fillColor(INK).text(`#${shortId(r.orderId)}`, cols[0], y).text(r.date, cols[1], y).text(String(r.items), cols[2], y)
        .text(money(r.sales), cols[3], y, { width: 120, align: 'right' });
      y += 18;
    });

    // Totals
    y += 8;
    doc.moveTo(left, y).lineTo(right, y).lineWidth(0.5).strokeColor('#DDDDDD').stroke();
    y += 10;
    const total = (label, value, strong = false) => {
      doc.font(strong ? 'Helvetica-Bold' : 'Helvetica').fontSize(strong ? 13 : 10).fillColor(strong ? PURPLE : INK)
        .text(label, cols[2], y).text(value, cols[3], y, { width: 120, align: 'right' });
      y += strong ? 22 : 16;
    };
    total('Sales', money(payout.sales));
    total('Lavish Look commission', `- ${money(payout.commission)}`);
    if (Number(payout.services) > 0) total('Lavish services (delivery, packing)', `- ${money(payout.services)}`);
    if (Number(payout.refunds) > 0) total('Refunds to customers', `- ${money(payout.refunds)}`);
    total('Paid to you (OMR)', money(payout.amount), true);

    doc.font('Helvetica').fontSize(9).fillColor(MUTED)
      .text(`${rows.length} order(s) · lavishlook.app`, left, doc.page.height - 70, { width: right - left, align: 'center' });
    doc.end();
  });
}

module.exports = { buildPayoutInvoice, invoiceRows };
