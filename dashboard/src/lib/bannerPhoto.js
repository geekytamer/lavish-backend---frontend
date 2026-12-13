// Banner pictures made from a product's photos (dashboard 1.27.0).
/** All photos of a product (main photo first, no repeats). */
export const productPhotos = (p) => [...new Set([p?.imageUrl || p?.image_url, ...(p?.gallery || [])].filter(Boolean))];

/**
 * Turns one of a product's photos into a banner picture (1.27.0): opens the
 * cropper on it in the banner's shape and uploads the result. If the photo
 * can't be loaded for cropping, the photo itself is used (the app then fills
 * the banner with it).
 */
export async function bannerFromPhoto(url, { aspect, label, cropFile, upload }) {
  let file;
  try {
    const res = await fetch(url, { mode: 'cors' });
    if (!res.ok) throw new Error(String(res.status));
    const blob = await res.blob();
    file = new File([blob], 'banner.jpg', { type: blob.type || 'image/jpeg' });
  } catch {
    return url;
  }
  const cropped = await cropFile(file, { aspect, cropShape: 'rect', label }); // rejects on cancel
  return (await upload(cropped)) || url;
}
