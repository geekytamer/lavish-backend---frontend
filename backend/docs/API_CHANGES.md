# Backend upgrade: security, RBAC and new APIs (2026-12)

All changes are backwards compatible for the current Flutter app and dashboard
unless marked **BREAKING**, and every database change is additive.

## 1. Security fixes

| Issue | Before | Now |
|---|---|---|
| Privilege escalation | `POST /auth/register` accepted `role: "admin"` | Public sign-up creates customers only; other roles → 403 |
| Fake payments | Opening `/payments/thawani/return/success?order_id=X` marked X paid | Order is marked paid only after Thawani confirms the session is `paid`, belongs to the order, and the amount equals the order total |
| Cancel anyone's order | Opening the cancel URL cancelled any order | Cancel checks Thawani first and never un-pays a paid order; stock reserved by the order is restored once |
| Order data leak | `GET /orders/:id` returned name/email/phone/address to anyone | Admin, the customer who placed it, or a vendor in it (their lines only) get details; anyone else gets `{id, status, payment_status, total, created_at}` (enough for guest payment polling) |
| Open financial data | `GET /payouts`, `/admin/overview`, `/vendors/:id/profile`, `/vendors/:id/receipts` needed no login | Admin only, or the owning vendor |
| Saved cards | `payment-methods?userId=X` / `setup-session {userId}` worked for any X; checkout attached saved cards by the email typed on the order | Requires login; `userId` must be the caller (admins excepted); saved cards only offered to the signed-in owner of the order |
| Stale tokens | Deleted users / changed roles kept working forever | Every request re-loads the account: deleted → 401, disabled → 403, role/vendor changes apply immediately |
| Reviews | Anyone could post as any `userId` | Login required; review is tied to the token's user; rating 1–5 |
| Overselling | Stock checked then decremented outside a transaction | Order + lines + guarded stock decrement in one transaction; quantities summed across lines |
| Coupons | Expired coupons applied at order time; store coupons discounted the whole cart | Expiry checked; store coupon discounts only that store's items |
| Brute force | No login throttling | 10 failed logins per IP+email per 15 min; 20 sign-ups per IP per hour |
| XSS | `/?status=<script>` reflected into HTML; names/addresses unescaped in emails | Escaped |
| Crash | Malformed Thawani response in setup-session threw inside a callback (process crash) | Handled, returns 502 |
| Data loss | Deleting a store or a sold product cascaded into order history | Store with orders → 409 (suspend instead); sold product → hidden instead of deleted |
| Broken feature | Addresses used `req.user.id`, which was never set | Fixed (middleware sets `id`) |
| Broken feature | Vendor sale emails queried a missing `vendors.email` column | Column added (merchant contact email) |
| Thawani host | Hardcoded UAT | `THAWANI_ENV` / `THAWANI_BASE_URL`, default still UAT |
| Demo data | Empty DB auto-seeded fake stores, products and coupons; products without images got an Unsplash photo | Seeding only with `SEED_DEMO_DATA=1` and labelled `DEMO`; `imageUrl` is `null` when there's no image |

## 2. Roles (RBAC)

| Capability | customer | vendor | admin |
|---|---|---|---|
| Browse public catalog | ✓ | ✓ | ✓ |
| Own orders, addresses, saved cards, reviews | ✓ | ✓ | ✓ |
| Own store profile, products, coupons, orders, stats | | ✓ (own store only) | ✓ (all) |
| Set store rating, feature items on home, moderate stores | | | ✓ |
| Users, payouts, categories, promos, platform stats | | | ✓ |

Suspended stores: hidden from the app and their vendor accounts get
`403 {code: "VENDOR_SUSPENDED"}` on login and on every request.
Disabled users: `403 {code: "ACCOUNT_DISABLED"}`.

## 3. New / changed endpoints

### Auth
- `GET /api/auth/me` → `{ user: {id, email, role, vendorId, name, phone, status, createdAt, vendor?} }`
- `POST /api/auth/change-password {currentPassword, newPassword}`
- `POST /api/auth/register` now stores `name` and `phone`.

### Merchant profile
New nullable vendor fields: `contact_number`, `phone`, `email`, `location_text`, `latitude`, `longitude`, `instagram` (1.2.0),
plus `status` (`pending | active | suspended`) and `status_reason` (admin/owner only).
- `PATCH /api/vendors/:id` (owner or admin): key present → set, `""`/`null` → clear, absent → unchanged.
  Validation → `400 {error, field}`: phones 7–15 digits (optional `+`, spaces, dashes, dots, parentheses),
  email format, latitude −90..90, longitude −180..180, description ≤ 1000, name ≤ 120.
- `POST /api/vendors` (admin): `email` is the login email; optional `contact_email` and the fields above; optional `status`.
- `PATCH /api/vendors/:id/status {status, reason}` (admin).
- `GET /api/vendors/:id` (public when active; owner/admin always).
- `GET /api/vendors` hides non-active stores except for admins (and a vendor's own store).

### Products
- `sku`: unique per store (409 on duplicate), auto-generated (`LV-XXXXXX`) when blank on create, can be changed but not removed.
  Existing products keep `sku: null` until `scripts/backfill-skus.js --apply` is run (optional).
- `status`: `active | draft | hidden` (default `active`). Public lists show only active products of active stores;
  `GET /api/products` with an admin token, or a vendor token for its own `vendorId`, shows all.
- `sizes`: array of strings (≤ 30, each ≤ 20 chars, de-duplicated).
- `colors`: array of names (unchanged). Optional `colorSwatches: [{name, hex}]` (returned as `color_swatches`); when sent, `colors` = swatch names.
- `description` ≤ 300 characters (checked only when the text changes).
- `price` ≥ 0, `stockQuantity` whole number ≥ 0. Only admins can set `isFeatured`.
- `GET /api/products/:id` (public when visible).
- `DELETE` of a product that has orders hides it instead (`{ok, hidden: true}`).

### Stats (real data only; revenue = orders with `payment_status = 'paid'`)
- `GET /api/vendors/:id/stats?days=30` (owner/admin)
- `GET /api/admin/stats?days=30` (admin)
Shapes are documented in `src/lib/stats.js`; `revenueByDay` is zero-filled `[{date, revenue, orders}]`.

### Payments
- `POST /api/payments/thawani/verify {orderId}` → `{orderId, paymentStatus, status}`: re-checks with Thawani (e.g. if the redirect was lost).
- Redirect deep link format unchanged: `lavish://payment?status=paid|unpaid|pending|cancelled&order_id=…`.
- `POST /thawani/session` returns 409 for already-paid or cancelled orders.

### Orders
- `PATCH /orders/:id/status` accepts `pending, processing, shipped, delivered, completed, cancelled`; a vendor must have items in the order.
- `/open/product/:id` share-link page added (opens `lavish://product/:id`).

### Users (admin)
- Users gain `name`, `phone`, `status (active|disabled)`, `last_login_at`. Admins can't disable, demote or delete themselves.

## 4. Migration plan

All schema changes run automatically at startup through the existing `ensureColumns()` mechanism and are additive:

- `vendors`: + contact_number, phone, email, location_text, latitude, longitude, instagram (1.2.0), status (default 'active'), status_reason, created_at, updated_at
- `products`: + sku, status (default 'active'), color_swatches, created_at, updated_at
- `users`: + name, phone, status (default 'active'), last_login_at
- `orders`: + user_id, paid_at, stock_restored (default 0)
- Indexes: unique partial `(vendor_id, sku) WHERE sku IS NOT NULL`, plus lookup indexes on order_items, orders, products, reviews.

No existing rows are modified (verified by migrating a copy of a database created by the previous code and
comparing every pre-existing column of vendors/products/users/orders/order_items/coupons/payouts: identical).
Existing stores and products default to `active`, so nothing disappears from the app.

**Before deploying:** back up `data.sqlite` (`sqlite3 data.sqlite ".backup data.sqlite.bak"`).
**Rollback:** redeploy the previous commit; the extra columns/indexes are ignored by the old code.

## 5. Deployment checklist
1. Make sure `JWT_SECRET` is set to a long random value on the server (startup now warns if it is not).
2. Keep `THAWANI_ENV=uat` until live Thawani keys are configured; then set `THAWANI_ENV=production` with the live keys.
3. `PUBLIC_URL` must be the public API origin so Thawani return URLs work.
4. Optionally run `node scripts/backfill-skus.js` (dry run) then `--apply`.

## 1.3.0 additions (admin statistics and home layout)
See `backend/CHANGELOG.md` 1.3.0 for the endpoint list. Commission is a % of each store's paid product sales
(line totals, before promo-code discounts); store earnings = sales − commission; "still owed" = all-time earnings − paid payouts.
Visits per day exist only from this version on; older visits remain in the all-time `vendors.clicks` / `products.clicks` counters.
Schema: `analytics_daily(day, entity_type, entity_id, action, count)` and `vendors.commission_rate REAL NULL`, both created at startup.

## 1.4.0 additions (store dashboard)
`GET /vendors/:id/stats?days=N` gains `days`, `from`, `period`, `previous`, `traffic`, `customers`, `mostViewed`,
`salesByCategory`, `stockAlerts` and `rating` (see `backend/CHANGELOG.md` 1.4.0). "previous" is the N days just before
the period. Traffic counts come from `analytics_daily`, so visits before 1.3.0 are not in the daily numbers.


## 1.36.0 (2026-12-20): loyalty cards

Rules in `src/lib/loyalty.js`. Two cards: the **Lavish card** (setting `loyalty.lavish`: `enabled`, `orders`, `percent`, `maxDiscount`, `since`) and **store cards** (plan feature `loyalty_cards`; `vendors.loyalty_on`, `loyalty_orders`, `loyalty_percent`, `loyalty_since`). One stamp per paid order (cancelled/refunded don't count, only orders after `since`). One reward per order, the bigger one; none when a coupon applies. Orders store `loyalty_kind` (`lavish`|`store`), `loyalty_vendor_id`, `loyalty_discount`; a store reward is put on that store's lines as `discount_share` (store pays), a Lavish reward is not (Lavish pays). An unpaid order with a reward holds it for 30 minutes.

| Endpoint | Who | What |
|---|---|---|
| `GET /loyalty/me` | customer | `{ lavish: card|null, stores: [card + vendorName, logoUrl] }` |
| `GET /loyalty/stores/:vendorId` | anyone (stamps when signed in) | `{ card: {orders, percent, stamps, ready}|null }` |
| `POST /loyalty/preview` | customer | body `{items:[{productId, quantity}], couponCode?}` → `{ reward: {kind, vendorId, vendorName, percent, amount}|null }` |
| `GET/PUT /loyalty/store` | vendor | the store's card, stats and customers; PUT `{on, orders, percent}` (403 `FEATURE_NOT_IN_PLAN` without the feature; % ≤ admin's `maxPercent`) |
| `GET/PUT /loyalty/admin` | admin | settings `{lavish, store:{defaultOrders, defaultPercent, maxPercent}}`, Lavish stats, every store |
| `PUT /loyalty/admin/stores/:id` | admin | `{on, orders, percent}` for any store |

Also: `vendor.loyalty` (`{orders, percent}` or null) on store responses; `POST /orders` returns `order.loyaltyReward` and accepts `useLoyalty: false`.
