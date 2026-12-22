# Test steps: signed out after 2 hours without use, 1.58.0 (server + dashboards)

No app change. Customers in the app are not signed out. After the update every store and admin signs in once again.

## Store dashboard
1. Sign in to the store dashboard. Work as usual for a few minutes: nothing changes.
2. Leave the page open and don't touch it for a little more than 2 hours. When you come back you see the sign-in page with "You were signed out because nothing was done for 2 hours. Please sign in again."
3. Sign in again: everything is there as before.

## Admin dashboard
4. Do the same in the admin dashboard: the same message after 2 hours without use.
5. An admin who works all day is still asked to sign in again 12 hours after signing in (as before).

## Laptop closed
6. Sign in, close the laptop lid, open it after more than 2 hours: the sign-in page shows as soon as you look at the page or move the mouse.

## Keep me signed in
7. Sign in with "Keep me signed in", close the browser, open the dashboard within 2 hours: you are inside. Do it again after more than 2 hours: you must sign in.

## Two tabs
8. Open the store dashboard in two tabs. Work in the first one for more than 2 hours without touching the second: the second tab stays signed in, because you were working in the same browser.

## Sign out
9. Press Sign out: the sign-in page shows without a message, and that sign-in no longer works anywhere.

## Arabic
10. Change the dashboard to Arabic and repeat step 2: the message is in Arabic.

## Quick try without waiting 2 hours (test server only)
Set `DASHBOARD_IDLE_MINUTES=2` in the server's settings and restart it. Sign in, wait 2 minutes without touching the page: you are signed out.
