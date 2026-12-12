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
  whatsappGiftTemplate: process.env.WHATSAPP_GIFT_TEMPLATE || "lavish_gift",
  whatsappLangEn: process.env.WHATSAPP_GIFT_LANG_EN || "en",
  whatsappLangAr: process.env.WHATSAPP_GIFT_LANG_AR || "ar",
  // "button" (link button with the gift code) or "body" (link as {{4}} in the text).
  whatsappGiftLink: (process.env.WHATSAPP_GIFT_LINK || "button").toLowerCase(),
  // Site that serves /gift/<code> pages. Defaults to PUBLIC_URL, then the API host.
  giftLinkBase: process.env.GIFT_LINK_BASE || "",
  // Order updates on WhatsApp (1.18.0): the same order messages the app shows
  // (placed, preparing, on its way, delivered, cancelled, gift sent) also go to
  // the customer's WhatsApp number. Needs WHATSAPP_TOKEN too. "off" turns it off.
  whatsappOrderUpdates: (process.env.WHATSAPP_ORDER_UPDATES || "on").toLowerCase() !== "off",
  // Store alerts (1.18.0): every store notification also goes to the store's phone.
  whatsappVendorAlerts: (process.env.WHATSAPP_VENDOR_ALERTS || "on").toLowerCase() !== "off",
  whatsappVendorLang: (process.env.WHATSAPP_VENDOR_LANG || "en").toLowerCase() === "ar" ? "ar" : "en",
  whatsappOrderTemplate: process.env.WHATSAPP_ORDER_TEMPLATE || "lavish_order_update",
  // Language for WhatsApp when we don't know the customer's app language.
  whatsappDefaultLang: (process.env.WHATSAPP_DEFAULT_LANG || "en").toLowerCase() === "ar" ? "ar" : "en",
  // Payout reminders are checked on this interval (minutes). 0 = off.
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
};

config.usingDefaultJwtSecret = !process.env.JWT_SECRET;

module.exports = config;
