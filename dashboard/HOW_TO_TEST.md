# How to test the dashboard update (version 1.5.0)

This dashboard version needs the backend from version 1.4.0 (same repository, `backend/` folder).
You don't need to read code. Follow the steps in order.

## 1. Start the practice backend (one terminal window)
1. Install Node.js 20 or newer from https://nodejs.org (choose "LTS").
2. Run:
   ```
   git clone https://github.com/geekytamer/lavish-backend---frontend.git
   cd lavish-backend---frontend
   git checkout claude/project-thread-cxy8ct
   cd backend
   npm install
   SEED_DEMO_DATA=1 DB_PATH=./practice.sqlite JWT_SECRET=test CORS_ORIGIN=http://localhost:5173 npm start
   ```
   (Windows PowerShell: `$env:SEED_DEMO_DATA=1; $env:DB_PATH="./practice.sqlite"; $env:JWT_SECRET="test"; $env:CORS_ORIGIN="http://localhost:5173"; npm start`)
3. In a **second** terminal, in the same `backend` folder, create test accounts:
   `DB_PATH=./practice.sqlite npm run seed:users`
   This makes the admin `admin@lavish.test` / `changeme123` and one merchant per demo store,
   for example `v-atelier@lavish.test` / `vendor123`.
4. Optional, to see the store charts filled in: `DB_PATH=./practice.sqlite npm run seed:activity`
   adds about two months of DEMO orders, visits and reviews to the practice store "Atelier Nova" (only works on a practice database).

The practice database only has sample data marked DEMO. Your real data is never touched.

## 2. Start the dashboard (a third terminal window)
```
cd lavish-backend---frontend/dashboard
npm install
VITE_API_BASE_URL=http://localhost:4000/api npm run dev
```
(Windows PowerShell: `$env:VITE_API_BASE_URL="http://localhost:4000/api"; npm run dev`)

Open http://localhost:5173 in your browser. The bottom of the left menu should say **Version 1.5.0**.

## 3. Check as the super admin (`admin@lavish.test` / `changeme123`)
1. **Dashboard**: cards show revenue, orders, merchants and customers. With an empty practice database they show 0 and "No orders yet", never made-up numbers.
2. **Merchants** → **Invite merchant**: type a store name and email, then type `abc` as the phone. You should see a red message. Fix it to `+968 9123 4567` and press **Create store**. You get the sign-in details to copy.
3. On a merchant row press **Suspend**, give a reason and confirm. The status turns red "suspended". Try to sign in as that merchant in a private window: you see "This store is suspended". Press **Reactivate** to undo.
4. **Orders**, **Invoices**, **Payouts**, **Users**, **Analytics**: each page loads, has search and filters, and shows a clear message when there is nothing to show.
5. **Invoices** → the printer icon opens a printable invoice. In the print window choose "Save as PDF" to get a PDF.

6. **Promo codes** (new in 1.2.0): press **New promo code**. A code is filled in for you. Type `150` as a percentage discount; a red message says the most is 100. Change it to `20`, set a last day, press **Create code**. The code appears as **Live**. Flip its switch: it becomes **Paused**. Tap the code to copy it.
7. **Reviews** (new in 1.2.0): the top shows the average rating and how many reviews there are. Tap **1★** or **Needs attention** to filter. Use the bin icon on a review and confirm to remove it.
8. **Content & ads** (new in 1.2.0): four tabs at the top.
   - **Ad campaigns**: press **New campaign**, upload a wide picture (you can crop it), type a title, choose "Tapping the banner opens: A store" and pick a store from the list. Set an end date before the start date: a red message appears. Fix it and save. The campaign shows as a card with its picture, views, clicks and click rate. Use pause / play to stop and restart it.
   - **Home layout**: add or reorder featured brands and items, then press **Save changes**. A green message confirms it.
   - **Categories**: categories show as picture tiles. Add one with a picture.
   - **Store tags**: add, edit or delete a tag. Every delete asks you to confirm first.

## 4. Check as a merchant (`v-atelier@lavish.test` / `vendor123`)
1. **Dashboard**: your own numbers and charts only.
2. **Products** → **Add product**: press **Create product** with nothing filled in; red messages appear. Then fill the name and price, tap some sizes (S, M, L), tap colours (Black, Beige) and add a custom colour. Leave SKU empty. Save. The product shows a code like `LV-7K2Q9X`.
3. Add a second product and type the same SKU as the first. You should see "already uses this SKU".
4. **Store profile** → **Edit store**: add a phone, a WhatsApp number, an email and an address. Paste a Google Maps link to set the map pin. Save. The contact card shows **Call**, **WhatsApp**, **Email** and **Map** buttons. Empty fields are not shown.
5. **Orders**: change an order's status. A green message confirms it.
6. Type `/users` at the end of the address bar. You should see "You don't have access to this page".
7. Make the browser window narrow (or open it on your phone): the menu moves behind the ☰ button and nothing runs off the screen.
8. **New in 1.3.0 (Instagram)**: **Store profile** → **Edit store** → type `bad name!` in **Instagram** and press Save. A red message appears. Now paste `https://www.instagram.com/atelier.muscat/` and Save. The contact card shows **Instagram @atelier.muscat** with an **Open** button that opens the Instagram page. Clear the field and save: the Instagram row disappears.

9. **New in 1.5.0 (store dashboard)**: on **Dashboard**, tap **7 days**, **30 days**, **90 days**, **12 months**; the cards and chart change, and each card shows ▲ or ▼ with a % compared with the period before. Use the chart's drop-down to switch between Sales, Your earnings, Orders, Store visits and Product views. Tap a line in **Needs your attention** and it opens the right page. In **Running low**, tap a product and its editor opens. Check the funnel, Most viewed products, Who buys from you, reviews, and **Your money from Lavish** at the bottom.

## 5. A customer cannot use the dashboard
Sign in with a customer account from the app. You should see "This account cannot access the dashboard".

## 6. When you're done
Stop the servers with Ctrl+C and delete `backend/practice.sqlite*`.
