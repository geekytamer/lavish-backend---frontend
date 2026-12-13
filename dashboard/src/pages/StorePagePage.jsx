// "My store page" (dashboard 1.24.0): a store designs its own page in the app
// from blocks, like the admin's Home page: tall products (1 per row), products
// 2 per row, and banner rows (1 banner, or 3 together, words or big banner on
// the left or right). Everything scrolls down only. The admin turns this on
// per store (Merchants list). Saved with PUT /vendors/:id/page-layout (server 1.24.0).
// Admins can open it for any store at /vendors/:id/store-page.
import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlignLeft, AlignRight, ChevronDown, ChevronUp, Edit, Eye, EyeOff, GripVertical, LayoutGrid, Lock, Plus,
  RectangleHorizontal, RectangleVertical, Save, Trash2, Type, Upload,
} from 'lucide-react';
import { clsx } from 'clsx';
import { errorMessage, uploadFile, useApiClient } from '../lib/api.js';
import { useApp } from '../context/app-context.js';
import { useToast } from '../context/toast-context.js';
import { useImageCropper } from '../components/ImageCropper.jsx';
import { ImageBox } from '../components/ImageBox.jsx';
import { Segmented } from '../components/Segmented.jsx';
import { DEFAULT_BANNER_STYLE } from '../lib/bannerStyle.js';
import { ErrorState, SkeletonRows } from '../components/States.jsx';
import { ConfirmDialog } from '../components/Modal.jsx';
import { formatCurrencyStr } from '../lib/formatters.jsx';
import { BannerProductChooser, BannerWords, MiniBanner, ProductPicker } from '../components/BlockParts.jsx';
import { bannerFromPhoto, productPhotos } from '../lib/bannerPhoto.js';
import { t } from '../i18n/index.js';

const TYPES = {
  products_tall: { label: t("Tall products, 1 per row"), hint: t("Big photos, one product across the screen"), icon: RectangleVertical, max: 20 },
  products_grid: { label: t("Products, 2 per row"), hint: t("Two products side by side"), icon: LayoutGrid, max: 40 },
  banners: { label: t("Banner row"), hint: t("1 wide banner, 2 side by side, or 3 together"), icon: RectangleHorizontal },
};
// Banner photo shapes: one wide banner, and in a row of 3 the big one (tall)
// and the two small ones (wide, stacked).
const SHAPES = {
  one: { aspect: 2, size: '1600×800' },
  big: { aspect: 3 / 4, size: '900×1200' },
  small: { aspect: 3 / 2, size: '900×600' },
  half: { aspect: 3 / 4, size: '900×1200' },
};
const COUNT = { one: 1, two: 2, three: 3 };
const SOURCES = [
  { value: 'newest', label: t("Newest") },
  { value: 'manual', label: t("I choose them") },
  { value: 'best_selling', label: t("Best-selling") },
  { value: 'most_liked', label: t("Most liked") },
  { value: 'on_sale', label: t("On sale") },
];
const sourceLabel = (s) => SOURCES.find((x) => x.value === s)?.label || s;
const newId = () => `sp-${Math.random().toString(16).slice(2, 12)}`;

function newBlock(type) {
  const b = { id: newId(), type, visible: true, titleEn: '', titleAr: '' };
  if (type === 'banners') Object.assign(b, { layout: 'one', align: 'left', width: 'full', banners: [] });
  else Object.assign(b, { source: 'newest', productIds: [], limit: type === 'products_tall' ? 6 : 10 });
  return b;
}

const shapeFor = (block, index) => {
  if (block.layout === 'three') return SHAPES[index === 0 ? 'big' : 'small'];
  return block.layout === 'two' ? SHAPES.half : SHAPES.one;
};
const emptyBanner = (patch) => ({ imageUrl: '', link: '', titleEn: '', titleAr: '', subtitleEn: '', subtitleAr: '', ctaEn: '', ctaAr: '', style: { ...DEFAULT_BANNER_STYLE }, ...patch });
/** Puts `patch` on banner `index`, adding empty ones before it when needed. */
const withBanner = (banners, index, patch) => {
  const next = [...banners];
  while (next.length <= index) next.push(emptyBanner());
  next[index] = { ...next[index], ...patch };
  return next;
};

function summary(block) {
  if (block.type === 'banners') {
    const side = block.align === 'right' ? t("right") : t("left");
    const pics = block.banners.filter((b) => b.imageUrl).length;
    const where = block.width === 'inset' ? ` · ${t("in the middle")}` : '';
    if (block.layout === 'two') return t("2 banners side by side · {0} of 2 pictures", { 0: pics }) + where;
    return (block.layout === 'three'
      ? t("3 banners · big one on the {0} · {1} of 3 pictures", { 0: side, 1: pics })
      : t("1 banner · words on the {0} · {1} of 1 picture", { 0: side, 1: pics })) + where;
  }
  const src = block.source === 'manual'
    ? t("{0} picked by you", { 0: block.productIds.length })
    : `${sourceLabel(block.source)} · ${t("up to {0}", { 0: block.limit })}`;
  return src;
}

export function StorePagePage() {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const { cropFile, cropperModal } = useImageCropper();
  const { id: routeId } = useParams();
  const { vendorId: ownId, isAdmin } = useApp();
  const vendorId = routeId || ownId;

  const layoutQ = useQuery({
    queryKey: ['page-layout', api.base, vendorId],
    queryFn: () => api.get(`/vendors/${vendorId}/page-layout`),
    enabled: !!vendorId,
  });
  const productsQ = useQuery({
    queryKey: ['products-store', api.base, vendorId],
    queryFn: () => api.get(`/products/vendor/${vendorId}`).then((d) => d.products || []),
    enabled: !!vendorId,
  });
  const vendorQ = useQuery({
    queryKey: ['vendor', api.base, vendorId],
    queryFn: () => api.get(`/vendors/${vendorId}`).then((d) => d.vendor),
    enabled: !!vendorId,
  });
  const products = useMemo(
    () => (productsQ.data || []).filter((p) => (p.status || 'active') === 'active'),
    [productsQ.data],
  );
  const storeName = vendorQ.data?.name || '';

  const [blocks, setBlocks] = useState([]);
  const [options, setOptions] = useState({ collection: 'end' });
  const [dirty, setDirty] = useState(false);
  const [synced, setSynced] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState(null);
  const [dragIndex, setDragIndex] = useState(null);
  const [uploading, setUploading] = useState(false);
  if (layoutQ.data && layoutQ.data !== synced) {
    setSynced(layoutQ.data);
    setBlocks(layoutQ.data.blocks || []);
    // 1.27.0: where the full Collection goes (older saves only had showAllProducts).
    const o = layoutQ.data.options || {};
    setOptions({ collection: o.collection || (o.showAllProducts === false ? 'off' : 'end') });
    setDirty(false);
  }
  const enabled = !!layoutQ.data?.enabled;
  const locked = !enabled && !isAdmin;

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

  // Owner rule (1.26.0, same check on the server): the page is mostly products.
  // Visible banner rows must be fewer than product blocks, and two banner rows
  // can't sit next to each other.
  const shown = blocks.filter((b) => b.visible);
  const bannerRows = shown.filter((b) => b.type === 'banners').length;
  const productBlocks = shown.length - bannerRows;
  const together = shown.some((b, i) => i > 0 && b.type === 'banners' && shown[i - 1].type === 'banners');
  const problem = bannerRows && bannerRows >= productBlocks
    ? t("Most of your page must be products: add {0} more product block(s), or remove a banner row.", { 0: bannerRows + 1 - productBlocks })
    : together ? t("Put a product block between two banner rows.") : '';
  const bannerAllowed = bannerRows + 1 < productBlocks;

  const save = useMutation({
    mutationFn: () => api.put(`/vendors/${vendorId}/page-layout`, { blocks, options }),
    onSuccess: () => {
      setDirty(false);
      notify({ type: 'success', message: t("Store page saved. Shoppers see it the next time they open your store.") });
      qc.invalidateQueries({ queryKey: ['page-layout', api.base, vendorId] });
    },
    onError: (err) => notify({ type: 'error', message: errorMessage(err) }),
  });

  // A picture for banner `index` of a row: uploaded by the store, or (1.27.0)
  // one of the photos of the product the banner opens.
  const pickBanner = async (e, block, index) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const shape = shapeFor(block, index);
    let cropped;
    try {
      cropped = await cropFile(file, { aspect: shape.aspect, cropShape: 'rect', label: TYPES.banners.label });
    } catch {
      return; // cancelled
    }
    setUploading(true);
    try {
      const url = await uploadFile(api, cropped);
      if (url) edit(block.id, { banners: withBanner(block.banners, index, { imageUrl: url }) });
    } catch (err) {
      notify({ type: 'error', message: errorMessage(err) });
    } finally {
      setUploading(false);
    }
  };
  const productPhoto = async (block, index, photo) => {
    setUploading(true);
    try {
      const shape = shapeFor(block, index);
      const url = await bannerFromPhoto(photo, { aspect: shape.aspect, label: TYPES.banners.label, cropFile, upload: (f) => uploadFile(api, f) });
      edit(block.id, { banners: withBanner(block.banners, index, { imageUrl: url }) });
    } catch (err) {
      if (err) notify({ type: 'error', message: errorMessage(err) });
    } finally {
      setUploading(false);
    }
  };

  if (layoutQ.isLoading) return <div className="card"><SkeletonRows rows={6} /></div>;
  if (layoutQ.isError) return <ErrorState error={layoutQ.error} onRetry={() => layoutQ.refetch()} />;

  if (locked) {
    return (
      <div className="card stack gap-sm" style={{ maxWidth: 640 }}>
        <span className="hb-type"><Lock size={17} /></span>
        <h3>{t("Design your store page")}</h3>
        <p className="muted">
          {t("You can lay out your own store page in the app: big single products, products 2 per row and banner rows. This is not turned on for your store yet. Ask Lavish Look to turn it on.")}
        </p>
      </div>
    );
  }

  return (
    <div className="stack gap-lg">
      <div className="card">
        <div className="card-head" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div>
            <p className="eyebrow">{storeName || t("Your store")}</p>
            <h3>{t("Store page design")}</h3>
            <p className="muted xs">
              {t("What shoppers see on your store page in the app, under your cover photo and contact buttons, top to bottom. Drag a block, or use the arrows, to change the order. The page only scrolls down.")}
            </p>
            {isAdmin ? (
              <p className={clsx('xs', enabled ? 'muted' : 'error')} style={{ marginTop: 6 }}>
                {enabled
                  ? t("Turned on for this store.")
                  : t("Turned off for this store: the app shows the normal store page. Turn it on in Merchants.")}
                {' '}<Link to="/vendors">{t("Merchants")}</Link>
              </p>
            ) : null}
          </div>
          <div className="row gap-sm" style={{ position: 'relative', flexWrap: 'wrap' }}>
            <button type="button" className="btn ghost" onClick={() => setAdding((v) => !v)}><Plus size={16} /> {t("Add a block")}</button>
            <button type="button" className="btn brand" onClick={() => save.mutate()} disabled={save.isPending || !dirty || !!problem}>
              {save.isPending ? <span className="spinner" /> : <Save size={16} />} {dirty ? t("Save and publish") : t("Saved")}
            </button>
            {adding ? (
              <div className="hb-menu" role="menu">
                <p className="eyebrow">{t("Add a block")}</p>
                {Object.entries(TYPES).map(([type, meta]) => {
                  const Icon = meta.icon;
                  const blocked = type === 'banners' && !bannerAllowed;
                  return (
                    <button key={type} type="button" role="menuitem" className="hb-menu-item" onClick={() => add(type)} disabled={blocked}>
                      <span className="hb-type"><Icon size={17} /></span>
                      <span className="stack">
                        <strong>{meta.label}</strong>
                        <span className={clsx('xs', blocked ? 'error' : 'muted')}>
                          {blocked ? t("Add a product block first: your page must be mostly products.") : meta.hint}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        </div>
        <div className="label" style={{ marginTop: 6 }}>
          {t("Your full Collection (every product, with sort)")}
          <Segmented
            ariaLabel={t("Your full Collection (every product, with sort)")}
            value={options.collection}
            onChange={(collection) => { setOptions({ ...options, collection }); setDirty(true); }}
            options={[
              { value: 'start', label: t("At the top") },
              { value: 'end', label: t("At the end") },
              { value: 'off', label: t("Don't show") },
            ]}
          />
          <span className="field-hint">{t("At the top: shoppers see all your products first, then your blocks. At the end: your blocks first.")}</span>
        </div>
        <p className={clsx('xs', problem ? 'error' : 'muted')} style={{ marginTop: 10 }} role={problem ? 'alert' : undefined}>
          {t("Your page must be mostly products: fewer banner rows than product blocks, and a product block between banner rows.")}
          {' '}{t("Now: {0} product block(s), {1} banner row(s).", { 0: productBlocks, 1: bannerRows })}
          {problem ? <><br /><strong>{problem}</strong></> : null}
        </p>
      </div>

      <div className="hb-layout">
        <div className="stack gap-sm" style={{ minWidth: 0 }}>
          {!blocks.length ? <p className="muted">{t("No blocks yet. Use \"Add a block\" to start. Until you save blocks, the app shows your normal store page.")}</p> : null}
          {blocks.map((block, i) => {
            const meta = TYPES[block.type];
            const Icon = meta.icon;
            const open = openId === block.id;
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
                    <strong className="truncate">{block.titleEn || meta.label}{block.titleAr ? <span className="muted xs"> · {block.titleAr}</span> : null}</strong>
                    <span className="muted xs truncate">{block.titleEn ? `${meta.label} · ` : ''}{block.visible ? summary(block) : t("Hidden in the app")}</span>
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
                    products={products}
                    storeName={storeName}
                    uploading={uploading}
                    onPickBanner={(e, i) => pickBanner(e, block, i)}
                    onProductPhoto={(i, url) => productPhoto(block, i, url)}
                  />
                ) : null}
              </div>
            );
          })}
        </div>
        <StorePreview blocks={blocks} products={products} openId={openId} collection={options.collection} />
      </div>

      <ConfirmDialog
        open={!!removing}
        title={t("Remove this block?")}
        message={removing ? t("\"{0}\" will be removed from your store page after you save.", { 0: removing.titleEn || TYPES[removing.type].label }) : ''}
        confirmLabel={t("Remove")}
        danger
        onCancel={() => setRemoving(null)}
        onConfirm={() => { change(blocks.filter((b) => b.id !== removing.id)); setRemoving(null); }}
      />
      {cropperModal}
    </div>
  );
}

function BlockEditor({ block, onChange, products, storeName, uploading, onPickBanner, onProductPhoto }) {
  const meta = TYPES[block.type];
  return (
    <div className="hb-editor">
      <div className="form two">
        <label className="label">
          {t("Title (English, optional)")}
          <input className="input" maxLength={60} value={block.titleEn} onChange={(e) => onChange({ titleEn: e.target.value })} />
        </label>
        <label className="label">
          {t("Title (Arabic, optional)")}
          <input className="input" dir="rtl" maxLength={60} value={block.titleAr} placeholder="العنوان" onChange={(e) => onChange({ titleAr: e.target.value })} />
        </label>
      </div>

      {block.type === 'banners' ? (
        <BannerRowEditor block={block} onChange={onChange} products={products} uploading={uploading} onPick={onPickBanner} onProductPhoto={onProductPhoto} />
      ) : (
        <div className="stack gap-sm">
          <span className="label">{t("Which products?")}</span>
          <div className="hb-chips">
            {SOURCES.map((s) => (
              <button key={s.value} type="button" className={clsx('hb-chip', block.source === s.value && 'on')} onClick={() => onChange({ source: s.value })}>{s.label}</button>
            ))}
          </div>
          {block.source === 'manual' ? (
            <ProductPicker
              value={block.productIds}
              onChange={(productIds) => onChange({ productIds })}
              products={products}
              vendorName={() => storeName}
              max={meta.max}
            />
          ) : (
            <label className="label" style={{ maxWidth: 280 }}>
              {t("How many (1 to {0})", { 0: meta.max })}
              <input
                className="input"
                type="number"
                min="1"
                max={meta.max}
                value={block.limit}
                onChange={(e) => onChange({ limit: Math.max(1, Math.min(meta.max, Number(e.target.value) || 1)) })}
              />
            </label>
          )}
          {block.source === 'on_sale' ? <p className="muted xs">{t("Products with an old price above today's price (set \"Old price\" in the product form).")}</p> : null}
        </div>
      )}
    </div>
  );
}

function BannerRowEditor({ block, onChange, products, uploading, onPick, onProductPhoto }) {
  const [wordsOpen, setWordsOpen] = useState(null);
  const max = COUNT[block.layout] || 1;
  const setBanner = (i, patch) => onChange({ banners: withBanner(block.banners, i, patch) });
  const moveBanner = (i, dir) => {
    const j = i + dir;
    if (j < 0 || j >= block.banners.length) return;
    const next = [...block.banners];
    [next[i], next[j]] = [next[j], next[i]];
    onChange({ banners: next });
  };
  const choose = (i, id) => {
    const p = products.find((x) => x.id === id);
    const b = block.banners[i];
    const patch = { link: id ? `product:${id}` : '' };
    // No picture yet: start with the product's main photo (tap another photo to change it).
    if (p && !b?.imageUrl) patch.imageUrl = productPhotos(p)[0] || '';
    setBanner(i, patch);
  };
  const help = {
    one: t("Picture size: 1600×800 (the cropper keeps the right shape). In Arabic the sides swap."),
    two: t("Two banners side by side, each 900×1200. Good for two offers or two products."),
    three: t("First picture = the big tall one (900×1200). Pictures 2 and 3 = the two small ones stacked beside it (900×600). In Arabic the sides swap."),
  }[block.layout];
  return (
    <div className="stack gap-sm">
      <div className="form two">
        <div className="label">
          {t("Banners in this row")}
          <Segmented
            ariaLabel={t("Banners in this row")}
            value={block.layout}
            onChange={(layout) => onChange({ layout, banners: block.banners.slice(0, COUNT[layout]) })}
            options={[{ value: 'one', label: t("1 banner") }, { value: 'two', label: t("2 side by side") }, { value: 'three', label: t("3 banners") }]}
          />
        </div>
        <div className="label">
          {t("Width")}
          <Segmented
            ariaLabel={t("Width")}
            value={block.width || 'full'}
            onChange={(width) => onChange({ width })}
            options={[{ value: 'full', label: t("Full width") }, { value: 'inset', label: t("In the middle") }]}
          />
        </div>
        {block.layout !== 'two' ? (
          <div className="label">
            {block.layout === 'three' ? t("Big banner on the") : t("Words on the")}
            <Segmented
              ariaLabel={t("Side")}
              value={block.align}
              onChange={(align) => onChange({ align })}
              options={[
                { value: 'left', label: t("Left"), icon: AlignLeft },
                { value: 'right', label: t("Right"), icon: AlignRight },
              ]}
            />
          </div>
        ) : null}
      </div>
      <p className="muted xs">{help} {t("For each banner, choose the product it opens, then tap one of its photos, or upload your own picture.")}</p>
      <div className="hb-banners" style={{ gridTemplateColumns: '1fr' }}>
        {Array.from({ length: max }, (_, i) => {
          const b = block.banners[i];
          const shape = shapeFor(block, i);
          const target = /^product:(.+)$/.exec(b?.link || '')?.[1] || '';
          return (
            <div key={i} className={clsx('hb-banner', wordsOpen === i && 'has-words')}>
              {b?.imageUrl
                ? <ImageBox src={b.imageUrl} alt="" rounded={10} style={{ aspectRatio: String(shape.aspect) }} />
                : <div className="hb-slot-empty" style={{ aspectRatio: String(shape.aspect) }}>{t("Banner {0}", { 0: i + 1 })}<br />{shape.size}</div>}
              <div className="stack gap-xs" style={{ flex: 1, minWidth: 0 }}>
                <BannerProductChooser
                  products={products}
                  productId={target}
                  onProduct={(id) => choose(i, id)}
                  onPhoto={(url) => onProductPhoto(i, url)}
                  busy={uploading}
                />
                <div className="row gap-xs" style={{ flexWrap: 'wrap' }}>
                  <label className={clsx('btn ghost sm', uploading && 'disabled')}>
                    {uploading ? <span className="spinner" /> : <Upload size={14} />} {b?.imageUrl ? t("Upload another picture") : t("Upload a picture")}
                    <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={uploading} onChange={(e) => onPick(e, i)} />
                  </label>
                  {b ? (
                    <>
                      <button type="button" className="icon-btn" onClick={() => moveBanner(i, -1)} disabled={i === 0} title={t("Move up")}><ChevronUp size={14} /></button>
                      <button type="button" className="icon-btn" onClick={() => moveBanner(i, 1)} disabled={i >= block.banners.length - 1} title={t("Move down")}><ChevronDown size={14} /></button>
                      <button type="button" className="icon-btn danger" onClick={() => onChange({ banners: block.banners.filter((_, j) => j !== i) })} title={t("Remove")}><Trash2 size={14} /></button>
                      {b.imageUrl ? (
                        <button type="button" className={clsx('btn ghost sm', wordsOpen === i && 'active')} onClick={() => setWordsOpen(wordsOpen === i ? null : i)}>
                          <Type size={14} /> {b.titleEn || b.titleAr ? t("Words and colours") : t("Add words and colours")}
                        </button>
                      ) : null}
                    </>
                  ) : null}
                </div>
              </div>
              {wordsOpen === i && b?.imageUrl ? (
                <BannerWords banner={b} aspect={shape.aspect} showButton={!!b.link} onChange={(patch) => setBanner(i, patch)} />
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** A small phone that sketches the store page, top to bottom. */
function StorePreview({ blocks, products, openId, collection }) {
  const photo = (p) => p?.imageUrl || p?.image_url;
  const listFor = (b) => {
    if (b.source === 'manual') return b.productIds.map((id) => products.find((p) => p.id === id)).filter(Boolean);
    let list = [...products];
    if (b.source === 'on_sale') list = list.filter((p) => Number(p.compare_at_price) > Number(p.price));
    if (b.source === 'most_liked') list.sort((a, c) => (c.likes || 0) - (a.likes || 0));
    if (b.source === 'best_selling') list.sort((a, c) => (c.sold || 0) - (a.sold || 0));
    return list.slice(0, b.limit);
  };
  const card = (p, tall) => (
    <div key={p.id} className="hb-p-card" style={{ flex: 'none' }}>
      <div className="hb-p-img tall" style={tall ? { height: 150 } : undefined}>{photo(p) ? <img src={photo(p)} alt="" /> : null}</div>
      <b>{formatCurrencyStr(p.price)}</b>
    </div>
  );
  const allProducts = (
    <div className="hb-p-block">
      <div className="hb-p-head"><span>{t("Collection")}</span></div>
      <div className="hb-p-grid">{products.slice(0, 4).map((p) => card(p, false))}</div>
    </div>
  );
  return (
    <aside className="hb-preview" aria-label={t("Phone preview")}>
      <p className="eyebrow">{t("Phone preview")}</p>
      <div className="hb-phone">
        <div className="hb-p-banner" style={{ aspectRatio: '2 / 1', display: 'grid', placeItems: 'center' }}><span className="muted xs">{t("Cover, logo and contact")}</span></div>
        {collection === 'start' ? allProducts : null}
        {blocks.filter((b) => b.visible).map((b) => {
          const head = b.titleEn ? <div className="hb-p-head"><span>{b.titleEn}</span></div> : null;
          let body;
          if (b.type === 'banners') {
            if (b.layout === 'two') {
              body = (
                <div className="hb-p-two">
                  {[0, 1].map((k) => <div key={k} className="hb-p-banner" style={{ aspectRatio: '3 / 4' }}>{b.banners[k]?.imageUrl ? <MiniBanner banner={b.banners[k]} /> : null}</div>)}
                </div>
              );
            } else if (b.layout === 'three') {
              const big = <div className="hb-p-banner" style={{ aspectRatio: '3 / 4' }}>{b.banners[0] ? <MiniBanner banner={b.banners[0]} /> : null}</div>;
              const small = (
                <div style={{ display: 'grid', gap: 6 }}>
                  {[1, 2].map((k) => <div key={k} className="hb-p-banner" style={{ aspectRatio: '3 / 2' }}>{b.banners[k] ? <MiniBanner banner={b.banners[k]} /> : null}</div>)}
                </div>
              );
              body = <div className="hb-p-two" style={{ alignItems: 'stretch' }}>{b.align === 'right' ? <>{small}{big}</> : <>{big}{small}</>}</div>;
            } else {
              body = (
                <div className="hb-p-banner" style={{ aspectRatio: '2 / 1' }}>
                  {b.banners[0] ? <MiniBanner banner={b.banners[0]} align={b.align} /> : null}
                </div>
              );
            }
          } else {
            const list = listFor(b);
            body = b.type === 'products_tall'
              ? <div className="stack gap-sm">{list.slice(0, 2).map((p) => card(p, true))}</div>
              : <div className="hb-p-grid">{list.slice(0, 4).map((p) => card(p, false))}</div>;
          }
          if (b.type === 'banners' && b.width === 'inset') body = <div style={{ padding: '0 14%' }}>{body}</div>;
          return <div key={b.id} className={clsx('hb-p-block', openId === b.id && 'is-open')}>{head}{body}</div>;
        })}
        {collection === 'end' ? allProducts : null}
      </div>
    </aside>
  );
}
