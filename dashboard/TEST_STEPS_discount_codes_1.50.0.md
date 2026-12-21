# Test steps: discount codes 1.50.0 (server + dashboards), app 2.42.0

Before: make a test customer account in the app (A) and keep one with no orders (B). Use a store that has products (Store 1) and another (Store 2).

## Admin dashboard → Sales → Discount codes
1. New promo code → Which stores: **Stores I choose** → tick Store 1 → 10% → Create. The list says "Store 1 · Once per customer · Lavish pays".
2. In the app, put a product of Store 1 and one of Store 2 in the bag, type the code: the discount is 10% of the Store 1 product only.
3. Pay the order (test card). In Payouts, Store 1 gets its full share (no discount taken from the store).
4. Type the code again on a new order: "You have already used this code".
5. Edit the code → Times each customer can use it: **As many as they like** → Save. The code works again.
6. New code → Who can use it: **Customers I choose** → search customer A → tick → Create. Signed in as A: works. Signed in as B: "This code is not for your account". Signed out: "Sign in to use this code".
7. Edit a code → **A set number** → 2. Customer A can use it on 2 paid orders, not a third.

## Store dashboard → Discount codes (a store whose plan has discount codes)
8. New promo code → Customers I choose: only people who bought from this store are listed.
9. The code discounts only this store's products; the store pays (shown in Payouts as the store's discount).

## One code per order
10. In the app, apply one code, then type another: the new one replaces the first; the order only ever has one code.
11. A code and a ready loyalty reward: the reward waits for the next order (as before).

## Older codes
12. Codes made before 1.50.0 still work the same. An admin code made for one store says "Older code: the store pays this discount, as before."
