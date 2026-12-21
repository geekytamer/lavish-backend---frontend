// 1.52.0: tailoring (تفصيل). A store sells a product either in fixed sizes
// (S, M, L…) or made to the customer's measurements. For tailoring the store
// picks the measurements it needs (from the list below or its own), the
// smallest and largest it accepts (cm), and one tailoring price that is added
// to the product price. The customer types each measurement in the app; the
// order line keeps them, and the store sees them on the order, the invoice
// and its messages.
const v = require('./validate');

// Ready-made measurements. The app and dashboard draw a line on the garment
// picture for each of these keys (keep the keys in step with both).
const PRESETS = [
  { key: 'total_length', nameEn: 'Full length', nameAr: 'الطول الكامل', min: 100, max: 170 },
  { key: 'shoulder_width', nameEn: 'Shoulder width', nameAr: 'عرض الكتف', min: 30, max: 60 },
  { key: 'sleeve_length', nameEn: 'Sleeve length', nameAr: 'طول الكم', min: 40, max: 80 },
  { key: 'chest', nameEn: 'Chest', nameAr: 'الصدر', min: 70, max: 150 },
  { key: 'waist', nameEn: 'Waist', nameAr: 'الخصر', min: 55, max: 140 },
  { key: 'hips', nameEn: 'Hips', nameAr: 'الورك', min: 75, max: 160 },
  { key: 'waist_length', nameEn: 'Shoulder to waist', nameAr: 'من الكتف إلى الخصر', min: 30, max: 60 },
  { key: 'sleeve_opening', nameEn: 'Sleeve opening', nameAr: 'فتحة الكم', min: 15, max: 50 },
];
const PRESET_KEYS = PRESETS.map((p) => p.key);
const MAX_MEASUREMENTS = 15;
const MAX_CM = 300;
const MAX_PRICE = 1000;

const round1 = (n) => Math.round(n * 10) / 10;
const round3 = (n) => Math.round(n * 1000) / 1000;

function parse(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch (_e) { return null; }
}

/**
 * Cleans what the dashboard sends. Returns null (fixed sizes) or
 * { measurements: [{ key, nameEn, nameAr, min, max }], price }.
 * Throws a ValidationError with field "tailoring" when something is wrong.
 */
function clean(input) {
  if (input == null || input === false) return null;
  const raw = parse(input);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new v.ValidationError('tailoring', 'Tailoring settings are not valid');
  if (raw.on === false) return null;
  const list = Array.isArray(raw.measurements) ? raw.measurements : [];
  if (!list.length) throw new v.ValidationError('tailoring', 'Choose at least one measurement for tailoring');
  if (list.length > MAX_MEASUREMENTS) throw new v.ValidationError('tailoring', `At most ${MAX_MEASUREMENTS} measurements`);
  const seen = new Set();
  let own = 0;
  const measurements = list.map((m) => {
    if (!m || typeof m !== 'object') throw new v.ValidationError('tailoring', 'Tailoring settings are not valid');
    const preset = PRESETS.find((p) => p.key === m.key);
    let key = preset ? preset.key : null;
    const nameEn = (v.text('tailoring', m.nameEn, 40) || preset?.nameEn || '').trim();
    const nameAr = (v.text('tailoring', m.nameAr, 40) || preset?.nameAr || '').trim();
    if (!preset) {
      if (!nameEn && !nameAr) throw new v.ValidationError('tailoring', 'Give your own measurement a name');
      own += 1;
      key = typeof m.key === 'string' && /^own_[a-z0-9]{1,12}$/.test(m.key) ? m.key : `own_${own}`;
    }
    if (seen.has(key)) throw new v.ValidationError('tailoring', 'Each measurement can be chosen once');
    seen.add(key);
    const min = Number(m.min ?? preset?.min);
    const max = Number(m.max ?? preset?.max);
    if (!Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || max > MAX_CM || min >= max) {
      throw new v.ValidationError('tailoring', `${nameEn || nameAr}: the smallest must be below the largest (1 to ${MAX_CM} cm)`);
    }
    return { key, nameEn: nameEn || nameAr, nameAr: nameAr || nameEn, min: round1(min), max: round1(max) };
  });
  const price = raw.price == null || raw.price === '' ? 0 : Number(raw.price);
  if (!Number.isFinite(price) || price < 0 || price > MAX_PRICE) {
    throw new v.ValidationError('tailoring', `Tailoring price must be between 0 and ${MAX_PRICE} OMR`);
  }
  return { measurements, price: round3(price) };
}

/** What clients read on a product: null for fixed sizes. */
function forProduct(row) {
  const t = parse(row && row.tailoring);
  if (!t || !Array.isArray(t.measurements) || !t.measurements.length) return null;
  return { measurements: t.measurements, price: Number(t.price) || 0 };
}

/**
 * Checks the customer's measurements for one order line against the product.
 * `given` is { key: number } (or [{ key, value }]). Returns the list kept on
 * the order line: [{ key, nameEn, nameAr, value }]. Throws a message string.
 */
function readOrderLine(product, given) {
  const t = forProduct(product);
  if (!t) return null;
  let values = given;
  if (Array.isArray(given)) values = Object.fromEntries(given.filter((g) => g && g.key).map((g) => [g.key, g.value]));
  if (!values || typeof values !== 'object') {
    throw new Error(`${product.name} is made to measure: please enter your measurements`);
  }
  return t.measurements.map((m) => {
    const n = Number(values[m.key]);
    if (values[m.key] == null || values[m.key] === '' || !Number.isFinite(n)) {
      throw new Error(`${product.name}: please enter ${m.nameEn}`);
    }
    if (n < m.min || n > m.max) {
      throw new Error(`${product.name}: ${m.nameEn} must be between ${m.min} and ${m.max} cm`);
    }
    return { key: m.key, nameEn: m.nameEn, nameAr: m.nameAr, value: round1(n) };
  });
}

/** One piece's price: the product price, plus the tailoring price when made to measure. */
function unitPrice(row) {
  const t = forProduct(row);
  return round3(Number(row.price) + (t ? t.price : 0));
}

/** Order line as stored → as clients read it (`measurements` parsed). */
function withMeasurements(item) {
  if (!item || !Object.prototype.hasOwnProperty.call(item, 'measurements')) return item;
  const list = parse(item.measurements);
  return { ...item, measurements: Array.isArray(list) && list.length ? list : null };
}

/** "Full length 148 · Sleeve length 58 cm" for messages and invoices. */
function text(measurements, lang = 'en') {
  const list = parse(measurements);
  if (!Array.isArray(list) || !list.length) return '';
  const cm = lang === 'ar' ? 'سم' : 'cm';
  return list.map((m) => `${lang === 'ar' ? m.nameAr || m.nameEn : m.nameEn || m.nameAr} ${m.value}`).join(' · ') + ` ${cm}`;
}

module.exports = { PRESETS, PRESET_KEYS, MAX_MEASUREMENTS, clean, forProduct, unitPrice, readOrderLine, withMeasurements, text };
