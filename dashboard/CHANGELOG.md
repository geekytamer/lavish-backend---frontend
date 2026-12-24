# Dashboard changelog

## 1.60.0 (2026-12-24)
Needs backend 1.60.0.
- **The sign-in code comes by email** (owner, 2026-12-24). The words on the sign-in page, Forgot password, the new store card and the Users page now say the code is sent to the account's email, not to WhatsApp. The mobile field on a store or admin account is now just "Mobile (WhatsApp)".

## 1.59.0 (2026-12-23)
Works with any backend (1.59.0 changes the gift web page the same way).
- **New English font: Instrument Sans** (owner, 2026-12-23: "Arabic is good, but English not"), in the store dashboard and the admin dashboard. It replaces Manrope for all English text and Bodoni Moda for the big English titles (sign-in page, card titles), so English now uses one font, the same as the app (2.49.0).
- **Arabic is unchanged**: IBM Plex Sans Arabic for text and Amiri for big titles, with their own digits and spacing. An English word inside an Arabic page (a store or product name) is written in the new English font.
- The font is free to use (SIL Open Font License, `src/assets/fonts/OFL-InstrumentSans.txt`) and is now served from our own server, not from Google. Thmanyah Sans is still only inside the app, never on the web.

## 1.58.0 (2026-12-22)
Needs backend 1.58.0.
- **Signed out after 2 hours without use** (owner, 2026-12-22), in the store dashboard and the admin dashboard. If nobody presses, types, scrolls or moves the mouse for 2 hours, the dashboard closes by itself and shows the sign-in page with "You were signed out because nothing was done for 2 hours. Please sign in again." This also happens with the page left open, after closing and opening the laptop, and with "Keep me signed in". Working in one tab keeps the other tabs of the same browser open.
- The server checks the same 2 hours, so a copied sign-in stops working too.
- **Sign out** now ends the sign-in on the server at once.
- After this update everyone signs in once again.

## 1.57.0 (2026-12-21)
Needs backend 1.57.0.
- **Stores and admins choose their own username and password** (owner, 2026-12-21). The password you give a store or a new admin is only a first password. At the first sign-in the dashboard asks for a new username and a new password (10 characters or more), then for a 6-digit code sent to their WhatsApp. The code works for 2 minutes, with a countdown and "Send a new code". Nobody at Lavish can see the new password. After that they sign in with the username or the email.
- **Forgot password?** on both sign-in pages: type the email or username, get a code on WhatsApp, choose a new password.
- Until Meta approves the WhatsApp template `lavish_login_code`, and when an account has no mobile, the code goes to the account's email.
- **Users page:** a store or admin account shows its username and "Must choose own password" or "Own password". The form has "Mobile (WhatsApp) for the code". A password you type there for someone else is again only a first password. The button "Ask stores to choose own passwords" does it for every store that still uses a password you gave it (they are signed out and choose at the next sign-in).

## 1.56.0 (2026-12-21)
Needs backend 1.56.0.
- Loyalty cards → Lavish card: the words say that only the orders that add a stamp must be over the amount; the order that uses the reward can be any amount. English and Arabic.

## 1.55.0 (2026-12-21)
Needs backend 1.55.0. No change you can see: only the number moves with the server (it hides stores' plan and card fields from the public store list).

## 1.54.0 (2026-12-21)
Needs backend 1.54.0.
- **Problems:** when a problem is settled its messages and photos are deleted, and the chat shows "Settled: the messages and photos were deleted" with the date. The decision, the amounts and the refund reference stay. Chats where Lavish decided are kept 90 days first.
## 1.53.0 (2026-12-21)
Needs backend 1.53.0.
- **Store → My subscription: card and renewal box.** After a package is paid by card it says "Renews by itself", the day and the amount of the next charge, and the saved card ("Visa •••• 4242"). **Cancel subscription** asks first and says the package stays on until its end date; then the box says "Subscription cancelled" with **Keep my subscription** to undo. **Remove card** stops renewals and deletes the card. A renewal that did not go through shows a red line pointing to Pay now.
- **Admin → Subscriptions**: tag "Auto-renew" or "Cancelled by store" on each store; in Manage, one line about the saved card or the cancel, and Stop is offered at once for a cancelled package that ended.
## 1.52.0 (2026-12-21)
Needs backend 1.52.0.
- **Tailoring (تفصيل)** in Products → New / Edit product → Sizes: choose **Fixed sizes** (as before) or **Tailoring (made to measure)**. Tick the measurements you need, set the smallest and largest (cm), add your own measurement with an English and Arabic name, and set the tailoring price added to the product price. The garment picture customers see shows each chosen measurement with its number, and lights up the one you are editing.
- Orders: a tailored line shows "Tailoring" and every measurement (name and cm) under the product, also on the printed invoice.

## 1.51.0 (2026-12-21)
Needs backend 1.51.0.
- **Loyalty cards → Lavish card: "Each order must be over ___ OMR"** (owner, 2026-12-21). Only orders over this amount (products, not delivery) add a stamp and get the reward. Empty = any amount. The title says the whole rule, e.g. "Buy 5 times (each over 10 OMR), get 15% off order 6". English and Arabic.

## 1.50.0 (2026-12-21)
Needs backend 1.50.0. (1.48.0 is kept for the store plans work, 1.49.0 for Google and Apple sign-in.)
- **Discount codes (admin):** "Which stores and products" is now **All stores** or **Stores I choose** (tick the stores, with a search). Lavish Look pays the discount on its own codes. With one chosen store you can also pick its products. Older codes made for one store say "Older code: the store pays".
- **Who can use it:** All customers, Only returning customers, or **Customers I choose** (search by name, email or mobile; shows how many orders each person has). Stores only see people who bought from them.
- **Times each customer can use it:** Once, A set number, or As many as they like (this replaces the "Once per customer" switch).
- The list shows the stores, the chosen customers, the times per customer and who pays. The form says that one order takes one code, never two together.
- English and Arabic. Pictures: `/mnt/project-files/discount-codes/`.
## 1.48.0 (2026-12-21)
Needs backend 1.48.0.
- **Two store plans: Basic and Pro** (owner, 2026-12-21), no product limits. Every package card lists "Store page, orders, invoices and payouts" and "WhatsApp, email and app alerts".
- **Prices page**: offer price for each package, normal offer months (3), launch offer months (6) and the app launch day; "Paying 6 months at once" % (10); **Late payments** days for the yellow, orange and red flags and the Stop button; **Lavish services On hold** switch (on).
- **Store → My subscription**: 1 month or 6 months (save 10%); the offer price with the normal price crossed out and a line about the offer; "How it works" (pay by card, Lavish checks it, the package is on); a banner 5 days before the end, then yellow, orange or red once it ended, and "stopped". Lavish services are hidden while on hold.
- **Admin → Subscriptions**: new filter "Late or stopped", a late flag on each store (yellow, orange, red, "can stop"), the offer tag; in Manage, **Stop subscription** (asks first) when it is very late, and **Turn on again** for a stopped store.
- **New page Overview → Income**: where Lavish's money comes from by month: Basic and Pro subscriptions, commission on orders, delivery and packing, gift fee.
- English and Arabic.

## 1.47.0 (2026-12-21)
Needs backend 1.47.0.
- Messages → WhatsApp: the example shows the new service-message words ("Notice about your Lavish Look account").

## 1.46.0 (2026-12-21)
Needs backend 1.46.0. Includes the Expenses page of 1.45.0.
- **Messages → WhatsApp works** (owner, 2026-12-21). Once the Lavish Look number is connected on the server the tab says "WhatsApp is on". Pick **To customers** or **To stores**, and each message has its own **Send** switch. The words are the phone app words (change them in Phone app); the example shows the WhatsApp message as it arrives. "New products from a store the customer follows" is off until you switch it on.
- **Send to many → "Also send on WhatsApp"** (tick box, off by default): shows how many numbers it reaches, the cost (about US$0.034 a message, Meta's advert price for Oman), and that at most the daily limit of people get it per day (the rest goes the next day). "Sent before" shows WhatsApp: sent, waiting, failed.
- "Who gets what" shows the WhatsApp column, with the new customer invoice (PDF) and store complaints.
- English and Arabic.

## 1.45.0 (2026-12-21)
Needs backend 1.45.0. (1.44.0 is kept for WhatsApp, PR #51.)
- **New admin page Overview → Expenses** (owner, 2026-12-21). What Lavish Look pays to run: the server, WhatsApp, the domain, email, marketing, Claude, anything.
  - Top: about how much it costs each month and each year (in OMR; dollars shown in OMR too), the next payment, and what was paid this year. A yellow line says what is due in the next 14 days, red when something is late.
  - **Running costs:** each cost with its type, who it is paid to, the price and how often (every month, every 3 months, every 6 months, every year, every 2, 3 or 5 years for things paid for years at once like a domain, or one time), the next payment or renewal date with "In 3 days" / "2 days late", and whether it renews by itself. Buttons: **Paid**, open the billing page, edit, delete.
  - **Add expense:** ready starts (DigitalOcean server, WhatsApp 360dialog, domain, Claude, Email Resend, Marketing) fill the name, company, type and billing link; you type the price and the date.
  - **Paid:** date, amount, invoice number and a note. It moves the next payment date one cycle on (it shows the new date first); a one-time cost is marked done.
  - **Payments & invoices:** every payment saved, with its invoice number, and Export CSV.
- English and Arabic. Stores never see this page (it is not in the store dashboard at all).

## 1.42.0 (2026-12-21)
Needs backend 1.42.0.
- **The admin menu is in sections** (owner, 2026-12-21). The menu shows 5 sections: Overview, Sales, Stores, App, People, each with its icon and how many pages it has. Tap a section to open its pages under it; tap it again to close. One section is open at a time, and the section of the page you are on opens by itself. The store dashboard menu is unchanged.
- **New page App → Policies** (owner: "I can modify them, add or delete something"). The customer policies the app shows, in English and Arabic side by side. **Full policies:** each section (Refunds, Terms, Privacy…) opens to its title, icon and lines; add, change, move up/down or delete any line or section. Kinds of line: paragraph, point (with optional bold words), small heading, highlighted note, numbered step, case + time pill. **First page:** the short points shown above "I agree". **Save** sends it to the app. Tick **Ask every customer to agree again** for big changes: the "I agree" page shows again in the app. **Original words** puts back the text of 20 December 2026.

## 1.41.0 (2026-12-21)
Needs backend 1.41.0.
- **Prices:** commission per package (Basic, Plus, Pro). Empty = the normal commission.
- **Subscriptions:** each store row shows its commission and "Own fees". Manage has "What Lavish takes from this store": its own commission, package price, delivery and packing prices, an optional last day and a note the store reads. **Give free time** adds months or days to the package for free.
- **Subscriptions → Payments:** every store payment, what it is for (package and months, until when), amount, how it was paid and its status, with a filter and a line explaining each status.
- **Store "My subscription":** new card "What Lavish takes from you": commission %, package price, Lavish services per order, an example sale of 10 OMR and what the store gets. Packages show their commission. Free time shows in History.
- English and Arabic.

## 1.39.0 (2026-12-20)
Needs backend 1.39.0.
- **Problems & refunds: each problem is a chat** (owner, 2026-12-20). The other side's messages are on one side and yours on the other: for a store, the customer on the left and the store on the right; for the admin, the customer on the left and the store and Lavish on the right. Lavish's messages have their own purple. The report, the store's answer, Lavish's decision and the refund are bubbles too, and small centred lines show steps like "The customer asked Lavish to help".
- Write a message at the bottom (Enter sends, Shift+Enter makes a new line). New messages show up every 15 seconds while the problem is open. The answer, decision and refund forms stay under the chat, and the window stays open after you use them.
- Everything is in English and Arabic.

## 1.38.0 (2026-12-20)
Needs backend 1.38.0.
- **Gifts where the receiver types the address:** the order says "Waiting for the receiver to add the delivery address. Don't send it yet" until they do; then the address shows under "Ship to" with an "Open the spot on the map" button when they picked one. The orders list shows "Waiting for receiver".
- **Anonymous gifts:** the gift card says "Sent anonymously: don't say who it is from".
- **No delivery times:** the "Delivery time" box is gone from store settings. Delivery is the store's own delivery at the price it sets ("You deliver to the customer's address yourself, for the price you set below"), plus Pickup.

## 1.37.0 (2026-12-20)
Needs backend 1.37.0. Built on 1.35.0 (PR #41); 1.36.0 is kept free for the loyalty cards built at the same time.
- **New page "Problems & refunds"** for stores (menu My store) and the admin (menu Sales). Each problem shows the item, the customer (name, phone, email), what happened, what they want, their words and photos, and every step with dates.
- **Store:** numbers for "Needs your answer", "Late", "Waiting for the customer", "Closed". Open a problem and answer: **Refund** (amount, up to what the customer paid; the full amount closes it at once), **Send a replacement**, or **Say no** (with a reason the customer sees). It says when the answer is due and that the item's money is held until the problem is closed.
- **Admin:** numbers for "Needs Lavish's decision", "Stores late to answer", "Waiting for the store", "Refunds to send". Tabs Active, Needs Lavish, Refunds to send, Closed, All, and a search. **Lavish decides** at any step: refund (amount, and who pays: the store or Lavish), replacement or decline, with a note to both. **Send the refund:** refund in the Thawani merchant portal, then "Mark refund as sent" (the customer is told). **Rules** button: report days after delivery, store answer days, refund days, customer reply days.
- **Payouts:** "To pay" leaves out items with an open problem ("held (problems)") and takes off refunds on items paid before; the Pay window and the store statement show both. Order windows list "Problems reported" with a link to each.
- Notifications about problems open the problem. Everything is in English and Arabic.

## 1.36.0 (2026-12-20)
Needs backend 1.36.0. Built on 1.35.0 (PR #41).
- **Loyalty cards** (owner, 2026-12-20). New admin page **Loyalty cards** (menu Sales): the **Lavish card** for the whole app (on/off, paid orders needed, % off the next order, optional highest discount; Lavish pays it), the rules for store cards (numbers new stores start with, highest % a store may choose), and every store's card in one table (on/off, orders, %, rewards used, discount given) that the admin can change.
- **Loyalty card is a package feature** with its own monthly price: it shows in Prices ("one feature on its own"), the plans, Subscriptions → Manage and My subscription. On in Plus and Pro by default, off in Basic.
- New store page **Loyalty card** (menu Grow): turn it on, choose orders and % (up to the admin's limit), see customers with their stamps, rewards ready/used and the discount given. Stores without the feature see how to add it.

## 1.35.0 (2026-12-17)
Needs backend 1.35.0 (Subscriptions, Prices and My subscription use its new endpoints; the rest works with 1.32.0). Built on 1.32.0 (store plans); numbered above open PRs #39 (1.33.0) and #40 (1.34.0).
- **Simpler store Home** (owner: "the dashboard is heavy"): a to-do list, the newest orders, three numbers for the last 30 days (sales, orders, visits), the money still to be paid ("Lavish pays every week") and the store's package. The charts, visitor funnel, most viewed and top products, orders by status, running low, customers and reviews box moved to **Analytics**.
- **Simpler admin Home:** 4 numbers, the sales chart, "Needs attention" (now also "store paid and waits for you to turn it on") and recent orders. Orders-by-status, products, top stores, newest accounts and low stock are gone from Home (they are in Statistics, Products and Users).
- **Grouped, shorter menus.** Admin: Overview (Home, Statistics), Sales (Orders, Payouts, Discount codes), Stores (Stores, Subscriptions, Prices, Products, Reviews), App (Home page, App content & ads, Phone widget, Messages), People (Users). Store: My store (Home, Orders, Products, My payments), Grow (Discount codes, Reviews, Analytics), Settings (Store profile, Store Home page, My subscription). Invoices open from each order; the old Invoices, admin Analytics and Store plans pages still work by their address (Store plans opens from Prices, "Edit packages").
- **Order number is small** (owner): order windows are titled "Order details" / "Invoice" with "No. 8F3A2B1C" in small print. Order lists and the admin Home show it small; the printed invoice shows it small at the top corner.
- **New admin page "Subscriptions":** every store with its package, paid-until date, Lavish services and open requests (filters: asked or paid, ends this month). "Manage" opens the store: package, paid until, every app feature (marked when it differs from the package), Delivery by Lavish and Packing & wrapping by Lavish, requests with **Turn on** once paid, and payment history. **Record a payment** for money received another way (bank transfer), with "Turn it on now".
- **New admin page "Prices":** gift service fee (customers pay it at checkout), monthly price of Basic, Plus and Pro, Lavish services per order (taken from the store's weekly payment), monthly price of single extra features, and the commission %.
- **New store page "My subscription":** the store's package and paid-until date, the three packages with what each includes and its price (1, 3, 6 or 12 months), **pay by card** (Thawani) to choose or renew, ask for Delivery or Packing by Lavish, add one feature alone, and its history. After paying, the store sees "Paid · Lavish will turn it on".
- Orders show "Lavish delivers" / "Lavish packs"; money split, payouts and the store's payment statement show "Lavish services" when there are any, and the gift service fee.
- Everything new is in English and Arabic.

## 1.34.0 (2026-12-16)
Needs backend 1.34.0.
- **Delivery inside each order.** Open an order: a new **Delivery** box. When the parcel is ready press **"Ready · make delivery link"**, pick who takes it (one of your delivery companies, your own driver, or another company), and the private driver link is made and copied. Send it with **Send by WhatsApp**, or **Print slip** (a small label for the parcel with a QR code the driver scans).
- The box then shows the step (Ready, Picked up, On the way, Delivered, Couldn't deliver), the driver and phone, the expected time, the customer's note to the driver, the driver's **live location on a map** while it is shared, the **delivery photos**, and the history. Buttons: **New link** (the old one stops), **Stop link**, **Stop delivery**, and **Update the step myself** for drivers who don't use the link.
- Optional **delivery code** switch: the customer gets 4 numbers in the app and gives them to the driver at the door. Your last choice is remembered.
- **New page "Deliveries"** (stores and admin): every parcel on its way, late ones first, with filters (On the way, Late, Couldn't deliver, Delivered, All) and search. The admin also sees numbers (on the way, late, delivered today, average time), a live map of drivers sharing their location, and the **shared delivery companies** every store can pick, with how many each delivered and how often on time.
- **New store page "Delivery companies"**: save the offices and drivers you use, with phone and WhatsApp.
- **Messages:** words for the 3 new notifications (driver on the way, couldn't deliver, delivery update to the store).
- Maps use OpenStreetMap (free, no key). The map and QR code load only when needed.

## 1.33.0 (2026-12-16)
Works with backend 1.33.0 (older backends: nothing changes).
- **Gift orders where the receiver picks size and colour:** Orders list shows "Waiting for receiver" and the order says "Don't prepare it yet: you'll get a notification". After they choose, the size and colour appear on the items as usual.

## 1.32.0 (2026-12-15)
Needs backend 1.32.0.
- **New admin page "Store plans"** (menu, under Merchants): Basic, Plus and Pro. For each plan: name in English and Arabic, most products a store can add, and switches for discount codes, Store Home page designer, delete bad reviews, Analytics page, show stock count, old price / sale, customer notes and "New in" alerts to followers. Also which plan new stores get. Saving changes every store on that plan.
- **Merchants:** the "Store Home page" switch column is now a **Plan** column. Inviting a merchant has a Plan choice.
- **Store profile, Edit, "Plan & features"** (admin): pick the plan, then switch any feature on or off for this store only (marked "This store only"). This replaces the separate "Store can delete reviews" and "Store can design its page" switches. Stores see "Your plan" with what is included.
- **Discount codes for stores:** stores have a "Discount codes" page (when their plan includes it). The admin's "Coupons" page is now "Discount codes" too. Every code has a **start and end date and time** (with quick choices 24 hours, 3 days, 1 week, 1 month), can be for **only some products**, for **only returning customers**, with a **total use limit** and **once per customer**. The list shows when each code works, how many times it was used, and "Starts later" codes.
- Stores without Analytics in their plan see a short note instead of an error.

## 1.31.0 (2026-12-14)
Needs backend 1.31.0 for the new photo wall shapes (older servers keep 2 or 3 across). App 2.23.0 shows 4 across.
- **Store Home page is simpler** (owner, 2026-12-14). Three steps at the top (add a block, choose its shape and products, save). Blocks are added by tapping pictures of them under your page, not from a menu. Each block opens as numbered steps: 1 shape, 2 products, 3 title (the title is now optional and folded away).
- **Products are always picked from their photos.** No typing a product name or ID anywhere: "I choose them" shows every product of your store as photo tiles; tap to pick (a number shows the order), tap again to take it out. A filter box appears when you have many products. New product blocks start on "I choose them".
- **Banners:** tap the product a banner opens from the same photo tiles (the old drop-down list is gone), then tap one of its photos or upload a picture. The row shape is one choice with pictures: 1 wide, 2 side by side, 3 with the big one on the left or on the right.
- **Photo wall shapes:** 2×2, 3×2, 2×3, 3×3, 4×2, 4×3, 3×4, 4×4, or any other mix (2, 3 or 4 across × 1 to 10 rows, up to 30 photos). The shape decides how many photos the wall shows.
- **Phone preview:** tap a block in the preview to open it.
- The same photo tiles are used in the admin Home page and Phone widget product pickers.

## 1.30.0 (2026-12-13)
Works with backend 1.28.0 or newer (1.30.0 lets phones keep photos instead of downloading them again).
- **Full HD pictures everywhere.** Every picture you crop (banners, store covers, categories, Store Home page banners, phone widget banner) now keeps all its pixels: it is never made smaller unless it is bigger than 2560 px on its long side (that is above Full HD, 1920 px). Before, a very big crop could be refused by the server for being over 5MB; now it is scaled to 2560 px instead.
- Pictures are saved at higher quality (JPEG 95%, stepped down a little only when the file would be over 5MB). See-through PNGs get a white background instead of turning black.
- The cropper shows **"Full HD ✓"** with the size, or a red note when the part you picked is below Full HD.
- Product photos: the warning sign now appears when a photo is below Full HD (was below 720 px wide).

## 1.28.0 (2026-12-13)
Needs backend 1.28.0.
- **"Store page design" is now "Store Home page".** In app 2.20.0 a store page opens on the store's own **Home** (its design), with a white floating **Home / Collection** bar at the bottom. Collection is all the products, same as before.
- **No minimum:** the "mostly products" rule, its counter and the greyed-out Banner row are gone. Any mix of blocks can be saved.
- **New block: Photo wall.** Photos touching with no gaps or words, like Instagram. Choose 2 or 3 per row and which products (newest, picked by you, best-selling…, up to 30). Add as many walls as you like.
- The phone preview has the Home / Collection bar: tap it to see either tab.
- The "Your full Collection: top / end / off" choice is gone (Collection is its own tab now). Older apps keep the last saved choice.

## 1.27.0 (2026-12-13)
Needs backend 1.27.0.
- **Store page design, banners:** each banner now starts with the product it opens. Pick the product, then tap one of its photos to use it as the banner picture (the cropper opens in the right shape), or upload your own picture.
- **New banner row: 2 side by side** (each 900×1200), for two offers or two products. Every banner row can be **Full width** or **In the middle**.
- **Your full Collection:** At the top, At the end, or Don't show (replaces the "Show all my products at the end" switch).
- **Admin Home page banners:** "A product" now asks for the store first, then lists only that store's products, then shows the product's photos to use as the banner picture.
- **Send to many:** after Send, a 5-second countdown with a **Cancel** button before the message really goes out. Every message in "Sent before" has **Resend** (same countdown) and a pencil to copy it into the form and change it.

## 1.26.0 (2026-12-13)
Needs backend 1.26.0.
- **Store page design: mostly products.** A store can't fill its page with banners. Banner rows must be fewer than product blocks, with a product block between two banner rows. The page shows the rule with a live count ("Now: 3 product blocks, 1 banner row"), "Banner row" in Add a block is greyed out until there are enough product blocks, and Save is off (with a red note saying what to fix) while the layout breaks the rule.

## 1.25.0 (2026-12-13)
Works with backend 1.24.0 or newer (1.25.0 adds the same icons to phone pushes).
- **Cute notification icons from the logo.** The bell list and the Notifications page show a soft, rounded LL logo in lavender and pink on a pastel tile, with a little sign for each kind of message (new order = bag with a heart, payout = banknote and coin, gift = present with a pink bow…). Each icon pops in with a small wiggle. Same drawing as in the app and on phones (`components/NotifIcon.jsx` + `lib/notifIconSvg.js`, shapes in `lib/notifIconData.js`, generated from the app repo).
- Desktop alerts on the computer show the same pastel icon (was the Vite logo).

## 1.24.0 (2026-12-13)
Needs backend 1.24.0.
- **Stores can design their own page in the app.** New store menu item "Store page design": add blocks, drag or use the arrows to order them, hide or remove them, with a small phone preview:
  - Tall products (1 per row), Products 2 per row: newest, best-selling, most liked, on sale, or products the store picks by hand (only its own).
  - Banner row: 1 wide banner (1600×800) or 3 banners together (one big 900×1200 + two small 900×600), big banner or words on the left or right, words and colours like the admin's banners, tap opens one of the store's products.
  - Switch "Show all my products at the end".
  - No sideways rows: the store page only scrolls down.
- **Admin decides who gets it.** Merchants list: new "Store page design" switch per store (off by default), and the same switch in the store's edit form. An icon opens that store's design so the admin can help. Stores without it see a short note asking them to contact Lavish Look.
- Shared pieces of the Home page builder moved to `components/BlockParts.jsx` (no change on screen).

## 1.23.0 (2026-12-12)
Needs backend 1.23.0. Security.
- **The admin dashboard has a new secret address.** The live site is now built twice by `scripts/build-dashboards.sh`: the store dashboard (dash.lavishlook.app) has no admin pages and no link to the admin side; the admin dashboard is served only at a long secret address made on the server (never written in GitHub). dash.lavishlook.app/admin now just shows the store sign-in.
- **Admin sign-in asks for a 6-digit code** sent by email, after the password.
- The store sign-in page no longer says where admins sign in.
- Sign-ins end on their own (admins 12 hours, stores 14 days); everyone signs in once again after this update.
- New passwords for store and admin accounts need 10 characters (customers 8).
- For local work nothing changes: `npm run dev` has both doors, admin at /admin.

## 1.22.0 (2026-12-12)
Needs backend 1.22.0.
- **New page "Phone widget"** (admin, under Marketplace): choose what the Lavish Look widget shows on customers' phone home screens: which products (newest, trending, best-selling, most liked, on sale, one store, or up to 4 picked by hand), the banner (the first live ad, your own picture with words and colours, or none), the title in English and Arabic, the look (white, black or purple), and whether price, old price and store name show. A switch lets customers add the small "Stores I follow" widget.
- A live preview shows the small, medium and large widget, in English or Arabic.
- Arabic for all new text.

## 1.21.0 (2026-12-12)
Needs backend 1.21.0.
- **Followers.** The store's Overview shows how many customers follow the store, how many joined in the chosen period, and a note that followers with the bell on get a phone notification when the store adds new products.
- **Messages** page: new customer message "New products from a store the customer follows" (words in English and Arabic).

## 1.20.0 (2026-12-12)
Needs backend 1.20.0.
- **Banner words and colours.** In App content & ads (ad campaigns) and in Home page (banner blocks) you can now pick the words colour, the cover colour (the fade over the photo behind the words), how strong the cover is, and the button colour. Pick a ready colour or any colour.
- **See it before you save**: a preview shows the banner as the app draws it, with an English / Arabic switch.
- Home page banners: a new "Add words and colours" button under each picture, with title, subtitle and button words in English and Arabic.
- Arabic for all new text.

## 1.19.0 (2026-12-12)
Needs backend 1.19.0.
- **Messages page has 4 tabs: Phone app, Email, WhatsApp (off), Send to many.**
  - Phone app: the words of every app notification in English and Arabic, split into "To customers" and "To stores", each with a phone example and a Send switch.
  - Email: the two store emails (new order, we paid you + PDF invoice): subject, heading and text in both languages, with an example email.
  - WhatsApp: the texts are ready for later; WhatsApp is off for now.
  - Send to many: write a message once and send it to all customers, all stores or everyone, with a phone example, a "Are you sure?" step and a list of what was sent before.
- "Who gets what" table shows which message goes by app, email or WhatsApp.
- Arabic for all new text.

## 1.18.0 (2026-12-12)
Needs backend 1.17.0.
- **Everything customers see can be written in English and Arabic.** App content & ads: ad campaigns have Title, Subtitle and Button text in English and Arabic; categories and store tags have Name (English) and Name (Arabic). The lists show the Arabic next to the English, and a campaign without an Arabic title says so. (Home page blocks were already in both languages.)
- Renaming a store tag also renames it on the stores that have it.
- **New menu page "Messages"** (admin): change the words of the notifications, in English and Arabic, for customers (order placed, preparing, on its way, delivered, cancelled, gift messages) and for stores (new order). Each shows the words you can use, like {order}, and an example in both languages. "Use our words" puts the default back. These words are used in the app, on the phone and in customer emails. WhatsApp texts are changed in WhatsApp Manager (Meta approves them).
- Arabic for all new text.

## 1.17.0 (2026-12-12)
Needs backend 1.15.0.
- **New menu page "Home page"** (admin). It replaces the "Home layout" tab of App content & ads. Build the app's home page from blocks: banner slider, stores row (1 or 2 lines), categories, 2 banners side by side, full-width banner, product row and product grid. Add as many as you like, drag them (or use the arrows) to change the order, hide, rename in English and Arabic, remove.
- Product blocks: pick up to 20 products yourself (search with photos, change order), or let them fill themselves: newest, trending, most liked, best-selling, on sale, or one store. "See all" on or off per block.
- Banner blocks: upload pictures with the cropper at the right shape (slider 3:2, side by side 3:4, full width 2:1) and choose what each opens (a store, a product or a tag). An empty slider shows the live ads.
- Switch "Show the product name on home page cards".
- Phone preview next to the list.
- **Product: "Old price (optional)"** under Price & stock, for sales. The app shows it crossed out with the % off. It must be higher than the price.
- Arabic for all new text.

## 1.16.0 (2026-12-12)
Needs backend 1.14.0.
- **Product: "Show the stock count in the app"** switch under Price & stock (off by default). On: customers see "Only 3 left"; off: only "In stock" / "Out of Stock".
- **Stores have a Reviews page** (menu: Reviews) with the reviews of their own products, star filter, search and a product filter. Each product in Products has a speech-bubble button that opens its reviews.
- **Admin: "Store can delete reviews"** switch in each store's settings (Reviews section, off by default). When on, that store sees a Remove button on its reviews. When off, the store reads them only and sees a note to ask Lavish Look.
- Admin Reviews page uses the product and store names sent by the server, with the same product filter.
- Arabic for all new text.

## 1.15.0 (2026-12-10)
Needs backend 1.12.0 for the new settings (on an older server they are simply not saved). Pairs with app 2.3.0+.

**Lavish Look design, like the app**
- Name "Lavish Look" and the LL frame logo (sidebar, sign-in pages, printed invoices, browser tab icon).
- Black and purple (#9255C8) instead of pink: buttons, links, the open page in the menu, switches, focus rings and charts. Prices and links in #7A3FB4.
- The app's fonts: Bodoni Moda for page titles (Amiri in Arabic), Manrope for text (IBM Plex Sans Arabic in Arabic).
- Rounded pill buttons, black-to-purple sidebar header and sign-in panel. Same for the admin and the store dashboards, in English and Arabic.

**New settings for the new app**
- Product form: the name has a live counter and stops at 40 letters; an "Available / Sold out" switch; tap a size to mark only that size sold out; an "Allow customer notes" switch.
- Store profile: "Delivery & pickup" (delivery on/off, pickup on/off, delivery fee, free delivery from an amount, delivery time, pickup address and hours). Store owners and the admin can change it.
- Store profile, admin only: "This store charges tax (VAT)" with the tax %. Stores see whether tax is on.
- Orders: each item shows the customer's note in a purple box (also on the printed invoice); the order shows "Delivery" or "Customer picks up" per store with its delivery fee and tax. A store's invoice now adds its own delivery fee and tax to its items. The money split shows "Delivery + tax" per store.
- Products list: "Sold out" tag on products the store switched off.

## 1.14.0 (2026-12-08)
Works with backend 1.10.0 (older servers simply show no gifts). Pairs with app 1.8.0+11.

**Gift orders**
- Orders sent as a gift have a 🎁 next to the order number and a "Gift" tag in the order.
- The order shows a "This order is a gift" box: who to deliver to (name and mobile, tap to call), who it is from, the card message, and a reminder to gift-wrap it and — when the buyer hid the prices — not to put the invoice or any price in the package.
- The "Ship to" address on a gift is the recipient's address.

## 1.13.0 (2026-12-07)
Works with backend 1.9.0 (also fine on 1.8.0). No app change.

**Security**
- The built dashboard now carries a security policy: only the dashboard's own code can run, and data can only be sent to the Lavish API. This blocks injected scripts from stealing a sign-in.
- Invoice and payout statement printing opens the print window from the dashboard itself (no script inside the printed page).
- CSV exports: text that starts with = + - @ (for example a typed address) is saved as plain text, so Excel can't run it as a formula.
- Build tools updated (`npm audit fix`, 0 known issues).

## 1.12.0 (2026-12-07)
Works with backend 1.8.0 (no server update needed). Pairs with app 1.7.0+10.

**Product photos of any size or shape, in high resolution**
- Product photos no longer have to be 9:16. Portrait, square and landscape photos all work, and one product can mix them. No cropper opens when you add photos.
- Each photo keeps its full quality up to 2560 px on the longest side (more than Full HD 1920×1080). Bigger photos are only made smaller, never cut, and files up to 20MB can be picked.
- Optional "Crop" button on each new photo, with shapes Original, 1:1, 4:5, 3:4, 9:16 and 16:9.
- Photo tiles show the whole photo and a small "Portrait / Square / Landscape" tag (with a warning sign if the photo is small and may look soft).
- Product cards and the preview show the whole photo on a soft blurred background when its shape is very different from the card, instead of cutting it.

## 1.11.0 (2026-12-07)
Needs backend 1.8.0. No app update needed.

**Payout statement (like a bank statement)**
- Admin > Payouts: click a store's "To pay" amount (or the new "Statement" button) to see every order behind it: order number, date, items, sales, discount, Lavish commission, what the store gets, and whether each order is paid out or still to pay. Older unpaid orders are listed separately. Totals at the bottom, a "Pay" button, "Print / PDF" and "CSV".
- Store > My payments: new "Open statement" button shows the same statement for the store's own orders.

## 1.10.0 (2026-12-07)
Works with backend 1.7.0 (no server update needed). No app update needed.

**Separate sign-in for each tab, and a separate admin address**
- Each browser tab now keeps its own sign-in. You can have the admin in one tab and store A and store B in other tabs at the same time, and they no longer replace each other. Refreshing a tab keeps its account.
- New "Keep me signed in on this computer" box (on by default). It only decides which account a brand new tab opens with; tabs already open are never changed. Signing out in one tab does not sign out the other tabs.
- Admins now sign in at **dash.lavishlook.app/admin**. Store owners keep using **dash.lavishlook.app**.
- The store sign-in page does not accept admin accounts, and the admin page does not accept store accounts (each shows a short message saying where to go). Admin pages do not exist at the store address at all.
- After this update everyone signs in once more (old saved sign-ins are cleared).

## 1.9.1 (2026-12-07)
Works with backend 1.7.0 (no server update needed). No app update needed.

**Typing in pop-up forms fixed (admin and store)**
- In every pop-up window (add/edit product, edit store, promo codes, content, order steps and others) the box lost the cursor after each letter, so you had to click again for every letter. Now you can type normally.
- Cause: the pop-up moved the cursor back to itself every time the screen updated. It now does that only once, when it opens.

## 1.9.0 (2026-12-07)
Needs backend 1.7.0. Works with app 1.6.0+9 (older apps keep working).

**Notifications and order steps**
- Bell at the top of every page with an unread number. Every 20 seconds it checks for news; a new order (or payout reminder) plays a short chime, shows a pop-up, and can show a computer alert when the dashboard is in the background ("click to turn on" in the bell). Sound can be switched off in the bell. "See all notifications" opens a full list.
- Orders: new cards New orders / Preparing / With delivery / Delivered. One button per order moves it on: **Start preparing** -> **Send with delivery** -> **Mark delivered**. A window shows the steps, quick notes ("At the tailor", "In the boutique", "At the delivery office", "With the driver") or your own note, and a Cancel option. The customer is told on the phone and by email.
- Order details show "Order steps": placed, paid, and each step with its note and time.
- Admin Payouts: new "Payout reminders" card: every week / every month / both / off, and "Send for last week/month now". Clicking a reminder opens that week or month.
- All new text in Arabic too.

## 1.8.0 (2026-12-07)
Works with backend 1.6.0 (no server update needed). No app update needed.

**Arabic for admin and store dashboards**
- New "العربية / English" button at the top of every page and on the sign-in page. The page reloads in the chosen language and the browser remembers it.
- In Arabic the whole dashboard turns right-to-left: menu on the right, tables, cards, forms, pop-ups and the mobile menu are mirrored; Arabic font (IBM Plex Sans Arabic).
- Every page, button, message, error, chart label, date (e.g. 7 ديسمبر 2026) and CSV header is translated; numbers stay 0-9 and money shows as ر.ع.
- Printed invoices come out in Arabic too when Arabic is on.
- Store, product and customer names are shown exactly as typed (not translated). Colour and size names are translated on screen only; what is saved for the app stays the same.
- For developers: wrap text with `t('English text')` and add the Arabic in `src/i18n/ar.js`.

## 1.7.0 (2026-12-06)
Needs backend 1.6.0. Works with app 1.5.2 (taller full-screen photos on the product page); older apps still show the photos fine.

**Clear outlines everywhere (admin and store)**
- Page background a touch greyer so white cards stand out; every card, field, button, tab bar, table and photo spot now has a visible edge.
- Number cards have a coloured top line; card titles have a line under them.
- Tables have a frame and a shaded header; rows you can click turn pink with a bar on the left when you point at them.
- Sidebar: the open page has a pink bar; links show an edge when you point at them.
- Icon-only buttons (edit, delete, arrows) show a small black label with what they do when you point at them.
- Keyboard focus is always visible.

**Full-screen product photos (9:16, like Instagram Story)**
- Product editor shows a size guide: best size 1080 × 1920 px (portrait 9:16), up to 10 photos, with a counter (e.g. 3 / 10).
- Every photo opens a taller cropper fixed to 9:16, shows "1 of 3" when you pick several, and warns if the chosen part is too small (blurry full screen).
- Saved photos are scaled to at most 1080 × 1920, so they upload and load fast.
- Photo tiles are numbered (Cover, 2, 3…); the preview shows the cover full height (9:16).

## 1.6.0 (2026-12-06)
Needs backend 1.5.0. No app update needed (the app already pays once for items from several stores).

**Orders from several stores and store payouts**
- Order / invoice details: new "Money split" box. Admin sees every store in the order with sales, store discount, commission, what each store gets and whether it is paid to the store, plus what Lavish keeps. A store sees only its own share ("You get").
- Payouts page redesigned: Weekly / Monthly switch with arrows to move between periods; cards for sales, Lavish commission, what stores get and what is still to pay; a table per store with a "Pay" button that records the payment (with bank reference and note) for exactly that period's sales; option to include older unpaid money; payment history with "Sales" (which orders a payout covers) and "Undo"; CSV export. Other payments (bonus/correction) are still possible.
- Stores get a new "My payments" page: their weekly/monthly sales, commission, what they get, what is waiting, and the payments received.

## 1.5.0 (2026-12-06)
Needs backend 1.4.0. No app update needed.

**Store (merchant) dashboard redesigned**
- Pick 7 days, 30 days, 90 days or 12 months. The top cards show sales, earnings after the Lavish fee, paid orders and store visits, each with ▲/▼ % compared with the period before.
- One chart with a picker: sales, earnings, orders, store visits or product views per day.
- "Needs your attention" list: new orders, out-of-stock and draft products, missing store profile details. Each line opens the right page.
- Visit-to-order funnel (store visits → product views → added to cart → paid orders), most viewed products, stock running low (tap to edit the product), buyers and repeat buyers, sales by category, reviews with star breakdown and latest comments, and a money summary (sales, Lavish fee, earnings, paid to you, still to be paid).
- Store logo and approval status shown in the welcome banner.
- Products page: links like `/products?edit=<id>` open that product's editor.
- Vendors still only see their own store. Adding and editing products, orders, invoices and store profile work as before.

## 1.4.0 (2026-12-06)
Needs backend 1.3.0. Matches customer app 1.5.1.

**New**
- Statistics page (admin, in the menu under Dashboard): pick 7 days, 30 days, 90 days or 12 months and see sales, your commission, stores' share, delivery fees, ad income, money still owed to stores, buyers, app visitors and opens, store visits and product views; a daily traffic chart; top stores by visits; top products by views; ads performance; and a table of every store (orders, sales, commission, earnings, visits, visit-to-order %, still owed) with search, sorting and CSV download.
- Commission: tap "Your commission" to set the default %, or tap a store's % in the table to give it its own rate (empty = default).
- Home layout (App content & ads → Home layout): put the home sections in any order, hide any of them, and give categories, brands, featured items and new arrivals your own English/Arabic titles. A preview shows what the app will show. Featured items list shows the store name next to each product.

## 1.3.0 (2026-12-06)
Needs backend 1.2.0. Matches customer app 1.5.0.

**New**
- Store profile: Instagram field (type @name or paste the profile link), checked as you type. Shown on the store page with an Open button, and as the Instagram icon on the store page in the app.
- New store form (admin): optional Instagram.

## 1.2.0 (2026-12-01)
Needs backend 1.1.0.

**New**
- Promo codes page: live / paused / expired counts and tabs, search, on/off switch, copy code, code generator, percentage or fixed discount with checks (percentage up to 100, value above 0, no duplicate codes), optional minimum order, last day and single-store codes, live preview, confirm before delete.
- Reviews page: average rating, rating breakdown bars, filters by stars and "needs attention", search, sorting, product and store shown on each review, confirm before removing.
- Content & ads page in four tabs: ad campaigns as picture cards with real views, clicks and click rate, live / scheduled / paused / ended filters; campaign editor with banner preview, store and product pickers instead of typing IDs, date checks; home layout; categories as picture tiles with upload and crop; store tags. Every delete asks for confirmation and every save shows a message.

## 1.1.0 (2026-12-01)
Needs backend 1.1.0.

**New**
- Merchant dashboard home with paid revenue chart, order status chart, best sellers, recent orders and stock alerts, all from real data.
- Super admin dashboard with platform revenue, orders, merchants (active / pending / suspended), customers, notifications and top merchants.
- Product editor: SKU (auto-generated if empty, duplicates refused), status (active / draft / hidden), size chips with custom sizes, colour swatches with custom colours, 300-character description with counter, image ordering with a cover image, live preview.
- Product catalog grid and table views with search and filters (status, category, stock, merchant).
- Store profile: phone, WhatsApp/contact number, email, address and map pin, with validation; Call / WhatsApp / Email / Map buttons; empty fields hidden.
- Invoices page: search, payment filters, date range, sorting, invoice view, print / save as PDF, CSV export.
- Orders page: status and payment filters, date range, search by customer, phone or product, order details, merchants can update their own items' status.
- Merchants page: invite with generated password, approve, put on hold, suspend with reason, reactivate.
- Users page: roles, disable / enable accounts, names, last sign-in.

**Fixes**
- Printing a receipt crashed (`formatCurrencyStr` was missing) and printed "[object Object]" for prices.
- Customer names and addresses were inserted into the printed receipt without escaping.
- Customers could sign in to the dashboard; now only admins and merchants can.
- An expired or revoked session left the dashboard full of errors; it now signs out with a message.
- Data from one account could remain cached after signing in as another.
- Admin-only pages were hidden from merchants but not blocked; they now show an access message (the API enforces the same rules).
- Products without images showed a random stock photo; they now show a neutral placeholder.
- Lint errors fixed.

**Design**
- New design system: consistent colours, typography, cards, tables, buttons, empty / loading / error states, toasts and confirmation dialogs.
- Mobile and tablet layouts with a slide-out menu; long text stays inside its box.
- Subtle animations that respect the "reduce motion" setting.
- Pages load on demand, so the first load is smaller.
