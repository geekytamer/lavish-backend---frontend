import { t } from '../i18n/index.js';
// Client-side checks that mirror the API's rules, so merchants see problems
// as they type. The API validates again; these are a convenience, not security.

const PHONE_CHARS = /^\+?[\d\s\-()]+$/;

export function validatePhone(value) {
  const v = (value || '').trim();
  if (!v) return '';
  if (!PHONE_CHARS.test(v)) return t("Use digits only, with an optional leading +.");
  const digits = v.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return t("Enter 7 to 15 digits, e.g. +968 9123 4567.");
  return '';
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function validateEmail(value) {
  const v = (value || '').trim();
  if (!v) return '';
  return EMAIL_RE.test(v) ? '' : t("Enter a valid email, e.g. store@example.com.");
}

export function validateLatLng(lat, lng) {
  const hasLat = lat !== '' && lat != null;
  const hasLng = lng !== '' && lng != null;
  if (!hasLat && !hasLng) return '';
  if (hasLat !== hasLng) return t("Enter both latitude and longitude, or neither.");
  const la = Number(lat);
  const ln = Number(lng);
  if (!Number.isFinite(la) || la < -90 || la > 90) return t("Latitude must be between -90 and 90.");
  if (!Number.isFinite(ln) || ln < -180 || ln > 180) return t("Longitude must be between -180 and 180.");
  return '';
}

/** "tel:" href with spaces and punctuation stripped. */
export const telHref = (value) => `tel:${String(value || '').replace(/[^\d+]/g, '')}`;

/** Accepts "23.58, 58.38" or a Google Maps URL containing @lat,lng or q=lat,lng. */
export function parseCoordinates(text) {
  const s = String(text || '');
  const m = s.match(/(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

export const mapsLink = (lat, lng, text) => {
  if (lat != null && lat !== '' && lng != null && lng !== '') {
    return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
  }
  return text ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(text)}` : '';
};

// Instagram: "@name", "name" or an instagram.com link -> bare username, or
// null when it is not a valid Instagram username. Mirrors the API and the app.
export function instagramUsername(value) {
  let v = (value || '').trim();
  if (!v) return '';
  if (/instagram\.com/i.test(v)) {
    const path = v.replace(/^[a-z]+:\/\//i, '').replace(/^[^/]*instagram\.com/i, '');
    v = path.split(/[/?#]/).find((s) => s) || '';
  }
  v = v.replace(/^@+/, '').trim();
  return /^[A-Za-z0-9._]{1,30}$/.test(v) ? v : null;
}

export function validateInstagram(value) {
  return instagramUsername(value) === null ? t("Enter an Instagram username like @lavish, or paste your profile link.") : '';
}

export function instagramLink(value) {
  const name = instagramUsername(value);
  return name ? `https://www.instagram.com/${name}/` : '';
}
