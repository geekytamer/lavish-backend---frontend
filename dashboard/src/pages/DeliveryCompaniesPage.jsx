import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit, Plus, Trash2, Truck } from 'lucide-react';
import { useApiClient, errorMessage } from '../lib/api.js';
import { useToast } from '../context/toast-context.js';
import { useApp } from '../context/app-context.js';
import { Modal, ConfirmDialog } from '../components/Modal.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/States.jsx';
import { telHref } from '../lib/validation.js';
import { t } from '../i18n/index.js';

const empty = { name: '', phone: '', whatsapp: '' };

/**
 * Delivery companies a store picks from when it makes a driver link.
 * Stores keep their own list; the admin keeps a shared list every store sees.
 */
export function CompaniesManager({ embedded = false }) {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const { isAdmin } = useApp();
  const [form, setForm] = useState(null); // null = closed
  const [editing, setEditing] = useState(null);
  const [toDelete, setToDelete] = useState(null);

  const q = useQuery({ queryKey: ['delivery-companies', api.base], queryFn: () => api.get('/delivery-companies') });
  const list = q.data?.companies || [];
  const stats = Object.fromEntries((q.data?.stats || []).map((s) => [s.name, s]));
  const done = () => qc.invalidateQueries({ queryKey: ['delivery-companies'] });
  const onError = (e) => notify({ type: 'error', message: errorMessage(e) });

  const save = useMutation({
    mutationFn: () => {
      const body = { name: form.name.trim(), phone: form.phone.trim() || null, whatsapp: form.whatsapp.trim() || null };
      return editing ? api.patch(`/delivery-companies/${editing.id}`, body) : api.post('/delivery-companies', body);
    },
    onSuccess: () => {
      notify({ type: 'success', message: t("Saved") });
      setForm(null);
      done();
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: (id) => api.del(`/delivery-companies/${id}`),
    onSuccess: () => {
      notify({ type: 'success', message: t("Deleted") });
      setToDelete(null);
      done();
    },
    onError,
  });

  const open = (c) => {
    setEditing(c || null);
    setForm(c ? { name: c.name, phone: c.phone || '', whatsapp: c.whatsapp || '' } : empty);
  };
  const canEdit = (c) => (isAdmin ? c.shared : !c.shared);

  return (
    <div className="card">
      <div className="card-head">
        <div>
          <p className="eyebrow">{t("Delivery")}</p>
          <h3>{isAdmin ? t("Shared delivery companies") : t("Delivery companies")}</h3>
          <p className="muted xs">{isAdmin ? t("Every store sees these when it sends a parcel.") : t("Pick one of these when you make a driver link. Companies marked Shared come from Lavish Look.")}</p>
        </div>
        <button type="button" className="btn brand" onClick={() => open(null)}><Plus size={16} /> {t("Add company")}</button>
      </div>
      {q.isLoading ? <SkeletonRows rows={3} />
        : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} />
          : !list.length ? (
            <EmptyState compact={embedded} icon={Truck} title={t("No delivery companies yet")} message={t("Add the offices or drivers you usually use, with their phone or WhatsApp.")} />
          ) : (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t("Company")}</th><th>{t("Phone")}</th><th>{t("WhatsApp")}</th>
                    {isAdmin ? <><th className="num">{t("Delivered (90 days)")}</th><th className="num">{t("On time")}</th></> : null}
                    <th className="actions" />
                  </tr>
                </thead>
                <tbody>
                  {list.map((c) => (
                    <tr key={c.id}>
                      <td className="font-bold">{c.name} {c.shared && !isAdmin ? <span className="pill subtle">{t("Shared")}</span> : null}</td>
                      <td dir="ltr" className="small-text">{c.phone ? <a href={telHref(c.phone)}>{c.phone}</a> : '—'}</td>
                      <td dir="ltr" className="small-text">{c.whatsapp || '—'}</td>
                      {isAdmin ? (
                        <>
                          <td className="num">{stats[c.name]?.delivered || 0}</td>
                          <td className="num">{stats[c.name]?.onTimeShare != null ? `${stats[c.name].onTimeShare}%` : '—'}</td>
                        </>
                      ) : null}
                      <td className="actions">
                        {canEdit(c) ? (
                          <div className="row gap-xs" style={{ justifyContent: 'flex-end' }}>
                            <button type="button" className="icon-btn" aria-label={t("Edit {0}", { 0: c.name })} onClick={() => open(c)}><Edit size={15} /></button>
                            <button type="button" className="icon-btn danger" aria-label={t("Delete {0}", { 0: c.name })} onClick={() => setToDelete(c)}><Trash2 size={15} /></button>
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

      <Modal
        open={!!form}
        size="narrow"
        title={editing ? t("Edit {0}", { 0: editing.name }) : t("Add company")}
        onClose={() => setForm(null)}
        footer={(
          <>
            <button type="button" className="btn" onClick={() => setForm(null)}>{t("Cancel")}</button>
            <button type="button" className="btn brand" disabled={save.isPending || !form?.name.trim()} onClick={() => save.mutate()}>
              {save.isPending ? <span className="spinner" /> : null} {t("Save")}
            </button>
          </>
        )}
      >
        {form ? (
          <>
            <label className="label">{t("Company name")}<input className="input" maxLength={60} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <div className="form two">
              <label className="label">{t("Phone")}<input className="input" dir="ltr" inputMode="tel" maxLength={20} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
              <label className="label">{t("WhatsApp")}<input className="input" dir="ltr" inputMode="tel" maxLength={20} value={form.whatsapp} onChange={(e) => setForm({ ...form, whatsapp: e.target.value })} /></label>
            </div>
          </>
        ) : null}
      </Modal>
      <ConfirmDialog
        open={!!toDelete}
        title={t("Delete {0}?", { 0: toDelete?.name || '' })}
        message={t("Links already sent keep working.")}
        confirmLabel={t("Delete")}
        danger
        busy={remove.isPending}
        onConfirm={() => remove.mutate(toDelete.id)}
        onCancel={() => setToDelete(null)}
      />
    </div>
  );
}

export function DeliveryCompaniesPage() {
  return <div className="stack gap-lg"><CompaniesManager /></div>;
}
