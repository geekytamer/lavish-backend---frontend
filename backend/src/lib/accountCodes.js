// 1.57.0: one-time 6-digit codes for store and admin accounts: choosing their
// own username and password the first time, and "Forgot password".
// The code goes to the account's WhatsApp number and works for 2 minutes
// (owner, 2026-12-21). Kept in memory (one server process); only a hash of the
// code is kept, and 5 wrong tries end it.
const crypto = require('crypto');

const CODE_TTL_MS = 2 * 60 * 1000;
const TICKET_TTL_MS = 15 * 60 * 1000;
const MAX_TRIES = 5;

const tickets = new Map(); // setupToken -> { userId, expiresAt }
const pending = new Map(); // challenge -> { kind, userId, data, codeHash, expiresAt, tries }

const hash = (code) => crypto.createHash('sha256').update(String(code)).digest('hex');
const randomKey = () => crypto.randomBytes(24).toString('hex');

function sweep() {
  const now = Date.now();
  for (const [k, v] of tickets) if (v.expiresAt < now) tickets.delete(k);
  for (const [k, v] of pending) if (v.expiresAt < now) pending.delete(k);
}

// After the right first password: 15 minutes to choose a username and password.
function openTicket(userId) {
  sweep();
  for (const [k, v] of tickets) if (v.userId === userId) tickets.delete(k);
  const setupToken = randomKey();
  tickets.set(setupToken, { userId, expiresAt: Date.now() + TICKET_TTL_MS });
  return setupToken;
}

function ticketUser(setupToken) {
  const rec = tickets.get(String(setupToken || ''));
  if (!rec || rec.expiresAt < Date.now()) return null;
  return rec.userId;
}

const closeTickets = (userId) => {
  for (const [k, v] of tickets) if (v.userId === userId) tickets.delete(k);
};

// kind: 'setup' | 'forgot'. A new code replaces the account's older one.
function start(kind, userId, data = {}) {
  sweep();
  for (const [k, v] of pending) if (v.kind === kind && v.userId === userId) pending.delete(k);
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const challenge = randomKey();
  pending.set(challenge, { kind, userId, data, codeHash: hash(code), expiresAt: Date.now() + CODE_TTL_MS, tries: 0 });
  return { challenge, code, expiresInSec: CODE_TTL_MS / 1000 };
}

// A challenge that matches nothing: the answer to "forgot password" for an
// email that has no account looks the same as for one that has.
const decoy = () => ({ challenge: randomKey(), expiresInSec: CODE_TTL_MS / 1000 });

// Returns { userId, data } when the code is right, otherwise { error, expired? }.
function check(kind, challenge, code) {
  const key = String(challenge || '');
  const rec = pending.get(key);
  if (!rec || rec.kind !== kind || rec.expiresAt < Date.now()) {
    if (rec && rec.kind === kind) pending.delete(key);
    return { error: 'This code has expired. Please ask for a new one.', expired: true };
  }
  const given = Buffer.from(hash(String(code || '').trim()));
  if (!crypto.timingSafeEqual(given, Buffer.from(rec.codeHash))) {
    rec.tries += 1;
    if (rec.tries >= MAX_TRIES) {
      pending.delete(key);
      return { error: 'Too many wrong codes. Please ask for a new one.', expired: true };
    }
    return { error: 'Wrong code' };
  }
  pending.delete(key);
  return { userId: rec.userId, data: rec.data };
}

// "+968 •••• ••45": enough to know which phone to look at.
function maskPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length < 4 ? '' : `•••• ••${digits.slice(-2)}`;
}

// Username rules: 4-30 characters, starts with a letter, then letters, digits,
// dot, dash or underscore. Never an "@", so it can't be mistaken for an email.
// Returns { username } (lower case) or { error }.
function cleanUsername(value) {
  const name = String(value ?? '').trim().toLowerCase();
  if (name.length < 4 || name.length > 30) return { error: 'The username must have 4 to 30 characters' };
  if (!/^[a-z][a-z0-9._-]*$/.test(name)) {
    return { error: 'The username starts with a letter and uses only English letters, numbers, dot, dash or underscore' };
  }
  return { username: name };
}

module.exports = {
  openTicket, ticketUser, closeTickets, start, check, decoy, maskPhone, cleanUsername,
  CODE_TTL_MS, _pending: pending, _tickets: tickets,
};
