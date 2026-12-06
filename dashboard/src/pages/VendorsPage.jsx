import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Eye, KeyRound, Mail, Phone, Plus, Search, Store, Trash2, X } from 'lucide-react';
import { clsx } from 'clsx';
import { useApiClient, uploadFile } from '../lib/api.js';
import { useToast } from '../context/toast-context.js';
import { IMAGE_SPECS } from '../lib/images.js';
import { validateEmail, validateInstagram, validatePhone } from '../lib/validation.js';
import { Modal, ConfirmDialog } from '../components/Modal.jsx';
import { ImageBox } from '../components/ImageBox.jsx';
import { StatusPill } from '../components/StatusPill.jsx';
import { SearchBox, Segmented } from '../components/Segmented.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/States.jsx';
import { VendorStatusActions } from '../components/VendorStatusActions.jsx';
import { useImageCropper } from '../components/ImageCropper.jsx';

const emptyForm = {
  name: '',
  email: '',
  password: '',
  status: 'active',
  description: '',
  tags: [],
  phone: '',
  contact_email: '',
  instagram: '',
  location_text: '',
};

const randomPassword = () => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const arr = new Uint32Array(12);
  crypto.getRandomValues(arr);
  return Array.from(arr, (n) => chars[n % chars.length]).join('');
};

function validateNew(form) {
  const e = {};
  if (!form.name.trim()) e.name = 'Enter the store name.';
  if (!form.email.trim()) e.email = 'Enter the email the merchant will sign in with.';
  else if (validateEmail(form.email)) e.email = validateEmail(form.email);
  if (form.password.length < 8) e.password = 'Use at least 8 characters, or press Generate.';
  if (validatePhone(form.phone)) e.phone = validatePhone(form.phone);
  if (validateEmail(form.contact_email)) e.contact_email = validateEmail(form.contact_email);
  if (validateInstagram(form.instagram)) e.instagram = validateInstagram(form.instagram);
  return e;
}

export function VendorsPage() {
  const api = useApiClient();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { notify } = useToast();
  const [params] = useSearchParams();
  const [tab, setTab] = useState(params.get('status') || 'all');
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [touched, setTouched] = useState(false);
  const [images, setImages] = useState({});
  const [imageError, setImageError] = useState('');
  const [created, setCreated] = useState(null);
  const [toDelete, setToDelete] = useState(null);
  const [customTag, setCustomTag] = useState('');
  const { cropFile, cropperModal } = useImageCropper();

  const vendors = useQuery({ queryKey: ['vendors', api.base], queryFn: () => api.get('/vendors').then((d) => d.vendors || []) });
  const tagsQuery = useQuery({ queryKey: ['vendor-tags', api.base], queryFn: () => api.get('/content/vendor-tags').then((d) => d.tags || []) });

  const list = useMemo(() => vendors.data || [], [vendors.data]);
  const counts = useMemo(() => list.reduce((acc, v) => ({ ...acc, [v.status || 'active']: (acc[v.status || 'active'] || 0) + 1 }), {}), [list]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return list.filter((v) => {
      if (tab !== 'all' && (v.status || 'active') !== tab) return false;
      if (!q) return true;
      return [v.name, v.id, v.email, v.phone, v.location_text, ...(v.tags || [])].some((x) => String(x || '').toLowerCase().includes(q));
    });
  }, [list, tab, search]);

  const errors = validateNew(form);
  const shown = touched ? errors : {};
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const create = useMutation({
    mutationFn: async () => {
      const body = {
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
        status: form.status,
        description: form.description.trim(),
        tags: form.tags,
      };
      if (form.phone.trim()) body.phone = form.phone.trim();
      if (form.contact_email.trim()) body.contact_email = form.contact_email.trim();
      if (form.instagram.trim()) body.instagram = form.instagram.trim();
      if (form.location_text.trim()) body.location_text = form.location_text.trim();
      if (images.logo) body.logo_url = await uploadFile(api, images.logo.file);
      if (images.cover) body.cover_image_url = await uploadFile(api, images.cover.file);
      return api.post('/vendors', body);
    },
    onSuccess: (res) => {
      setCreated({ id: res?.vendor?.id, name: form.name.trim(), email: form.email.trim(), password: form.password });
      qc.invalidateQueries({ queryKey: ['vendors'] });
      qc.invalidateQueries({ queryKey: ['admin-stats'] });
    },
  });

  const remove = useMutation({
    mutationFn: (id) => api.del(`/vendors/${id}`),
    onSuccess: () => {
      notify({ type: 'success', message: 'Merchant deleted.' });
      setToDelete(null);
      qc.invalidateQueries({ queryKey: ['vendors'] });
    },
    onError: (err) => {
      setToDelete(null);
      notify({
        type: 'error',
        message: err.code === 'VENDOR_HAS_ORDERS' ? 'This store has orders, so it cannot be deleted. Suspend it instead to keep its sales history.' : err?.data?.error || err.message,
        duration: 7000,
      });
    },
  });

  const openCreate = () => {
    Object.values(images).forEach((i) => i?.preview && URL.revokeObjectURL(i.preview));
    setForm({ ...emptyForm, password: randomPassword() });
    setImages({});
    setTouched(false);
    setCreated(null);
    setImageError('');
    create.reset();
    setCreateOpen(true);
  };

  const pick = async (kind, file) => {
    if (!file) return;
    setImageError('');
    try {
      const cropped = await cropFile(file, kind === 'logo' ? { aspect: IMAGE_SPECS.logo.aspect, cropShape: 'round', label: 'Logo' } : { aspect: IMAGE_SPECS.cover.aspect, cropShape: 'rect', label: 'Cover image' });
      setImages((p) => ({ ...p, [kind]: { file: cropped, preview: URL.createObjectURL(cropped) } }));
    } catch (err) {
      if (err.message !== 'cancelled') setImageError(err.message);
    }
  };

  const submit = () => {
    setTouched(true);
    if (Object.keys(errors).length) return;
    create.mutate();
  };

  const copyCredentials = async () => {
    try {
      await navigator.clipboard.writeText(`Lavish merchant dashboard\nEmail: ${created.email}\nPassword: ${created.password}`);
      notify({ type: 'success', message: 'Sign-in details copied.' });
    } catch {
      notify({ type: 'error', message: 'Could not copy. Please select the text and copy it manually.' });
    }
  };

  const toggleTag = (t) => set({ tags: form.tags.includes(t) ? form.tags.filter((x) => x !== t) : [...form.tags, t] });

  return (
    <div className="stack gap-lg">
      <div className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">Merchants</p>
            <h3>{filtered.length === list.length ? `${list.length} stores` : `${filtered.length} of ${list.length} stores`}</h3>
          </div>
          <button type="button" className="btn brand" onClick={openCreate}>
            <Plus size={16} /> Invite merchant
          </button>
        </div>
        <div className="stack gap-md" style={{ marginBottom: 16 }}>
          <Segmented
            ariaLabel="Merchant status"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'all', label: 'All', count: list.length },
              { value: 'active', label: 'Active', count: counts.active || 0 },
              { value: 'pending', label: 'Pending approval', count: counts.pending || 0 },
              { value: 'suspended', label: 'Suspended', count: counts.suspended || 0 },
            ]}
          />
          <div className="toolbar">
            <SearchBox value={search} onChange={setSearch} placeholder="Name, email, phone, area or tag" icon={Search} />
          </div>
        </div>

        {vendors.isLoading ? (
          <SkeletonRows rows={5} height={56} />
        ) : vendors.isError ? (
          <ErrorState error={vendors.error} onRetry={() => vendors.refetch()} />
        ) : !list.length ? (
          <EmptyState icon={Store} title="No merchants yet" message="Invite your first merchant. They get an email with their sign-in details." action={<button type="button" className="btn brand" onClick={openCreate}><Plus size={16} /> Invite merchant</button>} />
        ) : !filtered.length ? (
          <EmptyState icon={Search} title="No matching merchants" compact />
        ) : (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Store</th>
                  <th>Status</th>
                  <th>Contact</th>
                  <th>Categories</th>
                  <th className="num">Rating</th>
                  <th className="actions" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((v) => (
                  <tr key={v.id} className="clickable" onClick={() => navigate(`/vendors/${v.id}`)}>
                    <td>
                      <div className="row gap-md" style={{ minWidth: 200 }}>
                        <ImageBox src={v.logo_url} style={{ width: 40, height: 40 }} rounded={999} iconSize={16} />
                        <div style={{ minWidth: 0 }}>
                          <div className="font-bold truncate">{v.name}</div>
                          <div className="muted xs mono truncate">{v.id}</div>
                        </div>
                      </div>
                    </td>
                    <td><StatusPill value={v.status || 'active'} /></td>
                    <td>
                      {v.phone || v.email ? (
                        <div className="stack gap-xs small-text">
                          {v.phone ? <span className="row gap-xs truncate"><Phone size={12} /> {v.phone}</span> : null}
                          {v.email ? <span className="row gap-xs truncate" style={{ maxWidth: 220 }}><Mail size={12} /> {v.email}</span> : null}
                        </div>
                      ) : (
                        <span className="muted xs">Not added</span>
                      )}
                    </td>
                    <td><div className="tags" style={{ maxWidth: 220 }}>{(v.tags || []).slice(0, 3).map((t) => <span key={t} className="pill subtle">{t}</span>)}</div></td>
                    <td className="num">{v.rating ? Number(v.rating).toFixed(1) : '—'}</td>
                    <td className="actions" onClick={(e) => e.stopPropagation()}>
                      <div className="row gap-xs" style={{ justifyContent: 'flex-end' }}>
                        <VendorStatusActions vendor={v} compact />
                        <Link className="icon-btn" to={`/vendors/${v.id}`} title="Open profile" aria-label={`Open ${v.name}`}><Eye size={15} /></Link>
                        <button type="button" className="icon-btn danger" title="Delete" aria-label={`Delete ${v.name}`} onClick={() => setToDelete(v)}><Trash2 size={15} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal
        open={createOpen}
        size="wide"
        title={created ? 'Merchant invited' : 'Invite a merchant'}
        subtitle={created ? undefined : 'Creates the store and its sign-in. The merchant receives an email with these details.'}
        onClose={() => setCreateOpen(false)}
        footer={
          created ? (
            <>
              <button type="button" className="btn" onClick={() => navigate(`/vendors/${created.id}`)}>Open store</button>
              <button type="button" className="btn primary" onClick={() => setCreateOpen(false)}>Done</button>
            </>
          ) : (
            <>
              <button type="button" className="btn" onClick={() => setCreateOpen(false)} disabled={create.isPending}>Cancel</button>
              <button type="button" className="btn brand" onClick={submit} disabled={create.isPending}>
                {create.isPending ? <span className="spinner" /> : <Plus size={15} />} Create store
              </button>
            </>
          )
        }
      >
        {created ? (
          <div className="stack gap-md">
            <p className="success">{created.name} is ready.</p>
            <div className="card subtle">
              <p className="eyebrow">Sign-in details</p>
              <dl className="kv mt-sm">
                <dt>Email</dt><dd>{created.email}</dd>
                <dt>Password</dt><dd className="mono">{created.password}</dd>
              </dl>
              <button type="button" className="btn small mt-md" onClick={copyCredentials}><Copy size={14} /> Copy details</button>
            </div>
            <p className="muted xs">These were also emailed to the merchant. Ask them to change the password after signing in.</p>
          </div>
        ) : (
          <>
            <section className="form-section">
              <div className="form-section-title"><Store size={15} /> Store</div>
              <div className="form two">
                <label className="label">
                  Store name
                  <input className={clsx('input', shown.name && 'invalid')} value={form.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} />
                  {shown.name ? <span className="field-error">{shown.name}</span> : null}
                </label>
                <label className="label">
                  Starts as
                  <Segmented ariaLabel="Initial status" value={form.status} onChange={(v) => set({ status: v })} options={[{ value: 'active', label: 'Active' }, { value: 'pending', label: 'Pending approval' }]} />
                </label>
              </div>
              <label className="label">
                Description
                <textarea className="input" rows={2} maxLength={1000} value={form.description} onChange={(e) => set({ description: e.target.value })} />
              </label>
              <div className="label">
                Categories
                <div className="chip-set">
                  {(tagsQuery.data || []).map((t) => (
                    <button key={t.name} type="button" className={clsx('chip', form.tags.includes(t.name) && 'selected')} onClick={() => toggleTag(t.name)}>{t.name}</button>
                  ))}
                  {form.tags.filter((t) => !(tagsQuery.data || []).some((x) => x.name === t)).map((t) => (
                    <button key={t} type="button" className="chip selected" onClick={() => toggleTag(t)}>{t}<span className="chip-x"><X size={13} /></span></button>
                  ))}
                </div>
                <div className="row gap-sm">
                  <input className="input" placeholder="Add a category" value={customTag} onChange={(e) => setCustomTag(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (customTag.trim()) toggleTag(customTag.trim()); setCustomTag(''); } }} />
                </div>
              </div>
              <div className="row gap-md wrap">
                <ImageBox src={images.logo?.preview} rounded={999} style={{ width: 56, height: 56 }} />
                <label className="btn small"><Plus size={14} /> Logo<input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { pick('logo', e.target.files[0]); e.target.value = ''; }} /></label>
                <ImageBox src={images.cover?.preview} rounded={10} style={{ width: 168, height: 56 }} />
                <label className="btn small"><Plus size={14} /> Cover<input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { pick('cover', e.target.files[0]); e.target.value = ''; }} /></label>
              </div>
              {imageError ? <span className="field-error">{imageError}</span> : null}
            </section>

            <section className="form-section">
              <div className="form-section-title"><KeyRound size={15} /> Merchant sign-in</div>
              <div className="form two">
                <label className="label">
                  Sign-in email
                  <input className={clsx('input', shown.email && 'invalid')} type="email" value={form.email} placeholder="owner@store.com" onChange={(e) => set({ email: e.target.value })} />
                  {shown.email ? <span className="field-error">{shown.email}</span> : null}
                </label>
                <label className="label">
                  Temporary password
                  <div className="input-group">
                    <input className="input mono" value={form.password} onChange={(e) => set({ password: e.target.value })} />
                    <button type="button" className="btn ghost" style={{ borderRadius: 0 }} onClick={() => set({ password: randomPassword() })}>Generate</button>
                  </div>
                  {shown.password ? <span className="field-error">{shown.password}</span> : null}
                </label>
              </div>
            </section>

            <section className="form-section">
              <div className="form-section-title"><Phone size={15} /> Public contact (optional)</div>
              <div className="form two">
                <label className="label">
                  Phone
                  <input className={clsx('input', shown.phone && 'invalid')} type="tel" placeholder="+968 9123 4567" value={form.phone} onChange={(e) => set({ phone: e.target.value })} />
                  {shown.phone ? <span className="field-error">{shown.phone}</span> : null}
                </label>
                <label className="label">
                  Contact email
                  <input className={clsx('input', shown.contact_email && 'invalid')} type="email" placeholder="hello@store.com" value={form.contact_email} onChange={(e) => set({ contact_email: e.target.value })} />
                  {shown.contact_email ? <span className="field-error">{shown.contact_email}</span> : null}
                </label>
              </div>
              <label className="label">
                Instagram
                <input className={clsx('input', shown.instagram && 'invalid')} autoCapitalize="none" spellCheck={false} placeholder="@store or instagram.com/store" value={form.instagram} onChange={(e) => set({ instagram: e.target.value })} />
                {shown.instagram ? <span className="field-error">{shown.instagram}</span> : null}
              </label>
              <label className="label">
                Area or address
                <input className="input" maxLength={300} placeholder="e.g. Al Khuwair, Muscat" value={form.location_text} onChange={(e) => set({ location_text: e.target.value })} />
              </label>
              <span className="field-hint">The merchant can add more contact details and a map pin from their store profile.</span>
            </section>

            {create.isError ? <p className="error" role="alert">{create.error?.data?.error || create.error?.message}</p> : null}
          </>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(toDelete)}
        title={`Delete ${toDelete?.name || 'merchant'}?`}
        message="This removes the store, its products and its sign-in. Stores that already have orders can't be deleted; suspend those instead."
        confirmLabel="Delete store"
        danger
        busy={remove.isPending}
        onConfirm={() => remove.mutate(toDelete.id)}
        onCancel={() => setToDelete(null)}
      />
      {cropperModal}
    </div>
  );
}
