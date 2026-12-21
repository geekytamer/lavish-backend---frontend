import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, CheckCircle2, Edit, KeyRound, Plus, Search, ShieldCheck, Store, Trash2, UserRound, Users } from 'lucide-react';
import { clsx } from 'clsx';
import { useApiClient } from '../lib/api.js';
import { useToast } from '../context/toast-context.js';
import { formatDate, relativeTime } from '../lib/formatters.jsx';
import { validateEmail } from '../lib/validation.js';
import { Modal, ConfirmDialog } from '../components/Modal.jsx';
import { StatCard } from '../components/StatCard.jsx';
import { StatusPill } from '../components/StatusPill.jsx';
import { SearchBox, Segmented } from '../components/Segmented.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/States.jsx';
import { t } from '../i18n/index.js';

const emptyForm = { email: '', password: '', role: 'customer', vendorId: '', name: '', phone: '' };

export function UsersPage() {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const [tab, setTab] = useState('all');
  const [search, setSearch] = useState('');
  const [form, setForm] = useState(emptyForm);
  const [editing, setEditing] = useState(null);
  const [open, setOpen] = useState(false);
  const [touched, setTouched] = useState(false);
  const [toDelete, setToDelete] = useState(null);

  const usersQuery = useQuery({ queryKey: ['users', api.base], queryFn: () => api.get('/users').then((d) => d.users || []) });
  const vendorsQuery = useQuery({ queryKey: ['vendors', api.base], queryFn: () => api.get('/vendors').then((d) => d.vendors || []) });
  const vendorName = useMemo(() => Object.fromEntries((vendorsQuery.data || []).map((v) => [v.id, v.name])), [vendorsQuery.data]);

  const users = useMemo(() => usersQuery.data || [], [usersQuery.data]);
  const counts = useMemo(() => users.reduce((a, u) => ({ ...a, [u.role]: (a[u.role] || 0) + 1 }), {}), [users]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (tab === 'disabled') return u.status === 'disabled';
      if (tab !== 'all' && u.role !== tab) return false;
      if (!q) return true;
      return [u.email, u.name, u.phone, vendorName[u.vendor_id]].some((x) => String(x || '').toLowerCase().includes(q));
    });
  }, [users, tab, search, vendorName]);

  const invalidate = () => qc.invalidateQueries({ queryKey: ['users'] });
  const onError = (err) => notify({ type: 'error', message: err?.data?.error || err.message });

  const errors = {};
  if (!form.email.trim() || validateEmail(form.email)) errors.email = validateEmail(form.email) || t("Enter an email.");
  // 1.23.0: admin and store accounts need 10 characters, customers 8.
  const staff = form.role === 'admin' || form.role === 'vendor';
  const minPw = staff ? 10 : 8;
  if (!editing && form.password.length < minPw) errors.password = staff ? t("Use at least 10 characters.") : t("Use at least 8 characters.");
  if (editing && form.password && form.password.length < minPw) errors.password = staff ? t("Use at least 10 characters, or leave empty.") : t("Use at least 8 characters, or leave empty.");
  if (form.role === 'vendor' && !form.vendorId) errors.vendorId = t("Choose the store this person manages.");
  const shown = touched ? errors : {};

  const save = useMutation({
    mutationFn: () => {
      const payload = { email: form.email.trim(), role: form.role, vendorId: form.role === 'vendor' ? form.vendorId : undefined, name: form.name.trim(), phone: form.phone.trim() };
      if (form.password) payload.password = form.password;
      return editing ? api.patch(`/users/${editing.id}`, payload) : api.post('/users', payload);
    },
    onSuccess: () => {
      notify({ type: 'success', message: editing ? t("User updated.") : t("User created.") });
      setOpen(false);
      invalidate();
    },
    onError,
  });

  const setStatus = useMutation({
    mutationFn: ({ user, status }) => api.patch(`/users/${user.id}`, { status }),
    onSuccess: (_d, { status }) => {
      notify({ type: 'success', message: status === 'disabled' ? t("Account disabled. They can no longer sign in.") : t("Account enabled.") });
      invalidate();
    },
    onError,
  });

  // 1.56.0: stores still on a password the admin gave them.
  const waitingStores = users.filter((u) => u.role === 'vendor' && !u.must_setup && !u.password_set_at).length;
  const [askAll, setAskAll] = useState(false);
  const requireAll = useMutation({
    mutationFn: () => api.post('/users/require-setup', {}),
    onSuccess: (d) => {
      notify({ type: 'success', message: t("{0} store accounts will choose their own password at the next sign-in.", { 0: d?.count ?? 0 }) });
      setAskAll(false);
      invalidate();
    },
    onError: (err) => { setAskAll(false); onError(err); },
  });

  const remove = useMutation({
    mutationFn: (id) => api.del(`/users/${id}`),
    onSuccess: () => {
      notify({ type: 'success', message: t("User deleted.") });
      setToDelete(null);
      invalidate();
    },
    onError: (err) => {
      setToDelete(null);
      onError(err);
    },
  });

  const openForm = (user) => {
    setEditing(user || null);
    setForm(user ? { email: user.email, password: '', role: user.role, vendorId: user.vendor_id || '', name: user.name || '', phone: user.phone || '' } : emptyForm);
    setTouched(false);
    setOpen(true);
  };

  const submit = () => {
    setTouched(true);
    if (!Object.keys(errors).length) save.mutate();
  };

  return (
    <div className="stack gap-lg">
      <div className="cards-4 grid">
        <StatCard label={t("All accounts")} value={users.length} icon={Users} loading={usersQuery.isLoading} onClick={() => setTab('all')} />
        <StatCard label={t("Customers")} value={counts.customer || 0} icon={UserRound} tone="info" loading={usersQuery.isLoading} onClick={() => setTab('customer')} />
        <StatCard label={t("Merchants")} value={counts.vendor || 0} icon={Store} tone="success" loading={usersQuery.isLoading} onClick={() => setTab('vendor')} />
        <StatCard label={t("Admins")} value={counts.admin || 0} icon={ShieldCheck} tone="accent" loading={usersQuery.isLoading} onClick={() => setTab('admin')} />
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">{t("Accounts")}</p>
            <h3>{filtered.length} {t("users")}</h3>
          </div>
          <div className="row gap-sm" style={{ flexWrap: 'wrap' }}>
            {waitingStores ? (
              <button type="button" className="btn" onClick={() => setAskAll(true)}><KeyRound size={16} /> {t("Ask stores to choose own passwords")}</button>
            ) : null}
            <button type="button" className="btn brand" onClick={() => openForm(null)}><Plus size={16} /> {t("Add user")}</button>
          </div>
        </div>
        <div className="stack gap-md" style={{ marginBottom: 16 }}>
          <Segmented
            ariaLabel={t("Role")}
            value={tab}
            onChange={setTab}
            options={[
              { value: 'all', label: t("All"), count: users.length },
              { value: 'customer', label: t("Customers"), count: counts.customer || 0 },
              { value: 'vendor', label: t("Merchants"), count: counts.vendor || 0 },
              { value: 'admin', label: t("Admins"), count: counts.admin || 0 },
              { value: 'disabled', label: t("Disabled"), count: users.filter((u) => u.status === 'disabled').length },
            ]}
          />
          <div className="toolbar"><SearchBox value={search} onChange={setSearch} placeholder={t("Email, name, phone or store")} icon={Search} /></div>
        </div>

        {usersQuery.isLoading ? (
          <SkeletonRows rows={6} />
        ) : usersQuery.isError ? (
          <ErrorState error={usersQuery.error} onRetry={() => usersQuery.refetch()} />
        ) : !filtered.length ? (
          <EmptyState icon={Users} title={users.length ? t("No matching users") : t("No users yet")} compact />
        ) : (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr><th>{t("User")}</th><th>{t("Role")}</th><th>{t("Status")}</th><th>{t("Joined")}</th><th>{t("Last sign-in")}</th><th className="actions" /></tr>
              </thead>
              <tbody>
                {filtered.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <div className="font-bold truncate" style={{ maxWidth: 260 }}>{u.name || u.email}</div>
                      {u.name ? <div className="muted xs truncate">{u.email}</div> : null}
                      {u.username ? <div className="muted xs" dir="ltr">@{u.username}</div> : null}
                      {u.phone ? <div className="muted xs">{u.phone}</div> : null}
                    </td>
                    <td>
                      <span className={clsx('pill', u.role === 'admin' ? 'brand' : 'subtle')}>{u.role === 'vendor' ? t("merchant") : t(u.role)}</span>
                      {u.role === 'vendor' ? <div className="muted xs truncate mt-xs">{vendorName[u.vendor_id] || u.vendor_id}</div> : null}
                    </td>
                    <td>
                      <StatusPill value={u.status || 'active'} />
                      {u.role !== 'customer' && u.must_setup ? <div className="pill amber mt-xs" style={{ whiteSpace: 'normal' }}>{t("Must choose own password")}</div> : null}
                      {u.role !== 'customer' && !u.must_setup && u.password_set_at ? <div className="muted xs mt-xs">{t("Own password")}</div> : null}
                    </td>
                    <td className="nowrap muted">{formatDate(u.created_at)}</td>
                    <td className="nowrap muted">{u.last_login_at ? relativeTime(u.last_login_at) : '—'}</td>
                    <td className="actions">
                      <div className="row gap-xs" style={{ justifyContent: 'flex-end' }}>
                        {u.status === 'disabled' ? (
                          <button type="button" className="btn small" onClick={() => setStatus.mutate({ user: u, status: 'active' })}><CheckCircle2 size={14} /> {t("Enable")}</button>
                        ) : (
                          <button type="button" className="btn small danger" onClick={() => setStatus.mutate({ user: u, status: 'disabled' })}><Ban size={14} /> {t("Disable")}</button>
                        )}
                        <button type="button" className="icon-btn" title={t("Edit")} aria-label={t("Edit {0}", { 0: u.email })} onClick={() => openForm(u)}><Edit size={15} /></button>
                        <button type="button" className="icon-btn danger" title={t("Delete")} aria-label={t("Delete {0}", { 0: u.email })} onClick={() => setToDelete(u)}><Trash2 size={15} /></button>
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
        open={open}
        title={editing ? t("Edit user") : t("Add user")}
        onClose={() => setOpen(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setOpen(false)}>{t("Cancel")}</button>
            <button type="button" className="btn brand" onClick={submit} disabled={save.isPending}>{save.isPending ? <span className="spinner" /> : null} {t("Save")}</button>
          </>
        }
      >
        <label className="label">{t("Name")}<input className="input" value={form.name} maxLength={100} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></label>
        <label className="label">
          {t("Email")}
          <input className={clsx('input', shown.email && 'invalid')} type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
          {shown.email ? <span className="field-error">{shown.email}</span> : null}
        </label>
        <label className="label">
          {editing ? t("New password (leave empty to keep)") : t("Password")}
          <input className={clsx('input', shown.password && 'invalid')} type="text" autoComplete="new-password" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} />
          {shown.password ? <span className="field-error">{shown.password}</span> : null}
          {form.role !== 'customer' ? <span className="field-hint">{t("This is only a first password. At the next sign-in they must choose their own username and password, with a code sent to their WhatsApp. You will not know the new one.")}</span> : null}
        </label>
        {form.role !== 'customer' ? (
          <label className="label">
            {t("Mobile (WhatsApp) for the code")}
            <input className="input" type="tel" dir="ltr" placeholder="+968 9xxx xxxx" value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} />
            {form.role === 'vendor' ? <span className="field-hint">{t("Empty = the store's own mobile.")}</span> : null}
          </label>
        ) : null}
        <div className="label">
          {t("Role")}
          <Segmented ariaLabel={t("Role")} value={form.role} onChange={(role) => setForm((f) => ({ ...f, role }))} options={[{ value: 'customer', label: t("Customer") }, { value: 'vendor', label: t("Merchant") }, { value: 'admin', label: t("Admin") }]} />
          {form.role === 'admin' ? <span className="field-hint">{t("Admins can see and change everything on the platform.")}</span> : null}
        </div>
        {form.role === 'vendor' ? (
          <label className="label">
            {t("Store")}
            <select className={clsx('input', shown.vendorId && 'invalid')} value={form.vendorId} onChange={(e) => setForm((f) => ({ ...f, vendorId: e.target.value }))}>
              <option value="">{t("Choose a store")}</option>
              {(vendorsQuery.data || []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
            {shown.vendorId ? <span className="field-error">{shown.vendorId}</span> : null}
          </label>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={Boolean(toDelete)}
        title={t("Delete this account?")}
        message={toDelete ? t("{0} will be removed and can no longer sign in. Consider disabling instead if you may need it again.", { 0: toDelete.email }) : ''}
        confirmLabel={t("Delete account")}
        danger
        busy={remove.isPending}
        onConfirm={() => remove.mutate(toDelete.id)}
        onCancel={() => setToDelete(null)}
      />
      <ConfirmDialog
        open={askAll}
        title={t("Ask stores to choose their own passwords?")}
        message={t("{0} store accounts still use a password you gave them. They will be signed out. At the next sign-in they type the password they have now, then choose their own username and password with a code sent to their WhatsApp.", { 0: waitingStores })}
        confirmLabel={t("Yes, ask them")}
        busy={requireAll.isPending}
        onConfirm={() => requireAll.mutate()}
        onCancel={() => setAskAll(false)}
      />
    </div>
  );
}
