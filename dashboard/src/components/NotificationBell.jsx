import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bell, BellRing, CheckCheck, Volume2, VolumeX } from 'lucide-react';
import { clsx } from 'clsx';
import { useApiClient } from '../lib/api.js';
import { useToast } from '../context/toast-context.js';
import { relativeTime } from '../lib/formatters.jsx';
import {
  desktopAlertsOn, desktopAlertsSupported, iconFor, listPath, playChime, setSoundOn, showDesktopAlert, soundOn, toneFor,
  useNotificationActions,
} from '../lib/notifications.js';
import { t } from '../i18n/index.js';

const POLL_MS = 20000;

/**
 * Top-bar bell: unread badge, a chime + pop-up when something new arrives
 * (a new order, a payout reminder...), and the latest notifications.
 */
export function NotificationBell() {
  const api = useApiClient();
  const { notify } = useToast();
  const { open: openItem, markAll } = useNotificationActions();
  const [open, setOpen] = useState(false);
  const [sound, setSound] = useState(soundOn());
  const [desktop, setDesktop] = useState(desktopAlertsOn());
  const lastSeen = useRef(undefined);
  const panelRef = useRef(null);

  const count = useQuery({
    queryKey: ['notifications-count', api.base],
    queryFn: () => api.get('/notifications/unread-count'),
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: true,
  });
  const list = useQuery({
    queryKey: ['notifications', api.base, 'bell'],
    queryFn: () => api.get(listPath('limit=12')),
    enabled: open,
  });

  // Something new arrived since the last check: chime, pop-up, desktop alert.
  const latestId = count.data?.latestId;
  useEffect(() => {
    if (count.data === undefined) return;
    if (lastSeen.current === undefined) {
      lastSeen.current = latestId || null;
      return;
    }
    if (!latestId || latestId === lastSeen.current) return;
    lastSeen.current = latestId;
    api.get(listPath('limit=1')).then((d) => {
      const n = d?.notifications?.[0];
      if (!n || n.read) return;
      playChime();
      notify({ type: 'info', message: `${n.title}${n.body ? ` · ${n.body}` : ''}` });
      if (document.hidden) showDesktopAlert(n);
      list.refetch();
    }).catch(() => {});
  }, [latestId, count.data]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (panelRef.current && !panelRef.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);

  const unread = count.data?.unread || 0;
  const items = list.data?.notifications || [];

  const toggleSound = () => {
    setSoundOn(!sound);
    setSound(!sound);
    if (!sound) setTimeout(playChime, 50);
  };
  const enableDesktop = async () => {
    const result = await Notification.requestPermission();
    setDesktop(result === 'granted');
    if (result !== 'granted') notify({ type: 'error', message: t('Your browser blocked desktop alerts. Allow them in the browser settings.') });
  };

  return (
    <div className="bell-wrap" ref={panelRef}>
      <button
        type="button"
        className={clsx('icon-btn bell-btn', unread > 0 && 'has-unread')}
        onClick={() => setOpen((v) => !v)}
        aria-label={unread ? t('Notifications, {0} unread', { 0: unread }) : t('Notifications')}
        aria-expanded={open}
      >
        {unread ? <BellRing size={18} /> : <Bell size={18} />}
        {unread ? <span className="bell-badge">{unread > 99 ? '99+' : unread}</span> : null}
      </button>
      {open ? (
        <div className="bell-panel" role="dialog" aria-label={t('Notifications')}>
          <div className="bell-head">
            <strong>{t('Notifications')}</strong>
            <div className="row gap-xs">
              <button type="button" className="icon-btn small" onClick={toggleSound} title={sound ? t('Sound on') : t('Sound off')} aria-label={sound ? t('Turn sound off') : t('Turn sound on')}>
                {sound ? <Volume2 size={15} /> : <VolumeX size={15} />}
              </button>
              <button type="button" className="btn small ghost" onClick={() => markAll.mutate()} disabled={!unread || markAll.isPending}>
                <CheckCheck size={14} /> {t('Mark all read')}
              </button>
            </div>
          </div>
          {desktopAlertsSupported() && !desktop ? (
            <button type="button" className="bell-tip" onClick={enableDesktop}>
              {t('Get an alert on this computer even when the dashboard is in the background. Click to turn on.')}
            </button>
          ) : null}
          <div className="bell-list">
            {list.isLoading ? <p className="muted small-text bell-empty">{t('Loading…')}</p> : null}
            {!list.isLoading && !items.length ? <p className="muted small-text bell-empty">{t('No notifications yet.')}</p> : null}
            {items.map((n) => {
              const Icon = iconFor(n.type);
              return (
                <button key={n.id} type="button" className={clsx('bell-item', !n.read && 'unread')} onClick={() => { setOpen(false); openItem(n); }}>
                  <span className={clsx('bell-icon', toneFor(n.type))}><Icon size={16} /></span>
                  <span className="bell-text">
                    <strong>{n.title}</strong>
                    {n.body ? <span className="muted xs">{n.body}</span> : null}
                    <span className="muted xs">{relativeTime(n.createdAt)}</span>
                  </span>
                  {!n.read ? <span className="bell-dot" aria-label={t('Unread')} /> : null}
                </button>
              );
            })}
          </div>
          <Link to="/notifications" className="bell-foot" onClick={() => setOpen(false)}>{t('See all notifications')}</Link>
        </div>
      ) : null}
    </div>
  );
}
