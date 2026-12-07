# Test: separate logins per tab + admin address (dashboard 1.10.0)

After the update, everyone signs in once more. Check the version at the bottom of the left menu says 1.10.0.

1. Open Chrome and go to **dash.lavishlook.app/admin**. The page says "Admin sign in". Sign in with your admin email.
2. Open a **new tab** and go to **dash.lavishlook.app**. If it opens a store straight away, click **Sign out** in that tab (the left menu, bottom). Sign in with store A (for example the Atelier Nova login).
3. Open another **new tab** at **dash.lavishlook.app**. Click **Sign out** if it opened as store A, then sign in with store B (for example the test store login).
4. Go back to each tab and press refresh. Check: the admin tab still says "Super admin", tab 2 still shows store A, tab 3 still shows store B.
5. In tab 3 click **Sign out**. Go to tab 2 and refresh. Store A is still signed in.
6. Security check: on **dash.lavishlook.app/admin**, try signing in with a store email. You should see "This sign-in page is only for Lavish administrators".
7. On **dash.lavishlook.app** (store page), try signing in with the admin email. You should see "Administrators sign in at dash.lavishlook.app/admin".
8. Optional: switch the language to Arabic on the sign-in page and check the new text is in Arabic.

Good to know: people on different computers or phones were never affected. This only happened when one browser had several accounts open.
