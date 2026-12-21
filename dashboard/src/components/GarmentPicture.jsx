import { GARMENT_LINES, GARMENT_PATH } from '../lib/tailoring.js';

/**
 * 1.52.0: the garment drawing customers see in the app, with a numbered line
 * for each chosen measurement (`keys`, in order). `active` is drawn bold.
 */
export function GarmentPicture({ keys = [], active = null, width = 220 }) {
  return (
    <svg viewBox="-6 0 212 262" width={width} role="img" aria-hidden="true" style={{ maxWidth: '100%', height: 'auto' }}>
      <path d={GARMENT_PATH} fill="#F7F1FC" stroke="#2A2230" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M100 34 L100 248" stroke="#2A223022" strokeWidth="1" strokeDasharray="3 3" />
      {keys.map((key, i) => {
        const n = i + 1;
        const line = GARMENT_LINES[key];
        if (!line) return null;
        const on = key === active;
        const c = on ? '#9255C8' : '#B9A3CF';
        const f = line.at ?? 0.5;
        const [ax, ay] = line.from;
        const [bx, by] = line.to;
        const mx = ax + (bx - ax) * f;
        const my = ay + (by - ay) * f;
        return (
          <g key={key}>
            <line x1={ax} y1={ay} x2={bx} y2={by} stroke={c} strokeWidth={on ? 3 : 1.8} strokeLinecap="round" strokeDasharray={on ? undefined : '4 3'} />
            <circle cx={ax} cy={ay} r={on ? 3 : 2} fill={c} />
            <circle cx={bx} cy={by} r={on ? 3 : 2} fill={c} />
            <circle cx={mx} cy={my} r={on ? 9 : 7.5} fill={on ? '#9255C8' : '#fff'} stroke={c} strokeWidth="1.5" />
            <text x={mx} y={my + 3.6} textAnchor="middle" fontSize={on ? 10 : 9} fontWeight="700" fill={on ? '#fff' : '#7A3FB4'}>{n}</text>
          </g>
        );
      })}
    </svg>
  );
}
