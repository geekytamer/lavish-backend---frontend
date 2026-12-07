import { clsx } from 'clsx';
import { AlertTriangle, Inbox, RefreshCw } from 'lucide-react';
import { t } from '../i18n/index.js';

export function EmptyState({ icon = Inbox, title = t("Nothing here yet"), message, action, compact = false }) {
  const Icon = icon;
  return (
    <div className={clsx('empty-state', compact && 'compact')}>
      <div className="empty-icon">
        <Icon size={22} />
      </div>
      <h4>{title}</h4>
      {message ? <p>{message}</p> : null}
      {action ? <div className="mt-sm">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ error, onRetry, title = t("Could not load this data"), compact = false }) {
  const message = error?.data?.error || error?.message || t("Please check your connection and try again.");
  return (
    <div className={clsx('empty-state error', compact && 'compact')} role="alert">
      <div className="empty-icon">
        <AlertTriangle size={22} />
      </div>
      <h4>{title}</h4>
      <p>{message}</p>
      {onRetry ? (
        <button type="button" className="btn small mt-sm" onClick={onRetry}>
          <RefreshCw size={14} /> {t("Try again")}
        </button>
      ) : null}
    </div>
  );
}

export function Skeleton({ width = '100%', height = 12, radius, style }) {
  return <div className="skeleton" style={{ width, height, borderRadius: radius, ...style }} />;
}

export function SkeletonRows({ rows = 5, height = 44 }) {
  return (
    <div className="stack gap-sm" aria-busy="true" aria-label={t("Loading")}>
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} height={height} radius={10} />
      ))}
    </div>
  );
}

/**
 * Renders loading / error / empty / content for a react-query result.
 * `isEmpty` decides when the empty state replaces the content.
 */
export function QueryState({ query, isEmpty, empty, loading, children, errorTitle }) {
  if (query.isLoading) return loading || <SkeletonRows />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => query.refetch()} title={errorTitle} />;
  if (isEmpty) return empty || <EmptyState />;
  return children;
}
