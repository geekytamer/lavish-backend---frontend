import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquare, Search, Star, Trash2 } from 'lucide-react';
import { useApiClient } from '../lib/api.js';
import { useToast } from '../context/toast-context.js';
import { formatDate, relativeTime } from '../lib/formatters.jsx';
import { useApp } from '../context/app-context.js';
import { StatCard } from '../components/StatCard.jsx';
import { ImageBox, Avatar } from '../components/ImageBox.jsx';
import { SearchBox, Segmented } from '../components/Segmented.jsx';
import { ConfirmDialog } from '../components/Modal.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/States.jsx';
import { t } from '../i18n/index.js';

function Stars({ value, size = 14 }) {
  return (
    <span className="row gap-xs" aria-label={t("{0} out of 5 stars", { 0: value })} style={{ gap: 2 }}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} size={size} fill={n <= value ? '#f59e0b' : 'none'} color={n <= value ? '#f59e0b' : 'var(--border-strong)'} />
      ))}
    </span>
  );
}

export function ReviewsPage() {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const [rating, setRating] = useState('all');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('newest');
  const [toDelete, setToDelete] = useState(null);
  const { isAdmin } = useApp();
  // ?product=<id> opens the reviews of one product (link from the Products page).
  const [params, setParams] = useSearchParams();
  const productFilter = params.get('product') || 'all';
  const setProductFilter = (id) => setParams(id === 'all' ? {} : { product: id }, { replace: true });

  // The server sends each review with its product and store names (1.14.0).
  // A store gets only reviews of its own products, plus `canDelete`.
  const reviews = useQuery({ queryKey: ['reviews', api.base], queryFn: () => api.get('/reviews') });
  const canDelete = isAdmin || !!reviews.data?.canDelete;
  const all = useMemo(() => reviews.data?.reviews || [], [reviews.data]);
  const productOptions = useMemo(() => {
    const seen = new Map();
    all.forEach((r) => { if (!seen.has(r.product_id)) seen.set(r.product_id, r.product_name || t("Removed product")); });
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [all]);
  const list = useMemo(() => (productFilter === 'all' ? all : all.filter((r) => r.product_id === productFilter)), [all, productFilter]);

  const summary = useMemo(() => {
    const dist = [0, 0, 0, 0, 0];
    list.forEach((r) => {
      const n = Math.min(5, Math.max(1, Math.round(Number(r.rating) || 0)));
      dist[n - 1] += 1;
    });
    const avg = list.length ? list.reduce((s, r) => s + (Number(r.rating) || 0), 0) / list.length : 0;
    const withText = list.filter((r) => (r.comment || '').trim()).length;
    return { dist, avg, withText, low: dist[0] + dist[1] };
  }, [list]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const out = list.filter((r) => {
      const n = Math.round(Number(r.rating) || 0);
      if (rating === 'low' && n > 2) return false;
      if (rating !== 'all' && rating !== 'low' && n !== Number(rating)) return false;
      if (!q) return true;
      return [r.user_name, r.comment, r.product_name, r.vendor_name].some((x) => String(x || '').toLowerCase().includes(q));
    });
    const tItem = (r) => new Date(r.created_at).getTime() || 0;
    const sorters = { newest: (a, b) => tItem(b) - tItem(a), oldest: (a, b) => tItem(a) - tItem(b), low: (a, b) => a.rating - b.rating, high: (a, b) => b.rating - a.rating };
    return [...out].sort(sorters[sort]);
  }, [list, rating, search, sort]);

  const remove = useMutation({
    mutationFn: (id) => api.del(`/reviews/${id}`),
    onSuccess: () => {
      notify({ type: 'success', message: t("Review removed from the app.") });
      setToDelete(null);
      qc.invalidateQueries({ queryKey: ['reviews'] });
    },
    onError: (err) => notify({ type: 'error', message: err?.data?.error || err.message }),
  });

  const max = Math.max(1, ...summary.dist);
  const loading = reviews.isLoading;

  return (
    <div className="stack gap-lg">
      <div className="cards-4 grid">
        <StatCard label={t("Average rating")} value={list.length ? `${summary.avg.toFixed(1)} / 5` : '—'} icon={Star} tone="amber" loading={loading} />
        <StatCard label={t("Reviews")} value={list.length} hint={t("{0} with a comment", { 0: summary.withText })} icon={MessageSquare} tone="info" loading={loading} />
        <StatCard label={t("5-star reviews")} value={summary.dist[4]} icon={Star} tone="success" loading={loading} onClick={() => setRating('5')} />
        <StatCard label={t("1–2 star reviews")} value={summary.low} hint={t("Worth a look")} icon={Star} tone={summary.low ? 'danger' : 'neutral'} loading={loading} onClick={() => setRating('low')} />
      </div>

      <div className="grid three-one">
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("Customer voice")}</p>
              <h3>{filtered.length === list.length ? t("{0} reviews", { 0: list.length }) : t("{0} of {1} reviews", { 0: filtered.length, 1: list.length })}</h3>
            </div>
          </div>
          <div className="stack gap-md" style={{ marginBottom: 16 }}>
            <Segmented
              ariaLabel={t("Filter by rating")}
              value={rating}
              onChange={setRating}
              options={[
                { value: 'all', label: t("All"), count: list.length },
                ...[5, 4, 3, 2, 1].map((n) => ({ value: String(n), label: `${n}★`, count: summary.dist[n - 1] })),
                { value: 'low', label: t("Needs attention"), count: summary.low },
              ]}
            />
            <div className="toolbar">
              <SearchBox value={search} onChange={setSearch} placeholder={isAdmin ? t("Customer, comment, product or store") : t("Customer, comment or product")} icon={Search} />
              <select className="input" value={productFilter} onChange={(e) => setProductFilter(e.target.value)} aria-label={t("Product")}>
                <option value="all">{t("All products")}</option>
                {productOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
              <select className="input" value={sort} onChange={(e) => setSort(e.target.value)} aria-label={t("Sort")}>
                <option value="newest">{t("Newest first")}</option>
                <option value="oldest">{t("Oldest first")}</option>
                <option value="low">{t("Lowest rating")}</option>
                <option value="high">{t("Highest rating")}</option>
              </select>
            </div>
            {!isAdmin && !loading && !canDelete ? (
              <p className="field-hint">{t("You can read your reviews here. To delete reviews, ask Lavish Look to allow it.")}</p>
            ) : null}
          </div>

          {loading ? (
            <SkeletonRows rows={4} height={90} />
          ) : reviews.isError ? (
            <ErrorState error={reviews.error} onRetry={() => reviews.refetch()} />
          ) : !list.length ? (
            <EmptyState icon={MessageSquare} title={t("No reviews yet")} message={t("Reviews customers write in the app appear here.")} />
          ) : !filtered.length ? (
            <EmptyState icon={Search} title={t("No matching reviews")} compact />
          ) : (
            <div className="stack gap-sm">
              {filtered.map((r) => {
                const hasProduct = Boolean(r.product_name);
                return (
                  <article key={r.id} className="list-item" style={{ padding: 14 }}>
                    <div className="row gap-md" style={{ alignItems: 'flex-start' }}>
                      <Avatar name={r.user_name || 'Customer'} size={36} />
                      <div className="grow stack gap-xs">
                        <div className="row between wrap gap-sm">
                          <div className="row gap-sm wrap">
                            <strong className="truncate">{r.user_name || t("Customer")}</strong>
                            <Stars value={Math.round(Number(r.rating) || 0)} />
                          </div>
                          <span className="muted xs" title={formatDate(r.created_at)}>{relativeTime(r.created_at)}</span>
                        </div>
                        {(r.comment || '').trim() ? (
                          <p className="small-text break" style={{ lineHeight: 1.6 }}>{r.comment}</p>
                        ) : (
                          <p className="muted xs">{t("Rating only, no comment.")}</p>
                        )}
                        <div className="row between wrap gap-sm mt-xs">
                          <div className="row gap-sm" style={{ minWidth: 0 }}>
                            <ImageBox src={r.product_image || null} style={{ width: 28, height: 34 }} rounded={6} iconSize={12} />
                            <div style={{ minWidth: 0 }}>
                              <div className="xs font-bold truncate">{r.product_name || t("Removed product")}</div>
                              {isAdmin && hasProduct ? <div className="muted xs truncate">{r.vendor_name || r.vendor_id}</div> : null}
                            </div>
                          </div>
                          {canDelete ? (
                            <button type="button" className="btn small danger" onClick={() => setToDelete(r)}>
                              <Trash2 size={14} /> {t("Remove")}
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("Breakdown")}</p>
              <h3>{t("Ratings")}</h3>
            </div>
          </div>
          {loading ? <SkeletonRows rows={5} height={20} /> : list.length ? (
            <div className="stack gap-sm">
              {[5, 4, 3, 2, 1].map((n) => (
                <button key={n} type="button" className="row gap-sm" style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', font: 'inherit', color: 'inherit' }} onClick={() => setRating(String(n))}>
                  <span className="xs font-bold" style={{ width: 22 }}>{n}★</span>
                  <span className="progress-bg grow"><span className="progress-fill" style={{ display: 'block', width: `${(summary.dist[n - 1] / max) * 100}%`, background: n >= 4 ? 'var(--success)' : n === 3 ? 'var(--warning)' : 'var(--danger)' }} /></span>
                  <span className="xs muted" style={{ width: 24, textAlign: 'end' }}>{summary.dist[n - 1]}</span>
                </button>
              ))}
            </div>
          ) : (
            <EmptyState icon={Star} title={t("No ratings yet")} compact />
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(toDelete)}
        title={t("Remove this review?")}
        message={t("It will no longer be shown in the app. Only remove reviews that break the rules (spam, abuse, personal details).")}
        confirmLabel={t("Remove review")}
        danger
        busy={remove.isPending}
        onConfirm={() => remove.mutate(toDelete.id)}
        onCancel={() => setToDelete(null)}
      />
    </div>
  );
}
