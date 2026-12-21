// 1.36.0 (owner, 2026-12-20): loyalty cards.
//   Store page "Loyalty card": the store turns its card on and picks the
//   numbers (orders needed, % off the next order), and sees its customers.
//   Admin page "Loyalty cards": the Lavish card for the whole app, the rules
//   for store cards, and every store's card (the admin can change any).
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Gift, Lock, Save, Stamp, Store } from 'lucide-react';
import { useApiClient } from '../lib/api.js';
import { useToast } from '../context/toast-context.js';
import { Switch } from '../components/ProductEditor.jsx';
import { StatCard } from '../components/StatCard.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/States.jsx';
import { formatCurrencyStr, formatDate } from '../lib/formatters.jsx';
import { t } from '../i18n/index.js';

const errorText = (err) => err?.data?.error || err?.message || t("Could not save");

/** Little circles: filled = stamps the customer has. */
function Stamps({ have, of }) {
  return (
    <span className="loyalty-stamps" aria-label={t("{0} of {1}", { 0: have, 1: of })}>
      {Array.from({ length: Math.min(of, 12) }, (_, i) => <i key={i} className={i < have ? 'on' : ''} />)}
      {of > 12 ? <span className="muted xs">{have}/{of}</span> : null}
    </span>
  );
}

/** "Buy 5 times, get 50% off order 6". */
const ruleText = (orders, percent) => t("Buy {0} times, get {1}% off order {2}", { 0: orders, 1: percent, 2: orders + 1 });

/** 1.51.0: "Buy 5 times (each over 10 OMR), get 15% off order 6". */
const lavishRuleText = (orders, percent, minOrder) => (minOrder > 0
  ? t("Buy {0} times (each over {3} OMR), get {1}% off order {2}", { 0: orders, 1: percent, 2: orders + 1, 3: minOrder })
  : ruleText(orders, percent));

function NumberField({ label, value, onChange, addon, max, step = '1' }) {
  return (
    <label className="label" style={{ flex: 1, minWidth: 160 }}>
      {label}
      <div className="input-group">
        <input className="input" type="number" min="1" max={max} step={step} inputMode="numeric" value={value} onChange={(e) => onChange(e.target.value)} />
        {addon ? <span className="input-addon" style={{ borderInlineEnd: 'none', borderInlineStart: '1px solid var(--border)' }}>{addon}</span> : null}
      </div>
    </label>
  );
}

// ---- Store ---------------------------------------------------------------

export function LoyaltyPage() {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const query = useQuery({ queryKey: ['loyalty-store', api.base], queryFn: () => api.get('/loyalty/store') });
  const [draft, setDraft] = useState(null);
  const save = useMutation({
    mutationFn: (body) => api.put('/loyalty/store', body),
    onSuccess: (data) => {
      qc.setQueryData(['loyalty-store', api.base], data);
      setDraft(null);
      notify({ type: 'success', message: t("Saved") });
    },
    onError: (err) => notify({ type: 'error', message: errorText(err) }),
  });

  if (query.isLoading) return <div className="card"><SkeletonRows rows={6} /></div>;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;
  const { card, stats, customers } = query.data;

  if (!card.available) {
    return (
      <div className="card">
        <EmptyState
          icon={Lock}
          title={t("Loyalty cards are not part of your plan")}
          message={t("Give your customers a stamp card: after a few orders they get a discount on the next one. Add it from My subscription.")}
          action={<Link className="btn brand" to="/subscription">{t("My subscription")}</Link>}
        />
      </div>
    );
  }

  const form = draft || { orders: card.orders, percent: card.percent };
  const changed = draft && (Number(draft.orders) !== card.orders || Number(draft.percent) !== card.percent);

  return (
    <div className="stack gap-lg">
      <div className="card stack gap-md">
        <div>
          <p className="eyebrow">{t("Your loyalty card")}</p>
          <h3 style={{ margin: '4px 0' }}>{ruleText(Number(form.orders) || card.orders, Number(form.percent) || card.percent)}</h3>
          <p className="muted small-text">
            {t("Each paid order from your store adds one stamp. Cancelled or refunded orders don't count. The discount is on your products only and comes off your sales for that order.")}
          </p>
        </div>
        <Switch
          checked={card.switchedOn}
          onChange={(on) => save.mutate({ on })}
          title={t("Give my customers loyalty cards")}
          help={card.switchedOn ? t("Customers see your card in the app.") : t("Off: customers don't see a card and get no reward.")}
        />
        <div className="row gap-md" style={{ flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <NumberField label={t("Paid orders needed")} value={form.orders} max={50} onChange={(x) => setDraft({ ...form, orders: x })} />
          <NumberField
            label={t("Reward on the next order")}
            value={form.percent}
            max={card.maxPercent}
            step="0.5"
            addon="%"
            onChange={(x) => setDraft({ ...form, percent: x })}
          />
          <button type="button" className="btn brand" disabled={!changed || save.isPending} onClick={() => save.mutate({ orders: Number(form.orders), percent: Number(form.percent) })}>
            <Save size={16} /> {t("Save")}
          </button>
        </div>
        <p className="field-hint">{t("Highest reward Lavish Look allows: {0}%.", { 0: card.maxPercent })}</p>
      </div>

      <div className="cards-4 grid">
        <StatCard label={t("Customers with a card")} value={stats.customers} icon={Stamp} />
        <StatCard label={t("Rewards ready")} value={stats.ready} icon={Gift} tone="info" />
        <StatCard label={t("Rewards used")} value={stats.rewardsUsed} icon={Gift} tone="success" />
        <StatCard label={t("Discount given")} value={formatCurrencyStr(stats.discountGiven)} icon={Gift} />
      </div>

      <div className="card">
        {!customers.length ? (
          <EmptyState icon={Stamp} title={t("No stamps yet")} message={t("Customers appear here after their first paid order with the card on.")} compact />
        ) : (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr><th>{t("Customer")}</th><th>{t("Stamps")}</th><th>{t("Last order")}</th><th>{t("Status")}</th></tr>
              </thead>
              <tbody>
                {customers.map((c, i) => (
                  <tr key={i}>
                    <td>{c.name}</td>
                    <td><Stamps have={c.stamps} of={card.orders} /></td>
                    <td className="small-text">{c.lastOrderAt ? formatDate(c.lastOrderAt) : '—'}</td>
                    <td>
                      {c.ready
                        ? <span className="pill brand">{t("Reward ready")}</span>
                        : c.lastRewardAt && !c.stamps
                          ? <span className="pill success">{t("Used {0}", { 0: formatDate(c.lastRewardAt) })}</span>
                          : <span className="pill subtle">{t("Collecting")}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

// ---- Admin ---------------------------------------------------------------

function StoreRow({ store, onSave, busy }) {
  const [form, setForm] = useState({ orders: store.orders, percent: store.percent });
  const changed = Number(form.orders) !== store.orders || Number(form.percent) !== store.percent;
  return (
    <tr>
      <td>
        <b>{store.name}</b>
        <div className="muted xs">
          {store.available ? t("In the store's package") : t("Not in the store's package")}
        </div>
      </td>
      <td>
        <label className="switch" title={t("On")}>
          <input type="checkbox" checked={store.switchedOn} disabled={busy} onChange={(e) => onSave({ on: e.target.checked })} />
        </label>
        {store.switchedOn && !store.available ? <div className="muted xs">{t("Waits for the feature")}</div> : null}
      </td>
      <td><input className="input" style={{ width: 80 }} type="number" min="1" max="50" value={form.orders} onChange={(e) => setForm({ ...form, orders: e.target.value })} aria-label={t("Paid orders needed")} /></td>
      <td><input className="input" style={{ width: 80 }} type="number" min="1" max="100" step="0.5" value={form.percent} onChange={(e) => setForm({ ...form, percent: e.target.value })} aria-label={t("Reward %")} /></td>
      <td className="num">{store.rewardsUsed}</td>
      <td className="num">{formatCurrencyStr(store.discountGiven)}</td>
      <td className="actions">
        <button type="button" className="btn small" disabled={!changed || busy} onClick={() => onSave({ orders: Number(form.orders), percent: Number(form.percent) })}>
          <Save size={14} /> {t("Save")}
        </button>
      </td>
    </tr>
  );
}

export function AdminLoyaltyPage() {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const query = useQuery({ queryKey: ['loyalty-admin', api.base], queryFn: () => api.get('/loyalty/admin') });
  const [draft, setDraft] = useState(null);
  const saveSettings = useMutation({
    mutationFn: (body) => api.put('/loyalty/admin', body),
    onSuccess: (data) => {
      qc.setQueryData(['loyalty-admin', api.base], data);
      setDraft(null);
      notify({ type: 'success', message: t("Saved") });
    },
    onError: (err) => notify({ type: 'error', message: errorText(err) }),
  });
  const saveStore = useMutation({
    mutationFn: ({ id, body }) => api.put(`/loyalty/admin/stores/${encodeURIComponent(id)}`, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['loyalty-admin'] });
      notify({ type: 'success', message: t("Saved") });
    },
    onError: (err) => notify({ type: 'error', message: errorText(err) }),
  });

  if (query.isLoading) return <div className="card"><SkeletonRows rows={8} /></div>;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;
  const { settings, lavishStats, stores } = query.data;
  const s = draft || {
    lavish: { ...settings.lavish, maxDiscount: settings.lavish.maxDiscount ?? '', minOrder: settings.lavish.minOrder ?? '' },
    store: { ...settings.store },
  };
  const setL = (patch) => setDraft({ ...s, lavish: { ...s.lavish, ...patch } });
  const setS = (patch) => setDraft({ ...s, store: { ...s.store, ...patch } });
  const submit = () => saveSettings.mutate({
    lavish: {
      enabled: s.lavish.enabled,
      orders: Number(s.lavish.orders),
      percent: Number(s.lavish.percent),
      maxDiscount: s.lavish.maxDiscount === '' ? null : Number(s.lavish.maxDiscount),
      minOrder: s.lavish.minOrder === '' ? null : Number(s.lavish.minOrder),
    },
    store: { defaultOrders: Number(s.store.defaultOrders), defaultPercent: Number(s.store.defaultPercent), maxPercent: Number(s.store.maxPercent) },
  });

  return (
    <div className="stack gap-lg">
      <div className="card stack gap-md">
        <div>
          <p className="eyebrow">{t("Lavish card · all stores")}</p>
          <h3 style={{ margin: '4px 0' }}>{lavishRuleText(Number(s.lavish.orders) || 1, Number(s.lavish.percent) || 0, Number(s.lavish.minOrder) || 0)}</h3>
          <p className="muted small-text">
            {t("Every paid order over the amount below, from any store, adds a stamp. The reward is on the products of the next order, any amount (not delivery). Lavish pays it: stores get their full share.")}
          </p>
        </div>
        <Switch
          checked={s.lavish.enabled}
          onChange={(on) => setL({ enabled: on })}
          title={t("Lavish loyalty card on")}
          help={settings.lavish.since ? t("Orders count from {0}.", { 0: formatDate(settings.lavish.since) }) : t("Orders count from the day you turn it on.")}
        />
        <div className="row gap-md" style={{ flexWrap: 'wrap' }}>
          <NumberField label={t("Paid orders needed")} value={s.lavish.orders} max={50} onChange={(x) => setL({ orders: x })} />
          <label className="label" style={{ flex: 1, minWidth: 160 }}>
            {t("Each stamp order must be over")}
            <div className="input-group">
              <input className="input" type="number" min="0" step="0.001" placeholder={t("Any amount")} value={s.lavish.minOrder} onChange={(e) => setL({ minOrder: e.target.value })} />
              <span className="input-addon" style={{ borderInlineEnd: 'none', borderInlineStart: '1px solid var(--border)' }}>{t("OMR")}</span>
            </div>
            <span className="field-hint">{t("Products only, not delivery. Empty = any amount. The order that uses the reward can be any amount.")}</span>
          </label>
          <NumberField label={t("Reward on the next order")} value={s.lavish.percent} max={100} step="0.5" addon="%" onChange={(x) => setL({ percent: x })} />
          <label className="label" style={{ flex: 1, minWidth: 160 }}>
            {t("Highest discount (optional)")}
            <div className="input-group">
              <input className="input" type="number" min="0" step="0.001" placeholder={t("No limit")} value={s.lavish.maxDiscount} onChange={(e) => setL({ maxDiscount: e.target.value })} />
              <span className="input-addon" style={{ borderInlineEnd: 'none', borderInlineStart: '1px solid var(--border)' }}>{t("OMR")}</span>
            </div>
          </label>
        </div>
        <p className="field-hint">
          {t("Used {0} times · {1} given", { 0: lavishStats.rewardsUsed, 1: formatCurrencyStr(lavishStats.discountGiven) })}
        </p>
      </div>

      <div className="card stack gap-md">
        <div>
          <p className="eyebrow">{t("Store cards")}</p>
          <p className="muted small-text">
            {t("A store gets a loyalty card when its package has \"Loyalty card\" (edit packages and its price on Prices). The store turns it on and picks its numbers; you can change any store below. The store pays its own reward.")}
          </p>
        </div>
        <div className="row gap-md" style={{ flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <NumberField label={t("New stores start with: orders")} value={s.store.defaultOrders} max={50} onChange={(x) => setS({ defaultOrders: x })} />
          <NumberField label={t("New stores start with: reward")} value={s.store.defaultPercent} max={100} step="0.5" addon="%" onChange={(x) => setS({ defaultPercent: x })} />
          <NumberField label={t("Highest reward a store can choose")} value={s.store.maxPercent} max={100} step="0.5" addon="%" onChange={(x) => setS({ maxPercent: x })} />
        </div>
        <div className="row gap-sm" style={{ justifyContent: 'flex-end' }}>
          <Link className="btn" to="/prices">{t("Prices")}</Link>
          <button type="button" className="btn brand" disabled={!draft || saveSettings.isPending} onClick={submit}><Save size={16} /> {t("Save")}</button>
        </div>
      </div>

      <div className="card">
        {!stores.length ? <EmptyState icon={Store} title={t("No stores yet")} compact /> : (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t("Store")}</th><th>{t("On")}</th><th>{t("Orders")}</th><th>{t("Reward %")}</th>
                  <th className="num">{t("Rewards used")}</th><th className="num">{t("Discount given")}</th><th className="actions" />
                </tr>
              </thead>
              <tbody>
                {stores.map((st) => (
                  <StoreRow key={`${st.id}-${st.orders}-${st.percent}`} store={st} busy={saveStore.isPending} onSave={(body) => saveStore.mutate({ id: st.id, body })} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
