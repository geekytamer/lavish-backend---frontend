// Banner words and colours (dashboard 1.20.0, server 1.20.0): the admin
// picks the text colour, the cover (a fade over the photo behind the text)
// and its strength, and the button colour, and sees the banner as the app
// shows it, in English or Arabic.
import { useState } from 'react';
import { clsx } from 'clsx';
import { Segmented } from './Segmented.jsx';
import { t } from '../i18n/index.js';
import { DEFAULT_BANNER_STYLE, SWATCHES, bannerStyle, readableOn } from '../lib/bannerStyle.js';

function ColorRow({ label, value, onChange }) {
  return (
    <div className="bs-row">
      <span className="label" style={{ margin: 0 }}>{label}</span>
      <div className="bs-swatches">
        {SWATCHES.map((c) => (
          <button
            key={c}
            type="button"
            className={clsx('bs-swatch', value === c && 'on')}
            style={{ background: c }}
            onClick={() => onChange(c)}
            aria-label={`${label} ${c}`}
            title={c}
          />
        ))}
        <label className="bs-custom" title={t("Any colour")}>
          <input type="color" value={value} onChange={(e) => onChange(e.target.value.toUpperCase())} aria-label={t("Any colour")} />
          <span className="mono xs">{value}</span>
        </label>
      </div>
    </div>
  );
}

/** Colour pickers. `value` = { textColor, coverColor, coverStrength, buttonColor }. */
export function BannerStyleFields({ value, onChange }) {
  const s = bannerStyle(value);
  const set = (patch) => onChange({ ...s, ...patch });
  return (
    <div className="stack gap-sm">
      <ColorRow label={t("Text colour")} value={s.textColor} onChange={(textColor) => set({ textColor })} />
      <ColorRow label={t("Cover colour (behind the text)")} value={s.coverColor} onChange={(coverColor) => set({ coverColor })} />
      <div className="bs-row">
        <span className="label" style={{ margin: 0 }}>{t("Cover strength")}</span>
        <div className="bs-range">
          <input type="range" min="0" max="100" step="5" value={s.coverStrength} onChange={(e) => set({ coverStrength: Number(e.target.value) })} aria-label={t("Cover strength")} />
          <span className="mono xs" style={{ width: 40 }}>{s.coverStrength}%</span>
        </div>
      </div>
      <ColorRow label={t("Button colour")} value={s.buttonColor} onChange={(buttonColor) => set({ buttonColor })} />
      <button type="button" className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => onChange({ ...DEFAULT_BANNER_STYLE })}>{t("Back to the usual colours")}</button>
    </div>
  );
}

/**
 * The banner as the app shows it: photo, cover fading up from the bottom,
 * title, words and button. `text` = { en: {title, subtitle, cta}, ar: {...} }.
 */
export function BannerPreview({ imageUrl, text, style, aspect = 16 / 9, showButton = true }) {
  const [lang, setLang] = useState('en');
  const s = bannerStyle(style);
  const words = text[lang] || {};
  // An empty Arabic field shows the English words, as in the app.
  const pick = (k) => (lang === 'ar' ? words[k] || (text.ar?.title ? '' : text.en?.[k]) : words[k]) || '';
  const title = lang === 'ar' ? (text.ar?.title || text.en?.title || '') : (text.en?.title || '');
  const subtitle = pick('subtitle');
  const cta = showButton ? (pick('cta') || (lang === 'ar' ? 'تسوق الآن' : 'Shop now')) : '';
  const alpha = Math.round((s.coverStrength / 100) * 255).toString(16).padStart(2, '0');
  const soft = Math.round((s.coverStrength / 100) * 0.18 * 255).toString(16).padStart(2, '0');
  return (
    <div className="stack gap-xs">
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <span className="eyebrow">{t("How it looks in the app")}</span>
        <Segmented ariaLabel={t("Preview language")} value={lang} onChange={setLang} options={[{ value: 'en', label: 'English' }, { value: 'ar', label: 'العربية' }]} />
      </div>
      <div className="bs-preview" style={{ aspectRatio: String(aspect) }} dir={lang === 'ar' ? 'rtl' : 'ltr'}>
        {imageUrl ? <img src={imageUrl} alt="" /> : <div className="bs-noimage" />}
        {title ? (
          <div className="bs-cover" style={{ background: !imageUrl ? undefined : `linear-gradient(to top, ${s.coverColor}${alpha} 0%, ${s.coverColor}${soft} 65%, transparent 100%)` }}>
            <strong style={{ color: s.textColor }}>{title}</strong>
            {subtitle ? <span style={{ color: s.textColor, opacity: 0.85 }}>{subtitle}</span> : null}
            {cta ? <em style={{ background: s.buttonColor, color: readableOn(s.buttonColor) }}>{cta}</em> : null}
          </div>
        ) : null}
      </div>
      {!title ? <span className="muted xs">{t("No title: the picture shows alone, without words or cover.")}</span> : null}
    </div>
  );
}
