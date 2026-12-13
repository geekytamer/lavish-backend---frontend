// Pieces shared by the admin "Home page" and the store's "Store page design"
// (dashboard 1.24.0): banner words and colours, the product picker and the
// small banner in the phone preview.
import { useState } from 'react';
import { ChevronDown, ChevronUp, Plus, Search, X } from 'lucide-react';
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
 */
export function BannerProductChooser({ products, vendors, productId, onProduct, onPhoto, busy }) {
  const current = products.find((p) => p.id === productId);
  const [vendorId, setVendorId] = useState(current?.vendor_id || '');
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
      <label className="label">
        {t("Product")}
        <select className="input" value={productId || ''} disabled={vendors ? !store : false} onChange={(e) => onProduct(e.target.value)}>
          <option value="">{vendors && !store ? t("Choose the store first") : t("Choose a product…")}</option>
          {list.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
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
