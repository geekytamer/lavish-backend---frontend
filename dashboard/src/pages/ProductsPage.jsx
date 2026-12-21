import { useEffect, useMemo, useState } from 'react';
import { tailoringPayload } from '../lib/tailoring.js';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Edit, LayoutGrid, List, MessageSquare, Package, PackageCheck, Plus, Search, Trash2, Wallet } from 'lucide-react';
import { useApiClient, uploadFile } from '../lib/api.js';
import { useApp } from '../context/app-context.js';
import { useToast } from '../context/toast-context.js';
import { formatCurrency } from '../lib/formatters.jsx';
import { LOW_STOCK, productImage, productSku, productStatus, stockOf } from '../lib/catalog.js';
import { StatCard } from '../components/StatCard.jsx';
import { StatusPill } from '../components/StatusPill.jsx';
import { ImageBox } from '../components/ImageBox.jsx';
import { ColorDots } from '../components/Pickers.jsx';
import { SearchBox, Segmented } from '../components/Segmented.jsx';
import { ConfirmDialog } from '../components/Modal.jsx';
import { EmptyState, ErrorState, Skeleton } from '../components/States.jsx';
import { ProductEditor } from '../components/ProductEditor.jsx';
import { emptyProductForm, productToForm } from '../lib/productForm.js';
import { t } from '../i18n/index.js';

function StockPill({ product }) {
  const stock = stockOf(product);
  if (product.sold_out) return <span className="pill danger">{t("Sold out")}</span>;
  if (stock <= 0) return <span className="pill danger">{t("Out of stock")}</span>;
  if (stock < LOW_STOCK) return <span className="pill amber">{stock} {t("left")}</span>;
  return <span className="pill success">{stock} {t("in stock")}</span>;
}

export function ProductsPage() {
  const api = useApiClient();
  const { role, vendorId, isAdmin } = useApp();
  const { notify } = useToast();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();

  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [stockFilter, setStockFilter] = useState(params.get('stock') || 'all');
  const [category, setCategory] = useState('');
  const [vendorFilter, setVendorFilter] = useState('');
  const [view, setView] = useState(() => {
    try {
      return localStorage.getItem('lavish.productsView') || 'grid';
    } catch {
      return 'grid';
    }
  });

  const [editorOpen, setEditorOpen] = useState(params.get('new') === '1');
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(() => emptyProductForm(role === 'vendor' ? vendorId : ''));
  const [serverError, setServerError] = useState(null);
  const [toDelete, setToDelete] = useState(null);

  const productsKey = ['products', api.base, role, vendorId];
  const products = useQuery({
    queryKey: productsKey,
    queryFn: () =>
      api.get(role === 'vendor' ? `/products?vendorId=${encodeURIComponent(vendorId)}` : '/products').then((d) => d.products || []),
  });
  const vendors = useQuery({
    queryKey: ['vendors', api.base],
    queryFn: () => api.get('/vendors').then((d) => d.vendors || []),
    enabled: isAdmin,
  });
  const categories = useQuery({
    queryKey: ['categories', api.base],
    queryFn: () => api.get('/content/categories').then((d) => d.categories || []),
  });

  const list = useMemo(() => products.data || [], [products.data]);
  const vendorName = useMemo(() => Object.fromEntries((vendors.data || []).map((v) => [v.id, v.name])), [vendors.data]);
  const categoryName = useMemo(() => Object.fromEntries((categories.data || []).map((c) => [c.id, c.name])), [categories.data]);

  const insights = useMemo(() => {
    const active = list.filter((p) => productStatus(p) === 'active').length;
    const lowStock = list.filter((p) => stockOf(p) > 0 && stockOf(p) < LOW_STOCK).length;
    const outOfStock = list.filter((p) => stockOf(p) <= 0).length;
    const totalValue = list.reduce((sum, p) => sum + Number(p.price || 0) * stockOf(p), 0);
    const byStatus = list.reduce((acc, p) => ({ ...acc, [productStatus(p)]: (acc[productStatus(p)] || 0) + 1 }), {});
    return { count: list.length, active, lowStock, outOfStock, totalValue, byStatus };
  }, [list]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return list.filter((p) => {
      if (status !== 'all' && productStatus(p) !== status) return false;
      if (category && (p.category_id || p.categoryId) !== category) return false;
      if (vendorFilter && (p.vendor_id || p.vendorId) !== vendorFilter) return false;
      if (stockFilter === 'out' && stockOf(p) > 0) return false;
      if (stockFilter === 'low' && !(stockOf(p) > 0 && stockOf(p) < LOW_STOCK)) return false;
      if (!q) return true;
      return [p.name, p.sku, p.id, vendorName[p.vendor_id]].some((v) => (v || '').toLowerCase().includes(q));
    });
  }, [list, search, status, category, vendorFilter, stockFilter, vendorName]);

  const setViewPersist = (v) => {
    setView(v);
    try {
      localStorage.setItem('lavish.productsView', v);
    } catch {
      /* ignore */
    }
  };

  const saveProduct = useMutation({
    mutationFn: async () => {
      // Upload new images first, keeping the order the merchant arranged.
      const urls = [];
      for (const img of form.images) {
        urls.push(img.file ? await uploadFile(api, img.file) : img.url);
      }
      const payload = {
        vendorId: role === 'vendor' ? vendorId : form.vendorId,
        categoryId: form.categoryId || null,
        name: form.name.trim(),
        sku: form.sku.trim() || undefined,
        status: form.status,
        description: form.description.trim(),
        price: Number(form.price),
        // Empty clears the old price (no sale).
        compareAtPrice: form.compareAtPrice === '' || form.compareAtPrice == null ? null : Number(form.compareAtPrice),
        stockQuantity: Number(form.stockQuantity),
        imageUrl: urls[0] || '',
        gallery: urls,
        sizes: form.sizes,
        colors: form.colors.map((c) => c.name),
        colorSwatches: form.colors.filter((c) => c.hex).map((c) => ({ name: c.name, hex: c.hex })),
        tags: form.tags,
        allowNotes: !!form.allowNotes,
        showStock: !!form.showStock,
        soldOut: !!form.soldOut,
        soldOutSizes: (form.soldOutSizes || []).filter((s) => form.sizes.includes(s)),
        // 1.52.0: null = fixed sizes.
        tailoring: tailoringPayload(form),
      };
      return editing ? api.patch(`/products/${editing.id}`, payload) : api.post('/products', payload);
    },
    onMutate: () => setServerError(null),
    onSuccess: () => {
      notify({ type: 'success', message: editing ? t("Product updated.") : t("Product created.") });
      closeEditor();
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['vendor-stats'] });
    },
    onError: (err) =>
      setServerError({ message: err?.data?.error || err.message || t("Could not save the product."), status: err.status, field: err.field }),
  });

  const deleteProduct = useMutation({
    mutationFn: (id) => api.del(`/products/${id}`),
    onSuccess: (res) => {
      notify({
        type: 'success',
        message: res?.hidden ? t("This product has orders, so it was hidden instead of deleted. Its sales history is kept.") : t("Product deleted."),
        duration: res?.hidden ? 6000 : 3500,
      });
      setToDelete(null);
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['vendor-stats'] });
    },
    onError: (err) => notify({ type: 'error', message: err?.data?.error || err.message || t("Could not delete the product.") }),
  });

  const openNew = () => {
    setEditing(null);
    setServerError(null);
    setForm(emptyProductForm(role === 'vendor' ? vendorId : vendorFilter));
    setEditorOpen(true);
  };

  const openEdit = (product) => {
    setEditing(product);
    setServerError(null);
    setForm(productToForm(product, role === 'vendor' ? vendorId : undefined));
    setEditorOpen(true);
  };

  // Links like /products?edit=<id> (from the dashboard's stock alerts) open that product.
  const editParam = params.get('edit');
  useEffect(() => {
    if (!editParam || !products.data) return;
    const found = products.data.find((p) => String(p.id) === editParam);
    params.delete('edit');
    setParams(params, { replace: true });
    if (found) openEdit(found);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editParam, products.data]);

  function closeEditor() {
    form.images.forEach((img) => img.preview && URL.revokeObjectURL(img.preview));
    setEditorOpen(false);
    setEditing(null);
    if (params.get('new')) {
      params.delete('new');
      setParams(params, { replace: true });
    }
  }

  const statusOptions = [
    { value: 'all', label: t("All"), count: list.length },
    { value: 'active', label: t("Active"), count: insights.byStatus.active || 0 },
    { value: 'draft', label: t("Draft"), count: insights.byStatus.draft || 0 },
    { value: 'hidden', label: t("Hidden"), count: insights.byStatus.hidden || 0 },
  ];

  const renderActions = (p) => (
    <div className="row gap-xs" style={{ justifyContent: 'flex-end' }}>
      <Link className="icon-btn" to={`/reviews?product=${encodeURIComponent(p.id)}`} aria-label={t("Reviews of {0}", { 0: p.name })} title={t("Reviews")}>
        <MessageSquare size={15} />
      </Link>
      <button type="button" className="icon-btn" onClick={() => openEdit(p)} aria-label={t("Edit {0}", { 0: p.name })} title={t("Edit")}>
        <Edit size={15} />
      </button>
      <button type="button" className="icon-btn danger" onClick={() => setToDelete(p)} aria-label={t("Delete {0}", { 0: p.name })} title={t("Delete")}>
        <Trash2 size={15} />
      </button>
    </div>
  );

  return (
    <div className="stack gap-lg">
      <div className="cards-4 grid">
        <StatCard label={t("Products")} value={insights.count} hint={t("{0} active", { 0: insights.active })} icon={Package} loading={products.isLoading} />
        <StatCard label={t("Active")} value={insights.active} hint={t("Visible in the app")} icon={PackageCheck} tone="success" loading={products.isLoading} />
        <StatCard
          label={t("Stock alerts")}
          value={insights.lowStock + insights.outOfStock}
          hint={t("{0} out · {1} low", { 0: insights.outOfStock, 1: insights.lowStock })}
          icon={AlertTriangle}
          tone={insights.lowStock + insights.outOfStock ? 'danger' : 'neutral'}
          loading={products.isLoading}
          onClick={() => setStockFilter(insights.outOfStock ? 'out' : 'low')}
        />
        <StatCard label={t("Stock value")} value={formatCurrency(insights.totalValue)} hint={t("Price × quantity in stock")} icon={Wallet} loading={products.isLoading} />
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <p className="eyebrow">{t("Catalog")}</p>
            <h3>{filtered.length === list.length ? t("{0} products", { 0: list.length }) : t("{0} of {1} products", { 0: filtered.length, 1: list.length })}</h3>
          </div>
          <div className="row gap-sm wrap">
            <Segmented
              ariaLabel={t("View")}
              value={view}
              onChange={setViewPersist}
              options={[
                { value: 'grid', label: t("Grid"), icon: LayoutGrid },
                { value: 'table', label: t("Table"), icon: List },
              ]}
            />
            <button type="button" className="btn brand" onClick={openNew}>
              <Plus size={16} /> {t("Add product")}
            </button>
          </div>
        </div>

        <div className="stack gap-md" style={{ marginBottom: 16 }}>
          <Segmented options={statusOptions} value={status} onChange={setStatus} ariaLabel={t("Filter by status")} />
          <div className="toolbar">
            <SearchBox value={search} onChange={setSearch} placeholder={t("Search name, SKU or ID")} icon={Search} />
            <select className="input" value={category} onChange={(e) => setCategory(e.target.value)} aria-label={t("Category")}>
              <option value="">{t("All categories")}</option>
              {(categories.data || []).map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <select className="input" value={stockFilter} onChange={(e) => setStockFilter(e.target.value)} aria-label={t("Stock")}>
              <option value="all">{t("Any stock")}</option>
              <option value="low">{t("Low stock")}</option>
              <option value="out">{t("Out of stock")}</option>
            </select>
            {isAdmin ? (
              <select className="input" value={vendorFilter} onChange={(e) => setVendorFilter(e.target.value)} aria-label={t("Merchant")}>
                <option value="">{t("All merchants")}</option>
                {(vendors.data || []).map((v) => (
                  <option key={v.id} value={v.id}>{v.name}</option>
                ))}
              </select>
            ) : null}
          </div>
        </div>

        {products.isLoading ? (
          <div className="product-grid">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="product-card">
                <Skeleton height={0} style={{ aspectRatio: '4 / 5', height: 'auto' }} radius={0} />
                <div className="product-card-body">
                  <Skeleton width="40%" />
                  <Skeleton width="80%" />
                  <Skeleton width="30%" />
                </div>
              </div>
            ))}
          </div>
        ) : products.isError ? (
          <ErrorState error={products.error} onRetry={() => products.refetch()} />
        ) : list.length === 0 ? (
          <EmptyState
            icon={Package}
            title={t("No products yet")}
            message={t("Add your first product with photos, sizes and colours. It appears in the app once it's active.")}
            action={
              <button type="button" className="btn brand" onClick={openNew}>
                <Plus size={16} /> {t("Add product")}
              </button>
            }
          />
        ) : filtered.length === 0 ? (
          <EmptyState icon={Search} title={t("No matching products")} message={t("Try a different search or clear the filters.")} compact />
        ) : view === 'grid' ? (
          <div className="product-grid">
            {filtered.map((p) => (
              <article key={p.id} className="product-card">
                <ImageBox src={productImage(p)} alt={p.name} rounded={0} fit="smart">
                  <div className="product-card-badges">
                    <StatusPill value={productStatus(p)} />
                    <StockPill product={p} />
                  </div>
                </ImageBox>
                <div className="product-card-body">
                  <span className="sku" title={p.sku ? t("SKU {0}", { 0: p.sku }) : t("Product ID {0}", { 0: p.id })}>{productSku(p)}</span>
                  <div className="product-card-name clamp-2" title={p.name}>{p.name}</div>
                  <div className="muted xs truncate">
                    {[isAdmin ? vendorName[p.vendor_id] : null, categoryName[p.category_id]].filter(Boolean).join(' · ') || t("No category")}
                  </div>
                  <div className="product-card-foot">
                    <strong>{formatCurrency(p.price)}</strong>
                    <ColorDots colors={p.colors || []} swatches={p.color_swatches} max={4} />
                  </div>
                  {(p.sizes || []).length ? <div className="muted xs truncate">{t("Sizes:")} {p.sizes.join(', ')}</div> : null}
                  <div className="row between mt-xs">
                    <button type="button" className="btn small" onClick={() => openEdit(p)}>
                      <Edit size={14} /> {t("Edit")}
                    </button>
                    <div className="row gap-xs">
                      <Link className="icon-btn" to={`/reviews?product=${encodeURIComponent(p.id)}`} aria-label={t("Reviews of {0}", { 0: p.name })} title={t("Reviews")}>
                        <MessageSquare size={15} />
                      </Link>
                      <button type="button" className="icon-btn danger" onClick={() => setToDelete(p)} aria-label={t("Delete {0}", { 0: p.name })}>
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t("Product")}</th>
                  <th>{t("SKU")}</th>
                  {isAdmin ? <th>{t("Merchant")}</th> : null}
                  <th>{t("Category")}</th>
                  <th>{t("Status")}</th>
                  <th className="num">{t("Price")}</th>
                  <th>{t("Stock")}</th>
                  <th>{t("Sizes")}</th>
                  <th>{t("Colours")}</th>
                  <th className="actions" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <div className="row gap-md" style={{ minWidth: 200 }}>
                        <ImageBox src={productImage(p)} style={{ width: 40, height: 52 }} rounded={8} iconSize={16} />
                        <span className="clamp-2 font-bold">{p.name}</span>
                      </div>
                    </td>
                    <td><span className="sku">{productSku(p)}</span></td>
                    {isAdmin ? <td className="truncate">{vendorName[p.vendor_id] || p.vendor_id}</td> : null}
                    <td className="truncate">{categoryName[p.category_id] || '—'}</td>
                    <td><StatusPill value={productStatus(p)} /></td>
                    <td className="num">{formatCurrency(p.price)}</td>
                    <td className="nowrap"><StockPill product={p} /></td>
                    <td className="truncate" style={{ maxWidth: 140 }}>{(p.sizes || []).join(', ') || '—'}</td>
                    <td><ColorDots colors={p.colors || []} swatches={p.color_swatches} /></td>
                    <td className="actions">{renderActions(p)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ProductEditor
        key={editorOpen ? editing?.id || 'new' : 'closed'}
        open={editorOpen}
        editing={editing}
        form={form}
        setForm={setForm}
        onClose={closeEditor}
        onSave={() => saveProduct.mutate()}
        saving={saveProduct.isPending}
        serverError={serverError}
        isAdmin={isAdmin}
        vendors={vendors.data || []}
        categories={categories.data || []}
        products={list}
      />

      <ConfirmDialog
        open={Boolean(toDelete)}
        title={t("Delete this product?")}
        message={toDelete ? t("\"{0}\" will be removed from your catalog and the app. If it has already been ordered, it is hidden instead so your sales history stays intact.", { 0: toDelete.name }) : ''}
        confirmLabel={t("Delete product")}
        danger
        busy={deleteProduct.isPending}
        onConfirm={() => deleteProduct.mutate(toDelete.id)}
        onCancel={() => setToDelete(null)}
      />
    </div>
  );
}
