import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Ban, CheckCircle2, Clock } from 'lucide-react';
import { useApiClient } from '../lib/api.js';
import { useToast } from '../context/toast-context.js';
import { Modal } from './Modal.jsx';

const LABELS = { active: 'approved', pending: 'set to pending', suspended: 'suspended' };

/** Admin-only buttons to approve, hold or suspend a merchant. */
export function VendorStatusActions({ vendor, compact = false }) {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const [suspendOpen, setSuspendOpen] = useState(false);
  const [reason, setReason] = useState('');
  const status = vendor?.status || 'active';

  const change = useMutation({
    mutationFn: ({ next, why }) => api.patch(`/vendors/${vendor.id}/status`, { status: next, reason: why || '' }),
    onSuccess: (_d, { next }) => {
      notify({ type: 'success', message: `${vendor.name} ${LABELS[next]}.` });
      setSuspendOpen(false);
      setReason('');
      qc.invalidateQueries({ queryKey: ['vendors'] });
      qc.invalidateQueries({ queryKey: ['vendor-profile'] });
      qc.invalidateQueries({ queryKey: ['admin-stats'] });
    },
    onError: (err) => notify({ type: 'error', message: err?.data?.error || err.message }),
  });

  const size = compact ? 'btn small' : 'btn';
  return (
    <>
      <div className="row gap-sm wrap">
        {status !== 'active' ? (
          <button type="button" className={`${size} primary`} disabled={change.isPending} onClick={() => change.mutate({ next: 'active' })}>
            <CheckCircle2 size={14} /> {status === 'pending' ? 'Approve' : 'Reactivate'}
          </button>
        ) : null}
        {status === 'active' && !compact ? (
          <button type="button" className={size} disabled={change.isPending} onClick={() => change.mutate({ next: 'pending' })}>
            <Clock size={14} /> Put on hold
          </button>
        ) : null}
        {status !== 'suspended' ? (
          <button type="button" className={`${size} danger`} disabled={change.isPending} onClick={() => setSuspendOpen(true)}>
            <Ban size={14} /> Suspend
          </button>
        ) : null}
      </div>
      <Modal
        open={suspendOpen}
        size="narrow"
        title={`Suspend ${vendor?.name || 'merchant'}?`}
        onClose={() => setSuspendOpen(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setSuspendOpen(false)}>Cancel</button>
            <button type="button" className="btn danger solid" disabled={change.isPending} onClick={() => change.mutate({ next: 'suspended', why: reason })}>
              {change.isPending ? <span className="spinner" /> : <Ban size={14} />} Suspend store
            </button>
          </>
        }
      >
        <p className="muted small-text">The store and its products disappear from the app, and the merchant can no longer sign in. Orders and sales history are kept. You can reactivate it at any time.</p>
        <label className="label">
          Reason (optional, for your records)
          <textarea className="input" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
      </Modal>
    </>
  );
}
