import { useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Boxes, FileText, ImagePlus, Images, Minus, Palette, Plus, Ruler, Save, Star, Tag, X } from 'lucide-react';
import { clsx } from 'clsx';
import { Modal } from './Modal.jsx';
import { ImageBox } from './ImageBox.jsx';
import { ColorDots, ColorPicker, SizePicker } from './Pickers.jsx';
import { Segmented } from './Segmented.jsx';
import { useImageCropper } from './ImageCropper.jsx';
import { IMAGE_SPECS } from '../lib/images.js';
import { DESCRIPTION_LIMIT, PRODUCT_STATUSES } from '../lib/catalog.js';
import { validateProduct } from '../lib/productForm.js';
import { formatCurrencyStr } from '../lib/formatters.jsx';

function Field({ label, hint, error, counter, children }) {
  return (
    <label className="label">
      <span className="label-row">
        <span>{label}</span>
        {counter}
      </span>
      {children}
      {error ? <span className="field-error">{error}</span> : hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  );
}

function TagInput({ value, onChange }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const v = draft.trim().replace(/,$/, '');
    if (v && !value.includes(v)) onChange([...value, v]);
    setDraft('');
  };
  return (
    <div className="stack gap-sm">
      {value.length ? (
        <div className="chip-set">
          {value.map((t) => (
            <button key={t} type="button" className="chip selected" onClick={() => onChange(value.filter((x) => x !== t))} aria-label={`Remove ${t}`}>
              {t}
              <span className="chip-x"><X size={13} /></span>
            </button>
          ))}
        </div>
      ) : null}
      <input
        className="input"
        placeholder="Type a tag and press Enter, e.g. summer"
        value={draft}
        maxLength={30}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={add}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault();
            add();
          }
        }}
      />
    </div>
  );
}

/**
 * Product create/edit modal. The parent owns saving; this component owns the
 * form, image picking (with 9:16 cropping) and the live preview.
 */
export function ProductEditor({ open, editing, form, setForm, onClose, onSave, saving, serverError, isAdmin, vendors = [], categories = [], products = [] }) {
  const fileRef = useRef(null);
  const [touched, setTouched] = useState(false);
  const [imageError, setImageError] = useState('');
  const { cropFile, cropperModal } = useImageCropper();

  const errors = useMemo(
    () => validateProduct(form, { isAdmin, products, editingId: editing?.id }),
    [form, isAdmin, products, editing],
  );
  const serverFieldError = serverError?.field ? { [serverError.field === 'stock_quantity' ? 'stockQuantity' : serverError.field]: serverError.message } : {};
  const skuConflict = serverError?.status === 409 ? { sku: serverError.message } : {};
  const shown = touched ? { ...errors, ...serverFieldError, ...skuConflict } : { ...serverFieldError, ...skuConflict };

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const spec = IMAGE_SPECS.product;
  const pickImages = async (e) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (!picked.length) return;
    setImageError('');
    const room = spec.maxPhotos - form.images.length;
    if (room <= 0) {
      setImageError(`A product can have up to ${spec.maxPhotos} photos. Remove one to add another.`);
      return;
    }
    const files = picked.slice(0, room);
    const added = [];
    for (const [i, file] of files.entries()) {
      try {
        const cropped = await cropFile(file, {
          aspect: spec.aspect,
          cropShape: 'rect',
          label: 'Product photo',
          hint: spec.hint,
          maxWidth: spec.outputWidth,
          maxHeight: spec.outputHeight,
          goodWidth: spec.goodWidth,
          step: files.length > 1 ? `${i + 1} of ${files.length}` : '',
        });
        added.push({ file: cropped, preview: URL.createObjectURL(cropped) });
      } catch (err) {
        if (err.message !== 'cancelled') setImageError(err.message);
        break;
      }
    }
    if (picked.length > room) {
      setImageError(`Only ${room} more photo${room === 1 ? '' : 's'} fit (max ${spec.maxPhotos}), so the rest were skipped.`);
    }
    if (added.length) setForm((f) => ({ ...f, images: [...f.images, ...added] }));
  };

  const moveImage = (idx, dir) =>
    setForm((f) => {
      const next = [...f.images];
      const target = idx + dir;
      if (target < 0 || target >= next.length) return f;
      [next[idx], next[target]] = [next[target], next[idx]];
      return { ...f, images: next };
    });

  const removeImage = (idx) =>
    setForm((f) => {
      const img = f.images[idx];
      if (img?.preview) URL.revokeObjectURL(img.preview);
      return { ...f, images: f.images.filter((_, i) => i !== idx) };
    });

  const submit = () => {
    setTouched(true);
    if (Object.keys(errors).length) return;
    onSave();
  };

  const close = () => {
    setTouched(false);
    setImageError('');
    onClose();
  };

  const stock = Number(form.stockQuantity) || 0;
  const cover = form.images[0];
  const coverSrc = cover ? cover.preview || cover.url : null;
  const category = categories.find((c) => c.id === form.categoryId);

  return (
    <>
      <Modal
        open={open}
        size="wide"
        title={editing ? 'Edit product' : 'New product'}
        subtitle={editing ? `ID ${editing.id}${editing.sku ? ` · SKU ${editing.sku}` : ''}` : 'Fill in the essentials; you can change everything later.'}
        onClose={close}
        footer={
          <>
            {touched && Object.keys(errors).length ? (
              <span className="field-error" style={{ marginRight: 'auto', alignSelf: 'center' }}>
                Please fix the highlighted fields.
              </span>
            ) : null}
            <button type="button" className="btn" onClick={close} disabled={saving}>
              Cancel
            </button>
            <button type="button" className="btn brand" onClick={submit} disabled={saving}>
              {saving ? <span className="spinner" /> : <Save size={15} />}
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Create product'}
            </button>
          </>
        }
      >
        <div className="editor-layout">
          <div className="stack gap-lg">
            <section className="form-section">
              <div className="form-section-title"><FileText size={15} /> Basics</div>
              {isAdmin ? (
                <Field label="Merchant" error={shown.vendorId}>
                  <select className={clsx('input', shown.vendorId && 'invalid')} value={form.vendorId} onChange={(e) => set({ vendorId: e.target.value })}>
                    <option value="">Choose a merchant</option>
                    {vendors.map((v) => (
                      <option key={v.id} value={v.id}>{v.name}</option>
                    ))}
                  </select>
                </Field>
              ) : null}
              <Field label="Product name" error={shown.name}>
                <input className={clsx('input', shown.name && 'invalid')} value={form.name} maxLength={120} placeholder="e.g. Linen wrap dress" onChange={(e) => set({ name: e.target.value })} />
              </Field>
              <div className="form two">
                <Field
                  label="SKU / product code"
                  error={shown.sku}
                  hint={editing ? (editing.sku ? 'Changing the SKU keeps the same product.' : `No SKU yet. The product ID ${editing.id} is used until you set one.`) : 'Leave empty and Lavish creates a unique one.'}
                >
                  <input className={clsx('input mono', shown.sku && 'invalid')} value={form.sku} maxLength={40} placeholder="e.g. DRESS-LIN-01" onChange={(e) => set({ sku: e.target.value.toUpperCase().replace(/\s+/g, '-') })} />
                </Field>
                <Field label="Category">
                  <select className="input" value={form.categoryId} onChange={(e) => set({ categoryId: e.target.value })}>
                    <option value="">No category</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </Field>
              </div>
              <Field label="Status" hint={PRODUCT_STATUSES.find((s) => s.value === form.status)?.hint}>
                <Segmented options={PRODUCT_STATUSES} value={form.status} onChange={(v) => set({ status: v })} ariaLabel="Product status" />
              </Field>
              <Field
                label="Short description"
                error={shown.description}
                hint="One or two sentences on fabric, fit or style."
                counter={<span className={clsx('xs', form.description.length > DESCRIPTION_LIMIT ? 'field-error' : 'muted')}>{form.description.length}/{DESCRIPTION_LIMIT}</span>}
              >
                <textarea className={clsx('input', shown.description && 'invalid')} rows={3} value={form.description} placeholder="e.g. Breathable linen dress with a tie waist. Relaxed fit." onChange={(e) => set({ description: e.target.value.slice(0, DESCRIPTION_LIMIT + 50) })} />
              </Field>
            </section>

            <section className="form-section">
              <div className="form-section-title"><Boxes size={15} /> Price & stock</div>
              <div className="form two">
                <Field label="Price" error={shown.price}>
                  <div className={clsx('input-group', shown.price && 'invalid')}>
                    <span className="input-addon">OMR</span>
                    <input className="input" type="number" inputMode="decimal" min="0" step="0.001" value={form.price} placeholder="0.000" onChange={(e) => set({ price: e.target.value })} />
                  </div>
                </Field>
                <Field label="Stock quantity" error={shown.stockQuantity}>
                  <div className="input-group">
                    <button type="button" className="btn ghost" style={{ borderRadius: 0 }} onClick={() => set({ stockQuantity: String(Math.max(0, stock - 1)) })} aria-label="Decrease stock">
                      <Minus size={15} />
                    </button>
                    <input className="input" style={{ textAlign: 'center' }} type="number" inputMode="numeric" min="0" step="1" value={form.stockQuantity} onChange={(e) => set({ stockQuantity: e.target.value })} />
                    <button type="button" className="btn ghost" style={{ borderRadius: 0 }} onClick={() => set({ stockQuantity: String(stock + 1) })} aria-label="Increase stock">
                      <Plus size={15} />
                    </button>
                  </div>
                </Field>
              </div>
            </section>

            <section className="form-section">
              <div className="form-section-title row between">
                <span className="row gap-xs"><Images size={15} /> Photos</span>
                <span className="muted xs">{form.images.length} / {spec.maxPhotos}</span>
              </div>
              <div className="photo-spec">
                <div className="photo-spec-frame" aria-hidden="true"><span>9:16</span></div>
                <div>
                  <strong>Full-screen photos (like an Instagram Story)</strong>
                  <div className="muted xs">Best size <b>1080 × 1920 px</b> (portrait 9:16). You can add up to {spec.maxPhotos} photos. Any photo you pick opens a cropper so it fits 9:16 exactly.</div>
                </div>
              </div>
              <div className="image-tiles">
                {form.images.map((img, idx) => (
                  <div key={img.preview || img.url} className="image-tile">
                    <ImageBox src={img.preview || img.url} rounded={0} style={{ width: '100%', height: '100%' }} />
                    {idx === 0 ? <span className="cover-badge">Cover</span> : <span className="cover-badge num">{idx + 1}</span>}
                    <div className="tile-actions">
                      <button type="button" onClick={() => moveImage(idx, -1)} disabled={idx === 0} aria-label="Move left" title={idx === 1 ? 'Make cover' : 'Move left'}>
                        {idx === 1 ? <Star size={13} /> : <ArrowLeft size={13} />}
                      </button>
                      <button type="button" onClick={() => removeImage(idx)} aria-label="Remove image">
                        <X size={13} />
                      </button>
                      <button type="button" onClick={() => moveImage(idx, 1)} disabled={idx === form.images.length - 1} aria-label="Move right">
                        <ArrowRight size={13} />
                      </button>
                    </div>
                  </div>
                ))}
                {form.images.length < spec.maxPhotos ? (
                  <button type="button" className="image-tile add" onClick={() => fileRef.current?.click()} disabled={saving}>
                    <span className="stack gap-xs" style={{ alignItems: 'center' }}>
                      <ImagePlus size={20} />
                      Add photos
                      <span className="xs muted">1080×1920</span>
                    </span>
                  </button>
                ) : null}
              </div>
              <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={pickImages} />
              <span className="field-hint">The first photo is the cover (shown on product cards). Use the arrows to change the order. New photos upload when you save.</span>
              {imageError ? <span className="field-error">{imageError}</span> : null}
            </section>

            <section className="form-section">
              <div className="form-section-title"><Ruler size={15} /> Sizes</div>
              <SizePicker value={form.sizes} onChange={(sizes) => set({ sizes })} />
            </section>

            <section className="form-section">
              <div className="form-section-title"><Palette size={15} /> Colours</div>
              <ColorPicker value={form.colors} onChange={(colors) => set({ colors })} />
            </section>

            <section className="form-section">
              <div className="form-section-title"><Tag size={15} /> Tags</div>
              <TagInput value={form.tags} onChange={(tags) => set({ tags })} />
            </section>

            {serverError && !serverError.field && serverError.status !== 409 ? (
              <p className="error" role="alert">{serverError.message}</p>
            ) : null}
          </div>

          <aside className="editor-aside">
            <p className="eyebrow">Preview</p>
            <div className="preview-card">
              <ImageBox src={coverSrc} rounded={0} style={{ width: '100%', aspectRatio: '9 / 16' }} />
              <div className="product-card-body">
                <div className="row between gap-sm">
                  <span className="sku">{form.sku || editing?.sku || editing?.id || 'Auto SKU'}</span>
                  <span className={`pill ${form.status === 'active' ? 'success' : form.status === 'draft' ? 'amber' : 'subtle'}`}>{form.status}</span>
                </div>
                <div className="product-card-name clamp-2">{form.name || 'Product name'}</div>
                {form.description ? <p className="muted xs clamp-2">{form.description}</p> : null}
                <div className="product-card-foot">
                  <strong>{form.price ? formatCurrencyStr(form.price) : '—'}</strong>
                  <ColorDots colors={form.colors.map((c) => c.name)} swatches={form.colors} />
                </div>
                {form.sizes.length ? <div className="muted xs truncate">Sizes: {form.sizes.join(', ')}</div> : null}
                {category ? <div className="muted xs truncate">{category.name}</div> : null}
              </div>
            </div>
          </aside>
        </div>
      </Modal>
      {cropperModal}
    </>
  );
}
