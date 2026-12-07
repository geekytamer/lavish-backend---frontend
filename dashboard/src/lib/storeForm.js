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
  // Only admins may set a store's rating; the API ignores it from merchants.
  if (isAdmin && form.rating !== '' && form.rating != null) body.rating = Number(form.rating);
  return body;
}
