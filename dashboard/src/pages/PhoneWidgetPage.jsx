// "Phone widget" (dashboard 1.22.0, server 1.22.0): the admin chooses what the
// app's home screen widget shows on customers' phones: which products, the
// banner, the title (English + Arabic) and the look (white, black, purple).
// Saved with PUT /content/phone-widget.
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Save, Trash2, Type, Upload } from 'lucide-react';
import { clsx } from 'clsx';
import { errorMessage, uploadFile, useApiClient } from '../lib/api.js';
import { useToast } from '../context/toast-context.js';
import { useImageCropper } from '../components/ImageCropper.jsx';
import { ImageBox } from '../components/ImageBox.jsx';
import { Segmented } from '../components/Segmented.jsx';
import { Switch } from '../components/ProductEditor.jsx';
import { DEFAULT_BANNER_STYLE, bannerStyle, readableOn } from '../lib/bannerStyle.js';
import { ErrorState, SkeletonRows } from '../components/States.jsx';
import { formatCurrencyStr } from '../lib/formatters.jsx';
import { BannerWords, ProductPicker } from '../components/BlockParts.jsx';
import { t } from '../i18n/index.js';

const MAX = 4;
const BANNER_ASPECT = 2;

const SOURCES = [
  { value: 'newest', label: t("Newest") },
  { value: 'trending', label: t("Trending (most viewed this week)") },
  { value: 'best_selling', label: t("Best-selling") },
  { value: 'most_liked', label: t("Most liked") },
  { value: 'on_sale', label: t("On sale") },
  { value: 'store', label: t("One store") },
  { value: 'manual', label: t("I choose them") },
];
const LOOKS = [
  { value: 'white', label: t("White"), swatch: '#FFFFFF' },
  { value: 'black', label: t("Black"), swatch: '#141210' },
  { value: 'purple', label: t("Purple"), swatch: '#9255C8' },
];

function splitLink(link = '') {
  const i = link.indexOf(':');
  return i > 0 ? { type: link.slice(0, i), target: link.slice(i + 1) } : { type: '', target: '' };
}

const DEFAULTS = {
  source: 'newest', productIds: [], vendorId: null, bannerMode: 'ads', banner: null,
  titleEn: 'New arrivals', titleAr: 'وصل حديثاً', look: 'white',
  showPrice: true, showOldPrice: true, showStore: true, allowFollowing: true,
};

export function PhoneWidgetPage() {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const { cropFile, cropperModal } = useImageCropper();

  const widgetQ = useQuery({ queryKey: ['phone-widget', api.base], queryFn: () => api.get('/content/phone-widget') });
  const vendorsQ = useQuery({ queryKey: ['vendors', api.base], queryFn: () => api.get('/vendors').then((d) => d.vendors || []) });
  const productsQ = useQuery({ queryKey: ['products-all', api.base], queryFn: () => api.get('/products').then((d) => d.products || []) });
  const vendors = useMemo(() => vendorsQ.data || [], [vendorsQ.data]);
  const products = useMemo(() => (productsQ.data || []).filter((p) => (p.status || 'active') === 'active'), [productsQ.data]);
  const vendorName = (id) => vendors.find((v) => v.id === id)?.name || '';

  const [form, setForm] = useState(DEFAULTS);
  const [dirty, setDirty] = useState(false);
  const [synced, setSynced] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [wordsOpen, setWordsOpen] = useState(false);
  if (widgetQ.data && widgetQ.data !== synced) {
    setSynced(widgetQ.data);
    setForm({ ...DEFAULTS, ...(widgetQ.data.settings || {}) });
    setDirty(false);
  }
  const set = (patch) => { setForm((f) => ({ ...f, ...patch })); setDirty(true); };
  const setBanner = (patch) => set({ banner: { ...(form.banner || {}), ...patch } });

  const save = useMutation({
    mutationFn: () => api.put('/content/phone-widget', form),
    onSuccess: () => {
      setDirty(false);
      notify({ type: 'success', message: t("Widget saved. Phones show it the next time the app refreshes the widget.") });
      qc.invalidateQueries({ queryKey: ['phone-widget', api.base] });
    },
    onError: (err) => notify({ type: 'error', message: errorMessage(err) }),
  });

  const pickBanner = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    let cropped;
    try {
      cropped = await cropFile(file, { aspect: BANNER_ASPECT, cropShape: 'rect', label: t("Widget banner") });
    } catch {
      return; // cancelled
    }
    setUploading(true);
    try {
      const url = await uploadFile(api, cropped);
      if (url) {
        set({
          bannerMode: 'custom',
          banner: { link: '', titleEn: '', titleAr: '', subtitleEn: '', subtitleAr: '', ctaEn: '', ctaAr: '', style: { ...DEFAULT_BANNER_STYLE }, ...(form.banner || {}), imageUrl: url },
        });
      }
    } catch (err) {
      notify({ type: 'error', message: errorMessage(err) });
    } finally {
      setUploading(false);
    }
  };

  // Products for the preview: worked out here for the choices we can (so the
  // preview changes at once), otherwise what the server sends for the saved choice.
  const saved = widgetQ.data?.settings || {};
  const serverPreview = widgetQ.data?.preview || {};
  const previewProducts = useMemo(() => {
    const newest = [...products].sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    if (form.source === 'manual') return form.productIds.map((id) => products.find((p) => p.id === id)).filter(Boolean);
    if (form.source === 'store') return newest.filter((p) => p.vendor_id === form.vendorId).slice(0, MAX);
    if (form.source === 'newest') return newest.slice(0, MAX);
    if (form.source === 'on_sale') return newest.filter((p) => Number(p.compare_at_price) > Number(p.price)).slice(0, MAX);
    if (saved.source === form.source && serverPreview.products) return serverPreview.products;
    return newest.slice(0, MAX);
  }, [products, form.source, form.productIds, form.vendorId, saved.source, serverPreview.products]);

  const previewBanner = form.bannerMode === 'none'
    ? null
    : form.bannerMode === 'custom' && form.banner?.imageUrl
      ? { image_url: form.banner.imageUrl, ...form.banner }
      : serverPreview.banner && saved.bannerMode === 'ads' ? serverPreview.banner : null;

  if (widgetQ.isLoading) return <div className="card"><SkeletonRows rows={6} /></div>;
  if (widgetQ.isError) return <ErrorState error={widgetQ.error} onRetry={() => widgetQ.refetch()} />;

  const link = splitLink(form.banner?.link || '');
  const setLink = (type, target = '') => setBanner({ link: type ? `${type}:${target}` : '' });

  return (
    <div className="stack gap-lg">
      <div className="card">
        <div className="card-head" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div>
            <p className="eyebrow">{t("Phone home screen")}</p>
            <h3>{t("Phone widget")}</h3>
            <p className="muted xs">{t("What customers see on their phone home screen, without opening the app. Customers add it themselves: they hold the home screen, tap +, and pick Lavish Look.")}</p>
          </div>
          <button type="button" className="btn brand" onClick={() => save.mutate()} disabled={save.isPending || !dirty}>
            {save.isPending ? <span className="spinner" /> : <Save size={16} />} {dirty ? t("Save and publish") : t("Saved")}
          </button>
        </div>
      </div>

      <div className="hb-layout pw-layout">
        <div className="stack gap-lg" style={{ minWidth: 0 }}>
          <div className="card stack gap-sm">
            <h4>{t("1. Products on the widget")}</h4>
            <p className="muted xs">{t("The small widget shows 1, the medium 2 and the large 4.")}</p>
            <div className="hb-chips">
              {SOURCES.map((s) => (
                <button key={s.value} type="button" className={clsx('hb-chip', form.source === s.value && 'on')} onClick={() => set({ source: s.value })}>{s.label}</button>
              ))}
            </div>
            {form.source === 'manual' ? (
              <ProductPicker value={form.productIds} onChange={(productIds) => set({ productIds })} products={products} vendorName={vendorName} max={MAX} />
            ) : null}
            {form.source === 'store' ? (
              <label className="label">
                {t("Store")}
                <select className="input" value={form.vendorId || ''} onChange={(e) => set({ vendorId: e.target.value || null })}>
                  <option value="">{t("Choose a store…")}</option>
                  {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select>
              </label>
            ) : null}
            <Switch
              checked={form.allowFollowing}
              onChange={(allowFollowing) => set({ allowFollowing })}
              title={t("Let customers choose \"Stores I follow\"")}
              help={t("A small widget with new products from the stores each customer follows.")}
            />
          </div>

          <div className="card stack gap-sm">
            <h4>{t("2. Banner")}</h4>
            <p className="muted xs">{t("Shown on the medium and large widget.")}</p>
            <Segmented
              ariaLabel={t("Banner")}
              value={form.bannerMode}
              onChange={(bannerMode) => set({ bannerMode })}
              options={[
                { value: 'ads', label: t("My first live ad") },
                { value: 'custom', label: t("My own picture") },
                { value: 'none', label: t("No banner") },
              ]}
            />
            {form.bannerMode === 'ads' ? <p className="muted xs">{t("Uses the first live ad from App content & ads, with its words and colours.")}</p> : null}
            {form.bannerMode === 'custom' ? (
              <div className="stack gap-sm">
                <p className="muted xs">{t("Picture size: {0} (the cropper keeps the right shape).", { 0: '1600×800' })}</p>
                {form.banner?.imageUrl ? (
                  <div className={clsx('hb-banner', wordsOpen && 'has-words')}>
                    <ImageBox src={form.banner.imageUrl} alt="" rounded={10} style={{ aspectRatio: String(BANNER_ASPECT) }} />
                    <div className="stack gap-xs" style={{ flex: 1, minWidth: 0 }}>
                      <label className="label">
                        {t("Tapping it opens")}
                        <select className="input" value={link.type} onChange={(e) => setLink(e.target.value)}>
                          <option value="">{t("The app")}</option>
                          <option value="store">{t("A store")}</option>
                          <option value="product">{t("A product")}</option>
                          <option value="tag">{t("A tag")}</option>
                        </select>
                      </label>
                      {link.type === 'store' ? (
                        <select className="input" value={link.target} onChange={(e) => setLink('store', e.target.value)}>
                          <option value="">{t("Choose a store…")}</option>
                          {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                        </select>
                      ) : link.type === 'product' ? (
                        <select className="input" value={link.target} onChange={(e) => setLink('product', e.target.value)}>
                          <option value="">{t("Choose a product…")}</option>
                          {products.map((p) => <option key={p.id} value={p.id}>{p.name}{vendorName(p.vendor_id) ? ` (${vendorName(p.vendor_id)})` : ''}</option>)}
                        </select>
                      ) : link.type === 'tag' ? (
                        <input className="input" value={link.target} placeholder={t("e.g. Abayas")} onChange={(e) => setLink('tag', e.target.value)} />
                      ) : null}
                      <div className="row gap-xs" style={{ flexWrap: 'wrap' }}>
                        <button type="button" className={clsx('btn ghost sm', wordsOpen && 'active')} onClick={() => setWordsOpen((v) => !v)}>
                          <Type size={14} /> {t("Words and colours")}
                        </button>
                        <label className={clsx('btn ghost sm', uploading && 'disabled')}>
                          {uploading ? <span className="spinner" /> : <Upload size={14} />} {t("Change picture")}
                          <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={uploading} onChange={pickBanner} />
                        </label>
                        <button type="button" className="icon-btn danger" onClick={() => set({ banner: null, bannerMode: 'ads' })} title={t("Remove")}><Trash2 size={14} /></button>
                      </div>
                    </div>
                    {wordsOpen ? <BannerWords banner={form.banner} aspect={BANNER_ASPECT} showButton onChange={setBanner} /> : null}
                  </div>
                ) : (
                  <label className={clsx('btn ghost', uploading && 'disabled')} style={{ alignSelf: 'flex-start' }}>
                    {uploading ? <span className="spinner" /> : <Upload size={15} />} {t("Add a picture")}
                    <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={uploading} onChange={pickBanner} />
                  </label>
                )}
              </div>
            ) : null}
          </div>

          <div className="card stack gap-sm">
            <h4>{t("3. Title and look")}</h4>
            <div className="form two">
              <label className="label">
                {t("Title (English)")}
                <input className="input" maxLength={30} value={form.titleEn} onChange={(e) => set({ titleEn: e.target.value })} />
              </label>
              <label className="label">
                {t("Title (Arabic)")}
                <input className="input" dir="rtl" maxLength={30} value={form.titleAr} onChange={(e) => set({ titleAr: e.target.value })} />
              </label>
            </div>
            <span className="label">{t("Look")}</span>
            <div className="pw-looks">
              {LOOKS.map((l) => (
                <button key={l.value} type="button" className={clsx('pw-look', form.look === l.value && 'on')} onClick={() => set({ look: l.value })}>
                  <span className="pw-dot" style={{ background: l.swatch }} /> {l.label}
                </button>
              ))}
            </div>
            <Switch checked={form.showPrice} onChange={(showPrice) => set({ showPrice })} title={t("Show the price")} />
            <Switch checked={form.showOldPrice} onChange={(showOldPrice) => set({ showOldPrice })} title={t("Show the old price and -%")} />
            <Switch checked={form.showStore} onChange={(showStore) => set({ showStore })} title={t("Show the store name")} />
          </div>
          <p className="muted xs">{t("Phones update the widget each time the customer opens the app.")}</p>
        </div>

        <WidgetPreview form={form} products={previewProducts} banner={previewBanner} vendorName={vendorName} />
      </div>
      {cropperModal}
    </div>
  );
}

/** The widget as phones show it: small, medium or large, English or Arabic. */
function WidgetPreview({ form, products, banner, vendorName }) {
  const [size, setSize] = useState('large');
  const [lang, setLang] = useState('en');
  const ar = lang === 'ar';
  const count = size === 'small' ? 1 : size === 'medium' ? 2 : 4;
  const list = products.slice(0, count);
  const photo = (p) => p?.imageUrl || p?.image_url;
  const title = ar ? form.titleAr || form.titleEn : form.titleEn;
  const off = (p) => (p.compare_at_price > p.price ? Math.round((1 - p.price / p.compare_at_price) * 100) : 0);

  const tile = (p, big) => (
    <div key={p.id} className="pw-tile">
      <div className={clsx('pw-photo', big && 'big')}>
        {photo(p) ? <img src={photo(p)} alt="" /> : null}
        {form.showOldPrice && off(p) ? <span className="pw-tag">-{off(p)}%</span> : null}
      </div>
      {form.showStore ? <span className="pw-store"><bdi>{vendorName(p.vendor_id)}</bdi></span> : null}
      {form.showPrice ? <b className="pw-price"><bdi>{formatCurrencyStr(p.price)}</bdi></b> : null}
    </div>
  );

  const bannerBox = (big) => {
    if (!banner) return null;
    const s = bannerStyle(banner.style);
    const bt = (ar ? banner.titleAr || banner.titleEn : banner.titleEn) || '';
    const cta = (ar ? banner.ctaAr || banner.ctaEn : banner.ctaEn) || (ar ? 'تسوّق الآن' : 'Shop now');
    const a = Math.round((s.coverStrength / 100) * 255).toString(16).padStart(2, '0');
    return (
      <div className={clsx('pw-banner', big && 'big')}>
        {banner.image_url ? <img src={banner.image_url} alt="" /> : null}
        {bt ? (
          <div className="pw-cap" style={{ background: `linear-gradient(to top, ${s.coverColor}${a}, transparent)` }}>
            <strong style={{ color: s.textColor }}>{bt}</strong>
            <em style={{ background: s.buttonColor, color: readableOn(s.buttonColor) }}>{cta}</em>
          </div>
        ) : null}
      </div>
    );
  };

  let body;
  if (!list.length && !banner) {
    body = <p className="pw-empty">{t("Nothing to show yet: pick products above.")}</p>;
  } else if (size === 'small') {
    const p = list[0];
    body = (
      <div className="pw-small">
        {p && photo(p) ? <img src={photo(p)} alt="" /> : null}
        <div className="pw-small-cap">
          <span className="pw-new">{ar ? 'جديد' : 'NEW IN'}</span>
          {p && form.showStore ? <strong><bdi>{vendorName(p.vendor_id)}</bdi></strong> : null}
          {p && form.showPrice ? <b><bdi>{formatCurrencyStr(p.price)}</bdi></b> : null}
        </div>
      </div>
    );
  } else if (size === 'medium') {
    body = <div className="pw-medium">{bannerBox(false)}<div className="pw-tiles">{list.map((p) => tile(p, true))}</div></div>;
  } else {
    body = (
      <div className="pw-large">
        <div className="pw-head"><span className="pw-mark" /><strong>{title}</strong><i>{ar ? 'عرض الكل' : 'See all'}</i></div>
        {bannerBox(true)}
        <div className="pw-tiles">{list.map((p) => tile(p, false))}</div>
      </div>
    );
  }

  return (
    <aside className="hb-preview" aria-label={t("Phone preview")}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
        <p className="eyebrow" style={{ margin: 0 }}>{t("Phone preview")}</p>
        <Segmented ariaLabel={t("Preview language")} value={lang} onChange={setLang} options={[{ value: 'en', label: 'EN' }, { value: 'ar', label: 'AR' }]} />
      </div>
      <Segmented ariaLabel={t("Widget size")} value={size} onChange={setSize} options={[{ value: 'small', label: t("Small") }, { value: 'medium', label: t("Medium") }, { value: 'large', label: t("Large") }]} />
      <div className="pw-wall">
        <div className={clsx('pw-widget', `look-${form.look}`, `size-${size}`)} dir={ar ? 'rtl' : 'ltr'}>{body}</div>
      </div>
    </aside>
  );
}
