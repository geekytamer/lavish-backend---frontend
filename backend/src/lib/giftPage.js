// The page a gift's recipient opens from the WhatsApp message:
// GET /gift/<token>. Shows who it is from, the message and the pieces, and
// offers to open the gift in the Lavish Look app.
const config = require('../config');
const { escapeHtml: h } = require('./html');

const TEXT = {
  en: {
    dir: 'ltr',
    title: 'You have a gift',
    hi: (name) => `Hi ${name},`,
    youHave: 'you have a gift!',
    from: (sender) => `From ${sender}`,
    fromSomeone: 'From someone who thinks of you',
    status: 'Delivery',
    pieces: 'Your gift',
    size: 'Size',
    color: 'Colour',
    qty: 'Qty',
    openApp: 'Open in the Lavish Look app',
    getApp: 'Get the app',
    footer: 'Lavish Look · Omani fashion brands',
    notFoundTitle: 'Gift not found',
    notFound: 'This gift link is not available. Please check the link in your WhatsApp message.',
  },
  ar: {
    dir: 'rtl',
    title: 'وصلتك هدية',
    hi: (name) => `مرحباً ${name}،`,
    youHave: 'وصلتك هدية!',
    from: (sender) => `من ${sender}`,
    fromSomeone: 'من شخص يفكر فيك',
    status: 'التوصيل',
    pieces: 'هديتك',
    size: 'المقاس',
    color: 'اللون',
    qty: 'الكمية',
    openApp: 'افتح الهدية في تطبيق لافيش لوك',
    getApp: 'حمّل التطبيق',
    footer: 'لافيش لوك · أزياء عُمانية',
    notFoundTitle: 'الهدية غير موجودة',
    notFound: 'رابط الهدية غير متاح. يرجى التحقق من الرابط في رسالة واتساب.',
  },
};

const STYLE = `
  :root { --pink:#FD3A69; --ink:#1F2937; --canvas:#F2F4F7; --muted:#6B7280; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--canvas); color:var(--ink); font-family:'Manrope',system-ui,-apple-system,'Segoe UI',Tahoma,sans-serif; line-height:1.5; }
  .wrap { max-width:480px; margin:0 auto; padding:20px 16px 40px; }
  .hero { background:linear-gradient(135deg,#FD3A69,#FF7A9A); color:#fff; border-radius:28px; padding:28px 24px; text-align:center; }
  .box { font-size:56px; line-height:1; animation:pop .8s cubic-bezier(.2,1.6,.4,1) both; }
  @keyframes pop { from { transform:scale(.4) rotate(-12deg); opacity:0 } to { transform:none; opacity:1 } }
  @media (prefers-reduced-motion: reduce) { .box { animation:none } }
  .hero h1 { margin:12px 0 2px; font-size:26px; font-weight:800; }
  .hero p { margin:0; opacity:.95; font-weight:600; }
  .card { background:#fff; border-radius:22px; padding:18px; margin-top:14px; }
  .note { font-size:18px; font-weight:600; white-space:pre-wrap; word-wrap:break-word; }
  .note::before { content:'“'; color:var(--pink); font-size:34px; line-height:0; vertical-align:-12px; margin-inline-end:4px; }
  .label { font-size:12px; text-transform:uppercase; letter-spacing:.06em; color:var(--muted); font-weight:800; margin-bottom:8px; }
  .status { display:inline-block; background:rgba(253,58,105,.1); color:var(--pink); font-weight:800; border-radius:999px; padding:6px 14px; }
  .item { display:flex; gap:12px; align-items:center; padding:8px 0; }
  .item + .item { border-top:1px solid #EEF0F3; }
  .item img, .ph { width:72px; height:96px; object-fit:cover; border-radius:14px; background:var(--canvas); flex:none; }
  .item b { display:block; }
  .item small { color:var(--muted); }
  .btn { display:block; text-align:center; text-decoration:none; font-weight:800; border-radius:999px; padding:14px 18px; margin-top:14px; }
  .primary { background:var(--pink); color:#fff; }
  .ghost { background:#fff; color:var(--ink); border:1px solid #E5E7EB; }
  footer { text-align:center; color:var(--muted); font-size:12px; margin-top:24px; }
`;

function page(lang, title, body) {
  const t = TEXT[lang] || TEXT.en;
  return `<!doctype html>
<html lang="${lang}" dir="${t.dir}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex" />
  <title>${h(title)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link href="https://fonts.googleapis.com/css2?family=Manrope:wght@500;600;800&display=swap" rel="stylesheet" />
  <style>${STYLE}</style>
</head>
<body><div class="wrap">${body}<footer>${h(t.footer)}</footer></div></body>
</html>`;
}

/** Full page for a gift (as returned by routes/gifts serializeGift). */
function renderGiftPage(gift, { lang } = {}) {
  const l = (lang || gift.lang) === 'ar' ? 'ar' : 'en';
  const t = TEXT[l];
  const deepLink = `lavish://gift/${encodeURIComponent(gift.token)}`;
  const isIOSStore = config.appStoreIosUrl;
  const items = gift.items.map((i) => {
    const details = [
      i.size ? `${t.size}: ${h(i.size)}` : '',
      i.color ? `${t.color}: ${h(i.color)}` : '',
      i.quantity > 1 ? `${t.qty}: ${h(i.quantity)}` : '',
    ].filter(Boolean).join(' · ');
    return `<div class="item">
      ${i.imageUrl ? `<img src="${h(i.imageUrl)}" alt="" loading="lazy" />` : '<div class="ph"></div>'}
      <div><b>${h(i.name)}</b>${i.storeName ? `<small>${h(i.storeName)}</small><br/>` : ''}${details ? `<small>${details}</small>` : ''}</div>
    </div>`;
  }).join('');
  const body = `
    <section class="hero">
      <div class="box">🎁</div>
      <h1>${h(t.hi(gift.recipientName || ''))} ${h(t.youHave)}</h1>
      <p>${h(gift.senderName ? t.from(gift.senderName) : t.fromSomeone)}</p>
    </section>
    ${gift.message ? `<section class="card"><div class="note">${h(gift.message)}</div></section>` : ''}
    <section class="card">
      <div class="label">${h(t.status)}</div>
      <span class="status">${h(l === 'ar' ? gift.statusLabelAr : gift.statusLabel)}</span>
    </section>
    <section class="card">
      <div class="label">${h(t.pieces)}</div>
      ${items}
    </section>
    <a class="btn primary" href="${h(deepLink)}">${h(t.openApp)}</a>
    <a class="btn ghost" id="store" href="${h(config.appStoreAndroidUrl)}" data-ios="${h(isIOSStore)}">${h(t.getApp)}</a>
    <script>
      (function () {
        var a = document.getElementById('store');
        if (/iPad|iPhone|iPod/.test(navigator.userAgent)) a.href = a.getAttribute('data-ios');
      })();
    </script>`;
  return page(l, t.title, body);
}

function renderGiftNotFound(lang) {
  const l = lang === 'ar' ? 'ar' : 'en';
  const t = TEXT[l];
  return page(l, t.notFoundTitle, `
    <section class="hero"><div class="box">🎁</div><h1>${h(t.notFoundTitle)}</h1></section>
    <section class="card"><p>${h(t.notFound)}</p></section>`);
}

module.exports = { renderGiftPage, renderGiftNotFound };
