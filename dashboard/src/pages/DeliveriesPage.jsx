import { lazy, Suspense, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Clock, MapPin, Search, Timer, Truck } from 'lucide-react';
import { useApiClient, buildQuery } from '../lib/api.js';
import { useApp } from '../context/app-context.js';
import { StatCard } from '../components/StatCard.jsx';
import { Modal } from '../components/Modal.jsx';
import { SearchBox, Segmented } from '../components/Segmented.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/States.jsx';
import { ShipmentCard } from '../components/DeliveryPanel.jsx';
import { CompaniesManager } from './DeliveryCompaniesPage.jsx';
import { relativeTime } from '../lib/formatters.jsx';
import { deliveryLabel, deliveryTone, formatEta, formatMinutes } from '../lib/delivery.js';
import { t } from '../i18n/index.js';

// The map (Leaflet) loads only when a driver shares their location.
const LiveMap = lazy(() => import('../components/LiveMap.jsx').then((m) => ({ default: m.LiveMap })));

/**
 * Every parcel on its way. Admin: all stores, with numbers, a live map and
 * the shared delivery companies. Store: its own parcels.
 */
export function DeliveriesPage() {
  const api = useApiClient();
  const { isAdmin } = useApp();
  const [status, setStatus] = useState('open');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState(null);

  const q = useQuery({
    queryKey: ['shipments', api.base, 'list', status, search],
    queryFn: () => api.get(`/shipments${buildQuery({ status, q: search.trim() || undefined })}`),
    refetchInterval: 30000,
  });
  const list = useMemo(() => q.data?.shipments || [], [q.data]);
  const stats = q.data?.stats;
  const live = list.filter((s) => s.live);
  const opened = list.find((s) => s.id === openId);

  return (
    <div className="stack gap-lg">
      {isAdmin ? (
        <div className="cards-4 grid">
          <StatCard label={t("On the way now")} value={stats?.open ?? 0} icon={Truck} loading={q.isLoading} onClick={() => setStatus('open')} />
          <StatCard label={t("Late")} value={stats?.late ?? 0} icon={AlertTriangle} tone={stats?.late ? 'danger' : 'neutral'} loading={q.isLoading} onClick={() => setStatus('late')} />
          <StatCard label={t("Delivered today")} value={stats?.deliveredToday ?? 0} icon={CheckCircle2} tone="success" loading={q.isLoading} onClick={() => setStatus('delivered')} />
          <StatCard label={t("Average time")} value={formatMinutes(stats?.averageMinutes)} hint={t("Link made to delivered, last 30 days")} icon={Timer} loading={q.isLoading} />
        </div>
      ) : null}

      <div className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">{t("Delivery")}</p>
            <h3>{t("Deliveries")}</h3>
            {isAdmin && stats ? (
              <p className="muted xs">
                {t("{0} couldn't be delivered · {1} sharing their location", { 0: stats.failed, 1: stats.sharingLocation })}
              </p>
            ) : null}
          </div>
        </div>
        <div className="stack gap-md" style={{ marginBottom: 16 }}>
          <Segmented
            ariaLabel={t("Status")}
            value={status}
            onChange={setStatus}
            options={[
              { value: 'open', label: t("On the way") },
              { value: 'late', label: t("Late") },
              { value: 'failed', label: t("Couldn't deliver") },
              { value: 'delivered', label: t("Delivered") },
              { value: 'all', label: t("All") },
            ]}
          />
          <div className="toolbar"><SearchBox value={search} onChange={setSearch} placeholder={t("Order, customer, store or driver")} icon={Search} /></div>
        </div>

        {q.isLoading ? <SkeletonRows rows={5} />
          : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} />
            : !list.length ? (
              <EmptyState
                icon={Truck}
                title={t("No deliveries here")}
                message={t("Open an order and press \"Ready · make delivery link\" to send a parcel with a driver.")}
              />
            ) : (
              <div className="data-table-wrap">
                <table className="data-table clickable">
                  <thead>
                    <tr>
                      <th>{t("Order")}</th>
                      {isAdmin ? <th>{t("Store")}</th> : null}
                      <th>{t("Customer")}</th>
                      <th>{t("Driver")}</th>
                      <th>{t("Step")}</th>
                      <th>{t("Expected")}</th>
                      <th>{t("Updated")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((s) => (
                      <tr key={s.id} onClick={() => setOpenId(s.id)} style={{ cursor: 'pointer' }}>
                        <td className="font-bold nowrap">#{s.orderRef}{s.isGift ? ' 🎁' : ''}</td>
                        {isAdmin ? <td className="truncate">{s.storeName}</td> : null}
                        <td className="truncate" dir="auto">{s.customerName || '—'}</td>
                        <td className="truncate small-text">{[s.driverName, s.companyName].filter(Boolean).join(' · ') || '—'}</td>
                        <td>
                          <div className="row gap-xs wrap">
                            <span className={`pill ${deliveryTone(s)}`}>{deliveryLabel(s.status)}</span>
                            {s.late ? <span className="pill danger">{t("Late")}</span> : null}
                            {s.live ? <MapPin size={14} className="text-brand" aria-label={t("Sharing location")} /> : null}
                          </div>
                        </td>
                        <td className="nowrap small-text">{s.status === 'delivered' ? '—' : formatEta(s.etaFrom, s.etaTo) || '—'}</td>
                        <td className="nowrap muted xs"><Clock size={12} /> {relativeTime(s.updatedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
      </div>

      {isAdmin && live.length ? (
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("Live")}</p>
              <h3>{t("Drivers sharing their location")}</h3>
            </div>
          </div>
          <Suspense fallback={null}>
          <LiveMap
            height={340}
            onPick={setOpenId}
            points={live.map((s) => ({
              id: s.id, lat: s.live.lat, lng: s.live.lng, tone: s.late ? 'danger' : 'brand',
              label: `#${s.orderRef} · ${s.driverName || s.companyName || t("Driver")}`,
            }))}
          />
          </Suspense>
        </div>
      ) : null}

      {isAdmin ? <CompaniesManager embedded /> : null}

      {opened ? (
        <Modal
          open
          size="wide"
          title={t("Order #{0}", { 0: opened.orderRef })}
          subtitle={[opened.storeName, opened.customerName, opened.address].filter(Boolean).join(' · ')}
          onClose={() => setOpenId(null)}
          footer={<button type="button" className="btn primary" onClick={() => setOpenId(null)}>{t("Done")}</button>}
        >
          <ShipmentCard s={opened} isAdmin={isAdmin} storeName={opened.storeName} />
        </Modal>
      ) : null}
    </div>
  );
}
