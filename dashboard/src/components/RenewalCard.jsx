// 1.53.0: the store's saved card and automatic renewal. A package paid by
// card saves the card at Thawani; about a day before the package ends Lavish
// Look charges it for the same package and period. The store can cancel: the
// package stays on until the end of what it paid, then it does not renew.
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, CreditCard, RefreshCcw, Trash2, XCircle } from 'lucide-react';
import { useApiClient } from '../lib/api.js';
import { useToast } from '../context/toast-context.js';
import { ConfirmDialog } from './Modal.jsx';
import { formatCurrencyStr, formatDate } from '../lib/formatters.jsx';
import { t } from '../i18n/index.js';

export function RenewalCard({ d }) {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const [confirm, setConfirm] = useState(null);
  const r = d.renewal;
  const done = (message) => (data) => {
    qc.setQueryData(['my-subscription', api.base], data);
    qc.invalidateQueries({ queryKey: ['my-subscription'] });
    setConfirm(null);
    notify({ type: 'success', message });
  };
  const fail = (err) => notify({ type: 'error', message: err?.data?.error || err.message });
  const cancel = useMutation({ mutationFn: () => api.post('/subscriptions/me/cancel'), onSuccess: done(t("Cancelled. Your package stays on until the end of what you paid.")), onError: fail });
  const resume = useMutation({ mutationFn: () => api.post('/subscriptions/me/resume', {}), onSuccess: done(t("Your package will renew again.")), onError: fail });
  const removeCard = useMutation({ mutationFn: () => api.del('/subscriptions/me/card'), onSuccess: done(t("Card removed.")), onError: fail });
  if (!r || !d.plan) return null;
  const busy = cancel.isPending || resume.isPending || removeCard.isPending;
  const endsOn = d.planUntil ? formatDate(d.planUntil) : '';

  let Icon = CreditCard;
  let title;
  let text;
  if (r.cancelAtEnd) {
    Icon = XCircle;
    title = t("Subscription cancelled");
    text = endsOn ? t("Your package stays on until {0}. It will not renew.", { 0: endsOn }) : t("It will not renew.");
  } else if (r.autoRenew && r.next) {
    Icon = CalendarCheck;
    title = t("Renews by itself");
    text = t("On {0} we charge {1} for {2} from your saved card.", {
      0: formatDate(r.next.date),
      1: formatCurrencyStr(r.next.amount),
      2: r.next.months === 6 ? t("6 months") : t("1 month"),
    });
  } else {
    title = t("No saved card");
    text = t("Pay your package by card once and it will renew by itself. You can cancel any time.");
  }

  return (
    <div className="card stack gap-sm renewal-card">
      <div className="row gap-sm" style={{ alignItems: 'flex-start' }}>
        <Icon size={20} color={r.cancelAtEnd ? 'var(--muted)' : 'var(--brand)'} style={{ flexShrink: 0 }} />
        <span className="sub-main" style={{ flex: 1, minWidth: 0 }}>
          <b>{title}</b>
          <span className="muted">{text}</span>
          {r.card ? <span className="xs"><CreditCard size={12} /> {r.card.label}</span> : null}
          {r.lastAuto?.failed && r.lastAuto.status === 'pending' ? (
            <span className="xs" style={{ color: 'var(--danger)' }}>{t("Your last renewal did not go through. Press Pay now below.")}</span>
          ) : null}
        </span>
      </div>
      <div className="row gap-sm" style={{ flexWrap: 'wrap' }}>
        {r.cancelAtEnd ? (
          <button type="button" className="btn small brand" disabled={busy} onClick={() => resume.mutate()}>
            <RefreshCcw size={14} /> {t("Keep my subscription")}
          </button>
        ) : (
          <button type="button" className="btn small ghost" disabled={busy} onClick={() => setConfirm('cancel')}>
            <XCircle size={14} /> {t("Cancel subscription")}
          </button>
        )}
        {r.card ? (
          <button type="button" className="btn small ghost" disabled={busy} onClick={() => setConfirm('card')}>
            <Trash2 size={14} /> {t("Remove card")}
          </button>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirm === 'cancel'}
        title={t("Cancel your subscription?")}
        message={endsOn
          ? t("Nothing changes now. Your package stays on until {0}. After that it does not renew, and Lavish Look may stop your store until you pay again.", { 0: endsOn })
          : t("Your package will not renew.")}
        confirmLabel={t("Cancel subscription")}
        danger
        busy={busy}
        onConfirm={() => cancel.mutate()}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === 'card'}
        title={t("Remove your card?")}
        message={t("Your package will not renew by itself. You can still pay by card each time.")}
        confirmLabel={t("Remove card")}
        danger
        busy={busy}
        onConfirm={() => removeCard.mutate()}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}
