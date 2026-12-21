// 1.32.0: the admin decides what each plan (Basic, Pro since 1.48.0) gives a store.
// Saving changes every store on that plan at once. A single store can still
// get its own exceptions in its profile (Edit, Plan & features).
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Crown, Save, Store } from 'lucide-react';
import { useApiClient } from '../lib/api.js';
import { useToast } from '../context/toast-context.js';
import { Switch } from '../components/ProductEditor.jsx';
import { Segmented } from '../components/Segmented.jsx';
import { ErrorState, SkeletonRows } from '../components/States.jsx';
import { FEATURE_INFO, planName, usePlans } from '../lib/plans.js';
import { t } from '../i18n/index.js';

export function PlansPage() {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const query = usePlans();
  const [draft, setDraft] = useState(null);
  const [loadedFrom, setLoadedFrom] = useState(null);
  // Start editing from the saved plans (again after each save).
  if (query.data && loadedFrom !== query.data) {
    setLoadedFrom(query.data);
    setDraft({ defaultPlan: query.data.defaultPlan, plans: query.data.plans.map((p) => ({ ...p, maxProducts: p.maxProducts ?? '' })) });
  }

  const save = useMutation({
    mutationFn: () => api.put('/admin/plans', {
      defaultPlan: draft.defaultPlan,
      plans: draft.plans.map((p) => ({
        id: p.id, name: p.name, nameAr: p.nameAr, features: p.features,
        maxProducts: p.maxProducts === '' ? null : Number(p.maxProducts),
      })),
    }),
    onSuccess: (data) => {
      qc.setQueryData(['plans', api.base], data);
      qc.invalidateQueries({ queryKey: ['vendors'] });
      notify({ type: 'success', message: t("Plans saved. Every store on a plan has its new features now.") });
    },
    onError: (err) => notify({ type: 'error', message: err?.data?.error || err.message }),
  });

  if (query.isLoading || !draft) return <div className="card"><SkeletonRows rows={6} /></div>;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;

  const setPlan = (id, patch) => setDraft((d) => ({ ...d, plans: d.plans.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));
  const setFeature = (id, key, on) => setDraft((d) => ({
    ...d, plans: d.plans.map((p) => (p.id === id ? { ...p, features: { ...p.features, [key]: on } } : p)),
  }));
  const limitBad = (p) => p.maxProducts !== '' && !(Number(p.maxProducts) >= 1);

  return (
    <div className="stack gap-lg">
      <div className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">{t("Subscriptions")}</p>
            <h3>{t("Store plans")}</h3>
            <p className="muted small-text">
              {t("Choose what each plan gives a store. Give a store its plan in Merchants: open the store, Edit, Plan & features. There you can also turn one feature on or off for that store only.")}
            </p>
          </div>
          <button type="button" className="btn brand" disabled={save.isPending || draft.plans.some(limitBad)} onClick={() => save.mutate()}>
            {save.isPending ? <span className="spinner" /> : <Save size={15} />} {t("Save plans")}
          </button>
        </div>
        <div className="label">
          {t("Plan for new stores")}
          <Segmented
            ariaLabel={t("Plan for new stores")}
            value={draft.defaultPlan}
            onChange={(defaultPlan) => setDraft((d) => ({ ...d, defaultPlan }))}
            options={[...draft.plans.map((p) => ({ value: p.id, label: planName(p) })), { value: '', label: t("No plan") }]}
          />
        </div>
        {query.data.noPlanStores ? (
          <p className="muted xs mt-sm">
            <Store size={12} /> {t("{0} stores have no plan yet: they keep everything they had before plans.", { 0: query.data.noPlanStores })}{' '}
            <Link to="/vendors">{t("Open Merchants")}</Link>
          </p>
        ) : null}
      </div>

      <div className="plan-cards">
        {draft.plans.map((p) => {
          const saved = query.data.plans.find((x) => x.id === p.id);
          return (
            <div key={p.id} className="card plan-card stack gap-md">
              <div className="row gap-sm" style={{ justifyContent: 'space-between' }}>
                <h3 className="row gap-xs"><Crown size={18} /> {planName(p)}</h3>
                <span className="pill subtle">{t("{0} stores", { 0: saved?.stores || 0 })}</span>
              </div>
              <div className="form two">
                <label className="label">
                  {t("Name (English)")}
                  <input className="input" maxLength={40} value={p.name} onChange={(e) => setPlan(p.id, { name: e.target.value })} />
                </label>
                <label className="label">
                  {t("Name (Arabic)")}
                  <input className="input" dir="rtl" maxLength={40} value={p.nameAr} onChange={(e) => setPlan(p.id, { nameAr: e.target.value })} />
                </label>
              </div>
              <label className="label">
                {t("Most products a store can add")}
                <input
                  className="input"
                  type="number"
                  min="1"
                  inputMode="numeric"
                  placeholder={t("Empty = no limit")}
                  value={p.maxProducts}
                  onChange={(e) => setPlan(p.id, { maxProducts: e.target.value })}
                />
                {limitBad(p) ? <span className="field-error">{t("Enter 1 or more, or leave it empty for no limit.")}</span> : <span className="field-hint">{t("Empty = no limit")}</span>}
              </label>
              <div className="plan-feature-list">
                {FEATURE_INFO.map((f) => (
                  <Switch key={f.key} checked={!!p.features[f.key]} onChange={(on) => setFeature(p.id, f.key, on)} title={f.label} help={f.help} />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
