import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle, CheckCircle2, Clock, Plus, Wallet } from 'lucide-react';
import { useApiClient, buildQuery } from '../lib/api.js';
import { useToast } from '../context/toast-context.js';
import { formatCurrency, formatDateTime, shortId } from '../lib/formatters.jsx';
import { StatCard } from '../components/StatCard.jsx';
import { StatusPill } from '../components/StatusPill.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/States.jsx';

export function PayoutsPage() {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const [filterVendor, setFilterVendor] = useState('');
  const [form, setForm] = useState({ vendorId: '', amount: '', status: 'pending' });

  const vendors = useQuery({ queryKey: ['vendors', api.base], queryFn: () => api.get('/vendors').then((d) => d.vendors || []) });
  const payouts = useQuery({
    queryKey: ['payouts', api.base, filterVendor],
    queryFn: () => api.get(`/payouts${buildQuery({ vendorId: filterVendor || undefined })}`).then((d) => d.payouts || []),
  });
  const vendorName = useMemo(() => Object.fromEntries((vendors.data || []).map((v) => [v.id, v.name])), [vendors.data]);

  const totals = useMemo(() => {
    const list = payouts.data || [];
    const sum = (arr) => arr.reduce((s, p) => s + Number(p.amount || 0), 0);
    return { pending: sum(list.filter((p) => p.status === 'pending')), paid: sum(list.filter((p) => p.status === 'paid')), count: list.length };
  }, [payouts.data]);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['payouts'] });
    qc.invalidateQueries({ queryKey: ['vendor-stats'] });
    qc.invalidateQueries({ queryKey: ['vendor-profile'] });
  };

  const createPayout = useMutation({
    mutationFn: () => api.post('/payouts', { vendorId: form.vendorId, amount: Number(form.amount), status: form.status }),
    onSuccess: () => {
      notify({ type: 'success', message: 'Payout recorded.' });
      setForm({ vendorId: '', amount: '', status: 'pending' });
      refresh();
    },
    onError: (err) => notify({ type: 'error', message: err?.data?.error || err.message }),
  });

  const markPaid = useMutation({
    mutationFn: (id) => api.patch(`/payouts/${id}`, { status: 'paid' }),
    onSuccess: () => {
      notify({ type: 'success', message: 'Payout marked as paid.' });
      refresh();
    },
    onError: (err) => notify({ type: 'error', message: err?.data?.error || err.message }),
  });

  const valid = form.vendorId && Number(form.amount) > 0;

  return (
    <div className="stack gap-lg">
      <div className="cards-3 grid">
        <StatCard label="Waiting to be paid" value={formatCurrency(totals.pending)} icon={Clock} tone="amber" loading={payouts.isLoading} />
        <StatCard label="Paid out" value={formatCurrency(totals.paid)} icon={CheckCircle2} tone="success" loading={payouts.isLoading} />
        <StatCard label="Payouts" value={totals.count} hint={filterVendor ? vendorName[filterVendor] : 'All merchants'} icon={Wallet} loading={payouts.isLoading} />
      </div>

      <div className="grid three-one">
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">Payouts</p>
              <h3>History</h3>
            </div>
            <select className="input" style={{ width: 'auto' }} value={filterVendor} onChange={(e) => setFilterVendor(e.target.value)} aria-label="Merchant">
              <option value="">All merchants</option>
              {(vendors.data || []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          </div>
          {payouts.isLoading ? (
            <SkeletonRows rows={4} />
          ) : payouts.isError ? (
            <ErrorState error={payouts.error} onRetry={() => payouts.refetch()} />
          ) : !(payouts.data || []).length ? (
            <EmptyState icon={Wallet} title="No payouts yet" message="Record a payout when you transfer money to a merchant." compact />
          ) : (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr><th>Payout</th><th>Merchant</th><th className="num">Amount</th><th>Status</th><th>Created</th><th className="actions" /></tr>
                </thead>
                <tbody>
                  {payouts.data.map((p) => (
                    <tr key={p.id}>
                      <td className="mono">#{shortId(p.id)}</td>
                      <td className="truncate">{vendorName[p.vendor_id] || p.vendor_id}</td>
                      <td className="num font-bold">{formatCurrency(p.amount)}</td>
                      <td><StatusPill value={p.status} /></td>
                      <td className="nowrap muted">{formatDateTime(p.created_at)}</td>
                      <td className="actions">
                        {p.status !== 'paid' ? (
                          <button type="button" className="btn small" disabled={markPaid.isPending} onClick={() => markPaid.mutate(p.id)}>
                            <CheckCircle size={14} /> Mark paid
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">Record</p>
              <h3>New payout</h3>
            </div>
          </div>
          <form className="form" onSubmit={(e) => { e.preventDefault(); if (valid) createPayout.mutate(); }}>
            <label className="label">
              Merchant
              <select className="input" value={form.vendorId} onChange={(e) => setForm((f) => ({ ...f, vendorId: e.target.value }))}>
                <option value="">Choose a merchant</option>
                {(vendors.data || []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
            </label>
            <label className="label">
              Amount
              <div className="input-group">
                <span className="input-addon">OMR</span>
                <input className="input" type="number" min="0" step="0.001" value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} />
              </div>
            </label>
            <label className="label">
              Status
              <select className="input" value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}>
                <option value="pending">Pending (not sent yet)</option>
                <option value="paid">Paid (already sent)</option>
              </select>
            </label>
            <button className="btn primary" type="submit" disabled={createPayout.isPending || !valid}>
              {createPayout.isPending ? <span className="spinner" /> : <Plus size={14} />} Record payout
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
