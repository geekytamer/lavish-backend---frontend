// 1.23.0: one-time 6-digit sign-in codes for admin accounts, sent by email.
// Kept in memory (one server process). A code lasts 10 minutes and allows
// 5 wrong tries; then the admin signs in with the password again.
const crypto = require('crypto');

const TTL_MS = 10 * 60 * 1000;
const MAX_TRIES = 5;
const pending = new Map(); // challenge -> { userId, codeHash, expiresAt, tries }

const hash = (code) => crypto.createHash('sha256').update(String(code)).digest('hex');

function start(userId) {
  for (const [k, v] of pending) if (v.userId === userId || v.expiresAt < Date.now()) pending.delete(k);
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const challenge = crypto.randomBytes(24).toString('hex');
  pending.set(challenge, { userId, codeHash: hash(code), expiresAt: Date.now() + TTL_MS, tries: 0 });
  return { challenge, code };
}

// Returns the user id when the code is right, otherwise { error }.
function check(challenge, code) {
  const rec = pending.get(String(challenge || ''));
  if (!rec || rec.expiresAt < Date.now()) {
    pending.delete(String(challenge || ''));
    return { error: 'This code has expired. Please sign in again.', expired: true };
  }
  const given = Buffer.from(hash(String(code || '').trim()));
  const ok = crypto.timingSafeEqual(given, Buffer.from(rec.codeHash));
  if (!ok) {
    rec.tries += 1;
    if (rec.tries >= MAX_TRIES) {
      pending.delete(challenge);
      return { error: 'Too many wrong codes. Please sign in again.', expired: true };
    }
    return { error: 'Wrong code' };
  }
  pending.delete(challenge);
  return { userId: rec.userId };
}

// Shows "ad***@lavishlook.app" so the admin knows which mailbox to open.
function maskEmail(email) {
  const [name, domain] = String(email || '').split('@');
  if (!domain) return '';
  return `${name.slice(0, 2)}***@${domain}`;
}

module.exports = { start, check, maskEmail, _pending: pending };
