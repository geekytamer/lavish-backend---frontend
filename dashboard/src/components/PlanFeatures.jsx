// 1.32.0: store plans (Basic, Pro since 1.48.0) and the features they give a store.
// Used by the admin's Plans page, the store editor (plan + this store's own
// exceptions) and the store's own profile (read only).
import { Check, Lock } from 'lucide-react';
import { clsx } from 'clsx';
import { FEATURE_INFO, planFeatures, planName, productLimitText, usePlans } from '../lib/plans.js';
import { Switch } from './ProductEditor.jsx';
import { Segmented } from './Segmented.jsx';
import { t } from '../i18n/index.js';

/**
 * Admin: choose a store's plan, then switch single features on or off for
 * this store only. value = { plan: ''|'basic'|..., features: {key: bool} }.
 */
export function StorePlanPicker({ value, onChange }) {
  const plansQuery = usePlans();
  const plans = plansQuery.data?.plans || [];
  const base = planFeatures(plans, value.plan);
  const current = plans.find((p) => p.id === value.plan);
  const pickPlan = (plan) => onChange({ plan, features: { ...planFeatures(plans, plan) } });
  const setFeature = (key, on) => onChange({ ...value, features: { ...value.features, [key]: on } });

  return (
    <div className="stack gap-md">
      <Segmented
        ariaLabel={t("Plan")}
        value={value.plan}
        onChange={pickPlan}
        options={[{ value: '', label: t("No plan") }, ...plans.map((p) => ({ value: p.id, label: planName(p) }))]}
      />
      <p className="field-hint">
        {value.plan
          ? `${productLimitText(current?.maxProducts)}. ${t("Switches that differ from the plan apply to this store only.")}`
          : t("No plan: the store keeps everything it had before plans, with no product limit.")}
      </p>
      <div className="plan-feature-list">
        {FEATURE_INFO.map((f) => {
          const on = value.features[f.key] ?? base[f.key];
          const own = !!on !== !!base[f.key];
          return (
            <div key={f.key} className="plan-feature-row">
              <Switch checked={on} onChange={(x) => setFeature(f.key, x)} title={f.label} help={f.help} />
              {own ? <span className="pill amber">{t("This store only")}</span> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** The store's own view: what its plan includes. */
export function MyPlan({ vendor }) {
  const features = vendor?.features || {};
  return (
    <div className="stack gap-sm">
      <p className="field-hint">
        {vendor?.plan ? t("Your plan: {0}.", { 0: planName({ name: vendor.planName || vendor.plan, nameAr: vendor.planNameAr }) }) : null}
        {' '}{vendor?.plan ? `${productLimitText(vendor.maxProducts)}. ` : ''}{t("To add a feature, ask Lavish Look.")}
      </p>
      <ul className="plan-checklist">
        {FEATURE_INFO.map((f) => {
          const on = !!features[f.key];
          const Icon = on ? Check : Lock;
          return (
            <li key={f.key} className={clsx(!on && 'off')}>
              <Icon size={14} /> <span>{f.label}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

