import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Copy, Edit, Percent, Plus, Search, Shuffle, Tag, Ticket, Trash2, Wallet } from 'lucide-react';
import { clsx } from 'clsx';
import { useApiClient } from '../lib/api.js';
import { useToast } from '../context/toast-context.js';
import { formatCurrencyStr, formatDate } from '../lib/formatters.jsx';
import { StatCard } from '../components/StatCard.jsx';
import { Modal, ConfirmDialog } from '../components/Modal.jsx';
import { SearchBox, Segmented } from '../components/Segmented.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/States.jsx';
import { t } from '../i18n/index.js';

const emptyForm = { code: '', discount_type: 'percentage', discount_value: '', min_purchase: '', expiry_date: '', vendor_id: '', active: true };
const CODE_RE = /^[A-Z0-9_-]{3,30}$/;

const couponState = (c) => {
  if (!c.active) return 'paused';
  if (c.expiry_date && new Date(`${String(c.expiry_date).slice(0, 10)}T23:59:59`) < new Date()) return 'expired';
  return 'live';
};
const STATE_PILL = { live: ['success', t("Live")], paused: ['subtle', t("Paused")], expired: ['danger', t("Expired")] };

const describe = (c) => {
  const v = Number(c.discount_value) || 0;
  const off = c.discount_type === 'percentage' ? t("{0}% off", { 0: v }) : t("{0} off", { 0: formatCurrencyStr(v) });
  const min = Number(c.min_purchase) > 0 ? t(" orders over {0}", { 0: formatCurrencyStr(c.min_purchase) }) : t(" any order");
  return `${off}${min}`;
};

const randomCode = () => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const arr = new Uint32Array(6);
  crypto.getRandomValues(arr);
  return `LAVISH${Array.from(arr, (n) => chars[n % chars.length]).join('')}`;
};

export function CouponsPage() {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const [tab, setTab] = useState('all');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [touched, setTouched] = useState(false);
  const [toDelete, setToDelete] = useState(null);

  const coupons = useQuery({ queryKey: ['coupons', api.base], queryFn: () => api.get('/coupons').then((d) => d.coupons || []) });
  const vendors = useQuery({ queryKey: ['vendors', api.base], queryFn: () => api.get('/vendors').then((d) => d.vendors || []) });
  const vendorName = useMemo(() => Object.fromEntries((vendors.data || []).map((v) => [v.id, v.name])), [vendors.data]);
  const list = useMemo(() => coupons.data || [], [coupons.data]);
  const counts = useMemo(() => list.reduce((a, c) => ({ ...a, [couponState(c)]: (a[couponState(c)] || 0) + 1 }), {}), [list]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return list.filter((c) => {
      if (tab !== 'all' && couponState(c) !== tab) return false;
      if (!q) return true;
      return [c.code, vendorName[c.vendor_id]].some((x) => String(x || '').toLowerCase().includes(q));
    });
  }, [list, tab, search, vendorName]);

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const errors = {};
  if (!CODE_RE.test(form.code)) errors.code = t("Use 3–30 capital letters, numbers, dashes or underscores.");
  else if (list.some((c) => c.code === form.code && c.id !== editing?.id)) errors.code = t("This code already exists.");
  const val = Number(form.discount_value);
  if (form.discount_value === '' || !(val > 0)) errors.discount_value = t("Enter a discount above 0.");
  else if (form.discount_type === 'percentage' && val > 100) errors.discount_value = t("A percentage can be at most 100.");
  if (form.min_purchase !== '' && Number(form.min_purchase) < 0) errors.min_purchase = t("Cannot be negative.");
  const shown = touched ? errors : {};

  const invalidate = () => qc.invalidateQueries({ queryKey: ['coupons'] });
  const onError = (err) => notify({ type: 'error', message: err?.data?.error || err.message });

  const save = useMutation({
    mutationFn: () => {
      const payload = {
        code: form.code,
        discount_type: form.discount_type,
        discount_value: Number(form.discount_value),
        min_purchase: Number(form.min_purchase) || 0,
        expiry_date: form.expiry_date || null,
        active: form.active ? 1 : 0,
      };
      if (!editing) payload.vendor_id = form.vendor_id || null;
      return editing ? api.patch(`/coupons/${editing.id}`, payload) : api.post('/coupons', payload);
    },
    onSuccess: () => {
      notify({ type: 'success', message: editing ? t("Promo code updated.") : t("Promo code {0} created.", { 0: form.code }) });
      setOpen(false);
      invalidate();
    },
    onError,
  });

  const toggle = useMutation({
    mutationFn: (c) => api.patch(`/coupons/${c.id}`, { active: c.active ? 0 : 1 }),
    onSuccess: (_d, c) => {
      notify({ type: 'success', message: `${c.code} ${c.active ? 'paused' : t("turned on")}.` });
      invalidate();
    },
    onError,
  });

  const remove = useMutation({
    mutationFn: (id) => api.del(`/coupons/${id}`),
    onSuccess: () => {
      notify({ type: 'success', message: t("Promo code deleted.") });
      setToDelete(null);
      invalidate();
    },
    onError: (err) => {
      setToDelete(null);
      onError(err);
    },
  });

  const openForm = (c) => {
    setEditing(c || null);
    setForm(
      c
        ? {
            code: c.code || '',
            discount_type: c.discount_type || 'percentage',
            discount_value: String(c.discount_value ?? ''),
            min_purchase: Number(c.min_purchase) ? String(c.min_purchase) : '',
            expiry_date: c.expiry_date ? String(c.expiry_date).slice(0, 10) : '',
            vendor_id: c.vendor_id || '',
            active: Boolean(c.active),
          }
        : { ...emptyForm, code: randomCode() },
    );
    setTouched(false);
    setOpen(true);
  };

  const submit = () => {
    setTouched(true);
    if (!Object.keys(errors).length) save.mutate();
  };

  const copy = async (code) => {
    try {
      await navigator.clipboard.writeText(code);
      notify({ type: 'success', message: t("{0} copied.", { 0: code }) });
    } catch {
      notify({ type: 'error', message: t("Could not copy.") });
    }
  };

  const loading = coupons.isLoading;

  return (
    <div className="stack gap-lg">
      <div className="cards-3 grid">
        <StatCard label={t("Live codes")} value={counts.live || 0} hint={t("Customers can use these now")} icon={Ticket} tone="success" loading={loading} onClick={() => setTab('live')} />
        <StatCard label={t("Paused")} value={counts.paused || 0} icon={Tag} loading={loading} onClick={() => setTab('paused')} />
        <StatCard label={t("Expired")} value={counts.expired || 0} icon={CalendarClock} tone={counts.expired ? 'danger' : 'neutral'} loading={loading} onClick={() => setTab('expired')} />
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">{t("Marketing")}</p>
            <h3>{t("Promo codes")}</h3>
          </div>
          <button type="button" className="btn brand" onClick={() => openForm(null)}><Plus size={16} /> {t("New promo code")}</button>
        </div>
        <div className="stack gap-md" style={{ marginBottom: 16 }}>
          <Segmented
            ariaLabel={t("Status")}
            value={tab}
            onChange={setTab}
            options={[
              { value: 'all', label: t("All"), count: list.length },
              { value: 'live', label: t("Live"), count: counts.live || 0 },
              { value: 'paused', label: t("Paused"), count: counts.paused || 0 },
              { value: 'expired', label: t("Expired"), count: counts.expired || 0 },
            ]}
          />
          <div className="toolbar"><SearchBox value={search} onChange={setSearch} placeholder={t("Code or store")} icon={Search} /></div>
        </div>

        {loading ? (
          <SkeletonRows rows={4} />
        ) : coupons.isError ? (
          <ErrorState error={coupons.error} onRetry={() => coupons.refetch()} />
        ) : !list.length ? (
          <EmptyState icon={Ticket} title={t("No promo codes yet")} message={t("Create a code like SUMMER25 that customers type at checkout.")} action={<button type="button" className="btn brand" onClick={() => openForm(null)}><Plus size={16} /> {t("New promo code")}</button>} />
        ) : !filtered.length ? (
          <EmptyState icon={Search} title={t("No matching codes")} compact />
        ) : (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr><th>{t("Code")}</th><th>{t("Discount")}</th><th>{t("Applies to")}</th><th>{t("Expires")}</th><th>{t("Status")}</th><th className="actions" /></tr>
              </thead>
              <tbody>
                {filtered.map((c) => {
                  const [tone, label] = STATE_PILL[couponState(c)];
                  return (
                    <tr key={c.id}>
                      <td>
                        <button type="button" className="row gap-sm" style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', font: 'inherit', color: 'inherit' }} onClick={() => copy(c.code)} title={t("Copy code")}>
                          <span className="sku" style={{ fontSize: 13, padding: '3px 8px', color: 'var(--ink)' }}>{c.code}</span>
                          <Copy size={13} className="muted" />
                        </button>
                      </td>
                      <td className="small-text">{describe(c)}</td>
                      <td className="truncate small-text">{c.vendor_id ? vendorName[c.vendor_id] || c.vendor_id : t("All stores")}</td>
                      <td className="nowrap small-text">{c.expiry_date ? formatDate(String(c.expiry_date).slice(0, 10)) : t("No end date")}</td>
                      <td><span className={`pill ${tone}`}>{label}</span></td>
                      <td className="actions">
                        <div className="row gap-xs" style={{ justifyContent: 'flex-end' }}>
                          <label className="switch" title={c.active ? t("Pause") : t("Turn on")}>
                            <input type="checkbox" checked={Boolean(c.active)} onChange={() => toggle.mutate(c)} aria-label={t("{0} on or off", { 0: c.code })} />
                          </label>
                          <button type="button" className="icon-btn" aria-label={t("Edit {0}", { 0: c.code })} onClick={() => openForm(c)}><Edit size={15} /></button>
                          <button type="button" className="icon-btn danger" aria-label={t("Delete {0}", { 0: c.code })} onClick={() => setToDelete(c)}><Trash2 size={15} /></button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal
        open={open}
        title={editing ? t("Edit {0}", { 0: editing.code }) : t("New promo code")}
        onClose={() => setOpen(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setOpen(false)}>{t("Cancel")}</button>
            <button type="button" className="btn brand" onClick={submit} disabled={save.isPending}>{save.isPending ? <span className="spinner" /> : null} {editing ? t("Save code") : t("Create code")}</button>
          </>
        }
      >
        <label className="label">
          {t("Code customers type")}
          <div className="input-group">
            <input className={clsx('input mono', shown.code && 'invalid')} value={form.code} maxLength={30} onChange={(e) => set({ code: e.target.value.toUpperCase().replace(/\s+/g, '') })} />
            <button type="button" className="btn ghost" style={{ borderRadius: 0 }} onClick={() => set({ code: randomCode() })}><Shuffle size={14} /> {t("New")}</button>
          </div>
          {shown.code ? <span className="field-error">{shown.code}</span> : null}
        </label>
        <div className="label">
          {t("Discount type")}
          <Segmented ariaLabel={t("Discount type")} value={form.discount_type} onChange={(v) => set({ discount_type: v })} options={[{ value: 'percentage', label: t("Percentage"), icon: Percent }, { value: 'fixed', label: t("Fixed amount"), icon: Wallet }]} />
        </div>
        <div className="form two">
          <label className="label">
            {t("Discount")}
            <div className="input-group">
              <input className={clsx('input', shown.discount_value && 'invalid')} type="number" min="0" step={form.discount_type === 'percentage' ? '1' : '0.001'} value={form.discount_value} onChange={(e) => set({ discount_value: e.target.value })} />
              <span className="input-addon" style={{ borderInlineEnd: 'none', borderInlineStart: '1px solid var(--border)' }}>{form.discount_type === 'percentage' ? '%' : t("OMR")}</span>
            </div>
            {shown.discount_value ? <span className="field-error">{shown.discount_value}</span> : null}
          </label>
          <label className="label">
            {t("Minimum order (optional)")}
            <div className="input-group">
              <span className="input-addon">{t("OMR")}</span>
              <input className={clsx('input', shown.min_purchase && 'invalid')} type="number" min="0" step="0.001" placeholder="0" value={form.min_purchase} onChange={(e) => set({ min_purchase: e.target.value })} />
            </div>
            {shown.min_purchase ? <span className="field-error">{shown.min_purchase}</span> : null}
          </label>
        </div>
        <div className="form two">
          <label className="label">
            {t("Last day (optional)")}
            <input className="input" type="date" value={form.expiry_date} onChange={(e) => set({ expiry_date: e.target.value })} />
          </label>
          <label className="label">
            {t("Applies to")}
            <select className="input" value={form.vendor_id} disabled={Boolean(editing)} onChange={(e) => set({ vendor_id: e.target.value })}>
              <option value="">{t("All stores")}</option>
              {(vendors.data || []).map((v) => <option key={v.id} value={v.id}>{v.name} {t("only")}</option>)}
            </select>
            {editing ? <span className="field-hint">{t("The store can't be changed after creating a code.")}</span> : <span className="field-hint">{t("A store code only discounts that store's items.")}</span>}
          </label>
        </div>
        <label className="switch">
          <input type="checkbox" checked={form.active} onChange={(e) => set({ active: e.target.checked })} />
          <span>{form.active ? t("On: customers can use it") : t("Paused: not usable yet")}</span>
        </label>
        <div className="card subtle row gap-md">
          <span className="activity-icon brand"><Ticket size={16} /></span>
          <div style={{ minWidth: 0 }}>
            <div className="mono font-bold">{form.code || t("CODE")}</div>
            <div className="muted xs">
              {describe({ ...form, discount_value: form.discount_value || 0 })}
              {form.vendor_id ? t(" at {0}", { 0: vendorName[form.vendor_id] }) : ''}
              {form.expiry_date ? t(", until {0}", { 0: formatDate(form.expiry_date) }) : ''}
            </div>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(toDelete)}
        title={t("Delete {0}?", { 0: toDelete?.code || 'code' })}
        message={t("Customers will no longer be able to use it. Orders that already used it keep their discount. To stop it temporarily, pause it instead.")}
        confirmLabel={t("Delete code")}
        danger
        busy={remove.isPending}
        onConfirm={() => remove.mutate(toDelete.id)}
        onCancel={() => setToDelete(null)}
      />
    </div>
  );
}
