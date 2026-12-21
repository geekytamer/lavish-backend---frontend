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
    chooseTitle: 'Choose your size and colour',
    chooseHint: 'Pick what fits you. The store prepares your gift after you confirm.',
    soldOut: 'sold out',
    confirm: 'Confirm my choice',
    chosen: 'Thank you! The store is preparing your gift.',
    waiting: 'Waiting for your choice',
    errors: {},
    driver: 'Driver',
    code: 'Delivery code: give it to the driver at the door',
    liveMap: 'See the driver on the map',
    receivedBy: (n) => `Received by ${n}`,
    addressTitle: 'Where should we deliver it?',
    addressHint: 'Write your address so the store can bring your gift. Only the store and its driver see it.',
    addressLabel: 'Address (area, street, house or building)',
    cityLabel: 'City',
    addressConfirm: 'Save my address',
    addressSaved: 'Thank you! Your address is saved and the store is preparing your gift.',
    waitingAddress: 'Waiting for your address',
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
    chooseTitle: 'اختر المقاس واللون',
    chooseHint: 'اختر ما يناسبك. يجهّز المتجر هديتك بعد التأكيد.',
    soldOut: 'نفد',
    confirm: 'تأكيد اختياري',
    chosen: 'شكراً! المتجر يجهّز هديتك الآن.',
    waiting: 'بانتظار اختيارك',
    errors: {
      missing: 'يرجى اختيار المقاس واللون لكل قطعة.',
      sold_out: 'هذا المقاس نفد، يرجى اختيار مقاس آخر.',
      done: 'تم اختيار هذه الهدية من قبل.',
      address: 'يرجى كتابة العنوان والمدينة.',
    },
    driver: 'السائق',
    code: 'رمز التسليم: أعطه للسائق عند الباب',
    liveMap: 'شوف السائق على الخريطة',
    receivedBy: (n) => `استلمها ${n}`,
    addressTitle: 'وين نوصّل هديتك؟',
    addressHint: 'اكتب عنوانك عشان يوصلك المتجر هديتك. العنوان يشوفه المتجر والسائق فقط.',
    addressLabel: 'العنوان (المنطقة، الشارع، المنزل أو المبنى)',
    cityLabel: 'المدينة',
    addressConfirm: 'حفظ عنواني',
    addressSaved: 'شكراً! تم حفظ عنوانك والمتجر يجهّز هديتك.',
    waitingAddress: 'بانتظار عنوانك',
  },
};

const STYLE = `
  :root { --ink:#141210; --ivory:#F7F3EE; --gold:#A8834F; --muted:#7A726A; --line:#E7E0D6; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--ivory); color:var(--ink); font-family:'Manrope','IBM Plex Sans Arabic',system-ui,-apple-system,'Segoe UI',Tahoma,sans-serif; line-height:1.55; }
  [dir=rtl] body, [dir=rtl] .serif { font-family:'IBM Plex Sans Arabic','Amiri',system-ui,sans-serif; }
  .wrap { max-width:480px; margin:0 auto; padding:20px 16px 40px; }
  .brand { text-align:center; font-family:'Bodoni Moda',Georgia,serif; letter-spacing:.32em; font-size:13px; color:var(--ink); margin:4px 0 16px; }
  .brand b { display:inline-block; border:1.5px solid var(--gold); color:var(--gold); padding:2px 6px; letter-spacing:0; margin-inline-end:8px; font-weight:700; }
  .hero { background:var(--ink); color:var(--ivory); border-radius:4px; padding:30px 24px; text-align:center; border:1px solid var(--gold); box-shadow: inset 0 0 0 6px var(--ink), inset 0 0 0 7px rgba(168,131,79,.6); }
  .box { width:68px; height:68px; margin:0 auto; border-radius:50%; border:1.5px solid var(--gold); display:flex; align-items:center; justify-content:center; font-size:32px; animation:pop .8s cubic-bezier(.2,1.4,.4,1) both; }
  @keyframes pop { from { transform:scale(.5) rotate(-10deg); opacity:0 } to { transform:none; opacity:1 } }
  @media (prefers-reduced-motion: reduce) { .box { animation:none } }
  .hero h1 { margin:14px 0 4px; font-family:'Bodoni Moda',Georgia,serif; font-size:28px; font-weight:600; }
  [dir=rtl] .hero h1 { font-family:'Amiri',serif; }
  .hero p { margin:0; color:var(--gold); font-weight:600; letter-spacing:.02em; }
  .card { background:#fff; border:1px solid var(--line); border-radius:4px; padding:18px; margin-top:14px; }
  .note { font-family:'Bodoni Moda',Georgia,serif; font-size:19px; font-style:italic; white-space:pre-wrap; word-wrap:break-word; }
  [dir=rtl] .note { font-family:'Amiri',serif; font-style:normal; }
  .note::before { content:'“'; color:var(--gold); font-size:36px; line-height:0; vertical-align:-12px; margin-inline-end:4px; }
  .label { font-size:11px; text-transform:uppercase; letter-spacing:.14em; color:var(--muted); font-weight:700; margin-bottom:10px; }
  .status { display:inline-block; border:1px solid var(--gold); color:var(--gold); font-weight:700; border-radius:999px; padding:5px 14px; }
  .item { display:flex; gap:12px; align-items:center; padding:10px 0; }
  .item + .item { border-top:1px solid var(--line); }
  .item img, .ph { width:72px; height:96px; object-fit:cover; border-radius:2px; background:var(--ivory); flex:none; }
  .item b { display:block; font-weight:600; }
  .item small { color:var(--muted); }
  .btn { display:block; text-align:center; text-decoration:none; font-weight:700; letter-spacing:.04em; border-radius:2px; padding:15px 18px; margin-top:14px; }
  .primary { background:var(--ink); color:var(--ivory); }
  .ghost { background:transparent; color:var(--ink); border:1px solid var(--ink); }
  .pick { margin-top:10px; }
  .pick .lbl { font-size:11px; letter-spacing:.12em; text-transform:uppercase; color:var(--muted); font-weight:700; margin:8px 0 6px; }
  .opts { display:flex; flex-wrap:wrap; gap:8px; }
  .opt input { position:absolute; opacity:0; width:1px; height:1px; }
  .opt span { display:inline-flex; align-items:center; gap:6px; min-width:44px; min-height:40px; justify-content:center; padding:6px 12px; border:1px solid var(--line); border-radius:999px; background:#fff; font-weight:600; cursor:pointer; }
  .opt input:checked + span { border-color:var(--ink); box-shadow:0 0 0 1.5px var(--ink); }
  .opt input:focus-visible + span { outline:2px solid var(--gold); outline-offset:2px; }
  .opt input:disabled + span { color:var(--muted); text-decoration:line-through; cursor:not-allowed; background:var(--ivory); }
  .dot { width:16px; height:16px; border-radius:50%; border:1px solid var(--line); flex:none; }
  .hint { color:var(--muted); margin:0 0 4px; }
  .alert { border:1px solid var(--gold); color:var(--ink); background:#fff; border-radius:4px; padding:12px 14px; margin-top:14px; font-weight:600; }
  .err { border-color:#B3261E; color:#B3261E; }
  button.btn { width:100%; border:0; font:inherit; font-weight:700; cursor:pointer; }
  .del + .del { border-top:1px solid var(--line); margin-top:12px; padding-top:12px; }
  .del small { color:var(--muted); display:block; margin-top:4px; }
  .code { font-size:26px; font-weight:700; letter-spacing:6px; direction:ltr; display:inline-block; margin-top:6px; }
  .del a { color:var(--ink); font-weight:600; }
  .field { display:block; margin-top:10px; }
  .field span { display:block; font-size:12px; color:var(--muted); font-weight:700; margin-bottom:4px; }
  .field input, .field textarea { width:100%; font:inherit; padding:12px; border:1px solid var(--line); border-radius:4px; background:#fff; color:var(--ink); }
  .field textarea { min-height:84px; resize:vertical; }
  .field input:focus, .field textarea:focus { outline:2px solid var(--gold); outline-offset:1px; }
  footer { text-align:center; color:var(--muted); font-size:12px; margin-top:24px; letter-spacing:.04em; }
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
  <link href="https://fonts.googleapis.com/css2?family=Bodoni+Moda:ital,wght@0,600;1,500&family=Manrope:wght@500;600;700&family=Amiri&family=IBM+Plex+Sans+Arabic:wght@400;600&display=swap" rel="stylesheet" />
  <style>${STYLE}</style>
</head>
<body><div class="wrap"><div class="brand"><b>LL</b>LAVISH LOOK</div>${body}<footer>${h(t.footer)}</footer></div></body>
</html>`;
}

/** Full page for a gift (as returned by routes/gifts serializeGift). */
function choiceFields(i, t) {
  if (!i.choose) return '';
  const sizes = i.choose.sizes ? `<div class="lbl">${h(t.size)}</div><div class="opts" role="radiogroup">${
    i.choose.sizes.map((s) => `<label class="opt"><input type="radio" name="size_${h(i.id)}" value="${h(s.name)}" required${s.available ? '' : ' disabled'} /><span>${h(s.name)}${s.available ? '' : ` · ${h(t.soldOut)}`}</span></label>`).join('')
  }</div>` : '';
  const colors = i.choose.colors ? `<div class="lbl">${h(t.color)}</div><div class="opts" role="radiogroup">${
    i.choose.colors.map((c) => `<label class="opt"><input type="radio" name="color_${h(i.id)}" value="${h(c.name)}" required /><span>${
      c.hex && /^#[0-9a-f]{6}$/i.test(c.hex) ? `<i class="dot" style="background:${c.hex}"></i>` : ''}${h(c.name)}</span></label>`).join('')
  }</div>` : '';
  return `<div class="pick">${sizes}${colors}</div>`;
}

function renderGiftPage(gift, {
  lang, chosen = false, addressSaved = false, error = null, errorCode = null, typed = null,
} = {}) {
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
      <div><b>${h(i.name)}</b>${i.storeName ? `<small>${h(i.storeName)}</small><br/>` : ''}${details ? `<small>${details}</small>` : ''}${gift.needsChoice ? choiceFields(i, t) : ''}</div>
    </div>`;
  }).join('');
  // 1.34.0: each store's parcel with its driver, time, live map and code.
  const deliveries = (gift.deliveries || []).map((d) => {
    const lines = [];
    if (d.driverName) lines.push(`${h(t.driver)}: ${h(d.driverName)}`);
    const eta = l === 'ar' ? d.etaTextAr : d.etaText;
    if (eta && d.status !== 'delivered') lines.push(h(eta));
    if (d.status === 'delivered' && d.receivedBy) lines.push(h(t.receivedBy(d.receivedBy)));
    const map = d.live ? `<small><a href="https://www.openstreetmap.org/?mlat=${Number(d.live.lat)}&mlon=${Number(d.live.lng)}#map=16/${Number(d.live.lat)}/${Number(d.live.lng)}" target="_blank" rel="noopener">${h(t.liveMap)}</a></small>` : '';
    const code = d.code ? `<small>${h(t.code)}</small><span class="code">${h(d.code)}</span>` : '';
    return `<div class="del">
      <span class="status">${h(l === 'ar' ? d.labelAr : d.label)}</span>${d.storeName && gift.stores.length > 1 ? ` <small style="display:inline">${h(d.storeName)}</small>` : ''}
      ${lines.map((x) => `<small>${x}</small>`).join('')}${map}${code}
    </div>`;
  }).join('');
  const body = `
    <section class="hero">
      <div class="box">🎁</div>
      <h1>${h(t.hi(gift.recipientName || ''))} ${h(t.youHave)}</h1>
      <p>${h(gift.senderName ? t.from(gift.senderName) : t.fromSomeone)}</p>
    </section>
    ${gift.message ? `<section class="card"><div class="note" dir="auto">${h(gift.message)}</div></section>` : ''}
    ${chosen && !gift.needsChoice && !gift.needsAddress ? `<div class="alert" role="status">${h(t.chosen)}</div>` : ''}
    ${addressSaved && !gift.needsAddress ? `<div class="alert" role="status">${h(t.addressSaved)}</div>` : ''}
    ${error ? `<div class="alert err" role="alert">${h(t.errors[errorCode] || error)}</div>` : ''}
    <section class="card">
      <div class="label">${h(t.status)}</div>
      ${gift.needsChoice ? `<span class="status">${h(t.waiting)}</span>`
    : gift.needsAddress ? `<span class="status">${h(t.waitingAddress)}</span>`
      : (deliveries || `<span class="status">${h(l === 'ar' ? gift.statusLabelAr : gift.statusLabel)}</span>`)}
    </section>
    ${gift.needsAddress && !gift.needsChoice ? `<form method="post" action="/gift/${h(encodeURIComponent(gift.token))}/address${l === 'ar' ? '?lang=ar' : ''}">
    <section class="card">
      <div class="label">${h(t.addressTitle)}</div>
      <p class="hint">${h(t.addressHint)}</p>
      <label class="field"><span>${h(t.addressLabel)}</span><textarea name="address" required minlength="5" maxlength="300" autocomplete="street-address" dir="auto">${h(typed?.address || '')}</textarea></label>
      <label class="field"><span>${h(t.cityLabel)}</span><input name="city" required maxlength="60" autocomplete="address-level2" dir="auto" value="${h(typed?.city || '')}" /></label>
    </section>
    <button type="submit" class="btn primary">${h(t.addressConfirm)}</button>
    </form>` : ''}
    ${gift.needsChoice ? `<form method="post" action="/gift/${h(encodeURIComponent(gift.token))}/choose${l === 'ar' ? '?lang=ar' : ''}">
    <section class="card">
      <div class="label">${h(t.chooseTitle)}</div>
      <p class="hint">${h(t.chooseHint)}</p>
      ${items}
    </section>
    <button type="submit" class="btn primary">${h(t.confirm)}</button>
    </form>` : `<section class="card">
      <div class="label">${h(t.pieces)}</div>
      ${items}
    </section>`}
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
