// 1.40.0: stores (and admins) change their own password. Every other device
// (other browsers, the Lavish Business app) is signed out; this tab stays in.
import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { Modal } from './Modal.jsx';
import { useApiClient } from '../lib/api.js';
import { useApp } from '../context/app-context.js';
import { useToast } from '../context/toast-context.js';
import { t } from '../i18n/index.js';

const MIN = 10; // store and admin accounts (backend lib/passwords.js)

export function ChangePasswordDialog({ open, onClose }) {
  const api = useApiClient();
  const { replaceToken } = useApp();
  const { notify } = useToast();
  const [form, setForm] = useState({ current: '', next: '', again: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (patch) => { setForm((f) => ({ ...f, ...patch })); setError(''); };
  const close = () => { setForm({ current: '', next: '', again: '' }); setError(''); onClose(); };

  const submit = async (e) => {
    e?.preventDefault();
    if (!form.current) return setError(t("Type your current password."));
    if (form.next.length < MIN) return setError(t("The new password needs at least {0} characters.", { 0: MIN }));
    if (form.next !== form.again) return setError(t("The two new passwords are not the same."));
    setBusy(true);
    try {
      const data = await api.post('/auth/change-password', { currentPassword: form.current, newPassword: form.next });
      if (data?.token) replaceToken(data.token);
      notify({ type: 'success', message: t("Password changed. Other devices are signed out.") });
      close();
    } catch (err) {
      setError(err?.data?.error || err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title={t("Change password")}
      subtitle={t("Other browsers and phones will be signed out.")}
      onClose={close}
      footer={
        <>
          <button type="button" className="btn ghost" onClick={close}>{t("Cancel")}</button>
          <button type="button" className="btn brand" onClick={submit} disabled={busy}>{busy ? <span className="spinner" /> : <KeyRound size={15} />} {t("Change password")}</button>
        </>
      }
    >
      <form onSubmit={submit} className="form">
        <label className="label">
          {t("Current password")}
          <input className="input" type="password" autoComplete="current-password" value={form.current} onChange={(e) => set({ current: e.target.value })} />
        </label>
        <label className="label">
          {t("New password")}
          <input className="input" type="password" autoComplete="new-password" value={form.next} onChange={(e) => set({ next: e.target.value })} />
        </label>
        <label className="label">
          {t("New password again")}
          <input className="input" type="password" autoComplete="new-password" value={form.again} onChange={(e) => set({ again: e.target.value })} />
        </label>
        {error ? <span className="field-error" role="alert">{error}</span> : null}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
