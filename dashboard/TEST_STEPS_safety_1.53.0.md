# Test steps: safety review 1.53.0 (server + dashboards), app 2.46.0

## A settled problem's chat is deleted
1. In the app, report a problem on a paid order with a photo and some words. Write one message; answer it from the store dashboard (Problems).
2. Store: offer a replacement. App: press Accept. The chat now shows only the steps and the line "Settled. The messages and photos were deleted"; the photo and the typed words are gone, in the app and in both dashboards. Nobody can write.
3. Second problem: the store offers a part refund, the customer accepts. The chat is still there. Admin → Problems → mark the refund as sent with a reference: now the chat is deleted, the refund and its reference still show.
4. Third problem: the customer asks Lavish, the admin decides. The chat stays (it is deleted by itself after 90 days).

## Unpaid orders give their pieces back
5. Note a product's stock in the store dashboard. In the app, go to checkout and press Pay, then close the payment page without paying or cancelling. The stock is 1 lower.
6. The next day (24 hours later) the order says Cancelled and the stock is back. (An order that never reached the payment page comes back after 2 hours.)

## Wrong passwords
7. In the app, type a wrong password 10 times: "Too many login attempts. Please try again later." After 15 minutes the right password works.
8. Account → change password with a wrong current password 10 times: "Too many tries. Please wait 15 minutes."

## Photos still upload
9. Store dashboard: add a product photo. App: add a photo to a problem. Both work.
