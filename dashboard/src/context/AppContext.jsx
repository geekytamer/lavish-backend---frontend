import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_API_BASE,
  DEFAULT_IDLE_MINUTES,
  activeKey,
  LEGACY_STORAGE_KEYS,
  PORTAL_ROLE,
  currentPortal,
  doorHeaders,
  rememberKey,
  sessionKey,
} from '../lib/config.js';
import { AppContext } from './app-context.js';
import { getLang, t } from '../i18n/index.js';

const readJson = (storage, key) => {
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

const writeJson = (storage, key, value) => {
  try {
    if (value) storage.setItem(key, JSON.stringify(value));
    else storage.removeItem(key);
  } catch {
    // Storage can be blocked (private mode); the session still works in memory.
  }
};

const EMPTY = { token: '', role: '', vendorId: '', email: '' };

/** Reads the JWT payload without verifying it, only to spot an expired token early. */
function tokenExpired(token) {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return typeof payload.exp === 'number' && payload.exp * 1000 < Date.now();
  } catch {
    return false;
  }
}

// 1.58.0: when the person last did something in this browser (any tab).
const readActive = (portal) => {
  try {
    return Number(localStorage.getItem(activeKey(portal))) || 0;
  } catch {
    return 0;
  }
};
const writeActive = (portal, at) => {
  try {
    localStorage.setItem(activeKey(portal), String(at));
  } catch {
    // ignore
  }
};
const idleMsOf = (saved) => (Number(saved?.idleMinutes) > 0 ? Number(saved.idleMinutes) : DEFAULT_IDLE_MINUTES) * 60000;

/** A saved session is usable only if it is complete, not expired and for this door. */
function usable(saved, portal) {
  return Boolean(
    saved && saved.token && !tokenExpired(saved.token) && saved.role === PORTAL_ROLE[portal],
  );
}

/**
 * Where the login lives:
 * - sessionStorage (this tab only): every tab keeps its own account, so an
 *   admin tab and one or more store tabs can be open at the same time
 *   without replacing each other. Survives refresh of that tab.
 * - localStorage (only with "Keep me signed in"): used just to start a brand
 *   new tab already signed in. It never changes a tab that is already open.
 */
function loadInitialSession(portal) {
  try {
    LEGACY_STORAGE_KEYS.forEach((k) => localStorage.removeItem(k));
  } catch {
    // ignore
  }
  // 1.58.0: a saved sign-in nobody used for 2 hours is not opened again.
  const active = readActive(portal);
  const fresh = (saved) => usable(saved, portal) && (!active || Date.now() - active < idleMsOf(saved));
  const tabSession = readJson(sessionStorage, sessionKey(portal));
  if (fresh(tabSession)) return tabSession;
  const remembered = readJson(localStorage, rememberKey(portal));
  if (fresh(remembered)) return remembered;
  if (usable(remembered, portal)) writeJson(localStorage, rememberKey(portal), null);
  return EMPTY;
}

export function AppProvider({ children }) {
  const [portal] = useState(currentPortal);
  const [session, setSession] = useState(() => loadInitialSession(portal));
  const [signOutReason, setSignOutReason] = useState('');
  const { token, role, vendorId, email } = session;

  useEffect(() => {
    writeJson(sessionStorage, sessionKey(portal), session.token ? session : null);
  }, [portal, session]);

  const clearSession = useCallback(() => {
    setSession((current) => {
      // Forget "keep me signed in" too, but only if it is this same account;
      // another account remembered from a different tab is left alone.
      const remembered = readJson(localStorage, rememberKey(portal));
      if (remembered && remembered.token === current.token) writeJson(localStorage, rememberKey(portal), null);
      return EMPTY;
    });
  }, [portal]);

  // Turns a successful sign-in answer into this tab's session.
  const acceptLogin = useCallback((data, loginEmail, remember) => {
    const origin = typeof window !== 'undefined' ? window.location.origin.replace(/^https?:\/\//, '') : '';
    // Each door only lets in its own kind of account.
    if (portal === 'admin' && data.role !== 'admin') {
      throw new Error(
        data.role === 'vendor'
          ? t("This sign-in page is only for Lavish administrators. Store owners sign in at {0}", { 0: origin })
          : t("This account cannot access the dashboard. Please use the Lavish app."),
      );
    }
    if (portal === 'store' && data.role !== 'vendor') {
      // 1.23.0: never say where the admin page is.
      throw new Error(t("This account cannot access the dashboard. Please use the Lavish app."));
    }
    if (data.role === 'vendor' && !data.vendorId) {
      throw new Error(t("This merchant account is not linked to a store yet. Please contact Lavish support."));
    }
    const next = {
      token: data.token, role: data.role, vendorId: data.vendorId || '', email: loginEmail,
      idleMinutes: Number(data.idleMinutes) || DEFAULT_IDLE_MINUTES,
    };
    writeActive(portal, Date.now());
    writeJson(localStorage, rememberKey(portal), remember ? next : null);
    setSignOutReason('');
    setSession(next);
    return data;
  }, [portal]);

  const post = useCallback(async (path, body) => {
    const res = await fetch(`${DEFAULT_API_BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...doorHeaders(portal) },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (data?.code === 'VENDOR_SUSPENDED') {
        throw new Error(t("This store is suspended. Please contact Lavish support."));
      }
      const err = new Error(data?.error || t("Login failed"));
      err.code = data?.code;
      throw err;
    }
    return data;
  }, [portal]);

  // Step 1: email + password. Admins then get { needsCode, challenge, sentTo }
  // and finish with confirmCode (1.23.0).
  const login = useCallback(async ({ email: loginEmail, password, remember = true }) => {
    const data = await post('/auth/login', { email: loginEmail, password });
    // 1.57.0: needsSetup = first sign-in with a password an admin gave.
    if (data.needsCode || data.needsSetup) return data;
    return acceptLogin(data, loginEmail, remember);
  }, [post, acceptLogin]);

  // 1.57.0: choose your own username and password (code on WhatsApp, 2 minutes).
  const startSetup = useCallback(
    ({ setupToken, username, newPassword }) => post('/auth/setup/start', { setupToken, username, newPassword, lang: getLang() }),
    [post],
  );
  const confirmSetup = useCallback(async ({ challenge, code, username, remember = true }) => {
    const data = await post('/auth/setup/confirm', { challenge, code });
    return acceptLogin(data, username, remember);
  }, [post, acceptLogin]);

  // 1.57.0: forgot password (same kind of code).
  const startForgot = useCallback(({ email: loginEmail }) => post('/auth/forgot', { email: loginEmail, lang: getLang() }), [post]);
  const confirmForgot = useCallback(async ({ challenge, code, newPassword, email: loginEmail, remember = true }) => {
    const data = await post('/auth/forgot/confirm', { challenge, code, newPassword });
    return acceptLogin(data, loginEmail, remember);
  }, [post, acceptLogin]);

  const confirmCode = useCallback(async ({ challenge, code, email: loginEmail, remember = true }) => {
    const data = await post('/auth/login/code', { challenge, code });
    return acceptLogin(data, loginEmail, remember);
  }, [post, acceptLogin]);

  // 1.58.0: tells the server too, so the sign-in stops working at once.
  const endOnServer = useCallback((oldToken) => {
    if (!oldToken) return;
    fetch(`${DEFAULT_API_BASE}/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${oldToken}` },
      body: '{}',
      keepalive: true,
    }).catch(() => {});
  }, []);

  const logout = useCallback(() => {
    endOnServer(token);
    setSignOutReason('');
    clearSession();
  }, [clearSession, endOnServer, token]);

  const handleUnauthorized = useCallback(
    (reason = 'expired') => {
      setSignOutReason(reason);
      clearSession();
    },
    [clearSession],
  );

  // 1.58.0 (owner, 2026-12-22): nothing done for 2 hours = signed out at once,
  // also with the page left open. Doing something = pressing, typing, moving
  // the mouse or scrolling, in any tab of this browser.
  useEffect(() => {
    if (!token) return undefined;
    const idleMs = idleMsOf(session);
    let lastActive = Math.max(readActive(portal), Date.now() - 1000);
    let lastSaved = 0;
    let lastPing = Date.now();

    const signOutIdle = () => {
      endOnServer(token);
      handleUnauthorized('idle');
    };
    const check = () => {
      lastActive = Math.max(lastActive, readActive(portal));
      if (Date.now() - lastActive >= idleMs) signOutIdle();
    };
    const onActivity = () => {
      const now = Date.now();
      // Back after 2 hours (for example the laptop was closed): out first.
      if (now - Math.max(lastActive, readActive(portal)) >= idleMs) {
        signOutIdle();
        return;
      }
      lastActive = now;
      if (now - lastSaved > 5000) {
        lastSaved = now;
        writeActive(portal, now);
      }
      // Working on one page for a long time (a long form) sends nothing to the
      // server, so tell it now and then that the person is still here.
      if (now - lastPing > 5 * 60000) {
        lastPing = now;
        fetch(`${DEFAULT_API_BASE}/auth/me`, { headers: { Authorization: `Bearer ${token}` } })
          .then((res) => (res.status === 401 ? res.json().catch(() => ({})).then((d) => handleUnauthorized(d?.code === 'SESSION_IDLE' ? 'idle' : 'expired')) : null))
          .catch(() => {});
      }
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };

    const events = ['pointerdown', 'keydown', 'mousemove', 'wheel', 'touchstart', 'scroll'];
    events.forEach((name) => window.addEventListener(name, onActivity, { passive: true, capture: true }));
    document.addEventListener('visibilitychange', onVisible);
    const timer = setInterval(check, 30000);
    check();
    return () => {
      events.forEach((name) => window.removeEventListener(name, onActivity, { capture: true }));
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(timer);
    };
  }, [token, portal, session, endOnServer, handleUnauthorized]);

  const value = useMemo(
    () => ({
      apiBase: DEFAULT_API_BASE,
      portal,
      token,
      role,
      vendorId,
      email,
      isAdmin: role === 'admin',
      isVendor: role === 'vendor',
      isAuthed: Boolean(token) && role === PORTAL_ROLE[portal],
      signOutReason,
      login,
      confirmCode,
      startSetup,
      confirmSetup,
      startForgot,
      confirmForgot,
      logout,
      handleUnauthorized,
    }),
    [portal, token, role, vendorId, email, signOutReason, login, confirmCode, startSetup, confirmSetup, startForgot, confirmForgot, logout, handleUnauthorized],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
