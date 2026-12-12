// Emails (Resend). Every email is bilingual: English first, Arabic below.
// Without a RESEND_API_KEY the email is only logged ([EMAIL-MOCK]).
const { Resend } = require('resend');
const config = require('../config');
const { escapeHtml: esc } = require('../lib/html');
const { label } = require('../lib/orderStatus');

const resend = new Resend(config.resendApiKey);
const emailEnabled = () => Boolean(config.resendApiKey && config.resendApiKey !== 're_placeholder_key');

const omr = (n) => `OMR ${Number(n || 0).toFixed(3)}`;
const shortId = (id) => String(id || '').slice(0, 8).toUpperCase();

// Demo accounts (scripts/seed-live-demo.js) have no real mailbox: never email them.
const isDemoAddress = (addr) => /@demo\.lavishlook\.app$/i.test(String(addr).trim()) || /@demo\.test$/i.test(String(addr).trim());

async function send({ from, to, subject, html }) {
  const list = (Array.isArray(to) ? to : [to]).filter(Boolean).filter((a) => !isDemoAddress(a));
  if (!list.length) return false;
  if (!emailEnabled()) {
    console.log(`[EMAIL-MOCK] To: ${list.join(', ')} | Subject: ${subject}`);
    return false;
  }
  try {
    await resend.emails.send({ from, to: list, subject, html });
    return true;
  } catch (error) {
    console.error('Email failed', subject, error?.message || error);
    return false;
  }
}

// rows: [[label, value]] already escaped by the caller via cell()
function table(rows) {
  return `<table style="width:100%;border-collapse:collapse;margin:12px 0;">${rows.map(([a, b, strong]) => `
    <tr>
      <td style="padding:8px 0;border-bottom:1px solid #eee;${strong ? 'font-weight:700;' : ''}">${a}</td>
      <td style="padding:8px 0;border-bottom:1px solid #eee;text-align:end;${strong ? 'font-weight:700;' : ''}">${b}</td>
    </tr>`).join('')}</table>`;
}

function button(href, text) {
  return `<p style="margin:20px 0;"><a href="${esc(href)}" style="background:#111;color:#fff;padding:12px 20px;border-radius:999px;text-decoration:none;display:inline-block;font-weight:600;">${esc(text)}</a></p>`;
}

// One email with an English block and an Arabic (right-to-left) block.
function layout({ en, ar }) {
  const block = (part, dir) => `
    <div dir="${dir}" style="text-align:${dir === 'rtl' ? 'right' : 'left'};padding:24px;">
      <h1 style="margin:0 0 8px;font-size:22px;color:#111;">${part.heading}</h1>
      ${part.html}
    </div>`;
  return `
  <div style="background:#f6f4f1;padding:24px 0;font-family:-apple-system,Segoe UI,Tahoma,Arial,sans-serif;color:#333;">
    <div style="max-width:600px;margin:auto;background:#fff;border-radius:16px;overflow:hidden;border:1px solid #ece8e3;">
      <div style="background:#111;color:#fff;padding:18px 24px;font-size:20px;letter-spacing:3px;font-weight:700;">LAVISH</div>
      ${block(en, 'ltr')}
      <hr style="border:none;border-top:1px solid #eee;margin:0 24px;" />
      ${block(ar, 'rtl')}
      <div style="padding:16px 24px;font-size:12px;color:#999;text-align:center;">Lavish · lavishlook.app</div>
    </div>
  </div>`;
}

function itemRows(items) {
  return items.map((item) => {
    const extra = [item.color, item.size].filter(Boolean).join(' / ');
    return [
      `${esc(item.product_name || 'Product')}${extra ? ` <span style="color:#888;">(${esc(extra)})</span>` : ''} × ${Number(item.quantity) || 0}`,
      esc(omr(item.line_total)),
    ];
  });
}

/** Customer: order placed and paid. */
// `texts` (1.17.0): the title and text the admin set in the dashboard
// "Messages", the same words as the app notification.
async function sendOrderConfirmation({ email, orderId, total, items, shippingAddress, texts }) {
  const rows = [...itemRows(items), [esc('Total / المجموع'), esc(omr(total)), true]];
  return send({
    from: 'Lavish Fashion <orders@lavishlook.app>',
    to: email,
    subject: texts
      ? `${texts.title.en} #${shortId(orderId)} · ${texts.title.ar}`
      : `Order confirmed #${shortId(orderId)} · تم تأكيد طلبك`,
    html: layout({
      en: {
        heading: texts ? esc(texts.title.en) : 'Thank you for your order!',
        html: `<p>${texts ? esc(texts.body.en) : 'We received your payment. The store is now preparing your order and we will tell you at every step.'}</p>
          <p><strong>Order:</strong> #${esc(shortId(orderId))}<br/><strong>Delivery to:</strong> ${esc(shippingAddress || '-')}</p>
          ${table(rows)}<p style="color:#666;font-size:14px;">You can follow your order in the Lavish app under My orders.</p>`,
      },
      ar: {
        heading: texts ? esc(texts.title.ar) : 'شكراً لطلبك!',
        html: `<p>${texts ? esc(texts.body.ar) : 'تم استلام الدفع. المتجر الآن يجهّز طلبك وسنخبرك في كل خطوة.'}</p>
          <p><strong>رقم الطلب:</strong> #${esc(shortId(orderId))}<br/><strong>التوصيل إلى:</strong> ${esc(shippingAddress || '-')}</p>
          <p style="color:#666;font-size:14px;">يمكنك متابعة طلبك في تطبيق لافيش من قائمة طلباتي.</p>`,
      },
    }),
  });
}

/** Store: a new paid order with its items. */
async function sendSaleNotification({ vendorEmail, vendorName, orderId, items }) {
  const subtotal = items.reduce((s, i) => s + (Number(i.line_total) || 0), 0);
  const rows = [...itemRows(items), [esc('Your items / منتجاتك'), esc(omr(subtotal)), true]];
  const link = `${config.dashboardUrl}/orders`;
  return send({
    from: 'Lavish Marketplace <sales@lavishlook.app>',
    to: vendorEmail,
    subject: `New order #${shortId(orderId)} · طلب جديد`,
    html: layout({
      en: {
        heading: 'You have a new order',
        html: `<p>Hi ${esc(vendorName || '')}, a customer just paid for an order with your products.</p>
          <p><strong>Order:</strong> #${esc(shortId(orderId))}</p>${table(rows)}
          <p>Open your dashboard, then set the order to <strong>Preparing</strong> when you start.</p>${button(link, 'Open orders')}`,
      },
      ar: {
        heading: 'لديك طلب جديد',
        html: `<p>مرحباً ${esc(vendorName || '')}، قام عميل بدفع طلب يحتوي على منتجاتك.</p>
          <p><strong>رقم الطلب:</strong> #${esc(shortId(orderId))}</p>
          <p>افتح لوحة التحكم ثم غيّر حالة الطلب إلى <strong>قيد التجهيز</strong> عند البدء.</p>${button(link, 'فتح الطلبات')}`,
      },
    }),
  });
}

const STATUS_TEXT = {
  processing: {
    en: 'is being prepared', ar: 'قيد التجهيز الآن',
  },
  shipped: {
    en: 'is with the delivery company and on its way to you', ar: 'مع شركة التوصيل وفي الطريق إليك',
  },
  delivered: {
    en: 'has been delivered. Enjoy!', ar: 'تم توصيله. نتمنى أن ينال إعجابك!',
  },
  cancelled: {
    en: 'was cancelled', ar: 'تم إلغاؤه',
  },
};

/** Customer: a store moved their order to a new step. */
async function sendStatusUpdate({ email, orderId, status, note, storeName, texts }) {
  const text = STATUS_TEXT[status] || { en: `is now: ${label(status, 'en')}`, ar: `الآن: ${label(status, 'ar')}` };
  const from = storeName ? { en: ` from ${esc(storeName)}`, ar: ` من ${esc(storeName)}` } : { en: '', ar: '' };
  const noteHtml = note ? `<p style="background:#f6f4f1;padding:10px 14px;border-radius:10px;">${esc(note)}</p>` : '';
  return send({
    from: 'Lavish Fashion <status@lavishlook.app>',
    to: email,
    subject: `Order #${shortId(orderId)}: ${label(status, 'en')} · ${label(status, 'ar')}`,
    html: layout({
      en: {
        heading: texts ? esc(texts.title.en) : label(status, 'en'),
        html: `<p>${texts ? esc(texts.body.en) : `Your order #${esc(shortId(orderId))}${from.en} ${esc(text.en)}.`}</p>${noteHtml}
          <p style="color:#666;font-size:14px;">Follow it in the Lavish app under My orders.</p>`,
      },
      ar: {
        heading: texts ? esc(texts.title.ar) : label(status, 'ar'),
        html: `<p>${texts ? esc(texts.body.ar) : `طلبك رقم #${esc(shortId(orderId))}${from.ar} ${esc(text.ar)}.`}</p>
          <p style="color:#666;font-size:14px;">تابع طلبك في تطبيق لافيش من قائمة طلباتي.</p>`,
      },
    }),
  });
}

function periodText(p) {
  return p.type === 'month'
    ? { en: `the month ${p.start} to ${p.end}`, ar: `الشهر من ${p.start} إلى ${p.end}` }
    : { en: `the week ${p.start} to ${p.end}`, ar: `الأسبوع من ${p.start} إلى ${p.end}` };
}

function moneyRows(s) {
  const rows = [
    [esc('Orders / الطلبات'), esc(String(s.orders))],
    [esc('Items sold / القطع المباعة'), esc(String(s.items))],
    [esc('Sales / المبيعات'), esc(omr(s.sales))],
  ];
  if (s.discount > 0) rows.push([esc('Your discounts / خصوماتك'), esc(`- ${omr(s.discount)}`)]);
  rows.push([esc(`Lavish commission (${s.commissionRate}%) / عمولة لافيش`), esc(`- ${omr(s.commission)}`)]);
  if (s.olderDue > 0) rows.push([esc('Unpaid from before / مستحقات سابقة'), esc(omr(s.olderDue))]);
  rows.push([esc('You will receive / ستستلم'), esc(omr(s.amount)), true]);
  return rows;
}

/** Store: what Lavish will pay them for a finished week/month. */
async function sendPayoutReminderVendor({ to, vendorName, period, summary }) {
  const pt = periodText(period);
  return send({
    from: 'Lavish Payments <payments@lavishlook.app>',
    to,
    subject: `Your Lavish earnings: ${omr(summary.amount)} · أرباحك من لافيش`,
    html: layout({
      en: {
        heading: `You will receive ${esc(omr(summary.amount))}`,
        html: `<p>Hi ${esc(vendorName || '')}, here is your summary for ${esc(pt.en)}. Lavish will transfer this amount to you.</p>
          ${table(moneyRows(summary))}${button(`${config.dashboardUrl}/payouts`, 'See my payments')}`,
      },
      ar: {
        heading: `ستستلم ${esc(omr(summary.amount))}`,
        html: `<p>مرحباً ${esc(vendorName || '')}، هذا ملخص ${esc(pt.ar)}. ستقوم إدارة لافيش بتحويل هذا المبلغ إليك.</p>
          ${button(`${config.dashboardUrl}/payouts`, 'عرض مدفوعاتي')}`,
      },
    }),
  });
}

/** Admins: which stores to pay for a finished week/month. */
async function sendPayoutReminderAdmin({ to, period, stores, total }) {
  const pt = periodText(period);
  const rows = [
    ...stores.map((s) => [esc(s.name), esc(omr(s.amount))]),
    [esc('Total to pay / المجموع'), esc(omr(total)), true],
  ];
  return send({
    from: 'Lavish Payments <payments@lavishlook.app>',
    to,
    subject: `Pay ${stores.length} store(s): ${omr(total)} · مدفوعات المتاجر`,
    html: layout({
      en: {
        heading: 'Stores to pay',
        html: `<p>For ${esc(pt.en)}, these stores are waiting for their money:</p>${table(rows)}
          ${button(`${config.dashboardUrl}/payouts`, 'Open payouts')}`,
      },
      ar: {
        heading: 'متاجر بانتظار الدفع',
        html: `<p>عن ${esc(pt.ar)}، هذه المتاجر بانتظار مستحقاتها. افتح صفحة المدفوعات للدفع.</p>
          ${button(`${config.dashboardUrl}/payouts`, 'فتح المدفوعات')}`,
      },
    }),
  });
}

/** Store: Lavish has just paid them. */
async function sendPayoutPaid({ to, vendorName, payout }) {
  const rows = [
    [esc('Sales / المبيعات'), esc(omr(payout.sales))],
    [esc('Lavish commission / عمولة لافيش'), esc(`- ${omr(payout.commission)}`)],
    [esc('Paid to you / المبلغ المدفوع'), esc(omr(payout.amount)), true],
  ];
  if (payout.reference) rows.push([esc('Reference / المرجع'), esc(payout.reference)]);
  return send({
    from: 'Lavish Payments <payments@lavishlook.app>',
    to,
    subject: `Lavish paid you ${omr(payout.amount)} · تم الدفع`,
    html: layout({
      en: {
        heading: `We paid you ${esc(omr(payout.amount))}`,
        html: `<p>Hi ${esc(vendorName || '')}, Lavish has sent your payment for ${esc(payout.period_start || '')} to ${esc(payout.period_end || '')}.</p>${table(rows)}`,
      },
      ar: {
        heading: `تم دفع ${esc(omr(payout.amount))} لك`,
        html: `<p>مرحباً ${esc(vendorName || '')}، قامت لافيش بتحويل مستحقاتك عن الفترة ${esc(payout.period_start || '')} إلى ${esc(payout.period_end || '')}.</p>`,
      },
    }),
  });
}

module.exports = {
  emailEnabled,
  sendOrderConfirmation,
  sendSaleNotification,
  sendStatusUpdate,
  sendPayoutReminderVendor,
  sendPayoutReminderAdmin,
  sendPayoutPaid,
};
