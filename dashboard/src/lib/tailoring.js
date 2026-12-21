// 1.52.0: tailoring (تفصيل). Same ready-made measurements and garment picture
// as the server (backend/src/lib/tailoring.js) and the app
// (lib/models/tailoring.dart, lib/widgets/garment_picture.dart). Keep the keys
// and the drawing in step with both.
import { getLang, t } from '../i18n/index.js';

export const TAILORING_PRESETS = [
  { key: 'total_length', nameEn: 'Full length', nameAr: 'الطول الكامل', min: 100, max: 170 },
  { key: 'shoulder_width', nameEn: 'Shoulder width', nameAr: 'عرض الكتف', min: 30, max: 60 },
  { key: 'sleeve_length', nameEn: 'Sleeve length', nameAr: 'طول الكم', min: 40, max: 80 },
  { key: 'chest', nameEn: 'Chest', nameAr: 'الصدر', min: 70, max: 150 },
  { key: 'waist', nameEn: 'Waist', nameAr: 'الخصر', min: 55, max: 140 },
  { key: 'hips', nameEn: 'Hips', nameAr: 'الورك', min: 75, max: 160 },
  { key: 'waist_length', nameEn: 'Shoulder to waist', nameAr: 'من الكتف إلى الخصر', min: 30, max: 60 },
  { key: 'sleeve_opening', nameEn: 'Sleeve opening', nameAr: 'فتحة الكم', min: 15, max: 50 },
];
// First choice for a new tailored product.
const STARTER = ['total_length', 'shoulder_width', 'sleeve_length', 'waist'];
export const MAX_MEASUREMENTS = 15;

// Garment picture, viewBox "-6 0 212 262": outline and one line per measurement.
// `at` = where along the line its number sits (0..1, default the middle).
export const GARMENT_PATH = 'M85 20 Q100 34 115 20 L138 28 L178 128 L160 135 L132 72 L130 120 L156 248 L44 248 L70 120 L68 72 L40 135 L22 128 L62 28 Z';
export const GARMENT_LINES = {
  shoulder_width: { from: [62, 13], to: [138, 13] },
  sleeve_length: { from: [150, 22], to: [186, 118] },
  chest: { from: [68, 84], to: [132, 84] },
  waist: { from: [70, 120], to: [130, 120] },
  hips: { from: [63, 158], to: [137, 158] },
  total_length: { from: [100, 30], to: [100, 248], at: 0.82 },
  waist_length: { from: [82, 24], to: [82, 120], at: 0.3 },
  sleeve_opening: { from: [16, 134], to: [42, 144] },
};

export const measurementName = (m) => (getLang() === 'ar' ? m.nameAr || m.nameEn : m.nameEn || m.nameAr) || '';

/** Form state: every ready-made measurement (on or off) + the store's own. */
export function tailoringToForm(tailoring) {
  const saved = tailoring?.measurements || [];
  const presets = TAILORING_PRESETS.map((p) => {
    const s = saved.find((m) => m.key === p.key);
    return { ...p, on: tailoring ? !!s : STARTER.includes(p.key), min: String(s?.min ?? p.min), max: String(s?.max ?? p.max), own: false };
  });
  // Keep the saved order for chosen ones, then the rest.
  const order = saved.map((m) => m.key);
  presets.sort((a, b) => {
    const ia = order.indexOf(a.key);
    const ib = order.indexOf(b.key);
    if (ia < 0 && ib < 0) return 0;
    if (ia < 0) return 1;
    if (ib < 0) return -1;
    return ia - ib;
  });
  const own = saved.filter((m) => !TAILORING_PRESETS.some((p) => p.key === m.key))
    .map((m) => ({ ...m, on: true, min: String(m.min), max: String(m.max), own: true }));
  return { measurements: [...presets.filter((p) => p.on), ...own, ...presets.filter((p) => !p.on)], price: tailoring?.price ? String(tailoring.price) : '' };
}

/** What the server reads (null = fixed sizes). */
export function tailoringPayload(form) {
  if (form.sizeMode !== 'tailoring') return null;
  return {
    measurements: form.tailoring.measurements.filter((m) => m.on).map((m) => ({
      key: m.key, nameEn: m.nameEn, nameAr: m.nameAr, min: Number(m.min), max: Number(m.max),
    })),
    price: form.tailoring.price === '' ? 0 : Number(form.tailoring.price),
  };
}

export function validateTailoring(tailoring) {
  const chosen = tailoring.measurements.filter((m) => m.on);
  if (!chosen.length) return t('Choose at least one measurement.');
  if (chosen.length > MAX_MEASUREMENTS) return t('At most {0} measurements.', { 0: MAX_MEASUREMENTS });
  for (const m of chosen) {
    const min = Number(m.min);
    const max = Number(m.max);
    if (m.min === '' || m.max === '' || !(min > 0) || !(max <= 300) || min >= max) {
      return t('{0}: the smallest must be below the largest (1 to 300 cm).', { 0: measurementName(m) || t('Measurement') });
    }
  }
  const price = tailoring.price === '' ? 0 : Number(tailoring.price);
  if (!Number.isFinite(price) || price < 0 || price > 1000) return t('Tailoring price must be between 0 and 1000 OMR.');
  return null;
}

/** "Full length 148 · Sleeve length 58 cm" */
export function measurementsText(list) {
  if (!Array.isArray(list) || !list.length) return '';
  return `${list.map((m) => `${measurementName(m)} ${m.value}`).join(' · ')} ${t('cm')}`;
}
