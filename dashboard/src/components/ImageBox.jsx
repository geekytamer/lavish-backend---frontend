import { useRef, useState } from 'react';
import { clsx } from 'clsx';
import { ImageOff, Image as ImageIcon } from 'lucide-react';

/**
 * Image with a neutral placeholder. Shows an icon when there is no URL or the
 * image fails to load, and fades the image in once it has loaded. Never
 * substitutes another image.
 *
 * `fit`:
 *  - 'cover'   (default) fills the box, trimming the edges if shapes differ.
 *  - 'contain' always shows the whole photo, on a soft blurred copy of itself.
 *  - 'smart'   fills the box when the photo's shape is close to the box's
 *              (so only a sliver is trimmed), otherwise behaves like 'contain'.
 *              Used for product photos, which can be any shape.
 */
const SMART_TOLERANCE = 0.18;

export function ImageBox({ src, alt = '', className, style, iconSize = 22, rounded = 10, fit = 'cover', children }) {
  const [state, setState] = useState({ src, loaded: false, failed: false, whole: fit === 'contain' });
  const boxRef = useRef(null);
  // Reset when the URL changes (derived state, no effect needed).
  if (state.src !== src) setState({ src, loaded: false, failed: false, whole: fit === 'contain' });
  const showImage = src && !state.failed;

  const onLoad = (e) => {
    let whole = fit === 'contain';
    if (fit === 'smart') {
      const img = e.currentTarget;
      const box = boxRef.current;
      const photo = img.naturalWidth / img.naturalHeight;
      const frame = box && box.clientHeight ? box.clientWidth / box.clientHeight : photo;
      whole = Math.abs(photo / frame - 1) > SMART_TOLERANCE;
    }
    setState((s) => ({ ...s, loaded: true, whole }));
  };

  return (
    <div ref={boxRef} className={clsx('img-box', state.whole && showImage && 'fit-whole', className)} style={{ borderRadius: rounded, ...style }}>
      {showImage && state.whole && state.loaded ? <img src={src} alt="" aria-hidden="true" className="img-backdrop" /> : null}
      {showImage ? (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          className={clsx('img-main', state.loaded && 'loaded')}
          onLoad={onLoad}
          onError={() => setState((s) => ({ ...s, failed: true }))}
        />
      ) : null}
      {!showImage || !state.loaded ? (
        <div className="img-fallback" aria-hidden={showImage ? 'true' : undefined}>
          {state.failed ? <ImageOff size={iconSize} /> : <ImageIcon size={iconSize} />}
        </div>
      ) : null}
      {children}
    </div>
  );
}

/** Round avatar showing a logo or the first letter of the name. */
export function Avatar({ src, name = '', size = 32, square = false }) {
  const [failedSrc, setFailedSrc] = useState(null);
  const ok = src && failedSrc !== src;
  return (
    <span
      className="avatar"
      style={{ width: size, height: size, fontSize: Math.max(10, size * 0.38), borderRadius: square ? size * 0.25 : 999 }}
    >
      {ok ? <img src={src} alt="" onError={() => setFailedSrc(src)} /> : (name || '?').trim().charAt(0).toUpperCase()}
    </span>
  );
}
