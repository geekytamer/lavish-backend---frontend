// 1.48.0 (owner, 2026-12-21): where Lavish's money comes from, month by month:
// store subscriptions (Basic, Pro) and fees from orders (commission, Lavish
// services, gift fee). Admin only. Server: GET /admin/income?months=N.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useApiClient } from '../lib/api.js';
import { Segmented } from '../components/Segmented.jsx';
import { ErrorState, SkeletonRows } from '../components/States.jsx';
import { formatCurrencyStr } from '../lib/formatters.jsx';
import { getLang, t } from '../i18n/index.js';

const PARTS = [
  { key: 'basic', label: t("Basic subscriptions"), color: '#c7a2f0', get: (r) => r.plans.basic || 0 },
  { key: 'pro', label: t("Pro subscriptions"), color: '#9255c8', get: (r) => r.plans.pro || 0 },
  { key: 'features', label: t("Single features"), color: '#6d4aa0', get: (r) => (r.features || 0) + (r.otherPlans || 0), hideWhenZero: true },
  { key: 'commission', label: t("Commission on orders"), color: '#2f9e8f', get: (r) => r.commission || 0 },
  { key: 'services', label: t("Delivery & packing by Lavish"), color: '#f0a35e', get: (r) => r.services || 0, hideWhenZero: true },
  { key: 'gifts', label: t("Gift service fee"), color: '#e07aa8', get: (r) => r.gifts || 0 },
];

const monthName = (ym) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString(getLang() === 'ar' ? 'ar-OM' : 'en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

function Bar({ row, max, height = 16 }) {
  const total = PARTS.reduce((s, p) => s + p.get(row), 0);
  return (
    <div style={{ display: 'flex', height, borderRadius: 999, overflow: 'hidden', background: 'var(--panel-2)', width: `${max ? Math.max(2, (total / max) * 100) : 100}%` }}>
      {PARTS.map((p) => {
        const v = p.get(row);
        return v > 0 ? <span key={p.key} title={`${p.label}: ${formatCurrencyStr(v)}`} style={{ width: `${(v / (total || 1)) * 100}%`, background: p.color }} /> : null;
      })}
    </div>
  );
}

export function IncomePage() {
  const api = useApiClient();
  const [months, setMonths] = useState(6);
  const query = useQuery({ queryKey: ['income', api.base, months], queryFn: () => api.get(`/admin/income?months=${months}`) });

  if (query.isLoading) return <div className="card"><SkeletonRows rows={6} /></div>;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;
  const { months: rows, totals } = query.data;
  const sumRow = { ...totals, plans: totals.plans };
  const parts = PARTS.filter((p) => !p.hideWhenZero || p.get(sumRow) > 0);
  const max = Math.max(...rows.map((r) => r.total), 0);

  return (
    <div className="stack gap-lg">
      <div className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">{t("Overview")}</p>
            <h3>{t("Where the money comes from")}</h3>
            <p className="muted small-text">{t("Subscriptions count on the day the store pays. Fees count when the order is paid.")}</p>
          </div>
          <Segmented
            ariaLabel={t("Months")}
            value={months}
            onChange={setMonths}
            options={[3, 6, 12].map((m) => ({ value: m, label: t("{0} months", { 0: m }) }))}
          />
        </div>
        <div className="row gap-md" style={{ flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <div>
            <span className="muted xs">{t("Lavish income, last {0} months", { 0: months })}</span>
            <div style={{ fontSize: 28, fontWeight: 800 }}>{formatCurrencyStr(totals.total)}</div>
          </div>
          <div className="row gap-md" style={{ flexWrap: 'wrap' }}>
            <span><span className="muted xs">{t("Subscriptions")}</span> <b>{formatCurrencyStr(totals.subscriptions)}</b></span>
            <span><span className="muted xs">{t("Fees from orders")}</span> <b>{formatCurrencyStr(totals.orderFees)}</b></span>
          </div>
        </div>
        <div className="mt-sm"><Bar row={sumRow} max={0} /></div>
      </div>

      <div className="cards-auto gap-md" style={{ display: 'grid', gap: 12 }}>
        {parts.map((p) => (
          <div key={p.key} className="card">
            <span className="muted xs"><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 3, background: p.color, marginInlineEnd: 6 }} />{p.label}</span>
            <div style={{ fontSize: 20, fontWeight: 800, marginTop: 4 }}>{formatCurrencyStr(p.get(sumRow))}</div>
          </div>
        ))}
      </div>

      <div className="card">
        <h3>{t("By month")}</h3>
        <div className="stack gap-sm mt-sm">
          {[...rows].reverse().map((r) => (
            <div key={r.month} className="stack" style={{ gap: 4 }}>
              <div className="row gap-sm" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <b>{monthName(r.month)}</b>
                <span className="muted xs">
                  {t("Subscriptions")} {formatCurrencyStr(r.subscriptions)} · {t("Fees from orders")} {formatCurrencyStr(r.orderFees)} · <b>{formatCurrencyStr(r.total)}</b>
                </span>
              </div>
              <Bar row={r} max={max} height={14} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
