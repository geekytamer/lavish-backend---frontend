# How to test the dashboard update (version 1.1.0)

This dashboard version needs the backend from version 1.1.0 (same repository, `backend/` folder).
You don't need to read code. Follow the steps in order.

## 1. Start the practice backend (one terminal window)
1. Install Node.js 20 or newer from https://nodejs.org (choose "LTS").
2. Run:
   ```
   git clone https://github.com/geekytamer/lavish-backend---frontend.git
   cd lavish-backend---frontend
   git checkout claude/project-thread-qxfn0o
   cd backend
   npm install
   SEED_DEMO_DATA=1 DB_PATH=./practice.sqlite JWT_SECRET=test CORS_ORIGIN=http://localhost:5173 npm start
   ```
   (Windows PowerShell: `$env:SEED_DEMO_DATA=1; $env:DB_PATH="./practice.sqlite"; $env:JWT_SECRET="test"; $env:CORS_ORIGIN="http://localhost:5173"; npm start`)
3. In a **second** terminal, in the same `backend` folder, create test accounts:
   `DB_PATH=./practice.sqlite npm run seed:users`
   This makes the admin `admin@lavish.test` / `changeme123` and one merchant per demo store,
   for example `v-atelier@lavish.test` / `vendor123`.

The practice database only has sample data marked DEMO. Your real data is never touched.

## 2. Start the dashboard (a third terminal window)
```
cd lavish-backend---frontend/dashboard
npm install
VITE_API_BASE_URL=http://localhost:4000/api npm run dev
```
(Windows PowerShell: `$env:VITE_API_BASE_URL="http://localhost:4000/api"; npm run dev`)

Open http://localhost:5173 in your browser. The bottom of the left menu should say **Version 1.1.0**.

## 3. Check as the super admin (`admin@lavish.test` / `changeme123`)
1. **Dashboard**: cards show revenue, orders, merchants and customers. With an empty practice database they show 0 and "No orders yet", never made-up numbers.
2. **Merchants** → **Invite merchant**: type a store name and email, then type `abc` as the phone. You should see a red message. Fix it to `+968 9123 4567` and press **Create store**. You get the sign-in details to copy.
3. On a merchant row press **Suspend**, give a reason and confirm. The status turns red "suspended". Try to sign in as that merchant in a private window: you see "This store is suspended". Press **Reactivate** to undo.
4. **Orders**, **Invoices**, **Payouts**, **Users**, **Analytics**: each page loads, has search and filters, and shows a clear message when there is nothing to show.
5. **Invoices** → the printer icon opens a printable invoice. In the print window choose "Save as PDF" to get a PDF.

## 4. Check as a merchant (`v-atelier@lavish.test` / `vendor123`)
1. **Dashboard**: your own numbers and charts only.
2. **Products** → **Add product**: press **Create product** with nothing filled in; red messages appear. Then fill the name and price, tap some sizes (S, M, L), tap colours (Black, Beige) and add a custom colour. Leave SKU empty. Save. The product shows a code like `LV-7K2Q9X`.
3. Add a second product and type the same SKU as the first. You should see "already uses this SKU".
4. **Store profile** → **Edit store**: add a phone, a WhatsApp number, an email and an address. Paste a Google Maps link to set the map pin. Save. The contact card shows **Call**, **WhatsApp**, **Email** and **Map** buttons. Empty fields are not shown.
5. **Orders**: change an order's status. A green message confirms it.
6. Type `/users` at the end of the address bar. You should see "You don't have access to this page".
7. Make the browser window narrow (or open it on your phone): the menu moves behind the ☰ button and nothing runs off the screen.

## 5. A customer cannot use the dashboard
Sign in with a customer account from the app. You should see "This account cannot access the dashboard".

## 6. When you're done
Stop the servers with Ctrl+C and delete `backend/practice.sqlite*`.
