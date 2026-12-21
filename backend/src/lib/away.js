// 1.40.0 (Lavish Business app): a store can step away for a while.
//   open    : normal.
//   paused  : the store and its products stay in the app, but nobody can buy
//             (the app shows "Back soon"). Ends by itself at away_until, or
//             when the store opens again (away_until null).
//   hidden  : the store and its products disappear from the app until the
//             store opens again.
// Orders already placed are not touched in either case.

const MODES = ['open', 'paused', 'hidden'];
const MAX_PAUSE_DAYS = 60;

/** The store's state right now: { mode, until }. An ended pause is "open". */
function stateOf(row, now = new Date()) {
  const mode = row?.away_mode || null;
  if (mode === 'hidden') return { mode: 'hidden', until: null };
  if (mode === 'paused') {
    const until = row.away_until || null;
    if (until && new Date(until) <= now) return { mode: 'open', until: null };
    return { mode: 'paused', until };
  }
  return { mode: 'open', until: null };
}

/** Customers can see this store (admin status active and not hidden by the store). */
function isPublic(row) {
  if (!row) return false;
  if (row.status && row.status !== 'active') return false;
  return stateOf(row).mode !== 'hidden';
}

/** Customers can buy from this store right now. */
function canBuy(row) {
  return isPublic(row) && stateOf(row).mode === 'open';
}

/**
 * Reads { mode, hours?, until? } from the store app. Returns the columns to
 * save, or throws a message for the store.
 */
function parse(body, now = new Date()) {
  const mode = String(body?.mode || '');
  if (!MODES.includes(mode)) {
    const err = new Error('mode must be open, paused or hidden'); err.field = 'mode'; throw err;
  }
  if (mode !== 'paused') return { away_mode: mode === 'open' ? null : 'hidden', away_until: null };
  let until = null;
  if (body.hours != null && body.hours !== '') {
    const hours = Number(body.hours);
    if (!Number.isFinite(hours) || hours <= 0 || hours > MAX_PAUSE_DAYS * 24) {
      const err = new Error(`hours must be between 0 and ${MAX_PAUSE_DAYS * 24}`); err.field = 'hours'; throw err;
    }
    until = new Date(now.getTime() + hours * 3600 * 1000);
  } else if (body.until) {
    until = new Date(body.until);
    if (Number.isNaN(until.getTime()) || until <= now || until - now > MAX_PAUSE_DAYS * 86400000) {
      const err = new Error(`until must be a time in the next ${MAX_PAUSE_DAYS} days`); err.field = 'until'; throw err;
    }
  }
  return { away_mode: 'paused', away_until: until ? until.toISOString() : null };
}

/** What the apps read on a store: { mode, until } plus a simple `paused`. */
function serialize(row) {
  const s = stateOf(row);
  return { away: s, paused: s.mode === 'paused' };
}

module.exports = { MODES, stateOf, isPublic, canBuy, parse, serialize };
