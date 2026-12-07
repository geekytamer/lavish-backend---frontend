import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Bell, CircleDollarSign, PackageCheck, ShoppingBag, Truck, Wallet, XCircle, Scissors } from 'lucide-react';
import { useApiClient } from './api.js';
import { getLang } from '../i18n/index.js';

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

export function showDesktopAlert(n) {
  if (!desktopAlertsOn()) return;
  try {
    const alert = new Notification(n.title, { body: n.body || '', tag: n.id, icon: '/vite.svg' });
    alert.onclick = () => window.focus();
  } catch { /* some browsers only allow this from a service worker */ }
}

export const ICONS = {
  new_order: ShoppingBag,
  order_placed: ShoppingBag,
  order_processing: Scissors,
  order_shipped: Truck,
  order_delivered: PackageCheck,
  order_cancelled: XCircle,
  payout_due: CircleDollarSign,
  payout_upcoming: Wallet,
  payout_paid: Wallet,
};
export const iconFor = (type) => ICONS[type] || Bell;
export const toneFor = (type) => (type === 'new_order' ? 'brand' : type?.startsWith('payout') ? 'success' : 'info');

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
    if (n.data?.orderId) navigate(`/orders?open=${encodeURIComponent(n.data.orderId)}`);
    else if (n.type?.startsWith('payout')) navigate(n.data?.period ? `/payouts?period=${n.data.period}&date=${n.data.date || ''}` : '/payouts');
  };
  return { open, markAll, markRead };
}
