// Banner colours chosen in the dashboard (server 1.20.0), for ad banners
// (promos) and home page banners: the text colour, the cover (a fade over the
// photo, behind the text) and its strength, and the button colour.
const HEX_RE = /^#[0-9a-f]{6}$/i;

const DEFAULT_STYLE = Object.freeze({
  textColor: '#FFFFFF',
  coverColor: '#000000',
  coverStrength: 68, // percent, 0 = no cover
  buttonColor: '#FFFFFF',
});

const hex = (value) => (typeof value === 'string' && HEX_RE.test(value.trim()) ? value.trim().toUpperCase() : null);

function strength(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : null;
}

/** Clean colours from a request; unknown or bad values are left out (null). */
function readStyle(body = {}) {
  return {
    textColor: hex(body.textColor ?? body.text_color),
    coverColor: hex(body.coverColor ?? body.cover_color),
    coverStrength: strength(body.coverStrength ?? body.cover_strength),
    buttonColor: hex(body.buttonColor ?? body.button_color),
  };
}

/** Saved values with the defaults filled in, as the app gets them. */
function fullStyle(saved = {}) {
  return {
    textColor: hex(saved.textColor ?? saved.text_color) || DEFAULT_STYLE.textColor,
    coverColor: hex(saved.coverColor ?? saved.cover_color) || DEFAULT_STYLE.coverColor,
    coverStrength: strength(saved.coverStrength ?? saved.cover_strength) ?? DEFAULT_STYLE.coverStrength,
    buttonColor: hex(saved.buttonColor ?? saved.button_color) || DEFAULT_STYLE.buttonColor,
  };
}

module.exports = { DEFAULT_STYLE, readStyle, fullStyle };
