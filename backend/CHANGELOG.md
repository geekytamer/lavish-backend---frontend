# Backend changelog

Check the running version at `GET /health` → `{ "ok": true, "version": "x.y.z" }`.

## 1.60.0 — 2026-12-24
For dashboard 1.60.0. No app change, no database change.
- **Store and admin codes go by email only** (owner, 2026-12-24: "use email for the vendors, WhatsApp for the customer and the invoice"). The 6-digit code for choosing a username and password and for Forgot password is sent to the account's email; WhatsApp is not tried. Reason: Meta does not let this WhatsApp account make the code template without business verification, which the owner is not doing now.
- Nothing else changes on WhatsApp: order steps, invoices and gifts for customers, and new orders and complaints for stores, still go from the Lavish Look number.
- `CODE_CHANNEL=whatsapp` in the server .env brings back "WhatsApp first, then email" (needs the approved template `lavish_login_code`).

## 1.59.0 — 2026-12-23
For dashboard 1.59.0 and app 2.49.0. No database change, nothing new for the app to read.
- **New English font on the gift web page: Instrument Sans** (owner, 2026-12-23: "Arabic is good, but English not"). It replaces Manrope and still comes from Google Fonts, so the page's security rules are unchanged. The Arabic gift page is unchanged (IBM Plex Sans Arabic).

## 1.58.0 — 2026-12-22
For dashboard 1.58.0. No app change: customers stay signed in as before. New table `dashboard_sessions`, made by itself at start. After the update every store and admin signs in once again.
- **A store or admin sign-in ends after 2 hours without use** (owner, 2026-12-22). Each dashboard sign-in has a row in `dashboard_sessions` with the time of its last request. A request more than 2 hours after the last one answers `401 SESSION_IDLE` and the sign-in never works again. Using the dashboard starts the 2 hours again. The time is `DASHBOARD_IDLE_MINUTES` (120; 0 turns it off).
- The old limits stay on top: an admin sign-in ends 12 hours after signing in and a store sign-in after 14 days, even when it is used all the time.
- Each sign-in is counted by itself: a laptop left alone ends, the phone in use does not.
- `POST /auth/logout`: Sign out in a dashboard now ends that sign-in on the server at once (before, the browser only forgot it).
- Sign-in answers for stores and admins carry `idleMinutes`. Changing the password or disabling an account removes its sign-ins as before.

## 1.57.0 — 2026-12-21
For dashboard 1.57.0. No app change (customers sign in as before). New columns `users.username`, `users.must_setup`, `users.password_set_at`, added by themselves at start. New WhatsApp template needed: `lavish_login_code` (Authentication, Copy code button, en + ar); until Meta approves it the code goes by email.
- **Stores and admins choose their own username and password** (owner, 2026-12-21). A password typed by an admin (new store, new store/admin account, or a password the admin resets) is only a first password (`must_setup = 1`). `POST /auth/login` with it answers `{ needsSetup, setupToken }` and no sign-in. `POST /auth/setup/start` `{ setupToken, username, newPassword, lang }` sends a 6-digit code and answers `{ challenge, channel, sentTo, expiresInSec: 120 }`; `POST /auth/setup/confirm` `{ challenge, code }` saves both and signs in. Only a scrambled form (hash) of the password is kept, so nobody, the admin included, can read it.
- **The code** works for 2 minutes, once, and ends after 5 wrong tries; 5 codes per account in 15 minutes. It goes to the account's mobile on WhatsApp (for a store account without one: the store's mobile). When WhatsApp can't send it, it goes to the account's email (`CODE_EMAIL_FALLBACK=off` = WhatsApp only).
- **Username**: 4 to 30 characters, starts with a letter, English letters, numbers, dot, dash, underscore. Sign in with the username or the email. The new password must have 10 characters and can't be the first password, the username or the email.
- **Forgot password** for stores and admins: `POST /auth/forgot` `{ email }` (email or username) always answers the same, so nobody can test which accounts exist; `POST /auth/forgot/confirm` `{ challenge, code, newPassword }`. Admins only from the admin dashboard.
- Choosing or resetting a password signs the account out everywhere else.
- `POST /users/require-setup` (admin): every store account that never chose its own password must choose one at its next sign-in. `PATCH /users/:id` `{ requireSetup: true }` does it for one account. `GET /users` sends `username`, `must_setup`, `password_set_at`. New accounts made by the admin follow the normal password length (10 for stores and admins, 8 for customers; it was 6).

## 1.56.0 — 2026-12-21
For dashboard 1.56.0 and app 2.48.0. No new table.
- **Lavish loyalty card: the order that uses the reward can be any amount** (owner, 2026-12-21: "it should not be more than 10 reals"). The smallest order (`minOrder`) now only decides which paid orders add a stamp. `POST /loyalty/preview` no longer sends `lavishNote.note = "reward_needs_more"` (only `no_stamp`).

## 1.55.0 — 2026-12-21
Small safety fix found while checking 1.54.0 live. No app or dashboard change needed.
- **The public store list no longer sends a store's private plan and card fields.** Since 1.53.0 `GET /vendors` and `GET /vendors/:id` also sent `thawani_customer_id`, `card_id`, `card_label`, `plan_until`, `services`, `fee_overrides`, `fees_until`, `renew_months`, `cancel_at_end`, `cancelled_at` to everyone. The two payment ids are now never sent; the others only to the admin and the store itself. The dashboards read these from the Subscriptions pages, so nothing changes there.
## 1.54.0 — 2026-12-21
Safety review. Works with every app (app 2.46.0 adds one line of words). 1.51.0 is the loyalty rule, 1.52.0 tailoring and 1.53.0 store plan renewals. New column `order_problems.chat_cleared_at` and new table `uploads`, added automatically at start.
- **Unpaid orders give their pieces back.** Before, an order held its stock until the customer pressed Cancel on the payment page; closing the app or the browser kept the pieces "sold" for ever. Now an order that never opened the payment page is released after 2 hours, and one that opened it after 24 hours, once Thawani says it was not paid (checked every 15 minutes). If such an order is paid later after all, the pieces are taken again.
- **Nobody can place orders without end to empty a store's stock:** at most 15 orders per account and 40 per network in 10 minutes (`429 TOO_MANY_ORDERS`).
- **Guessing passwords:** besides the 10 tries per network and email, wrong passwords are now counted per account from any network (30 an hour) and per network for any email (100 in 15 minutes) (`429 TOO_MANY_TRIES`). Changing the password: 10 tries in 15 minutes.
- **A settled problem's chat is deleted** (owner, 2026-12-21). When the customer and the store agree (the customer accepts the store's answer, the store gives what was asked, or the customer closes the problem) the messages, the customer's report text and photos and the store's written answer are deleted at once; with a refund, when the refund is marked as sent. When Lavish decided or the customer did not reply, they are kept 90 days for disputes, then deleted. Kept always: the reason, what was asked and offered, the amounts, the outcome, the refund reference and the dates. Problems carry `chatDeletedAt`; nobody can write in a deleted chat.
- Uploads remember who sent them (table `uploads`), so only customers' problem photos are removed from the disk.
- The upload library (multer) is updated to 2.x, and one small library fix (`npm audit fix`).
## 1.53.0 — 2026-12-21
For dashboard 1.53.0. No app change. New columns only (added by themselves at start). Thawani is still the test system.
- **Store packages renew by card** (owner, 2026-12-21). When a store pays its package on the Thawani card page, the store gets a Thawani customer (`vendors.thawani_customer_id`) and the page saves its card (`save_card_on_success`). Only Thawani's card id and a label like "Visa •••• 4242" are kept (`card_id`, `card_label`), never the card number. The first payment works as before: pay, then the admin turns the package on.
- **Automatic renewal** (`lib/storeRenewals.js`, checked every hour): one day before the package ends, the saved card is charged for the same package and the same length (1 or 6 months, `vendors.renew_months`) with a Thawani payment intent. A renewal that went through is **turned on by itself** (the admin already gave the store this package) and the store and the admin are told. If the bank asks the store to confirm, or the charge fails, the store is told and pays with "Pay now" on My subscription; the late flags work as before. Each period is tried once (`store_payments.auto`, `renew_for`, `intent_id`, `failure`). A store that already asked for its next period by itself is left alone. Setting `auto_renew_off = 1` turns all renewals off.
- **Cancel for the next renewal**: `POST /subscriptions/me/cancel` (the package stays on until the end of what was paid, then does not renew; the admin is told), `POST /subscriptions/me/resume` (undo), `DELETE /subscriptions/me/card` (removes the card at Thawani too). A cancelled package that ended has no late flag and the admin can stop the store at once (`late.cancelled`).
- `/subscriptions/me` and `/subscriptions/:vendorId` return `renewal: {card, autoRenew, cancelAtEnd, cancelledAt, months, next: {date, endsOn, months, amount}, lastAuto}`; each store in `/subscriptions` has `autoRenew`, `cancelAtEnd`; payments have `auto`.
- **Not yet tried against Thawani itself**: the saved-card charge (`/api/v1/payment_intents`) is written from Thawani's documents and tested with a fake Thawani. Try one renewal on the test system before the live keys.
## 1.52.0 — 2026-12-21
For dashboard 1.52.0 and app 2.44.0. Older apps keep working (they see tailored products without sizes). Numbers 1.48.0–1.51.0 are kept for store plans, Google/Apple sign-in, discount codes and the loyalty rule. Adds columns `products.tailoring`, `order_items.measurements`, `order_items.tailoring_price`, made automatically at start.
- **Tailoring (تفصيل)** (owner, 2026-12-21). A store sells a product either in fixed sizes, as before, or made to measure. For tailoring it picks the measurements it needs from a ready list (full length, shoulder width, sleeve length, chest, waist, hips, shoulder to waist, sleeve opening) or adds its own (English + Arabic name), with the smallest and largest it accepts in cm, and one tailoring price added to the product price. Rules in `src/lib/tailoring.js`.
- Products send `tailoring: { measurements: [{ key, nameEn, nameAr, min, max }], price }` (null = fixed sizes; a tailored product sends `sizes: []`).
- `POST /orders` lines send `measurements: { key: cm }`. Every measurement must be there and inside the store's range, else 400 `MEASUREMENTS_NEEDED`. The line costs price + tailoring price and keeps `measurements` (name + value) and `tailoring_price`. Discount codes and loyalty previews count the tailoring price too.
- The store sees the measurements on the order (`items[].measurements`), the invoice PDF (both copies), the store email and the store WhatsApp message.

## 1.51.0 — 2026-12-21
For dashboard 1.51.0 and app 2.43.0. Built on 1.50.0 (discount codes). No new table.
- **Lavish loyalty card: smallest order** (owner, 2026-12-21: "5 invoices … each invoice more than 10 reals", reward 15%, "I can modify it from the admin page"). New Lavish card setting `minOrder` (OMR, products only, not delivery; null = any amount). Only paid orders over it add a stamp, and the reward is used only on an order over it. `PUT /loyalty/admin` takes `lavish.minOrder` (number, or null / "" for any amount). `GET /loyalty/me` sends `lavish.minOrder`.
- `POST /loyalty/preview` also returns `lavishNote`: `{ note: "no_stamp" | "reward_needs_more", minOrder, percent }` when the order is not over the amount, else null. Older apps ignore it.
- To set the owner's rule: admin page Loyalty cards → orders 5, each order over 10 OMR, reward 15%.

## 1.50.0 — 2026-12-21
For dashboard 1.50.0 and app 2.42.0 (older apps work; they show the server's English words for the two new messages). 1.48.0 is kept for the store plans work, 1.49.0 for Google and Apple sign-in. New columns on `coupons` (`vendor_ids`, `customer_ids`, `per_customer_limit`, `paid_by`), added automatically at start.
- **Lavish codes for all stores or chosen stores** (owner, 2026-12-21). A code made by the admin works on every store's products, or only on the stores the admin picks (`vendor_ids`). Lavish Look pays the discount; the stores get their full share.
- **Store codes stay on the store's own products** and the store pays, as before. Older admin codes tied to one store keep the store paying (nothing changes for them).
- **All customers, returning customers, or chosen customers.** New `audience: 'chosen'` with `customer_ids`: only those signed-in accounts can use the code (`NOT_FOR_YOU` for others). A store can only choose people who paid for an order from it. New `GET /coupons/customers?q=` (search name, email, mobile) and `?ids=`.
- **Times per customer: once, a set number, or as many as they like** (`per_customer_limit`; empty = no limit). The old "once per customer" switch still works and means 1.
- **One code per order, never two together.** Two codes sent at once are refused (`ONE_CODE_ONLY`) on `/coupons/validate` and `POST /orders`. Codes and loyalty rewards still never go together.
## 1.49.0 — 2026-12-21
For app 2.41.0. Built on 1.48.0 (store plans). Adds table `user_logins`, made automatically at start. No dashboard change. Older apps work as before.
- **Continue with Google / Apple** (owner, 2026-12-21: "sign in or sign up by his account in Google or in Apple"). Customers only; stores and admins keep the password.
  - `GET /auth/providers` → `{google: {serverClientId, iosClientId} | null, apple: {ios, android: {clientId, redirectUri} | null} | null}`: which buttons the app shows. Only public IDs.
  - `POST /auth/social` `{provider: google|apple, idToken, nonce?, name?}` → `{token, userId, role, user, isNew, linked, needsMobile}` (201 when the account is new). The token is checked with Google's / Apple's public keys, our app IDs, its time and (Apple) the nonce.
  - Same email (proven by Google/Apple) as a customer account = the same account; store/admin email → 409 `SOCIAL_EMAIL_NOT_CUSTOMER`; an unproven email that is taken → 409 `SOCIAL_EMAIL_TAKEN`; bad token → 401 `SOCIAL_TOKEN`; not set up → 503 `SOCIAL_OFF`. Disabled accounts → 403.
  - Apple "Hide my email" works; with no email the account gets `…@no-email.lavishlook.app`, which is never shown (`user.email: null`) and never mailed.
  - `POST /auth/apple/callback`: Apple's web sign-in (Android) posts here and is sent back to the app (`intent://callback…`).
  - `needsMobile: true` when the account has no mobile: the app asks for it once (gifts find people by mobile).
- Server must have: the new settings `GOOGLE_WEB_CLIENT_ID`, `GOOGLE_IOS_CLIENT_ID`, `APPLE_BUNDLE_ID`, `APPLE_SERVICE_ID` (public IDs, not secrets). Without them the buttons stay hidden. Steps in `docs/SOCIAL_SIGN_IN.md`.
## 1.48.0 — 2026-12-21
For dashboard 1.48.0. No app change. Changes saved settings once at start (see "One-time move").
- **Two store plans instead of three** (owner, 2026-12-21). **Basic** (10 OMR a month): store page, orders, invoices, payouts, WhatsApp/email/app alerts, reviews, followers, sales graphs (analytics), stock count, old price, customer notes. **Pro** (20 OMR a month): everything in Basic + Home page designer, loyalty card, own discount codes. No product limits. Deleting reviews stays an admin exception per store. Plan ids `basic`, `pro`; `plus` is refused.
- **New-store offer** (`prices.offer`): a new store pays the offer price (half: 5 and 10 OMR) for its first `months` (3). Stores that join in the first `launchMonths` (6) after the app launch day (`launchDate`, set on Prices) get 6 months, counted from the launch day or their join day if later. No launch day yet = every store is on the launch offer. A store's own package price (exception) wins. `fees.offer` and `plans[].offerPrice` on `/subscriptions/me`; `offer` on each store in `/subscriptions`.
- **1 month or 6 months** (`prices.discounts.six`, 10%): stores pay a package for 1 or 6 months only (`months` on `/subscriptions/me`; other values 400). Offer months cost the offer price (no extra %), the others the normal price less 10%. A year (`discounts.year`, 20%) is kept for later and not offered.
- **Lavish delivery and packing on hold** (`prices.servicesOnHold`, default on): stores can't ask for them and new orders are not charged for them. The admin can switch them back on in Prices.
- **Late renewals** (`prices.late`: yellow 1, orange 8, red 15, stop 20 days after the package ended): each store has `late: {daysLate, level, canStop, endsInDays, stopped}` (`endsInDays` in the last 5 days). Nothing stops by itself.
- **Admin stops a store**: `POST /subscriptions/:vendorId/stop` sets the store to `status: 'stopped'` (hidden in the app, like a paused store, but it can still sign in and pay) and tells the store. `POST /subscriptions/:vendorId/restart` opens it again; turning on a paid package opens it too.
- **Income** `GET /admin/income?months=6`: per month, subscriptions by package (`plans.basic`, `plans.pro`), single features, commission on paid orders (rate kept on the line, else the store's rate), Lavish services, gift fee, `subscriptions`, `orderFees`, `total`, and `totals`.
- **One-time move** (setting `plans_two_migrated`): stores on Plus move to Pro; unpaid Plus requests are cancelled, paid ones become Pro; plans and package prices start from the new defaults (Basic 10, Pro 20); a Plus commission moves to Pro; the offer, 6-month % and late days get their defaults. Everything else in Prices stays.
- Server must have: nothing new. Set the app launch day on the Prices page when the app is published.

## 1.47.0 — 2026-12-21
For dashboard 1.47.0. No app change.
- **WhatsApp messages are service messages, not adverts** (owner, 2026-12-21: "I don't need this for marketing"). Meta had classed the first templates as Marketing (more expensive, and people can mute them). New Utility templates with clearer words: `lavish_order_info` (customer messages about an order: order number, status, text, "See my order" button), `lavish_account_notice` (store messages and customer messages without an order), `lavish_gift_notice` (gift receiver). Words in `docs/WHATSAPP_GIFTS.md`. The old names still work by setting `WHATSAPP_ORDER_STATUS_TEMPLATE`, `WHATSAPP_ORDER_TEMPLATE`, `WHATSAPP_GIFT_TEMPLATE`.
- Server must have: the three new templates approved by Meta.

## 1.46.0 — 2026-12-21
For dashboard 1.46.0. Built on 1.45.0 (Expenses); was prepared as 1.44.0. Brings in the WhatsApp work of PR #19 (was numbered 1.18.0; #17 is replaced too). Adds table `whatsapp_messages`, made automatically at start. No app change; every app version works.
- **WhatsApp from the Lavish Look number** (owner, 2026-12-21: "the vendor … receives it immediately in his WhatsApp … from my number"). Everything is sent from the one number in the server `.env` (`WHATSAPP_PROVIDER=360dialog`, `WHATSAPP_TOKEN`), so it keeps working in the WhatsApp Business app on the phone (coexistence). Until the key is there nothing is sent and everything works as before.
- **Stores:** every store notification also goes to the store's Phone (else Contact number) on WhatsApp: new order (after a gift's size/address is in), new problem/complaint and every chat message on it, Lavish's decision, delivery steps from the driver, payouts and package payments.
- **Customers:** every app notification also goes to WhatsApp (order placed, being prepared, on its way, delivered, cancelled, delivery on the way / couldn't deliver, gift sent / chosen / address added, problem answers, refunds, chat messages), to the mobile on the account (else the mobile typed at checkout). Guests (no app account) get the order messages on the order's mobile. The gift receiver still gets the gift template (`lavish_gift`), never the buyer's messages. "New in" from followed stores is off on WhatsApp unless the admin turns it on.
- **Store's new order** (owner: "each vendor receives his invoice and the details … the client number … can contact him in WhatsApp"): each store in the order gets its own WhatsApp (template `lavish_store_order`) with a PDF of its part (`GET /orders/:id/invoice.pdf?store=<vendorId>`, its own key, or the store signed in), the customer's name and mobile, the pieces and its total. Gifts say who it is for.
- **"See my order" button** (owner): the customer's order messages use template `lavish_order_status` (same words as `lavish_order_update` + a URL button `https://api.lavishlook.app/open/order/{{1}}`). New page `GET /open/order/:id` opens the app on the order (`lavish://order/<id>`, app 2.40.0), else the app store. Messages with no order (problem answers, ...) keep `lavish_order_update`.
- **Admin "Send to many" can also go on WhatsApp** (tick "Also send on WhatsApp", template `lavish_announcement`, Marketing). The numbers wait in a queue in the database and go out about 5 a second, never more than `WHATSAPP_DAILY_LIMIT` different people a day (default 250, Meta's limit until the business is verified; orders and gifts count too and go first). The rest goes the next day by itself (checked every minute). `GET /admin/broadcast` shows `whatsappProgress` (sent, waiting, failed) per send, `reach.whatsappCustomers` / `whatsappStores`, `whatsappReady`, `whatsappDailyLimit`. New columns `whatsapp_messages.payload`, `broadcast_id`, `sent_at`.
- **Complaints go through the app:** the customer's "Order placed" and "Delivered" WhatsApp end with how to report a problem in the app.
- **Invoice:** when an order is paid the buyer gets the invoice as a PDF on WhatsApp (template `lavish_order_invoice`). New `GET /orders/:id/invoice.pdf`: the customer (signed in), an admin, or anyone with the secret `key` from the WhatsApp message. English PDF; Arabic product names show as "Item".
- **Dashboard switches:** `GET/PUT /admin/messages` send `whatsappReady` and, per message, `whatsappOn` and `waOffByDefault`; save `waOff: true` to stop a message on WhatsApp (`waOn: true` for "New in"). WhatsApp sends the phone app words inside the approved template `lavish_order_update` ({{1}} title, {{2}} text).
- Each WhatsApp message is saved once in `whatsapp_messages` with `sent` / `failed` and Meta's reason. A failed send never stops an order.
- Server must have: the 360dialog API key and the new templates approved (`lavish_order_update`, `lavish_order_invoice`, `lavish_store_order`, English + Arabic; words in `docs/WHATSAPP_GIFTS.md`).

## 1.45.0 — 2026-12-21
For dashboard 1.45.0. Built on 1.43.0 (1.44.0 is kept for WhatsApp, PR #51, not merged). Adds tables `expenses` and `expense_payments`, made automatically at start. No app change.
- **Lavish Look's own expenses** (owner, 2026-12-21: "a page for expense, when I should pay, when it renews, what it costs, and add a new expense, e.g. marketing, Claude"). Admin only, under `/api/admin`:
  - `GET /admin/expenses` → `{expenses, payments, summary, categories, cycles, currencies, usdToOmr}`. Each expense: `name, provider, category (server|domain|whatsapp|email|marketing|ai|apps|design|other), amount, currency (OMR|USD), amountOmr, perMonthOmr, cycle (monthly|quarterly|halfyearly|yearly|2years|3years|5years|once), nextDue (YYYY-MM-DD), daysLeft, autoRenew, link, note, active, lastPaidOn`. `summary`: `perMonthOmr`, `perYearOmr` (active costs only), `dueSoon` (14 days), `overdue`, `next`, `paidThisYearOmr`. Dollars count as 0.3845 OMR (the rial's fixed rate).
  - `POST /admin/expenses`, `PATCH /admin/expenses/:id`, `DELETE /admin/expenses/:id` (its payments stay).
  - `POST /admin/expenses/:id/paid` `{paidOn, amount, reference, note, moveDate}` saves a payment ("invoice") and moves `nextDue` one cycle on from the date it was due (the 31st becomes the month's last day). A one-time cost is finished (`active: false`).
  - `DELETE /admin/expense-payments/:id`.
  - Every answer returns the whole list again. Nothing is prefilled: the amounts are typed in the dashboard, so no prices or accounts are in this public repository.

## 1.43.0 — 2026-12-21
For app 2.39.0. Built on 1.42.0. No new tables; no dashboard change (dashboard stays 1.42.0).
- **Only the gift's receiver can finish a gift** (owner, 2026-12-21: the sender opened the link and typed an address). Picking size/colour (`POST /gifts/:token/choose`) and typing the address (`POST /gifts/:token/address`) now need the customer signed in with the mobile the gift was sent to. Otherwise 403 with `code` `GIFT_SIGN_IN` (not signed in), `GIFT_ADD_MOBILE` (account has no mobile) or `GIFT_NOT_RECEIVER` (another mobile, e.g. the sender's).
- `GET /gifts/:token` (now reads the sign-in when sent) adds `receiverOnly: true`, `receiver` (`ok`, `sign_in`, `add_mobile`, `other_account` for whoever asked) and `phoneEnding` (last 2 digits of the receiver's mobile).
- **New gift web page** `/gift/<code>` in the app's look (white + purple): a closed gift card tied with a ribbon; tapping it unties the ribbon (bow flies off, hearts and sparkles), then shows the sender's message, the gift and its delivery, and three steps: download the app, sign in with the mobile ending in NN, open Gifts > Received gifts. The page has **no forms** any more; posts from a page opened before the update get "open the app" (403).
- Apps before 2.39.0 show the server's message ("Please sign in with the mobile number this gift was sent to") if someone other than the receiver tries.

## 1.42.0 — 2026-12-21
For dashboard 1.42.0 and app 2.38.0. Built on 1.41.0. No new table: the text is saved in `app_settings.policies`. Older apps keep their built-in text.
- **Customer policies edited by the admin** (owner, 2026-12-21: "I can modify them, add or delete something from my dashboard"). `GET /content/policies` (anyone) sends `{version, updatedAt, summary, sections}`; until the admin saves, it sends the original words (`lib/policiesDefault.json`, the same text as app 2.35.0). Admin: `GET /content/policies/admin`, `PUT /content/policies` (`askAgain: true` raises `version`), `POST /content/policies/reset` (original words, same version). Sections have `id, icon, titleEn/Ar, items`; a line is `note | heading | paragraph | bullet | row | step` with `textEn/Ar` (+ `boldEn/Ar` for bullet, `detailEn/Ar` + `badgeEn/Ar` for row). Limits: 20 sections, 80 lines each, 8 first-page points (`lib/policies.js`).

## 1.41.0 — 2026-12-21
For dashboard 1.41.0. Built on 1.39.0 (1.40.0 is kept for the Lavish Business app, PR #47, not merged). Adds columns `vendors.fee_overrides`, `vendors.fees_until`, `store_payments.covers_until`, made automatically at start. No app change; older apps keep working.
- **Commission per package** (owner, 2026-12-21: "I will make 3 plans"). Prices now has `commission: {basic, plus, pro}` (% of each sale, `null` = the normal commission). A store's commission is: its own rate, else its package's, else the normal one (`lib/fees.js`). New orders freeze it as before.
- **A store's own fees** ("extension for fees"): `PUT /subscriptions/:vendorId` takes `fees: {commissionRate, planPrice, services: {delivery, packing}, until, note}`. Empty = the normal fee. `until` is the last day they apply; after it the store pays its package's normal fees again. Its own package price is charged when it renews that package; delivery/packing use its own price on new orders. The store gets "Your Lavish fees changed" when they change.
- **Free time on a package:** `POST /subscriptions/:vendorId/extend` `{months, days, note}` moves "paid until" forward (from the current end, or today). It is kept in the store's payments as `method: gift`, amount 0. The store is told.
- **Payments list for the admin:** `GET /subscriptions/payments?status=pending|paid|applied|cancelled` = every store payment with store name, what it is for, amount, how, status, `coversUntil`, plus `counts` and `received`. Card payments still waiting are checked with Thawani first.
- `GET /subscriptions/me` (and the admin's) now has `fees` (commission and where it comes from, package price and normal price, service prices, own fees with until/note); each package carries `normalPrice` and `commissionRate`. Package payments keep `coversUntil` once turned on.

## 1.39.0 — 2026-12-20
For dashboard 1.39.0 and app 2.36.0. Built on 1.38.0. Adds table `problem_messages`, made automatically at start. Older apps keep working.
- **Each problem is a chat** (owner, 2026-12-20: "the customer's messages on one side, the store's on the other"). `POST /problems/:id/messages` `{text, photos}` from the customer, the store or the admin (shown as Lavish). Text up to 1000 letters, up to 4 photos uploaded to `/upload` first, 60 messages an hour. The customer and the store can write while the problem is open; Lavish can always write.
- Every problem now has `chat` (oldest first) and `canMessage`. `chat` holds the typed messages and the steps saved on the problem, so older problems read the same way: `{id, from: customer|store|lavish|system, kind, text, photos, at}` with `kind` `report` (+ `reason`, `wants`), `answer` (+ `action`, `amount`), `message`, `escalated`, `decision` (+ `outcome`, `amount`, `paidBy` for store and admin), `accepted`, `auto`, `closed_by_store`, `withdrawn`, `refund_sent` (+ `amount`, `reference` for store and admin).
- What the customer writes when asking Lavish to help is now a chat message (it was added to the report text before).
- Notifications (words editable in Messages): new `problem_message` (customer phone, when the store or Lavish writes) and `store_problem_message` (store bell, when the customer or Lavish writes). Admins get "New message" while Lavish is deciding.

## 1.38.0 — 2026-12-20
For dashboard 1.38.0 and app 2.34.0 / 2.35.0. Adds columns `orders.gift_recipient_address`, `orders.gift_address_at`, `orders.gift_anonymous`, made automatically at start. Older apps keep working.
- **The gift's receiver types the delivery address** (owner, app 2.34.0). `GET /content/home` sends `giftAddressByRecipient: true`. `POST /orders` with `gift.recipientAddress: true` saves no buyer address (only when some store in the order delivers; all-pickup gifts need none). `order.gift` returns `recipientAddress`, `waitingForAddress`, `addressAt`, `anonymous`. `GET /gifts/:token` returns `needsAddress` (never the address itself: the buyer has this link too).
- `POST /gifts/:token/address` `{address, city, latitude?, longitude?}` saves it once (error codes `GIFT_ADDRESS_ADDRESS`, `GIFT_ADDRESS_DONE`) and returns `{gift}`. The gift web page `/gift/<code>` has the same form (no app needed). The map spot goes to the driver's page like a buyer's pin.
- **Stores wait** until the address is there (and the size, when the receiver picks it): no "New order" until then, and a store can't move the order (`GIFT_WAITING_FOR_ADDRESS`). The buyer gets "<name> added the address 🎁".
- **Send anonymously:** `gift.anonymous: true` saves no sender name (not even the account's name); the receiver sees "From someone who thinks of you".
- **No fast delivery** (owner, 2026-12-20): an old app's `shippingOption: "express"` is charged as normal delivery (OMR 1.500). Stores have Delivery (their own price) and Pickup only.
- **No delivery times anywhere:** `fulfillment.deliveryEta` is always null. New `fulfillment.deliveredBy`: `store` (the store delivers itself) or `lavish` (Lavish's delivery service is on for that store).
- Store order lists carry `delivery_lat` / `delivery_lng` for a map link.

## 1.37.0 — 2026-12-20
For dashboard 1.37.0 and app 2.33.0. Built on 1.35.0 (PR #41); 1.36.0 is kept free for the loyalty cards built at the same time. Adds table `order_problems` and columns `order_items.refund_amount`, `payouts.refunds`, made automatically at start. Older apps keep working.
- **Order problems (complaints, returns, refunds), per order item** (owner, 2026-12-20). `POST /problems` (customer, own paid order): `{orderId, itemId, reason, wants, details, photos}`. Reasons: `not_arrived`, `wrong_item`, `damaged`, `not_as_described`, `wrong_size`, `missing_parts`, `other`; wants: `refund`, `replacement`, `return`. Before delivery only `not_arrived` (or `other`); after delivery for `returnDays` days. One open problem per item. Up to 4 photos, which must be uploaded to `/upload` first (customers may now upload, 30 photos an hour).
- **Steps:** `open` (the store must answer within `storeDays` working days, Friday and Saturday skipped) → the store answers `POST /problems/:id/answer` `{action: refund|replacement|reject, amount, message}` (a full refund, or the replacement the customer asked for, closes it at once; "no" needs a reason) → `answered`: the customer `POST /:id/accept` or `POST /:id/escalate` (also allowed when the store is late) → `escalated`: the admin `POST /:id/decide` `{outcome: refund|replacement|rejected, amount, paidBy: store|lavish, note}`. The admin can decide at any step. The customer can `POST /:id/withdraw`. Answers the customer leaves alone for `customerDays` days are accepted automatically (checked every hour and when the list is read).
- **Money:** while a problem is open, that item's money is **held** (not paid to the store; `held` in statements, payout status `held`). A refund is taken from the store: from the item itself when not paid out yet (`order_items.refund_amount`; no commission on refunded money), otherwise from the store's **next payment** (`refundsToTakeOff` in statements, taken off in `POST /payouts/settle`, listed in `GET /payouts/:id/lines` as `refundsTakenOff`, on the PDF invoice as "Refunds to customers"). `paidBy: lavish` makes Lavish pay it (shown in the order split as `lavish.refunds`). The customer's money is sent back by the admin in the Thawani merchant portal, then `POST /problems/:id/refund-sent` `{reference}`.
- `GET /problems` (customer: own; store: its own; admin: all; `?status=active|closed|refund_to_send|open|...`) with `counts` and `rules`. `GET /problems/rules` (public), `PUT /problems/rules` (admin): `returnDays` 7, `storeDays` 2, `refundDays` 5, `customerDays` 3 by default.
- `GET /orders/:id` items carry `problem` (latest) and, for the customer, `report: {ok, reasons, until}`.
- Notifications (words editable in Messages): customer `problem_answered`, `problem_resolved`, `problem_refund_sent` (phone app); store `store_problem_new`, `store_problem_decided` (dashboard bell, no email); admins get "Problem reported" and "Customer asks Lavish to decide".

## 1.35.0 — 2026-12-17
For dashboard 1.35.0 and app 2.30.0. Built on 1.32.0 (store plans); numbered above open PRs #39 (1.33.0) and #40 (1.34.0). Adds columns (vendors.plan_until, vendors.services, orders.gift_fee, order_items.service_fee, payouts.services) and table `store_payments`, made automatically at start. Older apps keep working.
- **Prices in one place** (`GET/PUT /admin/prices`, setting `prices`): gift fee, monthly price of each package (Basic, Plus, Pro), Lavish services per order (`delivery`, `packing`), monthly price of single features (`page_builder`, `promo_codes`, `follower_alerts`, `delete_reviews`, `analytics`) and the commission %. All prices start at 0 until the admin saves them.
- **Gift fee:** a gift order adds `gift_fee` to the total (customer pays it, Lavish keeps it). `POST /orders` returns `giftFee`; `GET /content/home` sends `giftFee` so the app can show it before ordering. Thawani gets a "Gift service" line.
- **Store subscriptions** (`/subscriptions`, owner 2026-12-17: the store pays first, then the admin turns it on). Store: `GET /subscriptions/me` (package, paid until, features, services, prices, payments), `POST /subscriptions/me/requests` `{kind: plan|feature|service, item, months}` returns a Thawani `paymentUrl` when there is something to pay; `POST /me/requests/:id/pay` (pay again) and `/cancel`. Thawani returns to `/subscriptions/thawani/return`, which checks the payment with Thawani and sends the store to `<dashboard>/subscription?payment=paid|checking|cancelled`. Admin: `GET /subscriptions` (every store + open requests), `GET/PUT /subscriptions/:vendorId` (`plan`, `planUntil`, `features`, `services`), `POST /subscriptions/:vendorId/payments` (money received another way, `apply: true` turns it on at once), `POST /subscriptions/payments/:id/apply` (turn on; a package moves "paid until" forward by the months paid) and `/cancel`. Admins get a notification when a store asks and when it pays; the store gets one when it is turned on.
- **Lavish services:** a store with Delivery by Lavish (delivery orders only) or Packing & wrapping by Lavish has the service price taken from its weekly payment (`order_items.service_fee`, in payouts as `services`, on the payout invoice). The customer pays nothing extra. Orders show `fulfillment[vendorId].lavish: ["delivery", "packing"]` so the store, admin and app can see who delivers and packs.

## 1.34.0 — 2026-12-16
For dashboard 1.34.0 and app 2.28.0. New tables are added by themselves; older apps keep working (the order steps they read are still set).
- **Delivery tracking with a driver link.** When a store's parcel is ready it makes a delivery link (`POST /shipments {orderId, companyId | companyName | own, needCode}`) and sends it to the delivery company or driver by WhatsApp, or prints it as a QR code. One link per store per order. Pickup orders and unpaid orders get none.
  - The driver opens **`/d/<code>`** in any phone browser (no app, no sign-in, English and Arabic). It shows the receiver (name, phone, email; for a gift the gift's receiver, never the buyer), the address and map pin, the customer's note and "Paid online, collect nothing". No prices. The driver adds name, phone and company (kept on their phone), picks the arrival time, and moves the parcel: **Picked up → On the way → Delivered**, or **Couldn't deliver** (reason + new time).
  - **Live location** while on the way: sent every 20 s while the page is open; the customer sees only the last point; it stops at Delivered, when turned off, after 10 minutes without news, or 6 hours after pick-up, and is deleted then.
  - **Delivered needs a photo** (up to 3, made smaller on the phone first) and the receiver's name. With the store's **delivery code** on, the driver also types the 4 numbers the customer sees in the app (5 wrong tries lock it for 15 minutes).
  - The order lines still get the old steps for older apps: Ready = Preparing, Picked up / On the way / Couldn't deliver = With delivery, Delivered = Delivered.
  - **Safety:** the code in the link is 32 random characters. An address that tries 20 unknown links in 10 minutes is blocked for 10 minutes; each link is rate limited. A link reaches only its own parcel, ends 2 days after delivery, and the store or admin can stop it or make a new one (the old one stops). Pages are `noindex`.
- **Customers manage the delivery in the app** (owner, 2026-12-16: no link for the buyer): `GET /orders/:id` now has `shipments` (step, driver, time, live location, delivery code, photos, history, never the link). `GET /shipments/:id/track` for the live map, `PATCH /shipments/:id/customer {etaFrom, etaTo, note}` to change the time or leave a note for the driver. New optional `deliveryLocation: {lat, lng}` on `POST /orders` puts a pin on the driver's map.
- **Gift page** (`/gift/<code>`) shows each parcel's step, driver, time, live map link and delivery code to the gift's receiver.
- **Messages:** new `delivery_on_way` and `delivery_failed` to customers (phone app), and `store_delivery_update` to the store's bell when the driver picks up, delivers or can't deliver. Words are editable in the dashboard "Messages".
- **Dashboard API:** `GET /shipments?status=open|late|failed|delivered|all&q=` (store: its own; admin: all, plus `stats` and `companies`), `GET/PATCH /shipments/:id`, `POST /shipments/:id/link`, `/stop-link`, `/cancel`. Delivery companies: `GET/POST /delivery-companies`, `PATCH/DELETE /delivery-companies/:id` (a store's own, or shared by the admin with every store).
- New env (optional): `DELIVERY_LINK_BASE`, the site that serves `/d/<code>` (default `GIFT_LINK_BASE`, then `PUBLIC_URL`).

## 1.33.0 — 2026-12-16
For dashboard 1.33.0 and app 2.28.0. New database columns are added by themselves; older apps keep working.
- **The gift's receiver picks size and colour.** `POST /orders` takes `gift.recipientChooses: true`; lines may leave `size`/`color` empty. Only kept when a line really has an open size or colour (`orders.gift_recipient_chooses`, `gift_chosen_at`).
- Gift page (`/gift/<token>`, web, no app needed) and `GET /api/gifts/:token` show `needsChoice` and per piece `choose: { sizes: [{name, available}], colors: [{name, hex}] }`, never prices when hidden. The receiver confirms with a simple form, or `POST /api/gifts/:token/choose` `{ items: [{ id, size, color }] }` (sold-out sizes refused, saved once, 20 tries a minute).
- **Stores wait:** no "New order" notification or email to the store until the receiver confirms; then the store is told and the buyer gets "Sara chose the size 🎁" (`gift_chosen`). A store can't move the order (except cancel) while it waits (`400 GIFT_WAITING_FOR_CHOICE`). `order.gift` has `recipientChooses`, `chosenAt`, `waitingForChoice`.
- **"You received a gift" reaches the receiver even later.** New `PATCH /api/auth/me` `{ name, phone }` for customers. When a customer's phone signs up for push (`POST /notifications/devices`) or their mobile changes, paid gifts to that mobile from the last 30 days (not delivered or cancelled) send "You received a gift" once (`catchUpGifts`). A gift to the buyer's own number now notifies them too (they were skipped before).
- Version note: numbered above open PRs #36 (1.31.0) and #38 (1.32.0); renumber if merged in another order.

## 1.32.0 — 2026-12-15
For dashboard 1.32.0 and app 2.26.0. Adds columns (vendors.plan, vendors.feature_overrides; coupons.starts_at, product_ids, audience, max_uses, once_per_customer, created_by, created_at), made automatically at start. Older apps keep working. Numbered above open PR #36 (1.31.0).
- **Store plans (subscriptions).** Three plans, Basic, Plus and Pro (`GET/PUT /admin/plans`, setting `store_plans`), each with features and a product limit. Features: `promo_codes`, `page_builder`, `delete_reviews`, `analytics`, `show_stock`, `old_price`, `customer_notes`, `follower_alerts`. A store gets `plan` and optional exceptions (`PATCH /vendors/:id` with `plan` and `features: {key: true|false|null}`, admin only). Admin and the store itself see `plan`, `planName`, `features`, `featureOverrides`, `maxProducts`.
- **Nothing changes for existing stores**: a store with no plan keeps everything as before. Stores whose admin had turned on "design store page" or "delete reviews" keep them (moved into exceptions once, setting `plans_migrated`). `pageBuilder` and `canDeleteReviews` still work and follow the plan.
- What the plan controls: stores without `promo_codes` can't make codes (403 `FEATURE_NOT_IN_PLAN`) and their own codes stop working (they may still pause or delete them); without `analytics`, `GET /analytics` is 403 for the store; without `show_stock` / `old_price` / `customer_notes`, customers don't see the stock count, old price or note box (the store and admin still see their settings); without `follower_alerts`, no "New in" pushes; `maxProducts` stops a store adding more (403 `PRODUCT_LIMIT`; the admin can still add). New stores get the plan chosen in the form or the default plan.
- **Discount codes** (one set of rules for the cart check and the order, `lib/coupons.js`): `starts_at` and `ends_at` (date and time; older codes with only a date end at the end of that day in Oman), `product_ids` (only these products; a store may pick only its own), `audience` `everyone` | `customers` (signed-in customers who already paid for an order from that store, or from Lavish Look for a Lavish-wide code), `max_uses` (paid orders) and `once_per_customer`. A store code's discount is paid by the store, only on the lines it covers. `GET /coupons` adds `state` (live, scheduled, paused, expired) and `used`.
- `POST /coupons/validate` accepts `items: [{productId, quantity}]` (prices from the server) for the exact amount, and answers with `code` (NOT_STARTED, EXPIRED, NO_ELIGIBLE_ITEMS, SIGN_IN, NOT_A_CUSTOMER, ALREADY_USED, USED_UP, MIN_PURCHASE), plus `vendorId`, `productIds`, `endsAt` on success. Apps that send only `total` still work.

## 1.31.0 — 2026-12-14
For dashboard 1.31.0 and app 2.23.0. No database changes; older apps keep working.
- **Photo wall shapes.** `photo_wall` blocks now have `columns` 2, 3 or 4 (across) and `rows` 1 to 10 (down). The wall holds columns × rows photos (at most 30); `limit` follows the shape and hand-picked lists are cut to it. Older saves without `rows` keep their count. `GET /vendors/:id/page` sends `rows` too. Apps before 2.23.0 show a 4-across wall as 3 across (the same photos).

## 1.30.0 — 2026-12-13
For dashboard 1.30.0 and app 2.22.0. No database changes; older apps keep working.
- **Uploaded photos are kept by phones and browsers** (`Cache-Control: public, max-age=31536000, immutable` on `/uploads`). Every upload has a new unique name and is never changed, so the app and dashboard don't download the same full-size photo again. Photos themselves are stored exactly as uploaded (the server never shrinks or re-saves them).

## 1.29.0 — 2026-12-13
Demo data only; no API or database changes. Dashboard stays 1.28.0.
- **Demo store Home designs:** `npm run demo:pages` (or `node scripts/seed-live-demo.js pages`) turns on store Home for 4 demo stores and gives each a design built from its own product photos: Noor Abayas (wide banner, new products, photo wall 3 per row, 2 banners side by side, tall best sellers), Layali Couture (3 banners together, signature piece, photo wall 2 per row, new in), Rose & Linen (photo walls with a banner in the middle) and Glow Muscat (2 banners, offers, banner in the middle, photo wall). `pages off` turns them off again. Only `v-demo-*` stores are touched; a database backup is made first. `demo:add` now adds these designs too, and `demo:remove` still removes everything.

## 1.28.0 — 2026-12-13
For dashboard 1.28.0 and app 2.20.0. No database changes; older apps keep working.
- **No more "mostly products" rule** (owner, 2026-12-13): a store's design can be any mix of blocks, even banners only. In app 2.20.0 the design is the store's own **Home** tab and all products are in the **Collection** tab, so a store doesn't need many products. The admin switch per store (`pageBuilder`) still turns it on or off.
- **New block `photo_wall`:** product photos touching, no gaps or words, like Instagram. `columns` 2 or 3 per row, same product sources as other blocks, up to 30 products. Apps before 2.20.0 skip it.

## 1.27.0 — 2026-12-13
For dashboard 1.27.0 and app 2.19.0. No database changes; older apps keep working.
- **Store page: 2 banners side by side.** Banner rows can be `layout: "two"` (2 banners). Older apps show them one under the other.
- **Banner row width:** `width: "full"` (default) or `"inset"` (in the middle of the screen).
- **Where the Collection goes:** `options.collection` = `start` | `end` | `off`. `showAllProducts` is still sent (false only for `off`) for apps before 2.19.0, which always put it at the end. Old saved layouts keep their choice.
- **Send to many:** the "Sent before" list keeps the link, and a resend is marked with `resendOf` (the time of the first send).

## 1.26.0 — 2026-12-13
For dashboard 1.26.0. No database changes; apps need no update.
- **Store pages must be mostly products** (owner rule). `PUT /vendors/:id/page-layout` refuses a layout where the visible banner rows are not fewer than the product blocks (`400 TOO_MANY_BANNERS`), or where two banner rows sit next to each other (`400 BANNERS_TOGETHER`). Hidden blocks don't count. `GET /vendors/:id/page` applies the same rule after empty product blocks are left out (e.g. nothing on sale), dropping the extra banner rows, so the app never shows a page of only banners.

## 1.25.0 — 2026-12-13
For app 2.18.0 and dashboard 1.25.0. No database changes.
- **Notification icons.** Every phone push now names the app's icon for its kind of message (`android.notification.icon` = `ic_notif_<sign>`, colour `#9255C8`): a cute rounded LL logo with a sign inside: gift = present with a pink bow, new order / order placed = bag with a heart, preparing = dress, on the way = van, delivered = check with sparkles, cancelled = cross, new products from a followed store = sparkles, payouts = banknote + coin, announcement = megaphone with hearts, offers = tag with a heart, anything else = heart. Mapping in `src/lib/notifIcons.js` (generated by flutter_app `tool/notif_icons/build.mjs`, the one drawing for app, phone and dashboard). Apps before 2.18.0 don't have the icons; Android then shows the default icon, nothing breaks. iPhones always show the app icon (Apple rule).

## 1.24.0 — 2026-12-13
For dashboard 1.24.0 and app 2.17.0. Older apps keep working (only new routes and one new vendor field).
- **Store page design.** New vendor columns `page_builder_enabled` (admin switch, default off) and `page_layout` (JSON), added automatically. Vendors now include `pageBuilder: true|false`; `page_layout` is never sent with the vendor.
  - Admin turns it on with `PATCH /vendors/:id { pageBuilder: true }` (a store sending it is ignored).
  - `GET /vendors/:id/page-layout` (store owner or admin): `{ enabled, saved, blocks, options }`.
  - `PUT /vendors/:id/page-layout { blocks, options: { showAllProducts } }` (owner or admin). A store whose switch is off gets `403 PAGE_BUILDER_OFF`. Max 30 blocks. Types: `products_tall` (max 20), `products_grid` (max 40), `banners` (`layout` one|three, `align` left|right, words and colours like home banners). Sources: newest, manual, best_selling, most_liked, on_sale. Hand-picked products and banner links must be the store's own products (others are dropped).
  - `GET /vendors/:id/page` (public, for the app): `{ enabled, blocks, options }`, blocks filled with products; empty blocks left out; `enabled: false` when the switch is off or nothing is saved. Turning the switch off keeps the layout.
- **"Surprise me" widget.** `GET /content/widget/random?count=1-24` (default 12; customer token optional): `{ mode: following|all, storeCount, products }` with `vendor_name` on each product. Random products with a photo from the stores the customer follows; guests, customers who follow nobody, or whose stores have nothing for sale get random picks from the 60 newest products (`mode: all`). Not cached.

## 1.23.0 — 2026-12-12
Security. For dashboard 1.23.0. Apps keep working; customers stay signed in.
- **Hidden admin door.** New setting `ADMIN_DOOR` (secret word, only in `.env`). When set, admin accounts can sign in only when the request has the header `X-Lavish-Door: <word>`, which only the admin dashboard build sends. Anywhere else an admin gets "Invalid credentials", same as a wrong password.
- **Admin email code.** After the password, admins get `{ needsCode, challenge, sentTo }` and a 6-digit code by email. `POST /auth/login/code { challenge, code }` gives the token. 10 minutes, 5 wrong tries, works once, 15 tries per 15 min per network. `ADMIN_EMAIL_CODE=off` turns it off (emergency only). No code when email is not set up (local tests).
- **Sign-ins end.** Admin tokens last 12 hours (`JWT_EXPIRES_ADMIN`), store tokens 14 days (`JWT_EXPIRES_VENDOR`). Old admin/store tokens without an end date are refused once (`401 SESSION_ENDED`), so everyone on the dashboards signs in again after the deploy. Customer tokens unchanged.
- **Sign out everywhere.** New column `users.token_version` (added automatically). Changing the password, an admin setting a new password, a role change or disabling the account ends all other sign-ins. `POST /auth/change-password` now also returns a fresh `token` for the device that changed it.
- **Stronger passwords** for new passwords: 8 characters for customers, 10 for stores and admins (`lib/passwords.js`). Existing passwords keep working.
- **Guest orders are no longer matched by email.** Emails are not verified, so someone could sign up with another person's email and see their guest orders (address, phone). Orders now belong only to the account that placed them; saved cards the same.
- Login takes the same time for an unknown email and a wrong password, so nobody can test which emails have accounts.

## 1.22.0 — 2026-12-12
For dashboard 1.22.0 and app 2.15.0. Older apps keep working (only new routes). No database changes (one new setting, `phone_widget`).
- **Phone home screen widget.** `GET /content/widget` (public): `{ look: white|black|purple, titleEn, titleAr, showPrice, showOldPrice, showStore, allowFollowing, banner, products }`. `products` = up to 4 public products from the chosen source (newest, trending, best_selling, most_liked, on_sale, store, manual). `banner` = the admin's own picture, the first live ad, or null (with `image_url`, `link`, title/subtitle/button words EN+AR and `style` colours).
- `GET /content/widget/following` (customer): the followed store with the most new products: `{ store, newCount, products }` (store null when the customer follows nobody).
- Admin: `GET /content/phone-widget` (settings + what the widget shows now) and `PUT /content/phone-widget` (cleans every field: max 4 products, safe links only, unknown values = defaults).

## 1.21.0 — 2026-12-12
For app 2.14.0 and dashboard 1.21.0. Older apps keep working (fields are only added). Numbered 1.21.0 because 1.18.0 (WhatsApp, PR #19), 1.19.0 (notifications) and 1.20.0 (banner words and colours) are taken; whichever merges later fixes package.json/CHANGELOG/db.js column list.
- **Customers follow stores.** `POST /vendors/:id/follow { alerts }` (default bell on), `PATCH /vendors/:id/follow { alerts: true|false }` (bell on/off), `DELETE /vendors/:id/follow`, `POST /vendors/:id/follow/seen` (customer opened the store). Customers only; hidden/pending stores give 404. Each answers `{ followerCount, following, alerts }`.
- `GET /vendors/following` (customer): `{ stores: [{ vendor, alerts, followedAt, newCount }] }`; `newCount` = live products added since the customer last opened the store.
- `GET /vendors/:id` now has `followerCount`, `following`, `alerts`; `GET /vendors` has `followerCount` (and `following` for a signed-in customer).
- **"New in" alerts.** Every 2 minutes the server checks for stores with new live products. Once a store has not added anything for 10 minutes, its followers with the bell on get ONE notification ("Atelier Nova · New in: 3 new piece(s) just landed: …"), in the app list and as a phone push (type `store_new_products`, data `vendorId`, `productId` when it is one product). At most one alert per store every 3 hours (later products are in the next one). Settings: `FOLLOW_ALERT_CHECK_MINUTES` (0 = off), `FOLLOW_ALERT_WAIT_MINUTES`, `FOLLOW_ALERT_GAP_HOURS`. Old products are never announced.
- The words are in the dashboard "Messages" page (`store_new_products`).
- Store stats (`GET /vendors/:id/stats`) have `followers: { total, withAlerts, newInPeriod }`.
- Database: new table `store_follows`, new column `vendors.followers_notified_at`. Added automatically; nothing existing changes.

## 1.20.0 — 2026-12-12
For dashboard 1.20.0 and app 2.13.0. Older apps keep working (they show the usual white words).
- **Banner colours.** Ad banners (promos) have `text_color`, `cover_color`, `cover_strength` (0-100) and `button_color` (new columns, added on start). Set with `textColor`, `coverColor`, `coverStrength`, `buttonColor` on POST/PATCH (`#RRGGBB`; anything else = the usual colour). `/content/home` and `/content/promos` send them as `style: {textColor, coverColor, coverStrength, buttonColor}` with the defaults filled in (white words, black cover at 68, white button).
- **Home page banners** (banner slider, 2 banners, full-width banner) now also keep `subtitleEn`, `subtitleAr`, `ctaEn`, `ctaAr` and the same `style`.

## 1.19.0 — 2026-12-12
For dashboard 1.19.0. No app change needed (app 2.12.0 works). Run `npm install` when deploying (new package `pdfkit`). No database changes.
- **Customers get the phone app only, no emails.** Order placed, preparing, on its way, delivered, cancelled and gift messages go to the app list and as a phone notification (shows even when the app is closed). Customer emails are no longer sent.
- **Stores get exactly two emails:** "New order" when a customer pays, and "We paid you" after the admin marks a payment as paid, with a PDF invoice attached (`Lavish-Look-payment-<ID>.pdf`: period, bank reference, one line per order, sales, commission, paid). Stores still see both in the dashboard bell.
- **No more payout reminder emails** to the admin or stores (the dashboard bell still reminds the admin).
- **WhatsApp is off** in the server for now (switch `WHATSAPP_ON` in `src/lib/messageTexts.js`; WhatsApp PR comes later).
- **Message words per channel.** `GET/PUT /admin/messages` now also has the email subject, heading and text (`emailSubjectEn/Ar`, `emailHeadingEn/Ar`, `emailBodyEn/Ar`) and WhatsApp text (`waBodyEn/Ar`), plus Send switches `appOff` / `emailOff`. New message `store_payout_paid`.
- **Send to many.** `POST /admin/broadcast { to: customers|stores|everyone, titleEn, titleAr, bodyEn, bodyAr }` puts a message in every customer's app (and phone) and/or every store's dashboard bell. Demo accounts and demo stores are left out. `GET /admin/broadcast` shows how many it reaches and the last 20 sent.
- Emails now have the Lavish Look header (LL logo, black to purple) and purple buttons.

## 1.17.0 — 2026-12-12
For dashboard 1.18.0 and app 2.12.0. Older apps keep working (new fields are only added).
- **Arabic for what the admin writes.** Categories and store tags have `name_ar`; ad banners have `title_ar`, `subtitle_ar`, `cta_ar` (in `/content/home`, `/content/promos`, `/content/categories`, `/content/vendor-tags`). Set with `nameAr` / `titleAr`, `subtitleAr`, `ctaAr` on POST/PATCH. Empty = the app shows the English words. Home page block titles and banners were already in both languages.
- Once, on start: categories and store tags with a common name (Abayas, Dresses, Makeup & Beauty, Women, Men...) get their Arabic name filled in. The admin can change it.
- **Renaming a store tag renames it on every store** that has it (before, those stores lost the tag in the app's filter).
- **Message words (admin).** `GET /admin/messages` and `PUT /admin/messages { texts: { <key>: { titleEn, titleAr, bodyEn, bodyAr } } }` (empty field = our words). Customer messages (order placed, preparing, on its way, delivered, cancelled, gift received, gift sent, gift link) and the store's "New order". The same words are used for the app notification list, the phone notification and the customer emails (subject, heading and first line). Words like `{order}` are filled in. WhatsApp texts are not here (Meta approves them).
- **Products carry their rating**: `rating` (average stars, 0 = no reviews) and `review_count`. The app's rating pill on the product page needed this.
- `npm run demo:arabic`: gives the 4 demo banners their Arabic text (only fills empty fields).
- Database: new columns `categories.name_ar`, `vendor_tags.name_ar`, `promos.title_ar`, `promos.subtitle_ar`, `promos.cta_ar`. Added automatically; nothing existing changes.

## 1.16.0 — 2026-12-12
For app 2.10.0 (app 2.9.0 also works). No database changes.
- **Demo stores you can take out again.** New script `scripts/seed-live-demo.js` (`npm run demo:add -- --logins FILE`, `npm run demo:remove`, `npm run demo:status`). It backs up the database first, then adds 10 stores (4 abaya, 2 dress, 2 makeup, 2 clothes) with logos, cover photos and 66 products (photos downloaded once into `uploads/demo-*`), 40 demo customers, about 90 days of paid orders with order steps, store visits and product views, reviews, paid weekly store payments (last week left to pay), 4 home page ads, 5 categories and a full home page layout. Store logins are `<name>@demo.lavishlook.app`; their random passwords are only appended to the `--logins` file. `remove` takes out everything it added (ids `v-demo-*`, `p-demo-*`, `cat-demo-*`, `tag-demo-*`, `promo-demo-*`, `demo-pay-*`, `demo-rev-*`, accounts and orders of `@demo.lavishlook.app`), subtracts the visits it added and puts the earlier home page layout back.
- **No emails to demo accounts.** The server never emails an address ending in `@demo.lavishlook.app` (or `@demo.test`).
- **Stock stays private.** When a store has not turned on "Show the stock count", a customer ordering more pieces than are left gets "Not enough pieces of … left" without the number.

## 1.15.0 — 2026-12-12
For app 2.9.0 and dashboard 1.17.0. Older apps keep working (they still get `homeSettings`, `featuredVendors`, `featuredProducts`). Built on 1.14.0; the WhatsApp update (PR #19, 1.13.0) is separate: whichever merges second fixes package.json/CHANGELOG/db.js column list.
- **Home page built from blocks.** The admin builds the app home page in the dashboard "Home page" from blocks, any order, as many as they like: `banner_slider`, `stores`, `categories`, `banner_pair`, `banner_full`, `product_row`, `product_grid`. Saved in the `home_blocks` setting. Admin: `GET /content/home-blocks` (all blocks, hidden too, plus `counts`) and `PUT /content/home-blocks { blocks, options: { showProductName } }`. Unknown types are dropped, links must be `store:`, `product:` or `tag:`, at most 40 blocks, 20 products and 20 stores per block, 10 slider pictures.
- Product blocks fill themselves from `source`: `manual` (the admin's picks, in order), `newest`, `trending` (most viewed in the last 7 days), `most_liked`, `best_selling`, `on_sale`, `store` (one store's newest). Only live products of live stores.
- `GET /content/home` now also returns `homeBlocks` (visible blocks only, already filled with `products` / `vendors` / `banners`; empty blocks left out; an empty slider has `usePromos: true` = show the live ads) and `homeOptions: { showProductName }`.
- `GET /content/home/blocks/:id/products` = "See all": the picked products, or up to 100 for automatic blocks. 404 for hidden or unknown blocks.
- First time (nothing saved): the blocks start from the older home layout (ads, featured stores, categories, featured products) plus Trending, Most liked and New arrivals rows.
- **Old price for sales.** Products have `compare_at_price` (set with `compareAtPrice` on `POST`/`PATCH /products`; empty or 0 clears it; must be above the price, otherwise 400). Returned only when it is above the price. When a new price reaches the old price, the sale ends by itself.
- Database: new column `products.compare_at_price`. Added automatically; nothing existing changes.

## 1.14.0 — 2026-12-12
Built on 1.12.0; the WhatsApp update (1.13.0, PR #19) is separate and can be merged before or after.
- **Show the stock count (store's choice).** Products have `show_stock` true/false (set with `showStock` on `POST`/`PATCH /products`, off by default). When on, the app shows customers how many pieces are left; when off, only "In stock" / "Out of Stock". Other edits keep the choice.
- **Stores read their reviews.** `GET /reviews` now works for stores too and returns only reviews of their own products. Every review comes with `product_name`, `product_image`, `vendor_id`, `vendor_name`; the answer also has `canDelete` (always true for the admin).
- **Deleting reviews, with the admin's permission.** New store setting `canDeleteReviews` (admin only, off by default, set with `PATCH /vendors/:id`; a store sending it is ignored; never shown to customers). `DELETE /reviews/:id` works for a store only when it is on and only for reviews of its own products (403 `REVIEW_DELETE_NOT_ALLOWED` / 404 otherwise). The admin can delete any review, as before.
- Database: new columns `products.show_stock`, `vendors.can_delete_reviews` (both 0). Added automatically; nothing existing changes.

## 1.12.0 — 2026-12-10
For app 2.3.0+ (Lavish Look, purple design). Older apps keep working. Built on 1.10.0; the WhatsApp update (1.11.0, PR #17) is separate and can be merged before or after.
- **No more fixed 5% tax.** Tax is added only for stores the admin turned it on for (`taxEnabled`, `taxRate` % on the store, admin only), on that store's items after its own coupon. Orders return `taxAmount` (0 for most orders). The Thawani page shows "Tax" only when there is some.
- **Pickup or delivery per store.** Stores (and the admin) set `fulfillment: { delivery, pickup, deliveryFee, freeDeliveryOver, deliveryEta, pickupAddress, pickupHours }` with `PATCH /vendors/:id`; every store is returned with it (`deliveryFee` defaults to 1.5 when empty). `POST /orders` takes `fulfillment: { "<vendorId>": "pickup" | "delivery" }` (a store left out gets delivery when it offers it). The order returns `shippingAmount` (sum of the stores' delivery fees, 0 for pickup, 0 when over the store's free-delivery amount), `fulfillment` per store (mode, fee, tax, pickup address/hours) and each `vendorReceipts[id]` has `fulfillment`, `deliveryFee`, `taxAmount`. A store that does not offer the chosen way answers 400 `field: "fulfillment"`. Without `fulfillment` (older apps) the old flat `shippingOption` fee is used, as before.
- **Money split:** a store's own delivery fee and its tax are paid to that store with its sales (commission is only on sales). The older flat fee stays with Lavish. Payout statements and the order split show `delivery` and `tax`.
- **Customer notes.** Products have `allow_notes` (true/false, set with `allowNotes`). Order items take `note` (max 300) and save it only when the product allows notes; it comes back on the order for the customer, the store and the admin.
- **Sold out by the store.** Products have `sold_out` (`soldOut`) and `sold_out_sizes` (`soldOutSizes`, only sizes the product has). Every product now has `in_stock` true/false. Customers see `stock_quantity` 0 for a sold-out product (the store and admin still see the real count). Ordering a sold-out product or size answers 400.
- **`sold`** on every product: pieces sold in paid orders (cancelled lines not counted), for the app's Best-selling sort.
- **Product names at most 40 characters** (an Arabic letter or emoji counts as one). Older longer names can stay until the name is changed.
- Database: new columns `vendors.offers_delivery`, `offers_pickup`, `delivery_fee`, `free_delivery_over`, `delivery_eta`, `pickup_address`, `pickup_hours`, `tax_enabled`, `tax_rate`; `products.allow_notes`, `sold_out`, `sold_out_sizes`; `orders.fulfillment`; `order_items.note`, `delivery_share`, `tax_share`. Added automatically; nothing existing changes, and existing stores start as "delivery only, standard fee, no tax".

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
