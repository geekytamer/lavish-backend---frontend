export const SIZE_PRESETS = {
  Clothing: ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'],
  Shoes: ['36', '37', '38', '39', '40', '41', '42', '43', '44', '45'],
  Other: ['One Size', 'Free Size'],
};

export const PRODUCT_STATUSES = [
  { value: 'active', label: 'Active', hint: 'Visible in the app' },
  { value: 'draft', label: 'Draft', hint: 'Not visible yet' },
  { value: 'hidden', label: 'Hidden', hint: 'Temporarily removed' },
];

export const ORDER_STATUSES = ['pending', 'processing', 'shipped', 'delivered', 'cancelled'];

export const DESCRIPTION_LIMIT = 300;
export const LOW_STOCK = 5;

export const productStatus = (p) => p?.status || 'active';
export const productImage = (p) => p?.imageUrl || p?.image_url || (p?.gallery || [])[0] || null;
export const productSku = (p) => p?.sku || p?.id || '';
export const stockOf = (p) => Number(p?.stock_quantity ?? p?.stockQuantity ?? 0) || 0;
