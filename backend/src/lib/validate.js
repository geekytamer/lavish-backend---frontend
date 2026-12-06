// Small input validators shared by routes. Each returns a cleaned value or
// throws a ValidationError that routes turn into a 400 {error, field}.

class ValidationError extends Error {
  constructor(field, message) {
    super(message);
    this.field = field;
    this.status = 400;
  }
}

const isBlank = (v) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

// Phone / contact number: 7-15 digits, optional leading +, spaces, dashes,
// dots and parentheses allowed for readability. Stored trimmed as entered.
function phone(field, value) {
  if (isBlank(value)) return null;
  const str = String(value).trim();
  if (!/^\+?[0-9\s\-().]+$/.test(str)) throw new ValidationError(field, `${field} must contain only digits, spaces, dashes and an optional leading +`);
  const digits = str.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) throw new ValidationError(field, `${field} must have between 7 and 15 digits`);
  return str;
}

function email(field, value) {
  if (isBlank(value)) return null;
  const str = String(value).trim().toLowerCase();
  if (str.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(str)) {
    throw new ValidationError(field, `${field} is not a valid email address`);
  }
  return str;
}

function text(field, value, max) {
  if (isBlank(value)) return null;
  const str = String(value).trim();
  if (str.length > max) throw new ValidationError(field, `${field} must be at most ${max} characters`);
  return str;
}

// Instagram: accepts "@name", "name" or an instagram.com profile link and
// returns the bare username ("name"), which the app turns into a link.
function instagram(field, value) {
  if (isBlank(value)) return null;
  let str = String(value).trim();
  if (/instagram\.com/i.test(str)) {
    const path = str.replace(/^[a-z]+:\/\//i, '').replace(/^[^/]*instagram\.com/i, '');
    str = path.split(/[/?#]/).find((s) => s) || '';
  }
  str = str.replace(/^@+/, '').trim();
  if (!/^[A-Za-z0-9._]{1,30}$/.test(str)) {
    throw new ValidationError(field, `${field} must be an Instagram username like @lavish or an instagram.com link`);
  }
  return str;
}

function number(field, value, { min = -Infinity, max = Infinity } = {}) {
  if (isBlank(value)) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new ValidationError(field, `${field} must be a number between ${min} and ${max}`);
  }
  return n;
}

function oneOf(field, value, allowed) {
  if (!allowed.includes(value)) throw new ValidationError(field, `${field} must be one of: ${allowed.join(', ')}`);
  return value;
}

// Array of short strings, de-duplicated, order kept.
function stringList(field, value, { maxItems = 30, maxLen = 30 } = {}) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new ValidationError(field, `${field} must be an array`);
  if (value.length > maxItems) throw new ValidationError(field, `${field} can have at most ${maxItems} entries`);
  const out = [];
  value.forEach((v) => {
    const s = String(v ?? '').trim();
    if (!s) return;
    if (s.length > maxLen) throw new ValidationError(field, `Each ${field} entry must be at most ${maxLen} characters`);
    if (!out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s);
  });
  return out;
}

function colorSwatches(field, value) {
  if (value == null) return null;
  if (!Array.isArray(value)) throw new ValidationError(field, `${field} must be an array of {name, hex}`);
  if (value.length > 30) throw new ValidationError(field, `${field} can have at most 30 entries`);
  return value.map((c) => {
    const name = String(c?.name ?? '').trim();
    const hex = String(c?.hex ?? '').trim();
    if (!name || name.length > 30) throw new ValidationError(field, 'Each color needs a name of at most 30 characters');
    if (!/^#[0-9a-fA-F]{6}$/.test(hex)) throw new ValidationError(field, `Color "${name}" needs a hex value like #1A2B3C`);
    return { name, hex: hex.toUpperCase() };
  });
}

// Wraps a handler so thrown ValidationErrors become 400s and anything else a
// generic 500 (no SQL/internal messages leaked to clients).
function handle(fn) {
  return async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (err) {
      if (err instanceof ValidationError) return res.status(400).json({ error: err.message, field: err.field });
      if (err && err.status && err.expose) return res.status(err.status).json({ error: err.message, code: err.code });
      console.error(`[${req.method} ${req.originalUrl}]`, err);
      if (!res.headersSent) res.status(500).json({ error: 'Something went wrong' });
    }
  };
}

function httpError(status, message, code) {
  const e = new Error(message);
  e.status = status;
  e.expose = true;
  e.code = code;
  return e;
}

module.exports = {
  ValidationError, isBlank, phone, email, instagram, text, number, oneOf, stringList, colorSwatches, handle, httpError,
};
