import { useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { clsx } from 'clsx';
import { PRESET_COLORS, colorHex, isHex } from '../lib/colors.js';
import { SIZE_PRESETS } from '../lib/catalog.js';

import { t } from '../i18n/index.js';

/** Multi-select size chips with presets and custom sizes. */
export function SizePicker({ value = [], onChange }) {
  const [custom, setCustom] = useState('');
  const toggle = (s) => onChange(value.includes(s) ? value.filter((x) => x !== s) : [...value, s]);
  const allPresets = Object.values(SIZE_PRESETS).flat();
  const customSelected = value.filter((s) => !allPresets.includes(s));
  const addCustom = () => {
    const v = custom.trim().slice(0, 20);
    if (v && !value.includes(v)) onChange([...value, v]);
    setCustom('');
  };
  return (
    <div className="stack gap-md">
      {Object.entries(SIZE_PRESETS).map(([group, sizes]) => (
        <div key={group} className="stack gap-xs">
          <span className="field-hint">{t(group)}</span>
          <div className="chip-set" role="group" aria-label={t("{0} sizes", { 0: t(group) })}>
            {sizes.map((s) => (
              <button
                key={s}
                type="button"
                className={clsx('chip', value.includes(s) && 'selected')}
                aria-pressed={value.includes(s)}
                onClick={() => toggle(s)}
              >
                {value.includes(s) ? <Check size={13} /> : null}
                {s}
              </button>
            ))}
          </div>
        </div>
      ))}
      {customSelected.length ? (
        <div className="chip-set">
          {customSelected.map((s) => (
            <button key={s} type="button" className="chip selected" onClick={() => toggle(s)} aria-label={t("Remove {0}", { 0: s })}>
              {s}
              <span className="chip-x"><X size={13} /></span>
            </button>
          ))}
        </div>
      ) : null}
      <div className="row gap-sm">
        <input
          className="input"
          placeholder={t("Custom size, e.g. 52 or 2-3Y")}
          value={custom}
          maxLength={20}
          onChange={(e) => setCustom(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addCustom();
            }
          }}
        />
        <button type="button" className="btn" onClick={addCustom} disabled={!custom.trim()}>
          <Plus size={14} /> {t("Add")}
        </button>
      </div>
    </div>
  );
}

const isLight = (hex) => {
  if (!isHex(hex)) return true;
  let h = hex.slice(1);
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 170;
};

/**
 * Multi-select colour swatches.
 * value: [{ name, hex }]
 */
export function ColorPicker({ value = [], onChange }) {
  const [customName, setCustomName] = useState('');
  const [customHex, setCustomHex] = useState('#888888');
  const selectedNames = value.map((c) => c.name.toLowerCase());
  const toggle = (c) =>
    onChange(
      selectedNames.includes(c.name.toLowerCase())
        ? value.filter((x) => x.name.toLowerCase() !== c.name.toLowerCase())
        : [...value, c],
    );
  const customs = value.filter((c) => !PRESET_COLORS.some((p) => p.name.toLowerCase() === c.name.toLowerCase()));
  const addCustom = () => {
    const name = customName.trim().slice(0, 30);
    if (!name || selectedNames.includes(name.toLowerCase())) return;
    onChange([...value, { name, hex: customHex }]);
    setCustomName('');
  };

  const renderSwatch = (c, removable = false) => {
    const selected = selectedNames.includes(c.name.toLowerCase());
    const hex = c.hex || colorHex(c.name) || '#cccccc';
    return (
      <button
        key={c.name}
        type="button"
        className={clsx('swatch', selected && 'selected')}
        aria-pressed={selected}
        title={t(c.name)}
        onClick={() => toggle(c)}
      >
        <span className="swatch-dot" style={{ background: hex, color: isLight(hex) ? '#111' : '#fff' }}>
          {selected ? removable ? <X size={14} /> : <Check size={14} /> : null}
        </span>
        <span className="swatch-name">{t(c.name)}</span>
      </button>
    );
  };

  return (
    <div className="stack gap-md">
      <div className="swatch-set" role="group" aria-label={t("Colours")}>
        {PRESET_COLORS.map((c) => renderSwatch(c))}
        {customs.map((c) => renderSwatch(c, true))}
      </div>
      <div className="row gap-sm wrap">
        <input
          type="color"
          value={customHex}
          onChange={(e) => setCustomHex(e.target.value)}
          aria-label={t("Custom colour shade")}
          style={{ width: 42, height: 40, padding: 2, border: '1px solid var(--border-strong)', borderRadius: 10, background: '#fff', cursor: 'pointer' }}
        />
        <input
          className="input grow"
          style={{ width: 'auto', flex: '1 1 160px' }}
          placeholder={t("Custom colour name, e.g. Dusty Rose")}
          value={customName}
          maxLength={30}
          onChange={(e) => setCustomName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addCustom();
            }
          }}
        />
        <button type="button" className="btn" onClick={addCustom} disabled={!customName.trim()}>
          <Plus size={14} /> {t("Add colour")}
        </button>
      </div>
    </div>
  );
}

/** Small row of colour dots for tables/cards. */
export function ColorDots({ colors = [], swatches = [], max = 6 }) {
  if (!colors.length) return null;
  return (
    <span className="color-dots" title={colors.join(', ')}>
      {colors.slice(0, max).map((c) => (
        <span key={c} className="color-dot" style={{ background: colorHex(c, swatches) || 'repeating-linear-gradient(45deg,#ddd 0 3px,#fff 3px 6px)' }} />
      ))}
      {colors.length > max ? <span className="muted xs" style={{ marginInlineStart: 6 }}>+{colors.length - max}</span> : null}
    </span>
  );
}
