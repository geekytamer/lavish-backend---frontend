# How to test the backend update (version 1.1.0)

You don't need to read code for this. Pick option A (quick, automatic) and/or option B (by hand).

## A. Run the automatic tests on your computer (about 5 minutes the first time)
1. Install Node.js 20 or newer from https://nodejs.org (choose "LTS").
2. Download the update: open a terminal and run
   ```
   git clone https://github.com/geekytamer/lavish-backend---frontend.git
   cd lavish-backend---frontend
   git checkout claude/project-thread-tnb6qd
   cd backend
   npm install
   npm test
   ```
3. At the end you should see `# pass 27` and `# fail 0`. These tests use a temporary practice database,
   never your real data, and fake Thawani responses, so no money moves.

## B. Try it by hand on a test copy of the server
1. Start a local server with a practice database and sample data marked DEMO:
   ```
   SEED_DEMO_DATA=1 DB_PATH=./practice.sqlite JWT_SECRET=test npm start
   ```
   (On Windows PowerShell: `$env:SEED_DEMO_DATA=1; $env:DB_PATH="./practice.sqlite"; $env:JWT_SECRET="test"; npm start`)
2. Open http://localhost:4000/health in a browser. You should see `"version":"1.1.0"`.
3. Create an admin for the practice database: in a second terminal, in the same `backend` folder, run
   `DB_PATH=./practice.sqlite npm run seed:users`. This makes `admin@lavish.test` / `changeme123`.
4. Point the dashboard at it (see `dashboard/.env`, API URL `http://localhost:4000/api`), log in as the admin, and check:
   - Stores page: edit a store and add a phone and email. A wrong phone like `abc` should be refused.
   - Products: add a product. It gets a SKU like `LV-7K2Q9X`. Using the same SKU twice in one store is refused.
   - Overview: numbers come only from real (here: DEMO) orders.
5. Security checks you can do in the browser:
   - http://localhost:4000/api/payouts should say `Unauthorized` (it used to show everything).
   - http://localhost:4000/api/admin/overview should say `Unauthorized`.
6. Delete `practice.sqlite*` when done.

## C. After it goes live (on api.lavishlook.app)
1. Back up `data.sqlite` on the server before deploying.
2. Make sure `JWT_SECRET` is set on the server.
3. After deploying, open https://api.lavishlook.app/health and confirm `"version":"1.1.0"`.
4. In the app: log in, add an address (this was broken before), place a small order and pay with the Thawani test card.
   The order should show as paid only after the payment really succeeds; cancelling the payment should put the stock back.
5. Open https://api.lavishlook.app/api/payouts in a browser: it must say `Unauthorized`.
