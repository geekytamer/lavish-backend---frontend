// 1.35.0 (owner, 2026-12-17): every price Lavish charges in one place: the
// gift fee customers pay, package prices, Lavish services, single features and
// the commission. Stores pay packages and features by card before the admin
// turns them on; services are taken from their weekly payment.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Save } from 'lucide-react';
import { useApiClient } from '../lib/api.js';
import { useToast } from '../context/toast-context.js';
import { ErrorState, SkeletonRows } from '../components/States.jsx';
import { FEATURE_INFO, planName, productLimitText, usePlans } from '../lib/plans.js';
import { EXTRA_FEATURES, SERVICE_INFO } from '../lib/subscriptions.js';
import { Switch } from '../components/ProductEditor.jsx';
import { t } from '../i18n/index.js';

const asText = (n) => (n == null ? '' : String(n));
const FALLBACK_PLANS = [{ id: 'basic', name: 'Basic' }, { id: 'pro', name: 'Pro' }];

function PriceRow({ title, help, value, onChange, unit, step = '0.001', max, placeholder }) {
  return (
    <div className="price-row">
      <span className="sub-main">
        <b>{title}</b>
        {help ? <span className="muted xs">{help}</span> : null}
      </span>
      <input
        className="input"
        type="number"
        min="0"
        max={max}
        step={step}
        inputMode="decimal"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        aria-label={title}
      />
      <span className="unit">{unit}</span>
    </div>
  );
}

export function PricesPage() {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const query = useQuery({ queryKey: ['prices', api.base], queryFn: () => api.get('/admin/prices') });
  const plansQuery = usePlans();
  const [draft, setDraft] = useState(null);
  const [loadedFrom, setLoadedFrom] = useState(null);
  if (query.data && loadedFrom !== query.data) {
    setLoadedFrom(query.data);
    const d = query.data;
    const map = (o) => Object.fromEntries(Object.entries(o).map(([k, val]) => [k, asText(val)]));
    setDraft({
      giftFee: asText(d.giftFee), commissionRate: asText(d.commissionRate), plans: map(d.plans), services: map(d.services), extras: map(d.extras),
      commission: map(d.commission || {}),
      offer: {
        months: asText(d.offer?.months), launchMonths: asText(d.offer?.launchMonths), launchDate: d.offer?.launchDate || '',
        plans: map(d.offer?.plans || {}),
      },
      discounts: { six: asText(d.discounts?.six), year: asText(d.discounts?.year) },
      late: map(d.late || {}),
      servicesOnHold: !!d.servicesOnHold,
    });
  }

  const save = useMutation({
    mutationFn: () => api.put('/admin/prices', draft),
    onSuccess: (data) => {
      qc.setQueryData(['prices', api.base], data);
      qc.invalidateQueries({ queryKey: ['subscriptions'] });
      notify({ type: 'success', message: t("Prices saved. New orders and store payments use them now.") });
    },
    onError: (err) => notify({ type: 'error', message: err?.data?.error || err.message }),
  });

  if (query.isLoading || !draft) return <div className="card"><SkeletonRows rows={8} /></div>;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;

  const set = (group, key) => (value) => setDraft((d) => ({ ...d, [group]: { ...d[group], [key]: value } }));
  const setOffer = (key) => (value) => setDraft((d) => ({ ...d, offer: { ...d.offer, [key]: value } }));
  const setLate = (key) => (value) => setDraft((d) => ({ ...d, late: { ...d.late, [key]: value } }));
  const setOfferPrice = (key) => (value) => setDraft((d) => ({ ...d, offer: { ...d.offer, plans: { ...d.offer.plans, [key]: value } } }));
  const plans = plansQuery.data?.plans || [];
  const omr = t("OMR");

  return (
    <div className="stack gap-lg">
      <div className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">{t("Stores")}</p>
            <h3>{t("Prices")}</h3>
            <p className="muted small-text">{t("Every price Lavish charges, in one place. All prices in OMR.")}</p>
          </div>
          <button type="button" className="btn brand" disabled={save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? <span className="spinner" /> : <Save size={15} />} {t("Save prices")}
          </button>
        </div>
      </div>

      <div className="price-grid">
        <div className="stack gap-lg">
          <div className="card">
            <p className="eyebrow">{t("Customers pay")}</p>
            <h3>{t("At checkout in the app")}</h3>
            <PriceRow
              title={t("Gift service")}
              help={t("Added when a customer sends an order as a gift")}
              value={draft.giftFee}
              onChange={(giftFee) => setDraft((d) => ({ ...d, giftFee }))}
              unit={t("{0} per gift order", { 0: omr })}
            />
          </div>

          <div className="card">
            <p className="eyebrow">{t("Stores pay")}</p>
            <h3>{t("Packages, every month")}</h3>
            {(plans.length ? plans : FALLBACK_PLANS).map((p) => (
              <PriceRow
                key={p.id}
                title={planName(p)}
                help={p.features ? [productLimitText(p.maxProducts), ...FEATURE_INFO.filter((f) => p.features[f.key] && EXTRA_FEATURES.includes(f.key)).map((f) => f.label)].join(', ') : null}
                value={draft.plans[p.id] ?? ''}
                onChange={set('plans', p.id)}
                unit={t("{0} a month", { 0: omr })}
              />
            ))}
            <PriceRow
              title={t("Paying 6 months at once")}
              help={t("Stores save this much on 6 months. During their offer months they pay the offer price instead.")}
              value={draft.discounts.six}
              onChange={(six) => setDraft((d) => ({ ...d, discounts: { ...d.discounts, six } }))}
              unit={t("% off")}
              step="1"
              max="90"
            />
            <p className="muted xs mt-sm">{t("What each package includes:")} <Link to="/plans">{t("Edit packages")}</Link></p>
          </div>

          {/* 1.48.0 (owner, 2026-12-21): new stores pay less for their first months. */}
          <div className="card">
            <p className="eyebrow">{t("Stores pay")}</p>
            <h3>{t("New store offer")}</h3>
            <p className="muted xs">
              {t("New stores pay the offer price for their first months. Stores that join in the launch period get the longer offer, counted from the launch day (or the day they join, if later).")}
            </p>
            {(plans.length ? plans : FALLBACK_PLANS).map((p) => (
              <PriceRow
                key={p.id}
                title={t("{0} package", { 0: planName(p) })}
                help={t("Offer price. Normal price: {0}", { 0: draft.plans[p.id] || 0 })}
                value={draft.offer.plans[p.id] ?? ''}
                onChange={setOfferPrice(p.id)}
                unit={t("{0} a month", { 0: omr })}
              />
            ))}
            <PriceRow
              title={t("Normal offer")}
              help={t("For stores that join after the launch period. 0 = no offer.")}
              value={draft.offer.months}
              onChange={setOffer('months')}
              unit={t("months")}
              step="1"
              max="24"
            />
            <PriceRow
              title={t("Launch offer")}
              help={t("For stores that join in the launch period, which lasts this long after the launch day.")}
              value={draft.offer.launchMonths}
              onChange={setOffer('launchMonths')}
              unit={t("months")}
              step="1"
              max="24"
            />
            <div className="price-row">
              <span className="sub-main">
                <b>{t("App launch day")}</b>
                <span className="muted xs">{t("The day the app is in the stores. Until you set it, every store is on the launch offer and its months start on that day.")}</span>
              </span>
              <input
                className="input"
                type="date"
                value={draft.offer.launchDate}
                onChange={(e) => setOffer('launchDate')(e.target.value)}
                aria-label={t("App launch day")}
              />
              <span className="unit" />
            </div>
          </div>

          {/* 1.48.0: when a store that did not renew gets a flag on Subscriptions. */}
          <div className="card">
            <p className="eyebrow">{t("Subscriptions")}</p>
            <h3>{t("Late payments")}</h3>
            <p className="muted xs">{t("Days after a package ended. Nothing stops by itself: only you press Stop.")}</p>
            <PriceRow title={t("Yellow flag from")} value={draft.late.yellow ?? ''} onChange={setLate('yellow')} unit={t("days late")} step="1" max="365" />
            <PriceRow title={t("Orange flag from")} value={draft.late.orange ?? ''} onChange={setLate('orange')} unit={t("days late")} step="1" max="365" />
            <PriceRow title={t("Red flag from")} value={draft.late.red ?? ''} onChange={setLate('red')} unit={t("days late")} step="1" max="365" />
            <PriceRow title={t("Stop button from")} value={draft.late.stop ?? ''} onChange={setLate('stop')} unit={t("days late")} step="1" max="365" />
          </div>
        </div>

        <div className="stack gap-lg">
          <div className="card">
            <p className="eyebrow">{t("Stores pay")}</p>
            <h3>{t("Lavish services")}</h3>
            {/* 1.48.0 (owner, 2026-12-21): on hold for now. */}
            <Switch
              checked={draft.servicesOnHold}
              onChange={(servicesOnHold) => setDraft((d) => ({ ...d, servicesOnHold }))}
              title={t("On hold")}
              help={t("Stores can't ask for Lavish delivery or packing, and new orders are not charged for them.")}
            />
            {SERVICE_INFO.map((s) => (
              <PriceRow
                key={s.key}
                title={s.label}
                help={t("Taken from the store's weekly payment")}
                value={draft.services[s.key] ?? ''}
                onChange={set('services', s.key)}
                unit={t("{0} per order", { 0: omr })}
              />
            ))}
          </div>

          <div className="card">
            <p className="eyebrow">{t("Stores pay")}</p>
            <h3>{t("Extra features (outside a package)")}</h3>
            {EXTRA_FEATURES.map((k) => (
              <PriceRow
                key={k}
                title={FEATURE_INFO.find((f) => f.key === k)?.label || k}
                value={draft.extras[k] ?? ''}
                onChange={set('extras', k)}
                unit={t("{0} a month", { 0: omr })}
              />
            ))}
          </div>

          <div className="card">
            <p className="eyebrow">{t("Lavish keeps")}</p>
            <h3>{t("Commission on each sale")}</h3>
            <p className="muted xs">{t("Taken from the store's weekly payment. A store can also have its own rate (Subscriptions, Manage).")}</p>
            <PriceRow
              title={t("Normal commission")}
              help={t("For stores without a package, or a package without its own rate")}
              value={draft.commissionRate}
              onChange={(commissionRate) => setDraft((d) => ({ ...d, commissionRate }))}
              unit={t("% of sales")}
              step="0.1"
              max="100"
            />
            {(plans.length ? plans : FALLBACK_PLANS).map((p) => (
              <PriceRow
                key={p.id}
                title={t("{0} package", { 0: planName(p) })}
                help={t("Empty = normal commission")}
                value={draft.commission[p.id] ?? ''}
                placeholder={draft.commissionRate}
                onChange={set('commission', p.id)}
                unit={t("% of sales")}
                step="0.1"
                max="100"
              />
            ))}
            <div className="price-row">
              <span className="sub-main"><b>{t("Pay stores")}</b><span className="muted xs">{t("Lavish pays each store at the end of every week.")}</span></span>
              <Link to="/payouts" className="btn small">{t("Payouts")}</Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
