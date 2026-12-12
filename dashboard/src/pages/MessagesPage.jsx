// Admin "Messages" (dashboard 1.18.0, server 1.17.0): the words of the
// notifications customers and stores get, in English and Arabic. The same
// words go to the app's notification list, the phone notification and, for
// customers, the email. An empty field keeps our default words.
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageCircle, RotateCcw, Save } from 'lucide-react';
import { errorMessage, useApiClient } from '../lib/api.js';
import { useToast } from '../context/toast-context.js';
import { Segmented } from '../components/Segmented.jsx';
import { ErrorState, SkeletonRows } from '../components/States.jsx';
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
};

// What each {word} becomes, with an example for the preview.
const WORDS = {
  order: { help: t("order number"), en: '#4F2A9C1B', ar: '#4F2A9C1B' },
  total: { help: t("order total"), en: 'OMR 42.000', ar: '42.000 ر.ع' },
  store: { help: t("store name (in order messages: only when the order has several stores)"), en: 'Noor Abayas', ar: 'Noor Abayas' },
  from_store: { help: t("“from Noor Abayas” when the order has several stores, otherwise nothing"), en: ' from Noor Abayas', ar: ' من Noor Abayas' },
  sender: { help: t("name of the person who sent the gift"), en: 'Aisha', ar: 'Aisha' },
  gift_message: { help: t("the gift card message"), en: ' “Happy Eid!”', ar: ' “عيد سعيد!”' },
  name: { help: t("name of the person who gets the gift"), en: 'Maryam', ar: 'Maryam' },
  count: { help: t("number of pieces"), en: '2', ar: '2' },
  amount: { help: t("the store's amount"), en: 'OMR 42.000', ar: '42.000 ر.ع' },
  products: { help: t("product names"), en: 'Lace Cuff Abaya', ar: 'Lace Cuff Abaya' },
  gift: { help: t("gift note for the store, only for gifts"), en: '', ar: '' },
};

const FIELDS = ['titleEn', 'titleAr', 'bodyEn', 'bodyAr'];

function fill(template, lang) {
  return String(template || '')
    .replace(/\{([a-z_]+)\}/g, (all, w) => (WORDS[w] ? WORDS[w][lang] : all))
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ · \./g, '.')
    .replace(/ ([.,،])/g, '$1')
    .trim();
}

const unknownWords = (text, vars) => [...String(text || '').matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]).filter((w) => !vars.includes(w));

export function MessagesPage() {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const [who, setWho] = useState('customer');
  // null = nothing changed yet (show what the server has).
  const [draft, setDraft] = useState(null);

  const query = useQuery({ queryKey: ['admin-messages', api.base], queryFn: () => api.get('/admin/messages').then((d) => d.messages || []) });
  const messages = useMemo(() => query.data || [], [query.data]);

  const saved = useMemo(() => Object.fromEntries(messages.map((m) => [m.key, { ...m.custom }])), [messages]);
  const texts = draft ?? saved;
  const dirty = draft !== null;

  const save = useMutation({
    mutationFn: () => api.put('/admin/messages', { texts }),
    onSuccess: (data) => {
      notify({ type: 'success', message: t("Messages saved. New notifications use these words.") });
      setDraft(null);
      qc.setQueryData(['admin-messages', api.base], data.messages || []);
    },
    onError: (err) => notify({ type: 'error', message: errorMessage(err) }),
  });

  const edit = (key, field, value) => {
    setDraft((prev) => {
      const all = prev ?? saved;
      return { ...all, [key]: { ...(all[key] || {}), [field]: value } };
    });
  };
  const reset = (key) => setDraft((prev) => ({ ...(prev ?? saved), [key]: {} }));

  const shown = messages.filter((m) => m.who === who);

  return (
    <div className="stack gap-lg">
      <div className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">{t("Notifications")}</p>
            <h3>{t("Message words")}</h3>
            <p className="muted xs">
              {t("Change the words of the messages in English and Arabic. They are used in the app's notification list, the phone notification and the customer's email. Leave a field empty to keep our words.")}
            </p>
            <p className="muted xs">
              {t("WhatsApp messages are not here: Meta must approve every WhatsApp text, so they are changed in WhatsApp Manager.")}
            </p>
          </div>
          <button type="button" className="btn brand" onClick={() => save.mutate()} disabled={save.isPending || !dirty}>
            {save.isPending ? <span className="spinner" /> : <Save size={16} />} {dirty ? t("Save messages") : t("Saved")}
          </button>
        </div>
        <Segmented
          ariaLabel={t("Who gets the message")}
          value={who}
          onChange={setWho}
          options={[
            { value: 'customer', label: t("To customers") },
            { value: 'store', label: t("To stores") },
          ]}
        />
      </div>

      {query.isLoading ? (
        <SkeletonRows rows={4} height={140} />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : (
        shown.map((m) => {
          const mine = texts[m.key] || {};
          const value = (f) => mine[f] || '';
          const final = (f) => mine[f] || m.defaults[f];
          const changed = FIELDS.some((f) => mine[f]);
          const bad = [...new Set(FIELDS.flatMap((f) => unknownWords(value(f), m.vars)))];
          return (
            <div key={m.key} className="card">
              <div className="card-head">
                <div>
                  <h3><MessageCircle size={16} /> {NAMES[m.key] || m.key}</h3>
                  <p className="muted xs">
                    {t("Words you can use:")}{' '}
                    {m.vars.map((w) => (
                      <span key={w} className="pill subtle" style={{ marginInlineEnd: 4 }} title={WORDS[w]?.help}>{`{${w}}`} {WORDS[w] ? `= ${WORDS[w].help}` : ''}</span>
                    ))}
                  </p>
                </div>
                {changed ? (
                  <button type="button" className="btn" onClick={() => reset(m.key)}><RotateCcw size={15} /> {t("Use our words")}</button>
                ) : <span className="pill subtle">{t("Our words")}</span>}
              </div>
              <div className="form two">
                <label className="label">
                  {t("Title (English)")}
                  <input className="input" maxLength={120} value={value('titleEn')} placeholder={m.defaults.titleEn} onChange={(e) => edit(m.key, 'titleEn', e.target.value)} />
                </label>
                <label className="label">
                  {t("Title (Arabic)")}
                  <input className="input" dir="rtl" maxLength={120} value={value('titleAr')} placeholder={m.defaults.titleAr} onChange={(e) => edit(m.key, 'titleAr', e.target.value)} />
                </label>
                <label className="label">
                  {t("Text (English)")}
                  <textarea className="input" rows={3} maxLength={400} value={value('bodyEn')} placeholder={m.defaults.bodyEn} onChange={(e) => edit(m.key, 'bodyEn', e.target.value)} />
                </label>
                <label className="label">
                  {t("Text (Arabic)")}
                  <textarea className="input" dir="rtl" rows={3} maxLength={400} value={value('bodyAr')} placeholder={m.defaults.bodyAr} onChange={(e) => edit(m.key, 'bodyAr', e.target.value)} />
                </label>
              </div>
              {bad.length ? (
                <p className="field-error">{t("These words are not known and will show as typed: {0}", { 0: bad.map((w) => `{${w}}`).join(', ') })}</p>
              ) : null}
              <p className="eyebrow" style={{ marginTop: 12 }}>{t("Example")}</p>
              <div className="form two">
                <div className="muted xs" style={{ background: 'var(--surface-2, #f6f4f1)', padding: 10, borderRadius: 10 }}>
                  <strong>{fill(final('titleEn'), 'en')}</strong><br />{fill(final('bodyEn'), 'en')}
                </div>
                <div className="muted xs" dir="rtl" style={{ background: 'var(--surface-2, #f6f4f1)', padding: 10, borderRadius: 10 }}>
                  <strong>{fill(final('titleAr'), 'ar')}</strong><br />{fill(final('bodyAr'), 'ar')}
                </div>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
