// The Lavish Look logo: an upright L and an upside-down L that close into a
// square frame (same drawing as the app's LLMark, 100 x 100 box).
export function LLMark({ size = 32, first = '#141210', second = '#9255C8', title = 'Lavish Look', className = '' }) {
  return (
    <svg className={`ll-mark ${className}`} width={size} height={size} viewBox="0 0 100 100" role="img" aria-label={title}>
      <rect x="10" y="24" width="8" height="66" fill={first} />
      <rect x="10" y="82" width="66" height="8" fill={first} />
      <rect x="82" y="10" width="8" height="66" fill={second} />
      <rect x="24" y="10" width="66" height="8" fill={second} />
    </svg>
  );
}
