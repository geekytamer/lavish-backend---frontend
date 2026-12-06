const { resolveUrl } = require('./url');

function parseJson(value, fallback) {
  if (value == null || value === '') return fallback;
  try {
    const parsed = JSON.parse(value);
    return parsed == null ? fallback : parsed;
  } catch (e) {
    return fallback;
  }
}

// `full` = admin or owning vendor: include moderation details.
function serializeVendor(row, req, { full = false } = {}) {
  if (!row) return null;
  const out = {
    ...row,
    tags: parseJson(row.tags, []),
    logo_url: resolveUrl(req, row.logo_url) || null,
    cover_image_url: resolveUrl(req, row.cover_image_url) || null,
    status: row.status || 'active',
  };
  // Empty contact fields are returned as null so clients can simply hide them.
  ['contact_number', 'phone', 'email', 'instagram', 'location_text', 'description'].forEach((k) => {
    if (k in out && (out[k] == null || String(out[k]).trim() === '')) out[k] = null;
  });
  if (!full) {
    delete out.status_reason;
    delete out.commission_rate; // business terms: admin and the store only
  }
  return out;
}

function serializeProduct(row, req) {
  if (!row) return null;
  const gallery = parseJson(row.gallery, []);
  const image = row.image_url ? resolveUrl(req, row.image_url) : '';
  return {
    ...row,
    sizes: parseJson(row.sizes, []),
    colors: parseJson(row.colors, []),
    color_swatches: parseJson(row.color_swatches, []),
    tags: parseJson(row.tags, []),
    gallery: (Array.isArray(gallery) ? gallery : []).filter(Boolean).map((g) => resolveUrl(req, g)),
    status: row.status || 'active',
    // No stock photo fallback: clients show a neutral placeholder when null.
    imageUrl: image || null,
  };
}

module.exports = { parseJson, serializeVendor, serializeProduct };
