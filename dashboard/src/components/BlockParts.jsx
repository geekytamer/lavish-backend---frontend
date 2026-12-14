// Pieces shared by the admin "Home page" and the store's "Store page design"
// (dashboard 1.24.0): banner words and colours, the product picker and the
// small banner in the phone preview.
import { useState } from 'react';
import { Check, ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import { clsx } from 'clsx';
import { ImageBox } from './ImageBox.jsx';
import { BannerPreview, BannerStyleFields } from './BannerStyle.jsx';
import { bannerStyle } from '../lib/bannerStyle.js';
import { formatCurrencyStr } from '../lib/formatters.jsx';
import { productPhotos } from '../lib/bannerPhoto.js';
import { t } from '../i18n/index.js';

const MAX_PRODUCTS = 20;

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

/**
 * Every product as a photo tile (dashboard 1.31.0): tap to pick, no typing.
 * Picked tiles get a purple ring and their number (or a tick when `single`).
 * A search box shows only for long lists, to narrow them down.
 */
export function ProductGrid({ products, picked = [], onTap, single = false, full = false, vendorName, height = 420 }) {
  const [q, setQ] = useState('');
  const query = q.trim().toLowerCase();
  const multiStore = vendorName && new Set(products.map((p) => p.vendor_id)).size > 1;
  const list = query
    ? products.filter((p) => `${p.name} ${multiStore ? vendorName(p.vendor_id) : ''} ${p.sku || ''}`.toLowerCase().includes(query))
    : products;
  if (!products.length) return <p className="muted xs">{t("No products yet. Add products first, then pick them here.")}</p>;
  return (
    <div className="stack gap-xs">
      {products.length > 12 ? (
        <div className="input-group">
          <span className="input-addon"><Search size={14} /></span>
          <input className="input" value={q} placeholder={t("Find a product (optional)")} onChange={(e) => setQ(e.target.value)} />
        </div>
      ) : null}
      <div className="pg-grid" style={{ maxHeight: height }}>
        {list.map((p) => {
          const n = picked.indexOf(p.id);
          const on = n >= 0;
          return (
            <button
              key={p.id}
              type="button"
              className={clsx('pg-tile', on && 'on')}
              aria-pressed={on}
              disabled={!on && full && !single}
              onClick={() => onTap(p.id)}
              title={p.name}
            >
              <span className="pg-photo">
                {p.imageUrl || p.image_url ? <img src={p.imageUrl || p.image_url} alt="" loading="lazy" /> : null}
                {on ? <span className="pg-badge">{single ? <Check size={13} /> : n + 1}</span> : null}
              </span>
              <span className="pg-name">{p.name}</span>
              <span className="pg-price">{multiStore ? `${vendorName(p.vendor_id)} · ` : ''}{formatCurrencyStr(p.price)}</span>
            </button>
          );
        })}
        {query && !list.length ? <span className="muted xs">{t("No products found.")}</span> : null}
      </div>
    </div>
  );
}

/**
 * Pick products by tapping their photos (1.31.0). The picked ones show on
 * top in order: move them with the arrows, or tap a photo again to take it out.
 */
export function ProductPicker({ value, onChange, products, vendorName, max = MAX_PRODUCTS }) {
  const byId = (id) => products.find((p) => p.id === id);
  const move = (i, dir) => {
    const j = i + dir;
    if (j < 0 || j >= value.length) return;
    const next = [...value];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  const full = value.length >= max;
  const tap = (id) => {
    if (value.includes(id)) onChange(value.filter((x) => x !== id));
    else if (!full) onChange([...value, id]);
  };
  return (
    <div className="stack gap-sm">
      <div className="row gap-sm" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <span className={clsx('pg-count', full && 'full')}>{t("{0} of {1} picked", { 0: value.length, 1: max })}</span>
        {value.length ? <button type="button" className="btn ghost sm" onClick={() => onChange([])}><X size={13} /> {t("Clear all")}</button> : null}
      </div>
      {value.length ? (
        <div className="hb-picked">
          {value.map((id, i) => {
            const p = byId(id);
            return (
              <div key={id} className="hb-pick">
                <ImageBox src={p?.imageUrl || p?.image_url} alt="" rounded={8} style={{ aspectRatio: '3 / 4' }} />
                <span className="xs truncate">{i + 1}. {p ? p.name : t("Removed product")}</span>
                <div className="row gap-xs">
                  <button type="button" className="icon-btn" onClick={() => move(i, -1)} disabled={i === 0} title={t("Move left")}><ChevronUp size={12} style={{ transform: 'rotate(-90deg)' }} /></button>
                  <button type="button" className="icon-btn" onClick={() => move(i, 1)} disabled={i === value.length - 1} title={t("Move right")}><ChevronDown size={12} style={{ transform: 'rotate(-90deg)' }} /></button>
                  <button type="button" className="icon-btn danger" onClick={() => onChange(value.filter((x) => x !== id))} title={t("Remove")}><X size={12} /></button>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
      <span className="muted xs">{full ? t("{0} products picked. Tap a picked photo to take it out.", { 0: max }) : t("Tap a product to add it. Tap it again to take it out.")}</span>
      <ProductGrid products={products} picked={value} onTap={tap} full={full} vendorName={vendorName} />
    </div>
  );
}

/** Banner in the small phone preview: picture, and the title in its colours. */
export function MiniBanner({ banner, align }) {
  const s = bannerStyle(banner.style);
  const a = (k) => Math.round((s.coverStrength / 100) * k * 255).toString(16).padStart(2, '0');
  return (
    <>
      <img src={banner.imageUrl} alt="" />
      {banner.titleEn ? (
        <div className="hb-p-cap" style={{ justifyContent: align === 'right' ? 'flex-end' : undefined, textAlign: align || undefined, background: `linear-gradient(to top, ${s.coverColor}${a(1)}, ${s.coverColor}${a(0.18)} 65%, transparent)`, color: s.textColor }}>
          {banner.titleEn}
        </div>
      ) : null}
    </>
  );
}

/**
 * Pick the product a banner opens (1.27.0): first the store (when `vendors`
 * is given, for the admin), then that store's products. Under it, the
 * product's photos: tap one to use it as the banner picture. 1.31.0: the
 * products are photo tiles to tap, not a drop-down list.
 */
export function BannerProductChooser({ products, vendors, productId, onProduct, onPhoto, busy }) {
  const current = products.find((p) => p.id === productId);
  const [vendorId, setVendorId] = useState(current?.vendor_id || '');
  const [changing, setChanging] = useState(false);
  const store = vendors ? (vendorId || current?.vendor_id || '') : null;
  const list = vendors ? products.filter((p) => p.vendor_id === store) : products;
  const photos = current ? productPhotos(current) : [];
  return (
    <div className="stack gap-xs">
      {vendors ? (
        <label className="label">
          {t("Store")}
          <select className="input" value={store} onChange={(e) => { setVendorId(e.target.value); onProduct(''); }}>
            <option value="">{t("Choose a store…")}</option>
            {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </label>
      ) : null}
      {current && !changing ? (
        <div className="pg-chosen">
          <ImageBox src={current.imageUrl || current.image_url} alt="" rounded={8} style={{ width: 44, height: 58, flex: '0 0 44px' }} />
          <span className="stack" style={{ minWidth: 0, flex: 1 }}>
            <span className="muted xs">{t("Opens this product")}</span>
            <strong className="truncate">{current.name}</strong>
            <span className="xs" style={{ color: 'var(--brand-ink)' }}>{formatCurrencyStr(current.price)}</span>
          </span>
          <button type="button" className="btn ghost sm" onClick={() => setChanging(true)}>{t("Change")}</button>
        </div>
      ) : vendors && !store ? null : (
        <div className="stack gap-xs">
          <span className="label">{t("Tap the product this banner opens")}</span>
          <ProductGrid products={list} picked={productId ? [productId] : []} single height={300} onTap={(id) => { onProduct(id); setChanging(false); }} />
          {current ? <button type="button" className="btn ghost sm" style={{ justifySelf: 'start' }} onClick={() => setChanging(false)}>{t("Keep {0}", { 0: current.name })}</button> : null}
        </div>
      )}
      {photos.length && onPhoto ? (
        <div className="stack gap-xs">
          <span className="muted xs">{t("Tap one of its photos to use it as the banner picture:")}</span>
          <div className="row gap-xs" style={{ flexWrap: 'wrap' }}>
            {photos.slice(0, 10).map((url) => (
              <button key={url} type="button" className="hb-photo-pick" disabled={busy} onClick={() => onPhoto(url)} title={t("Use this photo")}>
                <img src={url} alt="" loading="lazy" />
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
