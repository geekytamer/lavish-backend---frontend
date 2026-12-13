import { t } from '../i18n/index.js';
export function getImageSize(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const width = img.naturalWidth;
      const height = img.naturalHeight;
      URL.revokeObjectURL(url);
      resolve({ width, height });
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

function ratioLabel(aspect) {
  if (Math.abs(aspect - 1) < 0.02) return t("1:1 (square)");
  if (Math.abs(aspect - 16 / 9) < 0.02) return t("16:9 (wide)");
  if (Math.abs(aspect - 9 / 16) < 0.02) return t("9:16 (portrait)");
  if (Math.abs(aspect - 3) < 0.02) return t("3:1 (ultra-wide)");
  if (Math.abs(aspect - 3 / 4) < 0.02) return t("3:4 (portrait)");
  if (Math.abs(aspect - 4 / 5) < 0.02) return t("4:5 (portrait)");
  return `${aspect.toFixed(2)}:1`;
}

// Per-purpose upload specifications. `hint` is shown to the admin in the UI so
// they know the requirement up front; the same object is passed to validateImage
// so what we tell them and what we enforce never drift apart.
export const IMAGE_SPECS = {
  logo: {
    label: t("Logo"),
    aspect: 1,
    cropShape: 'round',
    aspectTolerance: 0.1,
    maxMB: 5,
    minWidth: 400,
    minHeight: 400,
    maxWidth: 3000,
    maxHeight: 3000,
    hint: t("Square (1:1), e.g. 800×800. JPG/PNG/WebP, up to 5MB."),
  },
  cover: {
    label: t("Header image"),
    aspect: 3, // 3:1 ultra-wide
    aspectTolerance: 0.12,
    maxMB: 5,
    minWidth: 1200,
    minHeight: 360,
    maxWidth: 4500,
    maxHeight: 1600,
    hint: t("Ultra-wide 3:1, e.g. 1500×500. JPG/PNG/WebP, up to 5MB."),
  },
  banner: {
    label: t("Ad banner"),
    aspect: 16 / 9,
    aspectTolerance: 0.12,
    maxMB: 5,
    minWidth: 1200,
    minHeight: 600,
    maxWidth: 4000,
    maxHeight: 2400,
    hint: t("Wide 16:9, e.g. 1600×900. JPG/PNG/WebP, up to 5MB."),
  },
  category: {
    label: t("Category image"),
    aspect: 3 / 4,
    aspectTolerance: 0.15,
    maxMB: 5,
    minWidth: 600,
    minHeight: 800,
    maxWidth: 3000,
    maxHeight: 4000,
    hint: t("Portrait 3:4, e.g. 900×1200. JPG/PNG/WebP, up to 5MB."),
  },
  product: {
    label: t("Product image"),
    // 1.12.0: any shape is fine (portrait, square, landscape). Nothing is
    // forced; the merchant can still crop a photo if they want to.
    aspect: null,
    maxMB: 20, // the original file; we shrink it before uploading
    minSide: 400,
    hint: t("Any size or shape works: portrait, square or landscape. JPG/PNG/WebP."),
    // Only photos bigger than this are made smaller (shape kept). 2560 px is
    // above Full HD (1920×1080) and stays under the server's 5MB limit.
    maxLongSide: 2560,
    // Below Full HD (long side 1920 px) we warn, but still allow it.
    goodLongSide: 1920,
    maxPhotos: 10,
  },
};

export async function validateImage(file, options = {}) {
  const {
    maxMB = 5,
    minWidth = 600,
    minHeight = 600,
    maxWidth = 5000,
    maxHeight = 5000,
    aspect = null,
    aspectTolerance = 0.1,
    label = t("Image"),
  } = options;

  if (!file) throw new Error(t("No file selected"));

  const allowed = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowed.includes(file.type)) {
    throw new Error(t("Only JPG, PNG, or WebP images are allowed"));
  }

  const sizeMB = file.size / (1024 * 1024);
  if (sizeMB > maxMB) throw new Error(t("{0} is too large ({1}MB). Max {2}MB.", { 0: label, 1: sizeMB.toFixed(2), 2: maxMB }));

  const { width, height } = await getImageSize(file);
  if (width < minWidth || height < minHeight) {
    throw new Error(t("{0} is too small ({1}×{2}). Minimum {3}×{4}.", { 0: label, 1: width, 2: height, 3: minWidth, 4: minHeight }));
  }
  if (width > maxWidth || height > maxHeight) {
    throw new Error(t("{0} is too large ({1}×{2}). Maximum {3}×{4}.", { 0: label, 1: width, 2: height, 3: maxWidth, 4: maxHeight }));
  }

  if (aspect) {
    const ratio = width / height;
    const diff = Math.abs(ratio - aspect) / aspect;
    if (diff > aspectTolerance) {
      throw new Error(
        t("{0} must be roughly {1}. You uploaded {2}×{3} ({4}:1).", { 0: label, 1: ratioLabel(aspect), 2: width, 3: height, 4: ratio.toFixed(2) }),
      );
    }
  }

  return { width, height };
}

// Full HD (1920×1080): every saved picture should have at least this many
// pixels on its long side, so it stays sharp on any phone. Smaller pictures
// are still allowed, but the dashboard warns.
export const FULL_HD_LONG_SIDE = 1920;

// Saved pictures are never made smaller than this on their long side (only
// bigger photos are scaled down to it). 2560 px is above Full HD and keeps
// files under the server's 5MB limit.
export const MAX_LONG_SIDE = 2560;

// Turn a canvas into a JPEG File. Quality starts very high (0.95); only if the
// file would be too big for the server (5MB) is it stepped down a little.
async function canvasToJpeg(canvas, name) {
  let blob = null;
  for (const q of [0.95, 0.92, 0.88, 0.84, 0.8]) {
    blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', q));
    if (!blob || blob.size <= 4.8 * 1024 * 1024) break;
  }
  if (!blob) throw new Error(t("This file could not be opened as an image."));
  const safeName = (name || 'image').replace(/\.[^.]+$/, '') + '.jpg';
  return new File([blob], safeName, { type: 'image/jpeg' });
}

// Produce a cropped image File from a source object-URL and a pixel crop rect
// (as returned by react-easy-crop's onCropComplete). Output is a JPEG File.
// The crop keeps its own pixels (never enlarged). Only a crop bigger than
// `maxLongSide` (default 2560, above Full HD) is scaled down, keeping its
// shape, so the file stays under the server's 5MB limit.
export async function getCroppedFile(imageSrc, cropPixels, fileName = 'image.jpg', { maxWidth, maxHeight, maxLongSide = MAX_LONG_SIDE } = {}) {
  const image = await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = imageSrc;
  });
  const canvas = document.createElement('canvas');
  let scale = 1;
  if (maxWidth && cropPixels.width > maxWidth) scale = Math.min(scale, maxWidth / cropPixels.width);
  if (maxHeight && cropPixels.height > maxHeight) scale = Math.min(scale, maxHeight / cropPixels.height);
  const long = Math.max(cropPixels.width, cropPixels.height);
  if (maxLongSide && long > maxLongSide) scale = Math.min(scale, maxLongSide / long);
  canvas.width = Math.max(1, Math.round(cropPixels.width * scale));
  canvas.height = Math.max(1, Math.round(cropPixels.height * scale));
  const ctx = canvas.getContext('2d');
  // White behind see-through PNGs, so they don't turn black as JPEG.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    image,
    cropPixels.x, cropPixels.y, cropPixels.width, cropPixels.height,
    0, 0, canvas.width, canvas.height,
  );
  return canvasToJpeg(canvas, fileName);
}

// True when a picture is smaller than Full HD (long side under 1920 px).
export function belowFullHd(width, height) {
  return Math.max(width || 0, height || 0) < FULL_HD_LONG_SIDE;
}

// Crop shapes offered for product photos. `null` = keep the photo's own shape.
export const PRODUCT_CROP_SHAPES = [
  { value: 'original', label: t("Original"), aspect: null },
  { value: '1:1', label: '1:1', aspect: 1 },
  { value: '4:5', label: '4:5', aspect: 4 / 5 },
  { value: '3:4', label: '3:4', aspect: 3 / 4 },
  { value: '9:16', label: '9:16', aspect: 9 / 16 },
  { value: '16:9', label: '16:9', aspect: 16 / 9 },
];

// Prepare a product photo without cropping it: checks the file, then scales a
// big photo down so its longest side is at most `maxLongSide` (shape kept) and
// saves it as JPEG on a white background (so transparent PNGs look clean).
// Resolves { file, width, height, small } where `small` means it may look soft.
export async function prepareProductPhoto(file, spec = IMAGE_SPECS.product) {
  if (!file) throw new Error(t("No file selected"));
  const allowed = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowed.includes(file.type)) throw new Error(t("Only JPG, PNG, or WebP images are allowed"));
  const sizeMB = file.size / (1024 * 1024);
  if (sizeMB > spec.maxMB) throw new Error(t("{0} is too large ({1}MB). Max {2}MB.", { 0: file.name || spec.label, 1: sizeMB.toFixed(1), 2: spec.maxMB }));

  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(t("This file could not be opened as an image.")));
      el.src = url;
    });
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (Math.min(w, h) < spec.minSide) {
      throw new Error(t("{0} is too small ({1}×{2}). Each side should be at least {3} px.", { 0: file.name || spec.label, 1: w, 2: h, 3: spec.minSide }));
    }
    const scale = Math.min(1, spec.maxLongSide / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const ready = await canvasToJpeg(canvas, file.name || 'photo');
    return {
      file: ready,
      width: canvas.width,
      height: canvas.height,
      small: belowFullHd(w, h),
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Friendly name for a photo's shape, e.g. "Portrait", "Square", "Landscape".
export function shapeName(width, height) {
  if (!width || !height) return '';
  const r = width / height;
  if (r > 1.08) return t("Landscape");
  if (r < 0.92) return t("Portrait");
  return t("Square");
}
