import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useApiClient } from './api.js';
import { getLang } from '../i18n/index.js';
import { signFor } from './notifIconData.js';
import { notifIconSvg } from './notifIconSvg.js';

const SOUND_KEY = 'lavish_alert_sound';

export const soundOn = () => {
  try { return localStorage.getItem(SOUND_KEY) !== 'off'; } catch { return true; }
};
export const setSoundOn = (on) => {
  try { localStorage.setItem(SOUND_KEY, on ? 'on' : 'off'); } catch { /* ignore */ }
};

let audioCtx;
/** A short two-note chime made in the browser (no sound file needed). */
export function playChime() {
  if (!soundOn()) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const now = audioCtx.currentTime;
    [[880, 0], [1318.5, 0.16]].forEach(([freq, at]) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, now + at);
      gain.gain.exponentialRampToValueAtTime(0.25, now + at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.45);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(now + at);
      osc.stop(now + at + 0.5);
    });
  } catch { /* sound is a bonus; ignore failures */ }
}

export const desktopAlertsSupported = () => typeof window !== 'undefined' && 'Notification' in window;
export const desktopAlertsOn = () => desktopAlertsSupported() && Notification.permission === 'granted';

// 1.25.0: the desktop alert shows the notification's LL logo icon (black
// square, like on phones). Browsers want a picture file, so the drawing is
// turned into a PNG once per kind.
const pngCache = {};
function iconPng(type) {
  const sign = signFor(type);
  if (pngCache[sign]) return pngCache[sign];
  const svg = notifIconSvg(type, { size: 128, tile: true });
  pngCache[sign] = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 128;
        canvas.height = 128;
        canvas.getContext('2d').drawImage(img, 0, 0);
        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve(undefined);
      }
    };
    img.onerror = () => resolve(undefined);
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
  return pngCache[sign];
}

export async function showDesktopAlert(n) {
  if (!desktopAlertsOn()) return;
  const icon = await iconPng(n.type).catch(() => undefined);
  try {
    const alert = new Notification(n.title, { body: n.body || '', tag: n.id, icon });
    alert.onclick = () => window.focus();
  } catch { /* some browsers only allow this from a service worker */ }
}

export const listPath = (query = '') => `/notifications?lang=${getLang()}${query ? `&${query}` : ''}`;

/** Where a notification leads, plus "mark read" helpers. */
export function useNotificationActions() {
  const api = useApiClient();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['notifications'] });
    qc.invalidateQueries({ queryKey: ['notifications-count'] });
  };
  const markRead = useMutation({ mutationFn: (id) => api.post(`/notifications/${id}/read`), onSuccess: refresh });
  const markAll = useMutation({ mutationFn: () => api.post('/notifications/read-all'), onSuccess: refresh });
  const open = (n) => {
    if (!n.read) markRead.mutate(n.id);
    if (n.data?.problemId) navigate(`/problems?id=${encodeURIComponent(n.data.problemId)}`);
    else if (n.data?.orderId) navigate(`/orders?open=${encodeURIComponent(n.data.orderId)}`);
    else if (n.type?.startsWith('payout')) navigate(n.data?.period ? `/payouts?period=${n.data.period}&date=${n.data.date || ''}` : '/payouts');
  };
  return { open, markAll, markRead };
}
