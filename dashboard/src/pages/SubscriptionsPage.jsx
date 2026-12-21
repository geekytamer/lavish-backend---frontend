// 1.35.0 (owner, 2026-12-17): every store's package, its app features and the
// Lavish services it has. The store pays first (card, in its "My
// subscription"); the admin then turns it on here. Money received another way
// (bank transfer, cash) can be recorded by hand.
// 1.41.0 (owner, 2026-12-21): a "Payments" list (every store payment, what it
// is for, its status), each store's own fees (commission, package price,
// service prices, until a date) and free time on a package.
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeDollarSign, CalendarPlus, Check, Crown, Gift, Percent, Receipt, Save, Store, X } from 'lucide-react';
import { useApiClient } from '../lib/api.js';
import { useToast } from '../context/toast-context.js';
import { Switch } from '../components/ProductEditor.jsx';
import { Segmented } from '../components/Segmented.jsx';
import { ConfirmDialog, Modal } from '../components/Modal.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/States.jsx';
import { FEATURE_INFO, planFeatures } from '../lib/plans.js';
import {
  EXTRA_FEATURES, METHOD_LABEL, SERVICE_INFO, STATUS_HELP, STATUS_PILL, LATE_PILL, isEndingSoon, itemLabel, pctText, priceText,
} from '../lib/subscriptions.js';
import { formatCurrencyStr, formatDate } from '../lib/formatters.jsx';
import { t } from '../i18n/index.js';

const initials = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

export function SubscriptionsPage() {
  const api = useApiClient();
  const [filter, setFilter] = useState('all');
  const [openId, setOpenId] = useState(null);
  const query = useQuery({ queryKey: ['subscriptions', api.base], queryFn: () => api.get('/subscriptions') });

  const stores = useMemo(() => query.data?.stores || [], [query.data]);
  const waiting = stores.filter((s) => s.requests.length);
  const ending = stores.filter((s) => s.plan && isEndingSoon(s.planUntil));
  // 1.48.0: stores that did not renew (yellow, orange, red) or were stopped.
  const late = stores.filter((s) => s.late?.level || s.stopped || (s.late?.cancelled && s.late?.canStop));
  const shown = filter === 'waiting' ? waiting : filter === 'ending' ? ending : filter === 'late' ? late : stores;
  const plans = query.data?.plans || [];

  if (query.isLoading) return <div className="card"><SkeletonRows rows={6} /></div>;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;

  return (
    <div className="stack gap-lg">
      <div className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">{t("Stores")}</p>
            <h3>{t("Store subscriptions")}</h3>
            <p className="muted small-text">{t("Each store's package and the Lavish services it has. Stores pay by card in their dashboard; turn things on after they have paid.")}</p>
          </div>
          <Link to="/prices" className="btn small"><BadgeDollarSign size={15} /> {t("Prices")}</Link>
        </div>
        <Segmented
          ariaLabel={t("Show")}
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: t("All {0}", { 0: stores.length }) },
            { value: 'waiting', label: t("Asked or paid {0}", { 0: waiting.length }) },
            { value: 'ending', label: t("Ends this month {0}", { 0: ending.length }) },
            { value: 'late', label: t("Late or stopped {0}", { 0: late.length }) },
            { value: 'payments', label: t("Payments") },
          ]}
        />
      </div>

      {filter === 'payments' ? <PaymentsList plans={plans} onOpenStore={setOpenId} /> : (
      <div className="card">
        {shown.length === 0 ? (
          <EmptyState icon={Store} title={t("No stores here")} compact />
        ) : (
          <div className="sub-list">
            {shown.map((s) => {
              const req = s.requests[0];
              return (
                <button type="button" key={s.vendorId} className="sub-row" onClick={() => setOpenId(s.vendorId)}>
                  {s.logoUrl ? <img className="sub-ava" src={s.logoUrl} alt="" /> : <span className="sub-ava">{initials(s.name)}</span>}
                  <span className="sub-main">
                    <b>{s.name}</b>
                    <span className="muted xs">
                      {req
                        ? t("Asked for {0} · {1}", { 0: itemLabel(req.kind, req.item, plans), 1: req.kind === 'service' ? t("per order") : formatCurrencyStr(req.amount) })
                        : s.plan
                          ? `${itemLabel('plan', s.plan, plans)}${s.planUntil ? ` · ${t("until {0}", { 0: formatDate(s.planUntil) })}` : ''}`
                          : t("No package")}
                    </span>
                  </span>
                  <span className="sub-tags">
                    <span className={`pill ${s.ownFees ? 'amber' : 'subtle'}`} title={s.ownFees ? t("This store has its own fees") : t("Commission on each sale")}>
                      <Percent size={12} /> {pctText(s.commissionRate)}{s.ownFees ? ` · ${t("Own fees")}` : ''}
                    </span>
                    {SERVICE_INFO.filter((x) => s.services[x.key]).map((x) => (
                      <span key={x.key} className="pill brand"><x.icon size={12} /> {x.key === 'delivery' ? t("Delivery") : t("Packing")}</span>
                    ))}
                    {s.offer?.active ? (
                      <span className="pill" style={{ background: 'var(--brand-soft)', color: 'var(--brand-ink)' }} title={t("New store offer")}>
                        <Gift size={12} /> {s.offer.until ? t("Offer until {0}", { 0: formatDate(s.offer.until) }) : t("Launch offer")}
                      </span>
                    ) : null}
                    {s.stopped ? <span className="pill subtle">{t("Stopped")}</span>
                      : s.late?.level ? (
                        <span className={`pill ${LATE_PILL[s.late.level]}`}>
                          {s.late.daysLate === 1 ? t("Late 1 day") : t("Late {0} days", { 0: s.late.daysLate })}{s.late.canStop ? ` · ${t("can stop")}` : ''}
                        </span>
                      ) : s.expired ? <span className="pill danger">{t("Ended")}</span> : null}
                    {/* 1.53.0: renews from a saved card, or the store cancelled. */}
                    {s.cancelAtEnd ? <span className="pill subtle">{t("Cancelled by store")}</span>
                      : s.autoRenew ? <span className="pill success">{t("Auto-renew")}</span> : null}
                    {req ? <span className={`pill ${STATUS_PILL[req.status][0]}`}>{STATUS_PILL[req.status][1]}</span> : null}
                  </span>
                  <span className="btn small">{t("Manage")}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
      )}

      {openId ? <ManageStore vendorId={openId} plans={plans} onClose={() => setOpenId(null)} /> : null}
    </div>
  );
}

function ManageStore({ vendorId, plans, onClose }) {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const key = ['subscription', api.base, vendorId];
  const query = useQuery({ queryKey: key, queryFn: () => api.get(`/subscriptions/${encodeURIComponent(vendorId)}`) });
  const [draft, setDraft] = useState(null);
  const [loadedFrom, setLoadedFrom] = useState(null);
  const [recording, setRecording] = useState(false);
  const [extending, setExtending] = useState(false);
  const [stopping, setStopping] = useState(false);
  if (query.data && loadedFrom !== query.data) {
    setLoadedFrom(query.data);
    const own = query.data.fees?.own || {};
    const str = (n) => (n == null ? '' : String(n));
    setDraft({
      plan: query.data.plan || '',
      planUntil: query.data.planUntil || '',
      features: { ...query.data.features },
      services: { ...query.data.services },
      fees: {
        commissionRate: str(own.commissionRate),
        planPrice: str(own.planPrice),
        services: Object.fromEntries(SERVICE_INFO.map((x) => [x.key, str(own.services?.[x.key])])),
        until: own.until || '',
        note: own.note || '',
      },
    });
  }

  const refresh = (data) => {
    if (data) qc.setQueryData(key, data);
    qc.invalidateQueries({ queryKey: ['subscriptions'] });
    qc.invalidateQueries({ queryKey: ['vendors'] });
    qc.invalidateQueries({ queryKey: ['store-payments'] });
  };
  const onError = (err) => notify({ type: 'error', message: err?.data?.error || err.message });

  const save = useMutation({
    mutationFn: () => api.put(`/subscriptions/${encodeURIComponent(vendorId)}`, draft),
    onSuccess: (data) => { refresh(data); notify({ type: 'success', message: t("Saved. The store has its new package and services now.") }); },
    onError,
  });
  const apply = useMutation({
    mutationFn: (id) => api.post(`/subscriptions/payments/${id}/apply`),
    onSuccess: (data) => { refresh(data.subscription); notify({ type: 'success', message: t("Turned on. The store has been told.") }); },
    onError,
  });
  const cancel = useMutation({
    mutationFn: (id) => api.post(`/subscriptions/payments/${id}/cancel`),
    onSuccess: (data) => refresh(data.subscription),
    onError,
  });
  // 1.48.0: stop a store that did not renew, or turn it on again. Never automatic.
  const stopOrStart = useMutation({
    mutationFn: (action) => api.post(`/subscriptions/${encodeURIComponent(vendorId)}/${action}`),
    onSuccess: (res, action) => {
      setStopping(false);
      refresh(res.subscription);
      notify({ type: 'success', message: action === 'stop' ? t("Stopped. The store is hidden in the app and has been told.") : t("The store is open again and has been told.") });
    },
    onError,
  });

  const data = query.data;
  const base = draft ? planFeatures(plans, draft.plan) : {};
  const choosePlan = (plan) => setDraft((d) => ({ ...d, plan, features: { ...planFeatures(plans, plan) } }));
  const open = (data?.payments || []).filter((p) => p.status === 'pending' || p.status === 'paid');
  const history = (data?.payments || []).filter((p) => p.status === 'applied');

  return (
    <>
    <Modal
      open
      size="wide"
      title={data?.name || t("Store")}
      subtitle={t("Manage subscription")}
      onClose={onClose}
      footer={draft ? (
        <>
          <button type="button" className="btn" disabled={!data?.plan} title={data?.plan ? undefined : t("Give the store a package first")} onClick={() => setExtending(true)}>
            <CalendarPlus size={15} /> {t("Give free time")}
          </button>
          <button type="button" className="btn" onClick={() => setRecording(true)}>{t("Record a payment")}</button>
          <button type="button" className="btn brand" disabled={save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? <span className="spinner" /> : <Save size={15} />} {t("Save")}
          </button>
        </>
      ) : null}
    >
      {query.isLoading || !draft ? <SkeletonRows rows={6} /> : query.isError ? <ErrorState error={query.error} compact /> : (
        <div className="stack gap-lg">
          {data.renewal && data.plan && !data.stopped && !data.late?.level && !(data.late?.cancelled && data.late?.canStop) ? (
            <p className="muted xs" style={{ margin: 0 }}>
              {data.renewal.cancelAtEnd
                ? t("The store cancelled. Its package will not renew after {0}.", { 0: data.planUntil ? formatDate(data.planUntil) : '' })
                : data.renewal.autoRenew
                  ? t("Renews by itself from the store's saved card ({0}).", { 0: data.renewal.card?.label || '' })
                  : t("No saved card. The store pays each time.")}
            </p>
          ) : null}
          {data.stopped || data.late?.level || (data.late?.cancelled && data.late?.canStop) ? (
            <div className={`renew-banner ${data.stopped ? 'stopped' : data.late.level || 'soon'}`}>
              <span className="sub-main">
                <b>{data.stopped ? t("This store is stopped. It is hidden in the app.")
                  : data.late.level ? t("The package ended {0} days ago.", { 0: data.late.daysLate })
                    : t("The store cancelled and its package ended {0} days ago.", { 0: data.late.daysLate })}</b>
                <span>{data.stopped
                  ? t("When it pays, turning its package on opens it again. Or open it now.")
                  : data.late.canStop ? t("You can stop the store now. It will be hidden in the app until it pays.") : t("The store can still sell. Stop shows when it is very late.")}</span>
              </span>
              {data.stopped ? (
                <button type="button" className="btn small" disabled={stopOrStart.isPending} onClick={() => stopOrStart.mutate('restart')}>{t("Turn on again")}</button>
              ) : data.late.canStop ? (
                <button type="button" className="btn small danger" onClick={() => setStopping(true)}>{t("Stop subscription")}</button>
              ) : null}
            </div>
          ) : null}

          {open.length ? (
            <div className="sub-box">
              <p className="eyebrow">{t("Asked for")}</p>
              {open.map((p) => (
                <div key={p.id} className="sub-line">
                  <span className="sub-main">
                    <b>{itemLabel(p.kind, p.item, plans)}</b>
                    <span className="muted xs">
                      {p.kind === 'service' ? t("Per order, from weekly payment") : `${formatCurrencyStr(p.amount)}${p.kind === 'plan' ? ` · ${t("{0} month(s)", { 0: p.months })}` : ''}`}
                      {p.paidAt ? ` · ${t("paid {0}", { 0: formatDate(p.paidAt) })}` : ''}
                    </span>
                  </span>
                  <span className={`pill ${STATUS_PILL[p.status][0]}`}>{STATUS_PILL[p.status][1]}</span>
                  {p.status === 'paid' ? (
                    <button type="button" className="btn small brand" disabled={apply.isPending} onClick={() => apply.mutate(p.id)}><Check size={14} /> {t("Turn on")}</button>
                  ) : null}
                  <button type="button" className="btn small ghost" title={t("Cancel")} disabled={cancel.isPending} onClick={() => cancel.mutate(p.id)}><X size={14} /></button>
                </div>
              ))}
            </div>
          ) : null}

          <div className="stack gap-sm">
            <p className="eyebrow">{t("Package")}</p>
            <Segmented
              ariaLabel={t("Package")}
              value={draft.plan}
              onChange={choosePlan}
              options={[{ value: '', label: t("No package") }, ...plans.map((p) => ({ value: p.id, label: `${p.name} · ${formatCurrencyStr(data.prices.plans[p.id] || 0)}` }))]}
            />
            <label className="label" style={{ maxWidth: 260 }}>
              {t("Paid until")}
              <input className="input" type="date" value={draft.planUntil || ''} onChange={(e) => setDraft((d) => ({ ...d, planUntil: e.target.value }))} />
              <span className="field-hint">{t("Empty = no end date")}</span>
            </label>
          </div>

          <div className="stack gap-sm">
            <p className="eyebrow">{t("App features")}</p>
            <div className="plan-feature-list">
              {FEATURE_INFO.map((f) => (
                <Switch
                  key={f.key}
                  checked={!!draft.features[f.key]}
                  onChange={(on) => setDraft((d) => ({ ...d, features: { ...d.features, [f.key]: on } }))}
                  title={f.label}
                  help={!!draft.features[f.key] !== !!base[f.key] ? t("This store only (not in its package)") : null}
                />
              ))}
            </div>
          </div>

          <div className="stack gap-sm">
            <p className="eyebrow">{t("Lavish services")}</p>
            <div className="plan-feature-list">
              {SERVICE_INFO.map((s) => (
                <Switch
                  key={s.key}
                  checked={!!draft.services[s.key]}
                  onChange={(on) => setDraft((d) => ({ ...d, services: { ...d.services, [s.key]: on } }))}
                  title={s.label}
                  help={`${s.help} ${priceText(data.prices.services[s.key] || 0, 'service')}, ${t("taken from the store's weekly payment.")}`}
                />
              ))}
            </div>
          </div>

          <StoreFeesEditor data={data} draft={draft} setDraft={setDraft} plans={plans} />

          <div className="stack gap-sm">
            <p className="eyebrow">{t("Payments from this store")}</p>
            {history.length === 0 ? <p className="muted small-text">{t("No payments yet.")}</p> : history.map((p) => (
              <div key={p.id} className="sub-line">
                <span className="sub-main">
                  <b>{itemLabel(p.kind, p.item, plans)}</b>
                  <span className="muted xs">
                    {formatDate(p.appliedAt || p.paidAt)} · {METHOD_LABEL[p.method] || p.method}{p.reference ? ` · ${p.reference}` : ''}
                    {p.coversUntil ? ` · ${t("until {0}", { 0: formatDate(p.coversUntil) })}` : ''}{p.note ? ` · ${p.note}` : ''}
                  </span>
                </span>
                <b>{p.kind === 'service' ? t("per order") : p.method === 'gift' ? t("Free") : formatCurrencyStr(p.amount)}</b>
              </div>
            ))}
          </div>
        </div>
      )}
    </Modal>
      <ConfirmDialog
        open={stopping}
        danger
        title={t("Stop {0}?", { 0: data?.name || t("this store") })}
        message={t("The store and its products will be hidden in the app until it pays and you turn its package on again. The store can still sign in and pay.")}
        confirmLabel={t("Stop subscription")}
        busy={stopOrStart.isPending}
        onConfirm={() => stopOrStart.mutate('stop')}
        onCancel={() => setStopping(false)}
      />
      {extending && data ? (
        <GiveFreeTime
          vendorId={vendorId}
          data={data}
          plans={plans}
          onClose={() => setExtending(false)}
          onDone={(sub) => { refresh(sub); setExtending(false); }}
        />
      ) : null}
      {recording && data ? (
        <RecordPayment
          vendorId={vendorId}
          plans={plans}
          prices={data.prices}
          onClose={() => setRecording(false)}
          onDone={(sub) => { refresh(sub); setRecording(false); }}
        />
      ) : null}
    </>
  );
}

function RecordPayment({ vendorId, plans, prices, onClose, onDone }) {
  const api = useApiClient();
  const { notify } = useToast();
  const [form, setForm] = useState({ kind: 'plan', item: plans[0]?.id || 'basic', months: 1, amount: '', reference: '', apply: true });
  const items = form.kind === 'plan'
    ? plans.map((p) => ({ value: p.id, label: p.name }))
    : form.kind === 'service'
      ? SERVICE_INFO.map((s) => ({ value: s.key, label: s.label }))
      : EXTRA_FEATURES.map((k) => ({ value: k, label: itemLabel('feature', k) }));
  const unit = form.kind === 'plan' ? prices.plans[form.item] : form.kind === 'feature' ? prices.extras[form.item] : 0;
  const suggested = form.kind === 'service' ? 0 : (unit || 0) * (Number(form.months) || 1);
  const save = useMutation({
    mutationFn: () => api.post(`/subscriptions/${encodeURIComponent(vendorId)}/payments`, {
      ...form, amount: form.amount === '' ? suggested : form.amount,
    }),
    onSuccess: (data) => { notify({ type: 'success', message: form.apply ? t("Payment recorded and turned on.") : t("Payment recorded.") }); onDone(data.subscription); },
    onError: (err) => notify({ type: 'error', message: err?.data?.error || err.message }),
  });
  const setKind = (kind) => setForm((f) => ({ ...f, kind, item: kind === 'plan' ? plans[0]?.id : kind === 'service' ? 'delivery' : EXTRA_FEATURES[0] }));
  return (
    <Modal
      open
      title={t("Record a payment")}
      subtitle={t("Money the store paid another way, for example a bank transfer.")}
      onClose={onClose}
      footer={<button type="button" className="btn brand" disabled={save.isPending} onClick={() => save.mutate()}><Crown size={15} /> {t("Save payment")}</button>}
    >
      <div className="form">
        <Segmented
          ariaLabel={t("For")}
          value={form.kind}
          onChange={setKind}
          options={[{ value: 'plan', label: t("Package") }, { value: 'feature', label: t("One feature") }, { value: 'service', label: t("Lavish service") }]}
        />
        <label className="label">
          {t("What")}
          <select className="input" value={form.item} onChange={(e) => setForm((f) => ({ ...f, item: e.target.value }))}>
            {items.map((i) => <option key={i.value} value={i.value}>{i.label}</option>)}
          </select>
        </label>
        {form.kind !== 'service' ? (
          <div className="form two">
            <label className="label">
              {t("Months")}
              <input className="input" type="number" min="1" max="12" value={form.months} onChange={(e) => setForm((f) => ({ ...f, months: e.target.value }))} />
            </label>
            <label className="label">
              {t("Amount (OMR)")}
              <input className="input" type="number" min="0" step="0.001" placeholder={suggested.toFixed(3)} value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} />
            </label>
          </div>
        ) : <p className="muted small-text">{t("Lavish services are paid per order from the store's weekly payment.")}</p>}
        <label className="label">
          {t("Reference (optional)")}
          <input className="input" maxLength={80} placeholder={t("Bank transfer number")} value={form.reference} onChange={(e) => setForm((f) => ({ ...f, reference: e.target.value }))} />
        </label>
        <Switch checked={form.apply} onChange={(apply) => setForm((f) => ({ ...f, apply }))} title={t("Turn it on now")} />
      </div>
    </Modal>
  );
}

// 1.41.0: what Lavish takes from this store. Empty = the normal fee of its
// package (shown greyed in the box). Own fees can end on a date.
function StoreFeesEditor({ data, draft, setDraft, plans }) {
  const f = data.fees;
  const fees = draft.fees;
  const set = (patch) => setDraft((d) => ({ ...d, fees: { ...d.fees, ...patch } }));
  const planRate = (() => {
    const pid = draft.plan;
    const own = pid ? data.prices.commission?.[pid] : null;
    return own == null ? f.defaultRate : own;
  })();
  const planPrice = draft.plan ? data.prices.plans[draft.plan] || 0 : null;
  const planLabel = draft.plan ? itemLabel('plan', draft.plan, plans) : t("No package");
  return (
    <div className="sub-box stack gap-sm">
      <div className="row gap-sm" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <p className="eyebrow">{t("What Lavish takes from this store")}</p>
        {f.own.active ? <span className="pill amber">{t("Own fees")}{f.own.until ? ` · ${t("until {0}", { 0: formatDate(f.own.until) })}` : ''}</span> : null}
        {f.own.expired ? <span className="pill subtle">{t("Own fees ended {0}", { 0: formatDate(f.own.until) })}</span> : null}
      </div>
      <p className="muted xs">{t("Empty = the normal fee of {0}. Type a number to give this store its own fee.", { 0: planLabel })}</p>
      <div className="form two">
        <label className="label">
          {t("Commission on each sale (%)")}
          <input className="input" type="number" min="0" max="100" step="0.1" placeholder={String(planRate)} value={fees.commissionRate} onChange={(e) => set({ commissionRate: e.target.value })} />
          <span className="field-hint">{t("Normal: {0}", { 0: pctText(planRate) })}</span>
        </label>
        <label className="label">
          {t("Package price a month (OMR)")}
          <input className="input" type="number" min="0" step="0.001" disabled={!draft.plan} placeholder={planPrice == null ? '' : planPrice.toFixed(3)} value={fees.planPrice} onChange={(e) => set({ planPrice: e.target.value })} />
          <span className="field-hint">{draft.plan ? t("Normal: {0}", { 0: formatCurrencyStr(planPrice) }) : t("Give the store a package first")}</span>
        </label>
        {SERVICE_INFO.map((x) => (
          <label key={x.key} className="label">
            {t("{0}, per order (OMR)", { 0: x.label })}
            <input
              className="input" type="number" min="0" step="0.001"
              placeholder={(data.prices.services[x.key] || 0).toFixed(3)}
              value={fees.services[x.key]}
              onChange={(e) => set({ services: { ...fees.services, [x.key]: e.target.value } })}
            />
            <span className="field-hint">{t("Normal: {0}", { 0: formatCurrencyStr(data.prices.services[x.key] || 0) })}</span>
          </label>
        ))}
        <label className="label">
          {t("Own fees until (optional)")}
          <input className="input" type="date" value={fees.until} onChange={(e) => set({ until: e.target.value })} />
          <span className="field-hint">{t("Last day. After it the store pays the normal fees. Empty = no end.")}</span>
        </label>
        <label className="label">
          {t("Note the store reads (optional)")}
          <input className="input" maxLength={200} placeholder={t("For example: Launch offer")} value={fees.note} onChange={(e) => set({ note: e.target.value })} />
        </label>
      </div>
      <p className="muted xs">{t("New orders use the new commission. Orders already placed keep theirs. The store gets a notification when its fees change.")}</p>
    </div>
  );
}

// 1.41.0: free time on the store's package ("extension"), kept in its payments.
function GiveFreeTime({ vendorId, data, plans, onClose, onDone }) {
  const api = useApiClient();
  const { notify } = useToast();
  const [form, setForm] = useState({ months: '1', days: '', note: '' });
  const save = useMutation({
    mutationFn: () => api.post(`/subscriptions/${encodeURIComponent(vendorId)}/extend`, form),
    onSuccess: (res) => { notify({ type: 'success', message: t("Free time given. The package now runs until {0}.", { 0: formatDate(res.until) }) }); onDone(res.subscription); },
    onError: (err) => notify({ type: 'error', message: err?.data?.error || err.message }),
  });
  const from = data.planUntil && !data.expired ? data.planUntil : null;
  return (
    <Modal
      open
      title={t("Give free time")}
      subtitle={`${itemLabel('plan', data.plan, plans)} · ${from ? t("now until {0}", { 0: formatDate(from) }) : t("counted from today")}`}
      onClose={onClose}
      footer={<button type="button" className="btn brand" disabled={save.isPending} onClick={() => save.mutate()}><CalendarPlus size={15} /> {t("Give free time")}</button>}
    >
      <div className="form">
        <div className="form two">
          <label className="label">
            {t("Months")}
            <input className="input" type="number" min="0" max="12" value={form.months} onChange={(e) => setForm((f) => ({ ...f, months: e.target.value }))} />
          </label>
          <label className="label">
            {t("Days")}
            <input className="input" type="number" min="0" max="366" placeholder="0" value={form.days} onChange={(e) => setForm((f) => ({ ...f, days: e.target.value }))} />
          </label>
        </div>
        <label className="label">
          {t("Note (optional)")}
          <input className="input" maxLength={300} placeholder={t("For example: Sorry for the wait")} value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} />
        </label>
        <p className="muted small-text">{t("The store pays nothing for it and gets a notification.")}</p>
      </div>
    </Modal>
  );
}

// 1.41.0: every store payment: who, what it is for, how much, how, status.
function PaymentsList({ plans, onOpenStore }) {
  const api = useApiClient();
  const [status, setStatus] = useState('');
  const query = useQuery({
    queryKey: ['store-payments', api.base, status],
    queryFn: () => api.get(`/subscriptions/payments${status ? `?status=${status}` : ''}`),
  });
  const counts = query.data?.counts || {};
  const list = query.data?.payments || [];
  const forWhat = (p) => {
    const name = itemLabel(p.kind, p.item, plans);
    if (p.kind === 'plan' && p.method === 'gift') return t("{0}: free time", { 0: name });
    if (p.kind === 'plan') return `${name} · ${t("{0} month(s)", { 0: p.months })}`;
    if (p.kind === 'feature') return `${name} · ${t("{0} month(s)", { 0: p.months })}`;
    return name;
  };
  return (
    <div className="card stack gap-sm">
      <div className="card-head">
        <div>
          <p className="eyebrow">{t("Payments")}</p>
          <h3>{t("Store payments")}</h3>
          <p className="muted small-text">{t("Received so far: {0}", { 0: formatCurrencyStr(query.data?.received || 0) })}</p>
        </div>
      </div>
      <Segmented
        ariaLabel={t("Status")}
        value={status}
        onChange={setStatus}
        options={[
          { value: '', label: t("All") },
          { value: 'paid', label: `${STATUS_PILL.paid[1]} ${counts.paid || 0}` },
          { value: 'pending', label: `${STATUS_PILL.pending[1]} ${counts.pending || 0}` },
          { value: 'applied', label: `${STATUS_PILL.applied[1]} ${counts.applied || 0}` },
          { value: 'cancelled', label: `${STATUS_PILL.cancelled[1]} ${counts.cancelled || 0}` },
        ]}
      />
      {status ? <p className="muted xs">{STATUS_HELP[status]}</p> : null}
      {query.isLoading ? <SkeletonRows rows={5} /> : query.isError ? <ErrorState error={query.error} compact onRetry={() => query.refetch()} /> : list.length === 0 ? (
        <EmptyState icon={Receipt} title={t("No payments here")} compact />
      ) : (
        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>{t("Date")}</th>
                <th>{t("Store")}</th>
                <th>{t("For")}</th>
                <th>{t("Amount")}</th>
                <th>{t("How")}</th>
                <th>{t("Status")}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id}>
                  <td className="nowrap">{formatDate(p.createdAt)}</td>
                  <td><button type="button" className="link-btn" onClick={() => onOpenStore(p.vendorId)}>{p.vendorName || p.vendorId}</button></td>
                  <td>
                    {forWhat(p)}
                    {p.coversUntil ? <div className="muted xs">{t("until {0}", { 0: formatDate(p.coversUntil) })}</div> : null}
                    {p.note ? <div className="muted xs">{p.note}</div> : null}
                  </td>
                  <td className="nowrap"><b>{p.kind === 'service' ? t("per order") : p.method === 'gift' ? t("Free") : formatCurrencyStr(p.amount)}</b></td>
                  <td className="muted small-text">{METHOD_LABEL[p.method] || p.method || '—'}{p.reference ? ` · ${p.reference}` : ''}</td>
                  <td><span className={`pill ${STATUS_PILL[p.status]?.[0] || 'subtle'}`} title={STATUS_HELP[p.status]}>{STATUS_PILL[p.status]?.[1] || p.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
