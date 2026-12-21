# Test steps: two store plans (server + dashboard 1.48.0)

Before: take a backup of the live database. At the first start the server moves stores on Plus to Pro and resets the package prices to Basic 10 / Pro 20 OMR.

1. Open the admin dashboard. The bottom of the menu says Version 1.48.0.
2. **Stores → Prices.**
   - Packages: Basic 10, Pro 20. "Paying 6 months at once" 10%.
   - New store offer: Basic 5, Pro 10, normal offer 3 months, launch offer 6 months, App launch day empty.
   - Late payments: yellow 1, orange 8, red 15, Stop 20.
   - Lavish services: "On hold" is on.
3. **Stores → Plans**: only Basic and Pro. Basic has no Discount codes, Home page designer or Loyalty card. Pro has all three. No product limit.
4. Open the **store dashboard** as a store → **My subscription**.
   - Basic shows 5.000 OMR with 10.000 crossed out, and Pro shows 10.000 with 20.000 crossed out.
   - A purple line says the offer runs for the first 6 months after the app launch.
   - Pick **6 months · save 10%**. The button says pay 30.000 (Basic) or 60.000 (Pro): all 6 months are in the offer.
   - "How it works" shows the 3 steps. There is no "Lavish services" box.
5. As the store, press **Choose · pay** on Pro and pay with a Thawani test card. Back on My subscription it says "Paid · Lavish will turn it on".
6. As admin → **Subscriptions**: the store shows "Paid · turn on". Open **Manage** and press **Turn on**. The store gets a message and now has Pro.
7. Late flags. On a test store in Manage, set "Paid until" to 3 days ago and Save. Its row shows a yellow "Late 3 days". Try 10 days ago for orange, 16 for red, and 21 for red with "can stop". The **Late or stopped** filter lists it.
   - As that store, My subscription shows the matching yellow, orange or red banner with a Pay button.
8. Stop it. In Manage press **Stop subscription**, read the question and confirm.
   - The store and its products are gone from the app.
   - The store can still sign in, and sees "Your subscription is stopped".
9. Turn it on again, either way:
   - press **Turn on again**, or
   - record a payment with "turn on" ticked.
   The store is back in the app and gets a message.
10. Set "Paid until" to 3 days from now. As the store you see "Your package ends in 3 days".
11. **Overview → Income**: the Pro payment from step 5 is under "Pro subscriptions" this month. Commission on paid orders shows under "Commission on orders". Try 3, 6 and 12 months.
12. On Prices, set the **App launch day** to today and Save. On My subscription the line now says "until <date 6 months from today>".
13. Switch to **العربية** on each page above: right to left, and every word is in Arabic.
