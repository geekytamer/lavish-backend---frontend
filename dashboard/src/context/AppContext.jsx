import { useCallback, useEffect, useMemo, useState } from 'react';
import { DASHBOARD_ROLES, DEFAULT_API_BASE, STORAGE_KEYS } from '../lib/config.js';
import { AppContext } from './app-context.js';
import { t } from '../i18n/index.js';

const safeGet = (key, fallback) => {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
};

const safeSet = (key, value) => {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // Storage can be blocked (private mode); the session still works in memory.
  }
};

/** Reads the JWT payload without verifying it, only to spot an expired token early. */
function tokenExpired(token) {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return typeof payload.exp === 'number' && payload.exp * 1000 < Date.now();
  } catch {
    return false;
  }
}

export function AppProvider({ children }) {
  const [token, setToken] = useState(() => {
    const tItem = safeGet(STORAGE_KEYS.token, '');
    return tItem && !tokenExpired(tItem) ? tItem : '';
  });
  const [role, setRole] = useState(() => safeGet(STORAGE_KEYS.role, ''));
  const [vendorId, setVendorId] = useState(() => safeGet(STORAGE_KEYS.vendorId, ''));
  const [email, setEmail] = useState(() => safeGet('lavish.email', ''));
  const [signOutReason, setSignOutReason] = useState('');

  useEffect(() => {
    safeSet(STORAGE_KEYS.token, token);
    safeSet(STORAGE_KEYS.role, role);
    safeSet(STORAGE_KEYS.vendorId, vendorId);
    safeSet('lavish.email', email);
  }, [token, role, vendorId, email]);

  const clearSession = useCallback(() => {
    setToken('');
    setRole('');
    setVendorId('');
    setEmail('');
  }, []);

  const login = useCallback(async ({ email: loginEmail, password }) => {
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
    // Customers sign in through the mobile app; the dashboard is staff only.
    if (!DASHBOARD_ROLES.includes(data.role)) {
      throw new Error(t("This account cannot access the dashboard. Please use the Lavish app."));
    }
    if (data.role === 'vendor' && !data.vendorId) {
      throw new Error(t("This merchant account is not linked to a store yet. Please contact Lavish support."));
    }
    setSignOutReason('');
    setToken(data.token);
    setRole(data.role);
    setVendorId(data.vendorId || '');
    setEmail(loginEmail);
    return data;
  }, []);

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
      token,
      role,
      vendorId,
      email,
      isAdmin: role === 'admin',
      isVendor: role === 'vendor',
      isAuthed: Boolean(token) && DASHBOARD_ROLES.includes(role),
      signOutReason,
      login,
      logout,
      handleUnauthorized,
    }),
    [token, role, vendorId, email, signOutReason, login, logout, handleUnauthorized],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
