import { useCallback, useState } from 'react';
import Cropper from 'react-easy-crop';
import { getCroppedFile } from '../lib/images.js';
import { Modal } from './Modal.jsx';
import { t } from '../i18n/index.js';

/**
 * Reusable image cropper. Returns:
 *   cropFile(file, { aspect, cropShape, label }) -> Promise<File>  (rejects on cancel)
 *   cropperModal  -> render this in your component tree
 *
 * The crop is constrained to `aspect`; `cropShape` 'round' shows a circular mask
 * (for logos/avatars). The resolved File already matches the target aspect, so
 * no separate aspect validation is needed afterwards.
 */
export function useImageCropper() {
  const [job, setJob] = useState(null); // { src, aspect, cropShape, label, fileName, resolve, reject }
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [areaPixels, setAreaPixels] = useState(null);
  const [busy, setBusy] = useState(false);
  // Optional shape choice (product photos): which entry of job.shapes is on,
  // and the photo's own shape for the "Original" entry.
  const [shape, setShape] = useState(null);
  const [naturalAspect, setNaturalAspect] = useState(null);

  const cropFile = useCallback(
    (file, { aspect = 1, cropShape = 'rect', label = t("Image"), hint = '', maxWidth, maxHeight, goodWidth, step = '', shapes = null } = {}) =>
      new Promise((resolve, reject) => {
        if (!file || !file.type?.startsWith('image/')) {
          reject(new Error(t("Only image files are allowed")));
          return;
        }
        setCrop({ x: 0, y: 0 });
        setZoom(1);
        setAreaPixels(null);
        setShape(shapes?.[0]?.value ?? null);
        setNaturalAspect(null);
        setJob({ src: URL.createObjectURL(file), aspect, cropShape, label, hint, maxWidth, maxHeight, goodWidth, step, shapes, fileName: file.name || 'image.jpg', resolve, reject });
      }),
    [],
  );

  const finish = (result, error) => {
    if (job) {
      URL.revokeObjectURL(job.src);
      if (error) job.reject(error);
      else job.resolve(result);
    }
    setJob(null);
    setBusy(false);
  };

  const confirm = async () => {
    if (!job || !areaPixels) return;
    setBusy(true);
    try {
      const cropped = await getCroppedFile(job.src, areaPixels, job.fileName, 'image/jpeg', { maxWidth: job.maxWidth, maxHeight: job.maxHeight });
      finish(cropped);
    } catch (e) {
      finish(null, e);
    }
  };

  // With a shape list, the chosen entry decides the frame; `aspect: null`
  // means the photo's own shape (only zoom/trim, no forced shape).
  const chosen = job?.shapes?.find((s) => s.value === shape);
  const activeAspect = job?.shapes ? (chosen?.aspect ?? naturalAspect ?? 1) : job?.aspect;

  const cropperModal = job ? (
    <Modal
      open
      title={t("Crop {0}{1}", { 0: job.label.toLowerCase(), 1: job.step ? ` (${job.step})` : '' })}
      onClose={() => finish(null, new Error('cancelled'))}
      footer={
        <>
          <button className="btn ghost" onClick={() => finish(null, new Error('cancelled'))}>
            {t("Cancel")}
          </button>
          <button className="btn primary" onClick={confirm} disabled={busy || !areaPixels}>
            {busy ? t("Cropping…") : t("Use image")}
          </button>
        </>
      }
    >
      <div
        style={{
          position: 'relative',
          width: '100%',
          // Portrait photos get a taller box so the whole frame is visible.
          height: activeAspect < 1 ? 'min(60vh, 520px)' : 340,
          background: '#0f172a',
          borderRadius: 12,
          overflow: 'hidden',
        }}
      >
        <Cropper
          image={job.src}
          crop={crop}
          zoom={zoom}
          aspect={activeAspect}
          cropShape={job.cropShape}
          showGrid={job.cropShape !== 'round'}
          restrictPosition
          onCropChange={setCrop}
          onZoomChange={setZoom}
          onCropComplete={(_area, pixels) => setAreaPixels(pixels)}
          onMediaLoaded={(m) => m?.naturalWidth && m?.naturalHeight && setNaturalAspect(m.naturalWidth / m.naturalHeight)}
        />
      </div>
      {job.shapes ? (
        <div className="chip-set" role="radiogroup" aria-label={t("Photo shape")} style={{ marginTop: 12 }}>
          {job.shapes.map((s) => (
            <button
              key={s.value}
              type="button"
              role="radio"
              aria-checked={shape === s.value}
              className={`chip${shape === s.value ? ' selected' : ''}`}
              onClick={() => {
                setShape(s.value);
                setCrop({ x: 0, y: 0 });
                setZoom(1);
              }}
            >
              {s.label}
            </button>
          ))}
        </div>
      ) : null}
      <label className="label" style={{ marginTop: 12 }}>
        {t("Zoom")}
        <input
          type="range"
          min={1}
          max={4}
          step={0.01}
          value={zoom}
          onChange={(e) => setZoom(Number(e.target.value))}
        />
      </label>
      <p className="muted xs">{t("Drag to reposition · scroll or use the slider to zoom.")}</p>
      {job.hint ? <p className="field-hint">{job.hint}</p> : null}
      {job.goodWidth && areaPixels && areaPixels.width < job.goodWidth ? (
        <p className="field-error">
          {t("This part of the photo is only")} {Math.round(areaPixels.width)}×{Math.round(areaPixels.height)} {t("px, so it may look blurry full screen. Zoom out or use a bigger photo")}
          {job.maxWidth && job.maxHeight ? t(" (best {0}×{1})", { 0: job.maxWidth, 1: job.maxHeight }) : ''}.
        </p>
      ) : null}
    </Modal>
  ) : null;

  return { cropFile, cropperModal };
}
