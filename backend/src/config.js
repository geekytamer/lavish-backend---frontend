require('dotenv').config();

const config = {
  port: process.env.PORT || 4000,
  corsOrigin: process.env.CORS_ORIGIN
    ? [
      ...process.env.CORS_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean),
      "https://lavishlook.app",
      "https://www.lavishlook.app",
      "https://dashboard.lavishlook.app",
      "https://admin.lavishlook.app",
      "https://api.lavishlook.app"
    ]
    : "*",
  thawaniSecret: process.env.THAWANI_SECRET_KEY || "thawani_secret_key",
  thawaniPublishable:
    process.env.THAWANI_PUBLISHABLE_KEY || "thawani_publishable_key",
  jwtSecret: process.env.JWT_SECRET || "change_me",
  appDeepLink: process.env.APP_DEEP_LINK || "lavish://payment",
  // Public origin that serves uploaded media. Leave PUBLIC_URL unset to serve
  // media from whatever host the API is reached on (correct for local/LAN); set
  // it to your CDN/domain in production. No stale default.
  publicUrl: process.env.PUBLIC_URL || "",
  appWebReturn: process.env.APP_WEB_RETURN_URL || process.env.PUBLIC_URL || "",
  appStoreAndroidUrl:
    process.env.APP_STORE_ANDROID_URL ||
    "https://play.google.com/store/apps/details?id=your.android.package",
  appStoreIosUrl:
    process.env.APP_STORE_IOS_URL ||
    "https://apps.apple.com/app/id000000000",
  resendApiKey: process.env.RESEND_API_KEY || "re_placeholder_key",
  // Links in emails point here (store and admin dashboard).
  dashboardUrl: (process.env.DASHBOARD_URL || "https://dash.lavishlook.app").replace(/\/$/, ""),
  // Phone push (Firebase Cloud Messaging). Either the service-account JSON
  // itself or a path to the downloaded key file. Unset = no phone push; the
  // in-app and dashboard notifications still work.
  firebaseServiceAccount: process.env.FIREBASE_SERVICE_ACCOUNT || "",
  firebaseServiceAccountFile: process.env.FIREBASE_SERVICE_ACCOUNT_FILE || "",
  // Gifts (1.10.0): the recipient gets a WhatsApp message from the Lavish Look
  // business number (Meta WhatsApp Cloud API). Unset token = no WhatsApp; the
  // buyer can still share the gift link from the app. See docs/WHATSAPP_GIFTS.md.
  whatsappToken: process.env.WHATSAPP_TOKEN || "",
  whatsappPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || "",
  whatsappApiVersion: process.env.WHATSAPP_API_VERSION || "v24.0",
  // "meta" (default) or "360dialog" (partner, keeps the number in the phone app too).
  whatsappProvider: (process.env.WHATSAPP_PROVIDER || "meta").toLowerCase(),
  whatsapp360Url: (process.env.WHATSAPP_360_URL || "https://waba-v2.360dialog.io").replace(/\/+$/, ""),
  whatsappGiftTemplate: process.env.WHATSAPP_GIFT_TEMPLATE || "lavish_gift_notice",
  whatsappLangEn: process.env.WHATSAPP_GIFT_LANG_EN || "en",
  whatsappLangAr: process.env.WHATSAPP_GIFT_LANG_AR || "ar",
  // "button" (link button with the gift code) or "body" (link as {{4}} in the text).
  whatsappGiftLink: (process.env.WHATSAPP_GIFT_LINK || "button").toLowerCase(),
  // Site that serves /gift/<code> pages. Defaults to PUBLIC_URL, then the API host.
  giftLinkBase: process.env.GIFT_LINK_BASE || "",
  // 1.34.0: site that serves the driver's /d/<code> delivery pages. Defaults
  // to GIFT_LINK_BASE, then PUBLIC_URL, then the API host.
  deliveryLinkBase: process.env.DELIVERY_LINK_BASE || "",
  // Order updates on WhatsApp (1.18.0): the same order messages the app shows
  // (placed, preparing, on its way, delivered, cancelled, gift sent) also go to
  // the customer's WhatsApp number. Needs WHATSAPP_TOKEN too. "off" turns it off.
  whatsappOrderUpdates: (process.env.WHATSAPP_ORDER_UPDATES || "on").toLowerCase() !== "off",
  // Store alerts (1.18.0): every store notification also goes to the store's phone.
  whatsappVendorAlerts: (process.env.WHATSAPP_VENDOR_ALERTS || "on").toLowerCase() !== "off",
  whatsappVendorLang: (process.env.WHATSAPP_VENDOR_LANG || "en").toLowerCase() === "ar" ? "ar" : "en",
  whatsappOrderTemplate: process.env.WHATSAPP_ORDER_TEMPLATE || "lavish_account_notice",
  // 1.44.0: the customer's invoice PDF on WhatsApp once an order is paid.
  whatsappInvoices: (process.env.WHATSAPP_INVOICES || "on").toLowerCase() !== "off",
  whatsappInvoiceTemplate: process.env.WHATSAPP_INVOICE_TEMPLATE || "lavish_order_invoice",
  // 1.44.0: a store's new order: its own PDF + the customer's name and mobile.
  whatsappStoreOrderTemplate: process.env.WHATSAPP_STORE_ORDER_TEMPLATE || "lavish_store_order",
  // 1.44.0: customer order messages with a "See my order" button (opens the app on the order).
  whatsappOrderStatusTemplate: process.env.WHATSAPP_ORDER_STATUS_TEMPLATE || "lavish_order_info",
  // 1.44.0: admin "Send to many" on WhatsApp (a Marketing template).
  whatsappAnnouncementTemplate: process.env.WHATSAPP_ANNOUNCEMENT_TEMPLATE || "lavish_announcement",
  // Meta lets a number start chats with this many different people a day
  // (250 until the business is verified, then 1,000, 10,000, ...). "Send to many"
  // stays under it; the rest goes the next day. Raise it when Meta raises yours.
  whatsappDailyLimit: Number(process.env.WHATSAPP_DAILY_LIMIT || 250),
  // Language for WhatsApp when we don't know the customer's app language.
  whatsappDefaultLang: (process.env.WHATSAPP_DEFAULT_LANG || "en").toLowerCase() === "ar" ? "ar" : "en",
  // Payout reminders are checked on this interval (minutes). 0 = off.
  // 1.21.0: followers hear about new products once the store has stopped
  // adding for FOLLOW_ALERT_WAIT_MINUTES, and at most once every FOLLOW_ALERT_GAP_HOURS.
  followAlertCheckMinutes: Number(process.env.FOLLOW_ALERT_CHECK_MINUTES || 2),
  followAlertWaitMinutes: Number(process.env.FOLLOW_ALERT_WAIT_MINUTES || 10),
  followAlertGapHours: Number(process.env.FOLLOW_ALERT_GAP_HOURS || 3),
  reminderCheckMinutes: Number(process.env.REMINDER_CHECK_MINUTES || 30),
  // Thawani environment. Defaults to the UAT (test) gateway, which is what the
  // code has always used. Set THAWANI_ENV=production (or THAWANI_BASE_URL) only
  // when live keys are configured.
  thawaniEnv: (process.env.THAWANI_ENV || 'uat').toLowerCase(),
  thawaniBaseUrl: (
    process.env.THAWANI_BASE_URL ||
    ((process.env.THAWANI_ENV || 'uat').toLowerCase() === 'production'
      ? 'https://checkout.thawani.om'
      : 'https://uatcheckout.thawani.om')
  ).replace(/\/$/, ''),
  // Optional JWT lifetime (e.g. "30d"). Unset = tokens don't expire, which
  // matches existing behaviour so app users aren't logged out on deploy.
  // Revocation still works: every request re-checks the user in the DB.
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || null,
  // 1.23.0: dashboard sign-ins end on their own. Admins after 12 hours, stores
  // after 14 days. Customers keep JWT_EXPIRES_IN (unset = stay signed in).
  jwtExpiresAdmin: process.env.JWT_EXPIRES_ADMIN || '12h',
  jwtExpiresVendor: process.env.JWT_EXPIRES_VENDOR || '14d',
  // 1.58.0: a dashboard sign-in (admin or store) ends when nothing was done
  // with it for this many minutes (owner, 2026-12-22: 2 hours). 0 = off.
  dashboardIdleMinutes: (() => {
    const raw = process.env.DASHBOARD_IDLE_MINUTES;
    const n = Number(raw);
    return raw && Number.isFinite(n) && n >= 0 ? n : 120;
  })(),
  // 1.23.0: the admin dashboard lives at a secret address. ADMIN_DOOR is that
  // secret (the same word as the address). When set, admin accounts can only
  // sign in from the admin dashboard, which sends it in the X-Lavish-Door
  // header. Never commit it: it lives only in the server's .env.
  adminDoor: (process.env.ADMIN_DOOR || '').trim(),
  // 1.23.0: admins get a 6-digit code by email after their password.
  // ADMIN_EMAIL_CODE=off turns it off (emergency only, e.g. email is down).
  adminEmailCode: (process.env.ADMIN_EMAIL_CODE || 'on').toLowerCase() !== 'off',
  // 1.57.0: stores and admins get a 6-digit code on WhatsApp when they choose
  // their own username and password, and for "Forgot password". The template
  // is an Authentication template with a Copy code button, in en and ar.
  whatsappCodeTemplate: process.env.WHATSAPP_CODE_TEMPLATE || 'lavish_login_code',
  // 1.60.0 (owner, 2026-12-24): the code goes by email only. CODE_CHANNEL=whatsapp
  // brings back "WhatsApp first" (needs the approved template above).
  codeChannel: (process.env.CODE_CHANNEL || 'email').toLowerCase() === 'whatsapp' ? 'whatsapp' : 'email',
  // With CODE_CHANNEL=whatsapp: the code goes by email when WhatsApp can't send it. CODE_EMAIL_FALLBACK=off
  // = WhatsApp only (turn off once the template is approved and every store
  // has a mobile, if the owner wants WhatsApp only).
  codeEmailFallback: (process.env.CODE_EMAIL_FALLBACK || 'on').toLowerCase() !== 'off',
  // Only on your own computer: prints the code in the server log when neither
  // WhatsApp nor email is set up. Never set it on the live server.
  devShowCodes: (process.env.DEV_SHOW_CODES || '').toLowerCase() === 'on',
  // 1.49.0: customers sign in with Google and Apple. These are public IDs from
  // the Google and Apple consoles (not secrets). Unset = that button is hidden
  // in the app. See docs/SOCIAL_SIGN_IN.md.
  // GOOGLE_WEB_CLIENT_ID: the "Web client" OAuth ID (Android sends tokens for it).
  // GOOGLE_IOS_CLIENT_ID: the iOS OAuth client ID. GOOGLE_CLIENT_IDS: any extra, comma separated.
  googleWebClientId: (process.env.GOOGLE_WEB_CLIENT_ID || '').trim(),
  googleIosClientId: (process.env.GOOGLE_IOS_CLIENT_ID || '').trim(),
  googleExtraClientIds: (process.env.GOOGLE_CLIENT_IDS || '').split(',').map((s) => s.trim()).filter(Boolean),
  // APPLE_BUNDLE_ID: the iPhone app's bundle ID (Sign in with Apple on iPhone).
  // APPLE_SERVICE_ID: the Services ID used by Android phones (Apple's web sign-in).
  appleBundleId: (process.env.APPLE_BUNDLE_ID || '').trim(),
  appleServiceId: (process.env.APPLE_SERVICE_ID || '').trim(),
  // Android package that Apple's web sign-in returns to.
  androidPackage: (process.env.ANDROID_PACKAGE || 'app.lavishlook').trim(),
};

config.usingDefaultJwtSecret = !process.env.JWT_SECRET;

module.exports = config;
