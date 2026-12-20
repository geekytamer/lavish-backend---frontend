import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Bell, Check, PackageCheck, Scissors, Sparkles, Truck, XCircle } from 'lucide-react';
import { clsx } from 'clsx';
import { useApiClient } from '../lib/api.js';
import { useToast } from '../context/toast-context.js';
import { ORDER_STEPS, STEP_ORDER, nextStep, stepLabel } from '../lib/orderSteps.js';
import { shortId } from '../lib/formatters.jsx';
import { Modal } from './Modal.jsx';
import { t } from '../i18n/index.js';

const ICONS = { paid: Sparkles, processing: Scissors, shipped: Truck, delivered: PackageCheck };

/**
 * Move an order to its next step (Preparing -> With delivery -> Delivered),
 * with an optional note such as "At the tailor" or the driver's name.
 * The customer is told on their phone and by email.
 */
export function OrderStepDialog({ order, onClose }) {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const paid = order.payment_status === 'paid';
  const current = order.status;
  const [target, setTarget] = useState(nextStep(current)?.value || (paid ? 'processing' : 'cancelled'));
  const [note, setNote] = useState('');
  const step = ORDER_STEPS.find((s) => s.value === target);
  const currentRank = STEP_ORDER.indexOf(current);

  const save = useMutation({
    mutationFn: () => api.patch(`/orders/${order.id}/status`, { status: target, note: note.trim() || undefined }),
    onSuccess: () => {
      notify({ type: 'success', message: t('Order #{0} is now "{1}". The customer has been told.', { 0: shortId(order.id), 1: stepLabel(target) }) });
      ['orders', 'order-full', 'vendor-stats', 'admin-stats', 'notifications'].forEach((key) => qc.invalidateQueries({ queryKey: [key] }));
      onClose();
    },
    onError: (err) => notify({ type: 'error', message: err?.data?.error || err.message }),
  });

  return (
    <Modal
      open
      title={t("Update order")}
      subtitle={`${t('Now: {0}', { 0: stepLabel(current) })} · ${t("No. {0}", { 0: shortId(order.id) })}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>{t('Close')}</button>
          <button type="button" className={clsx('btn', target === 'cancelled' ? 'danger' : 'primary')} disabled={save.isPending || (target === current && !note.trim())} onClick={() => save.mutate()}>
            <Check size={15} /> {target === 'cancelled' ? t('Cancel this order') : t('Save step')}
          </button>
        </>
      }
    >
      <div className="stack gap-md">
        {!paid ? (
          <p className="notice amber">{t('The customer has not paid yet. You can prepare it once payment arrives.')}</p>
        ) : null}

        <ol className="step-picker" aria-label={t('Order steps')}>
          {ORDER_STEPS.map((s) => {
            const Icon = ICONS[s.value];
            const done = STEP_ORDER.indexOf(s.value) <= currentRank && current !== 'cancelled';
            const disabled = !paid || s.value === 'paid';
            return (
              <li key={s.value}>
                <button
                  type="button"
                  className={clsx('step-option', target === s.value && 'selected', done && 'done')}
                  disabled={disabled}
                  onClick={() => { setTarget(s.value); setNote(''); }}
                  aria-pressed={target === s.value}
                >
                  <span className="step-icon">{done ? <Check size={16} /> : <Icon size={16} />}</span>
                  <span className="step-text">
                    <strong>{s.label}</strong>
                    <span className="muted xs">{s.hint}</span>
                  </span>
                </button>
              </li>
            );
          })}
          <li>
            <button
              type="button"
              className={clsx('step-option cancel', target === 'cancelled' && 'selected')}
              onClick={() => { setTarget('cancelled'); setNote(''); }}
              aria-pressed={target === 'cancelled'}
            >
              <span className="step-icon"><XCircle size={16} /></span>
              <span className="step-text">
                <strong>{t('Cancelled')}</strong>
                <span className="muted xs">{t('The order will not be sent')}</span>
              </span>
            </button>
          </li>
        </ol>

        {step?.notes ? (
          <div className="row gap-sm wrap">
            {step.notes.map((n) => (
              <button key={n} type="button" className={clsx('chip', note === n && 'selected')} onClick={() => setNote(note === n ? '' : n)}>
                {n}
              </button>
            ))}
          </div>
        ) : null}
        <label className="label">
          {t('Note for the customer (optional)')}
          <input
            className="input"
            maxLength={200}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={target === 'shipped' ? t('e.g. Driver Ali, 9xxxxxxx') : t('e.g. Ready in 2 days')}
          />
        </label>
        <p className="muted xs row gap-xs"><Bell size={13} /> {t('The customer gets a phone notification and an email.')}</p>
      </div>
    </Modal>
  );
}
