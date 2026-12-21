import { useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Boxes, Scissors, MessageSquareText, Crop, FileText, ImagePlus, Images, Minus, Palette, Plus, Ruler, Save, Star, Tag, X } from 'lucide-react';
import { clsx } from 'clsx';
import { Modal } from './Modal.jsx';
import { ImageBox } from './ImageBox.jsx';
import { ColorDots, ColorPicker, SizePicker } from './Pickers.jsx';
import { Segmented } from './Segmented.jsx';
import { useImageCropper } from './ImageCropper.jsx';
import { IMAGE_SPECS, PRODUCT_CROP_SHAPES, getImageSize, prepareProductPhoto, shapeName, belowFullHd } from '../lib/images.js';
import { DESCRIPTION_LIMIT, NAME_LIMIT, PRODUCT_STATUSES } from '../lib/catalog.js';
import { nameLength, validateProduct } from '../lib/productForm.js';
import { formatCurrencyStr } from '../lib/formatters.jsx';
import { t } from '../i18n/index.js';
import { TailoringEditor } from './TailoringEditor.jsx';
import { measurementName } from '../lib/tailoring.js';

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

/** On/off switch with a title and a short help line. */
export function Switch({ checked, onChange, title, help }) {
  return (
    <label className="ll-switch">
      <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="track" aria-hidden="true" />
      <span className="switch-text">
        <span className="switch-title">{title}</span>
        {help ? <span className="switch-help" style={{ display: 'block' }}>{help}</span> : null}
      </span>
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
          {value.map((tItem) => (
            <button key={tItem} type="button" className="chip selected" onClick={() => onChange(value.filter((x) => x !== tItem))} aria-label={t("Remove {0}", { 0: tItem })}>
              {tItem}
              <span className="chip-x"><X size={13} /></span>
            </button>
          ))}
        </div>
      ) : null}
      <input
        className="input"
        placeholder={t("Type a tag and press Enter, e.g. summer")}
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
 * form, image picking (any photo shape, optional crop) and the live preview.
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
  // Photos keep their own shape (portrait, square, landscape, mixed). Big
  // photos are only made smaller; cropping is optional, per photo.
  const pickImages = async (e) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (!picked.length) return;
    setImageError('');
    const room = spec.maxPhotos - form.images.length;
    if (room <= 0) {
      setImageError(t('A product can have up to {n} photos. Remove one to add another.', { n: spec.maxPhotos }));
      return;
    }
    const files = picked.slice(0, room);
    const added = [];
    const problems = [];
    for (const file of files) {
      try {
        const ready = await prepareProductPhoto(file, spec);
        added.push({ file: ready.file, original: file, preview: URL.createObjectURL(ready.file), width: ready.width, height: ready.height, small: ready.small });
      } catch (err) {
        problems.push(err.message);
      }
    }
    if (picked.length > room) {
      problems.push(t('Only {room} more photo(s) fit (max {max}), so the rest were skipped.', { room, max: spec.maxPhotos }));
    }
    if (problems.length) setImageError(problems.join(' '));
    if (added.length) setForm((f) => ({ ...f, images: [...f.images, ...added] }));
  };

  // Optional crop of a new photo, always starting from the original file.
  const cropImage = async (idx) => {
    const img = form.images[idx];
    if (!img?.file) return;
    setImageError('');
    try {
      const cropped = await cropFile(img.original || img.file, {
        cropShape: 'rect',
        label: t("Product photo"),
        hint: t("Pick a shape, or keep Original to only zoom in. Cropping is optional."),
        maxLongSide: spec.maxLongSide,
        shapes: PRODUCT_CROP_SHAPES,
      });
      const size = await getImageSize(cropped);
      const ready = { file: cropped, width: size.width, height: size.height, small: belowFullHd(size.width, size.height) };
      setForm((f) => {
        const next = [...f.images];
        const old = next[idx];
        if (old?.preview) URL.revokeObjectURL(old.preview);
        next[idx] = { ...old, file: ready.file, preview: URL.createObjectURL(ready.file), width: ready.width, height: ready.height, small: ready.small };
        return { ...f, images: next };
      });
    } catch (err) {
      if (err.message !== 'cancelled') setImageError(err.message);
    }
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
        title={editing ? t("Edit product") : t("New product")}
        subtitle={editing ? t("ID {0}{1}", { 0: editing.id, 1: editing.sku ? t(" · SKU {0}", { 0: editing.sku }) : '' }) : t("Fill in the essentials; you can change everything later.")}
        onClose={close}
        footer={
          <>
            {touched && Object.keys(errors).length ? (
              <span className="field-error" style={{ marginInlineEnd: 'auto', alignSelf: 'center' }}>
                {t("Please fix the highlighted fields.")}
              </span>
            ) : null}
            <button type="button" className="btn" onClick={close} disabled={saving}>
              {t("Cancel")}
            </button>
            <button type="button" className="btn brand" onClick={submit} disabled={saving}>
              {saving ? <span className="spinner" /> : <Save size={15} />}
              {saving ? t("Saving…") : editing ? t("Save changes") : t("Create product")}
            </button>
          </>
        }
      >
        <div className="editor-layout">
          <div className="stack gap-lg">
            <section className="form-section">
              <div className="form-section-title"><FileText size={15} /> {t("Basics")}</div>
              {isAdmin ? (
                <Field label={t("Merchant")} error={shown.vendorId}>
                  <select className={clsx('input', shown.vendorId && 'invalid')} value={form.vendorId} onChange={(e) => set({ vendorId: e.target.value })}>
                    <option value="">{t("Choose a merchant")}</option>
                    {vendors.map((v) => (
                      <option key={v.id} value={v.id}>{v.name}</option>
                    ))}
                  </select>
                </Field>
              ) : null}
              <Field
                label={t("Product name")}
                error={shown.name}
                hint={t("Short names look best in the app. The full name shows on the product page.")}
                counter={<span className={clsx('xs', nameLength(form.name) > NAME_LIMIT ? 'field-error' : nameLength(form.name) === NAME_LIMIT ? 'char-count full' : 'muted')}>{nameLength(form.name)}/{NAME_LIMIT}</span>}
              >
                <input
                  className={clsx('input', shown.name && 'invalid')}
                  value={form.name}
                  placeholder={t("e.g. Linen wrap dress")}
                  onChange={(e) => {
                    const value = e.target.value;
                    // Stop at the limit; a pasted long name is cut. An older long name can still be shortened.
                    const max = Math.max(NAME_LIMIT, nameLength(form.name));
                    set({ name: [...value].length > max ? [...value].slice(0, max).join('') : value });
                  }}
                />
              </Field>
              <div className="form two">
                <Field
                  label={t("SKU / product code")}
                  error={shown.sku}
                  hint={editing ? (editing.sku ? t("Changing the SKU keeps the same product.") : t("No SKU yet. The product ID {0} is used until you set one.", { 0: editing.id })) : t("Leave empty and Lavish creates a unique one.")}
                >
                  <input className={clsx('input mono', shown.sku && 'invalid')} value={form.sku} maxLength={40} placeholder={t("e.g. DRESS-LIN-01")} onChange={(e) => set({ sku: e.target.value.toUpperCase().replace(/\s+/g, '-') })} />
                </Field>
                <Field label={t("Category")}>
                  <select className="input" value={form.categoryId} onChange={(e) => set({ categoryId: e.target.value })}>
                    <option value="">{t("No category")}</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </Field>
              </div>
              <Field label={t("Status")} hint={PRODUCT_STATUSES.find((s) => s.value === form.status)?.hint}>
                <Segmented options={PRODUCT_STATUSES} value={form.status} onChange={(v) => set({ status: v })} ariaLabel={t("Product status")} />
              </Field>
              <Field
                label={t("Short description")}
                error={shown.description}
                hint={t("One or two sentences on fabric, fit or style.")}
                counter={<span className={clsx('xs', form.description.length > DESCRIPTION_LIMIT ? 'field-error' : 'muted')}>{form.description.length}/{DESCRIPTION_LIMIT}</span>}
              >
                <textarea className={clsx('input', shown.description && 'invalid')} rows={3} value={form.description} placeholder={t("e.g. Breathable linen dress with a tie waist. Relaxed fit.")} onChange={(e) => set({ description: e.target.value.slice(0, DESCRIPTION_LIMIT + 50) })} />
              </Field>
            </section>

            <section className="form-section">
              <div className="form-section-title"><Boxes size={15} /> {t("Price & stock")}</div>
              <div className="form two">
                <Field label={t("Price")} error={shown.price}>
                  <div className={clsx('input-group', shown.price && 'invalid')}>
                    <span className="input-addon">{t("OMR")}</span>
                    <input className="input" type="number" inputMode="decimal" min="0" step="0.001" value={form.price} placeholder="0.000" onChange={(e) => set({ price: e.target.value })} />
                  </div>
                </Field>
                <Field label={t("Old price (optional)")} hint={t("For a sale: the price before. The app shows it crossed out.")} error={shown.compareAtPrice}>
                  <div className={clsx('input-group', shown.compareAtPrice && 'invalid')}>
                    <span className="input-addon">{t("OMR")}</span>
                    <input className="input" type="number" inputMode="decimal" min="0" step="0.001" value={form.compareAtPrice} placeholder={t("No sale")} onChange={(e) => set({ compareAtPrice: e.target.value })} />
                  </div>
                </Field>
                <Field label={t("Stock quantity")} error={shown.stockQuantity}>
                  <div className="input-group">
                    <button type="button" className="btn ghost" style={{ borderRadius: 0 }} onClick={() => set({ stockQuantity: String(Math.max(0, stock - 1)) })} aria-label={t("Decrease stock")}>
                      <Minus size={15} />
                    </button>
                    <input className="input" style={{ textAlign: 'center' }} type="number" inputMode="numeric" min="0" step="1" value={form.stockQuantity} onChange={(e) => set({ stockQuantity: e.target.value })} />
                    <button type="button" className="btn ghost" style={{ borderRadius: 0 }} onClick={() => set({ stockQuantity: String(stock + 1) })} aria-label={t("Increase stock")}>
                      <Plus size={15} />
                    </button>
                  </div>
                </Field>
              </div>
              <Switch
                checked={form.soldOut}
                onChange={(soldOut) => set({ soldOut })}
                title={form.soldOut ? t("Sold out") : t("Available")}
                help={t("Turn on Sold out to stop orders right away, even with stock left.")}
              />
              <Switch
                checked={form.showStock}
                onChange={(showStock) => set({ showStock })}
                title={t("Show the stock count in the app")}
                help={form.showStock
                  ? t("Customers see how many are left, for example \"Only {0} left\".", { 0: Math.max(0, stock) })
                  : t("Off: customers see only \"In stock\" or \"Out of Stock\", never the number.")}
              />
            </section>

            <section className="form-section">
              <div className="form-section-title row between">
                <span className="row gap-xs"><Images size={15} /> {t("Photos")}</span>
                <span className="muted xs">{form.images.length} / {spec.maxPhotos}</span>
              </div>
              <div className="photo-spec">
                <div className="photo-shapes" aria-hidden="true">
                  <i style={{ width: 16, height: 26 }} />
                  <i style={{ width: 20, height: 20 }} />
                  <i style={{ width: 28, height: 17 }} />
                </div>
                <div>
                  <strong>{t("Photos of any size or shape")}</strong>
                  <div className="muted xs">{t("Portrait, square or landscape all work, and one product can mix them. Nothing is cut off: the app shows each photo whole. You can add up to {0} photos; use Crop on a photo only if you want to.", { 0: spec.maxPhotos })}</div>
                </div>
              </div>
              <div className="image-tiles">
                {form.images.map((img, idx) => (
                  <div key={img.preview || img.url} className="image-tile">
                    <ImageBox src={img.preview || img.url} rounded={0} fit="contain" style={{ width: '100%', height: '100%' }} />
                    {idx === 0 ? <span className="cover-badge">{t("Cover")}</span> : <span className="cover-badge num">{idx + 1}</span>}
                    {img.width ? (
                      <span className="shape-tag" title={`${img.width}×${img.height}${img.small ? ' · ' + t("below Full HD, may look soft") : ''}`}>
                        {img.small ? '⚠ ' : ''}{shapeName(img.width, img.height)}
                      </span>
                    ) : null}
                    <div className="tile-actions">
                      <button type="button" onClick={() => moveImage(idx, -1)} disabled={idx === 0} aria-label={t("Move left")} title={idx === 1 ? t("Make cover") : t("Move left")}>
                        {idx === 1 ? <Star size={13} /> : <ArrowLeft size={13} />}
                      </button>
                      {img.file ? (
                        <button type="button" onClick={() => cropImage(idx)} aria-label={t("Crop photo")} title={t("Crop (optional)")}>
                          <Crop size={13} />
                        </button>
                      ) : null}
                      <button type="button" onClick={() => removeImage(idx)} aria-label={t("Remove image")}>
                        <X size={13} />
                      </button>
                      <button type="button" onClick={() => moveImage(idx, 1)} disabled={idx === form.images.length - 1} aria-label={t("Move right")}>
                        <ArrowRight size={13} />
                      </button>
                    </div>
                  </div>
                ))}
                {form.images.length < spec.maxPhotos ? (
                  <button type="button" className="image-tile add" onClick={() => fileRef.current?.click()} disabled={saving}>
                    <span className="stack gap-xs" style={{ alignItems: 'center' }}>
                      <ImagePlus size={20} />
                      {t("Add photos")}
                      <span className="xs muted">{t("Any size")}</span>
                    </span>
                  </button>
                ) : null}
              </div>
              <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={pickImages} />
              <span className="field-hint">{t("The first photo is the cover (shown on product cards). Use the arrows to change the order. New photos upload when you save.")}</span>
              {imageError ? <span className="field-error">{imageError}</span> : null}
            </section>

            <section className="form-section">
              <div className="form-section-title"><Ruler size={15} /> {t("Sizes")}</div>
              <Segmented
                options={[
                  { value: 'fixed', label: t("Fixed sizes (S, M, L…)"), icon: Ruler },
                  { value: 'tailoring', label: t("Tailoring (made to measure)"), icon: Scissors },
                ]}
                value={form.sizeMode}
                onChange={(sizeMode) => set({ sizeMode })}
                ariaLabel={t("Sizes")}
              />
              {form.sizeMode === 'tailoring' ? (
                <TailoringEditor value={form.tailoring} onChange={(tailoring) => set({ tailoring })} price={form.price} error={shown.tailoring} />
              ) : null}
              {form.sizeMode === 'fixed' ? <SizePicker value={form.sizes} onChange={(sizes) => set({ sizes })} /> : null}
              {form.sizeMode === 'fixed' && form.sizes.length ? (
                <div className="stack gap-xs">
                  <span className="field-hint">{t("Tap a size to mark it sold out. Customers can't pick a crossed-out size.")}</span>
                  <div className="size-stock">
                    {form.sizes.map((s) => {
                      const out = (form.soldOutSizes || []).includes(s);
                      return (
                        <button
                          key={s}
                          type="button"
                          className={clsx(out && 'out')}
                          aria-pressed={out}
                          title={out ? t("Sold out") : t("Available")}
                          onClick={() => set({ soldOutSizes: out ? form.soldOutSizes.filter((x) => x !== s) : [...(form.soldOutSizes || []), s] })}
                        >
                          {s}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </section>

            <section className="form-section">
              <div className="form-section-title"><MessageSquareText size={15} /> {t("Customer note")}</div>
              <Switch
                checked={form.allowNotes}
                onChange={(allowNotes) => set({ allowNotes })}
                title={t("Allow customer notes")}
                help={t("Customers can write a special request for this product (up to 300 characters), for example \"length 56, sleeves a bit wider\". You see it on the order.")}
              />
            </section>

            <section className="form-section">
              <div className="form-section-title"><Palette size={15} /> {t("Colours")}</div>
              <ColorPicker value={form.colors} onChange={(colors) => set({ colors })} />
            </section>

            <section className="form-section">
              <div className="form-section-title"><Tag size={15} /> {t("Tags")}</div>
              <TagInput value={form.tags} onChange={(tags) => set({ tags })} />
            </section>

            {serverError && !serverError.field && serverError.status !== 409 ? (
              <p className="error" role="alert">{serverError.message}</p>
            ) : null}
          </div>

          <aside className="editor-aside">
            <p className="eyebrow">{t("Preview")}</p>
            <div className="preview-card">
              <ImageBox src={coverSrc} rounded={0} fit="smart" style={{ width: '100%', aspectRatio: '3 / 4' }} />
              <div className="product-card-body">
                <div className="row between gap-sm">
                  <span className="sku">{form.sku || editing?.sku || editing?.id || t("Auto SKU")}</span>
                  <span className={`pill ${form.status === 'active' ? 'success' : form.status === 'draft' ? 'amber' : 'subtle'}`}>{PRODUCT_STATUSES.find((s) => s.value === form.status)?.label || form.status}</span>
                </div>
                <div className="product-card-name clamp-2">{form.name || t("Product name")}</div>
                {form.description ? <p className="muted xs clamp-2">{form.description}</p> : null}
                <div className="product-card-foot">
                  <strong>{form.price ? formatCurrencyStr(form.price) : '—'}</strong>
                  <ColorDots colors={form.colors.map((c) => c.name)} swatches={form.colors} />
                </div>
                {form.sizeMode === 'tailoring'
                  ? <div className="muted xs truncate">{t("Tailoring:")} {form.tailoring.measurements.filter((m) => m.on).map(measurementName).join(', ')}</div>
                  : form.sizes.length ? <div className="muted xs truncate">{t("Sizes:")} {form.sizes.join(', ')}</div> : null}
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
