# WhatsApp from the Lavish Look number (server 1.10.0 gifts, 1.44.0 everything)

Every message goes from **one number: the Lavish Look WhatsApp number**
(+968 7752 3523, through 360dialog). Nothing is sent until the server `.env`
has the WhatsApp key (section 3). The admin can switch any message off in the
dashboard page **Messages → WhatsApp**.

## Template names since 1.47.0 (all **Utility**, English `en` + Arabic `ar`)

Meta moved the first versions (`lavish_order_update`, `lavish_order_status`,
`lavish_gift`) to Marketing because their words were too general. The owner
(2026-12-21) wants service messages only, so 1.47.0 uses new names and words
that name the order. The old names still work through the `.env` overrides.

| Template | Used for | Body |
|---|---|---|
| `lavish_order_info` | every customer message about an order | {{1}} order number "#A1B2C3D4", {{2}} status, {{3}} text; button "See my order" → `https://api.lavishlook.app/open/order/{{1}}` |
| `lavish_account_notice` | store messages, customer messages with no order | {{1}} title, {{2}} text |
| `lavish_gift_notice` | the person receiving a gift | {{1}} their name, {{2}} sender, {{3}} message; button "See my gift" → `https://api.lavishlook.app/gift/{{1}}` |
| `lavish_order_invoice` | buyer's invoice PDF (unchanged) | |
| `lavish_store_order` | store's new order PDF (unchanged) | |
| `lavish_login_code` (1.57.0) | the 6-digit code for a store's or admin's new username/password and Forgot password | category **Authentication**, button **Copy code**, tick "Add security recommendation" and "Expires in 2 minutes". Meta writes the words itself. Languages en + ar. `WHATSAPP_CODE_TEMPLATE` changes the name. **Not used since 1.60.0**: the code goes by email only (Meta wants business verification and 2,000 messages in 30 days before this account may make Authentication templates). `CODE_CHANNEL=whatsapp` in the server .env turns it on again once the template exists. |

English words:

```
lavish_order_info:
Update on your Lavish Look order *{{1}}*

Status: *{{2}}*
{{3}}

Tap below to see your order details.

lavish_account_notice:
Notice about your Lavish Look account: *{{1}}*

{{2}}

Open the Lavish Look app for the details.

lavish_gift_notice:
Hello {{1}}, {{2}} placed a gift order for you on Lavish Look.

Message from the sender: {{3}}

Tap below to view your gift order.
```

Arabic words:

```
lavish_order_info:
تحديث على طلبك من لافيش لوك *{{1}}*

الحالة: *{{2}}*
{{3}}

اضغط بالأسفل لمشاهدة تفاصيل طلبك.

lavish_account_notice:
إشعار بخصوص حسابك في لافيش لوك: *{{1}}*

{{2}}

افتح تطبيق لافيش لوك لمعرفة التفاصيل.

lavish_gift_notice:
مرحباً {{1}}، قام {{2}} بطلب هدية لك عبر لافيش لوك.

رسالة من المرسل: {{3}}

اضغط بالأسفل لمشاهدة طلب هديتك.
```

Sections 2, 2a and 2b below describe the first (1.44.0) versions.

Kinds of WhatsApp messages:

1. **Gifts** (1.10.0): the person receiving a gift is told (template `lavish_gift`).
2. **Order updates** (1.18.0): the same messages the app shows the customer
   (order placed, being prepared, on its way, delivered, cancelled, gift sent)
   also go to the customer's mobile on the order (template `lavish_order_update`).
   Guest orders get them too. Turn off with `WHATSAPP_ORDER_UPDATES=off`.
3. **Store alerts** (1.44.0): every store notification (new order, new problem /
   complaint and its messages, delivery steps, payouts) also goes to the store's
   Phone (else Contact number), same template.
   Turn off with `WHATSAPP_VENDOR_ALERTS=off`; Arabic with `WHATSAPP_VENDOR_LANG=ar`.
4. **Every other customer notification** (1.44.0): problem answers, refunds,
   delivery on the way, gift chosen, ... same template, to the mobile on the
   customer's account (else the order's mobile). "New in" from followed stores
   is off unless the admin switches it on (WhatsApp counts it as an advert).
5. **Invoice** (1.44.0): when an order is paid the buyer gets the invoice as a
   PDF (template `lavish_order_invoice`). Turn off with `WHATSAPP_INVOICES=off`.


When a customer sends a gift from the app and the payment goes through, the
person receiving it gets a WhatsApp message **from the Lavish Look business
number**: who the gift is from, the buyer's message, and a button that opens
the gift (photos, sizes, delivery step — never prices if the buyer hid them,
never the buyer's phone, email or address).

Until WhatsApp is set up nothing is sent, and the app shows the buyer a
"Send on WhatsApp" button to share the gift link themselves. Everything else
works the same.

## 1. One-time setup in Meta

1. Go to <https://business.facebook.com> → create (or open) the Lavish Look
   business account and verify the business.
2. <https://developers.facebook.com> → **My apps → Create app → Business** →
   add the **WhatsApp** product.
3. WhatsApp → **API Setup** → **Add phone number** → add the Lavish Look
   number and verify it by SMS/call.
   - A number already used in the WhatsApp Business *app* can stay there:
     choose "Connect your existing WhatsApp Business app" (coexistence) and
     scan the QR code with the phone. A number in the normal WhatsApp app
     must be removed from it first.
   - Set the display name "Lavish Look" (Meta reviews it).
4. Copy the **Phone number ID** (not the phone number itself) →
   `WHATSAPP_PHONE_NUMBER_ID`.
5. Business settings → **System users** → add a system user (Admin) →
   **Generate token** for the app with the permissions
   `whatsapp_business_messaging` and `whatsapp_business_management`, expiry
   *Never* → `WHATSAPP_TOKEN`.
6. Add a payment method in WhatsApp Manager. Meta charges per message
   (a "utility" or "marketing" conversation, depending on the category the
   template is approved under).

## 2. The message template

WhatsApp only lets a business start a chat with an approved template.
WhatsApp Manager → **Message templates → Create template**:

- Name: `lavish_gift` (or set `WHATSAPP_GIFT_TEMPLATE`)
- Category: **Utility** (Meta may move it to Marketing; both work)
- Two languages with the **same name**: English (`en`) and Arabic (`ar`)
- Variables in the body, in this order: `{{1}}` recipient's name,
  `{{2}}` sender's name, `{{3}}` the sender's message
- Button: **Visit website** → *Dynamic* URL
  `https://api.lavishlook.app/gift/{{1}}` (use the same host as
  `GIFT_LINK_BASE` / `PUBLIC_URL`). The server fills in the gift's private code.

English body (example to submit):

```
Hi {{1}}, you have a gift! 🎁

{{2}} sent you a gift from Lavish Look with this message:
"{{3}}"

Tap below to see your gift and follow its delivery.
```
Button text: `See my gift`, example value for `{{1}}`: `x7Kp2Qa9`

Arabic body:

```
مرحباً {{1}}، وصلتك هدية! 🎁

أرسل لك {{2}} هدية من لافيش لوك مع هذه الرسالة:
"{{3}}"

اضغط بالأسفل لمشاهدة هديتك ومتابعة توصيلها.
```
Button text: `شاهد هديتي`

If Meta does not accept a dynamic button, make the template without a button,
add the link as a fourth body variable `{{4}}` at the end, and set
`WHATSAPP_GIFT_LINK=body`.

The message language follows the app language of the buyer at checkout.
When the buyer leaves the message empty `{{3}}` is "🎁"; when there is no
sender name it is "someone special" / "شخص يحبك".

## 2a. The order status template with a button (1.44.0)

Same as `lavish_order_update` below (same words, same {{1}} {{2}}), named
`lavish_order_status`, plus a **Visit website** button, Dynamic URL
`https://api.lavishlook.app/open/order/{{1}}` (the server fills in the order id),
text "See my order" / "شاهد طلبي". Last line of the body: "Tap below to see your
order." / "اضغط بالأسفل لمشاهدة طلبك." Used for every customer message about an order.

## 2e. The announcement template (admin "Send to many", optional)

`lavish_announcement`, category **Marketing**, {{1}} title, {{2}} text. Only
needed if the admin ticks "Also send on WhatsApp". At most
`WHATSAPP_DAILY_LIMIT` (default 250) different people a day; the rest waits.

## 2b. The update template (1.18.0, used for everything since 1.44.0)

WhatsApp Manager → **Message templates → Create template**:

- Name: `lavish_order_update` (or set `WHATSAPP_ORDER_TEMPLATE`)
- Category: **Utility**
- Languages: English (`en`) and Arabic (`ar`), same name
- Body variables: `{{1}}` the title (e.g. "Your order is on its way"),
  `{{2}}` the message (e.g. "Your order #A1B2C3D4 is on its way to you.")
- No button.

English body:

```
Lavish Look update: *{{1}}*

{{2}}

Open Lavish Look for details.
```
Example values: `{{1}}` = `Your order is on its way`, `{{2}}` = `Your order #A1B2C3D4 is on its way to you.`

Arabic body:

```
تحديث من لافيش لوك: *{{1}}*

{{2}}

افتح لافيش لوك للتفاصيل.
```

The same template carries store messages ("New order #A1B2C3D4"), so its words
stay general.

## 2c. The invoice template (1.44.0)

- Name: `lavish_order_invoice` (or set `WHATSAPP_INVOICE_TEMPLATE`)
- Category: **Utility**
- Languages: English (`en`) and Arabic (`ar`)
- Header: **Document** (upload any sample PDF as the example)
- Body variables: `{{1}}` the order number (`#A1B2C3D4`), `{{2}}` the total (`OMR 12.500`)

English body:

```
Thank you for your order {{1}} from Lavish Look. Total paid: {{2}}. Your invoice is attached.
```

Arabic body:

```
شكرًا لطلبك {{1}} من لافيش لوك. المبلغ المدفوع: {{2}}. الفاتورة مرفقة.
```

(Meta refuses a variable at the very end, so the total is in the middle.)

## 2d. The store's new order template (1.44.0)

Each store in an order gets its own message: a PDF of its part, the
customer's name and mobile (tap the number to chat on WhatsApp), the pieces
and its total. This replaces the plain "New order" WhatsApp for stores.

- Name: `lavish_store_order` (or set `WHATSAPP_STORE_ORDER_TEMPLATE`)
- Category: **Utility**, English (`en`) and Arabic (`ar`)
- Header: **Document**
- Body: `{{1}}` order number, `{{2}}` customer name (gifts: "(gift for Maryam)"),
  `{{3}}` customer mobile, `{{4}}` the pieces, `{{5}}` the store's total

English body:

```
New Lavish Look order {{1}} 🛍️

Customer: {{2}}
Mobile: {{3}}
Pieces: {{4}}
Total: {{5}}

The order details are attached. Open your Lavish Look dashboard to prepare it.
```

Arabic body:

```
طلب جديد من لافيش لوك {{1}} 🛍️

العميل: {{2}}
الجوال: {{3}}
القطع: {{4}}
المجموع: {{5}}

تفاصيل الطلب مرفقة. افتح لوحة لافيش لوك لتجهيزه.
```

The store's PDF is `GET /api/orders/<id>/invoice.pdf?store=<storeId>&key=...`
(its own key; it never shows other stores or the customer's discount).

The PDF is made by the server (`GET /api/orders/<id>/invoice.pdf?key=...`, the
key is secret and only in the WhatsApp message). It is in English; Arabic
product names show as "Item" (the PDF font has no Arabic letters).


The language follows the customer's app language (their phone), else the
gift's language, else `WHATSAPP_DEFAULT_LANG` (default `en`). Every message
is saved in the `whatsapp_messages` table with `sent` / `failed` and Meta's
reason, and is sent only once.

## 3. Turn it on

### Keeping the number in the WhatsApp Business app (coexistence, used by Lavish Look)

Meta only lets one number work in the phone app *and* the API through a Meta
partner. We use **360dialog**: sign up at <https://hub.360dialog.com>, choose
"connect your existing WhatsApp Business app", scan the QR code with the phone,
then create an **API key** for the number in the 360dialog hub. Templates are
made in the hub or in WhatsApp Manager (same names as above). In `.env`:

```
WHATSAPP_PROVIDER=360dialog
WHATSAPP_TOKEN=<the 360dialog API key>
```

### Straight to Meta (number not in any phone app)

In the server `.env`:

```
WHATSAPP_TOKEN=EAAG...
WHATSAPP_PHONE_NUMBER_ID=123456789012345
# only if different from the defaults:
# WHATSAPP_GIFT_TEMPLATE=lavish_gift
# WHATSAPP_ORDER_TEMPLATE=lavish_order_update
# WHATSAPP_ORDER_TEMPLATE / WHATSAPP_INVOICE_TEMPLATE=lavish_order_invoice
# WHATSAPP_ORDER_UPDATES=off      (no customer messages except gifts)
# WHATSAPP_INVOICES=off           (no invoice PDF)
# WHATSAPP_VENDOR_ALERTS=off      (no store messages)
# WHATSAPP_DEFAULT_LANG=ar
# GIFT_LINK_BASE=https://api.lavishlook.app
```

Restart. The start-up log says `WhatsApp gifts on`, and `GET /health`
shows `"whatsapp": true`.

The `/gift/<code>` page must be reachable on the host in the button URL
(nginx already forwards everything on `api.lavishlook.app` to the server; if
you use `lavishlook.app` instead, forward `/gift/` there too, like `/open/`).

## 4. Checking it

- Place a small test order as a gift to your own second number and pay.
- The buyer's order shows "WhatsApp sent" (or "not sent"), and the buyer
  gets a notification "Your gift is on its way" or "Share your gift".
- `orders.gift_whatsapp_status` is `sent`, `failed` or `off`. Failures are
  logged as `[whatsapp] gift message failed: <reason from Meta>` — usually a
  template name/language that is not approved yet, or a token without access.
- Each gift is sent once, even if Thawani reports the payment twice.

## Good to know

- Phone numbers are stored as `+968XXXXXXXX`. Local 8-digit Omani mobiles
  (starting with 7 or 9) get +968 added; other countries must be typed with
  their code (+971…).
- A recipient who has an app account with the same mobile also gets an
  in-app notification and finds the gift under **My gifts**. Account mobile
  numbers are not verified by SMS yet, so someone could see a gift by putting
  another person's number on their account. Adding an SMS/WhatsApp code to
  sign-up would close that.
