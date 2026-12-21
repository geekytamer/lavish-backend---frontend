# Test steps: store packages by card, renew and cancel (1.53.0)

Thawani is the test system. Test card: 4242 4242 4242 4242, any future date, any CVV.

## Store dashboard
1. Sign in as a store. Open **My subscription**. With no card yet, the box says "No saved card".
2. Pick a package, 1 month or 6 months, and pay with the test card.
3. Back in the dashboard: "Thank you, your payment went through".
4. Admin: open **Subscriptions**, the store shows "Paid", press Manage and turn the package on.
5. Store: My subscription now says **Renews by itself**, with the day, the amount and "Visa •••• 4242".
6. Press **Cancel subscription**. The question says the package stays on until its end date. Confirm.
7. The box says **Subscription cancelled** and "stays on until ...". The package and its features are still on.
8. Press **Keep my subscription**. It says "Renews by itself" again.
9. Press **Remove card**, confirm. The box says "No saved card".
10. Switch to Arabic and to large text: the box and both questions still fit.

## Admin dashboard
1. **Subscriptions**: a store with a saved card has the green tag "Auto-renew"; a store that cancelled has "Cancelled by store".
2. Manage on that store: one line about the saved card or the cancel.
3. When a store cancels, the admin gets a notification "... cancelled its package".

## Renewal itself (needs the server)
1. Set a test store's package to end tomorrow. Within an hour the card is charged, the end date moves on by 1 or 6 months, and the store and the admin get "renewed" notifications. Income shows the payment.
2. With a card that fails, the store gets "Your card could not be charged" and My subscription shows the payment with **Pay now**.
3. A cancelled store is not charged.
