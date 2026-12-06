# Backend changelog

Check the running version at `GET /health` → `{ "ok": true, "version": "x.y.z" }`.

## 1.4.0 — 2026-12-06
- Store dashboard numbers: `GET /vendors/:id/stats?days=7..365` (the store itself or admin) now also returns `period` and `previous` (sales, orders, items, buyers, earnings after commission, store visits, product views, add-to-cart, visit-to-order %) for the chosen period and the one before it, `traffic.byDay`, `mostViewed` products (views, carts, sold), `salesByCategory`, `stockAlerts` (active products with 5 or fewer left), `customers` (buyers and repeat buyers) and `rating` (average, 1-5 star counts, 3 latest reviews). Every query is limited to the store's own data; other stores get 403.
- New practice-only script `npm run seed:activity` (needs DB_PATH, refuses data.sqlite) fills a demo store with orders, visits and reviews for testing.
- Nothing in the database changes. Existing fields are unchanged.

## 1.3.0 — 2026-12-06
- New: `GET /admin/insights?days=7..365` (admin): money (sales, commission, stores' share, delivery fees, tax, discounts, buyers), every store's numbers (orders, sales, commission, earnings, visits, visit-to-order %, all-time balance owed), app traffic per day (app opens, unique visitors, store visits, product views, add-to-cart), top stores and products by visits, ads totals and estimated ad income.
- New: platform commission. `GET/PATCH /admin/settings { commissionRate }` (default %, starts at 0) and `PATCH /admin/vendors/:id/commission { commissionRate | null }` (store's own rate). Store stats (`/vendors/:id/stats`) now include `commission`, `earnings`, and the balance after commission. The rate is hidden from the public store list.
- New: `POST /analytics/app/open` (sent by app 1.5.1): counts app opens (once per phone per 30 min) and daily visitors (each phone once a day, by the app's `X-Client-Id`). Store and product events are now also counted per day.
- New: home layout sections. `PATCH /content/home-settings { sections: [{ key, visible, titleEn, titleAr }] }`; keys `banners`, `categories`, `brands`, `featured`, `new_arrivals`. `GET /content/home` returns them in `homeSettings.sections`. `newArrivalsEnabled` stays in sync for older apps.
- Database: new table `analytics_daily` and column `vendors.commission_rate` (both added automatically, nothing existing changes).

## 1.2.0 — 2026-12-06
- New: store Instagram (`instagram`) for app 1.5.0's store page icons. Merchants and admins can set it; accepts `@name`, `name` or an instagram.com link and saves the username. Empty clears it.
- Returned on `GET /vendors` and `GET /vendors/:id` (null when not set). Safe, additive database change (one new column).

## 1.1.0 — 2026-12-01
- Security: customer-only sign-up, Thawani-verified payments, login required on payouts/admin/order details/saved cards, token re-checks, login throttling.
- Bug fixes: saved addresses, overselling, stock returned on cancelled payment, order history kept when deleting stores/products.
- New: store contact details and approval/suspension, product SKU and draft/hidden status, real-data stats endpoints.
- Details: `docs/API_CHANGES.md`.

## 1.0.0
- Previous release.
