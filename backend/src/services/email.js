// Emails (Resend). Every email is bilingual: English first, Arabic below.
// Without a RESEND_API_KEY the email is only logged ([EMAIL-MOCK]).
const { Resend } = require('resend');
const tailoring = require('../lib/tailoring');
const config = require('../config');
const { escapeHtml: esc } = require('../lib/html');
const { label } = require('../lib/orderStatus');

const resend = new Resend(config.resendApiKey);
const emailEnabled = () => Boolean(config.resendApiKey && config.resendApiKey !== 're_placeholder_key');

const omr = (n) => `OMR ${Number(n || 0).toFixed(3)}`;
const shortId = (id) => String(id || '').slice(0, 8).toUpperCase();

// Demo accounts (scripts/seed-live-demo.js) have no real mailbox: never email them.
// 1.49.0: @no-email.lavishlook.app = Apple sign-in with the email hidden; never mailed.
const isDemoAddress = (addr) => /@(demo|no-email)\.lavishlook\.app$/i.test(String(addr).trim()) || /@demo\.test$/i.test(String(addr).trim());

async function send({ from, to, subject, html, attachments }) {
  const list = (Array.isArray(to) ? to : [to]).filter(Boolean).filter((a) => !isDemoAddress(a));
  if (!list.length) return false;
  if (!emailEnabled()) {
    console.log(`[EMAIL-MOCK] To: ${list.join(', ')} | Subject: ${subject}${attachments?.length ? ` | Attached: ${attachments.map((a) => a.filename).join(', ')}` : ''}`);
    return false;
  }
  try {
    await resend.emails.send({ from, to: list, subject, html, ...(attachments?.length ? { attachments } : {}) });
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
  return `<p style="margin:20px 0;"><a href="${esc(href)}" style="background:#9255c8;color:#fff;padding:12px 20px;border-radius:999px;text-decoration:none;display:inline-block;font-weight:600;">${esc(text)}</a></p>`;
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
      <div style="background:#111;background-image:linear-gradient(90deg,#000,#3b1a55 60%,#9255c8);color:#fff;padding:18px 24px;font-size:18px;letter-spacing:3px;font-weight:700;"><span style="display:inline-block;border:2px solid #c7a2f0;color:#c7a2f0;border-radius:6px;padding:2px 6px;font-size:12px;letter-spacing:0;margin-right:10px;">LL</span>LAVISH LOOK</div>
      ${block(en, 'ltr')}
      <hr style="border:none;border-top:1px solid #eee;margin:0 24px;" />
      ${block(ar, 'rtl')}
      <div style="padding:16px 24px;font-size:12px;color:#999;text-align:center;">Lavish Look · lavishlook.app</div>
    </div>
  </div>`;
}

function itemRows(items, { notes = false } = {}) {
  return items.map((item) => {
    const extra = [item.color, item.size].filter(Boolean).join(' / ');
    const note = notes && item.note ? `<br/><span style="color:#888;font-size:12px;">Note / ملاحظة: “${esc(item.note)}”</span>` : '';
    // 1.52.0: made to measure.
    const sizes = tailoring.text(item.measurements, 'en');
    const made = sizes ? `<br/><span style="color:#7a3fb4;font-size:12px;">Tailoring: ${esc(sizes)}<br/>تفصيل: ${esc(tailoring.text(item.measurements, 'ar'))}</span>` : '';
    return [
      `${esc(item.product_name || 'Product')}${extra ? ` <span style="color:#888;">(${esc(extra)})</span>` : ''} × ${Number(item.quantity) || 0}${note}${made}`,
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
// `texts` (1.19.0): subject, heading and text from the dashboard "Messages"
// (Email tab), already filled in, in English and Arabic.
async function sendSaleNotification({ vendorEmail, orderId, items, texts, fulfillment }) {
  const subtotal = items.reduce((s, i) => s + (Number(i.line_total) || 0), 0);
  const rows = [...itemRows(items, { notes: true }), [esc('Your pieces / قطعك'), esc(omr(subtotal)), true]];
  const link = `${config.dashboardUrl}/orders`;
  const how = fulfillment === 'pickup' ? { en: 'Pickup', ar: 'استلام من المتجر' } : { en: 'Delivery', ar: 'توصيل' };
  const tag = (t) => `<span style="display:inline-block;background:#f3ebfb;color:#7a3fb4;border-radius:999px;padding:2px 10px;font-size:12px;font-weight:700;">${esc(t)}</span>`;
  return send({
    from: 'Lavish Look Orders <sales@lavishlook.app>',
    to: vendorEmail,
    subject: `${texts.subject.en} · ${texts.subject.ar}`,
    html: layout({
      en: {
        heading: esc(texts.heading.en),
        html: `<p>${esc(texts.body.en)} ${tag(how.en)}</p>${table(rows)}${button(link, 'Open orders')}`,
      },
      ar: {
        heading: esc(texts.heading.ar),
        html: `<p>${esc(texts.body.ar)} ${tag(how.ar)}</p>${button(link, 'فتح الطلبات')}`,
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
// 1.19.0: words from the dashboard "Messages" (Email tab) and the payment
// invoice as a PDF attachment.
async function sendPayoutPaid({ to, payout, texts, invoicePdf, orders }) {
  const rows = [];
  if (orders != null) rows.push([esc('Orders / الطلبات'), esc(String(orders))]);
  if (payout.items_count != null) rows.push([esc('Pieces sold / القطع المباعة'), esc(String(payout.items_count))]);
  rows.push(
    [esc('Sales / المبيعات'), esc(omr(payout.sales))],
    [esc('Lavish Look commission / عمولة لافيش لوك'), esc(`- ${omr(payout.commission)}`)],
  );
  if (payout.reference) rows.push([esc('Bank reference / مرجع التحويل'), esc(payout.reference)]);
  rows.push([esc('Paid to you / المبلغ المحوّل'), esc(omr(payout.amount)), true]);
  const link = `${config.dashboardUrl}/payouts`;
  return send({
    from: 'Lavish Look Payments <payments@lavishlook.app>',
    to,
    subject: `${texts.subject.en} · ${texts.subject.ar}`,
    html: layout({
      en: { heading: esc(texts.heading.en), html: `<p>${esc(texts.body.en)}</p>${table(rows)}${button(link, 'See my payments')}` },
      ar: { heading: esc(texts.heading.ar), html: `<p>${esc(texts.body.ar)}</p>${button(link, 'عرض مدفوعاتي')}` },
    }),
    attachments: invoicePdf ? [{ filename: `Lavish-Look-payment-${String(payout.id).slice(0, 8).toUpperCase()}.pdf`, content: invoicePdf }] : undefined,
  });
}

// 1.23.0: admin sign-in code. Returns true only if the email really went out.
async function sendAdminLoginCode({ to, code }) {
  const big = `<p style="font-size:32px;font-weight:700;letter-spacing:8px;margin:16px 0;">${esc(code)}</p>`;
  return send({
    from: 'Lavish Look Security <no-reply@lavishlook.app>',
    to,
    subject: `Your sign-in code: ${code} · رمز الدخول`,
    html: layout({
      en: { heading: 'Admin sign-in code', html: `<p>Type this code on the admin sign-in page. It works for 10 minutes.</p>${big}<p>If this was not you, change your password now.</p>` },
      ar: { heading: 'رمز دخول المشرف', html: `<p>اكتب هذا الرمز في صفحة دخول المشرف. صالح لمدة 10 دقائق.</p>${big}<p>إذا لم تكن أنت، غيّر كلمة المرور الآن.</p>` },
    }),
  });
}

// 1.56.0: the code for choosing a new username/password or "Forgot password",
// when WhatsApp could not deliver it. Returns true only if the email went out.
async function sendAccountCode({ to, code, purpose }) {
  const big = `<p style="font-size:32px;font-weight:700;letter-spacing:8px;margin:16px 0;">${esc(code)}</p>`;
  const forgot = purpose === 'forgot';
  return send({
    from: 'Lavish Look Security <no-reply@lavishlook.app>',
    to,
    subject: `Your Lavish Look code: ${code} · رمز التحقق`,
    html: layout({
      en: {
        heading: forgot ? 'Reset your password' : 'Confirm your new sign-in',
        html: `<p>Type this code on the sign-in page. It works for 2 minutes.</p>${big}<p>If this was not you, do nothing: your password stays the same. Never give this code to anyone, not even Lavish Look.</p>`,
      },
      ar: {
        heading: forgot ? 'إعادة تعيين كلمة المرور' : 'تأكيد بيانات الدخول الجديدة',
        html: `<p>اكتب هذا الرمز في صفحة الدخول. صالح لمدة دقيقتين.</p>${big}<p>إذا لم تكن أنت، لا تفعل شيئاً: كلمة المرور تبقى كما هي. لا تعطِ هذا الرمز لأي أحد، ولا حتى لافيش لوك.</p>`,
      },
    }),
  });
}

module.exports = {
  emailEnabled,
  sendAccountCode,
  sendAdminLoginCode,
  sendOrderConfirmation,
  sendSaleNotification,
  sendStatusUpdate,
  sendPayoutReminderVendor,
  sendPayoutReminderAdmin,
  sendPayoutPaid,
};
