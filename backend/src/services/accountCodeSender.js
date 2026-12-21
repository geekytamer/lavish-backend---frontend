// 1.56.0: sends a store's or admin's one-time code. WhatsApp first (owner,
// 2026-12-21), from the Lavish Look number, with the Authentication template
// WHATSAPP_CODE_TEMPLATE. When WhatsApp can't send it (no mobile on the
// account, the template is not approved yet, WhatsApp is down) the code goes
// to the account's email instead, unless CODE_EMAIL_FALLBACK=off.
const config = require('../config');
const whatsapp = require('./whatsapp');
const mailer = require('./email');
const { normalizePhone } = require('../lib/gift');
const { maskPhone } = require('../lib/accountCodes');
const { maskEmail } = require('../lib/loginCodes');

// The account's own mobile, then (stores) the store's mobile.
function phoneFor(db, user) {
  const own = normalizePhone(user.phone);
  if (own) return own;
  if (user.role !== 'vendor' || !user.vendor_id) return null;
  const vendor = db.get('SELECT phone, contact_number FROM vendors WHERE id = ?', [user.vendor_id]);
  return normalizePhone(vendor?.phone) || normalizePhone(vendor?.contact_number);
}

// Returns { channel: 'whatsapp' | 'email', sentTo } or null when nothing went out.
async function sendCode(db, user, code, { lang = 'en', purpose = 'setup' } = {}) {
  const phone = phoneFor(db, user);
  if (phone && whatsapp.enabled()) {
    const result = await whatsapp.sendLoginCode({ to: phone, lang, code });
    if (result.status === 'sent') return { channel: 'whatsapp', sentTo: maskPhone(phone) };
  }
  if (config.codeEmailFallback) {
    const sent = await mailer.sendAccountCode({ to: user.email, code, purpose });
    if (sent) return { channel: 'email', sentTo: maskEmail(user.email) };
  }
  // Only for trying things on your own computer (never set on the live server).
  if (config.devShowCodes) {
    console.log(`[DEV-CODE] ${user.email}: ${code}`);
    return { channel: 'email', sentTo: 'the server log' };
  }
  return null;
}

module.exports = { sendCode, phoneFor };
