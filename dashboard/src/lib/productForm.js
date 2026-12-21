import { colorHex } from './colors.js';
import { DESCRIPTION_LIMIT, NAME_LIMIT } from './catalog.js';
import { t } from '../i18n/index.js';
import { tailoringToForm, validateTailoring } from './tailoring.js';

const SKU_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$/;

export function emptyProductForm(vendorId = '') {
  return {
    vendorId,
    categoryId: '',
    name: '',
    sku: '',
    status: 'active',
    price: '',
    compareAtPrice: '',
    stockQuantity: '0',
    description: '',
    images: [], // [{ url } | { file, preview }]
    sizes: [],
    colors: [], // [{ name, hex }]
    tags: [],
    allowNotes: false,
    showStock: false,
    soldOut: false,
    soldOutSizes: [],
    // 1.52.0: 'fixed' sizes or 'tailoring' (made to measure).
    sizeMode: 'fixed',
    tailoring: tailoringToForm(null),
  };
}

/** Letters in a name as people count them (an Arabic letter or emoji is one). */
export const nameLength = (name) => [...String(name || '').trim()].length;

export function productToForm(product, vendorId) {
  const cover = product.imageUrl || product.image_url;
  const urls = [cover, ...(product.gallery || [])].filter(Boolean);
  const swatches = product.color_swatches || product.colorSwatches || [];
  return {
    vendorId: vendorId || product.vendor_id || product.vendorId || '',
    categoryId: product.category_id || product.categoryId || '',
    name: product.name || '',
    sku: product.sku || '',
    status: product.status || 'active',
    price: product.price ?? '',
    compareAtPrice: product.compare_at_price ?? product.compareAtPrice ?? '',
    stockQuantity: String(product.stock_quantity ?? product.stockQuantity ?? 0),
    description: product.description || '',
    images: [...new Set(urls)].map((url) => ({ url })),
    sizes: product.sizes || [],
    colors: (product.colors || []).map((name) => ({ name, hex: colorHex(name, swatches) })),
    tags: product.tags || [],
    allowNotes: !!(product.allow_notes ?? product.allowNotes),
    showStock: !!(product.show_stock ?? product.showStock),
    soldOut: !!(product.sold_out ?? product.soldOut),
    soldOutSizes: product.sold_out_sizes || product.soldOutSizes || [],
    sizeMode: product.tailoring ? 'tailoring' : 'fixed',
    tailoring: tailoringToForm(product.tailoring || null),
  };
}

export function validateProduct(form, { isAdmin, products = [], editingId }) {
  const errors = {};
  if (!form.name.trim()) errors.name = t("Give the product a name.");
  else if (nameLength(form.name) > NAME_LIMIT) {
    // An older, longer name may stay as it is; a new or changed name must fit.
    const before = products.find((p) => p.id === editingId)?.name;
    if (!before || before.trim() !== form.name.trim()) errors.name = t("Keep the name to {0} characters or fewer.", { 0: NAME_LIMIT });
  }
  if (isAdmin && !form.vendorId) errors.vendorId = t("Choose the merchant this product belongs to.");
  const price = Number(form.price);
  if (form.price === '' || !Number.isFinite(price) || price <= 0) errors.price = t("Enter a price above 0.");
  if (form.compareAtPrice !== '' && form.compareAtPrice != null) {
    const old = Number(form.compareAtPrice);
    if (!Number.isFinite(old) || old < 0) errors.compareAtPrice = t("Enter a price above 0.");
    else if (old > 0 && Number.isFinite(price) && old <= price) errors.compareAtPrice = t("The old price must be higher than the price.");
  }
  const stock = Number(form.stockQuantity);
  if (!Number.isInteger(stock) || stock < 0) errors.stockQuantity = t("Stock must be a whole number, 0 or more.");
  if (form.description.length > DESCRIPTION_LIMIT) errors.description = t("Keep it under {0} characters.", { 0: DESCRIPTION_LIMIT });
  if (form.sizeMode === 'tailoring') {
    const problem = validateTailoring(form.tailoring);
    if (problem) errors.tailoring = problem;
  }
  const sku = form.sku.trim();
  if (sku) {
    if (!SKU_RE.test(sku)) errors.sku = t("Use 2–40 letters, numbers, dots, dashes or underscores.");
    else {
      const dup = products.find(
        (p) =>
          p.id !== editingId &&
          (p.sku || '').toLowerCase() === sku.toLowerCase() &&
          (p.vendor_id || p.vendorId) === form.vendorId,
      );
      if (dup) errors.sku = t("\"{0}\" already uses this SKU.", { 0: dup.name });
    }
  }
  return errors;
}

