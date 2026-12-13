// Notification icon (dashboard 1.25.0): the cute pastel LL logo with a little
// sign for the kind of notification. Drawing in lib/notifIconSvg.js (our own
// generated shapes, no user text, so it is safe to insert as markup).
import { notifIconSvg } from '../lib/notifIconSvg.js';

export function NotifIcon({ type, size = 20 }) {
  return (
    <span
      className="notif-icon"
      style={{ display: 'inline-flex', width: size, height: size }}
      dangerouslySetInnerHTML={{ __html: notifIconSvg(type, { size }) }}
    />
  );
}
