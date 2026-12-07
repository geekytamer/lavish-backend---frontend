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

  const cropFile = useCallback(
    (file, { aspect = 1, cropShape = 'rect', label = t("Image"), hint = '', maxWidth, maxHeight, goodWidth, step = '' } = {}) =>
      new Promise((resolve, reject) => {
        if (!file || !file.type?.startsWith('image/')) {
          reject(new Error(t("Only image files are allowed")));
          return;
        }
        setCrop({ x: 0, y: 0 });
        setZoom(1);
        setAreaPixels(null);
        setJob({ src: URL.createObjectURL(file), aspect, cropShape, label, hint, maxWidth, maxHeight, goodWidth, step, fileName: file.name || 'image.jpg', resolve, reject });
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
          height: job.aspect < 1 ? 'min(60vh, 520px)' : 320,
          background: '#0f172a',
          borderRadius: 12,
          overflow: 'hidden',
        }}
      >
        <Cropper
          image={job.src}
          crop={crop}
          zoom={zoom}
          aspect={job.aspect}
          cropShape={job.cropShape}
          showGrid={job.cropShape !== 'round'}
          restrictPosition
          onCropChange={setCrop}
          onZoomChange={setZoom}
          onCropComplete={(_area, pixels) => setAreaPixels(pixels)}
        />
      </div>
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
