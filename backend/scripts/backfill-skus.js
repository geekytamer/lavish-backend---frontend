/*
 * OPTIONAL one-off: give every product without a SKU a generated one
 * (LV-XXXXXX, unique per store). Nothing else is changed.
 *
 *   node scripts/backfill-skus.js            # dry run: prints what would change
 *   node scripts/backfill-skus.js --apply    # writes, after copying the DB to data.sqlite.bak-<timestamp>
 *
 * Products without a SKU keep working without this; the dashboard shows the
 * product id instead. Run it only if you want SKUs on older products.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const apply = process.argv.includes('--apply');
const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data.sqlite');

if (apply) {
  const backup = `${dbPath}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  fs.copyFileSync(dbPath, backup);
  console.log(`Backup written to ${backup}`);
}

const db = require('../src/db');
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function newSku(vendorId) {
  for (;;) {
    const code = Array.from(crypto.randomBytes(6), (b) => ALPHABET[b % ALPHABET.length]).join('');
    const sku = `LV-${code}`;
    if (!db.get('SELECT id FROM products WHERE vendor_id = ? AND sku = ?', [vendorId, sku])) return sku;
  }
}

const rows = db.all("SELECT id, vendor_id, name FROM products WHERE sku IS NULL OR sku = ''");
console.log(`${rows.length} product(s) without a SKU`);
db.transaction((exec) => {
  rows.forEach((p) => {
    const sku = newSku(p.vendor_id);
    console.log(`${apply ? 'SET ' : 'WOULD SET '}${p.id} (${p.name}) -> ${sku}`);
    if (apply) exec("UPDATE products SET sku = ? WHERE id = ? AND (sku IS NULL OR sku = '')", [sku, p.id]);
  });
});
if (!apply) console.log('Dry run only. Re-run with --apply to write.');
