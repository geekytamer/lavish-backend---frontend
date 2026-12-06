import { useState } from 'react';
import { clsx } from 'clsx';
import { ImageOff, Image as ImageIcon } from 'lucide-react';

/**
 * Image with a neutral placeholder. Shows an icon when there is no URL or the
 * image fails to load, and fades the image in once it has loaded. Never
 * substitutes another image.
 */
export function ImageBox({ src, alt = '', className, style, iconSize = 22, rounded = 10, children }) {
  const [state, setState] = useState({ src, loaded: false, failed: false });
  // Reset when the URL changes (derived state, no effect needed).
  if (state.src !== src) setState({ src, loaded: false, failed: false });
  const showImage = src && !state.failed;
  return (
    <div className={clsx('img-box', className)} style={{ borderRadius: rounded, ...style }}>
      {showImage ? (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          className={state.loaded ? 'loaded' : ''}
          onLoad={() => setState((s) => ({ ...s, loaded: true }))}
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
