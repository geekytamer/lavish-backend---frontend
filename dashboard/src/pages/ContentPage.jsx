import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarRange, Edit, Eye, Hash, Image as ImageIcon, LayoutGrid, Megaphone, MousePointerClick,
  Pause, Play, Plus, Tags, Trash2, Upload,
} from 'lucide-react';
import { clsx } from 'clsx';
import { errorMessage, uploadFile, useApiClient } from '../lib/api.js';
import { IMAGE_SPECS } from '../lib/images.js';
import { useToast } from '../context/toast-context.js';
import { compactNumber, formatCurrencyStr, formatDateTime } from '../lib/formatters.jsx';
import { StatCard } from '../components/StatCard.jsx';
import { Modal, ConfirmDialog } from '../components/Modal.jsx';
import { Segmented } from '../components/Segmented.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/States.jsx';
import { ImageBox } from '../components/ImageBox.jsx';
import { useImageCropper } from '../components/ImageCropper.jsx';
import { BannerPreview, BannerStyleFields } from '../components/BannerStyle.jsx';
import { DEFAULT_BANNER_STYLE, bannerStyle } from '../lib/bannerStyle.js';
import { t } from '../i18n/index.js';

const PRICING = { flat: t("Flat fee"), cpm: t("Per 1,000 views"), cpc: t("Per click") };
const STATUS = {
  active: ['success', t("Live")],
  scheduled: ['info', t("Scheduled")],
  paused: ['subtle', t("Paused")],
  expired: ['danger', t("Ended")],
};
const LINK_TYPES = [
  { value: '', label: t("Nothing") },
  { value: 'store', label: t("A store") },
  { value: 'product', label: t("A product") },
  { value: 'tag', label: t("A tag") },
];

const emptyPromo = {
  title: '', subtitle: '', imageUrl: '', cta: '', link: '', sortOrder: 0, location: 'home',
  titleAr: '', subtitleAr: '', ctaAr: '', style: { ...DEFAULT_BANNER_STYLE },
  startAt: '', endAt: '', priority: 0, vendorId: '', pricingModel: 'flat', rate: 0, budget: 0, active: true,
};

// <input type="datetime-local"> works in the admin's local time; the API stores UTC.
function localToUtc(local) {
  if (!local) return '';
  const d = new Date(local);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}
function utcToLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function splitLink(link = '') {
  const i = link.indexOf(':');
  const type = i > 0 ? link.slice(0, i) : '';
  if (['store', 'product', 'tag'].includes(type)) return { type, target: link.slice(i + 1) };
  return { type: link ? 'other' : '', target: link };
}

const promoToForm = (p) => ({
  title: p.title || '',
  subtitle: p.subtitle || '',
  imageUrl: p.image_url || p.imageUrl || '',
  cta: p.cta || '',
  titleAr: p.title_ar || '',
  subtitleAr: p.subtitle_ar || '',
  ctaAr: p.cta_ar || '',
  style: bannerStyle(p),
  link: p.link || '',
  sortOrder: p.sort_order ?? p.sortOrder ?? 0,
  location: p.location || 'home',
  startAt: utcToLocalInput(p.start_at),
  endAt: utcToLocalInput(p.end_at),
  priority: p.priority ?? 0,
  vendorId: p.vendor_id || '',
  pricingModel: p.pricing_model || 'flat',
  rate: p.rate ?? 0,
  budget: p.budget ?? 0,
  active: Boolean(p.active),
});

function validatePromo(f) {
  const e = {};
  if (!f.title.trim()) e.title = t("Give the campaign a title.");
  if (f.startAt && f.endAt && new Date(f.endAt) <= new Date(f.startAt)) e.endAt = t("The end must be after the start.");
  const { type, target } = splitLink(f.link);
  if (type && type !== 'other' && !target) e.link = t("Choose where the banner should open.");
  if (Number(f.rate) < 0) e.rate = t("Cannot be negative.");
  if (Number(f.budget) < 0) e.budget = t("Cannot be negative.");
  return e;
}

const ctr = (p) => (p.impressions > 0 ? `${((p.clicks / p.impressions) * 100).toFixed(1)}%` : '0%');
const sortOf = (x) => x.sort_order ?? x.sortOrder ?? 0;
const imageOf = (x) => x.image_url || x.imageUrl || '';

export function ContentPage() {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const { cropFile, cropperModal } = useImageCropper();
  const [tab, setTab] = useState('campaigns');

  const content = useQuery({ queryKey: ['content', api.base], queryFn: () => api.get('/content/home') });
  const campaigns = useQuery({ queryKey: ['admin-promos', api.base], queryFn: () => api.get('/content/promos/all').then((d) => d.promos || []) });
  const vendorsQ = useQuery({ queryKey: ['vendors', api.base], queryFn: () => api.get('/vendors').then((d) => d.vendors || []) });
  const productsQ = useQuery({ queryKey: ['products-all', api.base], queryFn: () => api.get('/products').then((d) => d.products || []) });

  const promos = useMemo(() => campaigns.data || [], [campaigns.data]);
  const categories = useMemo(() => [...(content.data?.categories || [])].sort((a, b) => sortOf(a) - sortOf(b)), [content.data]);
  const tags = useMemo(() => [...(content.data?.vendorTags || [])].sort((a, b) => sortOf(a) - sortOf(b)), [content.data]);
  const vendors = vendorsQ.data || [];
  const products = productsQ.data || [];

  const onError = (err) => notify({ type: 'error', message: errorMessage(err) });

  /* Image upload with crop, shared by banners and categories. */
  const [uploading, setUploading] = useState(false);
  const pickImage = async (e, spec, onDone) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    let cropped;
    try {
      cropped = await cropFile(file, { aspect: spec.aspect, cropShape: 'rect', label: spec.label });
    } catch {
      return; // cancelled
    }
    setUploading(true);
    try {
      const url = await uploadFile(api, cropped);
      if (url) onDone(url);
    } catch (err) {
      onError(err);
    } finally {
      setUploading(false);
    }
  };

  /* ---------------- Campaigns ---------------- */
  const [promoFilter, setPromoFilter] = useState('all');
  const [promoOpen, setPromoOpen] = useState(false);
  const [editingPromo, setEditingPromo] = useState(null);
  const [promoForm, setPromoForm] = useState(emptyPromo);
  const [promoTouched, setPromoTouched] = useState(false);
  const [promoDelete, setPromoDelete] = useState(null);
  const setP = (patch) => setPromoForm((f) => ({ ...f, ...patch }));
  const promoErrors = validatePromo(promoForm);
  const shownPromo = promoTouched ? promoErrors : {};

  const promoCounts = useMemo(() => promos.reduce((a, p) => ({ ...a, [p.status]: (a[p.status] || 0) + 1 }), {}), [promos]);
  const totals = useMemo(() => promos.reduce((a, p) => ({ imp: a.imp + (p.impressions || 0), clicks: a.clicks + (p.clicks || 0) }), { imp: 0, clicks: 0 }), [promos]);
  const shownPromos = promoFilter === 'all' ? promos : promos.filter((p) => p.status === promoFilter);
  const invalidatePromos = () => {
    qc.invalidateQueries({ queryKey: ['content', api.base] });
    qc.invalidateQueries({ queryKey: ['admin-promos', api.base] });
  };
  const savePromo = useMutation({
    mutationFn: () => {
      const { style, ...rest } = promoForm;
      const payload = { ...rest, ...bannerStyle(style), startAt: localToUtc(promoForm.startAt), endAt: localToUtc(promoForm.endAt) };
      return editingPromo ? api.patch(`/content/promos/${editingPromo.id}`, payload) : api.post('/content/promos', payload);
    },
    onSuccess: () => {
      notify({ type: 'success', message: editingPromo ? t("Campaign updated.") : t("Campaign created.") });
      setPromoOpen(false);
      invalidatePromos();
    },
    onError,
  });
  const togglePromo = useMutation({
    mutationFn: (p) => api.patch(`/content/promos/${p.id}`, { active: !p.active }),
    onSuccess: (_d, p) => { notify({ type: 'success', message: `${p.title} ${p.active ? 'paused' : 'resumed'}.` }); invalidatePromos(); },
    onError,
  });
  const deletePromo = useMutation({
    mutationFn: (id) => api.del(`/content/promos/${id}`),
    onSuccess: () => { notify({ type: 'success', message: t("Campaign deleted.") }); setPromoDelete(null); invalidatePromos(); },
    onError: (err) => { setPromoDelete(null); onError(err); },
  });
  const openPromo = (p) => {
    setEditingPromo(p || null);
    setPromoForm(p ? promoToForm(p) : emptyPromo);
    setPromoTouched(false);
    setPromoOpen(true);
  };
  const submitPromo = () => {
    setPromoTouched(true);
    if (!Object.keys(promoErrors).length) savePromo.mutate();
  };

  /* ---------------- Categories ---------------- */
  const [catOpen, setCatOpen] = useState(false);
  const [editingCat, setEditingCat] = useState(null);
  const [catForm, setCatForm] = useState({ name: '', nameAr: '', imageUrl: '', sortOrder: 0 });
  const [catTouched, setCatTouched] = useState(false);
  const [catDelete, setCatDelete] = useState(null);
  const catError = !catForm.name.trim() ? t("Enter a category name.") : null;
  const invalidateContent = () => qc.invalidateQueries({ queryKey: ['content', api.base] });
  const saveCat = useMutation({
    mutationFn: () => (editingCat ? api.patch(`/content/categories/${editingCat.id}`, catForm) : api.post('/content/categories', catForm)),
    onSuccess: () => { notify({ type: 'success', message: editingCat ? t("Category updated.") : t("Category added.") }); setCatOpen(false); invalidateContent(); },
    onError,
  });
  const deleteCat = useMutation({
    mutationFn: (id) => api.del(`/content/categories/${id}`),
    onSuccess: () => { notify({ type: 'success', message: t("Category deleted.") }); setCatDelete(null); invalidateContent(); },
    onError: (err) => { setCatDelete(null); onError(err); },
  });
  const openCat = (c) => {
    setEditingCat(c || null);
    setCatForm(c ? { name: c.name || '', nameAr: c.name_ar || '', imageUrl: imageOf(c), sortOrder: sortOf(c) } : { name: '', nameAr: '', imageUrl: '', sortOrder: categories.length });
    setCatTouched(false);
    setCatOpen(true);
  };

  /* ---------------- Store tags ---------------- */
  const [tagOpen, setTagOpen] = useState(false);
  const [editingTag, setEditingTag] = useState(null);
  const [tagForm, setTagForm] = useState({ name: '', nameAr: '', sortOrder: 0 });
  const [tagTouched, setTagTouched] = useState(false);
  const [tagDelete, setTagDelete] = useState(null);
  const tagError = !tagForm.name.trim() ? t("Enter a tag name.") : null;
  const saveTag = useMutation({
    mutationFn: () => (editingTag ? api.patch(`/content/vendor-tags/${editingTag.id}`, tagForm) : api.post('/content/vendor-tags', tagForm)),
    onSuccess: () => { notify({ type: 'success', message: editingTag ? t("Tag updated.") : t("Tag added.") }); setTagOpen(false); invalidateContent(); },
    onError,
  });
  const deleteTag = useMutation({
    mutationFn: (id) => api.del(`/content/vendor-tags/${id}`),
    onSuccess: () => { notify({ type: 'success', message: t("Tag deleted.") }); setTagDelete(null); invalidateContent(); },
    onError: (err) => { setTagDelete(null); onError(err); },
  });
  const openTag = (tItem) => {
    setEditingTag(tItem || null);
    setTagForm(tItem ? { name: tItem.name || '', nameAr: tItem.name_ar || '', sortOrder: sortOf(tItem) } : { name: '', nameAr: '', sortOrder: tags.length });
    setTagTouched(false);
    setTagOpen(true);
  };

  const vendorName = (id) => vendors.find((v) => v.id === id)?.name;
  const linkLabel = (link) => {
    const { type, target } = splitLink(link);
    if (!type) return t("No link");
    if (type === 'store') return t("Opens store: {0}", { 0: vendorName(target) || target });
    if (type === 'product') return t("Opens product: {0}", { 0: products.find((p) => p.id === target)?.name || target });
    if (type === 'tag') return t("Opens tag: {0}", { 0: target });
    return t("Opens: {0}", { 0: target });
  };

  /* ---------------- Render helpers ---------------- */
  const renderCampaigns = () => (
    <div className="stack gap-lg">
      <div className="cards-4 grid">
        <StatCard label={t("Live now")} value={promoCounts.active || 0} icon={Megaphone} tone="success" loading={campaigns.isLoading} onClick={() => setPromoFilter('active')} />
        <StatCard label={t("Scheduled")} value={promoCounts.scheduled || 0} icon={CalendarRange} loading={campaigns.isLoading} onClick={() => setPromoFilter('scheduled')} />
        <StatCard label={t("Views")} value={compactNumber(totals.imp)} hint={t("All campaigns")} icon={Eye} loading={campaigns.isLoading} />
        <StatCard label={t("Clicks")} value={compactNumber(totals.clicks)} hint={totals.imp ? t("{0}% of views", { 0: ((totals.clicks / totals.imp) * 100).toFixed(1) }) : t("No views yet")} icon={MousePointerClick} loading={campaigns.isLoading} />
      </div>
      <div className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">{t("Banners in the app")}</p>
            <h3>{t("Ad campaigns")}</h3>
            <p className="muted xs">{t("Only live campaigns inside their dates are shown to shoppers.")}</p>
          </div>
          <button type="button" className="btn brand" onClick={() => openPromo(null)}><Plus size={16} /> {t("New campaign")}</button>
        </div>
        <div style={{ marginBottom: 16 }}>
          <Segmented
            ariaLabel={t("Campaign status")}
            value={promoFilter}
            onChange={setPromoFilter}
            options={[
              { value: 'all', label: t("All"), count: promos.length },
              { value: 'active', label: t("Live"), count: promoCounts.active || 0 },
              { value: 'scheduled', label: t("Scheduled"), count: promoCounts.scheduled || 0 },
              { value: 'paused', label: t("Paused"), count: promoCounts.paused || 0 },
              { value: 'expired', label: t("Ended"), count: promoCounts.expired || 0 },
            ]}
          />
        </div>
        {campaigns.isLoading ? (
          <SkeletonRows rows={3} height={120} />
        ) : campaigns.isError ? (
          <ErrorState error={campaigns.error} onRetry={() => campaigns.refetch()} />
        ) : !promos.length ? (
          <EmptyState icon={Megaphone} title={t("No campaigns yet")} message={t("Create a banner for the home or brands page of the app.")} action={<button type="button" className="btn brand" onClick={() => openPromo(null)}><Plus size={16} /> {t("New campaign")}</button>} />
        ) : !shownPromos.length ? (
          <EmptyState icon={Megaphone} title={t("No campaigns with this status")} compact />
        ) : (
          <div className="campaign-grid">
            {shownPromos.map((p) => {
              const [tone, label] = STATUS[p.status] || ['subtle', p.status];
              return (
                <article key={p.id} className="campaign-card">
                  <ImageBox src={imageOf(p)} alt={p.title} rounded={0} className="campaign-banner">
                    <div className="product-card-badges">
                      <span className={`pill ${tone}`}>{label}</span>
                      <span className="pill subtle">{p.location === 'brands' ? t("Brands page") : t("Home page")}</span>
                    </div>
                  </ImageBox>
                  <div className="product-card-body">
                    <div className="product-card-name truncate">{p.title}</div>
                    {p.title_ar ? <div className="muted xs truncate" dir="rtl">{p.title_ar}</div> : <div className="muted xs truncate">{t("No Arabic title yet")}</div>}
                    {p.subtitle ? <div className="muted xs truncate">{p.subtitle}</div> : null}
                    <div className="muted xs truncate">{p.advertiser ? t("Sponsored by {0}", { 0: p.advertiser }) : t("Lavish (house ad)")} · {linkLabel(p.link)}</div>
                    <div className="muted xs">
                      {p.start_at || p.end_at ? `${p.start_at ? formatDateTime(p.start_at) : t("Now")} → ${p.end_at ? formatDateTime(p.end_at) : t("No end")}` : t("Runs with no end date")}
                    </div>
                    <div className="campaign-metrics">
                      <div><strong>{compactNumber(p.impressions || 0)}</strong><span>{t("views")}</span></div>
                      <div><strong>{compactNumber(p.clicks || 0)}</strong><span>{t("clicks")}</span></div>
                      <div><strong>{ctr(p)}</strong><span>{t("click rate")}</span></div>
                    </div>
                    <div className="product-card-foot">
                      <span className="muted xs truncate">{PRICING[p.pricing_model] || t("Flat fee")}{Number(p.rate) ? ` · ${formatCurrencyStr(p.rate)}` : ''}</span>
                      <div className="row gap-xs">
                        <button type="button" className="icon-btn" aria-label={p.active ? t("Pause {0}", { 0: p.title }) : t("Resume {0}", { 0: p.title })} title={p.active ? t("Pause") : t("Resume")} onClick={() => togglePromo.mutate(p)}>
                          {p.active ? <Pause size={15} /> : <Play size={15} />}
                        </button>
                        <button type="button" className="icon-btn" aria-label={t("Edit {0}", { 0: p.title })} onClick={() => openPromo(p)}><Edit size={15} /></button>
                        <button type="button" className="icon-btn danger" aria-label={t("Delete {0}", { 0: p.title })} onClick={() => setPromoDelete(p)}><Trash2 size={15} /></button>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  const renderCategories = () => (
    <div className="card">
      <div className="card-head">
        <div>
          <p className="eyebrow">{t("Shopping by type")}</p>
          <h3>{t("Categories")}</h3>
          <p className="muted xs">{t("Shown as picture tiles in the app, in this order.")}</p>
        </div>
        <button type="button" className="btn brand" onClick={() => openCat(null)}><Plus size={16} /> {t("New category")}</button>
      </div>
      {content.isLoading ? (
        <SkeletonRows rows={3} />
      ) : content.isError ? (
        <ErrorState error={content.error} onRetry={() => content.refetch()} />
      ) : !categories.length ? (
        <EmptyState icon={LayoutGrid} title={t("No categories yet")} message={t("Add categories like Abayas or Dresses.")} />
      ) : (
        <div className="category-grid">
          {categories.map((c) => (
            <article key={c.id} className="category-tile">
              <ImageBox src={imageOf(c)} alt={c.name} rounded={12} className="category-image">
                <div className="category-overlay">
                  <span className="truncate">{c.name}{c.name_ar ? ` · ${c.name_ar}` : ''}</span>
                </div>
              </ImageBox>
              <div className="row gap-xs" style={{ justifyContent: 'space-between' }}>
                <span className="muted xs"><Hash size={11} /> {sortOf(c)}</span>
                <div className="row gap-xs">
                  <button type="button" className="icon-btn" aria-label={t("Edit {0}", { 0: c.name })} onClick={() => openCat(c)}><Edit size={15} /></button>
                  <button type="button" className="icon-btn danger" aria-label={t("Delete {0}", { 0: c.name })} onClick={() => setCatDelete(c)}><Trash2 size={15} /></button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );

  const renderTags = () => (
    <div className="card">
      <div className="card-head">
        <div>
          <p className="eyebrow">{t("Store filters")}</p>
          <h3>{t("Store tags")}</h3>
          <p className="muted xs">{t("Labels shoppers use to filter stores, such as Abayas or Perfume.")}</p>
        </div>
        <button type="button" className="btn brand" onClick={() => openTag(null)}><Plus size={16} /> {t("New tag")}</button>
      </div>
      {content.isLoading ? (
        <SkeletonRows rows={2} />
      ) : content.isError ? (
        <ErrorState error={content.error} onRetry={() => content.refetch()} />
      ) : !tags.length ? (
        <EmptyState icon={Tags} title={t("No store tags yet")} />
      ) : (
        <div className="tag-list">
          {tags.map((tItem) => (
            <div key={tItem.id} className="tag-item">
              <span className="muted xs mono">{sortOf(tItem)}</span>
              <span className="font-bold truncate">{tItem.name}{tItem.name_ar ? <span className="muted"> · {tItem.name_ar}</span> : null}</span>
              <button type="button" className="icon-btn" aria-label={t("Edit {0}", { 0: tItem.name })} onClick={() => openTag(tItem)}><Edit size={14} /></button>
              <button type="button" className="icon-btn danger" aria-label={t("Delete {0}", { 0: tItem.name })} onClick={() => setTagDelete(tItem)}><Trash2 size={14} /></button>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const link = splitLink(promoForm.link);
  const setLink = (type, target = '') => setP({ link: type ? `${type}:${target}` : '' });

  return (
    <div className="stack gap-lg">
      <Segmented
        ariaLabel={t("Content section")}
        value={tab}
        onChange={setTab}
        options={[
          { value: 'campaigns', label: t("Ad campaigns"), icon: Megaphone, count: promos.length },
          { value: 'categories', label: t("Categories"), icon: LayoutGrid, count: categories.length },
          { value: 'tags', label: t("Store tags"), icon: Tags, count: tags.length },
        ]}
      />

      {tab === 'campaigns' ? renderCampaigns() : null}
      {tab === 'categories' ? renderCategories() : null}
      {tab === 'tags' ? renderTags() : null}

      {/* Campaign editor */}
      <Modal
        open={promoOpen}
        size="wide"
        title={editingPromo ? t("Edit campaign") : t("New campaign")}
        onClose={() => setPromoOpen(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setPromoOpen(false)}>{t("Cancel")}</button>
            <button type="button" className="btn brand" onClick={submitPromo} disabled={savePromo.isPending || uploading}>
              {savePromo.isPending ? <span className="spinner" /> : null} {editingPromo ? t("Save campaign") : t("Create campaign")}
            </button>
          </>
        }
      >
        <p className="eyebrow">{t("Banner")}</p>
        <BannerPreview
          imageUrl={promoForm.imageUrl}
          style={promoForm.style}
          showButton={!!promoForm.link}
          text={{
            en: { title: promoForm.title, subtitle: promoForm.subtitle, cta: promoForm.cta },
            ar: { title: promoForm.titleAr, subtitle: promoForm.subtitleAr, cta: promoForm.ctaAr },
          }}
        />
        <div className="row gap-sm" style={{ flexWrap: 'wrap' }}>
          <label className="btn">
            {uploading ? <span className="spinner" /> : <Upload size={15} />} {promoForm.imageUrl ? t("Change image") : t("Upload image")}
            <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => pickImage(e, IMAGE_SPECS.banner, (url) => setP({ imageUrl: url }))} />
          </label>
          <span className="muted xs">{IMAGE_SPECS.banner.hint}</span>
        </div>
        <p className="muted xs">{t("Write the words in English and in Arabic. Customers see the language their app is set to. An empty Arabic field shows the English words.")}</p>
        <div className="form two">
          <label className="label">
            {t("Title (English)")}
            <input className={clsx('input', shownPromo.title && 'invalid')} value={promoForm.title} maxLength={80} onChange={(e) => setP({ title: e.target.value })} />
            {shownPromo.title ? <span className="field-error">{shownPromo.title}</span> : null}
          </label>
          <label className="label">
            {t("Title (Arabic)")}
            <input className="input" dir="rtl" value={promoForm.titleAr} maxLength={80} placeholder="العنوان" onChange={(e) => setP({ titleAr: e.target.value })} />
          </label>
          <label className="label">
            {t("Subtitle in English (optional)")}
            <input className="input" value={promoForm.subtitle} maxLength={120} onChange={(e) => setP({ subtitle: e.target.value })} />
          </label>
          <label className="label">
            {t("Subtitle in Arabic (optional)")}
            <input className="input" dir="rtl" value={promoForm.subtitleAr} maxLength={120} onChange={(e) => setP({ subtitleAr: e.target.value })} />
          </label>
          <label className="label">
            {t("Button text in English (optional)")}
            <input className="input" value={promoForm.cta} maxLength={30} placeholder="Shop now" onChange={(e) => setP({ cta: e.target.value })} />
          </label>
          <label className="label">
            {t("Button text in Arabic (optional)")}
            <input className="input" dir="rtl" value={promoForm.ctaAr} maxLength={30} placeholder="تسوقي الآن" onChange={(e) => setP({ ctaAr: e.target.value })} />
          </label>
        </div>

        <div className="section-divider" />
        <p className="eyebrow">{t("Colours")}</p>
        <BannerStyleFields value={promoForm.style} onChange={(style) => setP({ style })} />

        <div className="section-divider" />
        <p className="eyebrow">{t("Where it shows and opens")}</p>
        <div className="label">
          {t("Show on")}
          <Segmented ariaLabel={t("Placement")} value={promoForm.location} onChange={(v) => setP({ location: v })} options={[{ value: 'home', label: t("Home page") }, { value: 'brands', label: t("Brands page") }]} />
        </div>
        <div className="form two">
          <label className="label">
            {t("Tapping the banner opens")}
            <select className="input" value={link.type === 'other' ? 'other' : link.type} onChange={(e) => setLink(e.target.value)}>
              {LINK_TYPES.map((tItem) => <option key={tItem.value} value={tItem.value}>{tItem.label}</option>)}
              {link.type === 'other' ? <option value="other">{t("Custom link")}</option> : null}
            </select>
          </label>
          {link.type === 'store' ? (
            <label className="label">
              {t("Store")}
              <select className={clsx('input', shownPromo.link && 'invalid')} value={link.target} onChange={(e) => setLink('store', e.target.value)}>
                <option value="">{t("Choose a store…")}</option>
                {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
              {shownPromo.link ? <span className="field-error">{shownPromo.link}</span> : null}
            </label>
          ) : link.type === 'product' ? (
            <label className="label">
              {t("Product")}
              <select className={clsx('input', shownPromo.link && 'invalid')} value={link.target} onChange={(e) => setLink('product', e.target.value)}>
                <option value="">{t("Choose a product…")}</option>
                {products.map((p) => <option key={p.id} value={p.id}>{p.name}{vendorName(p.vendor_id) ? ` (${vendorName(p.vendor_id)})` : ''}</option>)}
              </select>
              {shownPromo.link ? <span className="field-error">{shownPromo.link}</span> : null}
            </label>
          ) : link.type === 'tag' ? (
            <label className="label">
              {t("Tag")}
              <input className={clsx('input', shownPromo.link && 'invalid')} list="promo-tags" value={link.target} placeholder={t("e.g. Abayas")} onChange={(e) => setLink('tag', e.target.value)} />
              <datalist id="promo-tags">{tags.map((tItem) => <option key={tItem.id} value={tItem.name} />)}</datalist>
              {shownPromo.link ? <span className="field-error">{shownPromo.link}</span> : null}
            </label>
          ) : link.type === 'other' ? (
            <label className="label">
              {t("Link")}
              <input className="input" value={promoForm.link} onChange={(e) => setP({ link: e.target.value })} />
            </label>
          ) : <div />}
        </div>

        <div className="section-divider" />
        <p className="eyebrow">{t("Advertiser and price")}</p>
        <label className="label">
          {t("Advertiser")}
          <select className="input" value={promoForm.vendorId} onChange={(e) => setP({ vendorId: e.target.value })}>
            <option value="">{t("Lavish (house ad)")}</option>
            {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
          <span className="field-hint">{t("Shown as “Sponsored by …” in the app.")}</span>
        </label>
        <div className="form two">
          <label className="label">
            {t("Pricing")}
            <select className="input" value={promoForm.pricingModel} onChange={(e) => setP({ pricingModel: e.target.value })}>
              <option value="flat">{t("Flat fee")}</option>
              <option value="cpm">{t("Per 1,000 views (CPM)")}</option>
              <option value="cpc">{t("Per click (CPC)")}</option>
            </select>
          </label>
          <label className="label">
            {t("Rate")}
            <div className="input-group">
              <span className="input-addon">{t("OMR")}</span>
              <input className={clsx('input', shownPromo.rate && 'invalid')} type="number" step="0.001" min="0" value={promoForm.rate} onChange={(e) => setP({ rate: Number(e.target.value) })} />
            </div>
            {shownPromo.rate ? <span className="field-error">{shownPromo.rate}</span> : null}
          </label>
        </div>
        <label className="label">
          {t("Budget limit (0 = no limit)")}
          <div className="input-group">
            <span className="input-addon">{t("OMR")}</span>
            <input className={clsx('input', shownPromo.budget && 'invalid')} type="number" step="0.001" min="0" value={promoForm.budget} onChange={(e) => setP({ budget: Number(e.target.value) })} />
          </div>
          {shownPromo.budget ? <span className="field-error">{shownPromo.budget}</span> : null}
        </label>

        <div className="section-divider" />
        <p className="eyebrow">{t("Schedule")}</p>
        <div className="form two">
          <label className="label">
            {t("Starts (optional)")}
            <input className="input" type="datetime-local" value={promoForm.startAt} onChange={(e) => setP({ startAt: e.target.value })} />
          </label>
          <label className="label">
            {t("Ends (optional)")}
            <input className={clsx('input', shownPromo.endAt && 'invalid')} type="datetime-local" value={promoForm.endAt} onChange={(e) => setP({ endAt: e.target.value })} />
            {shownPromo.endAt ? <span className="field-error">{shownPromo.endAt}</span> : null}
          </label>
        </div>
        <div className="form two">
          <label className="label">
            {t("Priority")}
            <input className="input" type="number" value={promoForm.priority} onChange={(e) => setP({ priority: Number(e.target.value) })} />
            <span className="field-hint">{t("Higher numbers show first.")}</span>
          </label>
          <label className="switch" style={{ alignSelf: 'center' }}>
            <input type="checkbox" checked={promoForm.active} onChange={(e) => setP({ active: e.target.checked })} />
            <span>{promoForm.active ? t("On (follows the schedule)") : t("Paused")}</span>
          </label>
        </div>
      </Modal>

      {/* Category editor */}
      <Modal
        open={catOpen}
        size="narrow"
        title={editingCat ? t("Edit category") : t("New category")}
        onClose={() => setCatOpen(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setCatOpen(false)}>{t("Cancel")}</button>
            <button type="button" className="btn brand" disabled={saveCat.isPending || uploading} onClick={() => { setCatTouched(true); if (!catError) saveCat.mutate(); }}>
              {saveCat.isPending ? <span className="spinner" /> : null} {t("Save category")}
            </button>
          </>
        }
      >
        <div className="row gap-md" style={{ alignItems: 'flex-start' }}>
          <ImageBox src={catForm.imageUrl} alt={t("Category")} rounded={12} style={{ width: 120, aspectRatio: '3 / 4', flexShrink: 0 }} />
          <div className="stack gap-sm">
            <label className="btn">
              {uploading ? <span className="spinner" /> : <ImageIcon size={15} />} {catForm.imageUrl ? t("Change picture") : t("Add picture")}
              <input type="file" accept="image/*" hidden onChange={(e) => pickImage(e, IMAGE_SPECS.category, (url) => setCatForm((f) => ({ ...f, imageUrl: url })))} />
            </label>
            <span className="muted xs">{IMAGE_SPECS.category.hint}</span>
          </div>
        </div>
        <div className="form two">
          <label className="label">
            {t("Name (English)")}
            <input className={clsx('input', catTouched && catError && 'invalid')} value={catForm.name} maxLength={40} onChange={(e) => setCatForm((f) => ({ ...f, name: e.target.value }))} />
            {catTouched && catError ? <span className="field-error">{catError}</span> : null}
          </label>
          <label className="label">
            {t("Name (Arabic)")}
            <input className="input" dir="rtl" value={catForm.nameAr} maxLength={40} placeholder="الاسم" onChange={(e) => setCatForm((f) => ({ ...f, nameAr: e.target.value }))} />
          </label>
        </div>
        <label className="label">
          {t("Position")}
          <input className="input" type="number" value={catForm.sortOrder} onChange={(e) => setCatForm((f) => ({ ...f, sortOrder: Number(e.target.value) }))} />
          <span className="field-hint">{t("Lower numbers show first.")}</span>
        </label>
      </Modal>

      {/* Tag editor */}
      <Modal
        open={tagOpen}
        size="narrow"
        title={editingTag ? t("Edit tag") : t("New tag")}
        onClose={() => setTagOpen(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setTagOpen(false)}>{t("Cancel")}</button>
            <button type="button" className="btn brand" disabled={saveTag.isPending} onClick={() => { setTagTouched(true); if (!tagError) saveTag.mutate(); }}>
              {saveTag.isPending ? <span className="spinner" /> : null} {t("Save tag")}
            </button>
          </>
        }
      >
        <div className="form two">
          <label className="label">
            {t("Name (English)")}
            <input className={clsx('input', tagTouched && tagError && 'invalid')} value={tagForm.name} maxLength={30} onChange={(e) => setTagForm((f) => ({ ...f, name: e.target.value }))} />
            {tagTouched && tagError ? <span className="field-error">{tagError}</span> : null}
          </label>
          <label className="label">
            {t("Name (Arabic)")}
            <input className="input" dir="rtl" value={tagForm.nameAr} maxLength={30} placeholder="الاسم" onChange={(e) => setTagForm((f) => ({ ...f, nameAr: e.target.value }))} />
          </label>
        </div>
        {editingTag && tagForm.name.trim() && tagForm.name.trim() !== editingTag.name ? (
          <p className="muted xs">{t("Stores that have this tag get the new name too.")}</p>
        ) : null}
        <label className="label">
          {t("Position")}
          <input className="input" type="number" value={tagForm.sortOrder} onChange={(e) => setTagForm((f) => ({ ...f, sortOrder: Number(e.target.value) }))} />
          <span className="field-hint">{t("Lower numbers show first.")}</span>
        </label>
      </Modal>

      <ConfirmDialog open={Boolean(promoDelete)} title={t("Delete “{0}”?", { 0: promoDelete?.title || '' })} message={t("The banner disappears from the app and its view and click numbers are lost. To stop it for now, pause it instead.")} confirmLabel={t("Delete campaign")} danger busy={deletePromo.isPending} onConfirm={() => deletePromo.mutate(promoDelete.id)} onCancel={() => setPromoDelete(null)} />
      <ConfirmDialog open={Boolean(catDelete)} title={t("Delete “{0}”?", { 0: catDelete?.name || '' })} message={t("The category tile disappears from the app. Products are not deleted.")} confirmLabel={t("Delete category")} danger busy={deleteCat.isPending} onConfirm={() => deleteCat.mutate(catDelete.id)} onCancel={() => setCatDelete(null)} />
      <ConfirmDialog open={Boolean(tagDelete)} title={t("Delete “{0}”?", { 0: tagDelete?.name || '' })} message={t("Shoppers can no longer filter stores by this tag. Stores are not deleted.")} confirmLabel={t("Delete tag")} danger busy={deleteTag.isPending} onConfirm={() => deleteTag.mutate(tagDelete.id)} onCancel={() => setTagDelete(null)} />
      {cropperModal}
    </div>
  );
}
