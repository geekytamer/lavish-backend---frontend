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
    aspect: 9 / 16, // Reel-style vertical, matches the app's tall product cards
    aspectTolerance: 0.12,
    maxMB: 5,
    minWidth: 600,
    minHeight: 1000,
    maxWidth: 2400,
    maxHeight: 4200,
    hint: t("Full-screen portrait 9:16, like an Instagram Story: best size 1080×1920 px. JPG/PNG/WebP, up to 5MB."),
    // Saved photos are scaled to fit this size (bigger photos are made smaller).
    outputWidth: 1080,
    outputHeight: 1920,
    // Below this width the photo may look soft on big phones; we warn but allow.
    goodWidth: 720,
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

// Produce a cropped image File from a source object-URL and a pixel crop rect
// (as returned by react-easy-crop's onCropComplete). Output is a JPEG File.
// If maxWidth/maxHeight are given, a bigger crop is scaled down to fit them
// (keeping its shape), so uploads stay small and load fast in the app.
export async function getCroppedFile(imageSrc, cropPixels, fileName = 'image.jpg', mimeType = 'image/jpeg', { maxWidth, maxHeight } = {}) {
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
  canvas.width = Math.max(1, Math.round(cropPixels.width * scale));
  canvas.height = Math.max(1, Math.round(cropPixels.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    image,
    cropPixels.x, cropPixels.y, cropPixels.width, cropPixels.height,
    0, 0, canvas.width, canvas.height,
  );
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, mimeType, 0.92));
  const safeName = fileName.replace(/\.[^.]+$/, '') + '.jpg';
  return new File([blob], safeName, { type: mimeType });
}
