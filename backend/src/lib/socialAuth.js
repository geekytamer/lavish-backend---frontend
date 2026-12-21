// 1.49.0: checks the sign-in tokens that Google and Apple give the app.
//
// The app signs the customer in with Google or Apple on the phone and sends us
// the "ID token" it got back. That token is signed by Google or Apple, so we
// check the signature with their public keys, check it was made for OUR app
// (audience), not by someone else, and not expired. Only then do we trust the
// account id (`sub`) and email inside it.
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../config');

const PROVIDERS = {
  google: {
    keysUrl: 'https://www.googleapis.com/oauth2/v3/certs',
    issuers: ['https://accounts.google.com', 'accounts.google.com'],
    audiences: () => [config.googleWebClientId, config.googleIosClientId, ...config.googleExtraClientIds].filter(Boolean),
  },
  apple: {
    keysUrl: 'https://appleid.apple.com/auth/keys',
    issuers: ['https://appleid.apple.com'],
    audiences: () => [config.appleBundleId, config.appleServiceId].filter(Boolean),
  },
};

const KEYS_TTL_MS = 6 * 60 * 60 * 1000;
const keyCache = new Map(); // provider -> { at, keys: [jwk] }

// Tests replace this to serve their own keys.
let fetchKeys = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Could not load sign-in keys (${res.status})`);
  const body = await res.json();
  return Array.isArray(body.keys) ? body.keys : [];
};

function setKeyFetcher(fn) {
  fetchKeys = fn;
  keyCache.clear();
}

function enabled(provider) {
  const p = PROVIDERS[provider];
  return Boolean(p && p.audiences().length);
}

async function keyFor(provider, kid) {
  const p = PROVIDERS[provider];
  let cached = keyCache.get(provider);
  const fresh = cached && Date.now() - cached.at < KEYS_TTL_MS;
  let jwk = fresh ? cached.keys.find((k) => k.kid === kid) : null;
  // Unknown key id: Google and Apple change keys now and then, so load again.
  if (!jwk) {
    cached = { at: Date.now(), keys: await fetchKeys(p.keysUrl) };
    keyCache.set(provider, cached);
    jwk = cached.keys.find((k) => k.kid === kid);
  }
  if (!jwk) return null;
  return crypto.createPublicKey({ key: jwk, format: 'jwk' });
}

class SocialTokenError extends Error {}

function sha256(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex');
}

// Returns { provider, subject, email, emailVerified, privateEmail } or throws
// SocialTokenError. `nonce` (Apple): the plain nonce the app made; the token
// holds its SHA-256, so a token caught in transit can't be replayed elsewhere.
async function verifyIdToken(provider, idToken, { nonce } = {}) {
  const p = PROVIDERS[provider];
  if (!p) throw new SocialTokenError('Unknown sign-in provider');
  if (!enabled(provider)) throw new SocialTokenError('This sign-in is not turned on yet');
  if (typeof idToken !== 'string' || idToken.length > 8000) throw new SocialTokenError('Missing sign-in token');

  const decoded = jwt.decode(idToken, { complete: true });
  if (!decoded || !decoded.header || !decoded.header.kid) throw new SocialTokenError('Bad sign-in token');
  if (decoded.header.alg !== 'RS256') throw new SocialTokenError('Bad sign-in token');

  let key;
  try {
    key = await keyFor(provider, decoded.header.kid);
  } catch (e) {
    throw new SocialTokenError('Could not check the sign-in. Please try again.');
  }
  if (!key) throw new SocialTokenError('Bad sign-in token');

  let claims;
  try {
    claims = jwt.verify(idToken, key, {
      algorithms: ['RS256'],
      issuer: p.issuers,
      audience: p.audiences(),
      clockTolerance: 60,
    });
  } catch (e) {
    throw new SocialTokenError('Sign-in expired or not for this app. Please try again.');
  }
  if (!claims.sub) throw new SocialTokenError('Bad sign-in token');

  if (provider === 'apple' && claims.nonce) {
    if (!nonce || (claims.nonce !== sha256(nonce) && claims.nonce !== nonce)) {
      throw new SocialTokenError('Sign-in expired or not for this app. Please try again.');
    }
  }

  const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : null;
  // Google and Apple send email_verified as true or "true".
  const emailVerified = claims.email_verified === true || claims.email_verified === 'true';
  // Apple "Hide my email": a relay address that forwards to the customer.
  const privateEmail = claims.is_private_email === true || claims.is_private_email === 'true'
    || Boolean(email && email.endsWith('@privaterelay.appleid.com'));
  return { provider, subject: String(claims.sub), email, emailVerified, privateEmail };
}

module.exports = { verifyIdToken, enabled, setKeyFetcher, SocialTokenError, sha256, PROVIDERS };
