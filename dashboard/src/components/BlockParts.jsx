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
 * All the products as photo tiles (dashboard 1.31.0): tap a photo to pick it,
 * nobody types a name or an ID. The search box only narrows the tiles down.
 * `selected` = picked ids (in order; tiles show their number), `single` =
 * one product only (a tick instead of a number).
 */
export function ProductGrid({ products, selected = [], onToggle, vendorName, single, full, emptyText }) {
  const [q, setQ] = useState('');
  const query = q.trim().toLowerCase();
  const list = query
    ? products.filter((p) => `${p.name} ${vendorName ? vendorName(p.vendor_id) : ''} ${p.sku || ''}`.toLowerCase().includes(query))
    : products;
  if (!products.length) return <p className="muted xs">{emptyText || t("No products yet. Add products first, then come back.")}</p>;
  return (
    <div className="stack gap-xs">
      {products.length > 8 ? (
        <div className="input-group">
          <span className="input-addon"><Search size={14} /></span>
          <input className="input" value={q} placeholder={t("Filter by name…")} onChange={(e) => setQ(e.target.value)} />
        </div>
      ) : null}
      <div className="pg-grid" role="listbox" aria-multiselectable={!single}>
        {list.map((p) => {
          const n = selected.indexOf(p.id);
          const on = n >= 0;
          return (
            <button
              key={p.id}
              type="button"
              role="option"
              aria-selected={on}
              className={clsx('pg-tile', on && 'on')}
              disabled={!on && full}
              onClick={() => onToggle(p.id)}
              title={p.name}
            >
              <span className="pg-photo">
                {p.imageUrl || p.image_url ? <img src={p.imageUrl || p.image_url} alt="" loading="lazy" /> : null}
                {on ? <span className="pg-badge">{single ? <Check size={13} /> : n + 1}</span> : null}
              </span>
              <span className="pg-name">{p.name}</span>
              <span className="pg-price">{vendorName ? `${vendorName(p.vendor_id)} · ` : ''}{formatCurrencyStr(p.price)}</span>
            </button>
          );
        })}
      </div>
      {query && !list.length ? <span className="muted xs">{t("No products found.")}</span> : null}
    </div>
  );
}

/**
 * Hand-picked products (1.31.0): tap photos in the grid to add or remove them.
 * The picked ones sit on top, in order, and can be moved.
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
  const toggle = (id) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id].slice(0, max));
  const full = value.length >= max;
  return (
    <div className="stack gap-sm">
      <span className={clsx('xs', full ? 'pg-full' : 'muted')}>
        {full
          ? t("{0} of {1} picked. Tap a picked photo to take it out.", { 0: value.length, 1: max })
          : t("{0} of {1} picked. Tap the photos you want, in the order you want them.", { 0: value.length, 1: max })}
      </span>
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
      <ProductGrid products={products} selected={value} onToggle={toggle} vendorName={vendorName} full={full} />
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
 * product's photos: tap one to use it as the banner picture.
 * 1.31.0: products are photo tiles to tap, never a list of names to read.
 */
export function BannerProductChooser({ products, vendors, productId, onProduct, onPhoto, busy }) {
  const current = products.find((p) => p.id === productId);
  const [vendorId, setVendorId] = useState(current?.vendor_id || '');
  const [picking, setPicking] = useState(false);
  const store = vendors ? (vendorId || current?.vendor_id || '') : null;
  const list = vendors ? products.filter((p) => p.vendor_id === store) : products;
  const photos = current && !picking ? productPhotos(current) : [];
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
      {vendors && !store ? null : current && !picking ? (
        <div className="pg-current">
          <ImageBox src={current.imageUrl || current.image_url} alt="" rounded={8} style={{ width: 44, height: 58, flex: '0 0 44px' }} />
          <span className="stack" style={{ minWidth: 0, flex: 1 }}>
            <span className="muted xs">{t("Opens this product")}</span>
            <strong className="truncate">{current.name}</strong>
          </span>
          <button type="button" className="btn ghost sm" onClick={() => setPicking(true)}>{t("Change")}</button>
        </div>
      ) : (
        <div className="stack gap-xs">
          <span className="label" style={{ margin: 0 }}>{t("Tap the product this banner opens")}</span>
          <ProductGrid
            products={list}
            selected={productId ? [productId] : []}
            single
            onToggle={(id) => { onProduct(id === productId ? '' : id); setPicking(false); }}
          />
        </div>
      )}
      {photos.length && onPhoto ? (
        <div className="stack gap-xs">
          <span className="muted xs">{t("Use one of its photos for the banner:")}</span>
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
