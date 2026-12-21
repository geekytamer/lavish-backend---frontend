// Admin "Policies" (dashboard 1.42.0, server 1.42.0, app 2.38.0).
// The customer policies the app shows: the short points on the first-launch
// page ("Before you start" + I agree) and the full text in the side menu
// "Policies". English and Arabic side by side. Add, change, move or delete
// any section or line; nothing reaches the app until Save.
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown, ArrowUp, Bell, CreditCard, FileText, Flag, Gift, Info, Lock, MessageCircle, Plus, RotateCcw,
  RotateCw, Save, Shield, ShoppingBag, Smartphone, Star, Trash2, Truck, ChevronDown,
} from 'lucide-react';
import { errorMessage, useApiClient } from '../lib/api.js';
import { useToast } from '../context/toast-context.js';
import { Segmented } from '../components/Segmented.jsx';
import { ConfirmDialog } from '../components/Modal.jsx';
import { ErrorState, SkeletonRows } from '../components/States.jsx';
import { formatDateTime } from '../lib/formatters.jsx';
import { isRTL, t } from '../i18n/index.js';

// The icon names the app knows (server lib/policies.js ICONS), drawn here
// with the closest dashboard icon.
const ICONS = {
  refunds: RotateCw, terms: FileText, privacy: Lock, phone: Smartphone, shield: Shield, bag: ShoppingBag, bell: Bell,
  flag: Flag, truck: Truck, gift: Gift, card: CreditCard, chat: MessageCircle, star: Star, info: Info,
};
const ICON_NAMES = {
  refunds: t("Refunds"), terms: t("Paper"), privacy: t("Lock"), phone: t("Phone"), shield: t("Shield"), bag: t("Bag"),
  bell: t("Bell"), flag: t("Flag"), truck: t("Delivery"), gift: t("Gift"), card: t("Card"), chat: t("Chat"), star: t("Star"), info: t("Info"),
};

const TYPES = {
  paragraph: { label: t("Paragraph"), help: t("Plain text.") },
  bullet: { label: t("Point"), help: t("A line with a purple dot. Bold words in front are optional.") },
  heading: { label: t("Small heading"), help: t("Bold words that start a group of lines.") },
  note: { label: t("Highlighted note"), help: t("A sentence in a light purple box.") },
  step: { label: t("Numbered step"), help: t("Steps next to each other are numbered 1, 2, 3 by the app.") },
  row: { label: t("Case + time"), help: t("A case, what the customer gets, and a small pill such as “7 days”.") },
};

let keySeq = 0;
const withKey = (o) => ({ ...o, _k: `k${(keySeq += 1)}` });
const prepare = (p) => ({
  summary: (p.summary || []).map(withKey),
  sections: (p.sections || []).map((s) => withKey({ ...s, items: (s.items || []).map(withKey) })),
});
const noKey = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== '_k'));
const strip = (d) => ({
  summary: d.summary.map(noKey),
  sections: d.sections.map((s) => ({ ...noKey(s), items: s.items.map(noKey) })),
});

const move = (list, i, by) => {
  const j = i + by;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
};

function IconPick({ value, onChange }) {
  const Icon = ICONS[value] || Info;
  return (
    <label className="label" style={{ minWidth: 150 }}>
      {t("Icon")}
      <span className="row gap-xs" style={{ alignItems: 'center' }}>
        <span className="policy-icon"><Icon size={18} /></span>
        <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
          {Object.keys(ICONS).map((k) => <option key={k} value={k}>{ICON_NAMES[k]}</option>)}
        </select>
      </span>
    </label>
  );
}

function MoveButtons({ index, count, onMove, onDelete, deleteLabel }) {
  return (
    <span className="row gap-xs" style={{ flex: '0 0 auto' }}>
      <button type="button" className="icon-btn" title={t("Move up")} aria-label={t("Move up")} disabled={index === 0} onClick={() => onMove(-1)}><ArrowUp size={16} /></button>
      <button type="button" className="icon-btn" title={t("Move down")} aria-label={t("Move down")} disabled={index === count - 1} onClick={() => onMove(1)}><ArrowDown size={16} /></button>
      <button type="button" className="icon-btn danger" title={deleteLabel} aria-label={deleteLabel} onClick={onDelete}><Trash2 size={16} /></button>
    </span>
  );
}

// Two boxes side by side: English and Arabic.
function Pair({ label, en, ar, onEn, onAr, multi, max }) {
  const Field = multi ? 'textarea' : 'input';
  return (
    <div className="form two">
      <label className="label">{label} ({t("English")})
        <Field className="input" dir="ltr" rows={multi ? 2 : undefined} maxLength={max} value={en || ''} onChange={(e) => onEn(e.target.value)} />
      </label>
      <label className="label">{label} ({t("Arabic")})
        <Field className="input" dir="rtl" rows={multi ? 2 : undefined} maxLength={max} value={ar || ''} onChange={(e) => onAr(e.target.value)} />
      </label>
    </div>
  );
}

function LineEditor({ item, index, count, onChange, onMove, onDelete }) {
  const set = (patch) => onChange({ ...item, ...patch });
  const short = item.type === 'heading';
  return (
    <div className="policy-line">
      <div className="row gap-sm" style={{ alignItems: 'flex-end', justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <label className="label" style={{ minWidth: 180 }}>
          {t("Kind of line")}
          <select className="input" value={item.type} onChange={(e) => set({ type: e.target.value })}>
            {Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </label>
        <span className="muted xs" style={{ flex: '1 1 200px', paddingBottom: 8 }}>{TYPES[item.type]?.help}</span>
        <MoveButtons index={index} count={count} onMove={onMove} onDelete={onDelete} deleteLabel={t("Delete line")} />
      </div>
      {item.type === 'bullet' ? (
        <Pair label={t("Bold words (optional)")} en={item.boldEn} ar={item.boldAr} onEn={(v) => set({ boldEn: v })} onAr={(v) => set({ boldAr: v })} max={120} />
      ) : null}
      <Pair
        label={item.type === 'row' ? t("Case") : t("Text")}
        en={item.textEn} ar={item.textAr}
        onEn={(v) => set({ textEn: v })} onAr={(v) => set({ textAr: v })}
        multi={!short && item.type !== 'row'} max={short || item.type === 'row' ? 120 : 2000}
      />
      {item.type === 'row' ? (
        <>
          <Pair label={t("What the customer gets")} en={item.detailEn} ar={item.detailAr} onEn={(v) => set({ detailEn: v })} onAr={(v) => set({ detailAr: v })} max={240} />
          <Pair label={t("Pill")} en={item.badgeEn} ar={item.badgeAr} onEn={(v) => set({ badgeEn: v })} onAr={(v) => set({ badgeAr: v })} max={60} />
        </>
      ) : null}
    </div>
  );
}

function SectionEditor({ section, index, count, open, onToggle, onChange, onMove, onDelete }) {
  const set = (patch) => onChange({ ...section, ...patch });
  const Icon = ICONS[section.icon] || Info;
  const [newType, setNewType] = useState('bullet');
  const items = section.items;
  const setItems = (next) => set({ items: next });
  return (
    <div className={`card policy-section ${open ? 'open' : ''}`}>
      <div className="row gap-sm" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
        <button type="button" className="policy-section-head" aria-expanded={open} onClick={onToggle}>
          <span className="policy-icon"><Icon size={18} /></span>
          <span style={{ minWidth: 0 }}>
            <strong className="truncate" style={{ display: 'block' }}>{(isRTL() ? section.titleAr || section.titleEn : section.titleEn || section.titleAr) || t("New section")}</strong>
            <span className="muted xs">{isRTL() ? section.titleEn : section.titleAr}</span>
          </span>
          <span className="muted xs" style={{ marginInlineStart: 'auto' }}>{t("{0} lines", { 0: items.length })}</span>
          <ChevronDown size={16} className="policy-chevron" />
        </button>
        <MoveButtons index={index} count={count} onMove={onMove} onDelete={onDelete} deleteLabel={t("Delete section")} />
      </div>
      {open ? (
        <div className="stack gap-md" style={{ marginTop: 12 }}>
          <div className="row gap-sm" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <IconPick value={section.icon} onChange={(v) => set({ icon: v })} />
            <div style={{ flex: '1 1 400px' }}>
              <Pair label={t("Title")} en={section.titleEn} ar={section.titleAr} onEn={(v) => set({ titleEn: v })} onAr={(v) => set({ titleAr: v })} max={120} />
            </div>
          </div>
          {items.map((it, i) => (
            <LineEditor
              key={it._k}
              item={it}
              index={i}
              count={items.length}
              onChange={(next) => setItems(items.map((x, j) => (j === i ? next : x)))}
              onMove={(by) => setItems(move(items, i, by))}
              onDelete={() => setItems(items.filter((_, j) => j !== i))}
            />
          ))}
          <div className="row gap-sm" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <select className="input" style={{ width: 'auto' }} value={newType} onChange={(e) => setNewType(e.target.value)} aria-label={t("Kind of line")}>
              {Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
            <button type="button" className="btn" onClick={() => setItems([...items, withKey({ type: newType, textEn: '', textAr: '' })])}>
              <Plus size={16} /> {t("Add line")}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function SummaryEditor({ points, onChange }) {
  return (
    <div className="stack gap-md">
      <p className="muted xs">{t("These short points show once, on the first page of the app, above the “I agree” button. Keep them short: up to 8.")}</p>
      {points.map((p, i) => (
        <div key={p._k} className="card policy-line">
          <div className="row gap-sm" style={{ alignItems: 'flex-end', justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <IconPick value={p.icon} onChange={(v) => onChange(points.map((x, j) => (j === i ? { ...x, icon: v } : x)))} />
            <MoveButtons index={i} count={points.length} onMove={(by) => onChange(move(points, i, by))} onDelete={() => onChange(points.filter((_, j) => j !== i))} deleteLabel={t("Delete point")} />
          </div>
          <Pair label={t("Title")} en={p.titleEn} ar={p.titleAr} max={120}
            onEn={(v) => onChange(points.map((x, j) => (j === i ? { ...x, titleEn: v } : x)))}
            onAr={(v) => onChange(points.map((x, j) => (j === i ? { ...x, titleAr: v } : x)))} />
          <Pair label={t("Text")} en={p.textEn} ar={p.textAr} multi max={2000}
            onEn={(v) => onChange(points.map((x, j) => (j === i ? { ...x, textEn: v } : x)))}
            onAr={(v) => onChange(points.map((x, j) => (j === i ? { ...x, textAr: v } : x)))} />
        </div>
      ))}
      <div>
        <button type="button" className="btn" disabled={points.length >= 8} onClick={() => onChange([...points, withKey({ icon: 'info', titleEn: '', titleAr: '', textEn: '', textAr: '' })])}>
          <Plus size={16} /> {t("Add point")}
        </button>
      </div>
    </div>
  );
}

export function PoliciesPage() {
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();
  const query = useQuery({ queryKey: ['policies-admin', api.base], queryFn: () => api.get('/content/policies/admin') });
  const [draft, setDraft] = useState(null);
  const [saved, setSaved] = useState('');
  const [tab, setTab] = useState('sections');
  const [open, setOpen] = useState(null);
  const [askAgain, setAskAgain] = useState(false);
  const [confirm, setConfirm] = useState(null); // 'reset' | { section index }

  const load = (p) => {
    const d = prepare(p);
    setDraft(d);
    setSaved(JSON.stringify(strip(d)));
  };
  // First load: copy what the server has into the editor.
  if (query.data?.policies && draft == null) load(query.data.policies);

  const changed = useMemo(() => draft != null && JSON.stringify(strip(draft)) !== saved, [draft, saved]);

  // Leaving the page with unsaved words asks first.
  useEffect(() => {
    if (!changed) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changed]);

  const onSaved = (d, message) => {
    load(d.policies);
    setAskAgain(false);
    qc.setQueryData(['policies-admin', api.base], (old) => (old ? { ...old, policies: d.policies } : old));
    notify({ type: 'success', message });
  };
  const save = useMutation({
    mutationFn: () => api.put('/content/policies', { ...strip(draft), askAgain }),
    onSuccess: (d) => onSaved(d, askAgain ? t("Saved. Every customer will be asked to agree again.") : t("Saved. Customers see the new words next time they open Policies.")),
    onError: (err) => notify({ type: 'error', message: errorMessage(err) }),
  });
  const reset = useMutation({
    mutationFn: () => api.post('/content/policies/reset', {}),
    onSuccess: (d) => { setConfirm(null); onSaved(d, t("Back to the original words.")); },
    onError: (err) => notify({ type: 'error', message: errorMessage(err) }),
  });

  if (query.isLoading || (query.data && !draft)) return <SkeletonRows rows={6} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={query.refetch} />;

  const p = query.data.policies;
  const sections = draft.sections;
  const setSections = (next) => setDraft((d) => ({ ...d, sections: next }));
  const addSection = () => {
    const s = withKey({ id: '', icon: 'terms', titleEn: '', titleAr: '', items: [withKey({ type: 'paragraph', textEn: '', textAr: '' })] });
    setSections([...sections, s]);
    setOpen(s._k);
    setTab('sections');
  };

  return (
    <div className="stack gap-lg" style={{ paddingBottom: 90 }}>
      <div className="card">
        <h3>{t("Customer policies")}</h3>
        <p className="muted xs">
          {t("The app shows these on its first page (short points + “I agree”) and in the side menu under Policies. Write both languages.")}
        </p>
        <p className="muted xs">
          {p.custom ? t("Last saved {0}.", { 0: formatDateTime(p.updatedAt) }) : t("These are the original words. Nothing has been changed yet.")}
          {' '}{t("Agreement version {0}.", { 0: p.version })}
        </p>
      </div>

      <Segmented
        ariaLabel={t("Policies")}
        value={tab}
        onChange={setTab}
        options={[
          { value: 'sections', label: t("Full policies"), count: sections.length },
          { value: 'summary', label: t("First page"), count: draft.summary.length },
        ]}
      />

      {tab === 'sections' ? (
        <div className="stack gap-md">
          {sections.map((s, i) => (
            <SectionEditor
              key={s._k}
              section={s}
              index={i}
              count={sections.length}
              open={open === s._k}
              onToggle={() => setOpen(open === s._k ? null : s._k)}
              onChange={(next) => setSections(sections.map((x, j) => (j === i ? next : x)))}
              onMove={(by) => setSections(move(sections, i, by))}
              onDelete={() => setConfirm({ section: i })}
            />
          ))}
          <div>
            <button type="button" className="btn" disabled={sections.length >= 20} onClick={addSection}><Plus size={16} /> {t("Add section")}</button>
          </div>
        </div>
      ) : (
        <SummaryEditor points={draft.summary} onChange={(next) => setDraft((d) => ({ ...d, summary: next }))} />
      )}

      <div className="policy-savebar">
        <label className="switch">
          <input type="checkbox" checked={askAgain} onChange={(e) => setAskAgain(e.target.checked)} />
          <span>{t("Ask every customer to agree again")}</span>
        </label>
        <span className="muted xs" style={{ flex: '1 1 200px' }}>
          {askAgain ? t("For big changes: the “I agree” page shows again the next time each customer opens the app.") : changed ? t("You have changes that are not saved.") : t("No changes.")}
        </span>
        <button type="button" className="btn" onClick={() => setConfirm('reset')} disabled={reset.isPending}>
          <RotateCcw size={16} /> {t("Original words")}
        </button>
        {changed ? (
          <button type="button" className="btn" onClick={() => load(p)}>{t("Undo changes")}</button>
        ) : null}
        <button type="button" className="btn brand" disabled={(!changed && !askAgain) || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? <span className="spinner" /> : <Save size={16} />} {t("Save")}
        </button>
      </div>

      <ConfirmDialog
        open={confirm === 'reset'}
        title={t("Go back to the original words?")}
        message={t("All your changes to the policies are replaced by the original text (the one written on 20 December 2026). Customers are not asked to agree again.")}
        confirmLabel={t("Use the original words")}
        danger
        busy={reset.isPending}
        onConfirm={() => reset.mutate()}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm != null && typeof confirm === 'object'}
        title={t("Delete this section?")}
        message={t("“{0}” and all its lines are removed. Nothing changes in the app until you press Save.", {
          0: confirm && typeof confirm === 'object' ? (sections[confirm.section]?.titleEn || sections[confirm.section]?.titleAr || '') : '',
        })}
        confirmLabel={t("Delete")}
        danger
        onConfirm={() => { setSections(sections.filter((_, j) => j !== confirm.section)); setConfirm(null); }}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}
