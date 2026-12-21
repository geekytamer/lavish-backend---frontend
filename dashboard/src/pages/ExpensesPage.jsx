// 1.45.0 (owner, 2026-12-21): Lavish Look's own running costs (server,
// WhatsApp, domain, marketing, Claude...): what each costs, how often, when
// the next payment or renewal is, and every payment made ("invoices").
// Admin only. The amounts are typed here by the owner, never in the code.
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarClock, CheckCircle2, Download, Edit, ExternalLink, Plus, Receipt, Repeat, Trash2, Wallet,
} from 'lucide-react';
import { useApiClient, errorMessage } from '../lib/api.js';
import { useToast } from '../context/toast-context.js';
import { Modal, ConfirmDialog } from '../components/Modal.jsx';
import { StatCard } from '../components/StatCard.jsx';
import { Segmented } from '../components/Segmented.jsx';
import { Switch } from '../components/ProductEditor.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/States.jsx';
import { formatCurrency, formatDate } from '../lib/formatters.jsx';
import { downloadCsv } from '../lib/invoice.js';
import { t } from '../i18n/index.js';

const CATEGORY_LABELS = {
  server: t("Server & hosting"),
  domain: t("Domain"),
  whatsapp: t("WhatsApp"),
  email: t("Email"),
  marketing: t("Marketing"),
  ai: t("AI (Claude)"),
  apps: t("App stores"),
  design: t("Design"),
  other: t("Other"),
};
const CYCLE_LABELS = {
  monthly: t("Every month"),
  quarterly: t("Every 3 months"),
  halfyearly: t("Every 6 months"),
  yearly: t("Every year"),
  '2years': t("Every 2 years"),
  '3years': t("Every 3 years"),
  '5years': t("Every 5 years"),
  once: t("One time"),
};

// Ready-made starts for the usual costs: names and billing pages only.
// The owner types the price and the date.
const QUICK = [
  { name: 'DigitalOcean server', provider: 'DigitalOcean', category: 'server', cycle: 'monthly', currency: 'USD', link: 'https://cloud.digitalocean.com/account/billing' },
  { name: 'WhatsApp (360dialog)', provider: '360dialog', category: 'whatsapp', cycle: 'monthly', currency: 'USD', link: 'https://hub.360dialog.com' },
  { name: 'lavishlook.app domain', provider: 'GoDaddy', category: 'domain', cycle: 'yearly', currency: 'USD', link: 'https://account.godaddy.com/products' },
  { name: 'Claude', provider: 'Anthropic', category: 'ai', cycle: 'monthly', currency: 'USD', link: 'https://claude.ai/settings/billing' },
  { name: 'Email (Resend)', provider: 'Resend', category: 'email', cycle: 'monthly', currency: 'USD', link: 'https://resend.com/settings/billing' },
  { name: 'Marketing', provider: '', category: 'marketing', cycle: 'monthly', currency: 'OMR', link: '' },
];

const blank = {
  name: '', provider: '', category: 'other', amount: '', currency: 'OMR', cycle: 'monthly',
  nextDue: '', autoRenew: true, link: '', note: '', active: true,
};
// Light purple pill (".pill.brand" clashes with the sidebar's ".brand").
const purplePill = { background: 'var(--brand-soft)', color: 'var(--brand-ink)', textTransform: 'none' };
const asTyped = { textTransform: 'none' };
const todayStr = () => new Date().toISOString().slice(0, 10);

const money = (amount, currency) => (currency === 'OMR'
  ? formatCurrency(amount)
  : <span className="nowrap">{Number(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {currency === 'USD' ? '$' : currency}</span>);

// Same day one cycle later (31st -> month end), to show what "Paid" will do.
function nextDate(ymd, cycle) {
  const months = { monthly: 1, quarterly: 3, halfyearly: 6, yearly: 12, '2years': 24, '3years': 36, '5years': 60 }[cycle];
  if (!ymd || !months) return null;
  const [y, m, d] = ymd.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}

function DuePill({ e }) {
  if (!e.active) return <span className="pill subtle" style={asTyped}>{e.cycle === 'once' ? t("Paid") : t("Stopped")}</span>;
  const d = e.daysLeft;
  if (d == null) return null;
  if (d < 0) return <span className="pill danger" style={asTyped}>{d === -1 ? t("1 day late") : t("{0} days late", { 0: -d })}</span>;
  if (d === 0) return <span className="pill danger" style={asTyped}>{t("Today")}</span>;
  if (d <= 7) return <span className="pill amber" style={asTyped}>{d === 1 ? t("Tomorrow") : t("In {0} days", { 0: d })}</span>;
  if (d <= 30) return <span className="pill info" style={asTyped}>{t("In {0} days", { 0: d })}</span>;
  return <span className="pill subtle" style={asTyped}>{t("In {0} days", { 0: d })}</span>;
}

export function ExpensesPage() {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const [tab, setTab] = useState('costs');
  const [form, setForm] = useState(null); // null = closed
  const [editing, setEditing] = useState(null);
  const [paying, setPaying] = useState(null);
  const [toDelete, setToDelete] = useState(null);
  const [payToDelete, setPayToDelete] = useState(null);

  const key = ['admin-expenses', api.base];
  const q = useQuery({ queryKey: key, queryFn: () => api.get('/admin/expenses') });
  const data = q.data;
  const list = useMemo(() => data?.expenses || [], [data]);
  const payments = data?.payments || [];
  const s = data?.summary;
  const onDone = (msg) => (res) => {
    qc.setQueryData(key, res);
    notify({ type: 'success', message: msg });
  };
  const onError = (e) => notify({ type: 'error', message: errorMessage(e) });

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: form.name.trim(), provider: form.provider.trim() || null, category: form.category,
        amount: Number(form.amount), currency: form.currency, cycle: form.cycle, nextDue: form.nextDue,
        autoRenew: form.autoRenew, link: form.link.trim() || null, note: form.note.trim() || null, active: form.active,
      };
      return editing ? api.patch(`/admin/expenses/${editing.id}`, body) : api.post('/admin/expenses', body);
    },
    onSuccess: (res) => { onDone(t("Saved"))(res); setForm(null); },
    onError,
  });
  const pay = useMutation({
    mutationFn: () => api.post(`/admin/expenses/${paying.expense.id}/paid`, {
      paidOn: paying.paidOn, amount: paying.amount === '' ? null : Number(paying.amount),
      reference: paying.reference.trim() || null, note: paying.note.trim() || null, moveDate: paying.moveDate,
    }),
    onSuccess: (res) => { onDone(t("Payment saved"))(res); setPaying(null); },
    onError,
  });
  const remove = useMutation({
    mutationFn: (id) => api.del(`/admin/expenses/${id}`),
    onSuccess: (res) => { onDone(t("Deleted"))(res); setToDelete(null); },
    onError,
  });
  const removePayment = useMutation({
    mutationFn: (id) => api.del(`/admin/expense-payments/${id}`),
    onSuccess: (res) => { onDone(t("Deleted"))(res); setPayToDelete(null); },
    onError,
  });

  const open = (e, preset) => {
    setEditing(e || null);
    setForm(e ? {
      name: e.name, provider: e.provider || '', category: e.category, amount: String(e.amount), currency: e.currency,
      cycle: e.cycle, nextDue: e.nextDue || '', autoRenew: e.autoRenew, link: e.link || '', note: e.note || '', active: e.active,
    } : { ...blank, ...(preset || {}) });
  };
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const amountOk = form && form.amount !== '' && Number(form.amount) >= 0;
  const canSave = form && form.name.trim() && amountOk && form.nextDue;

  const exportCsv = () => downloadCsv(`lavish-expense-payments-${todayStr()}.csv`, [
    [t("Paid on"), t("Cost"), t("Type"), t("Amount"), t("Currency"), t("In OMR"), t("Invoice number"), t("Note")],
    ...payments.map((p) => [p.paidOn, p.name, CATEGORY_LABELS[p.category] || p.category || '', p.amount, p.currency, p.amountOmr, p.reference || '', p.note || '']),
  ]);

  if (q.isLoading) return <div className="card"><SkeletonRows rows={6} /></div>;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;

  return (
    <div className="stack gap-lg">
      <div className="cards-4 grid">
        <StatCard label={t("Each month")} value={formatCurrency(s.perMonthOmr)} hint={t("Running costs, about")} icon={Wallet} />
        <StatCard label={t("Each year")} value={formatCurrency(s.perYearOmr)} hint={t("Running costs, about")} icon={Repeat} />
        <StatCard
          label={t("Next payment")}
          value={s.next ? formatDate(s.next.nextDue) : '—'}
          hint={s.next ? s.next.name : t("Nothing to pay")}
          icon={CalendarClock}
          tone={s.overdue ? 'danger' : s.dueSoon ? 'amber' : 'neutral'}
          onClick={() => setTab('costs')}
        />
        <StatCard label={t("Paid this year")} value={formatCurrency(s.paidThisYearOmr)} hint={t("{0} payments", { 0: payments.length })} icon={Receipt} tone="success" onClick={() => setTab('payments')} />
      </div>

      {s.overdue || s.dueSoon ? (
        <div className="card" role="status" style={{ background: s.overdue ? 'var(--danger-soft)' : 'var(--warning-soft)' }}>
          <p className="small-text">
            <CalendarClock size={15} />{' '}
            {s.overdue ? t("Late: {0}. Pay, then press Paid.", { 0: s.overdue }) : null}{' '}
            {s.dueSoon ? t("Due in the next 14 days: {0}.", { 0: s.dueSoon }) : null}
          </p>
        </div>
      ) : null}

      <div className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">{t("Lavish Look costs")}</p>
            <h3>{t("Expenses")}</h3>
            <p className="muted xs">{t("What Lavish Look pays to run: how much, how often, and when it renews. Amounts in dollars are shown in OMR too (1 $ = {0} OMR).", { 0: data.usdToOmr })}</p>
          </div>
          <div className="row gap-xs">
            {tab === 'payments' ? (
              <button type="button" className="btn small" onClick={exportCsv} disabled={!payments.length}><Download size={14} /> {t("Export CSV")}</button>
            ) : null}
            <button type="button" className="btn brand" onClick={() => open(null)}><Plus size={16} /> {t("Add expense")}</button>
          </div>
        </div>

        <div style={{ marginBottom: 16 }}>
          <Segmented
            ariaLabel={t("Expenses")}
            value={tab}
            onChange={setTab}
            options={[
              { value: 'costs', label: t("Running costs"), count: list.length },
              { value: 'payments', label: t("Payments & invoices"), count: payments.length },
            ]}
          />
        </div>

        {tab === 'costs' ? (
          !list.length ? (
            <EmptyState
              icon={Wallet}
              title={t("No expenses yet")}
              message={t("Add what you pay for: the server, WhatsApp, the domain, marketing, Claude. Pick one below to start.")}
              action={(
                <div className="row gap-xs wrap" style={{ justifyContent: 'center' }}>
                  {QUICK.map((p) => <button key={p.name} type="button" className="btn small" onClick={() => open(null, p)}><Plus size={13} /> {p.name}</button>)}
                </div>
              )}
            />
          ) : (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t("Expense")}</th>
                    <th className="num">{t("Cost")}</th>
                    <th>{t("Next payment")}</th>
                    <th>{t("Renewal")}</th>
                    <th className="actions" />
                  </tr>
                </thead>
                <tbody>
                  {list.map((e) => (
                    <tr key={e.id} style={e.active ? undefined : { opacity: 0.6 }}>
                      <td>
                        <div className="font-bold">{e.name}</div>
                        <div className="row gap-xs wrap">
                          <span className="pill" style={purplePill}>{CATEGORY_LABELS[e.category] || e.category}</span>
                          {e.provider ? <span className="muted xs">{e.provider}</span> : null}
                        </div>
                        {e.note ? <div className="muted xs" style={{ maxWidth: 280 }}>{e.note}</div> : null}
                      </td>
                      <td className="num">
                        <div className="font-bold">{money(e.amount, e.currency)}</div>
                        <div className="muted xs">{CYCLE_LABELS[e.cycle]}</div>
                        {e.currency !== 'OMR' ? <div className="muted xs">≈ {formatCurrency(e.amountOmr)}</div> : null}
                      </td>
                      <td>
                        <div className="nowrap">{e.active && e.nextDue ? formatDate(e.nextDue) : '—'}</div>
                        <DuePill e={e} />
                      </td>
                      <td className="small-text">
                        {e.cycle === 'once' ? t("No renewal") : e.autoRenew ? t("Renews by itself") : t("I renew it myself")}
                        {e.lastPaidOn ? <div className="muted xs">{t("Last paid {0}", { 0: formatDate(e.lastPaidOn) })}</div> : null}
                      </td>
                      <td className="actions">
                        <div className="row gap-xs" style={{ justifyContent: 'flex-end' }}>
                          {e.active ? (
                            <button type="button" className="btn small" onClick={() => setPaying({ expense: e, paidOn: todayStr(), amount: String(e.amount), reference: '', note: '', moveDate: true })}>
                              <CheckCircle2 size={14} /> {t("Paid")}
                            </button>
                          ) : null}
                          {e.link ? (
                            <a className="icon-btn" href={e.link} target="_blank" rel="noopener noreferrer" title={t("Open billing page")} aria-label={t("Open billing page of {0}", { 0: e.name })}><ExternalLink size={15} /></a>
                          ) : null}
                          <button type="button" className="icon-btn" aria-label={t("Edit {0}", { 0: e.name })} onClick={() => open(e)}><Edit size={15} /></button>
                          <button type="button" className="icon-btn danger" aria-label={t("Delete {0}", { 0: e.name })} onClick={() => setToDelete(e)}><Trash2 size={15} /></button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : !payments.length ? (
          <EmptyState icon={Receipt} title={t("No payments yet")} message={t("Press Paid on an expense when you pay it. It is saved here with its invoice number.")} />
        ) : (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t("Paid on")}</th>
                  <th>{t("Expense")}</th>
                  <th className="num">{t("Amount")}</th>
                  <th>{t("Invoice number")}</th>
                  <th className="actions" />
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="nowrap">{formatDate(p.paidOn)}</td>
                    <td>
                      <div className="font-bold">{p.name}</div>
                      {p.note ? <div className="muted xs">{p.note}</div> : null}
                    </td>
                    <td className="num">
                      <div className="font-bold">{money(p.amount, p.currency)}</div>
                      {p.currency !== 'OMR' ? <div className="muted xs">≈ {formatCurrency(p.amountOmr)}</div> : null}
                    </td>
                    <td className="mono small-text">{p.reference || '—'}</td>
                    <td className="actions">
                      <button type="button" className="icon-btn danger" aria-label={t("Delete payment")} onClick={() => setPayToDelete(p)}><Trash2 size={15} /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal
        open={!!form}
        title={editing ? t("Edit {0}", { 0: editing.name }) : t("Add expense")}
        onClose={() => setForm(null)}
        footer={(
          <>
            <button type="button" className="btn" onClick={() => setForm(null)}>{t("Cancel")}</button>
            <button type="button" className="btn brand" disabled={save.isPending || !canSave} onClick={() => save.mutate()}>
              {save.isPending ? <span className="spinner" /> : null} {t("Save")}
            </button>
          </>
        )}
      >
        {form ? (
          <div className="form">
            {!editing && !form.name ? (
              <div className="row gap-xs wrap">
                {QUICK.map((p) => <button key={p.name} type="button" className="pill clickable" style={purplePill} onClick={() => set(p)}>{p.name}</button>)}
              </div>
            ) : null}
            <div className="form two">
              <label className="label">{t("What is it")}<input className="input" maxLength={60} value={form.name} placeholder={t("e.g. Instagram ads")} onChange={(e) => set({ name: e.target.value })} /></label>
              <label className="label">{t("Paid to")}<input className="input" maxLength={60} value={form.provider} placeholder={t("Company (optional)")} onChange={(e) => set({ provider: e.target.value })} /></label>
            </div>
            <div className="form two">
              <label className="label">{t("Type")}
                <select className="input" value={form.category} onChange={(e) => set({ category: e.target.value })}>
                  {Object.entries(CATEGORY_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                </select>
              </label>
              <label className="label">{t("How often")}
                <select className="input" value={form.cycle} onChange={(e) => set({ cycle: e.target.value })}>
                  {Object.entries(CYCLE_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                </select>
              </label>
            </div>
            <div className="form two">
              <label className="label">{t("Cost")}
                <input className="input" type="number" min="0" step="0.001" inputMode="decimal" dir="ltr" value={form.amount} onChange={(e) => set({ amount: e.target.value })} />
              </label>
              <label className="label">{t("Currency")}
                <select className="input" value={form.currency} onChange={(e) => set({ currency: e.target.value })}>
                  <option value="OMR">{t("OMR")}</option>
                  <option value="USD">{t("US dollar ($)")}</option>
                </select>
              </label>
            </div>
            <label className="label">{form.cycle === 'once' ? t("Pay by") : t("Next payment or renewal")}
              <input className="input" type="date" value={form.nextDue} onChange={(e) => set({ nextDue: e.target.value })} />
            </label>
            {form.cycle !== 'once' ? (
              <Switch checked={form.autoRenew} onChange={(on) => set({ autoRenew: on })} title={t("Renews by itself")} help={t("The card is charged by itself. Turn off if you must renew it yourself.")} />
            ) : null}
            <label className="label">{t("Billing page link")}<input className="input" dir="ltr" maxLength={300} placeholder="https://" value={form.link} onChange={(e) => set({ link: e.target.value })} /></label>
            <label className="label">{t("Note")}<textarea className="input" rows={2} maxLength={500} value={form.note} onChange={(e) => set({ note: e.target.value })} /></label>
            {editing ? (
              <Switch checked={form.active} onChange={(on) => set({ active: on })} title={t("Still paying")} help={t("Turn off when you stop it. It stays in the list but is not counted.")} />
            ) : null}
          </div>
        ) : null}
      </Modal>

      <Modal
        open={!!paying}
        size="narrow"
        title={t("Paid: {0}", { 0: paying?.expense.name || '' })}
        onClose={() => setPaying(null)}
        footer={(
          <>
            <button type="button" className="btn" onClick={() => setPaying(null)}>{t("Cancel")}</button>
            <button type="button" className="btn brand" disabled={pay.isPending || !paying?.paidOn} onClick={() => pay.mutate()}>
              {pay.isPending ? <span className="spinner" /> : <CheckCircle2 size={15} />} {t("Save payment")}
            </button>
          </>
        )}
      >
        {paying ? (
          <div className="form">
            <div className="form two">
              <label className="label">{t("Paid on")}<input className="input" type="date" value={paying.paidOn} onChange={(e) => setPaying({ ...paying, paidOn: e.target.value })} /></label>
              <label className="label">{t("Amount ({0})", { 0: paying.expense.currency === 'USD' ? '$' : t("OMR") })}
                <input className="input" type="number" min="0" step="0.001" dir="ltr" value={paying.amount} onChange={(e) => setPaying({ ...paying, amount: e.target.value })} />
              </label>
            </div>
            <label className="label">{t("Invoice number")}<input className="input" dir="ltr" maxLength={80} placeholder={t("Optional")} value={paying.reference} onChange={(e) => setPaying({ ...paying, reference: e.target.value })} /></label>
            <label className="label">{t("Note")}<input className="input" maxLength={300} placeholder={t("Optional")} value={paying.note} onChange={(e) => setPaying({ ...paying, note: e.target.value })} /></label>
            <Switch
              checked={paying.moveDate}
              onChange={(on) => setPaying({ ...paying, moveDate: on })}
              title={paying.expense.cycle === 'once' ? t("Mark it as done") : t("Move the next payment date")}
              help={paying.expense.cycle === 'once' ? null : t("Next payment becomes {0}.", { 0: formatDate(nextDate(paying.expense.nextDue || paying.paidOn, paying.expense.cycle)) })}
            />
          </div>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={!!toDelete}
        title={t("Delete {0}?", { 0: toDelete?.name || '' })}
        message={t("Payments already saved stay in Payments & invoices.")}
        confirmLabel={t("Delete")}
        danger
        busy={remove.isPending}
        onConfirm={() => remove.mutate(toDelete.id)}
        onCancel={() => setToDelete(null)}
      />
      <ConfirmDialog
        open={!!payToDelete}
        title={t("Delete this payment?")}
        message={payToDelete ? `${payToDelete.name}, ${formatDate(payToDelete.paidOn)}` : ''}
        confirmLabel={t("Delete")}
        danger
        busy={removePayment.isPending}
        onConfirm={() => removePayment.mutate(payToDelete.id)}
        onCancel={() => setPayToDelete(null)}
      />
    </div>
  );
}
