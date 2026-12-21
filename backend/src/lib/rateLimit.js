// Fixed-window in-memory limiter (single process, which matches this deploy).
function createLimiter({ windowMs, max }) {
  const hits = new Map();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (now > v.resetAt) hits.delete(k);
  }, Math.max(windowMs, 60 * 1000));
  if (timer.unref) timer.unref();
  return {
    hit(key) {
      const now = Date.now();
      let rec = hits.get(key);
      if (!rec || now > rec.resetAt) {
        rec = { count: 0, resetAt: now + windowMs };
        hits.set(key, rec);
      }
      rec.count += 1;
      return { allowed: rec.count <= max, retryAfterSec: Math.ceil((rec.resetAt - now) / 1000) };
    },
    // How many hits this key has in the current window (does not add one).
    count(key) {
      const rec = hits.get(key);
      return rec && Date.now() <= rec.resetAt ? rec.count : 0;
    },
    reset(key) {
      hits.delete(key);
    },
  };
}

module.exports = { createLimiter };
