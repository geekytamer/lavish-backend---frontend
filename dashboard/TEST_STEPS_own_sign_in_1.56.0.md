# Test steps: stores and admins choose their own sign-in, 1.56.0 (server + dashboards)

No app change. Until the WhatsApp template `lavish_login_code` is approved by Meta, the code arrives by email instead of WhatsApp; everything else is the same.

## A new store
1. Admin → Stores → add a store with your own second mobile as the store's mobile and an email you can open. Note the email and the first password.
2. Open the store dashboard and sign in with them. Instead of the dashboard you see "Choose your own sign-in".
3. Type a username (for example `mystore`) and a new password twice. Try the first password again as the new one: it is refused. Try 5 letters: refused.
4. Press "Send the code". A 6-digit code arrives on WhatsApp (or by email, the page says which). The page counts down from 2:00.
5. Type a wrong code: "Wrong code". Type the right one: you are inside the dashboard.
6. Sign out. The first password no longer works. The username + new password works, and the email + new password works.

## The 2 minutes
7. Make another store (or press Edit on the user and type a new password). Sign in, choose, press "Send the code", wait until the countdown ends, then type the code: "This code has expired". Press "Send the code" again and use the new code: it works.

## Forgot password
8. On the store sign-in page press "Forgot password?", type the username, press "Send the code". Type the code and a new password twice, press "Save the new password": you are inside. The old password no longer works.
9. Type an email that has no account: the page says the same thing and no code arrives anywhere.
10. Do the same on the admin sign-in page with your admin email (put your mobile on your admin account first: Users → Edit → "Mobile (WhatsApp) for the code").

## Admin: Users page
11. Users: the new store shows its username and "Own password". A store you made before this update shows neither.
12. Edit a store user and type a new password: it shows "Must choose own password" and its next sign-in asks to choose again.
13. "Ask stores to choose own passwords": read the question, press Yes. Every store that still uses a password you gave it is signed out and must choose its own at the next sign-in (with the password it has now).
