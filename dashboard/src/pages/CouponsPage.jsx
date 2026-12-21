import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Copy, Edit, Info, Lock, Percent, Plus, Repeat, Search, Shuffle, Store, Tag, Ticket, Trash2, Users, Wallet, X } from 'lucide-react';
import { clsx } from 'clsx';
import { useApiClient } from '../lib/api.js';
import { useApp } from '../context/app-context.js';
import { useToast } from '../context/toast-context.js';
import { formatCurrencyStr, formatDateTime } from '../lib/formatters.jsx';
import { StatCard } from '../components/StatCard.jsx';
import { Modal, ConfirmDialog } from '../components/Modal.jsx';
import { ImageBox } from '../components/ImageBox.jsx';
import { SearchBox, Segmented } from '../components/Segmented.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/States.jsx';
import { t } from '../i18n/index.js';

// 1.32.0: discount codes for the admin AND for stores (when their plan has
// them). Each code has a start and end date and time, can be for some
// products only, for returning customers only, and can have use limits.
// 1.50.0: a Lavish code is for every store or chosen stores (Lavish pays); a
// store's code only its own products (the store pays). Both can be for
// everyone, returning customers or chosen customers, and once, a number of
// times or as often as each customer likes. One code per order, never two.

const emptyForm = {
  code: '', discount_type: 'percentage', discount_value: '', min_purchase: '', active: true,
  starts_at: '', ends_at: '', scope: 'all', product_ids: [], audience: 'everyone', max_uses: '',
  stores: 'all', vendor_ids: [], customer_ids: [], uses: 'once', per_customer_limit: '2', paid_by: null,
};
const CODE_RE = /^[A-Z0-9_-]{3,30}$/;

// <input type="datetime-local"> works in the browser's own time (Oman for
// the team); the server keeps ISO times.
const pad = (n) => String(n).padStart(2, '0');
const toLocalInput = (value) => {
  if (!value) return '';
  const raw = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return `${raw}T23:59`;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fromLocalInput = (value) => (value ? new Date(value).toISOString() : null);
const endOf = (c) => (c.expiry_date && /^\d{4}-\d{2}-\d{2}$/.test(String(c.expiry_date)) ? `${c.expiry_date}T23:59:59` : c.expiry_date);

const STATE_PILL = {
  live: ['success', t("Live")],
  scheduled: ['info', t("Starts later")],
  paused: ['subtle', t("Paused")],
  expired: ['danger', t("Ended")],
};

const describe = (c) => {
  const v = Number(c.discount_value) || 0;
  const off = c.discount_type === 'percentage' ? t("{0}% off", { 0: v }) : t("{0} off", { 0: formatCurrencyStr(v) });
  const min = Number(c.min_purchase) > 0 ? t(" orders over {0}", { 0: formatCurrencyStr(c.min_purchase) }) : '';
  return `${off}${min}`;
};

const randomCode = (prefix = 'LAVISH') => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const arr = new Uint32Array(5);
  crypto.getRandomValues(arr);
  return `${prefix}${Array.from(arr, (n) => chars[n % chars.length]).join('')}`;
};

// Quick choices for the end time.
const QUICK_ENDS = [
  { label: t("24 hours"), hours: 24 },
  { label: t("3 days"), hours: 72 },
  { label: t("1 week"), hours: 168 },
  { label: t("1 month"), hours: 720 },
];

export function CouponsPage() {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const { isVendor, vendorId } = useApp();
  const [tab, setTab] = useState('all');
  const [search, setSearch] = useState('');
  const [productSearch, setProductSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [touched, setTouched] = useState(false);
  const [toDelete, setToDelete] = useState(null);
  const [storeSearch, setStoreSearch] = useState('');
  const [customerSearch, setCustomerSearch] = useState('');
  const [customerNames, setCustomerNames] = useState({});

  const coupons = useQuery({ queryKey: ['coupons', api.base], queryFn: () => api.get('/coupons') });
  const allowed = !isVendor || coupons.data?.allowed !== false;
  const vendors = useQuery({ queryKey: ['vendors', api.base], queryFn: () => api.get('/vendors').then((d) => d.vendors || []), enabled: !isVendor });
  const vendorName = useMemo(() => Object.fromEntries((vendors.data || []).map((v) => [v.id, v.name])), [vendors.data]);
  // Products can be chosen for a store's own code, or a Lavish code for one store.
  const oneStore = form.stores === 'some' && form.vendor_ids.length === 1 ? form.vendor_ids[0] : '';
  const storeForProducts = isVendor ? vendorId : oneStore;
  const customerQuery = customerSearch.trim();
  const customerResults = useQuery({
    queryKey: ['coupon-customers', api.base, customerQuery],
    queryFn: () => api.get(`/coupons/customers?q=${encodeURIComponent(customerQuery)}`).then((d) => d.customers || []),
    enabled: open && form.audience === 'chosen',
  });
  const chosenLookup = useQuery({
    queryKey: ['coupon-customers-ids', api.base, editing?.id],
    queryFn: () => api.get(`/coupons/customers?ids=${encodeURIComponent((editing?.customer_ids || []).join(','))}`).then((d) => d.customers || []),
    enabled: open && Boolean(editing?.customer_ids?.length),
  });
  const nameOf = useMemo(() => {
    const out = { ...customerNames };
    [...(chosenLookup.data || []), ...(customerResults.data || [])].forEach((c) => { out[c.id] = c; });
    return out;
  }, [customerNames, chosenLookup.data, customerResults.data]);
  const shownStores = useMemo(() => {
    const q = storeSearch.trim().toLowerCase();
    const all = vendors.data || [];
    return q ? all.filter((v) => String(v.name || '').toLowerCase().includes(q)) : all;
  }, [vendors.data, storeSearch]);
  const products = useQuery({
    queryKey: ['coupon-products', api.base, storeForProducts],
    queryFn: () => api.get(`/products?vendorId=${encodeURIComponent(storeForProducts)}`).then((d) => d.products || []),
    enabled: open && Boolean(storeForProducts),
  });
  const list = useMemo(() => coupons.data?.coupons || [], [coupons.data]);
  const counts = useMemo(() => list.reduce((a, c) => ({ ...a, [c.state]: (a[c.state] || 0) + 1 }), {}), [list]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return list.filter((c) => {
      if (tab !== 'all' && c.state !== tab) return false;
      if (!q) return true;
      return [c.code, ...(c.vendor_ids || [c.vendor_id]).map((id) => vendorName[id])].some((x) => String(x || '').toLowerCase().includes(q));
    });
  }, [list, tab, search, vendorName]);

  const shownProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    const all = products.data || [];
    return q ? all.filter((p) => [p.name, p.sku].some((x) => String(x || '').toLowerCase().includes(q))) : all;
  }, [products.data, productSearch]);

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const errors = {};
  if (!CODE_RE.test(form.code)) errors.code = t("Use 3–30 capital letters, numbers, dashes or underscores.");
  else if (list.some((c) => c.code === form.code && c.id !== editing?.id)) errors.code = t("This code already exists.");
  const val = Number(form.discount_value);
  if (form.discount_value === '' || !(val > 0)) errors.discount_value = t("Enter a discount above 0.");
  else if (form.discount_type === 'percentage' && val > 100) errors.discount_value = t("A percentage can be at most 100.");
  if (form.min_purchase !== '' && Number(form.min_purchase) < 0) errors.min_purchase = t("Cannot be negative.");
  if (form.starts_at && form.ends_at && new Date(form.ends_at) <= new Date(form.starts_at)) errors.ends_at = t("The end must be after the start.");
  if (form.scope === 'some' && !form.product_ids.length) errors.product_ids = t("Choose at least one product.");
  if (form.max_uses !== '' && !(Number(form.max_uses) >= 1)) errors.max_uses = t("Enter 1 or more, or leave it empty.");
  if (!isVendor && form.stores === 'some' && !form.vendor_ids.length) errors.vendor_ids = t("Choose at least one store.");
  if (form.audience === 'chosen' && !form.customer_ids.length) errors.customer_ids = t("Choose at least one customer.");
  if (form.uses === 'limit' && !(Number(form.per_customer_limit) >= 2)) errors.per_customer_limit = t("Enter 2 or more.");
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
        starts_at: fromLocalInput(form.starts_at),
        ends_at: fromLocalInput(form.ends_at),
        active: form.active ? 1 : 0,
        audience: form.audience,
        max_uses: form.max_uses === '' ? null : Number(form.max_uses),
        per_customer_limit: form.uses === 'once' ? 1 : form.uses === 'limit' ? Number(form.per_customer_limit) : null,
        customer_ids: form.audience === 'chosen' ? form.customer_ids : [],
        product_ids: form.scope === 'some' && storeForProducts ? form.product_ids : [],
      };
      if (!isVendor) payload.vendor_ids = form.stores === 'some' ? form.vendor_ids : [];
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
      notify({ type: 'success', message: c.active ? t("{0} paused.", { 0: c.code }) : t("{0} turned on.", { 0: c.code }) });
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
    setProductSearch('');
    setStoreSearch('');
    setCustomerSearch('');
    setForm(
      c
        ? {
            code: c.code || '',
            discount_type: c.discount_type || 'percentage',
            discount_value: String(c.discount_value ?? ''),
            min_purchase: Number(c.min_purchase) ? String(c.min_purchase) : '',
            active: Boolean(c.active),
            starts_at: toLocalInput(c.starts_at),
            ends_at: toLocalInput(c.expiry_date),
            scope: c.product_ids?.length ? 'some' : 'all',
            product_ids: c.product_ids || [],
            audience: c.audience || 'everyone',
            max_uses: c.max_uses ? String(c.max_uses) : '',
            stores: c.vendor_ids?.length ? 'some' : 'all',
            vendor_ids: c.vendor_ids || [],
            customer_ids: c.customer_ids || [],
            uses: c.per_customer_limit === 1 ? 'once' : c.per_customer_limit ? 'limit' : 'many',
            per_customer_limit: c.per_customer_limit > 1 ? String(c.per_customer_limit) : '2',
            paid_by: c.paid_by || null,
          }
        : { ...emptyForm, code: randomCode(isVendor ? 'SALE' : 'LAVISH') },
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

  const toggleStore = (id) => set({
    vendor_ids: form.vendor_ids.includes(id) ? form.vendor_ids.filter((x) => x !== id) : [...form.vendor_ids, id],
    product_ids: [],
    scope: 'all',
  });
  const toggleCustomer = (c) => {
    setCustomerNames((m) => ({ ...m, [c.id]: c }));
    set({ customer_ids: form.customer_ids.includes(c.id) ? form.customer_ids.filter((x) => x !== c.id) : [...form.customer_ids, c.id] });
  };
  const customerLabel = (c) => (c ? c.name || c.email || c.phone : t("Customer"));

  const toggleProduct = (id) => set({
    product_ids: form.product_ids.includes(id) ? form.product_ids.filter((x) => x !== id) : [...form.product_ids, id],
  });
  const quickEnd = (hours) => {
    const from = form.starts_at ? new Date(form.starts_at) : new Date();
    set({ ends_at: toLocalInput(new Date(from.getTime() + hours * 3600 * 1000).toISOString()) });
  };

  const appliesTo = (c) => {
    const stores = c.vendor_ids?.length ? c.vendor_ids : c.vendor_id ? [c.vendor_id] : [];
    const where = isVendor ? t("My products")
      : !stores.length ? t("All stores")
        : stores.length === 1 ? vendorName[stores[0]] || stores[0]
          : t("{0} stores", { 0: stores.length });
    const n = c.product_ids?.length || 0;
    const which = n === 1 ? t("1 product") : n ? t("{0} products", { 0: n }) : where;
    const people = c.audience === 'customers' ? t("returning customers")
      : c.audience === 'chosen' ? (c.customer_ids?.length === 1 ? t("1 chosen customer") : t("{0} chosen customers", { 0: c.customer_ids?.length || 0 }))
        : null;
    return people ? `${which} · ${people}` : which;
  };

  const usesText = (limit) => (limit === 1 ? t("Once per customer") : limit ? t("{0} times per customer", { 0: limit }) : t("Many times per customer"));

  const when = (c) => {
    const start = c.starts_at ? formatDateTime(c.starts_at) : null;
    const end = c.expiry_date ? formatDateTime(endOf(c)) : null;
    if (start && end) return `${start} → ${end}`;
    if (end) return t("Until {0}", { 0: end });
    if (start) return t("From {0}", { 0: start });
    return t("No end date");
  };

  const loading = coupons.isLoading;
  const storeChosen = Boolean(storeForProducts);
  const formLimit = form.uses === 'once' ? 1 : form.uses === 'limit' ? Number(form.per_customer_limit) || null : null;

  return (
    <div className="stack gap-lg">
      {!allowed ? (
        <div className="locked-note">
          <Lock size={20} className="muted" />
          <div>
            <div className="font-bold">{t("Discount codes are not part of your plan")}</div>
            <div className="muted small-text">{t("Ask Lavish Look to add discount codes to your plan. Codes you made before are stopped until then; you can still pause or delete them.")}</div>
          </div>
        </div>
      ) : null}

      <div className="cards-3 grid">
        <StatCard label={t("Live codes")} value={counts.live || 0} hint={t("Customers can use these now")} icon={Ticket} tone="success" loading={loading} onClick={() => setTab('live')} />
        <StatCard label={t("Starts later")} value={counts.scheduled || 0} hint={t("Waiting for their start time")} icon={CalendarClock} loading={loading} onClick={() => setTab('scheduled')} />
        <StatCard label={t("Ended")} value={counts.expired || 0} icon={Tag} tone={counts.expired ? 'danger' : 'neutral'} loading={loading} onClick={() => setTab('expired')} />
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">{t("Marketing")}</p>
            <h3>{t("Discount codes")}</h3>
            {isVendor ? <p className="muted small-text">{t("Your codes only discount your own products. You pay the discount from your sales.")}</p> : null}
          </div>
          {allowed ? <button type="button" className="btn brand" onClick={() => openForm(null)}><Plus size={16} /> {t("New promo code")}</button> : null}
        </div>
        <div className="stack gap-md" style={{ marginBottom: 16 }}>
          <Segmented
            ariaLabel={t("Status")}
            value={tab}
            onChange={setTab}
            options={[
              { value: 'all', label: t("All"), count: list.length },
              { value: 'live', label: t("Live"), count: counts.live || 0 },
              { value: 'scheduled', label: t("Starts later"), count: counts.scheduled || 0 },
              { value: 'paused', label: t("Paused"), count: counts.paused || 0 },
              { value: 'expired', label: t("Ended"), count: counts.expired || 0 },
            ]}
          />
          <div className="toolbar"><SearchBox value={search} onChange={setSearch} placeholder={isVendor ? t("Code") : t("Code or store")} icon={Search} /></div>
        </div>

        {loading ? (
          <SkeletonRows rows={4} />
        ) : coupons.isError ? (
          <ErrorState error={coupons.error} onRetry={() => coupons.refetch()} />
        ) : !list.length ? (
          <EmptyState
            icon={Ticket}
            title={t("No promo codes yet")}
            message={t("Create a code like SUMMER25 that customers type at checkout.")}
            action={allowed ? <button type="button" className="btn brand" onClick={() => openForm(null)}><Plus size={16} /> {t("New promo code")}</button> : null}
          />
        ) : !filtered.length ? (
          <EmptyState icon={Search} title={t("No matching codes")} compact />
        ) : (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t("Code")}</th><th>{t("Discount")}</th><th>{t("Applies to")}</th><th>{t("When")}</th>
                  <th className="num">{t("Used")}</th><th>{t("Status")}</th><th className="actions" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((c) => {
                  const [tone, label] = STATE_PILL[c.state] || STATE_PILL.live;
                  return (
                    <tr key={c.id}>
                      <td>
                        <button type="button" className="row gap-sm" style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', font: 'inherit', color: 'inherit' }} onClick={() => copy(c.code)} title={t("Copy code")}>
                          <span className="sku" style={{ fontSize: 13, padding: '3px 8px', color: 'var(--ink)' }}>{c.code}</span>
                          <Copy size={13} className="muted" />
                        </button>
                      </td>
                      <td className="small-text">{describe(c)}</td>
                      <td className="small-text" style={{ maxWidth: 240 }}>
                        <div className="truncate">{appliesTo(c)}</div>
                        <div className="muted xs">{usesText(c.per_customer_limit)}{!isVendor ? ` · ${c.paid_by === 'store' ? t("store pays") : t("Lavish pays")}` : ''}</div>
                      </td>
                      <td className="small-text" style={{ minWidth: 160 }}>{when(c)}</td>
                      <td className="num small-text">{c.max_uses ? `${c.used} / ${c.max_uses}` : c.used}</td>
                      <td><span className={`pill ${tone}`}>{label}</span></td>
                      <td className="actions">
                        <div className="row gap-xs" style={{ justifyContent: 'flex-end' }}>
                          <label className="switch" title={c.active ? t("Pause") : t("Turn on")}>
                            <input type="checkbox" checked={Boolean(c.active)} disabled={!allowed && !c.active} onChange={() => toggle.mutate(c)} aria-label={t("{0} on or off", { 0: c.code })} />
                          </label>
                          {allowed ? <button type="button" className="icon-btn" aria-label={t("Edit {0}", { 0: c.code })} onClick={() => openForm(c)}><Edit size={15} /></button> : null}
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
        size="wide"
        title={editing ? t("Edit {0}", { 0: editing.code }) : t("New promo code")}
        onClose={() => setOpen(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setOpen(false)}>{t("Cancel")}</button>
            <button type="button" className="btn brand" onClick={submit} disabled={save.isPending}>{save.isPending ? <span className="spinner" /> : null} {editing ? t("Save code") : t("Create code")}</button>
          </>
        }
      >
        <section className="form-section">
          <div className="form-section-title"><Ticket size={15} /> {t("Code and discount")}</div>
          <label className="label">
            {t("Code customers type")}
            <div className="input-group">
              <input className={clsx('input mono', shown.code && 'invalid')} value={form.code} maxLength={30} onChange={(e) => set({ code: e.target.value.toUpperCase().replace(/\s+/g, '') })} />
              <button type="button" className="btn ghost" style={{ borderRadius: 0 }} onClick={() => set({ code: randomCode(isVendor ? 'SALE' : 'LAVISH') })}><Shuffle size={14} /> {t("New")}</button>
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
        </section>

        <section className="form-section">
          <div className="form-section-title"><CalendarClock size={15} /> {t("When it works")}</div>
          <div className="form two">
            <label className="label">
              {t("Starts")}
              <input className="input" type="datetime-local" value={form.starts_at} onChange={(e) => set({ starts_at: e.target.value })} />
              <span className="field-hint">{form.starts_at ? t("Customers can use it from this time.") : t("Empty = works right away.")}</span>
            </label>
            <label className="label">
              {t("Ends")}
              <input className={clsx('input', shown.ends_at && 'invalid')} type="datetime-local" value={form.ends_at} onChange={(e) => set({ ends_at: e.target.value })} />
              {shown.ends_at ? <span className="field-error">{shown.ends_at}</span> : <span className="field-hint">{form.ends_at ? t("It stops by itself at this time.") : t("Empty = no end.")}</span>}
            </label>
          </div>
          <div className="row gap-xs wrap">
            <span className="muted xs">{t("Lasts:")}</span>
            {QUICK_ENDS.map((q) => <button key={q.hours} type="button" className="chip" onClick={() => quickEnd(q.hours)}>{q.label}</button>)}
          </div>
        </section>

        <section className="form-section">
          <div className="form-section-title"><Store size={15} /> {isVendor ? t("Which products") : t("Which stores and products")}</div>
          {!isVendor ? (
            <>
              <Segmented
                ariaLabel={t("Which stores")}
                value={form.stores}
                onChange={(stores) => set({ stores, product_ids: [], scope: 'all' })}
                options={[{ value: 'all', label: t("All stores") }, { value: 'some', label: t("Stores I choose") }]}
              />
              {form.stores === 'some' ? (
                <div className="stack gap-sm">
                  <SearchBox value={storeSearch} onChange={setStoreSearch} placeholder={t("Search stores")} icon={Search} />
                  <div className="muted xs">{t("{0} chosen", { 0: form.vendor_ids.length })}</div>
                  <div className="coupon-products">
                    {vendors.isLoading ? <SkeletonRows rows={3} /> : shownStores.map((v) => (
                      <label key={v.id} className={clsx('coupon-product', form.vendor_ids.includes(v.id) && 'on')}>
                        <input type="checkbox" checked={form.vendor_ids.includes(v.id)} onChange={() => toggleStore(v.id)} />
                        <ImageBox src={v.logoUrl || v.logo_url} style={{ width: 36, height: 36 }} rounded={18} iconSize={14} />
                        <span className="truncate">{v.name}</span>
                      </label>
                    ))}
                  </div>
                  {shown.vendor_ids ? <span className="field-error">{shown.vendor_ids}</span> : null}
                </div>
              ) : null}
              <span className="field-hint">
                {form.paid_by === 'store'
                  ? t("Older code: the store pays this discount, as before.")
                  : form.stores === 'some' ? t("Works only on the chosen stores' products. Lavish Look pays the discount.") : t("Works on every product in the app. Lavish Look pays the discount.")}
              </span>
            </>
          ) : null}
          {storeChosen ? (
            <>
              <Segmented
                ariaLabel={t("Which products")}
                value={form.scope}
                onChange={(scope) => set({ scope })}
                options={[{ value: 'all', label: isVendor ? t("All my products") : t("All the store's products") }, { value: 'some', label: t("Only products I choose") }]}
              />
              {form.scope === 'some' ? (
                <div className="stack gap-sm">
                  <SearchBox value={productSearch} onChange={setProductSearch} placeholder={t("Search products")} icon={Search} />
                  <div className="muted xs">{t("{0} chosen", { 0: form.product_ids.length })}</div>
                  <div className="coupon-products">
                    {products.isLoading ? <SkeletonRows rows={3} /> : shownProducts.map((p) => (
                      <label key={p.id} className={clsx('coupon-product', form.product_ids.includes(p.id) && 'on')}>
                        <input type="checkbox" checked={form.product_ids.includes(p.id)} onChange={() => toggleProduct(p.id)} />
                        <ImageBox src={p.imageUrl || p.image_url} style={{ width: 36, height: 48 }} rounded={6} iconSize={14} />
                        <span className="truncate">{p.name}</span>
                        <span className="muted xs nowrap">{formatCurrencyStr(p.price)}</span>
                      </label>
                    ))}
                  </div>
                  {shown.product_ids ? <span className="field-error">{shown.product_ids}</span> : null}
                </div>
              ) : null}
            </>
          ) : null}
        </section>

        <section className="form-section">
          <div className="form-section-title"><Users size={15} /> {t("Who can use it")}</div>
          <Segmented
            ariaLabel={t("Who can use it")}
            value={form.audience}
            onChange={(audience) => set({ audience })}
            options={[
              { value: 'everyone', label: t("All customers") },
              { value: 'customers', label: isVendor ? t("Only my customers") : t("Only returning customers") },
              { value: 'chosen', label: t("Customers I choose") },
            ]}
          />
          {form.audience === 'customers' ? (
            <span className="field-hint">{isVendor ? t("Only signed-in customers who already paid for an order from this store.") : t("Only signed-in customers who already paid for an order on Lavish Look.")}</span>
          ) : null}
          {form.audience === 'chosen' ? (
            <div className="stack gap-sm">
              <span className="field-hint">{isVendor ? t("Only the customers you choose, from people who bought from your store. They must be signed in.") : t("Only the customers you choose. They must be signed in.")}</span>
              {form.customer_ids.length ? (
                <div className="chip-set">
                  {form.customer_ids.map((id) => (
                    <button key={id} type="button" className="chip selected" onClick={() => toggleCustomer({ id, ...nameOf[id] })} aria-label={t("Remove {0}", { 0: customerLabel(nameOf[id]) })}>
                      {customerLabel(nameOf[id])} <span className="chip-x"><X size={12} /></span>
                    </button>
                  ))}
                </div>
              ) : null}
              <SearchBox value={customerSearch} onChange={setCustomerSearch} placeholder={t("Search by name, email or mobile")} icon={Search} />
              <div className="coupon-products">
                {customerResults.isLoading ? <SkeletonRows rows={3} /> : !(customerResults.data || []).length ? (
                  <div className="muted xs" style={{ padding: 8 }}>{isVendor ? t("No customers found. Only people who bought from your store are shown.") : t("No customers found.")}</div>
                ) : customerResults.data.map((c) => (
                  <label key={c.id} className={clsx('coupon-product', form.customer_ids.includes(c.id) && 'on')}>
                    <input type="checkbox" checked={form.customer_ids.includes(c.id)} onChange={() => toggleCustomer(c)} />
                    <span className="truncate">
                      <span className="font-bold">{c.name || c.email}</span>
                      <span className="muted xs" style={{ display: 'block' }}>{[c.phone, c.name ? c.email : null].filter(Boolean).join(' · ')}</span>
                    </span>
                    <span className="muted xs nowrap">{c.orders === 1 ? t("1 order") : t("{0} orders", { 0: c.orders || 0 })}</span>
                  </label>
                ))}
              </div>
              <div className="muted xs">{t("{0} chosen", { 0: form.customer_ids.length })}</div>
              {shown.customer_ids ? <span className="field-error">{shown.customer_ids}</span> : null}
            </div>
          ) : null}

          <div className="form-section-title" style={{ marginTop: 8 }}><Repeat size={15} /> {t("Times each customer can use it")}</div>
          <Segmented
            ariaLabel={t("Times each customer can use it")}
            value={form.uses}
            onChange={(uses) => set({ uses })}
            options={[
              { value: 'once', label: t("Once") },
              { value: 'limit', label: t("A set number") },
              { value: 'many', label: t("As many as they like") },
            ]}
          />
          {form.uses === 'limit' ? (
            <label className="label" style={{ maxWidth: 220 }}>
              {t("Times per customer")}
              <input className={clsx('input', shown.per_customer_limit && 'invalid')} type="number" min="2" step="1" value={form.per_customer_limit} onChange={(e) => set({ per_customer_limit: e.target.value })} />
              {shown.per_customer_limit ? <span className="field-error">{shown.per_customer_limit}</span> : null}
            </label>
          ) : null}
          <span className="field-hint">{form.uses === 'many' ? t("Each customer can use it on every order.") : t("Customers must be signed in, so we can count their orders.")}</span>

          <div className="form two">
            <label className="label">
              {t("Total uses (optional)")}
              <input className={clsx('input', shown.max_uses && 'invalid')} type="number" min="1" placeholder={t("No limit")} value={form.max_uses} onChange={(e) => set({ max_uses: e.target.value })} />
              {shown.max_uses ? <span className="field-error">{shown.max_uses}</span> : <span className="field-hint">{t("For example the first 50 orders.")}</span>}
            </label>
          </div>
          <div className="row gap-sm muted xs" style={{ alignItems: 'flex-start' }}>
            <Info size={14} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{t("One code per order: a customer can never use two codes together, or a code with a loyalty reward.")}</span>
          </div>
          <label className="switch">
            <input type="checkbox" checked={form.active} onChange={(e) => set({ active: e.target.checked })} />
            <span>{form.active ? t("On: customers can use it") : t("Paused: not usable yet")}</span>
          </label>
        </section>

        <div className="card subtle row gap-md">
          <span className="activity-icon brand"><Ticket size={16} /></span>
          <div style={{ minWidth: 0 }}>
            <div className="mono font-bold">{form.code || t("CODE")}</div>
            <div className="muted xs">
              {describe({ ...form, discount_value: form.discount_value || 0 })}
              {' · '}
              {appliesTo({ vendor_ids: isVendor ? [vendorId] : form.stores === 'some' ? form.vendor_ids : [], product_ids: form.scope === 'some' && storeChosen ? form.product_ids : [], audience: form.audience, customer_ids: form.customer_ids })}
              {' · '}
              {usesText(formLimit)}
              {' · '}
              {when({ starts_at: fromLocalInput(form.starts_at), expiry_date: fromLocalInput(form.ends_at) })}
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
