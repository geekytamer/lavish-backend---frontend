import { useMemo, useState } from 'react';
import { AtSign, Camera, Crosshair, ImagePlus, Mail, MapPin, Phone, Save, Store, Tag, X } from 'lucide-react';
import { clsx } from 'clsx';
import { Modal } from './Modal.jsx';
import { ImageBox } from './ImageBox.jsx';
import { useImageCropper } from './ImageCropper.jsx';
import { IMAGE_SPECS } from '../lib/images.js';
import { STORE_DESCRIPTION_LIMIT, validateStore } from '../lib/storeForm.js';
import { mapsLink, parseCoordinates } from '../lib/validation.js';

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

/**
 * Store profile editor: images, name, description, categories, contact
 * details and location. The parent saves; this component validates and
 * collects new images (cropped) in `pending`.
 */
export function StoreEditor({ open, form, setForm, pending, setPending, onClose, onSave, saving, serverError, availableTags = [], isAdmin = false }) {
  const [touched, setTouched] = useState(false);
  const [imageError, setImageError] = useState('');
  const [mapsInput, setMapsInput] = useState('');
  const [locating, setLocating] = useState(false);
  const [customTag, setCustomTag] = useState('');
  const { cropFile, cropperModal } = useImageCropper();

  const errors = useMemo(() => validateStore(form), [form]);
  const serverField = serverError?.field ? { [serverError.field]: serverError.message } : {};
  const shown = touched ? { ...errors, ...serverField } : serverField;
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const pick = async (kind, file) => {
    if (!file) return;
    setImageError('');
    const spec = kind === 'logo' ? { aspect: IMAGE_SPECS.logo.aspect, cropShape: 'round', label: 'Logo' } : { aspect: IMAGE_SPECS.cover.aspect, cropShape: 'rect', label: 'Cover image' };
    try {
      const cropped = await cropFile(file, spec);
      setPending((p) => {
        if (p[kind]?.preview) URL.revokeObjectURL(p[kind].preview);
        return { ...p, [kind]: { file: cropped, preview: URL.createObjectURL(cropped) } };
      });
    } catch (err) {
      if (err.message !== 'cancelled') setImageError(err.message);
    }
  };

  const useCurrentLocation = () => {
    if (!navigator.geolocation) {
      setImageError('');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        set({ latitude: pos.coords.latitude.toFixed(6), longitude: pos.coords.longitude.toFixed(6) });
        setLocating(false);
      },
      () => setLocating(false),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const applyMapsInput = (text) => {
    setMapsInput(text);
    const c = parseCoordinates(text);
    if (c) set({ latitude: String(c.lat), longitude: String(c.lng) });
  };

  const toggleTag = (tag) => set({ tags: form.tags.includes(tag) ? form.tags.filter((t) => t !== tag) : [...form.tags, tag] });
  const addCustomTag = () => {
    const v = customTag.trim();
    if (v && !form.tags.includes(v)) set({ tags: [...form.tags, v] });
    setCustomTag('');
  };

  const submit = () => {
    setTouched(true);
    if (Object.keys(errors).length) return;
    onSave();
  };

  const coverSrc = pending.cover?.preview || form.cover_image_url;
  const logoSrc = pending.logo?.preview || form.logo_url;
  const mapUrl = mapsLink(form.latitude, form.longitude, form.location_text);

  return (
    <>
      <Modal
        open={open}
        size="wide"
        title="Edit store profile"
        subtitle="Contact details are optional. Empty fields are hidden from customers."
        onClose={onClose}
        footer={
          <>
            {touched && Object.keys(errors).length ? (
              <span className="field-error" style={{ marginRight: 'auto', alignSelf: 'center' }}>Please fix the highlighted fields.</span>
            ) : null}
            <button type="button" className="btn" onClick={onClose} disabled={saving}>Cancel</button>
            <button type="button" className="btn brand" onClick={submit} disabled={saving}>
              {saving ? <span className="spinner" /> : <Save size={15} />}
              {saving ? 'Saving…' : 'Save store'}
            </button>
          </>
        }
      >
        <section className="form-section">
          <div className="form-section-title"><ImagePlus size={15} /> Logo & cover</div>
          <div style={{ position: 'relative' }}>
            <ImageBox src={coverSrc} rounded={14} style={{ width: '100%', aspectRatio: '3 / 1' }} />
            <label className="btn small" style={{ position: 'absolute', right: 10, bottom: 10 }}>
              <Camera size={14} /> {coverSrc ? 'Change cover' : 'Add cover'}
              <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { pick('cover', e.target.files[0]); e.target.value = ''; }} />
            </label>
          </div>
          <div className="row gap-md">
            <ImageBox src={logoSrc} rounded={999} style={{ width: 72, height: 72 }} />
            <div className="stack gap-xs">
              <label className="btn small self-start">
                <Camera size={14} /> {logoSrc ? 'Change logo' : 'Add logo'}
                <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { pick('logo', e.target.files[0]); e.target.value = ''; }} />
              </label>
              <span className="field-hint">Logo: {IMAGE_SPECS.logo.hint} Cover: {IMAGE_SPECS.cover.hint}</span>
            </div>
          </div>
          {imageError ? <span className="field-error">{imageError}</span> : null}
        </section>

        <section className="form-section">
          <div className="form-section-title"><Store size={15} /> About the store</div>
          <Field label="Store name" error={shown.name}>
            <input className={clsx('input', shown.name && 'invalid')} value={form.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} />
          </Field>
          {isAdmin ? (
            <Field label="Rating (admin only)" error={shown.rating} hint="0 to 5, shown on the store in the app.">
              <input className={clsx('input', shown.rating && 'invalid')} type="number" min="0" max="5" step="0.1" value={form.rating} onChange={(e) => set({ rating: e.target.value })} />
            </Field>
          ) : null}
          <Field
            label="Description"
            error={shown.description}
            hint="What you sell and what makes your store special."
            counter={<span className={clsx('xs', form.description.length > STORE_DESCRIPTION_LIMIT ? 'field-error' : 'muted')}>{form.description.length}/{STORE_DESCRIPTION_LIMIT}</span>}
          >
            <textarea className={clsx('input', shown.description && 'invalid')} rows={3} value={form.description} onChange={(e) => set({ description: e.target.value })} />
          </Field>
          <div className="label">
            <span className="row gap-sm"><Tag size={14} /> Store categories</span>
            <div className="chip-set">
              {availableTags.map((t) => (
                <button key={t.name} type="button" className={clsx('chip', form.tags.includes(t.name) && 'selected')} aria-pressed={form.tags.includes(t.name)} onClick={() => toggleTag(t.name)}>
                  {t.name}
                </button>
              ))}
              {form.tags.filter((t) => !availableTags.some((a) => a.name === t)).map((t) => (
                <button key={t} type="button" className="chip selected" onClick={() => toggleTag(t)} aria-label={`Remove ${t}`}>
                  {t}<span className="chip-x"><X size={13} /></span>
                </button>
              ))}
            </div>
            <div className="row gap-sm">
              <input className="input" placeholder="Add your own category" value={customTag} maxLength={30} onChange={(e) => setCustomTag(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCustomTag(); } }} />
              <button type="button" className="btn" onClick={addCustomTag} disabled={!customTag.trim()}>Add</button>
            </div>
          </div>
        </section>

        <section className="form-section">
          <div className="form-section-title"><Phone size={15} /> Contact details</div>
          <div className="form two">
            <Field label="Phone number" error={shown.phone} hint="e.g. +968 9123 4567">
              <input className={clsx('input', shown.phone && 'invalid')} type="tel" inputMode="tel" autoComplete="tel" value={form.phone} onChange={(e) => set({ phone: e.target.value })} />
            </Field>
            <Field label="Contact number (e.g. WhatsApp)" error={shown.contact_number} hint="Optional second number.">
              <input className={clsx('input', shown.contact_number && 'invalid')} type="tel" inputMode="tel" value={form.contact_number} onChange={(e) => set({ contact_number: e.target.value })} />
            </Field>
          </div>
          <Field label="Email" error={shown.email} hint="Shown to customers so they can email you.">
            <div className={clsx('input-group')}>
              <span className="input-addon"><Mail size={15} /></span>
              <input className={clsx('input', shown.email && 'invalid')} type="email" inputMode="email" value={form.email} placeholder="store@example.com" onChange={(e) => set({ email: e.target.value })} />
            </div>
          </Field>
          <Field label="Instagram" error={shown.instagram} hint="Your username, e.g. @lavish, or paste your profile link. Shown as an icon on your store page in the app.">
            <div className={clsx('input-group')}>
              <span className="input-addon"><AtSign size={15} /></span>
              <input className={clsx('input', shown.instagram && 'invalid')} autoCapitalize="none" autoCorrect="off" spellCheck={false} value={form.instagram} placeholder="@yourstore" onChange={(e) => set({ instagram: e.target.value })} />
            </div>
          </Field>
        </section>

        <section className="form-section">
          <div className="form-section-title"><MapPin size={15} /> Location</div>
          <Field label="Address or area" hint="e.g. Al Mouj, Muscat">
            <input className="input" value={form.location_text} maxLength={300} onChange={(e) => set({ location_text: e.target.value })} />
          </Field>
          <Field label="Pin on the map (optional)" hint="Paste a Google Maps link or coordinates, or use your current location.">
            <div className="row gap-sm wrap">
              <input className="input" style={{ flex: '1 1 220px', width: 'auto' }} placeholder="https://maps.google.com/…@23.58,58.38 or 23.58, 58.38" value={mapsInput} onChange={(e) => applyMapsInput(e.target.value)} />
              <button type="button" className="btn" onClick={useCurrentLocation} disabled={locating || !('geolocation' in navigator)}>
                {locating ? <span className="spinner" /> : <Crosshair size={15} />} Use my location
              </button>
            </div>
          </Field>
          <div className="form two">
            <Field label="Latitude" error={shown.latitude}>
              <input className={clsx('input mono', shown.latitude && 'invalid')} inputMode="decimal" value={form.latitude} onChange={(e) => set({ latitude: e.target.value })} />
            </Field>
            <Field label="Longitude" error={shown.longitude}>
              <input className={clsx('input mono', shown.longitude && 'invalid')} inputMode="decimal" value={form.longitude} onChange={(e) => set({ longitude: e.target.value })} />
            </Field>
          </div>
          {mapUrl ? (
            <div className="row gap-sm wrap">
              <a className="btn small" href={mapUrl} target="_blank" rel="noreferrer"><MapPin size={14} /> Check on Google Maps</a>
              {form.latitude !== '' || form.longitude !== '' ? (
                <button type="button" className="btn small ghost" onClick={() => { set({ latitude: '', longitude: '' }); setMapsInput(''); }}>Remove pin</button>
              ) : null}
            </div>
          ) : null}
        </section>

        {serverError && !serverError.field ? <p className="error" role="alert">{serverError.message}</p> : null}
      </Modal>
      {cropperModal}
    </>
  );
}
