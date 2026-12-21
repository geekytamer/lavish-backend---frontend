import { useState } from 'react';
import { clsx } from 'clsx';
import { Plus, X } from 'lucide-react';
import { GarmentPicture } from './GarmentPicture.jsx';
import { MAX_MEASUREMENTS, measurementName } from '../lib/tailoring.js';
import { formatCurrencyStr } from '../lib/formatters.jsx';
import { t } from '../i18n/index.js';

/**
 * 1.52.0: tailoring settings of a product. The store ticks the measurements it
 * needs (ready-made or its own), the smallest and largest it accepts, and one
 * tailoring price added to the product price.
 */
export function TailoringEditor({ value, onChange, price, error }) {
  const [active, setActive] = useState(null);
  const [ownEn, setOwnEn] = useState('');
  const [ownAr, setOwnAr] = useState('');
  const list = value.measurements;
  const chosen = list.filter((m) => m.on);
  const setList = (measurements) => onChange({ ...value, measurements });
  const update = (key, patch) => setList(list.map((m) => (m.key === key ? { ...m, ...patch } : m)));
  const toggle = (m) => {
    if (!m.on && chosen.length >= MAX_MEASUREMENTS) return;
    // Chosen ones move up (in the order ticked), so the numbers match the picture.
    const rest = list.filter((x) => x.key !== m.key);
    const on = rest.filter((x) => x.on);
    const off = rest.filter((x) => !x.on);
    setList(m.on ? [...on, ...off, { ...m, on: false }].filter((x) => !(x.own && !x.on)) : [...on, { ...m, on: true }, ...off]);
  };
  const addOwn = () => {
    const en = ownEn.trim();
    const ar = ownAr.trim();
    if ((!en && !ar) || chosen.length >= MAX_MEASUREMENTS) return;
    let i = 1;
    while (list.some((m) => m.key === `own_${i}`)) i += 1;
    const on = list.filter((x) => x.on);
    const off = list.filter((x) => !x.on);
    setList([...on, { key: `own_${i}`, nameEn: en || ar, nameAr: ar || en, min: '1', max: '200', on: true, own: true }, ...off]);
    setOwnEn('');
    setOwnAr('');
  };
  const extra = value.price === '' ? 0 : Number(value.price) || 0;
  const base = Number(price) || 0;

  return (
    <div className="tailoring">
      <p className="field-hint">{t("Customers type their own measurements in the app. Tick what you need and the range you accept. You see every measurement on the order.")}</p>
      <div className="tailoring-grid">
        <div className="stack gap-sm">
          <div className="tailoring-row head">
            <span />
            <span>#</span>
            <span>{t("Measurement")}</span>
            <span>{t("Smallest")}</span>
            <span>{t("Largest")}</span>
          </div>
          {list.map((m) => {
            // Chosen measurements are always first, so their number is their place.
            const num = m.on ? chosen.indexOf(m) + 1 : null;
            return (
              <div key={m.key} className={clsx('tailoring-row', !m.on && 'off', active === m.key && 'active')}>
                <input type="checkbox" checked={m.on} onChange={() => toggle(m)} aria-label={measurementName(m)} />
                <span className="tailoring-num">{num || ''}</span>
                <span className="tailoring-name">
                  {measurementName(m)}
                  {m.own ? <span className="pill subtle xs">{t("your own")}</span> : null}
                  {m.own ? (
                    <button type="button" className="icon-btn" onClick={() => toggle(m)} aria-label={t("Remove {0}", { 0: measurementName(m) })}><X size={13} /></button>
                  ) : null}
                </span>
                {['min', 'max'].map((k) => (
                  <span key={k} className="input-group">
                    <input
                      className="input"
                      type="number"
                      inputMode="decimal"
                      min="1"
                      max="300"
                      step="0.5"
                      disabled={!m.on}
                      value={m[k]}
                      onFocus={() => setActive(m.key)}
                      onBlur={() => setActive(null)}
                      onChange={(e) => update(m.key, { [k]: e.target.value })}
                    />
                    <span className="input-addon">{t("cm")}</span>
                  </span>
                ))}
              </div>
            );
          })}
          <div className="tailoring-add">
            <input className="input" maxLength={40} placeholder={t("Your own: name in English")} value={ownEn} onChange={(e) => setOwnEn(e.target.value)} />
            <input className="input" dir="rtl" maxLength={40} placeholder={t("Name in Arabic")} value={ownAr} onChange={(e) => setOwnAr(e.target.value)} />
            <button type="button" className="btn" onClick={addOwn} disabled={(!ownEn.trim() && !ownAr.trim()) || chosen.length >= MAX_MEASUREMENTS}>
              <Plus size={14} /> {t("Add measurement")}
            </button>
          </div>
          <label className="label">
            <span className="label-row"><span>{t("Tailoring price (added to the product price)")}</span></span>
            <span className="input-group" style={{ maxWidth: 240 }}>
              <span className="input-addon">{t("OMR")}</span>
              <input className="input" type="number" inputMode="decimal" min="0" step="0.001" placeholder="0.000" value={value.price} onChange={(e) => onChange({ ...value, price: e.target.value })} />
            </span>
            <span className="field-hint">
              {extra > 0 && base > 0
                ? t("Customers see one price: {0}.", { 0: formatCurrencyStr(base + extra) })
                : t("Empty or 0 = the same price as the product.")}
            </span>
          </label>
          {error ? <span className="field-error">{error}</span> : null}
        </div>
        <div className="tailoring-picture">
          <GarmentPicture keys={chosen.map((m) => m.key)} active={active} width={190} />
          <span className="field-hint">{t("Customers see this picture with your measurements. Your own measurements show as a list only.")}</span>
        </div>
      </div>
    </div>
  );
}
