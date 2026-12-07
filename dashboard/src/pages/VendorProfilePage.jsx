import { useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  AtSign,
  Edit,
  ExternalLink,
  Mail,
  MapPin,
  MessageCircle,
  Package,
  Phone,
  Plus,
  Receipt,
  ShoppingBag,
  Star,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { useApiClient, uploadFile } from '../lib/api.js';
import { useApp } from '../context/app-context.js';
import { useToast } from '../context/toast-context.js';
import { fetchVendorStats } from '../lib/stats.js';
import { storePayload, storeToForm } from '../lib/storeForm.js';
import { instagramLink, mapsLink, telHref } from '../lib/validation.js';
import { productImage, productSku } from '../lib/catalog.js';
import { formatCurrency, formatDate, shortId } from '../lib/formatters.jsx';
import { StatCard } from '../components/StatCard.jsx';
import { StatusPill } from '../components/StatusPill.jsx';
import { ImageBox } from '../components/ImageBox.jsx';
import { StoreEditor } from '../components/StoreEditor.jsx';
import { VendorStatusActions } from '../components/VendorStatusActions.jsx';
import { EmptyState, ErrorState, Skeleton } from '../components/States.jsx';
import { t } from '../i18n/index.js';

function ContactRow({ icon, label, value, href, action, external }) {
  const Icon = icon;
  return (
    <div className="contact-row">
      <span className="activity-icon brand"><Icon size={16} /></span>
      <div style={{ minWidth: 0 }}>
        <div className="muted xs">{label}</div>
        <div className="font-bold small-text break">{value}</div>
      </div>
      {href ? (
        <a className="btn small" href={href} target={external ? '_blank' : undefined} rel={external ? 'noreferrer' : undefined}>
          {action}
        </a>
      ) : null}
    </div>
  );
}

export function VendorProfilePage() {
  const { id: routeId } = useParams();
  const { vendorId, isAdmin } = useApp();
  const resolvedId = routeId || vendorId;
  const api = useApiClient();
  const qc = useQueryClient();
  const { notify } = useToast();

  const [editorOpen, setEditorOpen] = useState(false);
  const [form, setForm] = useState(storeToForm());
  const [pending, setPending] = useState({});
  const [serverError, setServerError] = useState(null);
  const [payoutAmount, setPayoutAmount] = useState('');

  const profile = useQuery({
    queryKey: ['vendor-profile', api.base, resolvedId],
    queryFn: () => api.get(`/vendors/${resolvedId}/profile`),
    enabled: Boolean(resolvedId),
  });
  const stats = useQuery({
    queryKey: ['vendor-stats', api.base, resolvedId],
    queryFn: () => fetchVendorStats(api, resolvedId),
    enabled: Boolean(resolvedId),
  });
  const tagsQuery = useQuery({
    queryKey: ['vendor-tags', api.base],
    queryFn: () => api.get('/content/vendor-tags').then((d) => d.tags || []),
  });

  const save = useMutation({
    mutationFn: async () => {
      const body = storePayload(form, { isAdmin });
      if (pending.logo) body.logo_url = await uploadFile(api, pending.logo.file);
      if (pending.cover) body.cover_image_url = await uploadFile(api, pending.cover.file);
      return api.patch(`/vendors/${resolvedId}`, body);
    },
    onMutate: () => setServerError(null),
    onSuccess: () => {
      notify({ type: 'success', message: t("Store profile saved.") });
      closeEditor();
      qc.invalidateQueries({ queryKey: ['vendor-profile'] });
      qc.invalidateQueries({ queryKey: ['vendors'] });
    },
    onError: (err) => setServerError({ message: err?.data?.error || err.message, field: err.field }),
  });

  const createPayout = useMutation({
    mutationFn: () => api.post('/payouts', { vendorId: resolvedId, amount: Number(payoutAmount) }),
    onSuccess: () => {
      notify({ type: 'success', message: t("Payout recorded.") });
      setPayoutAmount('');
      qc.invalidateQueries({ queryKey: ['vendor-profile'] });
      qc.invalidateQueries({ queryKey: ['vendor-stats'] });
      qc.invalidateQueries({ queryKey: ['payouts'] });
    },
    onError: (err) => notify({ type: 'error', message: err?.data?.error || err.message }),
  });

  function closeEditor() {
    Object.values(pending).forEach((p) => p?.preview && URL.revokeObjectURL(p.preview));
    setPending({});
    setEditorOpen(false);
  }

  if (!resolvedId) return <Navigate to="/login" replace />;
  if (profile.isError) {
    return (
      <div className="card">
        <ErrorState error={profile.error} onRetry={() => profile.refetch()} />
      </div>
    );
  }

  const data = profile.data || {};
  const vendor = data.vendor || {};
  const s = stats.data;
  const loading = profile.isLoading;

  const openEditor = () => {
    setForm(storeToForm(vendor));
    setPending({});
    setServerError(null);
    setEditorOpen(true);
  };

  const mapUrl = mapsLink(vendor.latitude, vendor.longitude, vendor.location_text);
  const whatsapp = vendor.contact_number ? `https://wa.me/${String(vendor.contact_number).replace(/\D/g, '')}` : '';
  const instaUrl = instagramLink(vendor.instagram);
  const hasContact = vendor.phone || vendor.contact_number || vendor.email || instaUrl || vendor.location_text || mapUrl;

  return (
    <div className="stack gap-lg">
      {isAdmin ? (
        <Link to="/vendors" className="btn ghost small self-start">
          <ArrowLeft size={14} /> {t("All merchants")}
        </Link>
      ) : null}

      <div className="card vendor-hero">
        {loading ? (
          <Skeleton height={220} radius={0} />
        ) : (
          <>
            <div className="vendor-cover">{vendor.cover_image_url ? <img src={vendor.cover_image_url} alt="" /> : null}</div>
            <div className="vendor-hero-body">
              <ImageBox src={vendor.logo_url} className="vendor-logo" rounded={22} iconSize={28} />
              <div className="grow" style={{ paddingTop: 40 }}>
                <div className="row gap-sm wrap">
                  <h2 className="display truncate" style={{ fontSize: 26 }}>{vendor.name}</h2>
                  <StatusPill value={vendor.status || 'active'} />
                  {vendor.rating ? (
                    <span className="pill subtle"><Star size={12} /> {Number(vendor.rating).toFixed(1)}</span>
                  ) : null}
                </div>
                {vendor.status === 'suspended' && vendor.status_reason ? (
                  <p className="muted xs mt-xs">{t("Suspended:")} {vendor.status_reason}</p>
                ) : null}
                <div className="tags mt-sm">
                  {(vendor.tags || []).map((tItem) => (
                    <span key={tItem} className="pill subtle">{tItem}</span>
                  ))}
                </div>
              </div>
              <div className="row gap-sm wrap">
                {isAdmin ? <VendorStatusActions vendor={vendor} /> : null}
                <button type="button" className="btn primary" onClick={openEditor}>
                  <Edit size={15} /> {t("Edit store")}
                </button>
              </div>
            </div>
            {vendor.description ? <p className="description" style={{ padding: '0 24px 24px' }}>{vendor.description}</p> : null}
          </>
        )}
      </div>

      <div className="cards-4 grid">
        <StatCard label={t("Paid revenue")} value={formatCurrency(s?.revenue?.paid)} icon={TrendingUp} tone="accent" loading={stats.isLoading} />
        <StatCard label={t("Orders")} value={s?.orders?.total ?? 0} hint={t("{0} pending", { 0: s?.orders?.pending ?? 0 })} icon={ShoppingBag} tone="info" loading={stats.isLoading} />
        <StatCard label={t("Products")} value={s?.products?.total ?? 0} hint={t("{0} active", { 0: s?.products?.active ?? 0 })} icon={Package} loading={stats.isLoading} />
        <StatCard label={t("Balance")} value={formatCurrency(s?.payouts?.balance)} hint={t("{0} items sold", { 0: s?.revenue?.itemsSold ?? 0 })} icon={Wallet} loading={stats.isLoading} />
      </div>

      <div className="grid two">
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("Contact")}</p>
              <h3>{t("How customers reach the store")}</h3>
            </div>
          </div>
          {loading ? (
            <Skeleton height={120} radius={12} />
          ) : hasContact ? (
            <div className="contact-list">
              {vendor.phone ? <ContactRow icon={Phone} label={t("Phone")} value={vendor.phone} href={telHref(vendor.phone)} action={t("Call")} /> : null}
              {vendor.contact_number ? <ContactRow icon={MessageCircle} label={t("Contact number")} value={vendor.contact_number} href={whatsapp} action={t("WhatsApp")} external /> : null}
              {vendor.email ? <ContactRow icon={Mail} label={t("Email")} value={vendor.email} href={`mailto:${vendor.email}`} action={t("Email")} /> : null}
              {instaUrl ? <ContactRow icon={AtSign} label={t("Instagram")} value={`@${vendor.instagram}`} href={instaUrl} action={<><ExternalLink size={13} /> {t("Open")}</>} external /> : null}
              {vendor.location_text || mapUrl ? (
                <ContactRow icon={MapPin} label={t("Location")} value={vendor.location_text || `${vendor.latitude}, ${vendor.longitude}`} href={mapUrl} action={<><ExternalLink size={13} /> {t("Map")}</>} external />
              ) : null}
            </div>
          ) : (
            <EmptyState
              icon={Phone}
              title={t("No contact details yet")}
              message={t("Add a phone number, email or location so customers can reach the store.")}
              action={<button type="button" className="btn" onClick={openEditor}><Plus size={14} /> {t("Add contact details")}</button>}
              compact
            />
          )}
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("Catalog")}</p>
              <h3>{t("Products")}</h3>
            </div>
            {!isAdmin ? <Link to="/products" className="btn small ghost">{t("Manage")}</Link> : null}
          </div>
          {loading ? (
            <Skeleton height={120} radius={12} />
          ) : (data.products || []).length ? (
            <div className="activity" style={{ maxHeight: 320, overflowY: 'auto' }}>
              {data.products.slice(0, 20).map((p) => (
                <div key={p.id} className="activity-item" style={{ gridTemplateColumns: '40px minmax(0,1fr) auto' }}>
                  <ImageBox src={productImage(p)} style={{ width: 40, height: 50 }} rounded={8} iconSize={14} />
                  <div style={{ minWidth: 0 }}>
                    <div className="truncate font-bold small-text">{p.name}</div>
                    <span className="sku">{productSku(p)}</span>
                  </div>
                  <strong className="small-text">{formatCurrency(p.price)}</strong>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState icon={Package} title={t("No products yet")} compact />
          )}
        </div>
      </div>

      <div className="grid two">
        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("Sales")}</p>
              <h3>{t("Recent orders")}</h3>
            </div>
            {!isAdmin ? <Link to="/orders" className="btn small ghost">{t("All orders")}</Link> : null}
          </div>
          {loading ? (
            <Skeleton height={120} radius={12} />
          ) : (data.receipts || []).length ? (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr><th>{t("Order")}</th><th className="num">{t("Amount")}</th><th>{t("Payment")}</th><th>{t("Date")}</th></tr>
                </thead>
                <tbody>
                  {data.receipts.slice(0, 10).map((r) => (
                    <tr key={r.id}>
                      <td className="mono">#{shortId(r.id)}</td>
                      <td className="num">{formatCurrency(r.subtotal)}</td>
                      <td><StatusPill value={r.payment_status} /></td>
                      <td className="nowrap">{formatDate(r.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState icon={Receipt} title={t("No orders yet")} compact />
          )}
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <p className="eyebrow">{t("Payouts")}</p>
              <h3>{t("History")}</h3>
            </div>
          </div>
          {(data.payouts || []).length ? (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr><th>{t("Payout")}</th><th className="num">{t("Amount")}</th><th>{t("Status")}</th><th>{t("Created")}</th></tr>
                </thead>
                <tbody>
                  {data.payouts.map((p) => (
                    <tr key={p.id}>
                      <td className="mono">#{shortId(p.id)}</td>
                      <td className="num">{formatCurrency(p.amount)}</td>
                      <td><StatusPill value={p.status} /></td>
                      <td className="nowrap">{formatDate(p.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState icon={Wallet} title={t("No payouts yet")} compact />
          )}
          {isAdmin ? (
            <form className="row gap-sm mt-md" onSubmit={(e) => { e.preventDefault(); if (Number(payoutAmount) > 0) createPayout.mutate(); }}>
              <div className="input-group grow">
                <span className="input-addon">{t("OMR")}</span>
                <input className="input" type="number" min="0" step="0.001" placeholder={t("Amount")} value={payoutAmount} onChange={(e) => setPayoutAmount(e.target.value)} />
              </div>
              <button type="submit" className="btn primary" disabled={createPayout.isPending || !(Number(payoutAmount) > 0)}>
                <Plus size={14} /> {t("Record payout")}
              </button>
            </form>
          ) : null}
        </div>
      </div>

      <StoreEditor
        key={editorOpen ? 'open' : 'closed'}
        open={editorOpen}
        form={form}
        setForm={setForm}
        pending={pending}
        setPending={setPending}
        onClose={closeEditor}
        onSave={() => save.mutate()}
        saving={save.isPending}
        serverError={serverError}
        availableTags={tagsQuery.data || []}
        isAdmin={isAdmin}
      />
    </div>
  );
}
