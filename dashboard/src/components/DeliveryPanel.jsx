import { lazy, Suspense, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Camera, Copy, History, Link2, MapPin, MessageCircle, Phone, Printer, RefreshCw, Truck, Unlink } from 'lucide-react';
import { useApiClient, errorMessage } from '../lib/api.js';
import { useToast } from '../context/toast-context.js';
import { Modal, ConfirmDialog } from './Modal.jsx';
import { Switch } from './ProductEditor.jsx';
import { formatDateTime, relativeTime } from '../lib/formatters.jsx';
import { telHref } from '../lib/validation.js';
import { deliveryLabel, deliveryTone, formatEta, printSlip, REASONS, reasonLabel, STORE_STEPS, whatsappLink } from '../lib/delivery.js';
import { t } from '../i18n/index.js';

// The map (Leaflet) loads only when a driver shares their location.
const LiveMap = lazy(() => import('./LiveMap.jsx').then((m) => ({ default: m.LiveMap })));

const byRoleLabel = (r) => ({ driver: t("Driver"), vendor: t("Store"), admin: t("Admin"), customer: t("Customer") }[r] || '');

/** The order's parcels for this viewer (store: its own; admin: every store's). */
function useOrderShipments(orderId) {
  const api = useApiClient();
  return useQuery({
    queryKey: ['shipments', api.base, 'order', orderId],
    queryFn: () => api.get(`/shipments?status=all&orderId=${encodeURIComponent(orderId)}`).then((d) => d.shipments || []),
    refetchInterval: 30000,
  });
}

/**
 * Delivery inside an order: per store, "Send with a driver" (makes the
 * driver's link) or the parcel's link, step, driver, time, live map and photos.
 */
export function DeliveryPanel({ order, isAdmin, storeName }) {
  const q = useOrderShipments(order.id);
  const stores = (order.stores || []).filter((s) => s.mode !== 'pickup');
  if (!stores.length || q.isLoading) return null;
  const paid = order.payment_status === 'paid';
  const cancelled = order.status === 'cancelled';
  const list = q.data || [];
  return (
    <div className="card subtle">
      <p className="eyebrow row gap-xs"><Truck size={13} /> {t("Delivery")}</p>
      <div className="stack gap-md mt-sm">
        {stores.map((st) => {
          const mine = isAdmin ? list.filter((s) => s.vendorId === st.vendorId) : list;
          const active = mine.find((s) => s.status !== 'cancelled');
          const name = isAdmin ? st.name : storeName;
          return (
            <div key={st.vendorId} className="stack gap-sm">
              {isAdmin && stores.length > 1 ? <strong className="small-text">{st.name}</strong> : null}
              {active
                ? <ShipmentCard s={active} isAdmin={isAdmin} storeName={name} orderId={order.id} />
                : <NoShipment orderId={order.id} vendorId={st.vendorId} isAdmin={isAdmin} paid={paid} cancelled={cancelled} stopped={mine.length > 0} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function NoShipment({ orderId, vendorId, isAdmin, paid, cancelled, stopped }) {
  const [open, setOpen] = useState(false);
  if (cancelled) return null;
  return (
    <div className="row gap-sm wrap" style={{ justifyContent: 'space-between' }}>
      <span className="muted small-text">
        {!paid ? t("You can send it once the customer has paid.")
          : stopped ? t("The last delivery was stopped. Make a new link to send it again.")
            : t("When the parcel is ready, give it to a driver with a delivery link.")}
      </span>
      {paid ? (
        <button type="button" className="btn brand" onClick={() => setOpen(true)}>
          <Link2 size={15} /> {t("Ready · make delivery link")}
        </button>
      ) : null}
      {open ? <CreateLinkDialog orderId={orderId} vendorId={vendorId} isAdmin={isAdmin} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

/** Pick who takes the parcel, then make the link. */
function CreateLinkDialog({ orderId, vendorId, isAdmin, onClose }) {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const companies = useQuery({
    queryKey: ['delivery-companies', api.base],
    queryFn: () => api.get('/delivery-companies'),
  });
  const [who, setWho] = useState(null); // company id | 'own' | 'other'
  const [other, setOther] = useState('');
  const [driverName, setDriverName] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [needCode, setNeedCode] = useState(null);
  const codeOn = needCode ?? Boolean(companies.data?.needCodeDefault);
  const list = companies.data?.companies || [];
  const pick = who ?? (list[0]?.id || 'own');

  const create = useMutation({
    mutationFn: () => api.post('/shipments', {
      orderId,
      vendorId: isAdmin ? vendorId : undefined,
      companyId: pick !== 'own' && pick !== 'other' ? pick : undefined,
      companyName: pick === 'other' ? other.trim() : undefined,
      own: pick === 'own' ? true : undefined,
      driverName: driverName.trim() || undefined,
      driverPhone: driverPhone.trim() || undefined,
      needCode: codeOn,
    }),
    onSuccess: async (d) => {
      qc.invalidateQueries({ queryKey: ['shipments'] });
      qc.invalidateQueries({ queryKey: ['order-full'] });
      qc.invalidateQueries({ queryKey: ['orders'] });
      try {
        await navigator.clipboard.writeText(d.shipment.link);
        notify({ type: 'success', message: t("Link made and copied. Send it to the driver.") });
      } catch {
        notify({ type: 'success', message: t("Link made. Copy it and send it to the driver.") });
      }
      onClose();
    },
    onError: (e) => notify({ type: 'error', message: errorMessage(e) }),
  });

  const option = (value, title, help) => (
    <label key={value} className={`choice-row${pick === value ? ' on' : ''}`}>
      <input type="radio" name="dl-who" checked={pick === value} onChange={() => setWho(value)} />
      <span>
        <strong>{title}</strong>
        {help ? <span className="muted xs" style={{ display: 'block' }}>{help}</span> : null}
      </span>
    </label>
  );

  return (
    <Modal
      open
      size="narrow"
      title={t("Send with a driver")}
      subtitle={t("We make a private link for the driver. No app or account needed.")}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>{t("Cancel")}</button>
          <button type="button" className="btn brand" disabled={create.isPending || (pick === 'other' && !other.trim())} onClick={() => create.mutate()}>
            {create.isPending ? <span className="spinner" /> : <Link2 size={15} />} {t("Make link")}
          </button>
        </>
      )}
    >
      <div className="label">
        {t("Who takes the parcel?")}
        <div className="stack gap-xs">
          {list.map((c) => option(c.id, c.name, c.shared ? t("Shared by Lavish Look") : c.phone))}
          {option('own', t("Our own driver"))}
          {option('other', t("Another company"))}
        </div>
        {pick === 'other' ? <input className="input mt-xs" placeholder={t("Company name")} value={other} maxLength={60} onChange={(e) => setOther(e.target.value)} /> : null}
      </div>
      <div className="form two">
        <label className="label">
          {t("Driver name (optional)")}
          <input className="input" value={driverName} maxLength={60} onChange={(e) => setDriverName(e.target.value)} />
        </label>
        <label className="label">
          {t("Driver phone (optional)")}
          <input className="input" dir="ltr" inputMode="tel" value={driverPhone} maxLength={20} onChange={(e) => setDriverPhone(e.target.value)} />
        </label>
      </div>
      <p className="muted xs">{t("The driver can also write their own name and phone on the link.")}</p>
      <Switch
        checked={codeOn}
        onChange={setNeedCode}
        title={t("Ask for a delivery code")}
        help={t("The customer gets a 4-digit code in the app and tells it to the driver at the door.")}
      />
    </Modal>
  );
}

export function ShipmentCard({ s, isAdmin, storeName }) {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const [confirm, setConfirm] = useState(null); // 'link' | 'stop-link' | 'cancel'
  const [stepOpen, setStepOpen] = useState(false);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['shipments'] });
    qc.invalidateQueries({ queryKey: ['order-full'] });
    qc.invalidateQueries({ queryKey: ['orders'] });
  };
  const act = useMutation({
    mutationFn: (what) => api.post(`/shipments/${s.id}/${what}`, {}),
    onSuccess: (_d, what) => {
      refresh();
      setConfirm(null);
      notify({ type: 'success', message: what === 'link' ? t("New link made. The old link no longer works.") : what === 'stop-link' ? t("Link stopped.") : t("Delivery stopped.") });
    },
    onError: (e) => notify({ type: 'error', message: errorMessage(e) }),
  });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(s.link);
      notify({ type: 'success', message: t("Link copied") });
    } catch {
      notify({ type: 'error', message: t("Could not copy. Select the link and copy it.") });
    }
  };
  const open = !['delivered', 'returned', 'cancelled'].includes(s.status);
  const eta = formatEta(s.etaFrom, s.etaTo);

  return (
    <div className="delivery-card">
      <div className="row gap-sm wrap">
        <span className={`pill ${deliveryTone(s)}`}>{deliveryLabel(s.status)}</span>
        {s.late ? <span className="pill danger">{t("Late")}</span> : null}
        {s.live ? <span className="pill success dot">{t("Sharing location")}</span> : null}
        {s.needCode ? <span className="pill subtle">{t("Delivery code")}{isAdmin && s.code ? ` ${s.code}` : ''}</span> : null}
        <span className="muted xs" style={{ marginInlineStart: 'auto' }}>{t("Updated {0}", { 0: relativeTime(s.updatedAt) })}</span>
      </div>

      {s.link ? (
        <div className="stack gap-xs">
          <div className="input-group">
            <input className="input mono" dir="ltr" readOnly value={s.link} onFocus={(e) => e.target.select()} />
            <button type="button" className="btn ghost" style={{ borderRadius: 0 }} onClick={copy}><Copy size={14} /> {t("Copy")}</button>
          </div>
          <div className="row gap-xs wrap">
            <a className="btn sm" href={whatsappLink(s)} target="_blank" rel="noreferrer"><MessageCircle size={14} /> {t("Send by WhatsApp")}</a>
            <button type="button" className="btn sm" onClick={() => printSlip(s, { storeName })}><Printer size={14} /> {t("Print slip")}</button>
            {open ? <button type="button" className="btn sm" onClick={() => setConfirm('link')}><RefreshCw size={14} /> {t("New link")}</button> : null}
            <button type="button" className="btn sm" onClick={() => setConfirm('stop-link')}><Unlink size={14} /> {t("Stop link")}</button>
          </div>
        </div>
      ) : (
        <p className="muted xs">
          {s.linkEnded && s.status === 'delivered' ? t("The driver's link has ended.") : t("This parcel has no working link.")}
          {open ? <> <button type="button" className="link-btn" onClick={() => setConfirm('link')}>{t("Make a new link")}</button></> : null}
        </p>
      )}

      <div className="grid two">
        <div className="stack gap-xs small-text">
          <span className="muted xs">{t("Driver")}</span>
          <strong>{[s.driverName, s.companyName].filter(Boolean).join(' · ') || t("Not written yet")}</strong>
          {s.driverPhone ? <a className="row gap-xs" dir="ltr" href={telHref(s.driverPhone)}><Phone size={13} /> {s.driverPhone}</a> : null}
        </div>
        <div className="stack gap-xs small-text">
          <span className="muted xs">{s.status === 'delivered' ? t("Delivered") : t("Expected")}</span>
          <strong>{s.status === 'delivered' ? formatDateTime(s.deliveredAt) : eta || t("No time yet")}</strong>
          {s.receivedBy ? <span>{t("Received by {0}", { 0: s.receivedBy })}</span> : null}
          {s.status === 'failed' && s.failReason ? <span className="text-danger">{reasonLabel(s.failReason)}</span> : null}
        </div>
      </div>

      {s.customerNote ? <div className="customer-note"><b>{t("Customer's note to the driver:")}</b> <span dir="auto">{s.customerNote}</span></div> : null}

      {s.live ? (
        <div className="stack gap-xs">
          <span className="muted xs row gap-xs"><MapPin size={13} /> {t("Driver's location, {0}", { 0: relativeTime(s.live.at) })}</span>
          <Suspense fallback={null}><LiveMap height={200} points={[{ id: s.id, lat: s.live.lat, lng: s.live.lng, label: s.driverName || t("Driver") }]} /></Suspense>
        </div>
      ) : null}

      {s.photos?.length ? (
        <div className="stack gap-xs">
          <span className="muted xs row gap-xs"><Camera size={13} /> {t("Delivery photos")}</span>
          <div className="row gap-xs wrap">
            {s.photos.map((p) => <a key={p} href={p} target="_blank" rel="noreferrer"><img className="delivery-photo" src={p} alt="" /></a>)}
          </div>
        </div>
      ) : null}

      {s.history?.length ? (
        <details className="delivery-history">
          <summary className="muted xs row gap-xs"><History size={13} /> {t("History ({0})", { 0: s.history.length })}</summary>
          <ol className="timeline mt-xs">
            {s.history.map((e, i) => (
              <li key={`${e.at}-${i}`} className={e.status === 'failed' || e.status === 'cancelled' ? 'danger' : ''}>
                <strong>{deliveryLabel(e.status)}{e.by ? ` · ${[byRoleLabel(e.by), e.byName].filter(Boolean).join(' ')}` : ''}</strong>
                {e.note ? <span className="small-text">{e.note}</span> : null}
                <span className="muted xs">{formatDateTime(e.at)}</span>
              </li>
            ))}
          </ol>
        </details>
      ) : null}

      <div className="row gap-xs wrap">
        <button type="button" className="btn sm" onClick={() => setStepOpen(true)}>{t("Update the step myself")}</button>
        {s.status !== 'delivered' ? <button type="button" className="btn sm danger" onClick={() => setConfirm('cancel')}><Ban size={14} /> {t("Stop delivery")}</button> : null}
      </div>

      {stepOpen ? <StepDialog s={s} onClose={() => setStepOpen(false)} onDone={refresh} /> : null}
      <ConfirmDialog
        open={!!confirm}
        title={confirm === 'link' ? t("Make a new link?") : confirm === 'stop-link' ? t("Stop this link?") : t("Stop this delivery?")}
        message={confirm === 'link'
          ? t("The old link stops working at once. Send the new one to the driver.")
          : confirm === 'stop-link'
            ? t("The driver can no longer open the page. You can make a new link later.")
            : t("The link stops and the parcel goes back to Preparing. You can make a new delivery later.")}
        confirmLabel={confirm === 'link' ? t("Make new link") : confirm === 'stop-link' ? t("Stop link") : t("Stop delivery")}
        danger={confirm !== 'link'}
        busy={act.isPending}
        onConfirm={() => act.mutate(confirm)}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}

/** For a store whose driver doesn't use the link: set the step by hand. */
function StepDialog({ s, onClose, onDone }) {
  const api = useApiClient();
  const { notify } = useToast();
  const [step, setStep] = useState(s.status === 'ready' ? 'picked_up' : s.status);
  const [reason, setReason] = useState('no_answer');
  const [receivedBy, setReceivedBy] = useState('');
  const save = useMutation({
    mutationFn: () => api.patch(`/shipments/${s.id}`, {
      status: step,
      reason: step === 'failed' ? reason : undefined,
      receivedBy: step === 'delivered' ? receivedBy.trim() || undefined : undefined,
    }),
    onSuccess: () => {
      onDone();
      notify({ type: 'success', message: t("Step saved. The customer was told.") });
      onClose();
    },
    onError: (e) => notify({ type: 'error', message: errorMessage(e) }),
  });
  return (
    <Modal
      open
      size="narrow"
      title={t("Update the step")}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>{t("Cancel")}</button>
          <button type="button" className="btn brand" disabled={save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? <span className="spinner" /> : null} {t("Save")}
          </button>
        </>
      )}
    >
      <label className="label">
        {t("Step")}
        <select className="input" value={step} onChange={(e) => setStep(e.target.value)}>
          {STORE_STEPS.map((x) => <option key={x} value={x}>{deliveryLabel(x)}</option>)}
        </select>
      </label>
      {step === 'failed' ? (
        <label className="label">
          {t("Why?")}
          <select className="input" value={reason} onChange={(e) => setReason(e.target.value)}>
            {REASONS.map((r) => <option key={r} value={r}>{reasonLabel(r)}</option>)}
          </select>
        </label>
      ) : null}
      {step === 'delivered' ? (
        <label className="label">
          {t("Received by (optional)")}
          <input className="input" value={receivedBy} maxLength={60} onChange={(e) => setReceivedBy(e.target.value)} />
        </label>
      ) : null}
      <p className="muted xs">{t("The customer gets a notification for each step.")}</p>
    </Modal>
  );
}
