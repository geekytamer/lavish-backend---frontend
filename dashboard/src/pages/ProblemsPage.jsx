// 1.37.0: order problems (complaints, returns and refunds).
// Store: answers each problem with a refund, a replacement or a "no" with a reason.
// Admin: sees every problem, steps in to decide, marks refunds as sent, and
// sets the rules (return days, store answer days, refund days).
// 1.39.0: each problem reads as a chat: the other side's messages on one side,
// yours on the other, Lavish in its own colour, and the steps as small lines.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import {
  AlarmClock, BadgeCheck, CircleDollarSign, Gavel, Hourglass, LifeBuoy, PackageX, RefreshCcw, Search, SendHorizontal, Settings2, ShieldAlert,
} from 'lucide-react';
import { useApiClient } from '../lib/api.js';
import { useApp } from '../context/app-context.js';
import { useToast } from '../context/toast-context.js';
import { formatCurrencyStr, formatDate, formatDateTime, relativeTime, shortId } from '../lib/formatters.jsx';
import { StatCard } from '../components/StatCard.jsx';
import { ImageBox } from '../components/ImageBox.jsx';
import { Modal } from '../components/Modal.jsx';
import { SearchBox, Segmented } from '../components/Segmented.jsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/States.jsx';
import { t } from '../i18n/index.js';

const REASONS = {
  not_arrived: t("Didn't arrive"),
  wrong_item: t("Wrong item"),
  damaged: t("Damaged"),
  not_as_described: t("Not as described"),
  wrong_size: t("Wrong size or colour"),
  missing_parts: t("Something is missing"),
  other: t("Other problem"),
};
const WANTS = { refund: t("Wants a refund"), replacement: t("Wants a replacement"), return: t("Wants to return it") };

/** One short line for where a problem is. */
function problemStatus(p, isAdmin) {
  if (p.status === 'open') {
    if (p.storeLate) return { label: t("Store is late"), tone: 'danger' };
    return { label: isAdmin ? t("Waiting for the store") : t("Needs your answer"), tone: 'amber' };
  }
  if (p.status === 'answered') return { label: t("Waiting for the customer"), tone: 'info' };
  if (p.status === 'escalated') return { label: isAdmin ? t("Needs Lavish's decision") : t("Lavish is deciding"), tone: isAdmin ? 'danger' : 'brand' };
  if (p.status === 'withdrawn') return { label: t("Closed by the customer"), tone: 'subtle' };
  if (p.outcome === 'refund') {
    return { label: p.refund?.status === 'sent' ? t("Refunded {0}", { 0: formatCurrencyStr(p.refund.amount) }) : t("Refund {0} to send", { 0: formatCurrencyStr(p.refund?.amount) }), tone: p.refund?.status === 'sent' ? 'success' : 'amber' };
  }
  if (p.outcome === 'replacement') return { label: t("Replacement"), tone: 'success' };
  return { label: t("Declined"), tone: 'subtle' };
}

const STORE_ACTIONS = {
  refund: t("Refund"),
  replacement: t("Send a replacement"),
  reject: t("Say no"),
};

function RulesDialog({ open, rules, onClose }) {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const [draft, setDraft] = useState(rules);
  const save = useMutation({
    mutationFn: () => api.put('/problems/rules', Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, Number(v)]))),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['problems'] });
      notify({ type: 'success', message: t("Rules saved. The app shows them to customers.") });
      onClose();
    },
    onError: (err) => notify({ type: 'error', message: err?.data?.error || err.message }),
  });
  const row = (key, label, help) => (
    <label className="label" key={key}>
      {label}
      <div className="input-group">
        <input className="input" type="number" min="1" step="1" value={draft[key] ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))} />
        <span className="input-addon" style={{ borderInlineEnd: 'none', borderInlineStart: '1px solid var(--border)' }}>{t("days")}</span>
      </div>
      <span className="field-hint">{help}</span>
    </label>
  );
  return (
    <Modal
      open={open}
      title={t("Problem and refund rules")}
      subtitle={t("Shown to customers in the app and to stores here")}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>{t("Cancel")}</button>
          <button type="button" className="btn brand" disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? <span className="spinner" /> : null} {t("Save rules")}</button>
        </>
      )}
    >
      <div className="stack gap-md">
        {row('returnDays', t("Customers can report a problem for"), t("Days after the item is delivered"))}
        {row('storeDays', t("Stores must answer within"), t("Working days (Friday and Saturday don't count)"))}
        {row('refundDays', t("Lavish sends refunds within"), t("Working days after a refund is agreed"))}
        {row('customerDays', t("Customers can reply to a store's answer for"), t("Days. After that the store's answer is accepted"))}
      </div>
    </Modal>
  );
}

function Photos({ photos }) {
  if (!photos?.length) return <p className="muted xs">{t("No photos")}</p>;
  return (
    <div className="problem-photos">
      {photos.map((src) => (
        <a key={src} href={src} target="_blank" rel="noreferrer" className="problem-photo">
          <ImageBox src={src} alt={t("Customer photo")} rounded={10} />
        </a>
      ))}
    </div>
  );
}

/** The words for one chat entry: a bold first line (for steps) and the typed text. */
function chatWords(m, isAdmin) {
  const money = (n) => formatCurrencyStr(n);
  switch (m.kind) {
    case 'report':
      return { head: `${t("Reported a problem")}: ${REASONS[m.reason] || m.reason}`, sub: WANTS[m.wants] };
    case 'answer':
      return {
        head: m.action === 'refund' ? t("Offers a refund of {0}", { 0: money(m.amount) })
          : m.action === 'replacement' ? t("Will send a replacement") : t("Says no"),
      };
    case 'decision': {
      const what = m.outcome === 'refund' ? t("Refund {0}", { 0: money(m.amount) })
        : m.outcome === 'replacement' ? t("The store sends a replacement") : t("No refund or replacement");
      const who = isAdmin && m.paidBy ? (m.paidBy === 'lavish' ? t("Lavish pays") : t("The store pays")) : null;
      return { head: `${t("Lavish decided")}: ${what}`, sub: who };
    }
    case 'refund_sent':
      return { head: t("Refund of {0} sent to the customer's card", { 0: money(m.amount) }), sub: m.reference ? `${t("Reference")}: ${m.reference}` : null };
    case 'escalated': return { line: t("The customer asked Lavish to help") };
    case 'accepted': return { line: t("The customer accepted the store's answer") };
    case 'auto': return { line: t("The customer didn't reply, so the store's answer stands") };
    case 'closed_by_store': return { line: t("Closed with the store's answer") };
    case 'withdrawn': return { line: t("The customer closed the problem") };
    default: return {};
  }
}

/**
 * The problem as a chat. Your own messages are on the end side (right in
 * English): the store's for a store, Lavish's and the store's for the admin.
 */
function ProblemChat({ problem: p, isAdmin }) {
  const end = useRef(null);
  const count = p.chat?.length || 0;
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [count]);
  const name = {
    customer: p.customer?.name || t("Customer"),
    store: p.store?.name || t("Store"),
    lavish: t("Lavish"),
  };
  const mine = (from) => (isAdmin ? from !== 'customer' : from === 'store');
  return (
    <div className="pchat" aria-label={t("Messages")}>
      {(p.chat || []).map((m) => {
        const w = chatWords(m, isAdmin);
        if (m.from === 'system') {
          return (
            <div key={m.id} className="pchat-line">
              <span>{w.line}</span>
              <span className="muted">{formatDateTime(m.at)}</span>
            </div>
          );
        }
        return (
          <div key={m.id} className={clsx('pchat-row', mine(m.from) ? 'mine' : 'theirs', m.from)}>
            <span className="pchat-name">{name[m.from]}</span>
            <div className="pchat-bubble">
              {w.head ? <b className="pchat-head">{w.head}</b> : null}
              {w.sub ? <span className="pchat-sub">{w.sub}</span> : null}
              {m.text ? <p className="pchat-text" dir="auto">{m.text}</p> : null}
              {m.photos?.length ? <Photos photos={m.photos} /> : null}
            </div>
            <span className="pchat-time" title={formatDateTime(m.at)}>{relativeTime(m.at)}</span>
          </div>
        );
      })}
      {p.chatDeletedAt ? (
        <div className="pchat-line">
          <span>{t("Settled: the messages and photos were deleted")}</span>
          <span className="muted">{formatDateTime(p.chatDeletedAt)}</span>
        </div>
      ) : null}
      <div ref={end} />
    </div>
  );
}

function ChatComposer({ problem: p }) {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const [text, setText] = useState('');
  const send = useMutation({
    mutationFn: () => api.post(`/problems/${p.id}/messages`, { text }),
    onSuccess: () => {
      setText('');
      qc.invalidateQueries({ queryKey: ['problems'] });
    },
    onError: (err) => notify({ type: 'error', message: err?.data?.error || err.message }),
  });
  const ready = text.trim() && !send.isPending;
  return (
    <form className="pchat-compose" onSubmit={(e) => { e.preventDefault(); if (ready) send.mutate(); }}>
      <textarea
        className="input"
        rows={2}
        maxLength={1000}
        dir="auto"
        value={text}
        placeholder={t("Write a message...")}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (ready) send.mutate(); } }}
      />
      <button type="submit" className="btn brand" disabled={!ready} aria-label={t("Send")}>
        {send.isPending ? <span className="spinner" /> : <SendHorizontal size={16} />} {t("Send")}
      </button>
    </form>
  );
}

function ProblemDialog({ problem: p, isAdmin, rules, onClose }) {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const [action, setAction] = useState(p.wants === 'replacement' ? 'replacement' : 'refund');
  const [amount, setAmount] = useState(String(p.maxRefund ?? ''));
  const [message, setMessage] = useState('');
  const [outcome, setOutcome] = useState('refund');
  const [paidBy, setPaidBy] = useState('store');
  const [note, setNote] = useState('');
  const [reference, setReference] = useState('');

  const done = (msg) => () => {
    qc.invalidateQueries({ queryKey: ['problems'] });
    qc.invalidateQueries({ queryKey: ['payouts'] });
    notify({ type: 'success', message: msg });
    setMessage('');
    setNote('');
  };
  const fail = (err) => notify({ type: 'error', message: err?.data?.error || err.message });
  const answer = useMutation({
    mutationFn: () => api.post(`/problems/${p.id}/answer`, { action, amount: action === 'refund' ? Number(amount) : undefined, message }),
    onSuccess: done(t("Answer sent to the customer.")),
    onError: fail,
  });
  const decide = useMutation({
    mutationFn: () => api.post(`/problems/${p.id}/decide`, { outcome, amount: outcome === 'refund' ? Number(amount) : undefined, paidBy, note }),
    onSuccess: done(t("Decision saved. The customer and the store are told.")),
    onError: fail,
  });
  const sent = useMutation({
    mutationFn: () => api.post(`/problems/${p.id}/refund-sent`, { reference }),
    onSuccess: done(t("Refund marked as sent. The customer is told.")),
    onError: fail,
  });

  const st = problemStatus(p, isAdmin);
  const storeCanAnswer = !isAdmin && (p.status === 'open' || p.status === 'answered');
  const adminCanDecide = isAdmin && ['open', 'answered', 'escalated'].includes(p.status);
  const refundToSend = isAdmin && p.outcome === 'refund' && p.refund?.status !== 'sent';
  const omr = t("OMR");

  return (
    <Modal
      open
      size="wide"
      title={p.item.name || t("Removed product")}
      subtitle={`${t("Order no. {0}", { 0: shortId(p.orderId) })}${isAdmin ? ` · ${p.store.name}` : ''}`}
      onClose={onClose}
    >
      <div className="problem-detail">
        <div className="stack gap-md">
          <div className="row gap-md">
            <ImageBox src={p.item.imageUrl} alt="" style={{ width: 72, height: 96, flex: 'none' }} rounded={10} />
            <div className="stack gap-xs" style={{ minWidth: 0 }}>
              <span className={clsx('pill', st.tone)}>{st.label}</span>
              <b>{REASONS[p.reason] || p.reason}</b>
              <span className="muted xs">{WANTS[p.wants]}</span>
              <span className="muted xs">
                {[p.item.size, p.item.color].filter(Boolean).join(' · ')}{p.item.size || p.item.color ? ' · ' : ''}
                {t("Qty {0}", { 0: p.item.quantity })} · {formatCurrencyStr(p.item.lineTotal)}
              </span>
            </div>
          </div>
          {p.customer ? (
            <div className="card subtle">
              <p className="eyebrow">{t("Customer")}</p>
              <b>{p.customer.name || p.customer.email || '—'}</b>
              <div className="muted xs">{[p.customer.phone, p.customer.email].filter(Boolean).join(' · ')}</div>
            </div>
          ) : null}
          {p.status === 'open' && p.storeDueAt ? (
            <p className={clsx('xs', p.storeLate ? 'text-danger' : 'muted')}>
              <AlarmClock size={12} /> {p.storeLate ? t("The store was due to answer by {0}", { 0: formatDate(p.storeDueAt) }) : t("Store answers by {0}", { 0: formatDate(p.storeDueAt) })}
            </p>
          ) : null}
          {p.refund && isAdmin ? (
            <p className="xs">{p.refund.paidBy === 'lavish' ? t("Lavish pays this refund.") : p.refund.fromNextPayment ? t("Taken off the store's next payment.") : t("Taken from the store's money for this item.")}</p>
          ) : null}
          {!isAdmin && p.refund ? <p className="xs">{t("Lavish sends the money back to the customer. It comes from your payment for this item.")}</p> : null}
        </div>

        <div className="stack gap-md">
          <div className="pchat-box">
            <ProblemChat problem={p} isAdmin={isAdmin} />
            {p.canMessage ? <ChatComposer problem={p} /> : <p className="muted xs pchat-closed">{t("This problem is closed.")}</p>}
          </div>

          {storeCanAnswer ? (
            <section className="form-section">
              <div className="form-section-title"><LifeBuoy size={15} /> {p.status === 'answered' ? t("Change your answer") : t("Your answer")}</div>
              <Segmented ariaLabel={t("Your answer")} value={action} onChange={setAction} options={Object.entries(STORE_ACTIONS).map(([value, label]) => ({ value, label }))} />
              {action === 'refund' ? (
                <label className="label">
                  {t("Amount to refund")}
                  <div className="input-group">
                    <span className="input-addon">{omr}</span>
                    <input className="input" type="number" min="0.001" step="0.001" max={p.maxRefund} value={amount} onChange={(e) => setAmount(e.target.value)} />
                  </div>
                  <span className="field-hint">{t("Up to {0}, what the customer paid for this item. The full amount closes the problem at once.", { 0: formatCurrencyStr(p.maxRefund) })}</span>
                </label>
              ) : null}
              <label className="label">
                {action === 'reject' ? t("Why (the customer sees this)") : t("Message to the customer (optional)")}
                <textarea className="input" rows={3} maxLength={600} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={action === 'replacement' ? t("For example: we send size M tomorrow, the driver collects the old one") : ''} />
              </label>
              <p className="muted xs">{t("The money for this item stays held until the problem is closed. If the customer doesn't agree, Lavish decides.")}</p>
              <div className="row gap-sm">
                <button type="button" className="btn brand" disabled={answer.isPending || (action === 'reject' && !message.trim())} onClick={() => answer.mutate()}>
                  {answer.isPending ? <span className="spinner" /> : null} {t("Send answer")}
                </button>
              </div>
            </section>
          ) : null}

          {adminCanDecide ? (
            <section className="form-section">
              <div className="form-section-title"><Gavel size={15} /> {t("Lavish decides")}</div>
              <Segmented ariaLabel={t("Decision")} value={outcome} onChange={setOutcome} options={[{ value: 'refund', label: t("Refund") }, { value: 'replacement', label: t("Replacement") }, { value: 'rejected', label: t("Decline") }]} />
              {outcome === 'refund' ? (
                <div className="form two">
                  <label className="label">
                    {t("Amount")}
                    <div className="input-group">
                      <span className="input-addon">{omr}</span>
                      <input className="input" type="number" min="0.001" step="0.001" max={p.maxRefund} value={amount} onChange={(e) => setAmount(e.target.value)} />
                    </div>
                    <span className="field-hint">{t("Up to {0}", { 0: formatCurrencyStr(p.maxRefund) })}</span>
                  </label>
                  <div className="label">
                    {t("Who pays")}
                    <Segmented ariaLabel={t("Who pays")} value={paidBy} onChange={setPaidBy} options={[{ value: 'store', label: t("The store") }, { value: 'lavish', label: t("Lavish") }]} />
                  </div>
                </div>
              ) : null}
              <label className="label">
                {t("Note to the customer and the store (optional)")}
                <textarea className="input" rows={2} maxLength={600} value={note} onChange={(e) => setNote(e.target.value)} />
              </label>
              <div className="row gap-sm">
                <button type="button" className="btn brand" disabled={decide.isPending} onClick={() => decide.mutate()}>{decide.isPending ? <span className="spinner" /> : null} {t("Save decision")}</button>
              </div>
            </section>
          ) : null}

          {refundToSend ? (
            <section className="form-section">
              <div className="form-section-title"><CircleDollarSign size={15} /> {t("Send the refund")}</div>
              <p className="xs">{t("Refund {0} in the Thawani merchant portal (find the payment of order {1}), within {2} working days. Then mark it here.", { 0: formatCurrencyStr(p.refund.amount), 1: shortId(p.orderId), 2: rules?.refundDays ?? 5 })}</p>
              <label className="label">
                {t("Refund reference (optional)")}
                <input className="input" maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} />
              </label>
              <div className="row gap-sm">
                <button type="button" className="btn brand" disabled={sent.isPending} onClick={() => sent.mutate()}>{sent.isPending ? <span className="spinner" /> : null} {t("Mark refund as sent")}</button>
              </div>
            </section>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}

export function ProblemsPage() {
  const api = useApiClient();
  const { isAdmin } = useApp();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState('active');
  const [search, setSearch] = useState('');
  const [rulesOpen, setRulesOpen] = useState(false);
  const openId = params.get('id');
  // While a problem is open on screen, new chat messages come in every 15 s.
  const query = useQuery({ queryKey: ['problems', api.base], queryFn: () => api.get('/problems'), refetchInterval: openId ? 15000 : false });
  const all = useMemo(() => query.data?.problems || [], [query.data]);
  const counts = query.data?.counts || {};
  const rules = query.data?.rules;
  const opened = all.find((p) => p.id === openId);
  const open = (id) => setParams(id ? { id } : {}, { replace: true });

  const tabs = isAdmin
    ? [
      { value: 'active', label: t("Active"), test: (p) => ['open', 'answered', 'escalated'].includes(p.status) },
      { value: 'escalated', label: t("Needs Lavish"), test: (p) => p.status === 'escalated' || (p.status === 'open' && p.storeLate) },
      { value: 'refunds', label: t("Refunds to send"), test: (p) => p.outcome === 'refund' && p.refund?.status !== 'sent' },
      { value: 'closed', label: t("Closed"), test: (p) => !['open', 'answered', 'escalated'].includes(p.status) },
      { value: 'all', label: t("All"), test: () => true },
    ]
    : [
      { value: 'active', label: t("Active"), test: (p) => ['open', 'answered', 'escalated'].includes(p.status) },
      { value: 'open', label: t("Needs your answer"), test: (p) => p.status === 'open' },
      { value: 'closed', label: t("Closed"), test: (p) => !['open', 'answered', 'escalated'].includes(p.status) },
      { value: 'all', label: t("All"), test: () => true },
    ];
  const current = tabs.find((x) => x.value === tab) || tabs[0];
  const q = search.trim().toLowerCase();
  const list = all.filter(current.test).filter((p) => !q || [p.item.name, p.store.name, p.customer?.name, p.customer?.email, p.orderId, shortId(p.orderId)]
    .some((x) => String(x || '').toLowerCase().includes(q)));
  const loading = query.isLoading;

  return (
    <div className="stack gap-lg">
      <div className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">{isAdmin ? t("Customers and stores") : t("My store")}</p>
            <h3>{t("Order problems")}</h3>
            <p className="muted small-text">
              {rules
                ? t("Customers can report a problem up to {0} days after delivery. Stores answer within {1} working days. Refunds are sent within {2} working days.", { 0: rules.returnDays, 1: rules.storeDays, 2: rules.refundDays })
                : t("Complaints, returns and refunds for each item.")}
            </p>
          </div>
          {isAdmin && rules ? (
            <button type="button" className="btn" onClick={() => setRulesOpen(true)}><Settings2 size={15} /> {t("Rules")}</button>
          ) : null}
        </div>
      </div>

      <div className="cards-4 grid">
        {isAdmin ? (
          <>
            <StatCard label={t("Needs Lavish's decision")} value={counts.escalated ?? 0} icon={Gavel} tone={counts.escalated ? 'danger' : 'neutral'} loading={loading} onClick={() => setTab('escalated')} />
            <StatCard label={t("Stores late to answer")} value={counts.late ?? 0} icon={AlarmClock} tone={counts.late ? 'danger' : 'neutral'} loading={loading} onClick={() => setTab('escalated')} />
            <StatCard label={t("Waiting for the store")} value={counts.open ?? 0} icon={Hourglass} tone="amber" loading={loading} onClick={() => setTab('active')} />
            <StatCard label={t("Refunds to send")} value={counts.refundToSend ?? 0} icon={CircleDollarSign} tone={counts.refundToSend ? 'amber' : 'neutral'} loading={loading} onClick={() => setTab('refunds')} />
          </>
        ) : (
          <>
            <StatCard label={t("Needs your answer")} value={counts.open ?? 0} icon={ShieldAlert} tone={counts.open ? 'danger' : 'neutral'} loading={loading} onClick={() => setTab('open')} />
            <StatCard label={t("Late")} value={counts.late ?? 0} hint={t("Past the answer date")} icon={AlarmClock} tone={counts.late ? 'danger' : 'neutral'} loading={loading} onClick={() => setTab('open')} />
            <StatCard label={t("Waiting for the customer")} value={counts.answered ?? 0} icon={RefreshCcw} tone="info" loading={loading} onClick={() => setTab('active')} />
            <StatCard label={t("Closed")} value={counts.closed ?? 0} icon={BadgeCheck} tone="success" loading={loading} onClick={() => setTab('closed')} />
          </>
        )}
      </div>

      <div className="card">
        <div className="stack gap-md" style={{ marginBottom: 12 }}>
          <Segmented ariaLabel={t("Filter")} value={current.value} onChange={setTab} options={tabs.map((x) => ({ value: x.value, label: x.label, count: all.filter(x.test).length }))} />
          <div className="toolbar">
            <SearchBox value={search} onChange={setSearch} placeholder={isAdmin ? t("Product, store, customer or order") : t("Product, customer or order")} icon={Search} />
          </div>
        </div>
        {loading ? <SkeletonRows rows={5} height={72} /> : query.isError ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : !list.length ? (
          <EmptyState icon={PackageX} title={tab === 'active' ? t("No open problems") : t("Nothing here")} message={tab === 'active' ? t("When a customer reports a problem with an order, it shows here.") : null} />
        ) : (
          <ul className="problem-list">
            {list.map((p) => {
              const st = problemStatus(p, isAdmin);
              return (
                <li key={p.id}>
                  <button type="button" className="problem-row" onClick={() => open(p.id)}>
                    <ImageBox src={p.item.imageUrl} alt="" style={{ width: 48, height: 64, flex: 'none' }} rounded={8} />
                    <span className="stack gap-xs" style={{ minWidth: 0, flex: 1 }}>
                      <b className="truncate">{p.item.name || t("Removed product")}</b>
                      <span className="muted xs truncate">
                        {REASONS[p.reason]} · {WANTS[p.wants]}
                        {isAdmin ? ` · ${p.store.name}` : ''}
                      </span>
                      <span className="muted xs truncate">
                        {t("Order no. {0}", { 0: shortId(p.orderId) })} · {p.customer?.name || p.customer?.email || ''} · {relativeTime(p.createdAt)}
                      </span>
                    </span>
                    <span className="stack gap-xs" style={{ alignItems: 'flex-end', flex: 'none' }}>
                      <span className={clsx('pill', st.tone)}>{st.label}</span>
                      {p.status === 'open' && p.storeDueAt ? (
                        <span className={clsx('xs', p.storeLate ? 'text-danger' : 'muted')}>{t("Answer by {0}", { 0: formatDate(p.storeDueAt) })}</span>
                      ) : null}
                      {p.photos?.length ? <span className="muted xs">{p.photos.length === 1 ? t("1 photo") : t("{0} photos", { 0: p.photos.length })}</span> : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {opened ? <ProblemDialog key={opened.id} problem={opened} isAdmin={isAdmin} rules={rules} onClose={() => open(null)} /> : null}
      {rulesOpen && rules ? <RulesDialog open rules={rules} onClose={() => setRulesOpen(false)} /> : null}
    </div>
  );
}
