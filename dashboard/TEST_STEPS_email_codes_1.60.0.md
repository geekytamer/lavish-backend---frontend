# How to test 1.60.0: sign-in codes by email

1. Open `https://api.lavishlook.app/health`. It must show version 1.60.0.
2. Open the store dashboard sign-in page and press **Forgot password**. The words must say the code goes to the account's **email** (no WhatsApp).
3. Type a store account's email and press send. A 6-digit code must arrive in that email within a minute. No WhatsApp message arrives.
4. Type the code and a new password. You are signed in.
5. Admin dashboard, Stores, add a test store. The card with the first password must say the code is sent to the store's **email**.
6. Sign in to the store dashboard with that first password. Choose a username and password. The page must say "We sent a code to your email …" and the code must arrive by email.
7. Place a test order in the app. The customer still gets the order message and invoice on WhatsApp, and the store still gets the new order on WhatsApp.
