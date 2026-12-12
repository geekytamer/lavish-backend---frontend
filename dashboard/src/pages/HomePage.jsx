// "Home page" (dashboard 1.17.0): the admin builds the app's home page from
// blocks: banner slider, stores row, categories, 2 banners side by side,
// full-width banner, product rows and product grids. Any order, as many as
// they like. Saved with PUT /content/home-blocks (server 1.15.0).
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftRight, ChevronDown, ChevronUp, Columns2, Edit, Eye, EyeOff, GalleryHorizontal, GripVertical,
  LayoutGrid, Plus, RectangleHorizontal, Save, Search, Shapes, Store, Trash2, Type, Upload, X,
} from 'lucide-react';
import { clsx } from 'clsx';
import { errorMessage, uploadFile, useApiClient } from '../lib/api.js';
import { useToast } from '../context/toast-context.js';
import { useImageCropper } from '../components/ImageCropper.jsx';
import { ImageBox } from '../components/ImageBox.jsx';
import { CuratedPicker } from '../components/CuratedPicker.jsx';
import { Segmented } from '../components/Segmented.jsx';
import { Switch } from '../components/ProductEditor.jsx';
import { BannerPreview, BannerStyleFields } from '../components/BannerStyle.jsx';
import { DEFAULT_BANNER_STYLE, bannerStyle } from '../lib/bannerStyle.js';
import { ErrorState, SkeletonRows } from '../components/States.jsx';
import { ConfirmDialog } from '../components/Modal.jsx';
import { formatCurrencyStr } from '../lib/formatters.jsx';
import { t } from '../i18n/index.js';

const MAX_PRODUCTS = 20;

// Every block the admin can add. `aspect` is the banner photo shape.
const TYPES = {
  banner_slider: { label: t("Banner slider"), hint: t("Big banners that swipe left and right"), icon: GalleryHorizontal, max: 10, aspect: 3 / 2, size: '1500×1000' },
  stores: { label: t("Stores row"), hint: t("Store photos you pick, 1 or 2 lines"), icon: Store },
  categories: { label: t("Categories"), hint: t("Your category pictures"), icon: Shapes },
  banner_pair: { label: t("2 banners side by side"), hint: t("Two tall column banners"), icon: Columns2, max: 2, aspect: 3 / 4, size: '900×1200' },
  banner_full: { label: t("Full-width banner"), hint: t("One wide row banner"), icon: RectangleHorizontal, max: 1, aspect: 2, size: '1600×800' },
  product_row: { label: t("Product row"), hint: t("Products that swipe sideways, with See all"), icon: ArrowLeftRight },
  product_grid: { label: t("Product grid"), hint: t("Up to 20 products, 2 per row, with See all"), icon: LayoutGrid },
};
const BANNER_TYPES = ['banner_slider', 'banner_pair', 'banner_full'];
const PRODUCT_TYPES = ['product_row', 'product_grid'];
const SOURCES = [
  { value: 'manual', label: t("I choose them") },
  { value: 'newest', label: t("Newest") },
  { value: 'trending', label: t("Trending (most viewed this week)") },
  { value: 'most_liked', label: t("Most liked") },
  { value: 'best_selling', label: t("Best-selling") },
  { value: 'on_sale', label: t("On sale") },
  { value: 'store', label: t("One store") },
];
const sourceLabel = (s) => SOURCES.find((x) => x.value === s)?.label || s;

const newId = () => `hb-${Math.random().toString(16).slice(2, 12)}`;

function newBlock(type) {
  const b = { id: newId(), type, visible: true, titleEn: '', titleAr: '' };
  if (BANNER_TYPES.includes(type)) b.banners = [];
  if (type === 'stores') Object.assign(b, { vendorIds: [], rows: 1, seeAll: true, titleEn: 'Most popular stores', titleAr: 'المتاجر الأكثر شهرة' });
  if (PRODUCT_TYPES.includes(type)) {
    Object.assign(b, { source: 'manual', productIds: [], vendorId: null, limit: type === 'product_grid' ? MAX_PRODUCTS : 12, seeAll: true });
  }
  return b;
}

function splitLink(link = '') {
  const i = link.indexOf(':');
  return i > 0 ? { type: link.slice(0, i), target: link.slice(i + 1) } : { type: '', target: '' };
}

/** One line under the block name, for example "Product row · Newest · 12 products". */
function summary(block, count, { vendorName }) {
  const meta = TYPES[block.type];
  if (BANNER_TYPES.includes(block.type)) {
    if (block.type === 'banner_slider' && !block.banners.length) return t("No banners added: shows your live ads ({0})", { 0: count || 0 });
    if (block.type === 'banner_pair' && block.banners.length < 2) return t("Add 2 pictures to show it");
    return t("{0} picture(s)", { 0: block.banners.length });
  }
  if (block.type === 'stores') {
    const lines = block.rows === 2 ? t("2 lines") : t("1 line");
    return block.vendorIds.length
      ? `${t("{0} stores you picked", { 0: block.vendorIds.length })} · ${lines}`
      : `${t("Featured and most visited stores")} · ${lines}`;
  }
  if (block.type === 'categories') return meta.hint;
  const src = block.source === 'manual'
    ? t("{0} of {1} picked by you", { 0: block.productIds.length, 1: MAX_PRODUCTS })
    : block.source === 'store' ? `${sourceLabel('store')}: ${vendorName(block.vendorId) || '—'}` : sourceLabel(block.source);
  return `${src} · ${t("{0} products now", { 0: count || 0 })}`;
}

export function HomePage() {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const { cropFile, cropperModal } = useImageCropper();

  const homeQ = useQuery({ queryKey: ['home-blocks', api.base], queryFn: () => api.get('/content/home-blocks') });
  const vendorsQ = useQuery({ queryKey: ['vendors', api.base], queryFn: () => api.get('/vendors').then((d) => d.vendors || []) });
  const productsQ = useQuery({ queryKey: ['products-all', api.base], queryFn: () => api.get('/products').then((d) => d.products || []) });
  const vendors = useMemo(() => vendorsQ.data || [], [vendorsQ.data]);
  const products = useMemo(() => (productsQ.data || []).filter((p) => (p.status || 'active') === 'active'), [productsQ.data]);
  const vendorName = (id) => vendors.find((v) => v.id === id)?.name || '';

  const [blocks, setBlocks] = useState([]);
  const [options, setOptions] = useState({ showProductName: true });
  const [dirty, setDirty] = useState(false);
  const [synced, setSynced] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState(null);
  const [dragIndex, setDragIndex] = useState(null);
  const [uploading, setUploading] = useState(false);
  if (homeQ.data && homeQ.data !== synced) {
    setSynced(homeQ.data);
    setBlocks(homeQ.data.blocks || []);
    setOptions(homeQ.data.options || { showProductName: true });
    setDirty(false);
  }
  const counts = homeQ.data?.counts || {};

  const change = (next) => { setBlocks(next); setDirty(true); };
  const edit = (id, patch) => change(blocks.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  const move = (from, to) => {
    if (to < 0 || to >= blocks.length || from === to) return;
    const next = [...blocks];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    change(next);
  };
  const add = (type) => {
    const b = newBlock(type);
    change([...blocks, b]);
    setOpenId(b.id);
    setAdding(false);
  };

  const save = useMutation({
    mutationFn: () => api.put('/content/home-blocks', { blocks, options }),
    onSuccess: () => {
      setDirty(false);
      notify({ type: 'success', message: t("Home page saved. The app shows it on next refresh.") });
      qc.invalidateQueries({ queryKey: ['home-blocks', api.base] });
    },
    onError: (err) => notify({ type: 'error', message: errorMessage(err) }),
  });

  const pickBanner = async (e, block) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const meta = TYPES[block.type];
    let cropped;
    try {
      cropped = await cropFile(file, { aspect: meta.aspect, cropShape: 'rect', label: meta.label });
    } catch {
      return; // cancelled
    }
    setUploading(true);
    try {
      const url = await uploadFile(api, cropped);
      if (url) edit(block.id, { banners: [...block.banners, { imageUrl: url, link: '', titleEn: '', titleAr: '', subtitleEn: '', subtitleAr: '', ctaEn: '', ctaAr: '', style: { ...DEFAULT_BANNER_STYLE } }] });
    } catch (err) {
      notify({ type: 'error', message: errorMessage(err) });
    } finally {
      setUploading(false);
    }
  };

  if (homeQ.isLoading) return <div className="card"><SkeletonRows rows={6} /></div>;
  if (homeQ.isError) return <ErrorState error={homeQ.error} onRetry={() => homeQ.refetch()} />;

  return (
    <div className="stack gap-lg">
      <div className="card">
        <div className="card-head" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div>
            <p className="eyebrow">{t("App home page")}</p>
            <h3>{t("Home page")}</h3>
            <p className="muted xs">{t("Everything shoppers see on the app's first page, top to bottom. Drag a block, or use the arrows, to change the order.")}</p>
          </div>
          <div className="row gap-sm" style={{ position: 'relative', flexWrap: 'wrap' }}>
            <button type="button" className="btn ghost" onClick={() => setAdding((v) => !v)}><Plus size={16} /> {t("Add a block")}</button>
            <button type="button" className="btn brand" onClick={() => save.mutate()} disabled={save.isPending || !dirty}>
              {save.isPending ? <span className="spinner" /> : <Save size={16} />} {dirty ? t("Save and publish") : t("Saved")}
            </button>
            {adding ? (
              <div className="hb-menu" role="menu">
                <p className="eyebrow">{t("Add a block")}</p>
                {Object.entries(TYPES).map(([type, meta]) => {
                  const Icon = meta.icon;
                  return (
                    <button key={type} type="button" role="menuitem" className="hb-menu-item" onClick={() => add(type)}>
                      <span className="hb-type"><Icon size={17} /></span>
                      <span className="stack"><strong>{meta.label}</strong><span className="muted xs">{meta.hint}</span></span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        </div>
        <Switch
          checked={options.showProductName}
          onChange={(showProductName) => { setOptions({ ...options, showProductName }); setDirty(true); }}
          title={t("Show the product name on home page cards")}
          help={t("Off: cards show only the brand and the price.")}
        />
      </div>

      <div className="hb-layout">
        <div className="stack gap-sm" style={{ minWidth: 0 }}>
          {!blocks.length ? <p className="muted">{t("No blocks yet. Use \"Add a block\" to start.")}</p> : null}
          {blocks.map((block, i) => {
            const meta = TYPES[block.type];
            const Icon = meta.icon;
            const open = openId === block.id;
            const name = block.titleEn || meta.label;
            return (
              <div key={block.id} className="stack gap-sm">
                <div
                  className={clsx('hb-row', open && 'is-open', !block.visible && 'is-hidden', dragIndex === i && 'is-dragging')}
                  draggable
                  onDragStart={() => setDragIndex(i)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => { if (dragIndex != null) move(dragIndex, i); setDragIndex(null); }}
                  onDragEnd={() => setDragIndex(null)}
                >
                  <span className="hb-grip" title={t("Drag to move")}><GripVertical size={16} /></span>
                  <span className="hb-type"><Icon size={17} /></span>
                  <button type="button" className="hb-name" onClick={() => setOpenId(open ? null : block.id)}>
                    <strong className="truncate">{name}{block.titleAr ? <span className="muted xs"> · {block.titleAr}</span> : null}</strong>
                    <span className="muted xs truncate">
                      {block.titleEn ? `${meta.label} · ` : ''}{block.visible ? summary(block, counts[block.id], { vendorName }) : t("Hidden in the app")}
                    </span>
                  </button>
                  <div className="row gap-xs">
                    <button type="button" className="icon-btn" onClick={() => move(i, i - 1)} disabled={i === 0} title={t("Move up")}><ChevronUp size={14} /></button>
                    <button type="button" className="icon-btn" onClick={() => move(i, i + 1)} disabled={i === blocks.length - 1} title={t("Move down")}><ChevronDown size={14} /></button>
                    <button type="button" className="icon-btn" onClick={() => edit(block.id, { visible: !block.visible })} title={block.visible ? t("Hide") : t("Show")}>
                      {block.visible ? <Eye size={15} /> : <EyeOff size={15} />}
                    </button>
                    <button type="button" className="icon-btn" onClick={() => setOpenId(open ? null : block.id)} title={t("Edit")}><Edit size={15} /></button>
                    <button type="button" className="icon-btn danger" onClick={() => setRemoving(block)} title={t("Remove")}><Trash2 size={15} /></button>
                  </div>
                </div>
                {open ? (
                  <BlockEditor
                    block={block}
                    onChange={(patch) => edit(block.id, patch)}
                    vendors={vendors}
                    products={products}
                    vendorName={vendorName}
                    uploading={uploading}
                    onPickBanner={(e) => pickBanner(e, block)}
                  />
                ) : null}
              </div>
            );
          })}
        </div>
        <PhonePreview blocks={blocks} products={products} vendors={vendors} openId={openId} showName={options.showProductName} />
      </div>

      <ConfirmDialog
        open={!!removing}
        title={t("Remove this block?")}
        message={removing ? t("\"{0}\" will be removed from the home page after you save.", { 0: removing.titleEn || TYPES[removing.type].label }) : ''}
        confirmLabel={t("Remove")}
        danger
        onCancel={() => setRemoving(null)}
        onConfirm={() => { change(blocks.filter((b) => b.id !== removing.id)); setRemoving(null); }}
      />
      {cropperModal}
    </div>
  );
}

function BlockEditor({ block, onChange, vendors, products, vendorName, uploading, onPickBanner }) {
  const meta = TYPES[block.type];
  const titled = !BANNER_TYPES.includes(block.type);
  return (
    <div className="hb-editor">
      {titled ? (
        <div className="form two">
          <label className="label">
            {t("Title (English)")}
            <input className="input" maxLength={60} value={block.titleEn} placeholder={meta.label} onChange={(e) => onChange({ titleEn: e.target.value })} />
          </label>
          <label className="label">
            {t("Title (Arabic)")}
            <input className="input" dir="rtl" maxLength={60} value={block.titleAr} placeholder="العنوان" onChange={(e) => onChange({ titleAr: e.target.value })} />
          </label>
        </div>
      ) : null}

      {BANNER_TYPES.includes(block.type) ? (
        <BannerEditor block={block} onChange={onChange} vendors={vendors} products={products} vendorName={vendorName} uploading={uploading} onPick={onPickBanner} />
      ) : null}

      {block.type === 'stores' ? (
        <div className="stack gap-sm">
          <div className="label">
            {t("Lines")}
            <Segmented ariaLabel={t("Lines")} value={String(block.rows)} onChange={(v) => onChange({ rows: Number(v) })} options={[{ value: '1', label: t("1 line") }, { value: '2', label: t("2 lines") }]} />
          </div>
          <span className="label">{t("Stores, in this order")}</span>
          <CuratedPicker options={vendors} value={block.vendorIds} onChange={(vendorIds) => onChange({ vendorIds: vendorIds.slice(0, 20) })} getLabel={(v) => v.name} emptyHint={t("None picked: the app shows the featured and most visited stores.")} />
          <Switch checked={block.seeAll} onChange={(seeAll) => onChange({ seeAll })} title={t("Show \"See all\"")} help={t("Opens the Brands page.")} />
        </div>
      ) : null}

      {block.type === 'categories' ? <p className="muted xs">{t("Shows your categories. Change them in App content & ads > Categories.")}</p> : null}

      {PRODUCT_TYPES.includes(block.type) ? (
        <div className="stack gap-sm">
          <span className="label">{t("Which products?")}</span>
          <div className="hb-chips">
            {SOURCES.map((s) => (
              <button key={s.value} type="button" className={clsx('hb-chip', block.source === s.value && 'on')} onClick={() => onChange({ source: s.value })}>{s.label}</button>
            ))}
          </div>
          {block.source === 'manual' ? (
            <ProductPicker value={block.productIds} onChange={(productIds) => onChange({ productIds })} products={products} vendorName={vendorName} />
          ) : (
            <div className="form two">
              {block.source === 'store' ? (
                <label className="label">
                  {t("Store")}
                  <select className="input" value={block.vendorId || ''} onChange={(e) => onChange({ vendorId: e.target.value || null })}>
                    <option value="">{t("Choose a store…")}</option>
                    {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                  </select>
                </label>
              ) : null}
              <label className="label">
                {t("How many on the home page (2 to 20)")}
                <input className="input" type="number" min="2" max="20" value={block.limit} onChange={(e) => onChange({ limit: Math.max(2, Math.min(20, Number(e.target.value) || 2)) })} />
              </label>
            </div>
          )}
          {block.source === 'on_sale' ? <p className="muted xs">{t("Products with an old price above today's price. Stores set the old price in the product form.")}</p> : null}
          <Switch checked={block.seeAll} onChange={(seeAll) => onChange({ seeAll })} title={t("Show \"See all\"")} help={block.source === 'manual' ? t("Opens a page with all the products you picked.") : t("Opens a page with up to 100 products.")} />
        </div>
      ) : null}
    </div>
  );
}

function BannerEditor({ block, onChange, vendors, products, vendorName, uploading, onPick }) {
  const meta = TYPES[block.type];
  const [wordsOpen, setWordsOpen] = useState(null);
  const setBanner = (i, patch) => onChange({ banners: block.banners.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  const moveBanner = (i, dir) => {
    const j = i + dir;
    if (j < 0 || j >= block.banners.length) return;
    const next = [...block.banners];
    [next[i], next[j]] = [next[j], next[i]];
    onChange({ banners: next });
  };
  return (
    <div className="stack gap-sm">
      <p className="muted xs">
        {t("Picture size: {0} (the cropper keeps the right shape).", { 0: meta.size })}
        {block.type === 'banner_slider' ? ` ${t("Leave empty to show your live ads from Ad campaigns.")}` : ''}
      </p>
      <div className="hb-banners">
        {block.banners.map((b, i) => {
          const link = splitLink(b.link);
          const setLink = (type, target = '') => setBanner(i, { link: type ? `${type}:${target}` : '' });
          return (
            <div key={`${b.imageUrl}-${i}`} className={clsx('hb-banner', wordsOpen === i && 'has-words')}>
              <ImageBox src={b.imageUrl} alt="" rounded={10} style={{ aspectRatio: String(meta.aspect) }} />
              <div className="stack gap-xs" style={{ flex: 1, minWidth: 0 }}>
                <label className="label">
                  {t("Tapping it opens")}
                  <select className="input" value={link.type} onChange={(e) => setLink(e.target.value)}>
                    <option value="">{t("Nothing")}</option>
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
                <div className="row gap-xs">
                  <button type="button" className="icon-btn" onClick={() => moveBanner(i, -1)} disabled={i === 0} title={t("Move up")}><ChevronUp size={14} /></button>
                  <button type="button" className="icon-btn" onClick={() => moveBanner(i, 1)} disabled={i === block.banners.length - 1} title={t("Move down")}><ChevronDown size={14} /></button>
                  <button type="button" className="icon-btn danger" onClick={() => onChange({ banners: block.banners.filter((_, j) => j !== i) })} title={t("Remove")}><Trash2 size={14} /></button>
                  <button type="button" className={clsx('btn ghost sm', wordsOpen === i && 'active')} onClick={() => setWordsOpen(wordsOpen === i ? null : i)}>
                    <Type size={14} /> {b.titleEn || b.titleAr ? t("Words and colours") : t("Add words and colours")}
                  </button>
                </div>
              </div>
              {wordsOpen === i ? (
                <BannerWords banner={b} aspect={meta.aspect} showButton={!!b.link} onChange={(patch) => setBanner(i, patch)} />
              ) : null}
            </div>
          );
        })}
      </div>
      {block.banners.length < meta.max ? (
        <label className={clsx('btn ghost', uploading && 'disabled')} style={{ alignSelf: 'flex-start' }}>
          {uploading ? <span className="spinner" /> : <Upload size={15} />} {t("Add a picture")}
          <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={uploading} onChange={onPick} />
        </label>
      ) : null}
    </div>
  );
}

/** Title, words and button in English and Arabic, colours, and a preview. */
export function BannerWords({ banner, aspect, showButton, onChange }) {
  const field = (key, label, max, rtl) => (
    <label className="label">
      {label}
      <input className="input" dir={rtl ? 'rtl' : undefined} maxLength={max} value={banner[key] || ''} onChange={(e) => onChange({ [key]: e.target.value })} />
    </label>
  );
  return (
    <div className="hb-words">
      <BannerPreview
        imageUrl={banner.imageUrl}
        aspect={aspect}
        style={banner.style}
        showButton={showButton}
        text={{
          en: { title: banner.titleEn, subtitle: banner.subtitleEn, cta: banner.ctaEn },
          ar: { title: banner.titleAr, subtitle: banner.subtitleAr, cta: banner.ctaAr },
        }}
      />
      <div className="stack gap-sm">
        <p className="muted xs">{t("Leave the title empty to show the picture alone. An empty Arabic field shows the English words.")}</p>
        <div className="form two">
          {field('titleEn', t("Title (English)"), 60)}
          {field('titleAr', t("Title (Arabic)"), 60, true)}
          {field('subtitleEn', t("Subtitle in English (optional)"), 120)}
          {field('subtitleAr', t("Subtitle in Arabic (optional)"), 120, true)}
          {field('ctaEn', t("Button text in English (optional)"), 30)}
          {field('ctaAr', t("Button text in Arabic (optional)"), 30, true)}
        </div>
        {!showButton ? <p className="muted xs">{t("The button shows only when the banner opens something.")}</p> : null}
        <BannerStyleFields value={banner.style} onChange={(style) => onChange({ style })} />
      </div>
    </div>
  );
}

/** Picked products as small photo tiles, plus a search box to add more (up to 20). */
export function ProductPicker({ value, onChange, products, vendorName, max = MAX_PRODUCTS }) {
  const [q, setQ] = useState('');
  const byId = (id) => products.find((p) => p.id === id);
  const query = q.trim().toLowerCase();
  const results = query
    ? products.filter((p) => !value.includes(p.id) && `${p.name} ${vendorName(p.vendor_id)} ${p.sku || ''}`.toLowerCase().includes(query)).slice(0, 8)
    : [];
  const move = (i, dir) => {
    const j = i + dir;
    if (j < 0 || j >= value.length) return;
    const next = [...value];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  const full = value.length >= max;
  return (
    <div className="stack gap-sm">
      <span className="muted xs">{t("{0} of {1} picked", { 0: value.length, 1: max })}</span>
      <div className="hb-picked">
        {value.map((id, i) => {
          const p = byId(id);
          return (
            <div key={id} className="hb-pick">
              <ImageBox src={p?.imageUrl || p?.image_url} alt="" rounded={8} style={{ aspectRatio: '3 / 4' }} />
              <span className="xs truncate">{p ? p.name : t("Removed product")}</span>
              <div className="row gap-xs">
                <button type="button" className="icon-btn" onClick={() => move(i, -1)} disabled={i === 0} title={t("Move left")}><ChevronUp size={12} style={{ transform: 'rotate(-90deg)' }} /></button>
                <button type="button" className="icon-btn" onClick={() => move(i, 1)} disabled={i === value.length - 1} title={t("Move right")}><ChevronDown size={12} style={{ transform: 'rotate(-90deg)' }} /></button>
                <button type="button" className="icon-btn danger" onClick={() => onChange(value.filter((x) => x !== id))} title={t("Remove")}><X size={12} /></button>
              </div>
            </div>
          );
        })}
      </div>
      {!full ? (
        <div className="stack gap-xs">
          <div className="input-group">
            <span className="input-addon"><Search size={14} /></span>
            <input className="input" value={q} placeholder={t("Search products to add…")} onChange={(e) => setQ(e.target.value)} />
          </div>
          {results.map((p) => (
            <button key={p.id} type="button" className="hb-result" onClick={() => { onChange([...value, p.id].slice(0, max)); setQ(''); }}>
              <ImageBox src={p.imageUrl || p.image_url} alt="" rounded={6} style={{ width: 36, height: 44, flex: '0 0 36px' }} />
              <span className="stack" style={{ minWidth: 0, flex: 1 }}>
                <strong className="truncate">{p.name}</strong>
                <span className="muted xs truncate">{vendorName(p.vendor_id)} · {formatCurrencyStr(p.price)}</span>
              </span>
              <Plus size={15} />
            </button>
          ))}
          {query && !results.length ? <span className="muted xs">{t("No products found.")}</span> : null}
        </div>
      ) : <span className="muted xs">{t("{0} products picked. Remove one to add another.", { 0: max })}</span>}
    </div>
  );
}

/** A small phone that sketches the home page, top to bottom. */
/** Banner in the small phone preview: picture, and the title in its colours. */
function MiniBanner({ banner }) {
  const s = bannerStyle(banner.style);
  const a = (k) => Math.round((s.coverStrength / 100) * k * 255).toString(16).padStart(2, '0');
  return (
    <>
      <img src={banner.imageUrl} alt="" />
      {banner.titleEn ? (
        <div className="hb-p-cap" style={{ background: `linear-gradient(to top, ${s.coverColor}${a(1)}, ${s.coverColor}${a(0.18)} 65%, transparent)`, color: s.textColor }}>
          {banner.titleEn}
        </div>
      ) : null}
    </>
  );
}

function PhonePreview({ blocks, products, vendors, openId, showName }) {
  const photo = (p) => p?.imageUrl || p?.image_url;
  const pickedProducts = (b) => (b.source === 'manual' ? b.productIds.map((id) => products.find((p) => p.id === id)).filter(Boolean) : products.slice(0, 6));
  return (
    <aside className="hb-preview" aria-label={t("Phone preview")}>
      <p className="eyebrow">{t("Phone preview")}</p>
      <div className="hb-phone">
        {blocks.filter((b) => b.visible).map((b) => {
          const title = b.titleEn || '';
          const head = title ? <div className="hb-p-head"><span>{title}</span>{b.seeAll ? <i>{t("See all")}</i> : null}</div> : null;
          let body = null;
          if (b.type === 'banner_slider') {
            body = <div className="hb-p-banner" style={{ aspectRatio: '3 / 2' }}>{b.banners[0] ? <MiniBanner banner={b.banners[0]} /> : <span>{t("Live ads")}</span>}</div>;
          } else if (b.type === 'banner_pair') {
            body = <div className="hb-p-two">{[0, 1].map((k) => <div key={k} className="hb-p-banner" style={{ aspectRatio: '3 / 4' }}>{b.banners[k] ? <MiniBanner banner={b.banners[k]} /> : null}</div>)}</div>;
          } else if (b.type === 'banner_full') {
            body = <div className="hb-p-banner" style={{ aspectRatio: '2 / 1' }}>{b.banners[0] ? <MiniBanner banner={b.banners[0]} /> : null}</div>;
          } else if (b.type === 'stores') {
            const list = b.vendorIds.length ? b.vendorIds.map((id) => vendors.find((v) => v.id === id)).filter(Boolean) : vendors.slice(0, 8);
            const lines = b.rows === 2 ? [list.filter((_, i) => i % 2 === 0), list.filter((_, i) => i % 2 === 1)] : [list];
            body = lines.map((line, k) => (
              <div key={k} className="hb-p-scroll">
                {line.slice(0, 4).map((v) => (
                  <div key={v.id} className="hb-p-store">
                    <div className="hb-p-img">{v.cover_image_url || v.logo_url ? <img src={v.cover_image_url || v.logo_url} alt="" /> : null}</div>
                    <span>{v.name}</span>
                  </div>
                ))}
              </div>
            ));
          } else if (b.type === 'categories') {
            body = <div className="hb-p-scroll">{[1, 2, 3, 4].map((k) => <div key={k} className="hb-p-chip" />)}</div>;
          } else {
            const list = pickedProducts(b);
            const card = (p) => (
              <div key={p.id} className="hb-p-card">
                <div className="hb-p-img tall">{photo(p) ? <img src={photo(p)} alt="" /> : null}</div>
                {showName ? <span className="truncate">{p.name}</span> : null}
                <b>{formatCurrencyStr(p.price)}</b>
              </div>
            );
            body = b.type === 'product_grid'
              ? <div className="hb-p-grid">{list.slice(0, 4).map(card)}</div>
              : <div className="hb-p-scroll">{list.slice(0, 4).map(card)}</div>;
          }
          return <div key={b.id} className={clsx('hb-p-block', openId === b.id && 'is-open')}>{head}{body}</div>;
        })}
      </div>
    </aside>
  );
}
