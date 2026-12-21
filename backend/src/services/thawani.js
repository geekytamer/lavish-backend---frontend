// Minimal Thawani Checkout API client. Host comes from config (UAT by default;
// THAWANI_ENV=production or THAWANI_BASE_URL switches it).
const https = require('https');
const config = require('../config');

function request(method, path, body) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, config.thawaniBaseUrl);
    const payload = body ? JSON.stringify(body) : null;
    const req = https.request(
      {
        method,
        hostname: url.hostname,
        port: url.port || undefined,
        path: url.pathname + url.search,
        headers: {
          Accept: 'application/json',
          'thawani-api-key': config.thawaniSecret,
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
        },
        timeout: 15000,
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          let parsed = null;
          try {
            parsed = data ? JSON.parse(data) : null;
          } catch (e) {
            parsed = null;
          }
          resolve({ status: res.statusCode, body: parsed, raw: data });
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('Thawani request timed out')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function payUrl(sessionId) {
  return `${config.thawaniBaseUrl}/pay/${encodeURIComponent(sessionId)}?key=${encodeURIComponent(config.thawaniPublishable)}`;
}

const client = {
  request,
  payUrl,
  createSession: (body) => request('POST', '/api/v1/checkout/session', body),
  getSession: (sessionId) => request('GET', `/api/v1/checkout/session/${encodeURIComponent(sessionId)}`),
  getSessionByReference: (ref) => request('GET', `/api/v1/checkout/reference/${encodeURIComponent(ref)}`),
  createCustomer: (body) => request('POST', '/api/v1/customers', body),
  listPaymentMethods: (customerId) =>
    request('GET', `/api/v1/payment_methods?customer_id=${encodeURIComponent(customerId)}`),
  // 1.53.0: charge a saved card (store package renewals).
  deletePaymentMethod: (cardId) => request('DELETE', `/api/v1/payment_methods/${encodeURIComponent(cardId)}`),
  createIntent: (body) => request('POST', '/api/v1/payment_intents', body),
  confirmIntent: (intentId) => request('POST', `/api/v1/payment_intents/${encodeURIComponent(intentId)}/confirm`),
  getIntent: (intentId) => request('GET', `/api/v1/payment_intents/${encodeURIComponent(intentId)}`),
};

module.exports = client;
