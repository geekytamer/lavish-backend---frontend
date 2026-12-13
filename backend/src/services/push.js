// Phone push notifications through Firebase Cloud Messaging (HTTP v1 API).
// Needs a Firebase service-account key (FIREBASE_SERVICE_ACCOUNT as JSON, or
// FIREBASE_SERVICE_ACCOUNT_FILE as a path). Without it, push is skipped and
// everything else (in-app inbox, dashboard bell, emails) still works.
const fs = require('fs');
const jwt = require('jsonwebtoken');
const config = require('../config');
const { androidIcon } = require('../lib/notifIcons');

let account;
let accountLoaded = false;
let cachedToken = null;

function loadAccount() {
  if (accountLoaded) return account;
  accountLoaded = true;
  try {
    const raw = config.firebaseServiceAccount
      || (config.firebaseServiceAccountFile ? fs.readFileSync(config.firebaseServiceAccountFile, 'utf8') : '');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed.client_email && parsed.private_key && parsed.project_id) account = parsed;
      else console.error('Firebase service account is missing client_email/private_key/project_id; push is off');
    }
  } catch (e) {
    console.error('Could not read the Firebase service account; push is off:', e.message);
  }
  return account;
}

const pushEnabled = () => Boolean(loadAccount());

async function accessToken() {
  if (cachedToken && cachedToken.expires > Date.now() + 60000) return cachedToken.value;
  const acc = loadAccount();
  const now = Math.floor(Date.now() / 1000);
  const tokenUri = acc.token_uri || 'https://oauth2.googleapis.com/token';
  const assertion = jwt.sign(
    { iss: acc.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: tokenUri, iat: now, exp: now + 3600 },
    acc.private_key,
    { algorithm: 'RS256' },
  );
  const res = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) throw new Error(`Firebase sign-in failed (${res.status})`);
  cachedToken = { value: body.access_token, expires: Date.now() + (Number(body.expires_in) || 3600) * 1000 };
  return cachedToken.value;
}

// FCM data values must be strings.
const stringify = (data) => Object.fromEntries(
  Object.entries(data || {}).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]),
);

/** The FCM message for one phone. */
function messageFor(token, { title, body, data }) {
  return {
    token,
    notification: { title, body },
    data: stringify(data),
    android: {
      priority: 'high',
      notification: {
        channel_id: 'lavish_orders',
        sound: 'default',
        // 1.25.0: the LL logo with a sign for this kind of message
        // (app 2.18.0 has the icons; older apps show the default one).
        icon: androidIcon(data && data.type),
        color: '#9255C8',
      },
    },
    apns: { payload: { aps: { sound: 'default' } } },
  };
}

/**
 * Send one notification to the given device tokens.
 * Returns the tokens Firebase says are no longer valid (to delete).
 */
async function sendToTokens(tokens, { title, body, data }) {
  if (!tokens.length || !pushEnabled()) return [];
  const acc = loadAccount();
  let auth;
  try {
    auth = await accessToken();
  } catch (e) {
    console.error('Push skipped:', e.message);
    return [];
  }
  const dead = [];
  await Promise.all(tokens.map(async (token) => {
    try {
      const res = await fetch(`https://fcm.googleapis.com/v1/projects/${acc.project_id}/messages:send`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: messageFor(token, { title, body, data }) }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        const code = JSON.stringify(err);
        if (res.status === 404 || code.includes('UNREGISTERED') || code.includes('registration token is not a valid')) dead.push(token);
        else console.error('Push failed', res.status, code.slice(0, 300));
      }
    } catch (e) {
      console.error('Push failed', e.message);
    }
  }));
  return dead;
}

module.exports = { pushEnabled, sendToTokens, messageFor };
