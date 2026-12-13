// Notification icon drawing (dashboard 1.25.0): the cute, rounded LL logo in
// lavender and pink with a little sign for the kind of notification (a present
// with a pink bow for gifts, a bag with a heart for orders…). Same shapes as
// the app and the phone notifications (generated in notifIconData.js).
import { BACKGROUND, FRAME, SIGNS, TONES, signFor } from './notifIconData.js';

function shape(p) {
  const c = TONES[p.tone || 'main'];
  if (p.rect) return `<rect x="${p.rect[0]}" y="${p.rect[1]}" width="${p.rect[2]}" height="${p.rect[3]}" fill="${c}"/>`;
  if (p.rrect) return `<rect x="${p.rrect[0]}" y="${p.rrect[1]}" width="${p.rrect[2]}" height="${p.rrect[3]}" rx="${p.rrect[4]}" fill="${c}"/>`;
  if (p.circle) return `<circle cx="${p.circle[0]}" cy="${p.circle[1]}" r="${p.circle[2]}" fill="${c}"/>`;
  if (p.ring) return `<circle cx="${p.ring[0]}" cy="${p.ring[1]}" r="${p.ring[2]}" fill="none" stroke="${c}" stroke-width="${p.width}"/>`;
  if (p.poly) return `<polygon points="${p.poly.map((q) => q.join(',')).join(' ')}" fill="${c}" stroke="${c}" stroke-width="2" stroke-linejoin="round"/>`;
  if (p.line) return `<polyline points="${p.line.map((q) => q.join(',')).join(' ')}" fill="none" stroke="${c}" stroke-width="${p.width}" stroke-linecap="round" stroke-linejoin="round"/>`;
  return '';
}

/** SVG markup of the icon for a notification type; `tile` adds the pastel square. */
export function notifIconSvg(type, { size = 30, tile = false } = {}) {
  const parts = SIGNS[signFor(type)] || SIGNS.general;
  const box = tile ? '-14 -14 128 128' : '0 0 100 100';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${box}" aria-hidden="true">`
    + (tile
      ? `<defs><linearGradient id="llg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${BACKGROUND[0]}"/><stop offset="1" stop-color="${BACKGROUND[1]}"/></linearGradient></defs>`
        + '<rect x="-14" y="-14" width="128" height="128" rx="34" fill="url(#llg)"/>'
      : '')
    + FRAME.map(shape).join('') + parts.map(shape).join('')
    + '</svg>';
}
