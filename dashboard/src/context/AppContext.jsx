import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ADMIN_BASE,
  DEFAULT_API_BASE,
  LEGACY_STORAGE_KEYS,
  PORTAL_ROLE,
  currentPortal,
  rememberKey,
  sessionKey,
} from '../lib/config.js';
import { AppContext } from './app-context.js';
import { t } from '../i18n/index.js';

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
  const tabSession = readJson(sessionStorage, sessionKey(portal));
  if (usable(tabSession, portal)) return tabSession;
  const remembered = readJson(localStorage, rememberKey(portal));
  if (usable(remembered, portal)) return remembered;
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

  const login = useCallback(async ({ email: loginEmail, password, remember = true }) => {
    const res = await fetch(`${DEFAULT_API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: loginEmail, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (data?.code === 'VENDOR_SUSPENDED') {
        throw new Error(t("This store is suspended. Please contact Lavish support."));
      }
      throw new Error(data?.error || t("Login failed"));
    }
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
      throw new Error(
        data.role === 'admin'
          ? t("Administrators sign in at {0}", { 0: `${origin}${ADMIN_BASE}` })
          : t("This account cannot access the dashboard. Please use the Lavish app."),
      );
    }
    if (data.role === 'vendor' && !data.vendorId) {
      throw new Error(t("This merchant account is not linked to a store yet. Please contact Lavish support."));
    }
    const next = { token: data.token, role: data.role, vendorId: data.vendorId || '', email: loginEmail };
    writeJson(localStorage, rememberKey(portal), remember ? next : null);
    setSignOutReason('');
    setSession(next);
    return data;
  }, [portal]);

  const logout = useCallback(() => {
    setSignOutReason('');
    clearSession();
  }, [clearSession]);

  const handleUnauthorized = useCallback(
    (reason = 'expired') => {
      setSignOutReason(reason);
      clearSession();
    },
    [clearSession],
  );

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
      logout,
      handleUnauthorized,
    }),
    [portal, token, role, vendorId, email, signOutReason, login, logout, handleUnauthorized],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
