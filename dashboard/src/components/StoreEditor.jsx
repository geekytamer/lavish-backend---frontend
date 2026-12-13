import { useMemo, useState } from 'react';
import { AtSign, Camera, MessageSquare, PanelsTopLeft, Percent, Truck, Crosshair, ImagePlus, Mail, MapPin, Phone, Save, Store, Tag, X } from 'lucide-react';
import { clsx } from 'clsx';
import { Modal } from './Modal.jsx';
import { ImageBox } from './ImageBox.jsx';
import { useImageCropper } from './ImageCropper.jsx';
import { IMAGE_SPECS } from '../lib/images.js';
import { STORE_DESCRIPTION_LIMIT, validateStore } from '../lib/storeForm.js';
import { mapsLink, parseCoordinates } from '../lib/validation.js';
import { t } from '../i18n/index.js';
import { Switch } from './ProductEditor.jsx';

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
    const spec = kind === 'logo' ? { aspect: IMAGE_SPECS.logo.aspect, cropShape: 'round', label: t("Logo") } : { aspect: IMAGE_SPECS.cover.aspect, cropShape: 'rect', label: t("Cover image") };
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

  const toggleTag = (tag) => set({ tags: form.tags.includes(tag) ? form.tags.filter((tItem) => tItem !== tag) : [...form.tags, tag] });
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
        title={t("Edit store profile")}
        subtitle={t("Contact details are optional. Empty fields are hidden from customers.")}
        onClose={onClose}
        footer={
          <>
            {touched && Object.keys(errors).length ? (
              <span className="field-error" style={{ marginInlineEnd: 'auto', alignSelf: 'center' }}>{t("Please fix the highlighted fields.")}</span>
            ) : null}
            <button type="button" className="btn" onClick={onClose} disabled={saving}>{t("Cancel")}</button>
            <button type="button" className="btn brand" onClick={submit} disabled={saving}>
              {saving ? <span className="spinner" /> : <Save size={15} />}
              {saving ? t("Saving…") : t("Save store")}
            </button>
          </>
        }
      >
        <section className="form-section">
          <div className="form-section-title"><ImagePlus size={15} /> {t("Logo & cover")}</div>
          <div style={{ position: 'relative' }}>
            <ImageBox src={coverSrc} rounded={14} style={{ width: '100%', aspectRatio: '3 / 1' }} />
            <label className="btn small" style={{ position: 'absolute', insetInlineEnd: 10, bottom: 10 }}>
              <Camera size={14} /> {coverSrc ? t("Change cover") : t("Add cover")}
              <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { pick('cover', e.target.files[0]); e.target.value = ''; }} />
            </label>
          </div>
          <div className="row gap-md">
            <ImageBox src={logoSrc} rounded={999} style={{ width: 72, height: 72 }} />
            <div className="stack gap-xs">
              <label className="btn small self-start">
                <Camera size={14} /> {logoSrc ? t("Change logo") : t("Add logo")}
                <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { pick('logo', e.target.files[0]); e.target.value = ''; }} />
              </label>
              <span className="field-hint">{t("Logo:")} {IMAGE_SPECS.logo.hint} {t("Cover:")} {IMAGE_SPECS.cover.hint}</span>
            </div>
          </div>
          {imageError ? <span className="field-error">{imageError}</span> : null}
        </section>

        <section className="form-section">
          <div className="form-section-title"><Store size={15} /> {t("About the store")}</div>
          <Field label={t("Store name")} error={shown.name}>
            <input className={clsx('input', shown.name && 'invalid')} value={form.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} />
          </Field>
          {isAdmin ? (
            <Field label={t("Rating (admin only)")} error={shown.rating} hint={t("0 to 5, shown on the store in the app.")}>
              <input className={clsx('input', shown.rating && 'invalid')} type="number" min="0" max="5" step="0.1" value={form.rating} onChange={(e) => set({ rating: e.target.value })} />
            </Field>
          ) : null}
          <Field
            label={t("Description")}
            error={shown.description}
            hint={t("What you sell and what makes your store special.")}
            counter={<span className={clsx('xs', form.description.length > STORE_DESCRIPTION_LIMIT ? 'field-error' : 'muted')}>{form.description.length}/{STORE_DESCRIPTION_LIMIT}</span>}
          >
            <textarea className={clsx('input', shown.description && 'invalid')} rows={3} value={form.description} onChange={(e) => set({ description: e.target.value })} />
          </Field>
          <div className="label">
            <span className="row gap-sm"><Tag size={14} /> {t("Store categories")}</span>
            <div className="chip-set">
              {availableTags.map((tItem) => (
                <button key={tItem.name} type="button" className={clsx('chip', form.tags.includes(tItem.name) && 'selected')} aria-pressed={form.tags.includes(tItem.name)} onClick={() => toggleTag(tItem.name)}>
                  {tItem.name}
                </button>
              ))}
              {form.tags.filter((tItem) => !availableTags.some((a) => a.name === tItem)).map((tItem) => (
                <button key={tItem} type="button" className="chip selected" onClick={() => toggleTag(tItem)} aria-label={t("Remove {0}", { 0: tItem })}>
                  {tItem}<span className="chip-x"><X size={13} /></span>
                </button>
              ))}
            </div>
            <div className="row gap-sm">
              <input className="input" placeholder={t("Add your own category")} value={customTag} maxLength={30} onChange={(e) => setCustomTag(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCustomTag(); } }} />
              <button type="button" className="btn" onClick={addCustomTag} disabled={!customTag.trim()}>{t("Add")}</button>
            </div>
          </div>
        </section>

        <section className="form-section">
          <div className="form-section-title"><Phone size={15} /> {t("Contact details")}</div>
          <div className="form two">
            <Field label={t("Phone number")} error={shown.phone} hint="e.g. +968 9123 4567">
              <input className={clsx('input', shown.phone && 'invalid')} type="tel" inputMode="tel" autoComplete="tel" value={form.phone} onChange={(e) => set({ phone: e.target.value })} />
            </Field>
            <Field label={t("Contact number (e.g. WhatsApp)")} error={shown.contact_number} hint={t("Optional second number.")}>
              <input className={clsx('input', shown.contact_number && 'invalid')} type="tel" inputMode="tel" value={form.contact_number} onChange={(e) => set({ contact_number: e.target.value })} />
            </Field>
          </div>
          <Field label={t("Email")} error={shown.email} hint={t("Shown to customers so they can email you.")}>
            <div className={clsx('input-group')}>
              <span className="input-addon"><Mail size={15} /></span>
              <input className={clsx('input', shown.email && 'invalid')} type="email" inputMode="email" value={form.email} placeholder={t("store@example.com")} onChange={(e) => set({ email: e.target.value })} />
            </div>
          </Field>
          <Field label={t("Instagram")} error={shown.instagram} hint={t("Your username, e.g. @lavish, or paste your profile link. Shown as an icon on your store page in the app.")}>
            <div className={clsx('input-group')}>
              <span className="input-addon"><AtSign size={15} /></span>
              <input className={clsx('input', shown.instagram && 'invalid')} autoCapitalize="none" autoCorrect="off" spellCheck={false} value={form.instagram} placeholder={t("@yourstore")} onChange={(e) => set({ instagram: e.target.value })} />
            </div>
          </Field>
        </section>

        <section className="form-section">
          <div className="form-section-title"><MapPin size={15} /> {t("Location")}</div>
          <Field label={t("Address or area")} hint={t("e.g. Al Mouj, Muscat")}>
            <input className="input" value={form.location_text} maxLength={300} onChange={(e) => set({ location_text: e.target.value })} />
          </Field>
          <Field label={t("Pin on the map (optional)")} hint={t("Paste a Google Maps link or coordinates, or use your current location.")}>
            <div className="row gap-sm wrap">
              <input className="input" style={{ flex: '1 1 220px', width: 'auto' }} placeholder={t("https://maps.google.com/…@23.58,58.38 or 23.58, 58.38")} value={mapsInput} onChange={(e) => applyMapsInput(e.target.value)} />
              <button type="button" className="btn" onClick={useCurrentLocation} disabled={locating || !('geolocation' in navigator)}>
                {locating ? <span className="spinner" /> : <Crosshair size={15} />} {t("Use my location")}
              </button>
            </div>
          </Field>
          <div className="form two">
            <Field label={t("Latitude")} error={shown.latitude}>
              <input className={clsx('input mono', shown.latitude && 'invalid')} inputMode="decimal" value={form.latitude} onChange={(e) => set({ latitude: e.target.value })} />
            </Field>
            <Field label={t("Longitude")} error={shown.longitude}>
              <input className={clsx('input mono', shown.longitude && 'invalid')} inputMode="decimal" value={form.longitude} onChange={(e) => set({ longitude: e.target.value })} />
            </Field>
          </div>
          {mapUrl ? (
            <div className="row gap-sm wrap">
              <a className="btn small" href={mapUrl} target="_blank" rel="noreferrer"><MapPin size={14} /> {t("Check on Google Maps")}</a>
              {form.latitude !== '' || form.longitude !== '' ? (
                <button type="button" className="btn small ghost" onClick={() => { set({ latitude: '', longitude: '' }); setMapsInput(''); }}>{t("Remove pin")}</button>
              ) : null}
            </div>
          ) : null}
        </section>

        <section className="form-section">
          <div className="form-section-title"><Truck size={15} /> {t("Delivery & pickup")}</div>
          <p className="field-hint">{t("Customers choose delivery or pickup for your items at checkout. The delivery fee is added to their total and paid to you with your sales.")}</p>
          <div className="form two">
            <Switch checked={form.offersDelivery} onChange={(offersDelivery) => set({ offersDelivery })} title={t("Delivery")} help={t("You deliver to the customer's address.")} />
            <Switch checked={form.offersPickup} onChange={(offersPickup) => set({ offersPickup })} title={t("Pickup")} help={t("The customer collects from your store.")} />
          </div>
          {shown.fulfillment ? <span className="field-error">{shown.fulfillment}</span> : null}
          {form.offersDelivery ? (
            <div className="form two">
              <Field label={t("Delivery fee")} error={shown.deliveryFee} hint={t("Empty = Lavish Look standard fee (OMR 1.500). 0 = free delivery.")}>
                <div className={clsx('input-group', shown.deliveryFee && 'invalid')}>
                  <span className="input-addon">{t("OMR")}</span>
                  <input className="input" type="number" inputMode="decimal" min="0" step="0.001" value={form.deliveryFee} placeholder="1.500" onChange={(e) => set({ deliveryFee: e.target.value })} />
                </div>
              </Field>
              <Field label={t("Free delivery from")} error={shown.freeDeliveryOver} hint={t("Optional. Orders of this amount or more from your store deliver free.")}>
                <div className={clsx('input-group', shown.freeDeliveryOver && 'invalid')}>
                  <span className="input-addon">{t("OMR")}</span>
                  <input className="input" type="number" inputMode="decimal" min="0" step="0.001" value={form.freeDeliveryOver} placeholder="—" onChange={(e) => set({ freeDeliveryOver: e.target.value })} />
                </div>
              </Field>
              <Field label={t("Delivery time")} hint={t("e.g. 1–2 days")}>
                <input className="input" value={form.deliveryEta} maxLength={60} onChange={(e) => set({ deliveryEta: e.target.value })} />
              </Field>
            </div>
          ) : null}
          {form.offersPickup ? (
            <div className="form two">
              <Field label={t("Pickup address")} hint={t("Where customers collect, e.g. Shop 12, Al Mouj")}>
                <input className="input" value={form.pickupAddress} maxLength={300} onChange={(e) => set({ pickupAddress: e.target.value })} />
              </Field>
              <Field label={t("Pickup hours")} hint={t("e.g. Sat–Thu, 10am–10pm")}>
                <input className="input" value={form.pickupHours} maxLength={120} onChange={(e) => set({ pickupHours: e.target.value })} />
              </Field>
            </div>
          ) : null}
        </section>

        <section className="form-section">
          <div className="form-section-title"><Percent size={15} /> {t("Tax")}</div>
          {isAdmin ? (
            <>
              <Switch
                checked={form.taxEnabled}
                onChange={(taxEnabled) => set({ taxEnabled })}
                title={t("This store charges tax (VAT)")}
                help={t("Only for stores registered for tax. The app shows a tax line only for these stores.")}
              />
              {form.taxEnabled ? (
                <Field label={t("Tax %")} error={shown.taxRate}>
                  <div className={clsx('input-group', shown.taxRate && 'invalid')}>
                    <input className="input" type="number" inputMode="decimal" min="0" max="50" step="0.1" value={form.taxRate} placeholder="5" onChange={(e) => set({ taxRate: e.target.value })} />
                    <span className="input-addon">%</span>
                  </div>
                </Field>
              ) : null}
            </>
          ) : (
            <p className="field-hint">
              {form.taxEnabled
                ? t("Tax {0}% is added to your items. Ask Lavish Look to change it.", { 0: form.taxRate })
                : t("No tax is added to your items. If your store is registered for tax (VAT), ask Lavish Look to turn it on.")}
            </p>
          )}
        </section>

        <section className="form-section">
          <div className="form-section-title"><MessageSquare size={15} /> {t("Reviews")}</div>
          {isAdmin ? (
            <Switch
              checked={form.canDeleteReviews}
              onChange={(canDeleteReviews) => set({ canDeleteReviews })}
              title={t("Store can delete reviews")}
              help={t("Off by default. When on, this store can delete customer reviews of its own products from its dashboard.")}
            />
          ) : (
            <p className="field-hint">
              {form.canDeleteReviews
                ? t("You can delete reviews of your products on the Reviews page.")
                : t("You can read your reviews on the Reviews page. To delete reviews, ask Lavish Look to allow it.")}
            </p>
          )}
        </section>

        <section className="form-section">
          <div className="form-section-title"><PanelsTopLeft size={15} /> {t("Store Home page")}</div>
          {isAdmin ? (
            <Switch
              checked={form.pageBuilder}
              onChange={(pageBuilder) => set({ pageBuilder })}
              title={t("Store can design its page")}
              help={t("Off by default. When on, shoppers open this store on its own Home page (designed by the store) with a Collection tab for all products.")}
            />
          ) : (
            <p className="field-hint">
              {form.pageBuilder
                ? t("Design your Home page in the app from Store Home page in the menu.")
                : t("To design your own store page in the app, ask Lavish Look to turn it on.")}
            </p>
          )}
        </section>

        {serverError && !serverError.field ? <p className="error" role="alert">{serverError.message}</p> : null}
      </Modal>
      {cropperModal}
    </>
  );
}
