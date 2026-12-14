// "Store Home page" (dashboard 1.24.0): a store designs its own page in the app
// from blocks, like the admin's Home page. The admin turns this on per store
// (Merchants list). Saved with PUT /vendors/:id/page-layout. Admins can open it
// for any store at /vendors/:id/store-page.
//
// 1.28.0 (app 2.20.0): the store page in the app has two tabs at the bottom,
// "Home" (these blocks, shown first) and "Collection" (every product).
//
// 1.31.0 (owner: "make it simple"): every block is edited in short numbered
// steps; blocks are added from a gallery of pictures; products are always
// picked by tapping their photos from the store's own products (never typed);
// banner rows are chosen by their look; photo walls have grid shapes
// (2×2 … 4×4, or any size up to 4 across and 10 down, server 1.31.0).
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronDown, ChevronUp, Eye, EyeOff, GripVertical, LayoutGrid, Lock, Plus,
  Grid3x3, House, RectangleHorizontal, RectangleVertical, Save, Trash2, Type, Upload,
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
import { ConfirmDialog, Modal } from '../components/Modal.jsx';
import { formatCurrencyStr } from '../lib/formatters.jsx';
import { BannerProductChooser, BannerWords, MiniBanner, ProductPicker } from '../components/BlockParts.jsx';
import { bannerFromPhoto, productPhotos } from '../lib/bannerPhoto.js';
import { t } from '../i18n/index.js';

const TYPES = {
  banners: { label: t("Banners"), hint: t("Big pictures that open a product: 1 wide, 2 side by side, or 3 together"), icon: RectangleHorizontal },
  photo_wall: { label: t("Photo wall"), hint: t("Photos touching in a grid, like Instagram"), icon: Grid3x3 },
  products_grid: { label: t("Products, 2 per row"), hint: t("Two products side by side with price"), icon: LayoutGrid, max: 40 },
  products_tall: { label: t("Big products, 1 per row"), hint: t("One product across the screen"), icon: RectangleVertical, max: 20 },
};
// Photo wall grid shapes: [across, down]. Any other size from "Other size".
const WALL_SHAPES = [[2, 2], [3, 2], [4, 2], [2, 3], [3, 3], [4, 3], [3, 4], [4, 4]];
const WALL_MAX = 32;
// Grid sizes always read "across × down", also in Arabic (left-to-right marks).
const gridText = (c, r) => `\u200E${c} × ${r}\u200E`;
const wallRows = (b) => b.rows || Math.max(1, Math.ceil((b.limit || 9) / (b.columns || 3)));
const wallSize = (b) => Math.min(WALL_MAX, (b.columns || 3) * wallRows(b));
const maxFor = (b) => (b.type === 'photo_wall' ? wallSize(b) : TYPES[b.type].max);
// Banner looks: how many banners and where the big one goes.
const LOOKS = [
  { key: 'one', layout: 'one', label: t("1 wide banner") },
  { key: 'two', layout: 'two', label: t("2 side by side") },
  { key: 'three-left', layout: 'three', align: 'left', label: t("3: big one first") },
  { key: 'three-right', layout: 'three', align: 'right', label: t("3: big one last") },
];
const lookOf = (b) => (b.layout === 'three' ? `three-${b.align === 'right' ? 'right' : 'left'}` : b.layout || 'one');
// Banner photo shapes: one wide banner, and in a row of 3 the big one (tall)
// and the two small ones (wide, stacked).
const SHAPES = {
  one: { aspect: 2, size: '1600×800', name: t("wide") },
  big: { aspect: 3 / 4, size: '900×1200', name: t("big") },
  small: { aspect: 3 / 2, size: '900×600', name: t("small") },
  half: { aspect: 3 / 4, size: '900×1200', name: t("tall") },
};
const COUNT = { one: 1, two: 2, three: 3 };
const AUTO = [
  { value: 'newest', label: t("Newest") },
  { value: 'best_selling', label: t("Best-selling") },
  { value: 'most_liked', label: t("Most liked") },
  { value: 'on_sale', label: t("On sale") },
];
const sourceLabel = (s) => AUTO.find((x) => x.value === s)?.label || s;
const newId = () => `sp-${Math.random().toString(16).slice(2, 12)}`;

// 1.31.0: new product blocks start with "I pick them" (the store taps its own products).
function newBlock(type) {
  const b = { id: newId(), type, visible: true, titleEn: '', titleAr: '' };
  if (type === 'banners') Object.assign(b, { layout: 'one', align: 'left', width: 'full', banners: [] });
  else Object.assign(b, { source: 'manual', productIds: [], limit: { products_tall: 6, products_grid: 10, photo_wall: 9 }[type] });
  if (type === 'photo_wall') Object.assign(b, { columns: 3, rows: 3 });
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
    const look = LOOKS.find((l) => l.key === lookOf(block))?.label || '';
    const pics = block.banners.filter((b) => b.imageUrl).length;
    return `${look} · ${t("{0} of {1} pictures", { 0: pics, 1: COUNT[block.layout] || 1 })}`;
  }
  const src = block.source === 'manual'
    ? t("{0} picked by you", { 0: block.productIds.length })
    : `${sourceLabel(block.source)} · ${t("up to {0}", { 0: block.type === 'photo_wall' ? wallSize(block) : block.limit })}`;
  return block.type === 'photo_wall' ? `${gridText(block.columns || 3, wallRows(block))} · ${src}` : src;
}

/** Small drawings of each block, for the "Add a block" gallery. */
function BlockArt({ type }) {
  if (type === 'banners') {
    return (
      <span className="sd-art sd-art-banners">
        <i className="wide" />
        <span><i /><i /></span>
      </span>
    );
  }
  if (type === 'photo_wall') return <WallArt columns={3} rows={3} />;
  if (type === 'products_grid') {
    return (
      <span className="sd-art sd-art-grid">
        {[0, 1, 2, 3].map((k) => <span key={k}><i /><b /></span>)}
      </span>
    );
  }
  return <span className="sd-art sd-art-tall"><span><i /><b /></span></span>;
}
function WallArt({ columns, rows, small }) {
  return (
    <span className={clsx('sd-wall', small && 'small')} style={{ gridTemplateColumns: `repeat(${columns}, 1fr)` }}>
      {Array.from({ length: columns * rows }, (_, k) => <i key={k} />)}
    </span>
  );
}
function LookArt({ look }) {
  if (look.layout === 'one') return <span className="sd-look"><i style={{ gridColumn: '1 / -1', height: '62%', alignSelf: 'center' }} /></span>;
  if (look.layout === 'two') return <span className="sd-look"><i /><i /></span>;
  const big = <i key="b" />;
  const small = <span key="s" className="sd-look-stack"><i /><i /></span>;
  return <span className="sd-look">{look.align === 'right' ? [small, big] : [big, small]}</span>;
}

function Step({ n, title, hint, children }) {
  return (
    <section className="sd-step">
      <header>
        <span className="sd-num">{n}</span>
        <span className="stack" style={{ minWidth: 0 }}>
          <strong>{title}</strong>
          {hint ? <span className="muted xs">{hint}</span> : null}
        </span>
      </header>
      <div className="sd-step-body">{children}</div>
    </section>
  );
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
  const [tab, setTab] = useState('home');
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

  const save = useMutation({
    // `collection` (top/end/off) is still sent for app versions before 2.20.0.
    mutationFn: () => api.put(`/vendors/${vendorId}/page-layout`, { blocks, options }),
    onSuccess: () => {
      setDirty(false);
      notify({ type: 'success', message: t("Saved. Shoppers see it the next time they open your store.") });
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
        <h3>{t("Design your store Home page")}</h3>
        <p className="muted">
          {t("Shoppers can open your store on your own Home page in the app, with banners and products you arrange, and a Collection tab with all your products. This is not turned on for your store yet. Ask Lavish Look to turn it on.")}
        </p>
      </div>
    );
  }

  const gallery = (
    <div className="sd-gallery">
      {Object.entries(TYPES).map(([type, meta]) => (
        <button key={type} type="button" className="sd-gallery-item" onClick={() => add(type)}>
          <BlockArt type={type} />
          <strong>{meta.label}</strong>
          <span className="muted xs">{meta.hint}</span>
        </button>
      ))}
    </div>
  );

  return (
    <div className="stack gap-lg">
      <div className="card sd-head">
        <div style={{ minWidth: 0, flex: '1 1 320px' }}>
          <p className="eyebrow">{storeName || t("Your store")}</p>
          <h3>{t("Store Home page")}</h3>
          <p className="muted xs">
            {t("Build the first page shoppers see in your store: add blocks, tap your products to fill them, then save. All your products are always in the Collection tab too.")}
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
        <div className="row gap-sm" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="btn ghost" onClick={() => setAdding(true)}><Plus size={16} /> {t("Add a block")}</button>
          <button type="button" className="btn brand" onClick={() => save.mutate()} disabled={save.isPending || !dirty}>
            {save.isPending ? <span className="spinner" /> : <Save size={16} />} {dirty ? t("Save and publish") : t("Saved")}
          </button>
        </div>
      </div>

      <div className="hb-layout">
        <div className="stack gap-sm" style={{ minWidth: 0 }}>
          {!blocks.length ? (
            <div className="card stack gap-sm">
              <strong>{t("Start with a block")}</strong>
              <p className="muted xs">{t("Tap a block to add it. You can add as many as you like and change their order later.")}</p>
              {gallery}
            </div>
          ) : null}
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
                  <span className="sd-row-num">{i + 1}</span>
                  <span className="hb-type"><Icon size={17} /></span>
                  <button type="button" className="hb-name" onClick={() => setOpenId(open ? null : block.id)}>
                    <strong className="truncate">{block.titleEn || meta.label}{block.titleAr ? <span className="muted xs"> · {block.titleAr}</span> : null}</strong>
                    <span className="muted xs truncate">{block.visible ? summary(block) : t("Hidden in the app")}</span>
                  </button>
                  <div className="row gap-xs">
                    <button type="button" className="btn ghost sm" onClick={() => setOpenId(open ? null : block.id)}>{open ? t("Done") : t("Edit")}</button>
                    <button type="button" className="icon-btn" onClick={() => move(i, i - 1)} disabled={i === 0} title={t("Move up")}><ChevronUp size={14} /></button>
                    <button type="button" className="icon-btn" onClick={() => move(i, i + 1)} disabled={i === blocks.length - 1} title={t("Move down")}><ChevronDown size={14} /></button>
                    <button type="button" className="icon-btn" onClick={() => edit(block.id, { visible: !block.visible })} title={block.visible ? t("Hide") : t("Show")}>
                      {block.visible ? <Eye size={15} /> : <EyeOff size={15} />}
                    </button>
                    <button type="button" className="icon-btn danger" onClick={() => setRemoving(block)} title={t("Remove")}><Trash2 size={15} /></button>
                  </div>
                </div>
                {open ? (
                  <BlockEditor
                    block={block}
                    onChange={(patch) => edit(block.id, patch)}
                    onDone={() => setOpenId(null)}
                    products={products}
                    storeName={storeName}
                    uploading={uploading}
                    onPickBanner={(e, k) => pickBanner(e, block, k)}
                    onProductPhoto={(k, url) => productPhoto(block, k, url)}
                  />
                ) : null}
              </div>
            );
          })}
          {blocks.length ? (
            <button type="button" className="sd-add-row" onClick={() => setAdding(true)}><Plus size={16} /> {t("Add a block")}</button>
          ) : null}
        </div>
        <StorePreview blocks={blocks} products={products} openId={openId} tab={tab} onTab={setTab} />
      </div>

      <Modal open={adding} title={t("Add a block")} subtitle={t("Tap the one you want")} onClose={() => setAdding(false)} size="wide">
        {gallery}
      </Modal>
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

function TitleFields({ block, onChange }) {
  return (
    <div className="form two">
      <label className="label">
        {t("Title in English")}
        <input className="input" maxLength={60} value={block.titleEn} placeholder={t("e.g. New in")} onChange={(e) => onChange({ titleEn: e.target.value })} />
      </label>
      <label className="label">
        {t("Title in Arabic")}
        <input className="input" dir="rtl" maxLength={60} value={block.titleAr} placeholder="مثال: وصل حديثًا" onChange={(e) => onChange({ titleAr: e.target.value })} />
      </label>
    </div>
  );
}

function BlockEditor({ block, onChange, onDone, products, storeName, uploading, onPickBanner, onProductPhoto }) {
  const titleStep = (n) => (
    <Step n={n} title={t("Title above it (optional)")} hint={t("Leave empty for no title.")}>
      <TitleFields block={block} onChange={onChange} />
    </Step>
  );
  let steps;
  if (block.type === 'banners') {
    steps = <BannerRowEditor block={block} onChange={onChange} products={products} uploading={uploading} onPick={onPickBanner} onProductPhoto={onProductPhoto} titleStep={titleStep} />;
  } else if (block.type === 'photo_wall') {
    steps = (
      <>
        <Step n={1} title={t("Choose the grid")} hint={t("Across × down. Shoppers tap a photo to open the product.")}>
          <WallShapePicker block={block} onChange={onChange} />
        </Step>
        <Step n={2} title={t("Choose the photos")} hint={t("Pick {0} products to fill the {1} grid.", { 0: wallSize(block), 1: gridText(block.columns || 3, wallRows(block)) })}>
          <ProductsChooser block={block} onChange={onChange} products={products} storeName={storeName} />
        </Step>
        {titleStep(3)}
      </>
    );
  } else {
    steps = (
      <>
        <Step n={1} title={t("Choose the products")} hint={t("Tap your products in the order you want them.")}>
          <ProductsChooser block={block} onChange={onChange} products={products} storeName={storeName} />
        </Step>
        {titleStep(2)}
      </>
    );
  }
  return (
    <div className="hb-editor sd-editor">
      {steps}
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="btn ghost sm" onClick={onDone}>{t("Done with this block")}</button>
      </div>
    </div>
  );
}

/** Grid shapes as small pictures, plus "Other size" for any size up to 4 × 10. */
function WallShapePicker({ block, onChange }) {
  const cols = block.columns || 3;
  const rows = wallRows(block);
  const isPreset = WALL_SHAPES.some(([c, r]) => c === cols && r === rows);
  const [other, setOther] = useState(!isPreset);
  const set = (c, r) => {
    const size = Math.min(WALL_MAX, c * r);
    onChange({ columns: c, rows: r, limit: size, productIds: (block.productIds || []).slice(0, size) });
  };
  return (
    <div className="stack gap-sm">
      <div className="sd-shapes">
        {WALL_SHAPES.map(([c, r]) => (
          <button key={`${c}x${r}`} type="button" className={clsx('sd-shape', !other && c === cols && r === rows && 'on')} onClick={() => { setOther(false); set(c, r); }}>
            <WallArt columns={c} rows={r} small />
            <span>{gridText(c, r)}</span>
          </button>
        ))}
        <button type="button" className={clsx('sd-shape', other && 'on')} onClick={() => setOther(true)}>
          <span className="sd-shape-other">+</span>
          <span>{t("Other size")}</span>
        </button>
      </div>
      {other ? (
        <div className="row gap-sm" style={{ flexWrap: 'wrap' }}>
          <label className="label">
            {t("Across")}
            <select className="input" value={cols} onChange={(e) => set(Number(e.target.value), rows)}>
              {[2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <label className="label">
            {t("Down")}
            <select className="input" value={rows} onChange={(e) => set(cols, Number(e.target.value))}>
              {Array.from({ length: 10 }, (_, k) => k + 1).filter((n) => n * cols <= WALL_MAX).map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        </div>
      ) : null}
    </div>
  );
}

/** "I pick them" (tap photos) or "Fill it for me" (newest, best-selling…). */
function ProductsChooser({ block, onChange, products, storeName }) {
  const max = maxFor(block);
  const manual = block.source === 'manual';
  return (
    <div className="stack gap-sm">
      <Segmented
        ariaLabel={t("Which products?")}
        value={manual ? 'manual' : 'auto'}
        onChange={(v) => onChange({ source: v === 'manual' ? 'manual' : (AUTO.some((a) => a.value === block.source) ? block.source : 'newest') })}
        options={[{ value: 'manual', label: t("I pick them") }, { value: 'auto', label: t("Fill it for me") }]}
      />
      {manual ? (
        <>
          <ProductPicker
            value={block.productIds}
            onChange={(productIds) => onChange({ productIds })}
            products={products}
            vendorName={() => storeName}
            max={max}
          />
          {!block.productIds.length ? <p className="xs error">{t("Nothing picked yet: this block stays hidden in the app until you pick products.")}</p> : null}
        </>
      ) : (
        <div className="stack gap-sm">
          <div className="hb-chips">
            {AUTO.map((s) => (
              <button key={s.value} type="button" className={clsx('hb-chip', block.source === s.value && 'on')} onClick={() => onChange({ source: s.value })}>{s.label}</button>
            ))}
          </div>
          {block.type !== 'photo_wall' ? (
            <label className="label" style={{ maxWidth: 220 }}>
              {t("How many (1 to {0})", { 0: max })}
              <input
                className="input"
                type="number"
                min="1"
                max={max}
                value={block.limit}
                onChange={(e) => onChange({ limit: Math.max(1, Math.min(max, Number(e.target.value) || 1)) })}
              />
            </label>
          ) : null}
          <p className="muted xs">
            {block.source === 'on_sale'
              ? t("Products with an old price above today's price (set \"Old price\" in the product form).")
              : t("The app fills this block by itself and keeps it up to date.")}
          </p>
        </div>
      )}
    </div>
  );
}

function BannerRowEditor({ block, onChange, products, uploading, onPick, onProductPhoto, titleStep }) {
  const [wordsOpen, setWordsOpen] = useState(null);
  const max = COUNT[block.layout] || 1;
  const setBanner = (i, patch) => onChange({ banners: withBanner(block.banners, i, patch) });
  const choose = (i, id) => {
    const p = products.find((x) => x.id === id);
    const b = block.banners[i];
    const patch = { link: id ? `product:${id}` : '' };
    // No picture yet: start with the product's main photo (tap another photo to change it).
    if (p && !b?.imageUrl) patch.imageUrl = productPhotos(p)[0] || '';
    setBanner(i, patch);
  };
  const setLook = (look) => onChange({
    layout: look.layout,
    align: look.align || block.align,
    banners: block.banners.slice(0, COUNT[look.layout]),
  });
  const current = lookOf(block);
  return (
    <>
      <Step n={1} title={t("Choose the look")} hint={t("In Arabic the sides swap by themselves.")}>
        <div className="sd-shapes">
          {LOOKS.map((look) => (
            <button key={look.key} type="button" className={clsx('sd-shape wide', current === look.key && 'on')} onClick={() => setLook(look)}>
              <LookArt look={look} />
              <span>{look.label}</span>
            </button>
          ))}
        </div>
      </Step>
      <Step n={2} title={max === 1 ? t("Choose the product and picture") : t("Choose the products and pictures")} hint={t("Tap the product each banner opens, then tap one of its photos, or upload your own picture.")}>
        <div className="stack gap-sm">
          {Array.from({ length: max }, (_, i) => {
            const b = block.banners[i];
            const shape = shapeFor(block, i);
            const target = /^product:(.+)$/.exec(b?.link || '')?.[1] || '';
            return (
              <div key={i} className={clsx('hb-banner sd-banner', wordsOpen === i && 'has-words')}>
                <div className="stack gap-xs">
                  {b?.imageUrl
                    ? <ImageBox src={b.imageUrl} alt="" rounded={10} style={{ aspectRatio: String(shape.aspect) }} />
                    : <div className="hb-slot-empty" style={{ aspectRatio: String(shape.aspect) }}>{shape.size}</div>}
                  <span className="xs muted" style={{ textAlign: 'center' }}>{max > 1 ? t("Banner {0} ({1})", { 0: i + 1, 1: shape.name }) : t("Banner")}</span>
                </div>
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
                      {uploading ? <span className="spinner" /> : <Upload size={14} />} {t("Upload my own picture")}
                      <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={uploading} onChange={(e) => onPick(e, i)} />
                    </label>
                    {b?.imageUrl ? (
                      <button type="button" className={clsx('btn ghost sm', wordsOpen === i && 'active')} onClick={() => setWordsOpen(wordsOpen === i ? null : i)}>
                        <Type size={14} /> {b.titleEn || b.titleAr ? t("Words and colours") : t("Add words (optional)")}
                      </button>
                    ) : null}
                    {b ? (
                      <button type="button" className="icon-btn danger" onClick={() => onChange({ banners: block.banners.map((x, j) => (j === i ? emptyBanner() : x)) })} title={t("Clear this banner")}><Trash2 size={14} /></button>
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
      </Step>
      <Step n={3} title={t("More choices (optional)")}>
        <div className="form two">
          <div className="label">
            {t("Width")}
            <Segmented
              ariaLabel={t("Width")}
              value={block.width || 'full'}
              onChange={(width) => onChange({ width })}
              options={[{ value: 'full', label: t("Full width") }, { value: 'inset', label: t("In the middle") }]}
            />
          </div>
          {block.layout === 'one' ? (
            <div className="label">
              {t("Words on the")}
              <Segmented
                ariaLabel={t("Side")}
                value={block.align}
                onChange={(align) => onChange({ align })}
                options={[{ value: 'left', label: t("Left") }, { value: 'right', label: t("Right") }]}
              />
            </div>
          ) : null}
        </div>
      </Step>
      {titleStep(4)}
    </>
  );
}

const photoOf = (p) => p?.imageUrl || p?.image_url;
function pickProducts(b, products) {
  if (b.source === 'manual') return b.productIds.map((id) => products.find((p) => p.id === id)).filter(Boolean);
  let list = [...products];
  if (b.source === 'on_sale') list = list.filter((p) => Number(p.compare_at_price) > Number(p.price));
  if (b.source === 'most_liked') list.sort((a, c) => (c.likes || 0) - (a.likes || 0));
  if (b.source === 'best_selling') list.sort((a, c) => (c.sold || 0) - (a.sold || 0));
  return list.slice(0, b.limit);
}

/** A small phone that sketches the store page: Home or Collection, with the bottom bar. */
function StorePreview({ blocks, products, openId, tab, onTab }) {
  // 1.31.0: the phone scrolls to the block being edited.
  const phoneRef = useRef(null);
  useEffect(() => {
    const phone = phoneRef.current;
    const el = phone?.querySelector('.hb-p-block.is-open');
    if (phone && el) phone.scrollTo({ top: Math.max(0, el.offsetTop - 60), behavior: 'smooth' });
  }, [openId, tab]);
  const card = (p, tall) => (
    <div key={p.id} className="hb-p-card" style={{ flex: 'none' }}>
      <div className="hb-p-img tall" style={tall ? { height: 150 } : undefined}>{photoOf(p) ? <img src={photoOf(p)} alt="" /> : null}</div>
      <b>{formatCurrencyStr(p.price)}</b>
    </div>
  );
  // Collection is the same as before 2.20.0: product cards, 2 per row, with sort.
  const collection = <div className="hb-p-block"><div className="hb-p-grid">{products.slice(0, 6).map((p) => card(p, false))}</div></div>;
  const home = blocks.filter((b) => b.visible).map((b) => {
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
    } else if (b.type === 'photo_wall') {
      // 1.31.0: the grid shape, with empty cells where photos are still missing.
      const size = wallSize(b);
      const list = pickProducts({ ...b, limit: size }, products).slice(0, size);
      body = (
        <div className="hb-p-wall" style={{ gridTemplateColumns: `repeat(${b.columns || 3}, 1fr)` }}>
          {Array.from({ length: size }, (_, k) => list[k]).map((p, k) => <div key={p?.id || `e${k}`}>{photoOf(p) ? <img src={photoOf(p)} alt="" /> : null}</div>)}
        </div>
      );
    } else {
      const list = pickProducts(b, products);
      body = b.type === 'products_tall'
        ? <div className="stack gap-sm">{list.slice(0, 2).map((p) => card(p, true))}</div>
        : <div className="hb-p-grid">{list.slice(0, 4).map((p) => card(p, false))}</div>;
    }
    if (b.type === 'banners' && b.width === 'inset') body = <div style={{ padding: '0 14%' }}>{body}</div>;
    return <div key={b.id} className={clsx('hb-p-block', openId === b.id && 'is-open')}>{head}{body}</div>;
  });
  return (
    <aside className="hb-preview" aria-label={t("Phone preview")}>
      <p className="eyebrow">{t("Phone preview")}</p>
      <div className="hb-phone hb-phone-tabs" ref={phoneRef}>
        <div className="hb-p-banner" style={{ aspectRatio: '2 / 1', display: 'grid', placeItems: 'center' }}><span className="muted xs">{t("Cover, logo and contact")}</span></div>
        {tab === 'home' ? home : collection}
        <div className="hb-p-tabbar" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'home'} className={clsx(tab === 'home' && 'on')} onClick={() => onTab('home')}><House size={13} /> {t("Home")}</button>
          <button type="button" role="tab" aria-selected={tab === 'collection'} className={clsx(tab === 'collection' && 'on')} onClick={() => onTab('collection')}><LayoutGrid size={13} /> {t("Collection")}</button>
        </div>
      </div>
    </aside>
  );
}
