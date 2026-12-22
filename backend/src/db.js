const path = require('path');
const Database = require('better-sqlite3');

// DB_PATH lets tests (and alternative deployments) point at another file.
// Default is unchanged: backend/data.sqlite.
const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data.sqlite');

// Disk-backed SQLite via better-sqlite3: synchronous, real transactions, WAL
// concurrency, and no full-file rewrite per statement (unlike the previous
// sql.js in-memory engine that serialized the whole DB on every write).
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Back-compat shim so the parameter-less DDL/seed calls in this file keep
// working with `db.run('<sql>')`.
db.run = (sql) => db.exec(sql);

// Schema init runs synchronously at module load (the helper function
// declarations below are hoisted, so they're callable here).
{
  db.run(`
    CREATE TABLE IF NOT EXISTS vendors (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      rating REAL DEFAULT 0,
      tags TEXT DEFAULT '',
      logo_url TEXT
    );
  `);
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin','vendor','customer')),
      vendor_id TEXT,
      created_at TEXT NOT NULL
    );
  `);
  db.run(`
    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      vendor_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      price REAL NOT NULL,
      sizes TEXT,
      colors TEXT,
      category_id TEXT,
      image_url TEXT,
      gallery TEXT,
      is_featured INTEGER DEFAULT 0,
      FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE
    );
  `);
  db.run(`
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      customer_email TEXT,
      customer_phone TEXT,
      shipping_address TEXT,
      total REAL NOT NULL,
      payment_status TEXT,
      status TEXT DEFAULT 'pending',
      session_id TEXT,
      created_at TEXT NOT NULL
    );
  `);
  db.run(`
    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      color TEXT,
      size TEXT,
      line_total REAL NOT NULL,
      status TEXT DEFAULT 'pending',
      vendor_id TEXT NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      image_url TEXT,
      sort_order INTEGER DEFAULT 0
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS promos (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      subtitle TEXT,
      image_url TEXT,
      cta TEXT,
      link TEXT,
      sort_order INTEGER DEFAULT 0,
      active INTEGER DEFAULT 1
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS featured_blocks (
      id TEXT PRIMARY KEY,
      title TEXT,
      type TEXT NOT NULL,
      items TEXT,
      sort_order INTEGER DEFAULT 0,
      active INTEGER DEFAULT 1
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS payouts (
      id TEXT PRIMARY KEY,
      vendor_id TEXT NOT NULL,
      amount REAL NOT NULL,
      status TEXT DEFAULT 'pending',
      created_at TEXT NOT NULL,
      paid_at TEXT,
      FOREIGN KEY (vendor_id) REFERENCES vendors(id)
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS reviews (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT,
      rating INTEGER NOT NULL,
      comment TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );
  `);
  db.run(`
    CREATE TABLE IF NOT EXISTS coupons (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      discount_type TEXT NOT NULL,
      discount_value REAL NOT NULL,
      min_purchase REAL DEFAULT 0,
      active INTEGER DEFAULT 1,
      expiry_date TEXT,
      vendor_id TEXT
    );
  `);
  db.run(`
    CREATE TABLE IF NOT EXISTS addresses (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      label TEXT NOT NULL,
      details TEXT NOT NULL,
      phone TEXT NOT NULL,
      city TEXT NOT NULL,
      is_default INTEGER DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS vendor_tags (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      sort_order INTEGER DEFAULT 0
    );
  `);

  // Generic key/value store for app-wide settings (e.g. home page toggles)
  db.run(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );
  `);

  // Daily activity counters (app opens, unique visitors, store visits,
  // product views...) so the admin dashboard can chart traffic over time.
  db.run(`
    CREATE TABLE IF NOT EXISTS analytics_daily (
      day TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      action TEXT NOT NULL,
      count INTEGER DEFAULT 0,
      PRIMARY KEY (day, entity_type, entity_id, action)
    );
  `);

  // --- 1.7.0: notifications (dashboard bell, app inbox, phone push) ---
  // audience: 'customer' (user_id), 'vendor' (vendor_id) or 'admin' (shared).
  // dedupe_key stops the same alert (e.g. a weekly payout reminder) twice.
  db.run(`
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      audience TEXT NOT NULL,
      user_id TEXT,
      vendor_id TEXT,
      type TEXT NOT NULL,
      title_en TEXT NOT NULL,
      title_ar TEXT,
      body_en TEXT,
      body_ar TEXT,
      data TEXT,
      dedupe_key TEXT UNIQUE,
      read_at TEXT,
      created_at TEXT NOT NULL
    );
  `);
  // Phone push tokens (Firebase Cloud Messaging) per signed-in app user.
  db.run(`
    CREATE TABLE IF NOT EXISTS device_tokens (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      platform TEXT,
      lang TEXT,
      updated_at TEXT NOT NULL
    );
  `);
  // WhatsApp messages sent to customers (1.18.0): each one once, with Meta's answer.
  db.run(`
    CREATE TABLE IF NOT EXISTS whatsapp_messages (
      id TEXT PRIMARY KEY,
      dedupe_key TEXT UNIQUE,
      order_id TEXT,
      to_phone TEXT NOT NULL,
      template TEXT NOT NULL,
      lang TEXT,
      status TEXT NOT NULL,
      error TEXT,
      meta_id TEXT,
      created_at TEXT NOT NULL
    );
  `);
  // Every order step a store (or admin) sets, with its optional note.
  db.run(`
    CREATE TABLE IF NOT EXISTS order_status_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT NOT NULL,
      vendor_id TEXT,
      status TEXT NOT NULL,
      note TEXT,
      by_role TEXT,
      created_at TEXT NOT NULL
    );
  `);

  // --- 1.21.0: customers follow stores (bell = phone alert for new products) ---
  db.run(`
    CREATE TABLE IF NOT EXISTS store_follows (
      user_id TEXT NOT NULL,
      vendor_id TEXT NOT NULL,
      alerts INTEGER DEFAULT 1,
      created_at TEXT NOT NULL,
      seen_at TEXT,
      PRIMARY KEY (user_id, vendor_id)
    );
  `);

  // --- 1.34.0: delivery tracking with a driver link ---
  // One shipment per store per order (its parcel). `token` is the driver's
  // secret link; stopping or renewing the link changes it.
  db.run(`
    CREATE TABLE IF NOT EXISTS shipments (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      vendor_id TEXT NOT NULL,
      token TEXT UNIQUE,
      status TEXT NOT NULL DEFAULT 'ready',
      company_id TEXT,
      company_name TEXT,
      driver_name TEXT,
      driver_phone TEXT,
      eta_from TEXT,
      eta_to TEXT,
      fail_reason TEXT,
      customer_note TEXT,
      live_on INTEGER DEFAULT 0,
      last_lat REAL,
      last_lng REAL,
      last_at TEXT,
      photos TEXT,
      received_by TEXT,
      need_code INTEGER DEFAULT 0,
      code TEXT,
      code_tries INTEGER DEFAULT 0,
      code_locked_until TEXT,
      picked_up_at TEXT,
      delivered_at TEXT,
      ends_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  db.run(`
    CREATE TABLE IF NOT EXISTS shipment_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shipment_id TEXT NOT NULL,
      status TEXT NOT NULL,
      note TEXT,
      by_role TEXT,
      by_name TEXT,
      created_at TEXT NOT NULL
    );
  `);
  // Delivery companies: a store's own (vendor_id set) or shared by the admin
  // with every store (vendor_id NULL).
  db.run(`
    CREATE TABLE IF NOT EXISTS delivery_companies (
      id TEXT PRIMARY KEY,
      vendor_id TEXT,
      name TEXT NOT NULL,
      phone TEXT,
      whatsapp TEXT,
      created_at TEXT NOT NULL
    );
  `);

  ensureColumns();
  require('./lib/plans').migrateOldSwitches({ get, run, all });
  require('./lib/plans').migrateTwoPlans({ get, run, all });
  fillArabicNames();
  ensureIndexes();
  seedIfNeeded();
  normalizeMedia();
}

// Additive indexes only. The SKU index is partial (sku IS NOT NULL) so existing
// products without a SKU are unaffected; uniqueness is per vendor.
function ensureIndexes() {
  const statements = [
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_products_vendor_sku ON products(vendor_id, sku) WHERE sku IS NOT NULL',
    'CREATE INDEX IF NOT EXISTS idx_products_vendor ON products(vendor_id)',
    'CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id)',
    'CREATE INDEX IF NOT EXISTS idx_order_items_vendor ON order_items(vendor_id)',
    'CREATE INDEX IF NOT EXISTS idx_orders_customer_email ON orders(customer_email)',
    'CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id)',
    'CREATE INDEX IF NOT EXISTS idx_reviews_product ON reviews(product_id)',
    'CREATE INDEX IF NOT EXISTS idx_store_follows_vendor ON store_follows(vendor_id)',
    'CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(audience, user_id, created_at)',
    'CREATE INDEX IF NOT EXISTS idx_notifications_vendor ON notifications(audience, vendor_id, created_at)',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_gift_token ON orders(gift_token) WHERE gift_token IS NOT NULL',
    'CREATE INDEX IF NOT EXISTS idx_orders_gift_phone ON orders(gift_recipient_phone) WHERE is_gift = 1',
    'CREATE INDEX IF NOT EXISTS idx_device_tokens_user ON device_tokens(user_id)',
    'CREATE INDEX IF NOT EXISTS idx_status_history_order ON order_status_history(order_id)',
    'CREATE INDEX IF NOT EXISTS idx_shipments_order ON shipments(order_id)',
    'CREATE INDEX IF NOT EXISTS idx_shipments_vendor ON shipments(vendor_id, status)',
    'CREATE INDEX IF NOT EXISTS idx_shipment_events_shipment ON shipment_events(shipment_id)',
    'CREATE INDEX IF NOT EXISTS idx_delivery_companies_vendor ON delivery_companies(vendor_id)',
  ];
  statements.forEach((sql) => {
    try {
      db.exec(sql);
    } catch (e) {
      console.error('Index creation failed (continuing):', sql, e.message);
    }
  });
}

// One-time cleanup: rewrite stored media URLs that point at our own upload host
// (any absolute URL whose path contains "/uploads/") down to a relative path,
// so they resolve against whatever host currently serves the API instead of a
// stale hardcoded origin. External URLs (e.g. Unsplash) are left untouched.
function normalizeMedia() {
  const done = get("SELECT value FROM app_settings WHERE key = 'media_normalized'");
  if (done && done.value === '1') return;

  const toRel = (v) => {
    if (!v) return v;
    try {
      const u = new URL(v);
      return u.pathname.includes('/uploads/') ? u.pathname + u.search : v;
    } catch (e) {
      return v; // already relative / not a URL
    }
  };

  all('SELECT id, image_url, gallery FROM products').forEach((p) => {
    let gallery = p.gallery;
    try {
      gallery = JSON.stringify((p.gallery ? JSON.parse(p.gallery) : []).map(toRel));
    } catch (e) {
      /* leave as-is */
    }
    run('UPDATE products SET image_url = ?, gallery = ? WHERE id = ?', [toRel(p.image_url), gallery, p.id]);
  });
  all('SELECT id, logo_url, cover_image_url FROM vendors').forEach((v) => {
    run('UPDATE vendors SET logo_url = ?, cover_image_url = ? WHERE id = ?', [toRel(v.logo_url), toRel(v.cover_image_url), v.id]);
  });
  all('SELECT id, image_url FROM categories').forEach((c) => {
    run('UPDATE categories SET image_url = ? WHERE id = ?', [toRel(c.image_url), c.id]);
  });
  all('SELECT id, image_url FROM promos').forEach((c) => {
    run('UPDATE promos SET image_url = ? WHERE id = ?', [toRel(c.image_url), c.id]);
  });

  run(
    "INSERT INTO app_settings (key, value) VALUES ('media_normalized', '1') ON CONFLICT(key) DO UPDATE SET value = '1'",
  );
  console.log('Normalized stored media URLs to relative paths.');
}

// 1.17.0, once: categories and store tags that have no Arabic name yet get the
// Arabic for common names (Abayas -> عبايات). The admin can change them in the
// dashboard. Names we don't know stay empty.
function fillArabicNames() {
  const done = get("SELECT value FROM app_settings WHERE key = 'arabic_names_filled'");
  if (done && done.value === '1') return;
  const { arabicFor } = require('./lib/arabicNames');
  ['categories', 'vendor_tags'].forEach((table) => {
    all(`SELECT id, name FROM ${table} WHERE name_ar IS NULL OR name_ar = ''`).forEach((row) => {
      const ar = arabicFor(row.name);
      if (ar) run(`UPDATE ${table} SET name_ar = ? WHERE id = ?`, [ar, row.id]);
    });
  });
  run(
    "INSERT INTO app_settings (key, value) VALUES ('arabic_names_filled', '1') ON CONFLICT(key) DO UPDATE SET value = '1'",
  );
}

// Resolved immediately — kept so `await db.ready` in index.js still works.
const ready = Promise.resolve();

// better-sqlite3 writes straight to disk, so explicit persistence is a no-op.
function persist() {}

// Demo data is opt-in (SEED_DEMO_DATA=1) so a fresh production database never
// shows fake stores, products or coupons. Existing databases are never touched.
function seedIfNeeded() {
  if (process.env.SEED_DEMO_DATA !== '1') return;
  const existing = get('SELECT COUNT(*) as count FROM vendors');
  if (existing && existing.count > 0) return;

  const vendors = [
    {
      id: 'v-atelier',
      name: 'DEMO · Atelier Nova',
      description: 'Minimal silhouettes with bold cuts.',
      rating: 4.7,
      tags: JSON.stringify(['Womenswear', 'Evening']),
    },
    {
      id: 'v-street',
      name: 'DEMO · Street Thread',
      description: 'Casual streetwear staples.',
      rating: 4.5,
      tags: JSON.stringify(['Unisex', 'Streetwear']),
    },
    {
      id: 'v-tailor',
      name: 'DEMO · Tailor & Co.',
      description: 'Tailored essentials for every day.',
      rating: 4.8,
      tags: JSON.stringify(['Menswear', 'Formal']),
    },
  ];
  const products = [
    {
      id: 'p-slipdress',
      vendor_id: 'v-atelier',
      name: 'Silk Slip Dress',
      description: 'Bias-cut midi with adjustable straps.',
      price: 89,
      sizes: JSON.stringify(['XS', 'S', 'M', 'L']),
      colors: JSON.stringify(['Ivory', 'Onyx']),
    },
    {
      id: 'p-denim',
      vendor_id: 'v-street',
      name: 'Relaxed Indigo Denim',
      description: 'Mid-rise denim with a soft wash.',
      price: 64,
      sizes: JSON.stringify(['28', '30', '32', '34', '36']),
      colors: JSON.stringify(['Indigo', 'Charcoal']),
    },
    {
      id: 'p-blazer',
      vendor_id: 'v-tailor',
      name: 'Structured Wool Blazer',
      description: 'Single-breasted blazer with peak lapels.',
      price: 129,
      sizes: JSON.stringify(['44', '46', '48', '50']),
      colors: JSON.stringify(['Navy', 'Camel']),
    },
    {
      id: 'p-hoodie',
      vendor_id: 'v-street',
      name: 'Heavyweight Hoodie',
      description: 'Brushed fleece with oversized hood.',
      price: 55,
      sizes: JSON.stringify(['S', 'M', 'L', 'XL']),
      colors: JSON.stringify(['Stone', 'Black']),
    },
  ];

  const vendorStmt = db.prepare(
    'INSERT INTO vendors (id, name, description, rating, tags) VALUES (?, ?, ?, ?, ?)',
  );
  vendors.forEach((v) => vendorStmt.run([v.id, v.name, v.description, v.rating, v.tags]));

  const productStmt = db.prepare(
    'INSERT INTO products (id, vendor_id, name, description, price, sizes, colors, stock_quantity) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  products.forEach((p) =>
    productStmt.run([p.id, p.vendor_id, p.name, p.description, p.price, p.sizes, p.colors, p.stock || 15]),
  );

  // Seed coupons
  const existingCoupons = get('SELECT COUNT(*) as count FROM coupons');
  if (!existingCoupons || existingCoupons.count === 0) {
    run("INSERT INTO coupons (id, code, discount_type, discount_value, min_purchase, vendor_id) VALUES ('c-lavish10', 'LAVISH10', 'percentage', 10, 0, NULL)");
    run("INSERT INTO coupons (id, code, discount_type, discount_value, min_purchase, vendor_id) VALUES ('c-welcome20', 'WELCOME20', 'fixed', 20, 100, NULL)");
  }

  // Seed vendor tags
  const existingTags = get('SELECT COUNT(*) as count FROM vendor_tags');
  if (!existingTags || existingTags.count === 0) {
    const tags = [
      'Womenswear', 'Menswear', 'Streetwear', 'Accessories', 'Evening', 'Athleisure', 'Denim', 'Footwear', 'Luxury'
    ];
    tags.forEach((tag, i) => {
      const id = 'tag-' + Math.random().toString(36).substr(2, 9);
      const stmt = db.prepare('INSERT INTO vendor_tags (id, name, sort_order) VALUES (?, ?, ?)');
      stmt.run([id, tag, i]);
    });
  }

  console.log('Seeded DEMO vendors and products (SEED_DEMO_DATA=1).');
}

function ensureColumns() {
  const statements = [
    "ALTER TABLE products ADD COLUMN category_id TEXT",
    "ALTER TABLE products ADD COLUMN image_url TEXT",
    "ALTER TABLE products ADD COLUMN gallery TEXT",
    "ALTER TABLE products ADD COLUMN is_featured INTEGER DEFAULT 0",
    "ALTER TABLE products ADD COLUMN tags TEXT",
    "ALTER TABLE products ADD COLUMN stock_quantity INTEGER DEFAULT 0",
    "ALTER TABLE products ADD COLUMN views INTEGER DEFAULT 0",
    "ALTER TABLE products ADD COLUMN clicks INTEGER DEFAULT 0",
    "ALTER TABLE products ADD COLUMN shares INTEGER DEFAULT 0",
    "ALTER TABLE products ADD COLUMN likes INTEGER DEFAULT 0",
    "ALTER TABLE products ADD COLUMN carts INTEGER DEFAULT 0",
    "ALTER TABLE orders ADD COLUMN session_id TEXT",
    "ALTER TABLE orders ADD COLUMN status TEXT DEFAULT 'pending'",
    "ALTER TABLE orders ADD COLUMN customer_phone TEXT",
    "ALTER TABLE order_items ADD COLUMN status TEXT DEFAULT 'pending'",
    "ALTER TABLE users ADD COLUMN thawani_customer_id TEXT",
    "ALTER TABLE orders ADD COLUMN coupon_code TEXT",
    "ALTER TABLE orders ADD COLUMN discount_amount REAL DEFAULT 0",
    "ALTER TABLE orders ADD COLUMN shipping_fee REAL DEFAULT 0",
    "ALTER TABLE orders ADD COLUMN tax_amount REAL DEFAULT 0",
    "ALTER TABLE orders ADD COLUMN shipping_option TEXT",
    "ALTER TABLE vendors ADD COLUMN logo_url TEXT",
    "ALTER TABLE vendors ADD COLUMN cover_image_url TEXT",
    "ALTER TABLE vendors ADD COLUMN is_featured INTEGER DEFAULT 0",
    "ALTER TABLE vendors ADD COLUMN featured_order INTEGER DEFAULT 0",
    "ALTER TABLE products ADD COLUMN featured_order INTEGER DEFAULT 0",
    "ALTER TABLE vendors ADD COLUMN views INTEGER DEFAULT 0",
    "ALTER TABLE vendors ADD COLUMN clicks INTEGER DEFAULT 0",
    "ALTER TABLE vendors ADD COLUMN shares INTEGER DEFAULT 0",
    "ALTER TABLE coupons ADD COLUMN id TEXT",
    "ALTER TABLE coupons ADD COLUMN vendor_id TEXT",
    "ALTER TABLE promos ADD COLUMN location TEXT DEFAULT 'home'",
    // --- Advanced ads / campaign fields on promos ---
    "ALTER TABLE promos ADD COLUMN start_at TEXT",
    "ALTER TABLE promos ADD COLUMN end_at TEXT",
    "ALTER TABLE promos ADD COLUMN priority INTEGER DEFAULT 0",
    "ALTER TABLE promos ADD COLUMN vendor_id TEXT",
    "ALTER TABLE promos ADD COLUMN pricing_model TEXT DEFAULT 'flat'",
    "ALTER TABLE promos ADD COLUMN rate REAL DEFAULT 0",
    "ALTER TABLE promos ADD COLUMN budget REAL DEFAULT 0",
    "ALTER TABLE promos ADD COLUMN impressions INTEGER DEFAULT 0",
    "ALTER TABLE promos ADD COLUMN clicks INTEGER DEFAULT 0",
    // --- 2026-12 upgrade: merchant profile, product catalog, RBAC (all additive) ---
    "ALTER TABLE vendors ADD COLUMN contact_number TEXT",
    "ALTER TABLE vendors ADD COLUMN phone TEXT",
    "ALTER TABLE vendors ADD COLUMN email TEXT",
    "ALTER TABLE vendors ADD COLUMN location_text TEXT",
    "ALTER TABLE vendors ADD COLUMN latitude REAL",
    "ALTER TABLE vendors ADD COLUMN longitude REAL",
    "ALTER TABLE vendors ADD COLUMN instagram TEXT",
    "ALTER TABLE vendors ADD COLUMN status TEXT DEFAULT 'active'",
    "ALTER TABLE vendors ADD COLUMN status_reason TEXT",
    "ALTER TABLE vendors ADD COLUMN created_at TEXT",
    "ALTER TABLE vendors ADD COLUMN updated_at TEXT",
    "ALTER TABLE products ADD COLUMN sku TEXT",
    "ALTER TABLE products ADD COLUMN status TEXT DEFAULT 'active'",
    "ALTER TABLE products ADD COLUMN color_swatches TEXT",
    "ALTER TABLE products ADD COLUMN created_at TEXT",
    "ALTER TABLE products ADD COLUMN updated_at TEXT",
    "ALTER TABLE users ADD COLUMN name TEXT",
    "ALTER TABLE users ADD COLUMN phone TEXT",
    "ALTER TABLE users ADD COLUMN status TEXT DEFAULT 'active'",
    "ALTER TABLE users ADD COLUMN last_login_at TEXT",
    // --- 1.23.0: bumped on password change / disable = signs out every device ---
    "ALTER TABLE users ADD COLUMN token_version INTEGER DEFAULT 0",
    // --- 1.57.0: stores and admins choose their own username and password ---
    // must_setup = 1: the password was given by an admin, so the next sign-in
    // must choose a new one (with a WhatsApp code) before anything opens.
    "ALTER TABLE users ADD COLUMN username TEXT",
    "ALTER TABLE users ADD COLUMN must_setup INTEGER DEFAULT 0",
    "ALTER TABLE users ADD COLUMN password_set_at TEXT",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username) WHERE username IS NOT NULL",
    "ALTER TABLE orders ADD COLUMN user_id TEXT",
    "ALTER TABLE orders ADD COLUMN paid_at TEXT",
    "ALTER TABLE orders ADD COLUMN stock_restored INTEGER DEFAULT 0",
    // --- 1.3.0: per-store commission override (NULL = platform default) ---
    "ALTER TABLE vendors ADD COLUMN commission_rate REAL",
    // --- 1.5.0: money split per store and period payouts ---
    "ALTER TABLE order_items ADD COLUMN commission_rate REAL",
    "ALTER TABLE order_items ADD COLUMN discount_share REAL DEFAULT 0",
    "ALTER TABLE order_items ADD COLUMN payout_id TEXT",
    "ALTER TABLE payouts ADD COLUMN period_type TEXT",
    "ALTER TABLE payouts ADD COLUMN period_start TEXT",
    "ALTER TABLE payouts ADD COLUMN period_end TEXT",
    "ALTER TABLE payouts ADD COLUMN sales REAL",
    "ALTER TABLE payouts ADD COLUMN commission REAL",
    "ALTER TABLE payouts ADD COLUMN items_count INTEGER",
    "ALTER TABLE payouts ADD COLUMN reference TEXT",
    "ALTER TABLE payouts ADD COLUMN note TEXT",
    // --- 1.7.0: note on the current order step (e.g. "At the tailor") ---
    "ALTER TABLE order_items ADD COLUMN status_note TEXT",
    "ALTER TABLE order_items ADD COLUMN status_updated_at TEXT",
    // --- 1.10.0: gifts (sent to someone else, recipient told on WhatsApp) ---
    "ALTER TABLE orders ADD COLUMN is_gift INTEGER DEFAULT 0",
    "ALTER TABLE orders ADD COLUMN gift_recipient_name TEXT",
    "ALTER TABLE orders ADD COLUMN gift_recipient_phone TEXT",
    "ALTER TABLE orders ADD COLUMN gift_sender_name TEXT",
    "ALTER TABLE orders ADD COLUMN gift_message TEXT",
    "ALTER TABLE orders ADD COLUMN gift_hide_prices INTEGER DEFAULT 1",
    "ALTER TABLE orders ADD COLUMN gift_lang TEXT",
    "ALTER TABLE orders ADD COLUMN gift_token TEXT",
    "ALTER TABLE orders ADD COLUMN gift_notified_at TEXT",
    "ALTER TABLE orders ADD COLUMN gift_whatsapp_status TEXT",
    // --- 1.12.0: pickup/delivery + tax per store, customer notes, sold out ---
    "ALTER TABLE vendors ADD COLUMN offers_delivery INTEGER DEFAULT 1",
    "ALTER TABLE vendors ADD COLUMN offers_pickup INTEGER DEFAULT 0",
    "ALTER TABLE vendors ADD COLUMN delivery_fee REAL",
    "ALTER TABLE vendors ADD COLUMN free_delivery_over REAL",
    "ALTER TABLE vendors ADD COLUMN delivery_eta TEXT",
    "ALTER TABLE vendors ADD COLUMN pickup_address TEXT",
    "ALTER TABLE vendors ADD COLUMN pickup_hours TEXT",
    "ALTER TABLE vendors ADD COLUMN tax_enabled INTEGER DEFAULT 0",
    "ALTER TABLE vendors ADD COLUMN tax_rate REAL",
    "ALTER TABLE products ADD COLUMN allow_notes INTEGER DEFAULT 0",
    "ALTER TABLE products ADD COLUMN sold_out INTEGER DEFAULT 0",
    "ALTER TABLE products ADD COLUMN sold_out_sizes TEXT",
    "ALTER TABLE orders ADD COLUMN fulfillment TEXT",
    "ALTER TABLE order_items ADD COLUMN note TEXT",
    "ALTER TABLE order_items ADD COLUMN delivery_share REAL DEFAULT 0",
    "ALTER TABLE order_items ADD COLUMN tax_share REAL DEFAULT 0",
    // --- 1.14.0: stock count shown in the app (store's choice), review deletion by stores (admin grants) ---
    "ALTER TABLE products ADD COLUMN show_stock INTEGER DEFAULT 0",
    // 1.15.0: old price, shown crossed out when the product is on sale.
    "ALTER TABLE products ADD COLUMN compare_at_price REAL",
    "ALTER TABLE vendors ADD COLUMN can_delete_reviews INTEGER DEFAULT 0",
    // 1.17.0: Arabic for everything the admin writes that customers see.
    "ALTER TABLE categories ADD COLUMN name_ar TEXT",
    "ALTER TABLE vendor_tags ADD COLUMN name_ar TEXT",
    "ALTER TABLE promos ADD COLUMN title_ar TEXT",
    "ALTER TABLE promos ADD COLUMN subtitle_ar TEXT",
    "ALTER TABLE promos ADD COLUMN cta_ar TEXT",
    // 1.20.0: banner colours chosen in the dashboard (empty = app defaults).
    "ALTER TABLE promos ADD COLUMN text_color TEXT",
    "ALTER TABLE promos ADD COLUMN cover_color TEXT",
    "ALTER TABLE promos ADD COLUMN cover_strength INTEGER",
    "ALTER TABLE promos ADD COLUMN button_color TEXT",
    // 1.21.0: when followers were last told about this store's new products.
    "ALTER TABLE vendors ADD COLUMN followers_notified_at TEXT",
    // 1.24.0: the store designs its own page in the app (admin turns it on per store).
    "ALTER TABLE vendors ADD COLUMN page_builder_enabled INTEGER DEFAULT 0",
    "ALTER TABLE vendors ADD COLUMN page_layout TEXT",
    // 1.32.0: store plans (subscriptions) + discount code dates, products and limits.
    "ALTER TABLE vendors ADD COLUMN plan TEXT",
    "ALTER TABLE vendors ADD COLUMN feature_overrides TEXT",
    "ALTER TABLE coupons ADD COLUMN starts_at TEXT",
    "ALTER TABLE coupons ADD COLUMN product_ids TEXT",
    "ALTER TABLE coupons ADD COLUMN audience TEXT DEFAULT 'everyone'",
    "ALTER TABLE coupons ADD COLUMN max_uses INTEGER",
    "ALTER TABLE coupons ADD COLUMN once_per_customer INTEGER DEFAULT 0",
    "ALTER TABLE coupons ADD COLUMN created_by TEXT",
    "ALTER TABLE coupons ADD COLUMN created_at TEXT",
    // 1.33.0: the gift's receiver picks size and colour from the gift link.
    "ALTER TABLE orders ADD COLUMN gift_recipient_chooses INTEGER DEFAULT 0",
    "ALTER TABLE orders ADD COLUMN gift_chosen_at TEXT",
    // 1.34.0: delivery tracking. Delivery code asked at the door (store's
    // default for new links); the delivery spot on a map when the app sends it.
    "ALTER TABLE vendors ADD COLUMN delivery_code_on INTEGER DEFAULT 0",
    "ALTER TABLE orders ADD COLUMN delivery_lat REAL",
    "ALTER TABLE orders ADD COLUMN delivery_lng REAL",
    // 1.35.0: store subscriptions (paid until), Lavish services, gift fee, service fees.
    "ALTER TABLE vendors ADD COLUMN plan_until TEXT",
    "ALTER TABLE vendors ADD COLUMN services TEXT",
    "ALTER TABLE orders ADD COLUMN gift_fee REAL DEFAULT 0",
    "ALTER TABLE order_items ADD COLUMN service_fee REAL DEFAULT 0",
    "ALTER TABLE payouts ADD COLUMN services REAL DEFAULT 0",
    `CREATE TABLE IF NOT EXISTS store_payments (
      id TEXT PRIMARY KEY,
      vendor_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      item TEXT NOT NULL,
      months INTEGER DEFAULT 1,
      amount REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      method TEXT,
      session_id TEXT,
      reference TEXT,
      note TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL,
      paid_at TEXT,
      applied_at TEXT
    )`,
    "CREATE INDEX IF NOT EXISTS idx_store_payments_vendor ON store_payments(vendor_id, created_at)",
    // 1.36.0: loyalty cards. A store's card (on/off, orders needed, % off,
    // counting from), and the reward an order used.
    "ALTER TABLE vendors ADD COLUMN loyalty_on INTEGER DEFAULT 0",
    "ALTER TABLE vendors ADD COLUMN loyalty_orders INTEGER",
    "ALTER TABLE vendors ADD COLUMN loyalty_percent REAL",
    "ALTER TABLE vendors ADD COLUMN loyalty_since TEXT",
    "ALTER TABLE orders ADD COLUMN loyalty_kind TEXT",
    "ALTER TABLE orders ADD COLUMN loyalty_vendor_id TEXT",
    "ALTER TABLE orders ADD COLUMN loyalty_discount REAL DEFAULT 0",
    "CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id)",
    // 1.37.0: order problems (complaints, returns, refunds per order item).
    `CREATE TABLE IF NOT EXISTS order_problems (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      item_id INTEGER NOT NULL,
      vendor_id TEXT NOT NULL,
      user_id TEXT,
      reason TEXT NOT NULL,
      wants TEXT NOT NULL DEFAULT 'refund',
      details TEXT,
      photos TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      store_due_at TEXT,
      store_action TEXT,
      store_amount REAL,
      store_message TEXT,
      store_answered_at TEXT,
      escalated_at TEXT,
      outcome TEXT,
      decided_by TEXT,
      admin_note TEXT,
      refund_amount REAL DEFAULT 0,
      refund_status TEXT,
      refund_reference TEXT,
      refund_sent_at TEXT,
      refund_paid_by TEXT,
      refund_on_line INTEGER DEFAULT 0,
      deduct_payout_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT,
      closed_at TEXT
    )`,
    "CREATE INDEX IF NOT EXISTS idx_order_problems_vendor ON order_problems(vendor_id, status)",
    "CREATE INDEX IF NOT EXISTS idx_order_problems_order ON order_problems(order_id)",
    "CREATE INDEX IF NOT EXISTS idx_order_problems_user ON order_problems(user_id)",
    "ALTER TABLE order_items ADD COLUMN refund_amount REAL DEFAULT 0",
    "ALTER TABLE payouts ADD COLUMN refunds REAL DEFAULT 0",
    // 1.39.0: a chat for each problem (customer, store and Lavish).
    `CREATE TABLE IF NOT EXISTS problem_messages (
      id TEXT PRIMARY KEY,
      problem_id TEXT NOT NULL,
      sender TEXT NOT NULL,
      user_id TEXT,
      text TEXT,
      photos TEXT,
      created_at TEXT NOT NULL
    )`,
    "CREATE INDEX IF NOT EXISTS idx_problem_messages_problem ON problem_messages(problem_id, created_at)",
    // 1.38.0 (app 2.34.0): the gift's receiver types the delivery address;
    // "Send anonymously" keeps the sender's name off the gift.
    "ALTER TABLE orders ADD COLUMN gift_recipient_address INTEGER DEFAULT 0",
    "ALTER TABLE orders ADD COLUMN gift_address_at TEXT",
    "ALTER TABLE orders ADD COLUMN gift_anonymous INTEGER DEFAULT 0",
    // 1.41.0: a store's own fees (package price, service prices, note) and the
    // last day they apply; what a package payment covers (until which day).
    "ALTER TABLE vendors ADD COLUMN fee_overrides TEXT",
    "ALTER TABLE vendors ADD COLUMN fees_until TEXT",
    "ALTER TABLE store_payments ADD COLUMN covers_until TEXT",
    // 1.53.0: a store's saved card at Thawani and its renewal choice
    // (renew_months 1|6; cancel_at_end = the store cancelled, it stops at the
    // end of what it paid). Automatic renewals are store_payments with
    // auto = 1, renew_for = the day the package was due to end, intent_id.
    "ALTER TABLE vendors ADD COLUMN thawani_customer_id TEXT",
    "ALTER TABLE vendors ADD COLUMN card_id TEXT",
    "ALTER TABLE vendors ADD COLUMN card_label TEXT",
    "ALTER TABLE vendors ADD COLUMN renew_months INTEGER DEFAULT 1",
    "ALTER TABLE vendors ADD COLUMN cancel_at_end INTEGER DEFAULT 0",
    "ALTER TABLE vendors ADD COLUMN cancelled_at TEXT",
    "ALTER TABLE store_payments ADD COLUMN auto INTEGER DEFAULT 0",
    "ALTER TABLE store_payments ADD COLUMN renew_for TEXT",
    "ALTER TABLE store_payments ADD COLUMN intent_id TEXT",
    "ALTER TABLE store_payments ADD COLUMN failure TEXT",
    "CREATE INDEX IF NOT EXISTS idx_store_payments_status ON store_payments(status, created_at)",
    // 1.44.0: admin "Send to many" on WhatsApp waits in a queue (status 'queued')
    // and goes out at a steady pace within Meta's daily limit.
    "ALTER TABLE whatsapp_messages ADD COLUMN payload TEXT",
    "ALTER TABLE whatsapp_messages ADD COLUMN broadcast_id TEXT",
    "ALTER TABLE whatsapp_messages ADD COLUMN sent_at TEXT",
    "CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_status ON whatsapp_messages(status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_broadcast ON whatsapp_messages(broadcast_id)",
    // 1.52.0: tailoring (made to measure). The product keeps the store's
    // measurements and tailoring price; the order line keeps the customer's.
    "ALTER TABLE products ADD COLUMN tailoring TEXT",
    "ALTER TABLE order_items ADD COLUMN measurements TEXT",
    "ALTER TABLE order_items ADD COLUMN tailoring_price REAL DEFAULT 0",
    // 1.45.0: Lavish Look's own running costs and the payments made for them.
    `CREATE TABLE IF NOT EXISTS expenses (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      provider TEXT,
      category TEXT NOT NULL DEFAULT 'other',
      amount REAL NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'OMR',
      cycle TEXT NOT NULL DEFAULT 'monthly',
      next_due TEXT,
      auto_renew INTEGER DEFAULT 1,
      link TEXT,
      note TEXT,
      active INTEGER DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS expense_payments (
      id TEXT PRIMARY KEY,
      expense_id TEXT,
      name TEXT NOT NULL,
      category TEXT,
      amount REAL NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'OMR',
      paid_on TEXT NOT NULL,
      reference TEXT,
      note TEXT,
      created_at TEXT NOT NULL
    )`,
    "CREATE INDEX IF NOT EXISTS idx_expense_payments_paid ON expense_payments(paid_on)",
    // 1.49.0: customers who sign in with Apple or Google. One row per outside
    // account (provider + its id), pointing at our user. A user can have both.
    `CREATE TABLE IF NOT EXISTS user_logins (
      provider TEXT NOT NULL,
      subject TEXT NOT NULL,
      user_id TEXT NOT NULL,
      email TEXT,
      created_at TEXT NOT NULL,
      last_used_at TEXT,
      PRIMARY KEY (provider, subject)
    )`,
    "CREATE INDEX IF NOT EXISTS idx_user_logins_user ON user_logins(user_id)",
    // 1.50.0: Lavish codes for chosen stores and chosen customers, how many
    // times each customer may use a code, and who pays the discount. Older
    // codes keep what they did: a code tied to one store is paid by that store.
    "ALTER TABLE coupons ADD COLUMN vendor_ids TEXT",
    "ALTER TABLE coupons ADD COLUMN customer_ids TEXT",
    "ALTER TABLE coupons ADD COLUMN per_customer_limit INTEGER",
    "ALTER TABLE coupons ADD COLUMN paid_by TEXT",
    "UPDATE coupons SET paid_by = CASE WHEN vendor_id IS NOT NULL THEN 'store' ELSE 'lavish' END WHERE paid_by IS NULL",
    "UPDATE coupons SET per_customer_limit = 1 WHERE once_per_customer = 1 AND per_customer_limit IS NULL",
    // 1.54.0: a problem's chat is deleted once it is settled (chat_cleared_at),
    // and each upload remembers who sent it, so only customers' photos are removed.
    "ALTER TABLE order_problems ADD COLUMN chat_cleared_at TEXT",
    `CREATE TABLE IF NOT EXISTS uploads (
      path TEXT PRIMARY KEY,
      user_id TEXT,
      role TEXT,
      created_at TEXT NOT NULL
    )`,
    // 1.58.0: one row per dashboard sign-in (admin, store) with the time of
    // its last request, so a sign-in nobody used for 2 hours stops working.
    `CREATE TABLE IF NOT EXISTS dashboard_sessions (
      sid TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      last_seen INTEGER NOT NULL
    )`,
    "CREATE INDEX IF NOT EXISTS idx_dashboard_sessions_user ON dashboard_sessions(user_id)",
  ];
  statements.forEach((sql) => {
    try {
      db.run(sql);
    } catch (e) {
      // column may already exist
    }
  });

  // Migrate users table check constraint
  try {
    const existingTable = get("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'");
    if (existingTable && existingTable.sql && !existingTable.sql.includes("'customer'")) {
      run("CREATE TABLE users_temp AS SELECT * FROM users");
      run("DROP TABLE users");
      run(`
        CREATE TABLE users (
          id TEXT PRIMARY KEY,
          email TEXT UNIQUE NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL CHECK(role IN ('admin','vendor','customer')),
          vendor_id TEXT,
          created_at TEXT NOT NULL,
          thawani_customer_id TEXT
        )
      `);
      run("INSERT INTO users SELECT id, email, password_hash, role, vendor_id, created_at, thawani_customer_id FROM users_temp");
      run("DROP TABLE users_temp");
      console.log("Migrated users table to allow 'customer' role.");
      // The rebuilt table only has the legacy columns; re-add the newer ones.
      statements.forEach((sql) => {
        try {
          db.run(sql);
        } catch (e) {
          // column may already exist
        }
      });
    }
  } catch (e) {
    console.error("Error migrating users table constraint", e);
  }
}

// Coerce bind values that better-sqlite3 rejects: booleans -> 0/1, and any
// omitted (undefined) field -> NULL (matches COALESCE-style partial updates).
function sanitize(params) {
  return (params || []).map((p) => {
    if (p === undefined) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    return p;
  });
}

function all(query, params = []) {
  return db.prepare(query).all(...sanitize(params));
}

function get(query, params = []) {
  return db.prepare(query).get(...sanitize(params));
}

// Returns the number of rows changed.
function run(query, params = []) {
  return db.prepare(query).run(...sanitize(params)).changes;
}

// Statement executor for use inside a transaction. Returns rows changed.
function execRaw(query, params = []) {
  return db.prepare(query).run(...sanitize(params)).changes;
}

// Run a set of writes atomically. better-sqlite3 manages BEGIN/COMMIT/ROLLBACK
// and rolls back automatically if `work` throws. `work` receives an
// `exec(query, params)` helper.
function transaction(work) {
  db.transaction(() => work(execRaw))();
}

module.exports = {
  ready,
  all,
  get,
  run,
  persist,
  execRaw,
  transaction,
};
