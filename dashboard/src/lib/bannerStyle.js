// Banner colours (dashboard 1.20.0): defaults and helpers.
export const DEFAULT_BANNER_STYLE = Object.freeze({
  textColor: '#FFFFFF',
  coverColor: '#000000',
  coverStrength: 68,
  buttonColor: '#FFFFFF',
});

export const SWATCHES = ['#FFFFFF', '#141210', '#9255C8', '#C7A2F0', '#3B1A55', '#F1E8FA', '#D9C7B4', '#A13A32'];

/** Saved style (server or form) with the defaults filled in. */
export function bannerStyle(saved) {
  const s = saved || {};
  const pick = (a, b) => (typeof a === 'string' && /^#[0-9a-f]{6}$/i.test(a) ? a.toUpperCase() : b);
  const n = Number(s.coverStrength ?? s.cover_strength);
  return {
    textColor: pick(s.textColor ?? s.text_color, DEFAULT_BANNER_STYLE.textColor),
    coverColor: pick(s.coverColor ?? s.cover_color, DEFAULT_BANNER_STYLE.coverColor),
    coverStrength: Number.isFinite(n) && (s.coverStrength ?? s.cover_strength) != null ? Math.min(100, Math.max(0, n)) : DEFAULT_BANNER_STYLE.coverStrength,
    buttonColor: pick(s.buttonColor ?? s.button_color, DEFAULT_BANNER_STYLE.buttonColor),
  };
}

/** Black or white, whichever reads better on [hex] (for the button words). */
export function readableOn(hex) {
  const v = parseInt(hex.slice(1), 16);
  const r = (v >> 16) & 255;
  const g = (v >> 8) & 255;
  const b = v & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6 ? '#141210' : '#FFFFFF';
}

