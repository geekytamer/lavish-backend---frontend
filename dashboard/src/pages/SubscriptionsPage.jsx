// 1.35.0 (owner, 2026-12-17): every store's package, its app features and the
// Lavish services it has. The store pays first (card, in its "My
// subscription"); the admin then turns it on here. Money received another way
// (bank transfer, cash) can be recorded by hand.
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeDollarSign, Check, Crown, Save, Store, X } from 'lucide-react';
import { useApiClient } from '../lib/api.js';
import { useToast } from '../context/toast-context.js';
import { Switch } from '../components/ProductEditor.jsx';
import { Segmented } from '../components/Segmented.jsx';
import { Modal } from '../components/Modal.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/States.jsx';
import { FEATURE_INFO, planFeatures } from '../lib/plans.js';
import {
  EXTRA_FEATURES, METHOD_LABEL, SERVICE_INFO, STATUS_PILL, isEndingSoon, itemLabel, priceText,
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
  const shown = filter === 'waiting' ? waiting : filter === 'ending' ? ending : stores;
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
          ]}
        />
      </div>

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
                    {SERVICE_INFO.filter((x) => s.services[x.key]).map((x) => (
                      <span key={x.key} className="pill brand"><x.icon size={12} /> {x.key === 'delivery' ? t("Delivery") : t("Packing")}</span>
                    ))}
                    {s.expired ? <span className="pill danger">{t("Ended")}</span> : null}
                    {req ? <span className={`pill ${STATUS_PILL[req.status][0]}`}>{STATUS_PILL[req.status][1]}</span> : null}
                  </span>
                  <span className="btn small">{t("Manage")}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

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
  if (query.data && loadedFrom !== query.data) {
    setLoadedFrom(query.data);
    setDraft({ plan: query.data.plan || '', planUntil: query.data.planUntil || '', features: { ...query.data.features }, services: { ...query.data.services } });
  }

  const refresh = (data) => {
    if (data) qc.setQueryData(key, data);
    qc.invalidateQueries({ queryKey: ['subscriptions'] });
    qc.invalidateQueries({ queryKey: ['vendors'] });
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
          <button type="button" className="btn" onClick={() => setRecording(true)}>{t("Record a payment")}</button>
          <button type="button" className="btn brand" disabled={save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? <span className="spinner" /> : <Save size={15} />} {t("Save")}
          </button>
        </>
      ) : null}
    >
      {query.isLoading || !draft ? <SkeletonRows rows={6} /> : query.isError ? <ErrorState error={query.error} compact /> : (
        <div className="stack gap-lg">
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

          <div className="stack gap-sm">
            <p className="eyebrow">{t("Payments from this store")}</p>
            {history.length === 0 ? <p className="muted small-text">{t("No payments yet.")}</p> : history.map((p) => (
              <div key={p.id} className="sub-line">
                <span className="sub-main">
                  <b>{itemLabel(p.kind, p.item, plans)}</b>
                  <span className="muted xs">{formatDate(p.appliedAt || p.paidAt)} · {METHOD_LABEL[p.method] || p.method}{p.reference ? ` · ${p.reference}` : ''}</span>
                </span>
                <b>{p.kind === 'service' ? t("per order") : formatCurrencyStr(p.amount)}</b>
              </div>
            ))}
          </div>
        </div>
      )}
    </Modal>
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
