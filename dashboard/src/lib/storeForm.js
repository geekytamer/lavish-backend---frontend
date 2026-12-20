import { validateEmail, validateInstagram, validateLatLng, validatePhone } from './validation.js';
import { t } from '../i18n/index.js';

export const STORE_DESCRIPTION_LIMIT = 1000;

export function storeToForm(vendor = {}) {
  return {
    name: vendor.name || '',
    description: vendor.description || '',
    tags: vendor.tags || [],
    logo_url: vendor.logo_url || '',
    cover_image_url: vendor.cover_image_url || '',
    phone: vendor.phone || '',
    contact_number: vendor.contact_number || '',
    email: vendor.email || '',
    instagram: vendor.instagram ? `@${vendor.instagram}` : '',
    location_text: vendor.location_text || '',
    latitude: vendor.latitude ?? '',
    longitude: vendor.longitude ?? '',
    rating: vendor.rating ?? '',
    // Pickup / delivery (1.15.0). Delivery fee empty = Lavish default (1.500).
    offersDelivery: vendor.fulfillment ? vendor.fulfillment.delivery !== false : true,
    offersPickup: !!vendor.fulfillment?.pickup,
    deliveryFee: vendor.delivery_fee ?? '',
    freeDeliveryOver: vendor.fulfillment?.freeDeliveryOver ?? '',
    deliveryEta: vendor.fulfillment?.deliveryEta || '',
    pickupAddress: vendor.fulfillment?.pickupAddress || '',
    pickupHours: vendor.fulfillment?.pickupHours || '',
    taxEnabled: !!vendor.taxEnabled,
    taxRate: vendor.tax_rate ?? (vendor.taxEnabled ? vendor.taxRate : ''),
    // 1.32.0: plan ('' = none) and the features this store has.
    plan: vendor.plan || '',
    planName: vendor.planName || null,
    planNameAr: vendor.planNameAr || null,
    maxProducts: vendor.maxProducts ?? null,
    features: { ...(vendor.features || {}) },
  };
}

export function validateStore(form) {
  const errors = {};
  if (!form.name.trim()) errors.name = t("Your store needs a name.");
  else if (form.name.trim().length > 120) errors.name = t("Keep the name under 120 characters.");
  if (form.description.length > STORE_DESCRIPTION_LIMIT) errors.description = t("Keep it under {0} characters.", { 0: STORE_DESCRIPTION_LIMIT });
  const phone = validatePhone(form.phone);
  if (phone) errors.phone = phone;
  const contact = validatePhone(form.contact_number);
  if (contact) errors.contact_number = contact;
  const email = validateEmail(form.email);
  if (email) errors.email = email;
  const insta = validateInstagram(form.instagram);
  if (insta) errors.instagram = insta;
  const loc = validateLatLng(form.latitude, form.longitude);
  if (loc) errors.latitude = loc;
  if (form.rating !== '' && form.rating != null && !(Number(form.rating) >= 0 && Number(form.rating) <= 5)) errors.rating = t("Rating must be between 0 and 5.");
  if (!form.offersDelivery && !form.offersPickup) errors.fulfillment = t("Choose delivery, pickup or both.");
  const money = (v) => v === '' || v == null || (Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 1000);
  if (!money(form.deliveryFee)) errors.deliveryFee = t("Enter an amount of 0 or more.");
  if (!money(form.freeDeliveryOver)) errors.freeDeliveryOver = t("Enter an amount of 0 or more.");
  if (form.taxEnabled && !(Number(form.taxRate) > 0 && Number(form.taxRate) <= 50)) errors.taxRate = t("Enter a tax % between 0 and 50.");
  return errors;
}

/** PATCH body. Empty strings clear a field on the server. */
export function storePayload(form, { isAdmin = false } = {}) {
  const num = (v) => (v === '' || v == null ? null : Number(v));
  const body = {
    name: form.name.trim(),
    description: form.description.trim(),
    tags: form.tags,
    logo_url: form.logo_url,
    cover_image_url: form.cover_image_url,
    phone: form.phone.trim(),
    contact_number: form.contact_number.trim(),
    email: form.email.trim(),
    instagram: form.instagram.trim(),
    location_text: form.location_text.trim(),
    latitude: num(form.latitude),
    longitude: num(form.longitude),
  };
  body.fulfillment = {
    delivery: !!form.offersDelivery,
    pickup: !!form.offersPickup,
    deliveryFee: num(form.deliveryFee),
    freeDeliveryOver: num(form.freeDeliveryOver),
    deliveryEta: String(form.deliveryEta || '').trim(),
    pickupAddress: String(form.pickupAddress || '').trim(),
    pickupHours: String(form.pickupHours || '').trim(),
  };
  // Only admins may set a store's rating and tax; the API ignores them from merchants.
  if (isAdmin && form.rating !== '' && form.rating != null) body.rating = Number(form.rating);
  if (isAdmin) {
    body.taxEnabled = !!form.taxEnabled;
    body.taxRate = form.taxEnabled ? num(form.taxRate) : null;
    // The server keeps only the switches that differ from the plan.
    body.plan = form.plan || null;
    body.features = { ...form.features };
  }
  return body;
}
