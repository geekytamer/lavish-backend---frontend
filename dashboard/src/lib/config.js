// Use the build-time env variable or fall back to the production API.
export const DEFAULT_API_BASE = import.meta.env.VITE_API_BASE_URL || 'https://api.lavishlook.app/api';

// Older versions (1.9.1 and before) kept one login for the whole browser
// under these keys. They are removed on load so every tab starts clean.
export const LEGACY_STORAGE_KEYS = ['lavish.jwt', 'lavish.role', 'lavish.vendorId', 'lavish.email'];

/**
 * The dashboard has two separate doors:
 *   /admin/...  Lavish administrators only
 *   /...        store owners (merchants) only
 * Each door keeps its own login, and each browser tab keeps its own login,
 * so several accounts can be open side by side.
 */
export const ADMIN_BASE = '/admin';

export function currentPortal() {
  if (typeof window === 'undefined') return 'store';
  const p = window.location.pathname;
  return p === ADMIN_BASE || p.startsWith(`${ADMIN_BASE}/`) ? 'admin' : 'store';
}

// Which account role each door accepts.
export const PORTAL_ROLE = { admin: 'admin', store: 'vendor' };

export const sessionKey = (portal) => `lavish.session.${portal}`;
export const rememberKey = (portal) => `lavish.remember.${portal}`;

// Roles allowed into this dashboard. Customers use the mobile app.
export const DASHBOARD_ROLES = ['admin', 'vendor'];
