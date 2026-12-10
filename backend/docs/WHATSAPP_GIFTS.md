# Gifts on WhatsApp (server 1.10.0)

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
   - A number already used in the normal WhatsApp or WhatsApp Business *app*
     must be removed from that app first (or migrated), it can't be in both.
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

## 3. Turn it on

In the server `.env`:

```
WHATSAPP_TOKEN=EAAG...
WHATSAPP_PHONE_NUMBER_ID=123456789012345
# only if different from the defaults:
# WHATSAPP_GIFT_TEMPLATE=lavish_gift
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
