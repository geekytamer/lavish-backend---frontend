// "My store page" (dashboard 1.24.0): a store designs its own page in the app
// from blocks, like the admin's Home page: tall products (1 per row), products
// 2 per row, and banner rows (1 banner, or 3 together, words or big banner on
// the left or right). Everything scrolls down only. The admin turns this on
// per store (Merchants list). Saved with PUT /vendors/:id/page-layout (server 1.24.0).
// Admins can open it for any store at /vendors/:id/store-page.
//
// 1.28.0 (app 2.20.0): the store page in the app has two tabs at the bottom,
// "Home" (these blocks, shown first) and "Collection" (every product). The
// Collection is unchanged. New block "Photo wall": product photos touching,
// no gaps or words, like Instagram, 2 or 3 per row. No more "mostly products" rule.
//
// 1.31.0 (server 1.31.0, app 2.23.0): simpler for stores (owner, 2026-12-14).
// Blocks are added from pictures under the list, each editor is a few numbered
// steps (shape, products, title), products are always picked by tapping their
// photos (never typing a name or an ID), tapping a block in the phone preview
// opens it, and photo walls have a shape: 2, 3 or 4 across x 1 to 10 down.
import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlignLeft, AlignRight, ChevronDown, ChevronUp, Edit, Eye, EyeOff, GripVertical, LayoutGrid, Lock, Plus,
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
import { ConfirmDialog } from '../components/Modal.jsx';
import { formatCurrencyStr } from '../lib/formatters.jsx';
import { BannerProductChooser, BannerWords, MiniBanner, ProductPicker } from '../components/BlockParts.jsx';
import { bannerFromPhoto, productPhotos } from '../lib/bannerPhoto.js';
import { t } from '../i18n/index.js';

const TYPES = {
  products_tall: { label: t("Tall products, 1 per row"), hint: t("Big photos, one product across the screen"), icon: RectangleVertical, max: 20 },
  products_grid: { label: t("Products, 2 per row"), hint: t("Two products side by side"), icon: LayoutGrid, max: 40 },
  photo_wall: { label: t("Photo wall"), hint: t("Photos touching, like Instagram: 2×2, 3×3, 4×3 and more"), icon: Grid3x3, max: 30 },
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
const AUTO_SOURCES = SOURCES.filter((x) => x.value !== 'manual');
const sourceLabel = (s) => SOURCES.find((x) => x.value === s)?.label || s;
// Photo wall shapes (1.31.0): photos across x rows down. Quick picks; any
// other mix is in the two small menus under them.
const WALL_SHAPES = [[2, 2], [3, 2], [2, 3], [3, 3], [4, 2], [4, 3], [3, 4], [4, 4]];
const WALL_ACROSS = [2, 3, 4];
const WALL_DOWN = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const wallRows = (b) => b.rows || Math.max(1, Math.ceil((b.limit || 9) / (b.columns || 3)));
const wallSize = (columns, rows) => Math.min(columns * rows, TYPES.photo_wall.max);
// Banner row shapes as one choice: 1 wide, 2 side by side, 3 with the big one
// on the left or on the right.
const BANNER_SHAPES = [
  { key: 'one', layout: 'one', label: t("1 wide banner") },
  { key: 'two', layout: 'two', label: t("2 side by side") },
  { key: 'three-left', layout: 'three', align: 'left', label: t("3, big on the left") },
  { key: 'three-right', layout: 'three', align: 'right', label: t("3, big on the right") },
];
const bannerShapeKey = (b) => (b.layout === 'three' ? `three-${b.align === 'right' ? 'right' : 'left'}` : b.layout || 'one');
const newId = () => `sp-${Math.random().toString(16).slice(2, 12)}`;

function newBlock(type) {
  const b = { id: newId(), type, visible: true, titleEn: '', titleAr: '' };
  if (type === 'banners') Object.assign(b, { layout: 'one', align: 'left', width: 'full', banners: [] });
  // 1.31.0: new product blocks start with "I choose them" and the photo grid open.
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
  return block.type === 'photo_wall' ? `\u200E${block.columns || 3} × ${wallRows(block)}\u200E · ${src}` : src;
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

  return (
    <div className="stack gap-lg">
      <div className="card">
        <div className="card-head" style={{ flexWrap: 'wrap', gap: 12, borderBottom: 0, paddingBottom: 0, marginBottom: 0, alignItems: 'flex-start' }}>
          <div style={{ flex: '1 1 420px', minWidth: 0 }}>
            <p className="eyebrow">{storeName || t("Your store")}</p>
            <h3>{t("Store Home page")}</h3>
            <p className="muted xs">
              {t("Your store page in the app has two tabs at the bottom: Home (your design, shown first) and Collection (all your products). Use any mix of banners and products: there is no minimum.")}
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
            <button type="button" className="btn brand" onClick={() => save.mutate()} disabled={save.isPending || !dirty}>
              {save.isPending ? <span className="spinner" /> : <Save size={16} />} {dirty ? t("Save and publish") : t("Saved")}
            </button>
          </div>
        </div>
        <ol className="sp-steps">
          <li><b>1</b> {t("Add a block from the pictures below your page.")}</li>
          <li><b>2</b> {t("Choose its shape, then tap the products you want.")}</li>
          <li><b>3</b> {t("Press Save and publish.")}</li>
        </ol>
      </div>

      <div className="hb-layout">
        <div className="stack gap-sm" style={{ minWidth: 0 }}>
          {!blocks.length ? <p className="muted">{t("Your Home page is empty. Pick a block below to start. Until you save blocks, shoppers see only your Collection.")}</p> : null}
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
                    uploading={uploading}
                    onPickBanner={(e, i) => pickBanner(e, block, i)}
                    onProductPhoto={(i, url) => productPhoto(block, i, url)}
                  />
                ) : null}
              </div>
            );
          })}
          <AddBlocks onAdd={add} />
        </div>
        <StorePreview blocks={blocks} products={products} openId={openId} tab={tab} onTab={setTab} onOpen={(id) => { setTab('home'); setOpenId(id); }} />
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

/** A small drawing of a block's shape, used on the "add" pictures and shape choices. */
function Drawing({ kind, columns = 3, rows = 3, align }) {
  if (kind === 'photo_wall') {
    return (
      <span className="sp-draw sp-draw-wall" style={{ gridTemplateColumns: `repeat(${columns}, 13px)` }} aria-hidden="true">
        {Array.from({ length: columns * rows }, (_, i) => <i key={i} />)}
      </span>
    );
  }
  if (kind === 'products_tall') return <span className="sp-draw sp-draw-tall" aria-hidden="true"><i /><em /></span>;
  if (kind === 'products_grid') return <span className="sp-draw sp-draw-grid" aria-hidden="true"><i /><i /><em /><em /></span>;
  if (kind === 'two') return <span className="sp-draw sp-draw-two" aria-hidden="true"><i /><i /></span>;
  if (kind === 'three') {
    return (
      <span className={clsx('sp-draw sp-draw-three', align === 'right' && 'is-right')} aria-hidden="true">
        <i /><span><i /><i /></span>
      </span>
    );
  }
  return <span className="sp-draw sp-draw-one" aria-hidden="true"><i /></span>;
}

/** Pictures of every block a store can add, always under the list (1.31.0). */
function AddBlocks({ onAdd }) {
  return (
    <div className="sp-add">
      <p className="eyebrow"><Plus size={13} /> {t("Add to your page")}</p>
      <div className="sp-add-grid">
        {Object.entries(TYPES).map(([type, meta]) => (
          <button key={type} type="button" className="sp-add-tile" onClick={() => onAdd(type)}>
            <Drawing kind={type === 'banners' ? 'one' : type} columns={3} rows={2} />
            <strong>{meta.label}</strong>
            <span className="xs muted">{meta.hint}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** One numbered step inside a block editor. */
function Step({ n, title, children, hint }) {
  return (
    <section className="sp-step">
      <h4><b>{n}</b> {title}</h4>
      {hint ? <p className="muted xs">{hint}</p> : null}
      {children}
    </section>
  );
}

function TitleStep({ n, block, onChange }) {
  const [open, setOpen] = useState(!!(block.titleEn || block.titleAr));
  return (
    <Step n={n} title={t("Title above the block (optional)")}>
      {open ? (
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
      ) : (
        <button type="button" className="btn ghost sm" style={{ justifySelf: 'start' }} onClick={() => setOpen(true)}><Type size={14} /> {t("Add a title")}</button>
      )}
    </Step>
  );
}

function WallShapeStep({ block, onChange }) {
  const cols = block.columns || 3;
  const rows = wallRows(block);
  const set = (columns, r) => {
    const limit = wallSize(columns, r);
    onChange({ columns, rows: r, limit, productIds: block.productIds.slice(0, limit) });
  };
  return (
    <Step n={1} title={t("Shape of the wall")} hint={t("Photos across × rows down. Shoppers tap a photo to open the product.")}>
      <div className="sp-shapes">
        {WALL_SHAPES.map(([c, r]) => (
          <button key={`${c}x${r}`} type="button" className={clsx('sp-shape', c === cols && r === rows && 'on')} onClick={() => set(c, r)}>
            <Drawing kind="photo_wall" columns={c} rows={r} />
            <span dir="ltr">{c} × {r}</span>
          </button>
        ))}
      </div>
      <div className="row gap-sm" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
        <span className="muted xs">{t("Other shape:")}</span>
        <select className="input sp-small-select" aria-label={t("Photos across")} value={cols} onChange={(e) => set(Number(e.target.value), rows)}>
          {WALL_ACROSS.map((c) => <option key={c} value={c}>{t("{0} across", { 0: c })}</option>)}
        </select>
        <span>×</span>
        <select className="input sp-small-select" aria-label={t("Rows down")} value={rows} onChange={(e) => set(cols, Number(e.target.value))}>
          {WALL_DOWN.filter((r) => cols * r <= TYPES.photo_wall.max).map((r) => <option key={r} value={r}>{t("{0} down", { 0: r })}</option>)}
        </select>
        <span className="muted xs">= {t("{0} photos", { 0: wallSize(cols, rows) })}</span>
      </div>
    </Step>
  );
}

function ProductsStep({ n, block, onChange, products }) {
  const meta = TYPES[block.type];
  const wall = block.type === 'photo_wall';
  const max = wall ? wallSize(block.columns || 3, wallRows(block)) : meta.max;
  const manual = block.source === 'manual';
  return (
    <Step n={n} title={t("Which products?")}>
      <div className="sp-choice">
        <button type="button" className={clsx('sp-choice-card', manual && 'on')} onClick={() => onChange({ source: 'manual' })}>
          <strong>{t("I choose them")}</strong>
          <span className="xs muted">{t("Tap the photos of your products")}</span>
        </button>
        <button type="button" className={clsx('sp-choice-card', !manual && 'on')} onClick={() => onChange({ source: manual ? 'newest' : block.source })}>
          <strong>{t("Fill it for me")}</strong>
          <span className="xs muted">{t("Newest, best-selling, most liked or on sale, always up to date")}</span>
        </button>
      </div>
      {manual ? (
        <ProductPicker
          value={block.productIds}
          onChange={(productIds) => onChange({ productIds })}
          products={products}
          vendorName={undefined}
          max={max}
        />
      ) : (
        <div className="stack gap-sm">
          <div className="hb-chips">
            {AUTO_SOURCES.map((x) => (
              <button key={x.value} type="button" className={clsx('hb-chip', block.source === x.value && 'on')} onClick={() => onChange({ source: x.value })}>{x.label}</button>
            ))}
          </div>
          {wall ? (
            <p className="muted xs">{t("The wall shows up to {0} photos (its shape).", { 0: max })}</p>
          ) : (
            <div className="label">
              {t("How many?")}
              <div className="hb-chips">
                {[2, 4, 6, 10, meta.max].filter((v, i, a) => v <= meta.max && a.indexOf(v) === i).map((v) => (
                  <button key={v} type="button" className={clsx('hb-chip', block.limit === v && 'on')} onClick={() => onChange({ limit: v })}>{v}</button>
                ))}
              </div>
            </div>
          )}
          {block.source === 'on_sale' ? <p className="muted xs">{t("Products with an old price above today's price (set \"Old price\" in the product form).")}</p> : null}
        </div>
      )}
    </Step>
  );
}

function BlockEditor({ block, onChange, products, uploading, onPickBanner, onProductPhoto }) {
  if (block.type === 'banners') {
    return (
      <div className="hb-editor">
        <BannerRowEditor block={block} onChange={onChange} products={products} uploading={uploading} onPick={onPickBanner} onProductPhoto={onProductPhoto} />
        <TitleStep n={3} block={block} onChange={onChange} />
      </div>
    );
  }
  const wall = block.type === 'photo_wall';
  return (
    <div className="hb-editor">
      {wall ? <WallShapeStep block={block} onChange={onChange} /> : null}
      <ProductsStep n={wall ? 2 : 1} block={block} onChange={onChange} products={products} />
      <TitleStep n={wall ? 3 : 2} block={block} onChange={onChange} />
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
  const shapeKey = bannerShapeKey(block);
  return (
    <>
      <Step n={1} title={t("Shape of the row")}>
        <div className="sp-shapes">
          {BANNER_SHAPES.map((x) => (
            <button
              key={x.key}
              type="button"
              className={clsx('sp-shape wide', shapeKey === x.key && 'on')}
              onClick={() => onChange({ layout: x.layout, ...(x.align ? { align: x.align } : {}), banners: block.banners.slice(0, COUNT[x.layout]) })}
            >
              <Drawing kind={x.layout} align={x.align} />
              <span>{x.label}</span>
            </button>
          ))}
        </div>
        <div className="row gap-md" style={{ flexWrap: 'wrap' }}>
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
                options={[
                  { value: 'left', label: t("Left"), icon: AlignLeft },
                  { value: 'right', label: t("Right"), icon: AlignRight },
                ]}
              />
            </div>
          ) : null}
        </div>
      </Step>
      <Step n={2} title={t("Pictures")} hint={`${help} ${t("For each banner, tap the product it opens, then tap one of its photos, or upload your own picture.")}`}>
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
      </Step>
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
function StorePreview({ blocks, products, openId, tab, onTab, onOpen }) {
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
      body = (
        <div className="hb-p-wall" style={{ gridTemplateColumns: `repeat(${b.columns || 3}, 1fr)` }}>
          {pickProducts({ ...b, limit: wallSize(b.columns || 3, wallRows(b)) }, products).map((p) => <div key={p.id}>{photoOf(p) ? <img src={photoOf(p)} alt="" /> : null}</div>)}
        </div>
      );
    } else {
      const list = pickProducts(b, products);
      body = b.type === 'products_tall'
        ? <div className="stack gap-sm">{list.slice(0, 2).map((p) => card(p, true))}</div>
        : <div className="hb-p-grid">{list.slice(0, 4).map((p) => card(p, false))}</div>;
    }
    if (b.type === 'banners' && b.width === 'inset') body = <div style={{ padding: '0 14%' }}>{body}</div>;
    if (b.type !== 'banners' && b.source === 'manual' && !b.productIds.length) {
      body = <div className="sp-p-empty">{t("Tap to choose products")}</div>;
    }
    // 1.31.0: tap a block in the preview to open it on the left.
    return (
      <div
        key={b.id}
        role="button"
        tabIndex={0}
        title={t("Edit")}
        className={clsx('hb-p-block sp-p-click', openId === b.id && 'is-open')}
        onClick={() => onOpen(b.id)}
        onKeyDown={(e) => { if (e.key === 'Enter') onOpen(b.id); }}
      >
        {head}{body}
      </div>
    );
  });
  return (
    <aside className="hb-preview" aria-label={t("Phone preview")}>
      <p className="eyebrow">{t("Phone preview")}</p>
      <p className="muted xs" style={{ margin: '-4px 0 8px' }}>{t("Tap a block to change it.")}</p>
      <div className="hb-phone hb-phone-tabs">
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
