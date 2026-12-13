// Notification icon (dashboard 1.25.0): the LL logo frame with a small sign
// for the kind of notification (gift = frame tied with a ribbon, new order =
// bag, payout = banknote…). Same drawing as the app and the phone
// notifications; the shapes are generated in lib/notifIconData.js.
import { FRAME, SIGNS, signFor } from '../lib/notifIconData.js';

function Part({ p, color }) {
  if (p.rect) return <rect x={p.rect[0]} y={p.rect[1]} width={p.rect[2]} height={p.rect[3]} fill={color} />;
  if (p.circle) return <circle cx={p.circle[0]} cy={p.circle[1]} r={p.circle[2]} fill={color} />;
  if (p.ring) return <circle cx={p.ring[0]} cy={p.ring[1]} r={p.ring[2]} fill="none" stroke={color} strokeWidth={p.width} />;
  if (p.poly) return <polygon points={p.poly.map((q) => q.join(',')).join(' ')} fill={color} />;
  if (p.line) {
    return (
      <polyline points={p.line.map((q) => q.join(',')).join(' ')} fill="none" stroke={color} strokeWidth={p.width} strokeLinecap="round" strokeLinejoin="round" />
    );
  }
  return null;
}

export function NotifIcon({ type, size = 20, first = '#141210', second = '#9255C8', mark = second }) {
  const parts = SIGNS[signFor(type)] || SIGNS.general;
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      {parts.filter((p) => p.layer === 'under').map((p, i) => <Part key={`u${i}`} p={p} color={mark} />)}
      {FRAME.first.map((r, i) => <rect key={`f${i}`} x={r[0]} y={r[1]} width={r[2]} height={r[3]} fill={first} />)}
      {FRAME.second.map((r, i) => <rect key={`s${i}`} x={r[0]} y={r[1]} width={r[2]} height={r[3]} fill={second} />)}
      {parts.filter((p) => p.layer !== 'under').map((p, i) => <Part key={`o${i}`} p={p} color={mark} />)}
    </svg>
  );
}
