const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const compression = require('compression');
const path = require('path');
const db = require('./db');
const config = require('./config');
const storage = require('./services/storage');
const { escapeHtml } = require('./lib/html');

const vendorRoutes = require('./routes/vendors');
const orderRoutes = require('./routes/orders');
const adminRoutes = require('./routes/admin');
const productRoutes = require('./routes/products');
const paymentRoutes = require('./routes/payments');
const payoutRoutes = require('./routes/payouts');
const authRoutes = require('./routes/auth');
const contentRoutes = require('./routes/content');
const uploadRoutes = require('./routes/upload');
const couponRoutes = require('./routes/coupons');
const reviewRoutes = require('./routes/reviews');
const addressRoutes = require('./routes/addresses');
const analyticsRoutes = require('./routes/analytics');
const userRoutes = require('./routes/users');
const notificationRoutes = require('./routes/notifications');
const giftRoutes = require('./routes/gifts');
const shipmentRoutes = require('./routes/shipments');
const driverRoutes = require('./routes/driver');
const { renderDriverPage } = require('./lib/driverPage');
const shipments = require('./lib/shipments');
const subscriptionRoutes = require('./routes/subscriptions');
const loyaltyRoutes = require('./routes/loyalty');
const problemRoutes = require('./routes/problems');
const { renderGiftPage, renderGiftNotFound } = require('./lib/giftPage');
const { clientIp } = require('./lib/adGuard');
const whatsapp = require('./services/whatsapp');
const notify = require('./services/notify');
const push = require('./services/push');
const { emailEnabled } = require('./services/email');

// Deep-link landing page: try the app, then fall back to the store listing.
function openInAppPage(res, deepLink, label) {
  const js = (v) => JSON.stringify(v).replace(/</g, '\\u003c');
  res.set('Content-Type', 'text/html');
  res.send(`
      <!doctype html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>Opening ${escapeHtml(label)}</title>
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <style>
            body { font-family: system-ui, -apple-system, sans-serif; padding: 24px; line-height: 1.5; }
            a { color: #7c3aed; }
          </style>
          <script>
            (function() {
              var deepLink = ${js(deepLink)};
              var androidStore = ${js(config.appStoreAndroidUrl)};
              var iosStore = ${js(config.appStoreIosUrl)};
              var isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
              window.location.href = deepLink;
              setTimeout(function() {
                var target = isIOS ? iosStore : androidStore;
                if (target) window.location.href = target;
              }, 1200);
            })();
          </script>
        </head>
        <body>
          <p>Opening ${escapeHtml(label)}…</p>
          <p><a href="${escapeHtml(deepLink)}">Tap here if not redirected</a></p>
        </body>
      </html>
    `);
}

function createApp() {
  const app = express();

  app.locals.db = db;
  app.disable('x-powered-by');
  // nginx on the same machine forwards requests; trust only its forwarded
  // client address, never one a caller sends from outside.
  app.set('trust proxy', 'loopback');
  storage.ensureUploadsDir();

  app.use((_req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.set('X-Frame-Options', 'DENY');
    // Browsers keep using HTTPS for this site for 6 months.
    res.set('Strict-Transport-Security', 'max-age=15552000');
    res.set('Cross-Origin-Opener-Policy', 'same-origin');
    res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  app.use(cors({ origin: config.corsOrigin }));
  app.use(express.json({ limit: '1mb' }));
  app.use(compression());
  app.use(morgan('dev'));
  // Uploaded photos: never run as a page, even if an old file has an odd name.
  app.use('/uploads', (_req, res, next) => {
    res.set('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
    next();
  }, express.static(path.join(__dirname, '..', 'uploads'), {
    dotfiles: 'deny',
    index: false,
    // 1.30.0: every upload gets a new, unique file name and is never changed,
    // so phones and browsers may keep it for a year instead of downloading
    // the same full-size photo again.
    maxAge: '365d',
    immutable: true,
  }));

  const { version } = require('../package.json');
  app.get('/health', (_req, res) => res.json({
    ok: true, version, email: emailEnabled(), push: push.pushEnabled(), whatsapp: whatsapp.enabled(),
  }));

  app.use('/api/vendors', vendorRoutes);
  app.use('/api/products', productRoutes);
  app.use('/api/orders', orderRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/payouts', payoutRoutes);
  app.use('/api/payments', paymentRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/content', contentRoutes);
  app.use('/api/upload', uploadRoutes);
  app.use('/api/coupons', couponRoutes);
  app.use('/api/reviews', reviewRoutes);
  app.use('/api/addresses', addressRoutes);
  app.use('/api/analytics', analyticsRoutes);
  app.use('/api/users', userRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/gifts', giftRoutes);
  app.use('/api/shipments', shipmentRoutes);
  app.use('/api/delivery-companies', shipmentRoutes.companies);
  app.use('/api/driver', driverRoutes);
  app.use('/api/subscriptions', subscriptionRoutes);
  app.use('/api/loyalty', loyaltyRoutes);
  app.use('/api/problems', problemRoutes);

  // Share links: open the store / product in the app.
  app.get('/open/vendor/:id', (req, res) => {
    openInAppPage(res, `lavish://vendor/${encodeURIComponent(req.params.id)}`, 'store');
  });
  app.get('/open/product/:id', (req, res) => {
    openInAppPage(res, `lavish://product/${encodeURIComponent(req.params.id)}`, 'product');
  });
  // 1.44.0: "See my order" button in the customer's WhatsApp order messages.
  app.get('/open/order/:id', (req, res) => {
    openInAppPage(res, `lavish://order/${encodeURIComponent(req.params.id)}`, 'order');
  });

  // Gift page linked from the recipient's WhatsApp message.
  app.get('/gift/:token', (req, res) => {
    const lang = /^ar\b/i.test(String(req.query.lang || req.get('accept-language') || '')) ? 'ar' : undefined;
    const order = giftRoutes.findGift(db, req.params.token);
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.set('Cache-Control', 'no-store');
    if (!order) return res.status(404).send(renderGiftNotFound(lang));
    res.send(renderGiftPage(giftRoutes.serializeGift(db, order, req), {
      lang, chosen: req.query.chosen === '1', addressSaved: req.query.address === '1',
    }));
  });
  // 1.33.0: the receiver picks size and colour on that page (plain form, no script needed).
  app.post('/gift/:token/choose', express.urlencoded({ extended: false, limit: '20kb' }), async (req, res, next) => {
    try {
      const lang = /^ar\b/i.test(String(req.query.lang || req.get('accept-language') || '')) ? 'ar' : undefined;
      res.set('Content-Type', 'text/html; charset=utf-8');
      res.set('Cache-Control', 'no-store');
      if (!giftRoutes.chooseLimiter.hit(clientIp(req)).allowed) return res.status(429).send('Too many requests');
      const order = giftRoutes.findGift(db, req.params.token);
      if (!order) return res.status(404).send(renderGiftNotFound(lang));
      // 1.43.0: only the receiver, signed in to the app, may choose (a page
      // opened before the update still posts here).
      if (giftRoutes.waitingForChoice(order)) {
        return res.status(403).send(renderGiftPage(giftRoutes.serializeGift(db, order, req), { lang, error: 'receiver', errorCode: 'receiver' }));
      }
      res.redirect(303, `/gift/${encodeURIComponent(req.params.token)}${lang === 'ar' ? '?lang=ar' : ''}`);
    } catch (e) {
      next(e);
    }
  });

  // 1.38.0: the receiver types where to deliver the gift (plain form too).
  app.post('/gift/:token/address', express.urlencoded({ extended: false, limit: '20kb' }), async (req, res, next) => {
    try {
      const lang = /^ar\b/i.test(String(req.query.lang || req.get('accept-language') || '')) ? 'ar' : undefined;
      res.set('Content-Type', 'text/html; charset=utf-8');
      res.set('Cache-Control', 'no-store');
      if (!giftRoutes.chooseLimiter.hit(clientIp(req)).allowed) return res.status(429).send('Too many requests');
      const order = giftRoutes.findGift(db, req.params.token);
      if (!order) return res.status(404).send(renderGiftNotFound(lang));
      // 1.43.0: only the receiver, signed in to the app, may type the address.
      if (giftRoutes.waitingForAddress(order)) {
        return res.status(403).send(renderGiftPage(giftRoutes.serializeGift(db, order, req), { lang, error: 'receiver', errorCode: 'receiver' }));
      }
      res.redirect(303, `/gift/${encodeURIComponent(req.params.token)}${lang === 'ar' ? '?lang=ar' : ''}`);
    } catch (e) {
      next(e);
    }
  });

  // 1.34.0: the driver's delivery page (from the store's link or QR slip).
  // The page itself loads its parcel from /api/driver/<code>; this only
  // serves the page, so a wrong code shows the same page with an error.
  app.get('/d/:token', (req, res) => {
    const lang = /^ar\b/i.test(String(req.query.lang || req.get('accept-language') || '')) ? 'ar' : 'en';
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.set('Cache-Control', 'no-store');
    res.set('X-Robots-Tag', 'noindex, nofollow');
    // This page may use the phone's location (live tracking) and camera (photo).
    res.set('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(self)');
    res.set('Content-Security-Policy', [
      "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:", "connect-src 'self'", 'frame-src https://www.openstreetmap.org',
      "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
    ].join('; '));
    res.send(renderDriverPage({ lang }));
  });

  // Simple landing/fallback so deep link redirects have a page to land on
  app.get('/', (req, res) => {
    const { status, order_id: orderId, session_id: sessionId } = req.query || {};
    if (status && orderId) {
      const params = [`status=${encodeURIComponent(status)}`, `order_id=${encodeURIComponent(orderId)}`];
      if (sessionId) params.push(`session_id=${encodeURIComponent(sessionId)}`);
      const target = `${config.appDeepLink}?${params.join('&')}`;
      return res.send(
        `<html><body>
          <p>Payment status: <strong>${escapeHtml(status)}</strong></p>
          <p>Order: ${escapeHtml(orderId)}</p>
          <p><a href="${escapeHtml(target)}">Open in app</a></p>
        </body></html>`,
      );
    }
    res.send('Lavish backend is running.');
  });

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  app.use((err, _req, res, _next) => {
    // Client errors from body parsing (bad JSON, payload too large) keep their status.
    if (err && err.status >= 400 && err.status < 500 && err.expose) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  });

  return app;
}

async function start() {
  await db.ready;
  if (config.usingDefaultJwtSecret) {
    console.warn('[SECURITY] JWT_SECRET is not set: tokens are signed with a public default. Set JWT_SECRET in production.');
  }
  console.log(`[payments] Thawani ${config.thawaniEnv} at ${config.thawaniBaseUrl}`);
  const app = createApp();
  app.listen(config.port, () => {
    console.log(`Backend listening on http://localhost:${config.port}`);
  });
  console.log(`[notifications] email ${emailEnabled() ? 'on' : 'off (no RESEND_API_KEY)'}, phone push ${push.pushEnabled() ? 'on' : 'off (no Firebase key)'}, WhatsApp gifts ${whatsapp.enabled() ? 'on' : 'off (no WHATSAPP_TOKEN)'}`);
  // Weekly/monthly payout reminders: each finished period is reminded once.
  if (config.reminderCheckMinutes > 0) {
    const check = () => notify.runDueReminders(db).catch((e) => console.error('Payout reminders failed', e?.message || e));
    setTimeout(check, 15000);
    setInterval(check, config.reminderCheckMinutes * 60000).unref();
  }
  // 1.34.0: live delivery locations stop by themselves (6 h, or 10 min silent).
  setInterval(() => {
    try { shipments.stopOldLiveSharing(db); } catch (e) { console.error('Live sharing cleanup failed', e?.message || e); }
  }, 5 * 60000).unref();
  // 1.54.0: unpaid orders give their pieces back after a while.
  const release = () => paymentRoutes.releaseAbandoned(db)
    .then((n) => { if (n) console.log(`[payments] ${n} unpaid order(s) released`); })
    .catch((e) => console.error('Releasing unpaid orders failed', e?.message || e));
  setTimeout(release, 60000);
  setInterval(release, 15 * 60000).unref();
  // 1.37.0: problems the customer left alone after the store answered close by themselves.
  const closeProblems = () => {
    try { problemRoutes.autoClose(db); } catch (e) { console.error('Problem auto-close failed', e?.message || e); }
    // 1.54.0: settled problems lose their chat (decided ones after 90 days).
    try { problemRoutes.clearSettledChats(db); } catch (e) { console.error('Problem chat delete failed', e?.message || e); }
  };
  setInterval(closeProblems, 60 * 60000).unref();
  // 1.58.0: forget dashboard sign-ins that ended because nobody used them.
  setInterval(() => {
    try { require('./middleware/auth').clearIdleSessions(); } catch (e) { console.error('Sign-in cleanup failed', e?.message || e); }
  }, 30 * 60000).unref();
  // 1.44.0: "Send to many" on WhatsApp goes out from its queue, within Meta's daily limit.
  setInterval(() => notify.runWhatsappQueue(db).catch((e) => console.error('WhatsApp queue failed', e?.message || e)), 60000).unref();
  // 1.53.0: store packages renew from the saved card about a day before they end.
  const renew = () => require('./routes/subscriptions').runRenewals(db).catch((e) => console.error('Package renewals failed', e?.message || e));
  setTimeout(renew, 60000);
  setInterval(renew, 60 * 60000).unref();
  // 1.21.0: tell followers about stores' new products (one alert per batch).
  if (config.followAlertCheckMinutes > 0) {
    const alerts = () => notify.runFollowAlerts(db).catch((e) => console.error('Follow alerts failed', e?.message || e));
    setInterval(alerts, config.followAlertCheckMinutes * 60000).unref();
  }
}

if (require.main === module) {
  start().catch((err) => {
    console.error('Failed to start server', err);
    process.exit(1);
  });
}

module.exports = { createApp };
