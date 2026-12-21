const { resolveUrl } = require('./url');
const { ownsVendor } = require('../middleware/auth');
const plans = require('./plans');
const tailoring = require('./tailoring');

// Delivery price per store when the store has not set one (OMR).
const DEFAULT_DELIVERY_FEE = 1.5;

function parseJson(value, fallback) {
  if (value == null || value === '') return fallback;
  try {
    const parsed = JSON.parse(value);
    return parsed == null ? fallback : parsed;
  } catch (e) {
    return fallback;
  }
}

/**
 * 1.38.0: "store" when the store delivers its own orders, "lavish" when the
 * admin turned on Lavish's delivery service for it (Subscriptions page).
 */
function deliveredBy(row) {
  const services = parseJson(row && row.services, {});
  return services && services.delivery ? 'lavish' : 'store';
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
  // Pickup / delivery and tax, as the app reads them (1.12.0).
  const num = (x) => (x == null || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
  out.fulfillment = {
    delivery: row.offers_delivery == null ? true : !!row.offers_delivery,
    pickup: !!row.offers_pickup,
    deliveryFee: num(row.delivery_fee) ?? DEFAULT_DELIVERY_FEE,
    freeDeliveryOver: num(row.free_delivery_over),
    // 1.38.0: no delivery times anywhere (owner, 2026-12-20).
    deliveryEta: null,
    // 1.38.0: who brings it: the store itself, or Lavish's delivery service.
    deliveredBy: deliveredBy(row),
    pickupAddress: row.pickup_address || null,
    pickupHours: row.pickup_hours || null,
  };
  out.taxEnabled = !!row.tax_enabled;
  out.taxRate = row.tax_enabled ? (num(row.tax_rate) ?? 0) : 0;
  // Set by the admin: may this store delete reviews of its own products (1.14.0)?
  out.canDeleteReviews = !!row.can_delete_reviews;
  delete out.can_delete_reviews;
  delete out.followers_notified_at; // internal (1.21.0)
  // 1.24.0: the admin let this store design its own page in the app. The
  // layout itself comes from GET /vendors/:id/page.
  out.pageBuilder = !!row.page_builder_enabled;
  delete out.page_builder_enabled;
  delete out.page_layout;
  // 1.36.0: the store's loyalty card as customers see it (null = none).
  ['loyalty_on', 'loyalty_orders', 'loyalty_percent', 'loyalty_since'].forEach((k) => delete out[k]);
  out.loyalty = null;
  if (row.loyalty_on && req?.app?.locals?.db) {
    // Required here to keep the module load order simple (loyalty needs plans).
    const card = require('./loyalty').storeCard(req.app.locals.db, row);
    if (card && card.on) out.loyalty = { orders: card.orders, percent: card.percent };
  }
  // 1.32.0: plan and features (admin and the store itself).
  delete out.feature_overrides;
  delete out.plan;
  if (full && req?.app?.locals?.db) {
    const all = plans.loadPlans(req.app.locals.db);
    const access = plans.storeAccess(req.app.locals.db, row, all);
    const plan = all.plans.find((p) => p.id === access.plan);
    out.plan = access.plan;
    out.planName = plan ? plan.name : null;
    out.planNameAr = plan ? plan.nameAr : null;
    out.features = access.features;
    out.featureOverrides = access.overrides;
    out.maxProducts = access.maxProducts;
  }
  // 1.55.0: payment ids never leave the server (the Subscriptions pages have
  // their own answers), and a store's plan dates, card and own prices are for
  // the admin and the store only, never for the public store list.
  delete out.thawani_customer_id;
  delete out.card_id;
  if (!full) {
    ['plan_until', 'services', 'fee_overrides', 'fees_until', 'card_label', 'renew_months', 'cancel_at_end', 'cancelled_at']
      .forEach((k) => delete out[k]);
    delete out.status_reason;
    delete out.commission_rate; // business terms: admin and the store only
    delete out.canDeleteReviews;
  }
  return out;
}

function serializeProduct(row, req) {
  if (!row) return null;
  const gallery = parseJson(row.gallery, []);
  const image = row.image_url ? resolveUrl(req, row.image_url) : '';
  const soldOut = !!row.sold_out;
  // The store and admin see the real count; everyone else sees 0 when the
  // store switched the product to "Sold out" (older apps only read the count).
  const owner = ownsVendor(req, row.vendor_id);
  const stock = Number(row.stock_quantity) || 0;
  // 1.32.0: customers only see what the store's plan includes (the store
  // and admin still see the product's own switches).
  const on = owner ? null : plans.requestAccess(req, row.vendor_id)?.features;
  const allowed = (feature) => !on || on[feature] !== false;
  return {
    ...row,
    stock_quantity: soldOut && !owner ? 0 : stock,
    in_stock: !soldOut && stock > 0,
    sold_out: soldOut,
    sold_out_sizes: parseJson(row.sold_out_sizes, []),
    allow_notes: !!row.allow_notes && allowed('customer_notes'),
    // The store chose to show customers how many pieces are left (1.14.0).
    show_stock: !!row.show_stock && allowed('show_stock'),
    sold: Number(row.sold) || 0,
    // Average stars (0 = no reviews yet) and how many reviews (1.17.0).
    rating: Number(row.rating) || 0,
    review_count: Number(row.review_count) || 0,
    // Old price, only when it is above today's price (1.15.0).
    compare_at_price: allowed('old_price') && Number(row.compare_at_price) > Number(row.price) ? Number(row.compare_at_price) : null,
    // 1.52.0: made to measure (null = fixed sizes). A tailored product has no sizes.
    tailoring: tailoring.forProduct(row),
    sizes: tailoring.forProduct(row) ? [] : parseJson(row.sizes, []),
    colors: parseJson(row.colors, []),
    color_swatches: parseJson(row.color_swatches, []),
    tags: parseJson(row.tags, []),
    gallery: (Array.isArray(gallery) ? gallery : []).filter(Boolean).map((g) => resolveUrl(req, g)),
    status: row.status || 'active',
    // No stock photo fallback: clients show a neutral placeholder when null.
    imageUrl: image || null,
  };
}

module.exports = { DEFAULT_DELIVERY_FEE, parseJson, serializeVendor, serializeProduct };
