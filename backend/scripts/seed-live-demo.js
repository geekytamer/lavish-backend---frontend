/*
 * Demo stores for the live app and dashboards (server 1.16.0).
 *
 * Adds 10 stores (4 abaya, 2 dress, 2 makeup, 2 clothes) with logos, cover
 * photos and products, 40 demo customers, ~90 days of paid orders, store
 * visits and product views, reviews, weekly store payments, home page
 * banners and a full home page layout. It all can be taken out again.
 *
 *   node scripts/seed-live-demo.js add  [--logins /root/lavish-new-logins.txt]
 *   node scripts/seed-live-demo.js remove
 *   node scripts/seed-live-demo.js status
 *   node scripts/seed-live-demo.js pages [off]   (server 1.29.0)
 *
 * How demo data is marked (so `remove` finds all of it):
 *   stores v-demo-*, products p-demo-*, categories cat-demo-*, tags tag-demo-*,
 *   banners promo-demo-*, payouts demo-pay-*, reviews demo-rev-*,
 *   every demo account (stores and customers) is @demo.lavishlook.app, and
 *   demo orders belong to those customers. Photos are uploads/demo-*.
 * The server never emails @demo.lavishlook.app addresses.
 *
 * Store passwords are random. They are appended to the --logins file
 * (chmod 600) and never printed. A backup of the database is made first.
 */
const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');

const DB_FILE = process.env.DB_PATH || path.join(__dirname, '..', 'data.sqlite');
const UPLOADS = path.join(__dirname, '..', 'uploads');
const LOGOS = path.join(__dirname, 'demo-data', 'logos');
const DOMAIN = 'demo.lavishlook.app';
const DAYS = 90;
const COMMISSION = 15;

const { STORES, CATEGORIES, PROMOS, CUSTOMERS, CITIES, REVIEWS } = require('./demo-data/stores');

// ---------------------------------------------------------------- helpers
let seed = 20261212;
function rand() { // repeatable random numbers
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
}
const between = (a, b) => a + Math.floor(rand() * (b - a + 1));
const pick = (list) => list[Math.floor(rand() * list.length)];
const chance = (p) => rand() < p;
const round3 = (n) => Math.round(n * 1000) / 1000;
function poisson(lambda) {
  const l = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do { k += 1; p *= rand(); } while (p > l);
  return k - 1;
}
const uuid = () => crypto.randomUUID();
const slug = (s) => s.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '');

function argValue(name) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : null;
}

// Photo sizes: product (3:4), cover, slider (3:2), tall banner (3:4), wide banner (2:1), category (square).
const SIZES = {
  p: 'w=1080&h=1440', z: 'w=1080&h=1440&crop=focalpoint&fp-x=0.5&fp-y=0.45&fp-z=1.8',
  c: 'w=1200&h=700', s: 'w=1200&h=800', t: 'w=900&h=1200', w: 'w=1400&h=700', q: 'w=600&h=600',
};
const fileFor = (photo, size) => `demo-${photo.replace('photo-', '')}-${size}.jpg`;
const unsplashUrl = (photo, size) => `https://images.unsplash.com/${photo}?${SIZES[size]}&fit=crop&q=80&fm=jpg`;

function download(url, dest, hops = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 30000, headers: { 'User-Agent': 'lavish-demo-seed' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && hops < 4) {
        res.resume();
        resolve(download(new URL(res.headers.location, url).toString(), dest, hops + 1));
        return;
      }
      if (res.statusCode !== 200) { res.resume(); reject(new Error(`HTTP ${res.statusCode}`)); return; }
      const tmp = `${dest}.part`;
      const out = fs.createWriteStream(tmp);
      res.pipe(out);
      out.on('finish', () => out.close(() => { fs.renameSync(tmp, dest); resolve(); }));
      out.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

// Downloads every photo once; returns photo+size -> URL stored in the DB
// (our own /uploads/... path, or the Unsplash URL if the download failed).
async function fetchPhotos(wanted) {
  fs.mkdirSync(UPLOADS, { recursive: true });
  const map = {};
  const list = [...wanted];
  let ok = 0;
  let failed = 0;
  async function worker() {
    while (list.length) {
      const key = list.shift();
      const [photo, size] = key.split('|');
      const file = fileFor(photo, size);
      const dest = path.join(UPLOADS, file);
      try {
        if (!fs.existsSync(dest)) await download(unsplashUrl(photo, size), dest);
        map[key] = `/uploads/${file}`;
        ok += 1;
      } catch (e) {
        map[key] = unsplashUrl(photo, size);
        failed += 1;
      }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  console.log(`Photos: ${ok} saved on the server${failed ? `, ${failed} linked from Unsplash (download failed)` : ''}.`);
  return map;
}

function copyLogos() {
  fs.mkdirSync(UPLOADS, { recursive: true });
  const map = {};
  STORES.forEach((s) => {
    const file = `demo-logo-${s.key}.png`;
    fs.copyFileSync(path.join(LOGOS, `${s.key}.png`), path.join(UPLOADS, file));
    map[s.key] = `/uploads/${file}`;
  });
  return map;
}

function backup() {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const dest = `${DB_FILE}.backup-${stamp}-before-demo`;
  const raw = new Database(DB_FILE, { fileMustExist: true });
  return raw.backup(dest).then(() => { raw.close(); console.log(`Backup: ${dest}`); });
}

// Oman time (UTC+4): a random moment on `daysAgo`, between 9am and 11pm.
function momentOn(daysAgo) {
  const now = new Date();
  const base = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - daysAgo * 86400000;
  let t = base + (5 + rand() * 14) * 3600000; // 09:00-23:00 Oman = 05:00-19:00 UTC
  if (t > Date.now() - 600000) t = Date.now() - between(10, 300) * 60000;
  return new Date(t);
}
const dayKey = (daysAgo) => new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10);

// ---------------------------------------------------------------- add
async function add() {
  const loginsFile = argValue('--logins');
  await backup();
  const db = require('../src/db');
  await db.ready;
  const { all, get, run, transaction } = db;
  const { saveHome, loadHome } = require('../src/lib/homeBlocks');
  const { periodBounds, lineMoney } = require('../src/lib/payouts');
  const { getSetting, setSetting } = require('../src/lib/settings');
  const dbApi = { all, get, run };

  if (get("SELECT id FROM vendors WHERE id LIKE 'v-demo-%' LIMIT 1")) {
    console.log('Demo stores are already there. Run `remove` first to make them again.');
    return;
  }

  // Photos
  const wanted = new Set();
  STORES.forEach((s) => {
    wanted.add(`${s.cover}|c`);
    s.products.forEach((p) => { wanted.add(`${p.p}|p`); wanted.add(`${p.p}|z`); });
  });
  CATEGORIES.forEach((c) => wanted.add(`${c.photo}|q`));
  PROMOS.forEach((p) => wanted.add(`${p.photo}|s`));
  const BANNERS = {
    pairA: 'photo-1772474500365-c2c520545f44', pairB: 'photo-1764694187667-f28a05a52c0e',
    wide: 'photo-1777307224241-e0aa9dbea6f8', wide2: 'photo-1617137968427-85924c800a22',
  };
  [BANNERS.pairA, BANNERS.pairB].forEach((p) => wanted.add(`${p}|t`));
  [BANNERS.wide, BANNERS.wide2].forEach((p) => wanted.add(`${p}|w`));
  const photo = await fetchPhotos(wanted);
  const logo = copyLogos();

  // Passwords (bcrypt is slow, so before the transaction).
  const logins = [];
  for (const s of STORES) {
    const password = `${s.key[0].toUpperCase()}${s.key.slice(1)}-${between(1000, 9999)}-${crypto.randomBytes(3).toString('hex')}`;
    logins.push({ store: s, email: `${s.login}@${DOMAIN}`, password, hash: await bcrypt.hash(password, 10) });
  }
  const unusable = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10);

  const counts = { orders: 0, items: 0, reviews: 0, payouts: 0 };
  const appCounts = {};
  const created = (daysAgo) => new Date(Date.now() - daysAgo * 86400000).toISOString();

  transaction((exec) => {
    // Categories and store tags
    CATEGORIES.forEach((c, i) => exec(
      'INSERT OR IGNORE INTO categories (id, name, image_url, sort_order) VALUES (?, ?, ?, ?)',
      [c.id, c.name, photo[`${c.photo}|q`], 10 + i],
    ));
    const haveTags = all('SELECT LOWER(name) AS n FROM vendor_tags').map((r) => r.n);
    ['Abayas', 'Dresses', 'Beauty', 'Makeup', 'Skincare', 'Formal'].forEach((t, i) => {
      if (!haveTags.includes(t.toLowerCase())) {
        exec('INSERT INTO vendor_tags (id, name, sort_order) VALUES (?, ?, ?)', [`tag-demo-${t.toLowerCase()}`, t, 20 + i]);
      }
    });

    // Stores + logins
    STORES.forEach((s, i) => {
      exec(
        `INSERT INTO vendors (id, name, description, rating, tags, logo_url, cover_image_url, is_featured, featured_order,
            contact_number, phone, email, location_text, latitude, longitude, instagram, status, created_at, updated_at,
            commission_rate, offers_delivery, offers_pickup, delivery_fee, free_delivery_over, delivery_eta,
            pickup_address, pickup_hours, tax_enabled, can_delete_reviews)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, 0, 0)`,
        [s.id, s.name, s.description, s.rating, JSON.stringify(s.tags), logo[s.key], photo[`${s.cover}|c`],
          i < 5 ? 1 : 0, i, s.phone, s.phone, `${s.login}@${DOMAIN}`, s.location, s.lat, s.lng, s.instagram,
          created(DAYS + 10 - i), created(between(1, 20)), COMMISSION, s.pickup ? 1 : 0, s.deliveryFee, s.freeOver,
          s.eta, s.pickupAddress || null, s.pickupHours || null],
      );
    });
    logins.forEach((l) => exec(
      "INSERT INTO users (id, email, password_hash, role, vendor_id, created_at, name, phone, status) VALUES (?, ?, ?, 'vendor', ?, ?, ?, ?, 'active')",
      [uuid(), l.email, l.hash, l.store.id, created(DAYS + 10), l.store.name, l.store.phone],
    ));

    // Customers
    const customers = CUSTOMERS.map((name, i) => {
      const c = {
        id: uuid(), name, email: `${slug(name)}@${DOMAIN}`, phone: `+968 9${between(1000000, 9999999)}`,
        city: CITIES[i % CITIES.length], loyal: i < 12, joined: between(5, DAYS + 20),
      };
      exec(
        "INSERT OR IGNORE INTO users (id, email, password_hash, role, created_at, name, phone, status) VALUES (?, ?, ?, 'customer', ?, ?, ?, 'active')",
        [c.id, c.email, unusable, created(c.joined), c.name, c.phone],
      );
      return c;
    });

    // Products
    const products = [];
    STORES.forEach((s) => {
      s.products.forEach((p, i) => {
        const id = `p-demo-${s.key}-${i + 1}`;
        const age = i < 2 ? between(0, 6) : between(20, DAYS); // a few new arrivals in each store
        const row = {
          id, store: s, price: p.price, sizes: p.sizes, colors: p.colors, out: !!p.out, age,
          pop: (s.products.length - i) / s.products.length + rand() * 0.6, views: 0, carts: 0, likes: 0, shares: 0,
        };
        exec(
          `INSERT INTO products (id, vendor_id, name, description, price, sizes, colors, category_id, image_url, gallery,
              is_featured, stock_quantity, tags, sku, status, created_at, updated_at, allow_notes, sold_out,
              sold_out_sizes, show_stock, compare_at_price)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, '[]', ?, ?)`,
          [id, s.id, p.n, p.d, p.price, JSON.stringify(p.sizes), JSON.stringify(p.colors), s.category,
            photo[`${p.p}|p`], JSON.stringify([photo[`${p.p}|z`]]), i === 0 ? 1 : 0, p.stock,
            JSON.stringify(s.tags), `${s.key.toUpperCase()}-${String(i + 1).padStart(3, '0')}`,
            created(age), created(Math.min(age, between(0, 10))), p.notes ? 1 : 0, p.out ? 1 : 0,
            p.show ? 1 : 0, p.was || null],
        );
        products.push(row);
      });
    });
    const byStore = Object.fromEntries(STORES.map((s) => [s.id, products.filter((p) => p.store.id === s.id)]));
    const pickProduct = (storeId, daysAgo) => {
      const list = byStore[storeId].filter((p) => !p.out && p.age >= daysAgo);
      if (!list.length) return null;
      const total = list.reduce((a, p) => a + p.pop, 0);
      let r = rand() * total;
      for (const p of list) { r -= p.pop; if (r <= 0) return p; }
      return list[0];
    };

    // Orders, day by day (more lately: the shop is growing)
    const storeWeights = STORES.map((s) => s.weight);
    const weightSum = storeWeights.reduce((a, b) => a + b, 0);
    const pickStore = () => {
      let r = rand() * weightSum;
      for (let i = 0; i < STORES.length; i += 1) { r -= storeWeights[i]; if (r <= 0) return STORES[i]; }
      return STORES[0];
    };
    const delivered = [];
    for (let d = DAYS - 1; d >= 0; d -= 1) {
      const date = new Date(Date.now() - d * 86400000);
      const weekend = [4, 5].includes(date.getUTCDay()) ? 1.35 : 1; // Thursday, Friday
      const growth = 0.45 + 1.1 * ((DAYS - d) / DAYS);
      const n = poisson(9 * growth * weekend);
      for (let k = 0; k < n; k += 1) {
        const customer = chance(0.45) ? pick(customers.slice(0, 12)) : pick(customers);
        const stores = [pickStore()];
        if (chance(0.12)) {
          const other = pickStore();
          if (other.id !== stores[0].id) stores.push(other);
        }
        const when = momentOn(d);
        const lines = [];
        stores.forEach((s) => {
          const first = pickProduct(s.id, d);
          if (!first) return;
          const chosen = [first];
          if (chance(0.22)) {
            const second = pickProduct(s.id, d);
            if (second && second.id !== first.id) chosen.push(second);
          }
          chosen.forEach((p) => lines.push({ p, qty: chance(0.12) ? 2 : 1 }));
        });
        if (!lines.length) continue;

        // Status by age
        let status;
        if (d >= 6) status = chance(0.05) ? 'cancelled' : 'delivered';
        else if (d >= 3) status = pick(['shipped', 'delivered', 'delivered']);
        else if (d >= 1) status = pick(['processing', 'shipped', 'shipped']);
        else status = pick(['pending', 'processing']);

        const fulfillment = {};
        let shipping = 0;
        const shares = {};
        const subtotalBy = {};
        lines.forEach((l) => { subtotalBy[l.p.store.id] = (subtotalBy[l.p.store.id] || 0) + l.p.price * l.qty; });
        Object.keys(subtotalBy).forEach((vId) => {
          const s = STORES.find((x) => x.id === vId);
          const how = s.pickup && chance(0.25) ? 'pickup' : 'delivery';
          fulfillment[vId] = how;
          const fee = how === 'pickup' || (s.freeOver && subtotalBy[vId] >= s.freeOver) ? 0 : s.deliveryFee;
          shares[vId] = fee;
          shipping += fee;
        });
        const subtotal = Object.values(subtotalBy).reduce((a, b) => a + b, 0);
        const total = round3(subtotal + shipping);
        const id = uuid();
        const gift = chance(0.05);
        const address = `Villa ${between(1, 250)}, Way ${between(1000, 9999)}, ${customer.city}`;
        exec(
          `INSERT INTO orders (id, customer_email, customer_phone, shipping_address, total, payment_status, status, created_at,
              discount_amount, shipping_fee, tax_amount, shipping_option, user_id, paid_at, stock_restored, fulfillment,
              is_gift, gift_recipient_name, gift_recipient_phone, gift_sender_name, gift_message, gift_hide_prices, gift_lang)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, 'per_store', ?, ?, 0, ?, ?, ?, ?, ?, ?, 1, ?)`,
          [id, customer.email, customer.phone, address, total, status === 'cancelled' ? 'refunded' : 'paid', status,
            when.toISOString(), shipping, customer.id, when.toISOString(), JSON.stringify(fulfillment),
            gift ? 1 : 0, gift ? pick(CUSTOMERS).split(' ')[0] : null, gift ? `+968 9${between(1000000, 9999999)}` : null,
            gift ? customer.name.split(' ')[0] : null, gift ? 'Eid Mubarak! عيدكم مبارك' : null, gift ? 'ar' : null],
        );
        const firstLine = {};
        lines.forEach((l) => {
          const vId = l.p.store.id;
          const delivery = firstLine[vId] ? 0 : shares[vId];
          firstLine[vId] = true;
          exec(
            `INSERT INTO order_items (order_id, product_id, quantity, color, size, line_total, status, vendor_id,
                commission_rate, discount_share, delivery_share, tax_share, status_updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?)`,
            [id, l.p.id, l.qty, l.p.colors[0] || null, l.p.sizes.length ? pick(l.p.sizes) : null,
              round3(l.p.price * l.qty), status, vId, COMMISSION, delivery,
              new Date(Math.min(Date.now(), when.getTime() + 86400000 * Math.min(d, 3))).toISOString()],
          );
          counts.items += 1;
          l.p.carts += 1;
        });
        // Order timeline
        const steps = { pending: ['pending'], processing: ['pending', 'processing'], shipped: ['pending', 'processing', 'shipped'],
          delivered: ['pending', 'processing', 'shipped', 'delivered'], cancelled: ['pending', 'cancelled'] }[status];
        Object.keys(subtotalBy).forEach((vId) => steps.forEach((st, j) => exec(
          "INSERT INTO order_status_history (order_id, vendor_id, status, note, by_role, created_at) VALUES (?, ?, ?, NULL, ?, ?)",
          [id, vId, st, j === 0 ? 'customer' : 'vendor', new Date(Math.min(Date.now(), when.getTime() + j * 20 * 3600000)).toISOString()],
        )));
        if (status === 'delivered') delivered.push({ when, customer, lines });
        counts.orders += 1;
      }
    }

    // Reviews from about a quarter of delivered orders
    delivered.forEach((o) => {
      if (!chance(0.27)) return;
      const l = pick(o.lines);
      const [rating, comment] = pick(REVIEWS);
      counts.reviews += 1;
      exec(
        'INSERT INTO reviews (id, product_id, user_id, user_name, rating, comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [`demo-rev-${counts.reviews}`, l.p.id, o.customer.id, o.customer.name, rating, comment,
          new Date(Math.min(Date.now() - 3600000, o.when.getTime() + between(3, 7) * 86400000)).toISOString()],
      );
    });
    STORES.forEach((s) => {
      const r = get(`SELECT AVG(r.rating) AS avg FROM reviews r JOIN products p ON p.id = r.product_id WHERE p.vendor_id = ?`, [s.id]);
      if (r && r.avg) exec('UPDATE vendors SET rating = ? WHERE id = ?', [Math.round(r.avg * 10) / 10, s.id]);
    });

    // Visits: app opens, store visits, product views, add to cart, likes, shares
    const bump = (day, type, eid, action, n) => {
      if (n <= 0) return;
      exec(
        `INSERT INTO analytics_daily (day, entity_type, entity_id, action, count) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(day, entity_type, entity_id, action) DO UPDATE SET count = count + excluded.count`,
        [day, type, eid, action, n],
      );
    };
    const vendorTotals = {};
    for (let d = DAYS - 1; d >= 0; d -= 1) {
      const day = dayKey(d);
      const date = new Date(Date.now() - d * 86400000);
      const weekend = [4, 5].includes(date.getUTCDay()) ? 1.3 : 1;
      const growth = 0.45 + 1.1 * ((DAYS - d) / DAYS);
      const part = d === 0 ? Math.max(0.15, (new Date().getUTCHours() + 4) / 24) : 1;
      const visitors = Math.round(260 * growth * weekend * (0.85 + rand() * 0.3) * part);
      const opens = Math.round(visitors * (1.6 + rand() * 0.5));
      bump(day, 'app', 'app', 'visitors', visitors);
      bump(day, 'app', 'app', 'opens', opens);
      appCounts[day] = { visitors, opens };
      STORES.forEach((s) => {
        const visits = Math.round(visitors * 0.09 * s.weight * (0.7 + rand() * 0.6));
        bump(day, 'vendors', s.id, 'clicks', visits);
        bump(day, 'vendors', s.id, 'views', Math.round(visits * 1.4));
        const shares = chance(0.3) ? between(1, 3) : 0;
        bump(day, 'vendors', s.id, 'shares', shares);
        vendorTotals[s.id] = vendorTotals[s.id] || { clicks: 0, views: 0, shares: 0 };
        vendorTotals[s.id].clicks += visits;
        vendorTotals[s.id].views += Math.round(visits * 1.4);
        vendorTotals[s.id].shares += shares;
        byStore[s.id].forEach((p) => {
          if (p.age < d) return;
          const views = Math.round(visits * 0.35 * p.pop * (0.6 + rand() * 0.8));
          const likes = chance(0.35) ? between(0, 3) : 0;
          const shares2 = chance(0.12) ? 1 : 0;
          const carts = Math.round(views * 0.06);
          bump(day, 'products', p.id, 'clicks', views);
          bump(day, 'products', p.id, 'views', views);
          bump(day, 'products', p.id, 'carts', carts);
          bump(day, 'products', p.id, 'likes', likes);
          bump(day, 'products', p.id, 'shares', shares2);
          p.views += views; p.carts += carts; p.likes += likes; p.shares += shares2;
        });
      });
    }
    products.forEach((p) => exec(
      'UPDATE products SET views = ?, clicks = ?, carts = ?, likes = ?, shares = ? WHERE id = ?',
      [p.views, p.views, p.carts, p.likes, p.shares, p.id],
    ));
    Object.entries(vendorTotals).forEach(([id, t]) => exec(
      'UPDATE vendors SET clicks = ?, views = ?, shares = ? WHERE id = ?', [t.clicks, t.views, t.shares, id],
    ));

    // Weekly store payments: weeks that ended more than a week ago are paid.
    const thisWeek = periodBounds('week');
    STORES.forEach((s) => {
      let bounds = periodBounds('week', thisWeek.previous);
      bounds = periodBounds('week', bounds.previous); // skip last week: still to pay
      for (let w = 0; w < 14; w += 1) {
        const lines = all(
          `SELECT oi.* FROM order_items oi JOIN orders o ON o.id = oi.order_id
            WHERE oi.vendor_id = ? AND o.payment_status = 'paid' AND COALESCE(oi.status, '') NOT IN ('cancelled', 'refunded')
              AND COALESCE(o.paid_at, o.created_at) >= ? AND COALESCE(o.paid_at, o.created_at) < ?`,
          [s.id, bounds.from, bounds.to],
        );
        if (lines.length) {
          const sum = lines.reduce((acc, l) => {
            const m = lineMoney(l, COMMISSION);
            acc.sales += m.sales; acc.commission += m.commission; acc.net += m.net; acc.items += Number(l.quantity) || 0;
            return acc;
          }, { sales: 0, commission: 0, net: 0, items: 0 });
          const id = `demo-pay-${s.key}-${bounds.start}`;
          const paidAt = new Date(new Date(`${bounds.end}T08:00:00Z`).getTime() + 2 * 86400000).toISOString();
          exec(
            `INSERT INTO payouts (id, vendor_id, amount, status, created_at, paid_at, period_type, period_start, period_end,
                sales, commission, items_count, reference, note)
             VALUES (?, ?, ?, 'paid', ?, ?, 'week', ?, ?, ?, ?, ?, ?, 'Bank transfer')`,
            [id, s.id, round3(sum.net), paidAt, paidAt, bounds.start, bounds.end, round3(sum.sales), round3(sum.commission),
              sum.items, `TRF-${between(100000, 999999)}`],
          );
          lines.forEach((l) => exec('UPDATE order_items SET payout_id = ? WHERE id = ?', [id, l.id]));
          counts.payouts += 1;
        }
        bounds = periodBounds('week', bounds.previous);
      }
    });

    // Ad banners (the home page slider shows them)
    PROMOS.forEach((p, i) => {
      const store = STORES.find((s) => `store:${s.id}` === p.link);
      exec(
        `INSERT INTO promos (id, title, subtitle, image_url, cta, link, sort_order, active, location, priority, vendor_id,
            pricing_model, rate, budget, impressions, clicks, title_ar, subtitle_ar, cta_ar)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'home', ?, ?, 'flat', 0, 0, ?, ?, ?, ?, ?)`,
        [p.id, p.title, p.subtitle, photo[`${p.photo}|s`], p.cta, p.link, i, 10 - i, store ? store.id : null,
          between(8000, 20000), between(300, 900), p.titleAr, p.subtitleAr, p.ctaAr],
      );
    });
  });

  // Home page layout (keeps the old one to put back on `remove`)
  const before = getSetting(dbApi, 'home_blocks', null);
  setSetting(dbApi, 'demo_prev_home_blocks', before == null ? '__none__' : before);
  setSetting(dbApi, 'demo_app_counts', JSON.stringify(appCounts));
  const prev = loadHome(dbApi);
  const banner = (key, size, link, titleEn, titleAr) => ({ imageUrl: photo[`${key}|${size}`], link, titleEn, titleAr });
  saveHome(dbApi, {
    options: prev.options,
    blocks: [
      { id: 'hb-demo-slider', type: 'banner_slider', banners: [] },
      { id: 'hb-demo-stores', type: 'stores', rows: 2, titleEn: 'Most popular stores', titleAr: 'المتاجر الأكثر شهرة', vendorIds: STORES.map((s) => s.id) },
      { id: 'hb-demo-cats', type: 'categories', titleEn: 'Shop by category', titleAr: 'تسوق حسب الفئة' },
      { id: 'hb-demo-trending', type: 'product_row', source: 'trending', titleEn: 'Trending now', titleAr: 'الأكثر رواجاً' },
      { id: 'hb-demo-pair', type: 'banner_pair', banners: [
        banner(BANNERS.pairA, 't', 'store:v-demo-noor', 'Abayas', 'عبايات'),
        banner(BANNERS.pairB, 't', 'store:v-demo-glow', 'Beauty', 'جمال'),
      ] },
      { id: 'hb-demo-best', type: 'product_row', source: 'best_selling', titleEn: 'Best sellers', titleAr: 'الأكثر مبيعاً' },
      { id: 'hb-demo-abayas', type: 'product_row', source: 'store', vendorId: 'v-demo-layali', titleEn: 'Layali Couture', titleAr: 'ليالي كوتور' },
      { id: 'hb-demo-wide', type: 'banner_full', banners: [banner(BANNERS.wide, 'w', 'store:v-demo-rose', 'Dresses', 'فساتين')] },
      { id: 'hb-demo-sale', type: 'product_grid', source: 'on_sale', titleEn: 'On sale', titleAr: 'تخفيضات' },
      { id: 'hb-demo-new', type: 'product_row', source: 'newest', titleEn: 'New arrivals', titleAr: 'وصل حديثاً' },
      { id: 'hb-demo-men', type: 'banner_full', banners: [banner(BANNERS.wide2, 'w', 'store:v-demo-gentry', 'For him', 'للرجال')] },
      { id: 'hb-demo-liked', type: 'product_grid', source: 'most_liked', titleEn: 'Most liked', titleAr: 'الأكثر إعجاباً' },
    ],
  });

  // Store Home designs for 4 demo stores (server 1.29.0)
  applyPages(db);

  // Logins file (never printed)
  if (loginsFile) {
    const text = [
      '',
      `# Demo store logins, added ${new Date().toISOString()} (store dashboard: https://dash.lavishlook.app)`,
      ...logins.map((l) => `${l.store.name.padEnd(18)} ${l.email.padEnd(30)} ${l.password}`),
      '',
    ].join('\n');
    fs.appendFileSync(loginsFile, text, { mode: 0o600 });
    fs.chmodSync(loginsFile, 0o600);
    console.log(`Store logins added to ${loginsFile}.`);
  } else {
    console.log('No --logins file given: the store passwords were not saved anywhere. Run `remove` and add again with --logins.');
  }
  console.log(`Added ${STORES.length} stores, ${STORES.reduce((a, s) => a + s.products.length, 0)} products, ${CUSTOMERS.length} customers, `
    + `${counts.orders} orders (${counts.items} items), ${counts.reviews} reviews, ${counts.payouts} paid weekly payments, `
    + `${DAYS} days of visits, ${PROMOS.length} banners and the home page layout.`);
}

// ---------------------------------------------------------------- remove
async function remove() {
  await backup();
  const db = require('../src/db');
  await db.ready;
  const { get, transaction } = db;
  const { getSetting, setSetting } = require('../src/lib/settings');
  const dbApi = { get, all: db.all, run: db.run };
  const demoUsers = `SELECT id FROM users WHERE email LIKE '%@${DOMAIN}'`;
  const demoOrders = `SELECT id FROM orders WHERE customer_email LIKE '%@${DOMAIN}' OR user_id IN (${demoUsers})`;
  let removed = {};
  transaction((exec) => {
    removed = {
      history: exec(`DELETE FROM order_status_history WHERE order_id IN (${demoOrders})`),
      items: exec(`DELETE FROM order_items WHERE order_id IN (${demoOrders}) OR product_id LIKE 'p-demo-%' OR vendor_id LIKE 'v-demo-%'`),
      orders: exec(`DELETE FROM orders WHERE id IN (${demoOrders})`),
      reviews: exec(`DELETE FROM reviews WHERE id LIKE 'demo-rev-%' OR product_id LIKE 'p-demo-%' OR user_id IN (${demoUsers})`),
      payouts: exec("DELETE FROM payouts WHERE id LIKE 'demo-pay-%' OR vendor_id LIKE 'v-demo-%'"),
      notifications: exec(`DELETE FROM notifications WHERE vendor_id LIKE 'v-demo-%' OR user_id IN (${demoUsers})`),
      addresses: exec(`DELETE FROM addresses WHERE user_id IN (${demoUsers})`),
      products: exec("DELETE FROM products WHERE id LIKE 'p-demo-%' OR vendor_id LIKE 'v-demo-%'"),
      users: exec(`DELETE FROM users WHERE email LIKE '%@${DOMAIN}'`),
      stores: exec("DELETE FROM vendors WHERE id LIKE 'v-demo-%'"),
      categories: exec("DELETE FROM categories WHERE id LIKE 'cat-demo-%'"),
      tags: exec("DELETE FROM vendor_tags WHERE id LIKE 'tag-demo-%'"),
      banners: exec("DELETE FROM promos WHERE id LIKE 'promo-demo-%'"),
      visits: exec("DELETE FROM analytics_daily WHERE entity_id LIKE 'p-demo-%' OR entity_id LIKE 'v-demo-%'"),
    };
    let appCounts = {};
    try { appCounts = JSON.parse(getSetting(dbApi, 'demo_app_counts', '{}')); } catch (e) { appCounts = {}; }
    Object.entries(appCounts).forEach(([day, c]) => ['visitors', 'opens'].forEach((a) => exec(
      "UPDATE analytics_daily SET count = MAX(0, count - ?) WHERE day = ? AND entity_type = 'app' AND entity_id = 'app' AND action = ?",
      [c[a] || 0, day, a],
    )));
    exec("DELETE FROM analytics_daily WHERE entity_type = 'app' AND count <= 0");
    const prevHome = getSetting(dbApi, 'demo_prev_home_blocks', null);
    if (prevHome === '__none__') exec("DELETE FROM app_settings WHERE key = 'home_blocks'");
    else if (prevHome != null) setSetting(dbApi, 'home_blocks', prevHome);
    exec("DELETE FROM app_settings WHERE key IN ('demo_prev_home_blocks', 'demo_app_counts')");
  });
  let files = 0;
  if (fs.existsSync(UPLOADS)) {
    fs.readdirSync(UPLOADS).filter((f) => f.startsWith('demo-')).forEach((f) => { fs.unlinkSync(path.join(UPLOADS, f)); files += 1; });
  }
  console.log('Removed:', JSON.stringify({ ...removed, photos: files }));
}

// ---------------------------------------------------------------- status
async function status() {
  const db = require('../src/db');
  await db.ready;
  const n = (sql) => db.get(sql).n;
  console.log(JSON.stringify({
    stores: n("SELECT COUNT(*) AS n FROM vendors WHERE id LIKE 'v-demo-%'"),
    products: n("SELECT COUNT(*) AS n FROM products WHERE id LIKE 'p-demo-%'"),
    accounts: n(`SELECT COUNT(*) AS n FROM users WHERE email LIKE '%@${DOMAIN}'`),
    orders: n(`SELECT COUNT(*) AS n FROM orders WHERE customer_email LIKE '%@${DOMAIN}'`),
    payouts: n("SELECT COUNT(*) AS n FROM payouts WHERE id LIKE 'demo-pay-%'"),
  }));
}

// ---------------------------------------------------------------- arabic
// Server 1.17.0: gives the demo banners added before 1.17.0 their Arabic text.
// Only fills empty fields, so the admin's own Arabic text is kept.
async function arabic() {
  const db = require('../src/db');
  await db.ready;
  let changed = 0;
  PROMOS.forEach((p) => {
    const row = db.get('SELECT id FROM promos WHERE id = ?', [p.id]);
    if (!row) return;
    db.run(
      `UPDATE promos SET title_ar = COALESCE(NULLIF(title_ar, ''), ?), subtitle_ar = COALESCE(NULLIF(subtitle_ar, ''), ?),
         cta_ar = COALESCE(NULLIF(cta_ar, ''), ?) WHERE id = ?`,
      [p.titleAr, p.subtitleAr, p.ctaAr, p.id],
    );
    changed += 1;
  });
  console.log(`Arabic text checked on ${changed} demo banners.`);
}

// ---------------------------------------------------------------- pages
// Server 1.29.0: store Home page designs (1.28.0 features) for 4 demo stores:
// banners (1, 2 side by side, 3 together, full or in the middle), photo walls
// (2 or 3 per row) and product blocks, so the app shows the Home / Collection
// tabs. Only v-demo-* stores are touched. `pages off` turns them off again
// (the designs stay saved). Banner pictures are the stores' own product photos.
const PAGE_DESIGNS = {
  // Classic: wide banner, new products, a photo wall, 2 banners, best sellers.
  'v-demo-noor': (b) => [
    b.banners('one', [0], { titleEn: 'The Eid edit', titleAr: 'تشكيلة العيد', ctaEn: 'Shop now', ctaAr: 'تسوقي الآن' }),
    b.products('products_grid', 'newest', 4, 'New this week', 'جديد هذا الأسبوع'),
    b.wall(3, 6, 'Our looks', 'إطلالاتنا'),
    b.banners('two', [1, 2], { titleEn: 'Black', titleAr: 'أسود' }, {}, { titleEn: 'Colours', titleAr: 'ألوان' }),
    b.products('products_tall', 'best_selling', 2, 'Best sellers', 'الأكثر مبيعاً'),
  ],
  // Editorial: 3 banners together, a signature piece, a 2-per-row wall.
  'v-demo-layali': (b) => [
    b.banners('three', [0, 1, 2], { titleEn: 'Couture', titleAr: 'كوتور' }, { align: 'right' }),
    b.products('products_tall', 'most_liked', 1, 'Signature piece', 'القطعة المميزة'),
    b.wall(2, 4, 'In the studio', 'من الاستوديو'),
    b.products('products_grid', 'newest', 4, 'New in', 'وصل حديثاً'),
  ],
  // Instagram: photo walls first, one banner in the middle.
  'v-demo-rose': (b) => [
    b.wall(3, 6, '', ''),
    b.banners('one', [3], { titleEn: 'Linen days', titleAr: 'أيام الكتان' }, { width: 'inset' }),
    b.wall(2, 4, 'Summer dresses', 'فساتين الصيف'),
  ],
  // Offers: 2 banners, offers, a banner in the middle, a wall.
  'v-demo-glow': (b) => [
    b.banners('two', [0, 1], { titleEn: 'Lips', titleAr: 'شفاه' }, {}, { titleEn: 'Eyes', titleAr: 'عيون' }),
    b.products('products_grid', 'on_sale', 4, 'Offers', 'عروض'),
    b.banners('one', [2], { titleEn: 'Glow kit', titleAr: 'مجموعة التوهج', ctaEn: 'See it', ctaAr: 'شاهديها' }, { width: 'inset' }),
    b.wall(3, 6, 'Most loved', 'الأكثر حباً'),
    b.products('products_grid', 'newest', 4, 'New in', 'وصل حديثاً'),
  ],
};

async function pages() {
  const off = process.argv[3] === 'off';
  await backup();
  const db = require('../src/db');
  await db.ready;
  applyPages(db, off);
}

function applyPages(db, off = false) {
  const { saveLayout } = require('../src/lib/storePage');
  let done = 0;
  Object.entries(PAGE_DESIGNS).forEach(([vendorId, design]) => {
    if (!db.get('SELECT id FROM vendors WHERE id = ?', [vendorId])) return;
    if (off) {
      db.run('UPDATE vendors SET page_builder_enabled = 0 WHERE id = ?', [vendorId]);
      done += 1;
      return;
    }
    const products = db.all("SELECT id, image_url FROM products WHERE vendor_id = ? AND id LIKE 'p-demo-%' ORDER BY id", [vendorId]);
    if (!products.length) return;
    let n = 0;
    const id = () => `sp-demo-${vendorId.slice(7)}-${(n += 1)}`;
    const banner = (i, words = {}) => {
      const p = products[i % products.length];
      return {
        imageUrl: p.image_url, link: `product:${p.id}`,
        titleEn: '', titleAr: '', subtitleEn: '', subtitleAr: '', ctaEn: '', ctaAr: '',
        ...words,
      };
    };
    const b = {
      // banners(layout, product indexes, words on the 1st, { align, width }, words on the 2nd, 3rd)
      banners: (layout, idx, words, opts = {}, ...more) => ({
        id: id(), type: 'banners', layout, align: opts.align || 'left', width: opts.width || 'full', titleEn: '', titleAr: '',
        banners: idx.map((i, k) => banner(i, k === 0 ? words : more[k - 1] || {})),
      }),
      products: (type, source, limit, titleEn, titleAr) => ({ id: id(), type, source, limit, titleEn, titleAr }),
      wall: (columns, limit, titleEn, titleAr) => ({ id: id(), type: 'photo_wall', columns, source: 'newest', limit, titleEn, titleAr }),
    };
    db.run('UPDATE vendors SET page_builder_enabled = 1 WHERE id = ?', [vendorId]);
    saveLayout(db, vendorId, { blocks: design(b) });
    done += 1;
  });
  console.log(off ? `Store Home turned off for ${done} demo stores.` : `Store Home designs added for ${done} demo stores: ${Object.keys(PAGE_DESIGNS).join(', ')}.`);
}

const cmd = process.argv[2];
const actions = { add, remove, status, arabic, pages };
if (!actions[cmd]) {
  console.log('Usage: node scripts/seed-live-demo.js add [--logins FILE] | remove | status | arabic | pages [off]');
  process.exit(1);
}
actions[cmd]().catch((err) => { console.error(err.stack || err.message); process.exit(1); });
