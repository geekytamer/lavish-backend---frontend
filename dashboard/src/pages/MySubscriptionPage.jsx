// 1.35.0 (owner, 2026-12-17): the store's package and Lavish services. The
// store picks one and pays by card (Thawani); Lavish turns it on after that.
// 1.41.0 (owner, 2026-12-21): "What Lavish takes from you" shows the store
// its commission, package price and service prices, with an example order.
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CheckCircle2, Clock, Crown, CreditCard, Gift, Minus, Percent, X } from 'lucide-react';
import { useApiClient } from '../lib/api.js';
import { useToast } from '../context/toast-context.js';
import { Segmented } from '../components/Segmented.jsx';
import { ErrorState, SkeletonRows } from '../components/States.jsx';
import { FEATURE_INFO, productLimitText } from '../lib/plans.js';
import { EXTRA_FEATURES, SERVICE_INFO, STATUS_PILL, exampleCut, itemLabel, offerText, packageTotal, pctText } from '../lib/subscriptions.js';
import { RenewBanner } from '../components/RenewBanner.jsx';
import { RenewalCard } from '../components/RenewalCard.jsx';
import { formatCurrencyStr, formatDate } from '../lib/formatters.jsx';
import { getLang, t } from '../i18n/index.js';

// 1.48.0: stores pay for 1 month or 6 months (the server sends the list).
const MONTHS = [1, 6];

export function MySubscriptionPage() {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const [params, setParams] = useSearchParams();
  const [months, setMonths] = useState(1);
  const query = useQuery({ queryKey: ['my-subscription', api.base], queryFn: () => api.get('/subscriptions/me') });

  const returned = params.get('payment');
  const ask = useMutation({
    mutationFn: (body) => api.post('/subscriptions/me/requests', body),
    onSuccess: (data) => {
      if (data.paymentUrl) {
        window.location.href = data.paymentUrl;
        return;
      }
      qc.invalidateQueries({ queryKey: ['my-subscription'] });
      notify({ type: 'success', message: t("Sent to Lavish Look. You'll get a notification when it is on.") });
    },
    onError: (err) => notify({ type: 'error', message: err?.data?.error || err.message }),
  });
  const payAgain = useMutation({
    mutationFn: (id) => api.post(`/subscriptions/me/requests/${id}/pay`),
    onSuccess: (data) => { window.location.href = data.paymentUrl; },
    onError: (err) => notify({ type: 'error', message: err?.data?.error || err.message }),
  });
  const cancel = useMutation({
    mutationFn: (id) => api.post(`/subscriptions/me/requests/${id}/cancel`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['my-subscription'] }),
  });

  if (query.isLoading) return <div className="card"><SkeletonRows rows={6} /></div>;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;

  const d = query.data;
  const ar = getLang() === 'ar';
  const nameOf = (p) => (ar && p.nameAr ? p.nameAr : p.name);
  const current = d.plans.find((p) => p.id === d.plan);
  const open = d.payments.filter((p) => p.status === 'pending' || p.status === 'paid');
  const history = d.payments.filter((p) => p.status === 'applied');
  const waitingFor = (kind, item) => open.find((p) => p.kind === kind && p.item === item);
  const busy = ask.isPending || payAgain.isPending;
  const extras = EXTRA_FEATURES.filter((k) => !d.features[k]);

  return (
    <div className="stack gap-lg">
      {returned ? (
        <div className={`card row gap-sm ${returned === 'paid' ? 'success-card' : ''}`}>
          {returned === 'paid' ? <CheckCircle2 size={20} color="var(--success)" /> : <Clock size={20} />}
          <span style={{ flex: 1 }}>
            {returned === 'paid'
              ? t("Thank you, your payment went through. Lavish Look will turn it on for you soon.")
              : returned === 'checking'
                ? t("We are still checking your payment. Refresh this page in a minute.")
                : t("The payment was not finished. Nothing was charged.")}
          </span>
          <button type="button" className="btn small ghost" onClick={() => setParams({})}><X size={14} /></button>
        </div>
      ) : null}

      <RenewBanner d={d} waiting={open.some((p) => p.kind === 'plan')} onRenew={() => {
        const p = d.plans.find((x) => x.id === d.plan);
        if (p) ask.mutate({ kind: 'plan', item: p.id, months: 1 });
      }} busy={busy} price={current ? packageTotal(current, 1, d.fees?.offer, null, d.discounts) : null} />

      <div className="card row gap-md" style={{ flexWrap: 'wrap' }}>
        <span className="pill brand" style={{ fontSize: 15, padding: '8px 14px' }}><Crown size={15} /> {current ? nameOf(current) : t("No package")}</span>
        <span className="sub-main">
          <b>
            {d.planUntil
              ? (d.expired ? t("Ended on {0}", { 0: formatDate(d.planUntil) }) : t("Paid until {0}", { 0: formatDate(d.planUntil) }))
              : current ? t("No end date") : t("Pick a package below")}
          </b>
          {current ? <span className="muted xs">{t("{0} a month", { 0: formatCurrencyStr(current.price) })}</span> : null}
        </span>
      </div>

      <RenewalCard d={d} />

      {d.fees ? <WhatLavishTakes d={d} /> : null}

      {open.length ? (
        <div className="card">
          <p className="eyebrow">{t("Waiting")}</p>
          {open.map((p) => (
            <div key={p.id} className="sub-line">
              <span className="sub-main">
                <b>{itemLabel(p.kind, p.item, d.plans)}</b>
                <span className="muted xs">{p.kind === 'service' ? t("Per order, from your weekly payment") : formatCurrencyStr(p.amount)}</span>
              </span>
              <span className={`pill ${p.status === 'paid' ? 'success' : 'amber'}`}>
                {p.status === 'paid' ? t("Paid · Lavish will turn it on") : STATUS_PILL.pending[1]}
              </span>
              {p.status === 'pending' && p.amount > 0 ? (
                <>
                  <button type="button" className="btn small brand" disabled={busy} onClick={() => payAgain.mutate(p.id)}><CreditCard size={14} /> {t("Pay now")}</button>
                  <button type="button" className="btn small ghost" onClick={() => cancel.mutate(p.id)}>{t("Cancel")}</button>
                </>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      <div className="stack gap-sm">
        <div className="row gap-sm" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <p className="eyebrow">{t("Packages")}</p>
          <Segmented
            ariaLabel={t("Months")}
            value={months}
            onChange={setMonths}
            options={(d.months || MONTHS).map((m) => {
              const pct = m === 6 ? d.discounts?.six : m === 12 ? d.discounts?.year : 0;
              const name = m === 1 ? t("1 month") : m === 12 ? t("1 year") : t("{0} months", { 0: m });
              return { value: m, label: pct ? `${name} · ${t("save {0}%", { 0: pct })}` : name };
            })}
          />
        </div>
        {offerText(d.fees?.offer) ? (
          <div className="renew-banner soon" style={{ padding: '8px 14px' }}><Gift size={16} /> <b>{offerText(d.fees.offer)}</b></div>
        ) : null}
        <div className="pkg-cards">
          {d.plans.map((p) => {
            const mine = p.id === d.plan;
            const waiting = waitingFor('plan', p.id);
            // 1.48.0: months inside the new-store offer cost the offer price.
            const total = packageTotal(p, months, d.fees?.offer, mine && d.planUntil && !d.expired ? d.planUntil : null, d.discounts);
            return (
              <div key={p.id} className={`pkg-card ${mine ? 'current' : ''}`}>
                <div className="row gap-sm"><b>{nameOf(p)}</b>{mine ? <span className="pill brand">{t("Your package")}</span> : null}</div>
                <div className="pkg-price">
                  {formatCurrencyStr(p.price)} <span className="muted xs">{t("/ month")}</span>
                  {p.normalPrice != null && p.price !== p.normalPrice ? <s className="muted xs" style={{ marginInlineStart: 6 }}>{formatCurrencyStr(p.normalPrice)}</s> : null}
                </div>
                {p.commissionRate != null ? <div className="muted xs"><Percent size={12} /> {t("Commission {0} of each sale", { 0: pctText(p.commissionRate) })}</div> : null}
                <ul className="pkg-list">
                  <li><Check size={14} /> {t("Store page, orders, invoices and payouts")}</li>
                  <li><Check size={14} /> {t("WhatsApp, email and app alerts")}</li>
                  <li><Check size={14} /> {productLimitText(p.maxProducts)}</li>
                  {FEATURE_INFO.filter((f) => EXTRA_FEATURES.includes(f.key)).map((f) => (
                    <li key={f.key} className={p.features[f.key] ? '' : 'off'}>{p.features[f.key] ? <Check size={14} /> : <Minus size={14} />} {f.label}</li>
                  ))}
                </ul>
                {waiting ? <span className="pill amber">{t("Waiting")}</span> : (
                  <button type="button" className={`btn small ${mine ? '' : 'brand'}`} disabled={busy} onClick={() => ask.mutate({ kind: 'plan', item: p.id, months })}>
                    <CreditCard size={14} /> {mine ? t("Renew · pay {0}", { 0: formatCurrencyStr(total) }) : t("Choose · pay {0}", { 0: formatCurrencyStr(total) })}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="card">
        <p className="eyebrow">{t("How it works")}</p>
        <div className="how-steps">
          <span><b className="how-num">1</b> {t("You pay by card")}</span>
          <span><b className="how-num">2</b> {t("Lavish Look checks your payment")}</span>
          <span><b className="how-num">3</b> {t("Your package is on, and you get a message")}</span>
        </div>
      </div>

      {d.servicesOnHold ? null : (
      <div className="stack gap-sm">
        <p className="eyebrow">{t("Lavish services")}</p>
        <div className="svc-cards">
          {SERVICE_INFO.map((s) => {
            const on = d.services[s.key];
            const waiting = waitingFor('service', s.key);
            return (
              <div key={s.key} className="card svc-card">
                <span className="svc-icon"><s.icon size={22} /></span>
                <span className="sub-main">
                  <b>{s.label}</b>
                  <span className="muted xs">{s.help} {t("{0} per order, taken from your weekly payment.", { 0: formatCurrencyStr(d.fees?.services?.[s.key]?.price ?? d.prices.services[s.key] ?? 0) })}</span>
                </span>
                {on ? <span className="pill success">{t("On")}</span> : waiting ? <span className="pill amber">{t("Waiting for Lavish")}</span> : (
                  <button type="button" className="btn small brand" disabled={busy} onClick={() => ask.mutate({ kind: 'service', item: s.key })}>{t("Ask for it")}</button>
                )}
              </div>
            );
          })}
        </div>
      </div>
      )}

      {extras.length ? (
        <div className="card">
          <p className="eyebrow">{t("Add one feature")}</p>
          <p className="muted small-text">{t("Not in your package? Add just this feature, paid every month.")}</p>
          {extras.map((k) => {
            const waiting = waitingFor('feature', k);
            return (
              <div key={k} className="sub-line">
                <span className="sub-main"><b>{itemLabel('feature', k)}</b><span className="muted xs">{t("{0} a month", { 0: formatCurrencyStr(d.prices.extras[k] || 0) })}</span></span>
                {waiting ? <span className="pill amber">{t("Waiting")}</span> : (
                  <button type="button" className="btn small" disabled={busy} onClick={() => ask.mutate({ kind: 'feature', item: k })}><CreditCard size={14} /> {t("Add")}</button>
                )}
              </div>
            );
          })}
        </div>
      ) : null}

      <div className="card">
        <p className="eyebrow">{t("History")}</p>
        {history.length === 0 ? <p className="muted small-text">{t("No payments yet.")}</p> : history.map((p) => (
          <div key={p.id} className="sub-line">
            <span className="sub-main">
              <b>{itemLabel(p.kind, p.item, d.plans)}</b>
              <span className="muted xs">
                {formatDate(p.appliedAt || p.paidAt)}
                {p.coversUntil ? ` · ${t("until {0}", { 0: formatDate(p.coversUntil) })}` : ''}
                {p.method === 'gift' && p.note ? ` · ${p.note}` : ''}
              </span>
            </span>
            <b>{p.kind === 'service' ? t("per order") : p.method === 'gift' ? t("Free") : formatCurrencyStr(p.amount)}</b>
            <span className="pill success">{p.kind === 'service' ? t("From payments") : p.method === 'gift' ? t("Free time from Lavish") : t("Paid")}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// 1.41.0: everything Lavish takes from the store, in plain words + an example.
function WhatLavishTakes({ d }) {
  const f = d.fees;
  const own = f.own || {};
  const onServices = d.servicesOnHold ? [] : SERVICE_INFO.filter((x) => d.services[x.key]);
  const ex = exampleCut(f, d.services, 10, true);
  const why = f.commissionFrom === 'store'
    ? (own.until ? t("Your own rate until {0}", { 0: formatDate(own.until) }) : t("Your own rate"))
    : f.commissionFrom === 'plan' ? t("From your package") : t("Lavish's normal rate");
  return (
    <div className="card stack gap-sm">
      <div>
        <p className="eyebrow">{t("Your fees")}</p>
        <h3>{t("What Lavish takes from you")}</h3>
      </div>
      {own.active && own.note ? <div className="pill amber" style={{ alignSelf: 'flex-start' }}>{own.note}{own.until ? ` · ${t("until {0}", { 0: formatDate(own.until) })}` : ''}</div> : null}
      <div className="sub-line">
        <span className="sub-main"><b>{t("Commission on each sale")}</b><span className="muted xs">{why}. {t("Taken from your weekly payment.")}</span></span>
        <b>{pctText(f.commissionRate)}</b>
      </div>
      <div className="sub-line">
        <span className="sub-main">
          <b>{t("Package")}</b>
          <span className="muted xs">
            {d.plan ? t("Paid by card every month, before it is turned on.") : t("You have no package.")}
            {f.planPriceFrom === 'store' && f.normalPlanPrice != null ? ` ${t("Normal price {0}.", { 0: formatCurrencyStr(f.normalPlanPrice) })}` : ''}
            {f.planPriceFrom === 'offer' && f.normalPlanPrice != null ? ` ${t("New store offer. Normal price {0}.", { 0: formatCurrencyStr(f.normalPlanPrice) })}` : ''}
          </span>
        </span>
        <b>{d.plan ? t("{0} a month", { 0: formatCurrencyStr(f.planPrice || 0) }) : '—'}</b>
      </div>
      {onServices.map((x) => (
        <div key={x.key} className="sub-line">
          <span className="sub-main"><b>{x.label}</b><span className="muted xs">{x.key === 'delivery' ? t("Only on delivery orders.") : t("On every order.")} {t("Taken from your weekly payment.")}</span></span>
          <b>{t("{0} per order", { 0: formatCurrencyStr(f.services[x.key]?.price || 0) })}</b>
        </div>
      ))}
      <div className="sub-box">
        <p className="eyebrow">{t("Example: a sale of {0}", { 0: formatCurrencyStr(ex.sale) })}</p>
        {ex.lines.map((l) => (
          <div key={l.key} className="row gap-sm" style={{ justifyContent: 'space-between' }}>
            <span className="muted small-text">{l.label}</span><span>- {formatCurrencyStr(l.amount)}</span>
          </div>
        ))}
        <div className="row gap-sm" style={{ justifyContent: 'space-between', marginTop: 6 }}>
          <b>{t("You get")}</b><b style={{ color: 'var(--success)' }}>{formatCurrencyStr(ex.youGet)}</b>
        </div>
      </div>
      <p className="muted xs">{t("The delivery fee your customers pay and any tax go to you in full. Lavish pays you at the end of every week (My payments).")}</p>
    </div>
  );
}
