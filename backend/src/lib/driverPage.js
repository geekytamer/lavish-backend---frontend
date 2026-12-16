// The delivery company's / driver's page (1.33.0): GET /d/<code>.
//
// One page, no app and no sign-in, made for a phone in one hand. It loads the
// parcel from /api/driver/<code> and lets the driver: add their name, phone and
// company (kept on that phone for the next link), choose when they will
// arrive, share live location while driving, take the delivery photo, enter
// the receiver's name and delivery code, or report "Couldn't deliver".
//
// Everything the server sends is put on the page as text (never as HTML).
// Fonts: the phone's own. Thmanyah may only be used inside the app (licence).

const TEXT = {
  en: {
    dir: 'ltr', title: 'Lavish Look · Delivery', brand: 'Lavish Look', delivery: 'Delivery',
    order: 'Order', pieces: (n) => `${n} piece${n === 1 ? '' : 's'}`, paid: 'Paid online · collect nothing',
    gift: 'Gift · do not mention prices', receiver: 'Receiver', call: 'Call', whatsapp: 'WhatsApp',
    address: 'Delivery address', openMaps: 'Open in Google Maps', pickupFrom: 'Pick up from',
    customerNote: 'Customer note', you: 'You (driver)', yourName: 'Your name', yourPhone: 'Your phone',
    company: 'Delivery company', savedHint: 'Saved on this phone for next time', save: 'Save',
    saved: 'Saved', whenArrive: 'When will you arrive?', today: 'Today', tomorrow: 'Tomorrow', in2: 'In 2 days',
    orAbout: 'or in about', min: 'min', live: 'Share my live location',
    liveSub: 'The customer sees you on the map. Stops by itself at Delivered. Keep this page open while driving.',
    liveOn: 'Sharing', liveAgo: (s) => `updated ${s} s ago`, liveDenied: 'Location is blocked. Allow it for this site in your browser settings.',
    pickedUp: 'I picked it up', onWay: "I'm on my way", delivered: 'Delivered', confirm: 'Confirm delivery',
    cantDeliver: "Couldn't deliver?", proof: 'Delivery photo', proofSub: 'The parcel at the door or in the receiver’s hand',
    takePhoto: 'Take photo', addPhoto: 'Add', remove: 'Remove', receivedBy: 'Received by', receivedByHint: 'Name of the person who took it',
    code: 'Delivery code', codeSub: 'Ask the receiver for the 4 numbers in their Lavish Look app',
    whyNot: "Why couldn't you deliver?", other: 'Write the reason (optional)', newTime: 'New delivery time',
    sendUpdate: 'Send update', cancel: 'Cancel', steps: { ready: 'Ready', picked_up: 'Picked up', on_the_way: 'On the way', delivered: 'Delivered', failed: "Couldn't deliver" },
    doneTitle: 'Delivered. Thank you!', doneSub: 'The customer and the store have been told.',
    endedTitle: 'This delivery is finished', endedSub: 'This link no longer works. Ask the store if you need a new one.',
    badTitle: 'Link not found', badSub: 'Check the link the store sent you, or ask the store for a new one.',
    loading: 'Loading…', offline: 'No connection. Trying again…', error: 'Something went wrong. Please try again.',
    lang: 'العربية', uploading: 'Uploading…', needPhoto: 'Add a photo first', needName: 'Write who received it',
    needCode: 'Enter the 4-digit code', customerAsked: 'The customer asked for', expected: 'Expected',
  },
  ar: {
    dir: 'rtl', title: 'لافيش لوك · التوصيل', brand: 'لافيش لوك', delivery: 'التوصيل',
    order: 'طلب', pieces: (n) => `${n} قطعة`, paid: 'مدفوع أونلاين · لا تستلم أي مبلغ',
    gift: 'هدية · لا تذكر الأسعار', receiver: 'المستلم', call: 'اتصال', whatsapp: 'واتساب',
    address: 'عنوان التوصيل', openMaps: 'افتح في خرائط جوجل', pickupFrom: 'الاستلام من',
    customerNote: 'ملاحظة العميل', you: 'أنت (السائق)', yourName: 'اسمك', yourPhone: 'رقمك',
    company: 'شركة التوصيل', savedHint: 'محفوظ في هذا الجوال للمرة القادمة', save: 'حفظ',
    saved: 'تم الحفظ', whenArrive: 'متى توصل؟', today: 'اليوم', tomorrow: 'بكرة', in2: 'بعد يومين',
    orAbout: 'أو بعد حوالي', min: 'دقيقة', live: 'شارك موقعي المباشر',
    liveSub: 'العميل يشوفك على الخريطة. يتوقف تلقائياً عند التسليم. خلّ الصفحة مفتوحة وأنت تسوق.',
    liveOn: 'مشاركة', liveAgo: (s) => `آخر تحديث قبل ${s} ث`, liveDenied: 'الموقع مقفل. اسمح به لهذا الموقع من إعدادات المتصفح.',
    pickedUp: 'استلمت الطلب', onWay: 'أنا في الطريق', delivered: 'تم التسليم', confirm: 'تأكيد التسليم',
    cantDeliver: 'ما قدرت توصل؟', proof: 'صورة التسليم', proofSub: 'الطرد عند الباب أو بيد المستلم',
    takePhoto: 'التقط صورة', addPhoto: 'إضافة', remove: 'حذف', receivedBy: 'استلمها', receivedByHint: 'اسم الشخص اللي استلم',
    code: 'رمز التسليم', codeSub: 'اطلب من المستلم الأرقام الأربعة من تطبيق لافيش لوك',
    whyNot: 'ليش ما قدرت توصل؟', other: 'اكتب السبب (اختياري)', newTime: 'وقت التوصيل الجديد',
    sendUpdate: 'أرسل التحديث', cancel: 'إلغاء', steps: { ready: 'جاهز', picked_up: 'تم الاستلام', on_the_way: 'في الطريق', delivered: 'تم التوصيل', failed: 'تعذّر التوصيل' },
    doneTitle: 'تم التسليم. شكراً لك!', doneSub: 'تم إبلاغ العميل والمتجر.',
    endedTitle: 'انتهى هذا التوصيل', endedSub: 'هذا الرابط ما عاد يشتغل. اطلب من المتجر رابط جديد إذا تحتاج.',
    badTitle: 'الرابط غير صحيح', badSub: 'تأكد من الرابط اللي أرسله المتجر، أو اطلب رابط جديد.',
    loading: 'جاري التحميل…', offline: 'ما في اتصال. نحاول مرة ثانية…', error: 'صار خطأ. حاول مرة ثانية.',
    lang: 'English', uploading: 'جاري الرفع…', needPhoto: 'أضف صورة أولاً', needName: 'اكتب اسم المستلم',
    needCode: 'اكتب الرمز من 4 أرقام', customerAsked: 'العميل طلب', expected: 'الوقت المتوقع',
  },
};

const STYLE = `
:root{--ink:#141210;--muted:#66606F;--faint:#9C96A6;--line:#EAE4F1;--sand:#F5F1FA;--soft:#F1E8FA;--accent:#9255C8;--accentText:#7A3FB4;--light:#C7A2F0;--ok:#2F6B4F;--okSoft:#E6F2EC;--bad:#A13A32;--badSoft:#FBE9E7}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:#fff;color:var(--ink);font-family:system-ui,-apple-system,'Segoe UI','IBM Plex Sans Arabic',Tahoma,sans-serif;line-height:1.45;font-size:15px}
.wrap{max-width:520px;margin:0 auto;padding:12px 16px 120px}
.top{display:flex;align-items:center;gap:10px;margin:4px 0 12px}
.logo{width:36px;height:36px;border-radius:10px;background:var(--ink);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:13px;letter-spacing:-.5px;direction:ltr;flex:none}
.logo i{color:var(--light);font-style:normal}
.top b{display:block;font-size:16px}
.sub{color:var(--muted);font-size:13px}
.sp{flex:1}
.lang{border:1.5px solid var(--line);background:#fff;border-radius:16px;height:32px;padding:0 12px;font:inherit;font-size:13px;font-weight:600;color:var(--accentText)}
.card{border:1px solid var(--line);border-radius:16px;padding:13px 14px;margin-bottom:10px;background:#fff}
.card.hi{border-color:var(--light);background:#FCFAFE}
.lbl{font-size:11.5px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:var(--muted);margin-bottom:6px}
.big{font-size:16.5px;font-weight:700}
.mut{color:var(--muted);font-size:13.5px}
.row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.badge{display:inline-flex;align-items:center;gap:6px;min-height:28px;border-radius:14px;padding:3px 12px;font-size:13px;font-weight:600;margin:0 6px 10px 0}
.ok{background:var(--okSoft);color:var(--ok)}.acc{background:var(--soft);color:var(--accentText)}.bad{background:var(--badSoft);color:var(--bad)}
a.pill,button.pill{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:40px;border-radius:20px;padding:0 16px;font:inherit;font-size:14px;font-weight:600;text-decoration:none;border:0;cursor:pointer}
.pS{background:var(--soft);color:var(--accentText)}
.pO{background:#fff;border:1.5px solid var(--line)!important;color:var(--ink)}
.pA{background:var(--accent);color:#fff}
.pA[disabled]{opacity:.5}
.chips{display:flex;flex-wrap:wrap;gap:7px}
.chip{min-height:34px;border-radius:17px;padding:0 13px;border:1.5px solid var(--line);background:#fff;font:inherit;font-size:13.5px;font-weight:600;color:var(--ink)}
.chip.on{background:var(--accent);border-color:var(--accent);color:#fff}
input[type=text],input[type=tel],input[type=number],textarea{width:100%;min-height:44px;border:1.5px solid var(--line);border-radius:12px;padding:8px 12px;font:inherit;font-size:16px;margin-top:4px;background:#fff;color:var(--ink)}
input:focus,textarea:focus{outline:none;border-color:var(--accent)}
.fl{font-size:12.5px;color:var(--muted);margin-top:9px}
.steps{display:flex;margin:2px 0}
.st{flex:1;display:flex;flex-direction:column;align-items:center;position:relative;font-size:11px;font-weight:600;color:var(--faint);text-align:center}
.st .d{width:20px;height:20px;border-radius:10px;border:2px solid var(--line);background:#fff;margin-bottom:5px;z-index:1;display:flex;align-items:center;justify-content:center;color:#fff;font-size:12px}
.st.done{color:var(--ink)}.st.done .d{background:var(--accent);border-color:var(--accent)}
.st.now{color:var(--accentText)}.st.now .d{border-color:var(--accent);box-shadow:0 0 0 4px var(--soft)}
.st:not(:first-child):before{content:'';position:absolute;top:9px;inset-inline-end:50%;width:100%;height:2px;background:var(--line)}
.st.done:not(:first-child):before,.st.now:not(:first-child):before{background:var(--accent)}
.switch{position:relative;width:46px;height:28px;flex:none}
.switch input{opacity:0;width:0;height:0}
.switch span{position:absolute;inset:0;border-radius:14px;background:#D8D2DF;transition:.2s}
.switch span:after{content:'';position:absolute;top:3px;inset-inline-start:3px;width:22px;height:22px;border-radius:11px;background:#fff;transition:.2s}
.switch input:checked+span{background:var(--accent)}
.switch input:checked+span:after{inset-inline-start:21px}
.dot{width:8px;height:8px;border-radius:4px;background:var(--ok);display:inline-block}
.map{width:100%;height:150px;border:0;border-radius:12px;margin-top:8px;background:var(--sand)}
.photos{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
.photo{position:relative;width:96px;height:96px;border-radius:12px;overflow:hidden;background:var(--sand)}
.photo img{width:100%;height:100%;object-fit:cover}
.photo button{position:absolute;top:4px;inset-inline-end:4px;width:26px;height:26px;border-radius:13px;border:0;background:rgba(20,18,16,.7);color:#fff;font-size:15px}
.code{display:flex;gap:8px;direction:ltr}
.code input{width:52px;height:56px;text-align:center;font-size:24px;font-weight:700;padding:0}
.float{position:fixed;left:0;right:0;bottom:0;display:flex;justify-content:center;padding:30px 16px 18px;background:linear-gradient(rgba(255,255,255,0),#fff 45%);pointer-events:none}
.float .pill{pointer-events:auto;min-height:50px;border-radius:25px;padding:0 28px;font-size:16px;box-shadow:0 8px 22px rgba(146,85,200,.35)}
.link{background:none;border:0;font:inherit;font-weight:600;color:var(--accentText);padding:10px;display:block;margin:4px auto}
.sheet{position:fixed;inset:0;background:rgba(20,18,16,.4);display:flex;align-items:flex-end;justify-content:center;z-index:5}
.sheet>div{background:#fff;width:100%;max-width:520px;border-radius:24px 24px 0 0;padding:18px 18px 26px;max-height:92vh;overflow:auto}
.radio{display:flex;align-items:center;gap:10px;padding:11px 0;border-bottom:1px solid var(--line);font-size:15px}
.radio input{width:20px;height:20px;accent-color:var(--accent)}
.msg{text-align:center;padding:60px 16px}
.msg .ic{width:64px;height:64px;border-radius:20px;background:var(--soft);display:flex;align-items:center;justify-content:center;margin:0 auto 14px;font-size:30px;color:var(--accent)}
.toast{position:fixed;top:14px;left:50%;transform:translateX(-50%);background:var(--soft);color:var(--accentText);padding:10px 18px;border-radius:20px;font-weight:600;font-size:14px;z-index:9;box-shadow:0 6px 18px rgba(146,85,200,.2)}
.err{color:var(--bad);font-size:13px;margin-top:6px}
`;

// The page script. Builds everything with textContent (no HTML from data).
const SCRIPT = `
(function(){
var T = __TEXT__;
var lang = document.documentElement.lang === 'ar' ? 'ar' : 'en';
try { var saved = localStorage.getItem('ll_driver_lang'); if (saved === 'ar' || saved === 'en') lang = saved; } catch (e) {}
var token = location.pathname.split('/').filter(Boolean).pop();
var api = '/api/driver/' + encodeURIComponent(token);
var root = document.getElementById('app');
var data = null, state = { day: 0, win: null, minutes: '', etaTouched: false, showDeliver: false, receivedBy: '', code: '', busy: false };
var watchId = null, lastSent = 0, lastFix = null, wakeLock = null;

function t(k){ return T[lang][k]; }
function el(tag, attrs, kids){
  var e = document.createElement(tag);
  if (attrs) for (var k in attrs) {
    var v = attrs[k];
    if (v == null || v === false) continue;
    if (k === 'text') e.textContent = v;
    else if (k === 'cls') e.className = v;
    else if (k.slice(0,2) === 'on') e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  (kids || []).forEach(function(c){ if (c) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
  return e;
}
function toast(msg){
  var old = document.querySelector('.toast'); if (old) old.remove();
  var d = el('div', { cls: 'toast', text: msg, role: 'status' });
  document.body.appendChild(d); setTimeout(function(){ d.remove(); }, 2600);
}
function prefs(){ try { return JSON.parse(localStorage.getItem('ll_driver') || '{}'); } catch (e) { return {}; } }
function savePrefs(p){ try { localStorage.setItem('ll_driver', JSON.stringify(p)); } catch (e) {} }
function digits(p){ return String(p || '').replace(/[^0-9]/g, ''); }

function call(method, path, body, isForm){
  var opts = { method: method, headers: {} };
  if (body && !isForm) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  if (isForm) opts.body = body;
  return fetch(api + (path || ''), opts).then(function(r){
    return r.json().catch(function(){ return {}; }).then(function(j){ j.__status = r.status; return j; });
  });
}

// Muscat time is UTC+4 all year.
function muscatDate(addDays){
  var d = new Date(Date.now() + 4 * 3600000 + (addDays || 0) * 86400000);
  return d.toISOString().slice(0, 10);
}
var WINDOWS = [[10,12],[12,14],[14,16],[16,18],[18,20],[20,22]];
function winLabel(w){
  function h(x){ var hh = x % 12 || 12; return hh; }
  var pm = lang === 'ar' ? (w[1] > 12 ? ' م' : ' ص') : (w[1] > 12 ? ' PM' : ' AM');
  return h(w[0]) + '–' + h(w[1]) + pm;
}
function etaBody(){
  if (state.minutes) return { etaMinutes: Number(state.minutes) };
  if (!state.win) return {};
  var day = muscatDate(state.day);
  function at(hh){ return day + 'T' + (hh < 10 ? '0' : '') + hh + ':00:00+04:00'; }
  return { etaFrom: at(state.win[0]), etaTo: at(state.win[1]) };
}
function fmtEta(from, to){
  if (!to) return '';
  var o = { timeZone: 'Asia/Muscat' };
  var loc = lang === 'ar' ? 'ar-OM' : 'en-GB';
  var day = new Date(to).toLocaleDateString(loc, Object.assign({ weekday: 'long', day: 'numeric', month: 'short' }, o));
  function tm(x){ return new Date(x).toLocaleTimeString(loc, Object.assign({ hour: 'numeric', minute: '2-digit', hour12: true }, o)); }
  return day + ', ' + (from && from !== to ? tm(from) + '–' + tm(to) : tm(to));
}
function driverBody(){
  var p = prefs();
  return { driverName: p.name || undefined, driverPhone: p.phone || undefined, companyName: p.company || undefined };
}

function load(){
  return call('GET').then(function(j){
    if (j.__status === 200) { data = j.delivery; prefill(); render(); return; }
    if (j.__status === 410) return message('✓', t('endedTitle'), t('endedSub'));
    if (j.__status === 404 || j.__status === 429) return message('!', t('badTitle'), t('badSub'));
    message('!', t('error'), '');
  }).catch(function(){ message('…', t('offline'), ''); setTimeout(load, 5000); });
}
function prefill(){
  var p = prefs();
  // The store may have typed the driver; the phone's saved details win only when empty.
  if (!p.name && data.driverName) p.name = data.driverName;
  if (!p.phone && data.driverPhone) p.phone = data.driverPhone;
  if (!p.company && data.companyName) p.company = data.companyName;
  savePrefs(p);
}

function message(icon, title, sub){
  stopLive();
  root.textContent = '';
  root.appendChild(header());
  root.appendChild(el('div', { cls: 'msg' }, [el('div', { cls: 'ic', text: icon }), el('div', { cls: 'big', text: title }), el('p', { cls: 'mut', text: sub })]));
}

function header(){
  var sub = data ? (t('order') + ' #' + data.orderRef + (data.pieces ? ' · ' + T[lang].pieces(data.pieces) : '')) : '';
  return el('div', { cls: 'top' }, [
    el('div', { cls: 'logo' }, ['L', el('i', { text: 'L' })]),
    el('div', {}, [el('b', { text: t('brand') + ' · ' + t('delivery') }), el('div', { cls: 'sub', text: sub })]),
    el('div', { cls: 'sp' }),
    el('button', { cls: 'lang', text: t('lang'), onclick: function(){
      lang = lang === 'ar' ? 'en' : 'ar';
      try { localStorage.setItem('ll_driver_lang', lang); } catch (e) {}
      apply(); data ? render() : load();
    } }),
  ]);
}

function steps(){
  var order = ['ready', 'picked_up', 'on_the_way', 'delivered'];
  var cur = data.status === 'failed' ? 2 : order.indexOf(data.status);
  return el('div', { cls: 'card' }, [el('div', { cls: 'steps' }, order.map(function(s, i){
    var cls = 'st' + (i < cur || (i === cur && s === 'delivered') ? ' done' : i === cur ? ' now' : '');
    var name = i === 2 && data.status === 'failed' ? T[lang].steps.failed : T[lang].steps[s];
    return el('div', { cls: cls }, [el('div', { cls: 'd', text: i < cur ? '✓' : '' }), name]);
  }))]);
}

function receiverCard(){
  var r = data.receiver || {};
  var kids = [el('div', { cls: 'lbl', text: t('receiver') }), el('div', { cls: 'big', dir: 'auto', text: r.name || '—' })];
  var contact = [r.phone, r.email].filter(Boolean).join(' · ');
  if (contact) kids.push(el('div', { cls: 'mut', text: contact, dir: 'ltr', style: 'text-align:start' }));
  if (r.phone) kids.push(el('div', { cls: 'row', style: 'margin-top:9px' }, [
    el('a', { cls: 'pill pS', href: 'tel:' + r.phone.replace(/[^0-9+]/g, ''), text: '☎ ' + t('call') }),
    el('a', { cls: 'pill pS', href: 'https://wa.me/' + digits(r.phone), target: '_blank', rel: 'noopener', text: '✉ ' + t('whatsapp') }),
  ]));
  return el('div', { cls: 'card' }, kids);
}

function mapsLink(loc, text){
  var q = loc ? (loc.lat + ',' + loc.lng) : (text || '');
  return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);
}
function osmFrame(loc){
  var d = 0.006;
  var bbox = [loc.lng - d, loc.lat - d * 0.6, loc.lng + d, loc.lat + d * 0.6].join(',');
  return el('iframe', { cls: 'map', loading: 'lazy', title: 'map', referrerpolicy: 'no-referrer',
    src: 'https://www.openstreetmap.org/export/embed.html?bbox=' + encodeURIComponent(bbox) + '&layer=mapnik&marker=' + loc.lat + ',' + loc.lng });
}
function addressCard(){
  var kids = [el('div', { cls: 'lbl', text: t('address') }), el('div', { style: 'font-weight:600', dir: 'auto', text: data.address || '—' })];
  if (data.location) kids.push(osmFrame(data.location));
  kids.push(el('div', { style: 'margin-top:9px' }, [el('a', { cls: 'pill pO', href: mapsLink(data.location, data.address), target: '_blank', rel: 'noopener', text: '⌖ ' + t('openMaps') })]));
  return el('div', { cls: 'card' }, kids);
}
function noteCard(){
  if (!data.customerNote && !data.etaTo) return null;
  var kids = [];
  if (data.etaTo) kids.push(el('div', {}, [el('div', { cls: 'lbl', text: t('expected') }), el('div', { style: 'font-weight:600', text: fmtEta(data.etaFrom, data.etaTo) })]));
  if (data.customerNote) kids.push(el('div', { style: data.etaTo ? 'margin-top:10px' : '' }, [el('div', { cls: 'lbl', text: t('customerNote') }), el('div', { dir: 'auto', text: '“' + data.customerNote + '”' })]));
  return el('div', { cls: 'card hi' }, kids);
}
function storeCard(){
  var s = data.store || {};
  var line = [s.address, s.hours].filter(Boolean).join(' · ');
  var kids = [el('div', { cls: 'lbl', text: t('pickupFrom') }), el('div', { style: 'font-weight:700', dir: 'auto', text: s.name || '' })];
  if (line) kids.push(el('div', { cls: 'mut', text: line }));
  var btns = [];
  if (s.phone) btns.push(el('a', { cls: 'pill pO', href: 'tel:' + s.phone.replace(/[^0-9+]/g, ''), text: '☎ ' + t('call') }));
  if (s.location || s.address) btns.push(el('a', { cls: 'pill pO', href: mapsLink(s.location, s.address), target: '_blank', rel: 'noopener', text: '⌖ ' + t('openMaps') }));
  if (btns.length) kids.push(el('div', { cls: 'row', style: 'margin-top:9px' }, btns));
  return el('div', { cls: 'card' }, kids);
}
function youCard(){
  var p = prefs();
  function field(label, key, type){
    return [el('div', { cls: 'fl', text: label }), el('input', { type: type || 'text', value: p[key] || '', autocomplete: key === 'phone' ? 'tel' : 'name', maxlength: 60,
      oninput: function(e){ var q = prefs(); q[key] = e.target.value.trim(); savePrefs(q); } })];
  }
  var kids = [el('div', { cls: 'lbl', text: t('you') })]
    .concat(field(t('yourName'), 'name'), field(t('yourPhone'), 'phone', 'tel'), field(t('company'), 'company'));
  kids.push(el('div', { cls: 'row', style: 'margin-top:10px' }, [
    el('span', { cls: 'mut', style: 'flex:1', text: t('savedHint') }),
    el('button', { cls: 'pill pO', text: t('save'), onclick: function(){ send('/details', driverBody(), t('saved')); } }),
  ]));
  return el('div', { cls: 'card' }, kids);
}
function etaCard(){
  var days = [[0, t('today')], [1, t('tomorrow')], [2, t('in2')]];
  var dayChips = el('div', { cls: 'chips' }, days.map(function(d){
    return el('button', { cls: 'chip' + (state.day === d[0] && !state.minutes ? ' on' : ''), text: d[1], onclick: function(){ state.day = d[0]; state.minutes = ''; state.etaTouched = true; render(); } });
  }));
  var winChips = el('div', { cls: 'chips', style: 'margin-top:8px' }, WINDOWS.map(function(w){
    var on = state.win && state.win[0] === w[0] && !state.minutes;
    return el('button', { cls: 'chip' + (on ? ' on' : ''), text: winLabel(w), onclick: function(){ state.win = w; state.minutes = ''; state.etaTouched = true; render(); } });
  }));
  var mins = el('input', { type: 'number', inputmode: 'numeric', min: 1, max: 1440, value: state.minutes, style: 'width:80px;margin:0', oninput: function(e){ state.minutes = e.target.value; state.etaTouched = true; } });
  return el('div', { cls: 'card' }, [
    el('div', { cls: 'lbl', text: t('whenArrive') }), dayChips, winChips,
    el('div', { cls: 'row', style: 'margin-top:10px;color:var(--muted)' }, [t('orAbout'), mins, t('min')]),
  ]);
}
function liveCard(){
  var on = watchId != null;
  var sw = el('label', { cls: 'switch' }, [el('input', { type: 'checkbox', checked: on, onchange: function(e){ e.target.checked ? startLive() : stopLive(true); } }), el('span')]);
  var kids = [el('div', { cls: 'row' }, [el('div', { style: 'font-weight:700;flex:1', text: t('live') }), sw]), el('div', { cls: 'mut', style: 'margin-top:4px', text: t('liveSub') })];
  if (on) kids.push(el('div', { cls: 'row', style: 'margin-top:8px;color:var(--ok);font-weight:600;font-size:13px', id: 'liveinfo' }, [el('span', { cls: 'dot' }), t('liveOn')]));
  return el('div', { cls: 'card hi' }, kids);
}
function deliverCard(){
  var kids = [el('div', { cls: 'lbl', text: t('proof') }), el('div', { cls: 'mut', text: t('proofSub') })];
  var photos = el('div', { cls: 'photos' }, (data.photos || []).map(function(src, i){
    return el('div', { cls: 'photo' }, [el('img', { src: src, alt: '' }), el('button', { 'aria-label': t('remove'), text: '×', onclick: function(){ removePhoto(i); } })]);
  }));
  kids.push(photos);
  if ((data.photos || []).length < (data.maxPhotos || 3)) {
    var input = el('input', { type: 'file', accept: 'image/*', capture: 'environment', style: 'display:none', onchange: function(e){ if (e.target.files[0]) upload(e.target.files[0]); } });
    kids.push(input, el('button', { cls: 'pill pO', style: 'margin-top:9px', text: '📷 ' + ((data.photos || []).length ? t('addPhoto') : t('takePhoto')), onclick: function(){ input.click(); } }));
  }
  var card1 = el('div', { cls: 'card' }, kids);
  var card2 = el('div', { cls: 'card' }, [el('div', { cls: 'lbl', text: t('receivedBy') }),
    el('input', { type: 'text', value: state.receivedBy || (data.receiver && data.receiver.name) || '', placeholder: t('receivedByHint'), maxlength: 60, oninput: function(e){ state.receivedBy = e.target.value; } })]);
  var cards = [card1, card2];
  if (data.needCode) {
    var boxes = [0,1,2,3].map(function(i){
      return el('input', { type: 'text', inputmode: 'numeric', maxlength: 1, value: state.code.charAt(i) || '', 'aria-label': t('code') + ' ' + (i + 1),
        oninput: function(e){
          var v = e.target.value.replace(/[^0-9]/g, '').slice(-1); e.target.value = v;
          var arr = state.code.split(''); while (arr.length < 4) arr.push(''); arr[i] = v; state.code = arr.join('');
          if (v && e.target.nextSibling) e.target.nextSibling.focus();
        } });
    });
    cards.push(el('div', { cls: 'card' }, [el('div', { cls: 'lbl', text: t('code') }), el('div', { cls: 'mut', style: 'margin-bottom:9px', text: t('codeSub') }), el('div', { cls: 'code' }, boxes)]));
  }
  return cards;
}

function render(){
  var y = window.scrollY;
  root.textContent = '';
  root.appendChild(header());
  if (data.status === 'delivered') {
    stopLive();
    root.appendChild(steps());
    root.appendChild(el('div', { cls: 'msg', style: 'padding-top:30px' }, [el('div', { cls: 'ic', text: '✓' }), el('div', { cls: 'big', text: t('doneTitle') }), el('p', { cls: 'mut', text: t('doneSub') })]));
    return;
  }
  var badges = el('div', {});
  if (data.paid) badges.appendChild(el('span', { cls: 'badge ok', text: '✓ ' + t('paid') }));
  if (data.isGift) badges.appendChild(el('span', { cls: 'badge acc', text: '🎁 ' + t('gift') }));
  if (data.status === 'failed') badges.appendChild(el('span', { cls: 'badge bad', text: T[lang].steps.failed + (data.failReasonLabel ? ': ' + (lang === 'ar' ? data.failReasonLabelAr : data.failReasonLabel) : '') }));
  root.appendChild(badges);
  root.appendChild(steps());
  var main;
  if (data.status === 'ready') {
    [receiverCard(), addressCard(), noteCard(), youCard(), storeCard()].forEach(function(c){ if (c) root.appendChild(c); });
    main = el('button', { cls: 'pill pA', text: '🚚 ' + t('pickedUp'), onclick: function(){ step('picked_up'); } });
  } else if (state.showDeliver) {
    deliverCard().forEach(function(c){ root.appendChild(c); });
    root.appendChild(el('button', { cls: 'link', text: t('cancel'), onclick: function(){ state.showDeliver = false; render(); } }));
    main = el('button', { cls: 'pill pA', text: '✓ ' + t('confirm'), onclick: confirmDelivery });
  } else {
    [noteCard(), etaCard(), liveCard(), receiverCard(), addressCard()].forEach(function(c){ if (c) root.appendChild(c); });
    root.appendChild(el('button', { cls: 'link', text: '⚠ ' + t('cantDeliver'), onclick: failSheet }));
    root.appendChild(youCard());
    if (data.status === 'picked_up') main = el('button', { cls: 'pill pA', text: '➜ ' + t('onWay'), onclick: function(){ step('on_the_way'); } });
    else main = el('button', { cls: 'pill pA', text: '✓ ' + t('delivered'), onclick: function(){ state.showDeliver = true; render(); window.scrollTo(0, 0); } });
  }
  root.appendChild(el('div', { cls: 'float' }, [main]));
  window.scrollTo(0, y);
}

function send(path, body, okText){
  if (state.busy) return Promise.resolve();
  state.busy = true;
  return call('POST', path, body).then(function(j){
    state.busy = false;
    if (j.__status === 410) return message('✓', t('endedTitle'), t('endedSub'));
    if (j.__status >= 400) { toast(j.error || t('error')); return; }
    if (j.delivery) data = j.delivery;
    if (okText) toast(okText);
    render();
  }).catch(function(){ state.busy = false; toast(t('offline')); });
}
function step(status, extra){
  var body = Object.assign({ status: status }, driverBody(), state.etaTouched ? etaBody() : {}, extra || {});
  return send('/step', body).then(function(){ state.etaTouched = false; if (status === 'on_the_way' && watchId == null && data && data.status === 'on_the_way') startLive(); });
}
function confirmDelivery(){
  if (!(data.photos || []).length) return toast(t('needPhoto'));
  var who = (state.receivedBy || (data.receiver && data.receiver.name) || '').trim();
  if (!who) return toast(t('needName'));
  if (data.needCode && state.code.length !== 4) return toast(t('needCode'));
  step('delivered', { receivedBy: who, code: data.needCode ? state.code : undefined });
}
function failSheet(){
  var reason = 'no_answer', text = '', day = 1, win = WINDOWS[2];
  var box = el('div', {});
  var sheet = el('div', { cls: 'sheet', onclick: function(e){ if (e.target === sheet) sheet.remove(); } }, [box]);
  function draw(){
    box.textContent = '';
    box.appendChild(el('div', { cls: 'big', style: 'margin-bottom:6px', text: t('whyNot') }));
    (data.reasons || []).forEach(function(r){
      box.appendChild(el('label', { cls: 'radio' }, [el('input', { type: 'radio', name: 'r', checked: reason === r.id, onchange: function(){ reason = r.id; } }), lang === 'ar' ? r.labelAr : r.label]));
    });
    box.appendChild(el('input', { type: 'text', placeholder: t('other'), value: text, maxlength: 200, oninput: function(e){ text = e.target.value; } }));
    box.appendChild(el('div', { cls: 'lbl', style: 'margin-top:14px', text: t('newTime') }));
    box.appendChild(el('div', { cls: 'chips' }, [[0, t('today')], [1, t('tomorrow')], [2, t('in2')]].map(function(d){
      return el('button', { cls: 'chip' + (day === d[0] ? ' on' : ''), text: d[1], onclick: function(){ day = d[0]; draw(); } });
    })));
    box.appendChild(el('div', { cls: 'chips', style: 'margin-top:8px' }, WINDOWS.map(function(w){
      return el('button', { cls: 'chip' + (win === w ? ' on' : ''), text: winLabel(w), onclick: function(){ win = w; draw(); } });
    })));
    box.appendChild(el('div', { cls: 'row', style: 'margin-top:16px;justify-content:flex-end' }, [
      el('button', { cls: 'pill pO', text: t('cancel'), onclick: function(){ sheet.remove(); } }),
      el('button', { cls: 'pill pA', text: t('sendUpdate'), onclick: function(){
        var d = muscatDate(day);
        function at(hh){ return d + 'T' + (hh < 10 ? '0' : '') + hh + ':00:00+04:00'; }
        sheet.remove();
        stopLive(true);
        step('failed', { reason: reason, reasonText: text || undefined, etaFrom: at(win[0]), etaTo: at(win[1]) });
      } }),
    ]));
  }
  draw();
  document.body.appendChild(sheet);
}

// Photo: made smaller on the phone (long side 1600 px) before upload.
function upload(file){
  toast(t('uploading'));
  shrink(file).then(function(blob){
    var fd = new FormData(); fd.append('file', blob, 'delivery.jpg');
    return call('POST', '/photos', fd, true);
  }).then(function(j){
    if (j.__status >= 400) return toast(j.error || t('error'));
    data.photos = j.photos; render();
  }).catch(function(){ toast(t('error')); });
}
function shrink(file){
  return new Promise(function(resolve){
    var img = new Image();
    img.onload = function(){
      var max = 1600, w = img.naturalWidth, h = img.naturalHeight, s = Math.min(1, max / Math.max(w, h));
      var c = document.createElement('canvas'); c.width = Math.round(w * s); c.height = Math.round(h * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      c.toBlob(function(b){ resolve(b || file); }, 'image/jpeg', 0.85);
      URL.revokeObjectURL(img.src);
    };
    img.onerror = function(){ resolve(file); };
    img.src = URL.createObjectURL(file);
  });
}
function removePhoto(i){
  fetch(api + '/photos/' + i, { method: 'DELETE' }).then(function(r){ return r.json(); }).then(function(j){ if (j.photos) { data.photos = j.photos; render(); } });
}

// Live location: sent at most every 20 seconds while the page is open.
function startLive(){
  if (!navigator.geolocation) return toast(t('liveDenied'));
  if (watchId != null) return;
  watchId = navigator.geolocation.watchPosition(function(pos){
    lastFix = { lat: pos.coords.latitude, lng: pos.coords.longitude };
    if (Date.now() - lastSent > 20000) sendFix();
  }, function(err){ if (err.code === 1) { toast(t('liveDenied')); stopLive(); render(); } }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
  if (navigator.wakeLock) navigator.wakeLock.request('screen').then(function(l){ wakeLock = l; }).catch(function(){});
  render();
}
function sendFix(){
  if (!lastFix) return;
  lastSent = Date.now();
  call('POST', '/location', lastFix).then(function(j){
    if (j.__status === 409 || j.__status === 410) { stopLive(); render(); }
    var info = document.getElementById('liveinfo');
    if (info) info.lastChild.textContent = t('liveOn') + ' · ' + T[lang].liveAgo(0);
  }).catch(function(){});
}
function stopLive(tell){
  if (watchId != null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
  if (wakeLock) { try { wakeLock.release(); } catch (e) {} wakeLock = null; }
  if (tell) call('POST', '/location', { live: false }).catch(function(){});
}
setInterval(function(){
  if (watchId != null && lastFix && Date.now() - lastSent > 20000) sendFix();
  var info = document.getElementById('liveinfo');
  if (info && lastSent) info.lastChild.textContent = t('liveOn') + ' · ' + T[lang].liveAgo(Math.round((Date.now() - lastSent) / 1000));
}, 5000);
// The customer may change the time or leave a note: check every minute.
setInterval(function(){
  if (!data || state.busy || state.showDeliver || document.querySelector('.sheet') || document.activeElement && document.activeElement.tagName === 'INPUT') return;
  call('GET').then(function(j){ if (j.__status === 200) { var keep = data.photos; data = j.delivery; data.photos = data.photos || keep; render(); } else if (j.__status === 410) message('✓', t('endedTitle'), t('endedSub')); }).catch(function(){});
}, 60000);

function apply(){
  document.documentElement.lang = lang;
  document.documentElement.dir = T[lang].dir;
  document.title = T[lang].title;
}
apply();
root.appendChild(el('p', { cls: 'mut', style: 'text-align:center;padding:40px', text: t('loading') }));
load();
})();
`;

/** The page's HTML. It holds no parcel data: the script loads it with the code. */
function renderDriverPage({ lang = 'en' } = {}) {
  const l = lang === 'ar' ? 'ar' : 'en';
  // Functions in TEXT become small functions in the page.
  const textJs = `{${Object.entries(TEXT).map(([k, obj]) => `${JSON.stringify(k)}:{${Object.entries(obj).map(([kk, vv]) => (
    `${JSON.stringify(kk)}:${typeof vv === 'function' ? vv.toString() : JSON.stringify(vv)}`
  )).join(',')}}`).join(',')}}`.replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="${l}" dir="${TEXT[l].dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<meta name="theme-color" content="#141210">
<title>${TEXT[l].title}</title>
<style>${STYLE}</style>
</head>
<body>
<div class="wrap" id="app"></div>
<script>${SCRIPT.replace('__TEXT__', () => textJs)}</script>
</body>
</html>`;
}

module.exports = { renderDriverPage, TEXT };
