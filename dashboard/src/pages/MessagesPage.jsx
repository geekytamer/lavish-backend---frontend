// Admin "Messages" (dashboard 1.19.0, server 1.19.0).
//   Phone app     the words of every notification (phone + app list / bell)
//   Email         only the 2 store emails: new order, and "we paid you" + PDF invoice
//   WhatsApp      (1.44.0) from the Lavish Look number once the server has the
//                 WhatsApp key; sends the phone app words; a switch per message
//   Send to many  one message to all customers, all stores or everyone; 5 s to
//                 cancel before it goes out, and Resend for past ones (1.27.0)
// Each message has a "Send" switch. An empty field keeps our default words.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail, MessageCircle, Pencil, RotateCcw, Save, Send, Smartphone, X } from 'lucide-react';
import { clsx } from 'clsx';
import { errorMessage, useApiClient } from '../lib/api.js';
import { useToast } from '../context/toast-context.js';
import { Segmented } from '../components/Segmented.jsx';
import { ConfirmDialog } from '../components/Modal.jsx';
import { ErrorState, SkeletonRows } from '../components/States.jsx';
import { formatDateTime } from '../lib/formatters.jsx';
import { t } from '../i18n/index.js';

const NAMES = {
  order_placed: t("Order placed and paid"),
  order_processing: t("Order is being prepared"),
  order_shipped: t("Order is on its way"),
  order_delivered: t("Order delivered"),
  order_cancelled: t("Order cancelled"),
  gift_received: t("Gift received (person who gets the gift)"),
  gift_sent: t("Gift sent on WhatsApp (buyer)"),
  gift_share: t("Gift link to share (buyer)"),
  store_new_order: t("New order (to the store)"),
  store_new_products: t("New products from a store the customer follows"),
  store_payout_paid: t("We paid you (to the store)"),
  delivery_on_way: t("Driver is on the way (delivery link)"),
  delivery_failed: t("Driver couldn't deliver (delivery link)"),
  store_delivery_update: t("Delivery update from the driver (to the store)"),
};

// What each {word} becomes, with an example for the preview.
const WORDS = {
  order: { help: t("order number"), en: '#4F2A9C1B', ar: '#4F2A9C1B' },
  total: { help: t("order total"), en: 'OMR 42.000', ar: '42.000 ر.ع' },
  store: { help: t("store name"), en: 'Noor Abayas', ar: 'Noor Abayas' },
  from_store: { help: t("“from Noor Abayas” when the order has several stores, otherwise nothing"), en: ' from Noor Abayas', ar: ' من Noor Abayas' },
  sender: { help: t("name of the person who sent the gift"), en: 'Aisha', ar: 'Aisha' },
  gift_message: { help: t("the gift card message"), en: ' “Happy Eid!”', ar: ' “عيد سعيد!”' },
  name: { help: t("name of the person who gets the gift"), en: 'Maryam', ar: 'Maryam' },
  count: { help: t("number of pieces"), en: '2', ar: '2' },
  amount: { help: t("the amount"), en: 'OMR 412.500', ar: '412.500 ر.ع' },
  products: { help: t("product names"), en: 'Lace Cuff Abaya', ar: 'Lace Cuff Abaya' },
  gift: { help: t("gift note for the store, only for gifts"), en: '', ar: '' },
  period: { help: t("the dates paid for"), en: '2026-12-01 to 2026-12-07', ar: '2026-12-01 إلى 2026-12-07' },
  reference: { help: t("bank reference, when typed"), en: ' Reference: BM-88217.', ar: ' المرجع: BM-88217.' },
  driver: { help: t("driver or delivery company name"), en: 'Salim', ar: 'Salim' },
  eta: { help: t("expected arrival time, when the driver set one"), en: ' Expected today, 2:00 pm–4:00 pm.', ar: ' الوصول المتوقع: اليوم، 2:00–4:00 م' },
  reason: { help: t("why the driver couldn't deliver"), en: 'No answer on the phone', ar: 'لم يتم الرد على الهاتف' },
  step: { help: t("the delivery step"), en: 'Picked up', ar: 'تم الاستلام' },
  note: { help: t("extra words from the driver, when any"), en: '', ar: '' },
};

// The fields of each channel: [field, label, multi-line, max].
const CHANNEL_FIELDS = {
  app: [['title', t("Title"), false, 120], ['body', t("Text"), true, 400]],
  email: [['emailSubject', t("Subject"), false, 120], ['emailHeading', t("Heading"), false, 120], ['emailBody', t("Text"), true, 800]],
  // 1.44.0: WhatsApp sends the phone app words (one template approved by Meta).
  whatsapp: [],
};

function fill(template, lang) {
  return String(template || '')
    .replace(/\{([a-z_]+)\}/g, (all, w) => (WORDS[w] ? WORDS[w][lang] : all))
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ · \./g, '.')
    .replace(/ ([.,،])/g, '$1')
    .trim();
}

const unknownWords = (text, vars) => [...String(text || '').matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]).filter((w) => !vars.includes(w));

function SendSwitch({ on, onChange, disabled, label }) {
  return (
    <label className="switch" style={{ opacity: disabled ? 0.5 : 1 }}>
      <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

function PhonePreview({ title, body, lang }) {
  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} style={{ background: '#fff', border: '1px solid #eee', borderRadius: 18, padding: '10px 12px', boxShadow: '0 2px 8px rgba(60,20,100,.08)' }}>
      <div className="row gap-xs muted xs" style={{ alignItems: 'center', marginBottom: 4 }}>
        <span style={{ width: 20, height: 20, borderRadius: 5, background: '#111', color: '#c7a2f0', fontWeight: 800, fontSize: 9, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>LL</span>
        <strong style={{ color: '#111' }}>{lang === 'ar' ? 'لافيش لوك' : 'Lavish Look'}</strong> · {lang === 'ar' ? 'الآن' : 'now'}
      </div>
      <div style={{ fontWeight: 700, fontSize: 14 }}>{title}</div>
      <div style={{ fontSize: 13, color: '#333', whiteSpace: 'pre-line' }}>{body}</div>
    </div>
  );
}

const WHO_ROWS = [
  [t("Customer: order steps"), '✓', '—', '✓'],
  [t("Customer: invoice (PDF)"), '—', '—', '✓'],
  [t("Customer: gifts"), '✓', '—', '✓'],
  [t("Customer: problems"), '✓', '—', '✓'],
  [t("Store: new order + PDF + customer mobile"), t("✓ bell"), '✓', '✓'],
  [t("Store: problems (complaints)"), t("✓ bell"), '—', '✓'],
  [t("Store: we paid you + PDF invoice"), t("✓ bell"), '✓', '✓'],
  [t("Admin: new orders, stores to pay"), t("✓ bell"), '—', '—'],
];

function WhoGetsWhat({ whatsappReady }) {
  return (
    <div className="card">
      <h3>{t("Who gets what")}</h3>
      <table className="data-table" style={{ marginTop: 8 }}>
        <thead><tr><th>{t("Message")}</th><th>{t("Phone app")}</th><th>{t("Email")}</th><th>WhatsApp</th></tr></thead>
        <tbody>
          {WHO_ROWS.map(([name, app, mail, wa]) => (
            <tr key={name}>
              <td>{name}</td>
              <td className="font-bold" style={{ color: app === '—' ? '#bbb' : '#1a8f4c' }}>{app}</td>
              <td className="font-bold" style={{ color: mail === '—' ? '#bbb' : '#1a8f4c' }}>{mail}</td>
              {whatsappReady ? <td className="font-bold" style={{ color: wa === '—' ? '#bbb' : '#1a8f4c' }}>{wa}</td> : <td className="muted">{t("off")}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted xs">{t("“Bell” is the notification list in the dashboard. Phone notifications show even when the app is closed.")}</p>
    </div>
  );
}

// 1.27.0: after "Send now" the message waits 5 seconds with a Cancel button
// before it really goes out, and every past message can be sent again.
const COUNTDOWN = 5;

function Broadcast() {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const empty = { to: 'customers', titleEn: '', titleAr: '', bodyEn: '', bodyAr: '', link: '', whatsapp: false };
  const [form, setForm] = useState(empty);
  // The message waiting for "Send" in the dialog: the form, or a past one to resend.
  const [confirm, setConfirm] = useState(null);
  // The message counting down before it is sent: { msg, left }.
  const [pending, setPending] = useState(null);
  const timer = useRef(null);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const info = useQuery({ queryKey: ['broadcast', api.base], queryFn: () => api.get('/admin/broadcast') });
  const reach = info.data?.reach || {};
  const countFor = (to) => (to === 'customers' ? reach.customers : to === 'stores' ? reach.stores : (reach.customers || 0) + (reach.stores || 0)) || 0;
  const count = countFor(form.to);
  // 1.44.0: WhatsApp numbers the message can reach.
  const waFor = (to) => (to === 'customers' ? reach.whatsappCustomers : to === 'stores' ? reach.whatsappStores : (reach.whatsappCustomers || 0) + (reach.whatsappStores || 0)) || 0;
  const whatsappReady = Boolean(info.data?.whatsappReady);
  const dailyLimit = info.data?.whatsappDailyLimit || 250;
  // Meta's Marketing price for Oman numbers (rate card of 1 Oct 2026), about US$0.034 each.
  const waCost = (n) => `~US$${(n * 0.0341).toFixed(2)}`;
  const send = useMutation({
    mutationFn: (msg) => api.post('/admin/broadcast', msg),
    onSuccess: (d, msg) => {
      notify({ type: 'success', message: t("Sent to {0} customers and {1} stores.", { 0: d.customers, 1: d.stores }) + (d.whatsapp != null ? ` ${t("WhatsApp: {0} numbers, going out now.", { 0: d.whatsapp })}` : '') });
      if (!msg.resendOf) setForm(empty);
      qc.invalidateQueries({ queryKey: ['broadcast', api.base] });
    },
    onError: (err) => notify({ type: 'error', message: errorMessage(err) }),
  });

  useEffect(() => () => clearInterval(timer.current), []);
  const stop = () => { clearInterval(timer.current); timer.current = null; };
  const start = (msg) => {
    setConfirm(null);
    stop();
    let left = COUNTDOWN;
    setPending({ msg, left });
    timer.current = setInterval(() => {
      left -= 1;
      if (left <= 0) {
        stop();
        setPending(null);
        send.mutate(msg);
      } else {
        setPending({ msg, left });
      }
    }, 1000);
  };
  const cancel = () => {
    stop();
    setPending(null);
    notify({ type: 'info', message: t("Cancelled. Nothing was sent.") });
  };
  const resendMsg = (s) => ({
    to: s.to, titleEn: s.titleEn, titleAr: s.titleAr || '', bodyEn: s.bodyEn || '', bodyAr: s.bodyAr || '', link: s.link || '', whatsapp: Boolean(s.viaWhatsapp), resendOf: s.at,
  });
  const busy = !!pending || send.isPending;

  const toLabel = { customers: t("All customers"), stores: t("All stores"), everyone: t("Everyone") };
  return (
    <div className="stack gap-lg">
      <div className="card">
        <h3><Send size={16} /> {t("Send a message to many people")}</h3>
        <p className="muted xs">{t("Customers get it on their phone and in the app. Stores see it in the dashboard bell. Demo accounts are left out.")}</p>
        <div className="label" style={{ marginTop: 10 }}>
          {t("Send to")}
          <Segmented ariaLabel={t("Send to")} value={form.to} onChange={(v) => set({ to: v })} options={Object.entries(toLabel).map(([value, label]) => ({ value, label }))} />
          <span className="field-hint">{info.isLoading ? '' : t("{0} accounts", { 0: count })}</span>
        </div>
        <div className="form two">
          <label className="label">{t("Title (English)")}<input className="input" maxLength={80} value={form.titleEn} onChange={(e) => set({ titleEn: e.target.value })} /></label>
          <label className="label">{t("Title (Arabic)")}<input className="input" dir="rtl" maxLength={80} value={form.titleAr} onChange={(e) => set({ titleAr: e.target.value })} /></label>
          <label className="label">{t("Text (English)")}<textarea className="input" rows={3} maxLength={300} value={form.bodyEn} onChange={(e) => set({ bodyEn: e.target.value })} /></label>
          <label className="label">{t("Text (Arabic)")}<textarea className="input" dir="rtl" rows={3} maxLength={300} value={form.bodyAr} onChange={(e) => set({ bodyAr: e.target.value })} /></label>
        </div>
        <label className="row gap-sm" style={{ alignItems: 'flex-start', marginTop: 10, opacity: whatsappReady ? 1 : 0.6 }}>
          <input type="checkbox" checked={form.whatsapp && whatsappReady} disabled={!whatsappReady} onChange={(e) => set({ whatsapp: e.target.checked })} style={{ marginTop: 3 }} />
          <span>
            <strong>{t("Also send on WhatsApp")}</strong>{whatsappReady ? <span className="muted xs"> · {t("{0} numbers", { 0: waFor(form.to) })}</span> : <span className="muted xs"> · {t("off until WhatsApp is connected")}</span>}
            <span className="muted xs" style={{ display: 'block' }}>{t("From the Lavish Look number. WhatsApp counts this as an advert: Meta charges more for each message, people can tap Stop, and sending too often can lower the number's rating. Use it for real news only.")}</span>
            {whatsappReady ? <span className="muted xs" style={{ display: 'block' }}>{t("Cost about {0}. At most {1} people a day (Meta's limit for the number): the rest goes the next day by itself.", { 0: waCost(waFor(form.to)), 1: dailyLimit })}</span> : null}
          </span>
        </label>
        {form.titleEn ? (
          <div className="form two" style={{ marginTop: 8 }}>
            <PhonePreview title={form.titleEn} body={form.bodyEn} lang="en" />
            <PhonePreview title={form.titleAr || form.titleEn} body={form.titleAr ? form.bodyAr : form.bodyEn} lang="ar" />
          </div>
        ) : null}
        <div style={{ marginTop: 12 }}>
          <button type="button" className="btn brand" disabled={!form.titleEn.trim() || busy} onClick={() => setConfirm(form)}>
            <Send size={15} /> {t("Send now")}
          </button>
        </div>
      </div>
      <div className="card">
        <h3>{t("Sent before")}</h3>
        {(info.data?.sent || []).length ? (
          <table className="data-table">
            <thead><tr><th>{t("When")}</th><th>{t("To")}</th><th>{t("Title")}</th><th>{t("Customers")}</th><th>{t("Stores")}</th><th aria-label={t("Actions")} /></tr></thead>
            <tbody>
              {info.data.sent.map((s) => (
                <tr key={s.at}>
                  <td>{formatDateTime(s.at)}{s.resendOf ? <span className="muted xs"> · {t("sent again")}</span> : null}</td>
                  <td>
                    {toLabel[s.to] || s.to}
                    {s.whatsappProgress ? (
                      <span className="muted xs" style={{ display: 'block' }}>
                        {t("WhatsApp: {0} sent, {1} waiting, {2} failed", { 0: s.whatsappProgress.sent, 1: s.whatsappProgress.waiting, 2: s.whatsappProgress.failed })}
                      </span>
                    ) : null}
                  </td>
                  <td>{s.titleEn}{s.titleAr ? <span className="muted"> · {s.titleAr}</span> : null}</td>
                  <td>{s.customers}</td>
                  <td>{s.stores}</td>
                  <td>
                    <div className="row gap-xs" style={{ justifyContent: 'flex-end' }}>
                      <button type="button" className="btn ghost sm" disabled={busy} onClick={() => setConfirm(resendMsg(s))}>
                        <RotateCcw size={14} /> {t("Resend")}
                      </button>
                      <button type="button" className="icon-btn" title={t("Copy into the form to change it")}
                        onClick={() => { const { resendOf: _r, ...m } = resendMsg(s); setForm(m); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>
                        <Pencil size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="muted xs">{t("Nothing sent yet.")}</p>}
      </div>
      <ConfirmDialog
        open={!!confirm}
        title={confirm?.resendOf ? t("Send again to {0}?", { 0: toLabel[confirm?.to] }) : t("Send to {0}?", { 0: toLabel[confirm?.to] })}
        message={`${t("{0} accounts get this message. You have {1} seconds to cancel after you press Send.", { 0: countFor(confirm?.to), 1: COUNTDOWN })}${confirm?.whatsapp && whatsappReady ? ` ${t("It also goes to {0} WhatsApp numbers (cost about {1}).", { 0: waFor(confirm?.to), 1: waCost(waFor(confirm?.to)) })}` : ''}`}
        confirmLabel={confirm?.resendOf ? t("Send again") : t("Send now")}
        busy={send.isPending}
        onConfirm={() => start(confirm)}
        onCancel={() => setConfirm(null)}
      />
      {pending ? (
        <div className="send-countdown" role="status" aria-live="assertive">
          <span className="send-countdown-ring" style={{ '--p': pending.left / COUNTDOWN }}><b>{pending.left}</b></span>
          <span className="stack" style={{ minWidth: 0 }}>
            <strong>{t("Sending in {0} seconds…", { 0: pending.left })}</strong>
            <span className="muted xs truncate">{pending.msg.titleEn} · {toLabel[pending.msg.to]}</span>
          </span>
          <button type="button" className="btn danger" onClick={cancel}><X size={15} /> {t("Cancel")}</button>
        </div>
      ) : null}
    </div>
  );
}

export function MessagesPage() {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const [channel, setChannel] = useState('app');
  const [who, setWho] = useState('customer');
  // null = nothing changed yet (show what the server has).
  const [draft, setDraft] = useState(null);

  const query = useQuery({ queryKey: ['admin-messages', api.base], queryFn: () => api.get('/admin/messages') });
  const messages = useMemo(() => query.data?.messages || [], [query.data]);
  const whatsappReady = Boolean(query.data?.whatsappReady);
  const saved = useMemo(() => Object.fromEntries(messages.map((m) => [m.key, { ...m.custom }])), [messages]);
  const texts = draft ?? saved;
  const dirty = draft !== null;

  const save = useMutation({
    mutationFn: () => api.put('/admin/messages', { texts }),
    onSuccess: (data) => {
      notify({ type: 'success', message: t("Messages saved. New notifications use these words.") });
      setDraft(null);
      qc.setQueryData(['admin-messages', api.base], data);
    },
    onError: (err) => notify({ type: 'error', message: errorMessage(err) }),
  });

  const edit = (key, field, value) => {
    setDraft((prev) => {
      const all = prev ?? saved;
      return { ...all, [key]: { ...(all[key] || {}), [field]: value } };
    });
  };
  const reset = (key, fields) => setDraft((prev) => {
    const all = prev ?? saved;
    const next = { ...(all[key] || {}) };
    fields.forEach((f) => { delete next[`${f}En`]; delete next[`${f}Ar`]; });
    return { ...all, [key]: next };
  });

  const fields = CHANNEL_FIELDS[channel] || [];
  const shown = messages.filter((m) => m.channels?.[channel] && (channel === 'email' || m.who === who));

  return (
    <div className="stack gap-lg">
      <div className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">{t("Notifications")}</p>
            <h3>{t("Messages")}</h3>
            <p className="muted xs">{t("Change the words in English and Arabic. Leave a field empty to keep our words.")}</p>
          </div>
          {channel !== 'send' ? (
            <button type="button" className="btn brand" onClick={() => save.mutate()} disabled={save.isPending || !dirty}>
              {save.isPending ? <span className="spinner" /> : <Save size={16} />} {dirty ? t("Save messages") : t("Saved")}
            </button>
          ) : null}
        </div>
        <Segmented
          ariaLabel={t("Channel")}
          value={channel}
          onChange={setChannel}
          options={[
            { value: 'app', label: t("Phone app"), icon: Smartphone },
            { value: 'email', label: t("Email"), icon: Mail },
            { value: 'whatsapp', label: whatsappReady ? t("WhatsApp") : t("WhatsApp (off)"), icon: MessageCircle },
            { value: 'send', label: t("Send to many"), icon: Send },
          ]}
        />
      </div>

      {channel === 'send' ? <Broadcast /> : (
        <div className="row gap-lg" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <div className="stack gap-lg" style={{ flex: '2 1 520px', minWidth: 0 }}>
            {channel === 'app' || channel === 'whatsapp' ? (
              <Segmented ariaLabel={t("Who gets the message")} value={who} onChange={setWho}
                options={[{ value: 'customer', label: t("To customers") }, { value: 'store', label: t("To stores") }]} />
            ) : null}
            {channel === 'email' ? (
              <p className="muted xs">{t("Only stores get emails: a new order, and “we paid you” with the payment invoice as a PDF. Customers get no emails, only the phone app.")}</p>
            ) : null}
            {channel === 'whatsapp' ? (
              whatsappReady ? (
                <div className="card" style={{ background: '#effaf3', borderColor: '#bfe5cc' }}>
                  <strong>{t("WhatsApp is on.")}</strong>
                  <p className="muted xs">{t("Messages go from the Lavish Look WhatsApp number, with the same words as the phone app (change them in Phone app). Customers also get the invoice as a PDF when an order is paid. Switch off any message you don't want on WhatsApp.")}</p>
                </div>
              ) : (
                <div className="card" style={{ background: '#fffdf3', borderColor: '#f1e3b0' }}>
                  <strong>{t("WhatsApp is off.")}</strong>
                  <p className="muted xs">{t("Nothing is sent on WhatsApp until the Lavish Look number is connected on the server. You can already choose which messages will go.")}</p>
                </div>
              )
            ) : null}
            {query.isLoading ? (
              <SkeletonRows rows={4} height={140} />
            ) : query.isError ? (
              <ErrorState error={query.error} onRetry={() => query.refetch()} />
            ) : (
              shown.map((m) => {
                const mine = texts[m.key] || {};
                const value = (f) => mine[f] || '';
                const final = (f) => mine[f] || m.defaults[f] || '';
                const changed = fields.some(([f]) => mine[`${f}En`] || mine[`${f}Ar`]);
                const bad = [...new Set(fields.flatMap(([f]) => [...unknownWords(value(`${f}En`), m.vars), ...unknownWords(value(`${f}Ar`), m.vars)]))];
                const offField = channel === 'email' ? 'emailOff' : 'appOff';
                // WhatsApp: "New in" (waOffByDefault) is off until switched on (waOn).
                const waField = m.waOffByDefault ? 'waOn' : 'waOff';
                const on = channel === 'whatsapp' ? (m.waOffByDefault ? mine.waOn === true : !mine.waOff) : !mine[offField];
                return (
                  <div key={m.key} className={clsx('card', !on && 'muted')}>
                    <div className="card-head">
                      <div>
                        <h3>{NAMES[m.key] || m.key}</h3>
                        <p className="muted xs">
                          {t("Words you can use:")}{' '}
                          {m.vars.map((w) => (
                            <span key={w} className="pill subtle" style={{ marginInlineEnd: 4 }} title={WORDS[w]?.help}>{`{${w}}`} {WORDS[w] ? `= ${WORDS[w].help}` : ''}</span>
                          ))}
                        </p>
                      </div>
                      <div className="row gap-sm" style={{ alignItems: 'center' }}>
                        {changed ? <button type="button" className="btn" onClick={() => reset(m.key, fields.map(([f]) => f))}><RotateCcw size={15} /> {t("Use our words")}</button> : null}
                        <SendSwitch on={on} label={t("Send")}
                          onChange={(v) => (channel === 'whatsapp' ? edit(m.key, waField, m.waOffByDefault ? v : !v) : edit(m.key, offField, !v))} />
                      </div>
                    </div>
                    <div className="form two">
                      {fields.map(([f, label, multi, max]) => ['En', 'Ar'].map((lang) => {
                        const props = {
                          className: 'input', maxLength: max, value: value(`${f}${lang}`), placeholder: m.defaults[`${f}${lang}`] || '',
                          dir: lang === 'Ar' ? 'rtl' : undefined, onChange: (e) => edit(m.key, `${f}${lang}`, e.target.value),
                        };
                        return (
                          <label key={f + lang} className="label">
                            {lang === 'En' ? t("{0} (English)", { 0: label }) : t("{0} (Arabic)", { 0: label })}
                            {multi ? <textarea rows={3} {...props} /> : <input {...props} />}
                          </label>
                        );
                      }))}
                    </div>
                    {bad.length ? <p className="field-error">{t("These words are not known and will show as typed: {0}", { 0: bad.map((w) => `{${w}}`).join(', ') })}</p> : null}
                    <p className="eyebrow" style={{ marginTop: 12 }}>{t("Example")}</p>
                    <div className="form two">
                      {['en', 'ar'].map((lang) => {
                        const L = lang === 'ar' ? 'Ar' : 'En';
                        if (channel === 'app') return <PhonePreview key={lang} lang={lang} title={fill(final(`title${L}`), lang)} body={fill(final(`body${L}`), lang)} />;
                        if (channel === 'email') {
                          return (
                            <div key={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'} className="muted xs" style={{ background: '#f6f4f9', padding: 10, borderRadius: 10 }}>
                              <div>{t("Subject:")} <strong>{fill(final(`emailSubject${L}`), lang)}</strong></div>
                              <div style={{ fontSize: 15, fontWeight: 700, color: '#111', margin: '6px 0' }}>{fill(final(`emailHeading${L}`), lang)}</div>
                              <div>{fill(final(`emailBody${L}`), lang)}</div>
                              {m.key === 'store_payout_paid' ? <div style={{ marginTop: 6 }}>📎 Lavish-Look-payment.pdf</div> : null}
                            </div>
                          );
                        }
                        // The approved template `lavish_account_notice` around the phone app words
                        // (customer messages about an order use `lavish_order_info`, with the order number).
                        const title = fill(final(`title${L}`), lang);
                        const body = fill(final(`body${L}`), lang);
                        const text = lang === 'ar'
                          ? `إشعار بخصوص حسابك في لافيش لوك: *${title}*\n\n${body}\n\nافتح تطبيق لافيش لوك لمعرفة التفاصيل.`
                          : `Notice about your Lavish Look account: *${title}*\n\n${body}\n\nOpen the Lavish Look app for the details.`;
                        return <div key={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'} className="xs" style={{ background: '#e7f8ec', padding: 10, borderRadius: 10, whiteSpace: 'pre-line' }}>{text}</div>;
                      })}
                    </div>
                  </div>
                );
              })
            )}
          </div>
          <div style={{ flex: '1 1 300px' }}><WhoGetsWhat whatsappReady={whatsappReady} /></div>
        </div>
      )}
    </div>
  );
}
