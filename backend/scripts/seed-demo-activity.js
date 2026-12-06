/*
 * Practice data for the store dashboard: ~2 months of paid demo orders,
 * daily visits and a few reviews for one demo store (default v-atelier).
 * Only for a practice database: it refuses to run on data.sqlite, without
 * an explicit DB_PATH, or in production. Usage:
 *   DB_PATH=./practice.sqlite npm run seed:activity [-- v-street]
 */
const path = require('path');

const dbPath = process.env.DB_PATH;
if (!dbPath || path.basename(dbPath) === 'data.sqlite' || process.env.NODE_ENV === 'production') {
  console.error('Refusing: set DB_PATH to a practice database (not data.sqlite) and do not use NODE_ENV=production.');
  process.exit(1);
}

const { ready, all, get, run } = require('../src/db');

async function main() {
  await ready;
  const vendorId = process.argv[2] || 'v-atelier';
  if (!get('SELECT id FROM vendors WHERE id = ?', [vendorId])) throw new Error(`No store ${vendorId}. Start the server once with SEED_DEMO_DATA=1 first.`);
  if (get("SELECT id FROM orders WHERE id LIKE 'demo-act-%' AND id IN (SELECT order_id FROM order_items WHERE vendor_id = ?)", [vendorId])) {
    console.log('Demo activity already added for this store.');
    return;
  }

  const names = ['DEMO Silk abaya', 'DEMO Linen kaftan', 'DEMO Evening dress', 'DEMO Embroidered shawl', 'DEMO Satin scarf'];
  const prices = [45, 30, 60, 25, 12];
  const stock = [0, 3, 20, 40, 2];
  const cats = all('SELECT id FROM categories').map((c) => c.id);
  names.forEach((n, i) => run(
    "INSERT OR IGNORE INTO products (id, vendor_id, name, price, sizes, colors, stock_quantity, category_id, status) VALUES (?, ?, ?, ?, '[]', '[]', ?, ?, 'active')",
    [`demo-act-${vendorId}-${i}`, vendorId, n, prices[i], stock[i], cats.length ? cats[i % cats.length] : null],
  ));
  const products = all('SELECT id, price FROM products WHERE vendor_id = ?', [vendorId]);
  const statuses = ['pending', 'processing', 'shipped', 'delivered', 'delivered', 'delivered'];
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  let k = 0;
  for (let d = 0; d < 70; d += 1) {
    const day = new Date(Date.now() - d * 86400000);
    const count = Math.floor(Math.random() * 3) + (d < 20 ? 1 : 0);
    for (let j = 0; j < count; j += 1) {
      const id = `demo-act-${vendorId}-${(k += 1)}`;
      const p = pick(products);
      const q = 1 + Math.floor(Math.random() * 2);
      const st = pick(statuses);
      run("INSERT INTO orders (id, customer_email, total, created_at, payment_status, status) VALUES (?, ?, ?, ?, 'paid', ?)",
        [id, `buyer${Math.floor(Math.random() * 15)}@demo.test`, p.price * q, day.toISOString(), st]);
      run('INSERT INTO order_items (order_id, product_id, vendor_id, quantity, line_total, status) VALUES (?, ?, ?, ?, ?, ?)',
        [id, p.id, vendorId, q, p.price * q, st]);
    }
    const key = day.toISOString().slice(0, 10);
    const bump = (type, eid, action, n) => run(
      `INSERT INTO analytics_daily (day, entity_type, entity_id, action, count) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(day, entity_type, entity_id, action) DO UPDATE SET count = count + excluded.count`,
      [key, type, eid, action, n],
    );
    bump('vendors', vendorId, 'clicks', 20 + Math.floor(Math.random() * 30));
    products.forEach((p, i) => {
      bump('products', p.id, 'clicks', Math.floor(Math.random() * Math.max(2, 12 - i)));
      bump('products', p.id, 'carts', Math.floor(Math.random() * 3));
    });
  }
  const reviews = [[5, 'Beautiful quality, fast delivery'], [5, 'Lovely colour'], [4, ''], [5, 'Perfect fit!'], [3, 'Okay']];
  reviews.forEach(([rating, comment], i) => run(
    'INSERT OR IGNORE INTO reviews (id, product_id, user_id, user_name, rating, comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [`demo-act-${vendorId}-r${i}`, products[i % products.length].id, `demo-user-${i}`, `DEMO buyer ${i + 1}`, rating, comment,
      new Date(Date.now() - i * 3 * 86400000).toISOString()],
  ));
  console.log(`Added ${k} paid demo orders, 70 days of visits and ${reviews.length} reviews for ${vendorId}.`);
}

main().catch((err) => { console.error(err.message); process.exit(1); });
