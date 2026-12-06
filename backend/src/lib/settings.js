// Key/value app settings stored in `app_settings`.

function getSetting(db, key, fallback) {
  const row = db.get('SELECT value FROM app_settings WHERE key = ?', [key]);
  return row ? row.value : fallback;
}

function setSetting(db, key, value) {
  db.run(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, String(value)],
  );
}

// Platform commission, in percent of each store's paid sales (0-100).
// A store's own `commission_rate` (when not NULL) overrides it.
function defaultCommissionRate(db) {
  const n = Number(getSetting(db, 'commission_rate', '0'));
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : 0;
}

module.exports = { getSetting, setSetting, defaultCommissionRate };
