// The page a gift's recipient opens from the link the sender shares:
// GET /gift/<token>.
//
// 1.43.0 (owner, 2026-12-21): the page opens on a closed gift card tied with
// a ribbon. Tapping it unties the ribbon, then shows the sender's message and
// the gift. Size, colour and the delivery address are chosen only in the app,
// by the receiver signed in with the mobile the gift was sent to (Gifts >
// Received gifts), never on this page: the sender has the same link.
// Look of the app: white, purple #9255C8, lavender and blush.
const config = require('../config');
const { escapeHtml: h } = require('./html');

const TEXT = {
  en: {
    dir: 'ltr',
    title: 'You have a gift',
    hi: (name) => (name ? `${name}, you have a gift!` : 'You have a gift!'),
    from: (sender) => `From ${sender}`,
    fromSomeone: 'From someone who thinks of you',
    tapToOpen: 'Tap to open',
    messageLabel: 'Their message',
    status: 'Delivery',
    pieces: 'Your gift',
    size: 'Size',
    color: 'Colour',
    qty: 'Qty',
    openApp: 'Open in the Lavish Look app',
    getApp: 'Download the app',
    footer: 'Lavish Look · Omani fashion brands',
    notFoundTitle: 'Gift not found',
    notFound: 'This gift link is not available. Please check the link you received.',
    chosen: 'Thank you! The store is preparing your gift.',
    addressSaved: 'Thank you! Your address is saved and the store is preparing your gift.',
    waiting: 'Waiting for your choice',
    waitingAddress: 'Waiting for your address',
    errors: { receiver: 'Open the gift in the Lavish Look app and sign in with the mobile number it was sent to.' },
    stepsTitle: 'Finish your gift in the app',
    stepsTitleFollow: 'Follow your gift in the app',
    stepNeeds: (what) => `Only you can choose ${what}. The sender can't.`,
    whatChoose: 'your size and colour',
    whatAddress: 'where to deliver it',
    whatBoth: 'your size, colour and where to deliver it',
    step1: 'Download the Lavish Look app.',
    step2: (end) => (end ? `Sign in with your mobile number ending in ${end}.` : 'Sign in with the mobile number this gift was sent to.'),
    step3: 'Open Gifts, then Received gifts.',
    step3Choose: 'Open Gifts, then Received gifts, and finish your gift.',
    driver: 'Driver',
    code: 'Delivery code: give it to the driver at the door',
    liveMap: 'See the driver on the map',
    receivedBy: (n) => `Received by ${n}`,
  },
  ar: {
    dir: 'rtl',
    title: 'وصلتك هدية',
    hi: (name) => (name ? `${name}، وصلتك هدية!` : 'وصلتك هدية!'),
    from: (sender) => `من ${sender}`,
    fromSomeone: 'من شخص يفكر فيك',
    tapToOpen: 'اضغط لفتح الهدية',
    messageLabel: 'رسالة لك',
    status: 'التوصيل',
    pieces: 'هديتك',
    size: 'المقاس',
    color: 'اللون',
    qty: 'الكمية',
    openApp: 'افتح الهدية في تطبيق لافيش لوك',
    getApp: 'حمّل التطبيق',
    footer: 'لافيش لوك · أزياء عُمانية',
    notFoundTitle: 'الهدية غير موجودة',
    notFound: 'رابط الهدية غير متاح. يرجى التحقق من الرابط اللي وصلك.',
    chosen: 'شكراً! المتجر يجهّز هديتك الآن.',
    addressSaved: 'شكراً! تم حفظ عنوانك والمتجر يجهّز هديتك.',
    waiting: 'بانتظار اختيارك',
    waitingAddress: 'بانتظار عنوانك',
    errors: {
      receiver: 'افتح الهدية في تطبيق لافيش لوك وسجّل الدخول برقم الهاتف اللي انرسلت له الهدية.',
    },
    stepsTitle: 'كمّل هديتك في التطبيق',
    stepsTitleFollow: 'تابع هديتك في التطبيق',
    stepNeeds: (what) => `أنت فقط تقدر تختار ${what}، مو المرسل.`,
    whatChoose: 'المقاس واللون',
    whatAddress: 'مكان التوصيل',
    whatBoth: 'المقاس واللون ومكان التوصيل',
    step1: 'حمّل تطبيق لافيش لوك.',
    step2: (end) => (end ? `سجّل الدخول برقم هاتفك اللي ينتهي بـ ${end}.` : 'سجّل الدخول برقم الهاتف اللي انرسلت له الهدية.'),
    step3: 'افتح الهدايا، ثم الهدايا المستلمة.',
    step3Choose: 'افتح الهدايا، ثم الهدايا المستلمة، وكمّل هديتك.',
    driver: 'السائق',
    code: 'رمز التسليم: أعطه للسائق عند الباب',
    liveMap: 'شوف السائق على الخريطة',
    receivedBy: (n) => `استلمها ${n}`,
  },
};

const STYLE = `
  :root { --ink:#141218; --accent:#9255C8; --accentText:#7A3FB4; --soft:#F3EAFB; --lav:#E6D5F7; --blush:#F9DDE6; --muted:#6F6878; --line:#ECE6F2; }
  * { box-sizing:border-box; }
  html { -webkit-text-size-adjust:100%; }
  body { margin:0; background:#fff; color:var(--ink); font-family:'Instrument Sans','IBM Plex Sans Arabic',system-ui,-apple-system,'Segoe UI',Tahoma,sans-serif; line-height:1.55; }
  [dir=rtl] body { font-family:'IBM Plex Sans Arabic',system-ui,-apple-system,Tahoma,sans-serif; }
  .wrap { max-width:460px; margin:0 auto; padding:18px 16px 40px; }
  .brand { display:flex; align-items:center; justify-content:center; gap:10px; font-weight:700; letter-spacing:.28em; font-size:12px; margin:4px 0 18px; }
  .brand b { display:inline-flex; width:30px; height:30px; align-items:center; justify-content:center; background:var(--ink); color:#fff; border-radius:8px; letter-spacing:0; font-size:13px; }

  /* The closed gift card with its ribbon. */
  .gift { position:relative; display:block; width:100%; aspect-ratio:4/5; max-height:70vh; margin:0 auto; border:0; padding:0; cursor:pointer; border-radius:24px; overflow:hidden;
    background:linear-gradient(150deg, var(--lav) 0%, var(--soft) 45%, var(--blush) 100%); box-shadow:0 18px 40px -18px rgba(146,85,200,.55); font:inherit; color:inherit;
    animation:float 3.2s ease-in-out infinite; -webkit-tap-highlight-color:transparent; }
  .gift:focus-visible { outline:3px solid var(--accent); outline-offset:4px; }
  .gift .dots { position:absolute; inset:0; background-image:radial-gradient(rgba(255,255,255,.7) 1.5px, transparent 1.6px); background-size:22px 22px; opacity:.6; }
  .rib { position:absolute; background:linear-gradient(90deg, #7A3FB4, var(--accent) 45%, #B585E0 55%, var(--accent)); transition:transform .7s cubic-bezier(.6,0,.2,1) .25s, opacity .5s ease .45s; }
  .rib.v { top:0; bottom:0; width:40px; left:calc(50% - 20px); background:linear-gradient(90deg, #7A3FB4, var(--accent) 40%, #B585E0 55%, var(--accent)); }
  .rib.h { left:0; right:0; height:40px; top:calc(44% - 20px); background:linear-gradient(180deg, #7A3FB4, var(--accent) 40%, #B585E0 55%, var(--accent)); }
  .rib.v.a { bottom:56%; } .rib.v.b { top:44%; }
  .rib.h.a { right:50%; } .rib.h.b { left:50%; }
  .bow { position:absolute; left:50%; top:44%; width:150px; height:110px; margin:-62px 0 0 -75px; transition:transform .6s cubic-bezier(.5,-0.4,.6,1), opacity .4s ease .2s; filter:drop-shadow(0 6px 8px rgba(80,30,120,.25)); }
  .gift .words { position:absolute; left:14px; right:14px; bottom:14px; padding:18px 16px 20px; text-align:center; background:rgba(255,255,255,.9); border-radius:18px; -webkit-backdrop-filter:blur(6px); backdrop-filter:blur(6px); box-shadow:0 8px 24px -12px rgba(122,63,180,.4); transition:opacity .3s ease, transform .3s ease; }
  .gift h1 { margin:0; font-size:24px; line-height:1.25; font-weight:700; }
  .gift .from { margin:4px 0 0; color:var(--accentText); font-weight:700; }
  .tap { display:inline-flex; align-items:center; gap:8px; margin-top:14px; background:var(--accent); color:#fff; font-weight:700; border-radius:999px; padding:10px 20px; font-size:14px; animation:pulse 1.6s ease-in-out infinite; }
  @keyframes float { 0%,100% { transform:translateY(0) } 50% { transform:translateY(-6px) } }
  @keyframes pulse { 0%,100% { box-shadow:0 0 0 0 rgba(146,85,200,.45) } 50% { box-shadow:0 0 0 10px rgba(146,85,200,0) } }
  @keyframes wiggle { 0%,100% { transform:rotate(0) } 25% { transform:rotate(-8deg) } 75% { transform:rotate(8deg) } }

  /* Opening: the bow lifts and spins away, the ribbon slides apart, the card folds away. */
  .opening .gift { animation:none; }
  .opening .bow { transform:translateY(-120px) rotate(-25deg) scale(.6); opacity:0; }
  .opening .rib.v.a { transform:translateY(-110%); opacity:0; }
  .opening .rib.v.b { transform:translateY(110%); opacity:0; }
  .opening .rib.h.a { transform:translateX(-110%); opacity:0; }
  .opening .rib.h.b { transform:translateX(110%); opacity:0; }
  .opening .words { opacity:0; transform:translateY(12px); }
  .opened .stage { animation:shrink .55s cubic-bezier(.5,0,.3,1) forwards; }
  @keyframes shrink { to { transform:scale(.85); opacity:0; height:0; margin:0; } }
  .stage { transform-origin:top center; }
  .opened .stage { pointer-events:none; }
  .inside { display:none; }
  .opened .inside { display:block; }
  .opened .inside > * { animation:rise .6s cubic-bezier(.2,1.2,.4,1) both; }
  .opened .inside > *:nth-child(2) { animation-delay:.12s } .opened .inside > *:nth-child(3) { animation-delay:.24s }
  .opened .inside > *:nth-child(4) { animation-delay:.36s } .opened .inside > *:nth-child(5) { animation-delay:.48s }
  .opened .inside > *:nth-child(n+6) { animation-delay:.6s }
  @keyframes rise { from { opacity:0; transform:translateY(18px) scale(.97) } to { opacity:1; transform:none } }
  .spark { position:fixed; pointer-events:none; font-size:20px; animation:fly 1.3s ease-out forwards; z-index:9; }
  @keyframes fly { from { opacity:1; transform:translate(0,0) scale(.6) } to { opacity:0; transform:translate(var(--dx),var(--dy)) scale(1.2) rotate(var(--rot)) } }

  /* The written card and the gift, once open. */
  .letter { background:linear-gradient(160deg, #fff 0%, var(--soft) 100%); border:1px solid var(--lav); border-radius:22px; padding:24px 22px; text-align:center; position:relative; }
  .letter .heart { font-size:28px; }
  .letter h2 { margin:6px 0 2px; font-size:22px; }
  .letter .from { margin:0; color:var(--accentText); font-weight:700; }
  .note { margin:16px 0 0; padding-top:16px; border-top:1px dashed var(--lav); font-size:18px; white-space:pre-wrap; word-wrap:break-word; }
  .note small { display:block; font-size:11px; letter-spacing:.14em; text-transform:uppercase; color:var(--muted); font-weight:700; margin-bottom:6px; }
  .card { background:#fff; border:1px solid var(--line); border-radius:20px; padding:18px; margin-top:14px; }
  .label { font-size:11px; text-transform:uppercase; letter-spacing:.14em; color:var(--muted); font-weight:700; margin-bottom:10px; }
  .status { display:inline-block; background:var(--soft); color:var(--accentText); font-weight:700; border-radius:999px; padding:5px 14px; }
  .item { display:flex; gap:12px; align-items:center; padding:10px 0; }
  .item + .item { border-top:1px solid var(--line); }
  .item img, .ph { width:76px; height:100px; object-fit:cover; border-radius:14px; background:var(--soft); flex:none; }
  .item b { display:block; font-weight:700; }
  .item small { color:var(--muted); }
  .steps { background:var(--soft); border:0; }
  .steps h3 { margin:0 0 4px; font-size:17px; }
  .steps p { margin:0 0 10px; color:var(--muted); }
  .steps ol { list-style:none; margin:0; padding:0; counter-reset:s; }
  .steps li { counter-increment:s; display:flex; gap:12px; align-items:flex-start; padding:7px 0; font-weight:600; }
  .steps li::before { content:counter(s); flex:none; width:26px; height:26px; border-radius:50%; background:var(--accent); color:#fff; display:flex; align-items:center; justify-content:center; font-size:13px; font-weight:700; }
  .btn { display:flex; align-items:center; justify-content:center; min-height:44px; text-align:center; text-decoration:none; font-weight:700; border-radius:999px; padding:10px 22px; margin:12px auto 0; max-width:320px; }
  .primary { background:var(--accent); color:#fff; }
  .ghost { background:#fff; color:var(--accentText); border:1.5px solid var(--accent); }
  .alert { border:1px solid var(--lav); background:var(--soft); border-radius:16px; padding:12px 14px; margin-bottom:14px; font-weight:600; }
  .err { border-color:#B3261E; color:#B3261E; background:#fff; }
  .del + .del { border-top:1px solid var(--line); margin-top:12px; padding-top:12px; }
  .del small { color:var(--muted); display:block; margin-top:4px; }
  .code { font-size:26px; font-weight:700; letter-spacing:6px; direction:ltr; display:inline-block; margin-top:6px; }
  .del a { color:var(--accentText); font-weight:600; }
  footer { text-align:center; color:var(--muted); font-size:12px; margin-top:24px; }
  @media (prefers-reduced-motion: reduce) {
    .gift, .tap { animation:none; }
    .rib, .bow { transition:none; }
    .opened .stage, .opened .inside > * { animation-duration:.01s; animation-delay:0s; }
  }
`;

// The bow on the closed card (inline drawing, no files to load).
const BOW = `<svg class="bow" viewBox="0 0 150 110" aria-hidden="true">
  <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#B585E0"/><stop offset="1" stop-color="#7A3FB4"/></linearGradient></defs>
  <path d="M75 58 C 50 20, 8 18, 10 48 C 12 74, 52 72, 75 58 Z" fill="url(#bg)"/>
  <path d="M75 58 C 100 20, 142 18, 140 48 C 138 74, 98 72, 75 58 Z" fill="url(#bg)"/>
  <path d="M30 44 C 42 40, 58 48, 70 56" stroke="#fff" stroke-opacity=".35" stroke-width="3" fill="none" stroke-linecap="round"/>
  <path d="M120 44 C 108 40, 92 48, 80 56" stroke="#fff" stroke-opacity=".35" stroke-width="3" fill="none" stroke-linecap="round"/>
  <path d="M70 62 L 52 106 L 64 100 L 72 108 L 76 64 Z" fill="#7A3FB4"/>
  <path d="M80 62 L 98 106 L 86 100 L 78 108 L 74 64 Z" fill="#8A4CC0"/>
  <rect x="62" y="46" width="26" height="24" rx="10" fill="#9255C8"/>
  <rect x="67" y="50" width="10" height="5" rx="2.5" fill="#fff" fill-opacity=".45"/>
</svg>`;

function page(lang, title, body, script = '') {
  const t = TEXT[lang] || TEXT.en;
  return `<!doctype html>
<html lang="${lang}" dir="${t.dir}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="robots" content="noindex" />
  <meta name="theme-color" content="#ffffff" />
  <title>${h(title)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@500;600;700&family=IBM+Plex+Sans+Arabic:wght@400;600;700&display=swap" rel="stylesheet" />
  <style>${STYLE}</style>
</head>
<body><div class="wrap"><div class="brand"><b>LL</b>LAVISH LOOK</div>${body}<footer>${h(t.footer)}</footer></div>${script}</body>
</html>`;
}

/**
 * Full page for a gift (as returned by routes/gifts serializeGift). It has
 * no forms: only the receiver, signed in to the app with the gift's mobile,
 * may pick sizes or type the address.
 */
function renderGiftPage(gift, {
  lang, chosen = false, addressSaved = false, error = null, errorCode = null,
} = {}) {
  const l = (lang || gift.lang) === 'ar' ? 'ar' : 'en';
  const t = TEXT[l];
  const deepLink = `lavish://gift/${encodeURIComponent(gift.token)}`;
  const isIOSStore = config.appStoreIosUrl;
  const from = gift.senderName ? t.from(gift.senderName) : t.fromSomeone;
  const items = gift.items.map((i) => {
    const details = [
      i.size ? `${t.size}: ${h(i.size)}` : '',
      i.color ? `${t.color}: ${h(i.color)}` : '',
      i.quantity > 1 ? `${t.qty}: ${h(i.quantity)}` : '',
    ].filter(Boolean).join(' · ');
    return `<div class="item">
      ${i.imageUrl ? `<img src="${h(i.imageUrl)}" alt="" loading="lazy" />` : '<div class="ph"></div>'}
      <div><b dir="auto">${h(i.name)}</b>${i.storeName ? `<small dir="auto">${h(i.storeName)}</small><br/>` : ''}${details ? `<small>${details}</small>` : ''}</div>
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
  const todo = gift.needsChoice && gift.needsAddress ? t.whatBoth
    : gift.needsChoice ? t.whatChoose
      : gift.needsAddress ? t.whatAddress : null;
  const alerts = [
    chosen && !gift.needsChoice && !gift.needsAddress ? `<div class="alert" role="status">${h(t.chosen)}</div>` : '',
    addressSaved && !gift.needsAddress ? `<div class="alert" role="status">${h(t.addressSaved)}</div>` : '',
    error ? `<div class="alert err" role="alert">${h(t.errors[errorCode] || error)}</div>` : '',
  ].join('');
  // Back from a form (old page) or an error: open straight away, no card.
  const startOpen = Boolean(alerts);
  const body = `
    <div class="stage">
      <button type="button" class="gift" id="gift" aria-label="${h(t.tapToOpen)}">
        <span class="dots"></span>
        <span class="rib v a"></span><span class="rib v b"></span>
        <span class="rib h a"></span><span class="rib h b"></span>
        ${BOW}
        <span class="words">
          <h1 dir="auto">${h(t.hi(gift.recipientName || ''))}</h1>
          <p class="from" dir="auto">${h(from)}</p>
          <span class="tap">🎀 ${h(t.tapToOpen)}</span>
        </span>
      </button>
    </div>
    <div class="inside" id="inside">
      ${alerts ? `<div>${alerts}</div>` : ''}
      <section class="letter">
        <div class="heart">💜</div>
        <h2 dir="auto">${h(t.hi(gift.recipientName || ''))}</h2>
        <p class="from" dir="auto">${h(from)}</p>
        ${gift.message ? `<p class="note" dir="auto"><small>${h(t.messageLabel)}</small>${h(gift.message)}</p>` : ''}
      </section>
      <section class="card">
        <div class="label">${h(t.pieces)}</div>
        ${items}
      </section>
      <section class="card">
        <div class="label">${h(t.status)}</div>
        ${gift.needsChoice ? `<span class="status">${h(t.waiting)}</span>`
    : gift.needsAddress ? `<span class="status">${h(t.waitingAddress)}</span>`
      : (deliveries || `<span class="status">${h(l === 'ar' ? gift.statusLabelAr : gift.statusLabel)}</span>`)}
      </section>
      <section class="card steps">
        <h3>${h(todo ? t.stepsTitle : t.stepsTitleFollow)}</h3>
        ${todo ? `<p>${h(t.stepNeeds(todo))}</p>` : ''}
        <ol>
          <li>${h(t.step1)}</li>
          <li>${h(t.step2(gift.phoneEnding))}</li>
          <li>${h(todo ? t.step3Choose : t.step3)}</li>
        </ol>
        <a class="btn primary" id="store" href="${h(config.appStoreAndroidUrl)}" data-ios="${h(isIOSStore)}">${h(t.getApp)}</a>
        <a class="btn ghost" href="${h(deepLink)}">${h(t.openApp)}</a>
      </section>
    </div>`;
  const script = `<script>
    (function () {
      var a = document.getElementById('store');
      if (/iPad|iPhone|iPod/.test(navigator.userAgent)) a.href = a.getAttribute('data-ios');
      var root = document.documentElement;
      var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      function sparkle(btn) {
        if (reduce) return;
        var r = btn.getBoundingClientRect();
        var marks = ['💜', '✨', '🎀', '💗', '✨', '💜', '✨', '💗'];
        for (var i = 0; i < marks.length; i++) {
          var s = document.createElement('span');
          s.className = 'spark';
          s.textContent = marks[i];
          var ang = (Math.PI * 2 * i) / marks.length;
          s.style.left = (r.left + r.width / 2) + 'px';
          s.style.top = (r.top + r.height * 0.44) + 'px';
          s.style.setProperty('--dx', Math.round(Math.cos(ang) * 140) + 'px');
          s.style.setProperty('--dy', Math.round(Math.sin(ang) * 140 - 40) + 'px');
          s.style.setProperty('--rot', (i % 2 ? 40 : -40) + 'deg');
          document.body.appendChild(s);
          setTimeout(function (el) { return function () { el.remove(); }; }(s), 1400);
        }
      }
      function open(now) {
        if (root.classList.contains('opening')) return;
        root.classList.add('opening');
        var btn = document.getElementById('gift');
        if (now) { root.classList.add('opened'); document.querySelector('.stage').style.display = 'none'; return; }
        sparkle(btn);
        setTimeout(function () { root.classList.add('opened'); }, reduce ? 0 : 950);
        setTimeout(function () { document.querySelector('.stage').style.display = 'none'; window.scrollTo(0, 0); }, reduce ? 0 : 1500);
      }
      document.getElementById('gift').addEventListener('click', function () { open(false); });
      ${startOpen ? 'open(true);' : ''}
    })();
  </script>
  <noscript><style>.stage{display:none}.inside{display:block}</style></noscript>`;
  return page(l, t.title, body, script);
}

function renderGiftNotFound(lang) {
  const l = lang === 'ar' ? 'ar' : 'en';
  const t = TEXT[l];
  return page(l, t.notFoundTitle, `
    <section class="letter"><div class="heart">🎁</div><h2>${h(t.notFoundTitle)}</h2></section>
    <section class="card"><p>${h(t.notFound)}</p></section>`);
}

module.exports = { renderGiftPage, renderGiftNotFound };
