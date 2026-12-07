import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Bell, CheckCheck } from 'lucide-react';
import { clsx } from 'clsx';
import { useApiClient } from '../lib/api.js';
import { formatDateTime } from '../lib/formatters.jsx';
import { iconFor, listPath, toneFor, useNotificationActions } from '../lib/notifications.js';
import { Segmented } from '../components/Segmented.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/States.jsx';
import { t } from '../i18n/index.js';

/** Every notification for this account: new orders, order steps, payouts. */
export function NotificationsPage() {
  const api = useApiClient();
  const { open, markAll } = useNotificationActions();
  const [filter, setFilter] = useState('all');

  const q = useInfiniteQuery({
    queryKey: ['notifications', api.base, 'page', filter],
    queryFn: ({ pageParam = 0 }) => api.get(listPath(`limit=30&offset=${pageParam}${filter === 'unread' ? '&unread=1' : ''}`)),
    initialPageParam: 0,
    getNextPageParam: (last) => (last?.hasMore ? last.nextOffset : undefined),
  });
  const items = (q.data?.pages || []).flatMap((p) => p.notifications || []);
  const unread = q.data?.pages?.[0]?.unread || 0;

  return (
    <div className="card">
      <div className="card-head">
        <div>
          <p className="eyebrow">{t('Notifications')}</p>
          <h3>{unread ? t('{0} unread', { 0: unread }) : t('All caught up')}</h3>
        </div>
        <button type="button" className="btn small" onClick={() => markAll.mutate()} disabled={!unread || markAll.isPending}>
          <CheckCheck size={14} /> {t('Mark all read')}
        </button>
      </div>
      <div style={{ marginBottom: 16 }}>
        <Segmented
          options={[{ value: 'all', label: t('All') }, { value: 'unread', label: t('Unread'), count: unread }]}
          value={filter}
          onChange={setFilter}
          ariaLabel={t('Filter notifications')}
        />
      </div>
      {q.isLoading ? (
        <SkeletonRows rows={6} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !items.length ? (
        <EmptyState icon={Bell} title={t('No notifications yet')} message={t('New orders and payment reminders will show up here.')} />
      ) : (
        <div className="notif-list">
          {items.map((n) => {
            const Icon = iconFor(n.type);
            return (
              <button key={n.id} type="button" className={clsx('bell-item', !n.read && 'unread')} onClick={() => open(n)}>
                <span className={clsx('bell-icon', toneFor(n.type))}><Icon size={16} /></span>
                <span className="bell-text">
                  <strong>{n.title}</strong>
                  {n.body ? <span className="muted small-text">{n.body}</span> : null}
                  <span className="muted xs">{formatDateTime(n.createdAt)}</span>
                </span>
                {!n.read ? <span className="bell-dot" aria-label={t('Unread')} /> : null}
              </button>
            );
          })}
          {q.hasNextPage ? (
            <button type="button" className="btn" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>
              {t('Show more')}
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}
