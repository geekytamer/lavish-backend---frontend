# Backend changelog

Check the running version at `GET /health` → `{ "ok": true, "version": "x.y.z" }`.

## 1.11.0 — 2026-12-10
- **Order updates on WhatsApp.** The same messages the app shows the customer (order placed, being prepared, on its way, delivered, cancelled, "your gift is on its way") are also sent from the Lavish Look WhatsApp number to the mobile on the order, in the customer's app language. Guest orders too. Template `lavish_order_update` (body `{{1}}` title, `{{2}}` message), see `docs/WHATSAPP_GIFTS.md`. Off until `WHATSAPP_TOKEN` + `WHATSAPP_PHONE_NUMBER_ID` are set; `WHATSAPP_ORDER_UPDATES=off` turns only this part off.
- Each WhatsApp message is sent once and saved in the new `whatsapp_messages` table (sent/failed and Meta's reason).
- Phone push (Firebase): the server account was missing the "Firebase Cloud Messaging API Admin" role in Google Cloud, so every push was refused (403). Fixed in Google Cloud on 2026-12-10, no code change.

## 1.10.0 — 2026-12-08
- **Send as a gift.** `POST /orders` takes an optional `gift: { recipientName, recipientPhone, message?, senderName?, hidePrices?, lang? }`. The order is delivered to the recipient (the address on the order is theirs); `message` max 300, names max 60. Mobile numbers are saved as `+968XXXXXXXX` (local 8-digit Omani mobiles get +968; other countries need their code). A bad gift answers `400 { field: "gift.recipientName" | "gift.recipientPhone" | "gift.message" }`. `senderName` defaults to the account name, `hidePrices` to true.
- Orders now carry `gift` (or `null`): `{ recipientName, recipientPhone, senderName, message, hidePrices, whatsappStatus, notifiedAt, token, link }`. Stores get it too (so they wrap it, add the card and leave out the price) but never `token`/`link`; `GET /vendors/:id/orders` includes it.
- **WhatsApp from the Lavish Look number.** When a gift is paid, the recipient gets a WhatsApp template message with who it is from, the message and a button to the gift page. Uses the Meta WhatsApp Cloud API with no new npm package; turned on by `WHATSAPP_TOKEN` + `WHATSAPP_PHONE_NUMBER_ID` (setup and the template to submit: `docs/WHATSAPP_GIFTS.md`). Off = nothing is sent; the app lets the buyer share the link. Sent once per gift. `/health` now shows `whatsapp`.
- Recipient with an app account on that mobile: inbox + push `gift_received` (`data.giftToken`, no order id). Buyer: `gift_sent` ("on its way" or "share your gift"). Stores' "New order" says 🎁 gift.
- New `GET /api/gifts/received` (signed-in customer: gifts to the mobile on their account; `needsPhone: true` when none) and `GET /api/gifts/:token` (one paid gift; 60 lookups a minute per visitor). Both show sender, message, items (name, photo, size, colour, store), delivery step — no prices when hidden, never the buyer's contact or the address.
- New page `GET /gift/:token` (English or Arabic, from the buyer's app language or `?lang=ar`) with an "Open in the app" button (`lavish://gift/<token>`).
- Gift page styled in the Lavish Look "Ivory & Noir" look (ink, ivory, gold, LL mark), matching app 2.1.0.
- Database: new `orders` columns `is_gift`, `gift_recipient_name`, `gift_recipient_phone`, `gift_sender_name`, `gift_message`, `gift_hide_prices`, `gift_lang`, `gift_token`, `gift_notified_at`, `gift_whatsapp_status`. Added automatically; nothing existing changes.

## 1.9.0 — 2026-12-07
- **Security hardening.** Uploaded photos are saved with an extension taken from the checked image type (.jpg/.png/.webp), never the uploaded file name, and `/uploads` is served with a sandbox security policy, so a disguised file can't run as a web page.
- Visitor address for the rate limits now comes from Express `trust proxy: 'loopback'` (only nginx on the same machine is believed), so a fake `X-Forwarded-For` no longer resets the login / sign-up / promo-code limits.
- `POST /coupons/validate` is limited to 20 tries a minute per visitor (stops guessing codes).
- An order placed by one account is no longer shown to another account that typed the same email. Guest orders (no account) still match by email.
- Error answers no longer include internal error text (coupons, addresses, analytics).
- Extra headers: `Strict-Transport-Security`, `Cross-Origin-Opener-Policy`, `Permissions-Policy`.
- Dependencies updated within their versions (`npm audit fix`): express 4.22, body-parser, path-to-regexp, proxy-addr, compression, morgan, resend. Nothing in the database changes.

## 1.8.0 — 2026-12-07
- **Payout statement per store.** New `GET /api/payouts/statement/orders?vendorId=&period=week|month&date=YYYY-MM-DD`: one store's paid orders in the period, order by order (date, items, sales, store coupon discount, commission, what the store gets, and `status` paid_out / part_paid / to_pay), plus `olderOrders` never paid out, and `totals`. Admin passes `vendorId`; a store always gets its own. Nothing in the database changes.

## 1.7.0 — 2026-12-07
- **Notifications.** New table `notifications` (English + Arabic text, per customer / store / admin). New API `/api/notifications`: `GET /` (list, `?lang=ar`, `?unread=1`, paging), `GET /unread-count` (for polling), `POST /:id/read`, `POST /read-all`. Everyone only sees their own (customer: own account, store: own store, admin: admin feed).
- Who is told what: a paid order -> customer "Order placed", each store "New order #..." (+ email), admins "New order". A store moving its part -> customer "being prepared / on its way / delivered / cancelled" (+ email + phone push). Admin pays a store -> store "Lavish paid you OMR X" (+ email).
- **Order steps.** Same stored names, new meaning: `paid` = New order, `processing` = Preparing (at the tailor / boutique), `shipped` = With delivery (delivery office / driver), `delivered`. `PATCH /orders/:id/status` takes an optional `note` (max 200). A store can only prepare/send paid orders, and its answer now only contains its own lines. The order's overall status is the least advanced store. Every step is saved in `order_status_history`; `GET /orders/:id` returns `timeline` (a store sees only its own steps).
- **Payout reminders.** After each finished week (Mon-Sun) and/or month, Oman time: admins get "Pay <store> OMR X" and each store gets "You will receive OMR X" with orders, items, sales, commission % and amount, plus emails. Each period is reminded once (checked every 30 min, `REMINDER_CHECK_MINUTES`). Admin: `GET/PUT /notifications/settings { payoutReminders: week|month|both|off }` (default week) and `POST /notifications/payout-reminders { period }` to send again now.
- **Phone push** (Firebase Cloud Messaging, no new npm package). App registers with `POST /notifications/devices { token, platform, lang }`, `DELETE` on sign-out. Turned on by `FIREBASE_SERVICE_ACCOUNT_FILE=/path/key.json` (or `FIREBASE_SERVICE_ACCOUNT` = the JSON). Without it push is skipped and everything else works. `/health` now also shows `email` and `push` (true/false).
- Emails are redesigned and bilingual (English + Arabic). Links use `DASHBOARD_URL` (default https://dash.lavishlook.app).
- Database: new tables `notifications`, `device_tokens`, `order_status_history`; new columns `order_items.status_note`, `status_updated_at`. Added automatically; nothing existing changes.

## 1.6.0 — 2026-12-06
- Product photos: a product can have up to 10 photos (cover + gallery). More than 10 is refused with `400 { field: "gallery" }` on create and edit. Nothing in the database changes.

## 1.5.0 — 2026-12-06
- One order with items from several stores is still paid once (unchanged). New: every order line now keeps the store's commission % from the moment it was ordered, and a store coupon's discount is charged to that store's lines (a Lavish-wide coupon is paid by Lavish).
- `GET /orders/:id`: admins get `split` (each store's sales, store discount, commission, what the store gets, payout status, and what Lavish keeps: commission + delivery + tax - Lavish discount). A store gets only its own lines and its own `split`, and no longer sees the customer's full total, tax or delivery fee. Customers never see commission fields.
- New `GET /payouts/statement?period=week|month&date=YYYY-MM-DD` (admin: all stores, store: itself only): per store paid orders, sales, discount, commission, what it gets, already paid, to pay, and older unpaid money. Oman time, weeks start Monday. Only paid orders count; cancelled lines are left out.
- New `POST /payouts/settle { vendorId, period, date, includeOlder?, reference?, note? }` (admin): records a paid payout for exactly the unpaid sales in that period and links them, so the same sale can never be paid twice. Setting such a payout to cancelled/failed frees its sales again.
- New `GET /payouts/:id/lines`: the sales a payout covers (admin, or the store itself).
- Database: new columns `order_items.commission_rate`, `discount_share`, `payout_id` and `payouts.period_type`, `period_start`, `period_end`, `sales`, `commission`, `items_count`, `reference`, `note` (added automatically; nothing existing changes). Older orders use the store's current commission %.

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
