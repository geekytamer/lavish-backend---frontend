import { t } from '../i18n/index.js';

export const SIZE_PRESETS = {
  Clothing: ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'],
  Shoes: ['36', '37', '38', '39', '40', '41', '42', '43', '44', '45'],
  Other: ['One Size', 'Free Size'],
};

export const PRODUCT_STATUSES = [
  { value: 'active', label: t('Active'), hint: t('Visible in the app') },
  { value: 'draft', label: t('Draft'), hint: t('Not visible yet') },
  { value: 'hidden', label: t('Hidden'), hint: t('Temporarily removed') },
];

export const ORDER_STATUSES = ['pending', 'processing', 'shipped', 'delivered', 'cancelled'];

export const DESCRIPTION_LIMIT = 300;
// Longest product name (owner, 2026-12-10: long names spoil the app design). Same as the server.
export const NAME_LIMIT = 40;
export const LOW_STOCK = 5;

export const productStatus = (p) => p?.status || 'active';
export const productImage = (p) => p?.imageUrl || p?.image_url || (p?.gallery || [])[0] || null;
export const productSku = (p) => p?.sku || p?.id || '';
export const stockOf = (p) => Number(p?.stock_quantity ?? p?.stockQuantity ?? 0) || 0;
