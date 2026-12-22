// Use the build-time env variable or fall back to the production API.
export const DEFAULT_API_BASE = import.meta.env.VITE_API_BASE_URL || 'https://api.lavishlook.app/api';

// Older versions (1.9.1 and before) kept one login for the whole browser
// under these keys. They are removed on load so every tab starts clean.
export const LEGACY_STORAGE_KEYS = ['lavish.jwt', 'lavish.role', 'lavish.vendorId', 'lavish.email'];

/**
 * The dashboard has two separate doors:
 *   /<secret>/... Lavish administrators only (1.23.0: a secret address)
 *   /...          store owners (merchants) only
 * Each door keeps its own login, and each browser tab keeps its own login,
 * so several accounts can be open side by side.
 *
 * 1.23.0: the live site is built twice (scripts/build-dashboards.sh):
 *   VITE_PORTAL=store  the store dashboard. It has no admin pages and no
 *                      trace of the admin address.
 *   VITE_PORTAL=admin  the admin dashboard, served only under the secret
 *                      address VITE_ADMIN_BASE. It sends VITE_ADMIN_DOOR to
 *                      the server, which refuses admin sign-ins without it.
 * Unset (npm run dev): one build with both doors, admin at /admin.
 * The secret is never written in this repository.
 */
export const PORTAL_BUILD = import.meta.env.VITE_PORTAL || 'both';
export const ADMIN_BASE = (import.meta.env.VITE_ADMIN_BASE || '/admin').replace(/\/$/, '');
export const ADMIN_DOOR = import.meta.env.VITE_ADMIN_DOOR || '';

export function currentPortal() {
  if (PORTAL_BUILD === 'store') return 'store';
  if (PORTAL_BUILD === 'admin') return 'admin';
  if (typeof window === 'undefined') return 'store';
  const p = window.location.pathname;
  return p === ADMIN_BASE || p.startsWith(`${ADMIN_BASE}/`) ? 'admin' : 'store';
}

// Sent with admin sign-in requests only.
export const doorHeaders = (portal) => (portal === 'admin' && ADMIN_DOOR ? { 'X-Lavish-Door': ADMIN_DOOR } : {});

// Which account role each door accepts.
export const PORTAL_ROLE = { admin: 'admin', store: 'vendor' };

export const sessionKey = (portal) => `lavish.session.${portal}`;
export const rememberKey = (portal) => `lavish.remember.${portal}`;

// 1.58.0: a dashboard signs out by itself when nothing was done for 2 hours
// (the server sends its own number at sign-in and always has the last word).
export const DEFAULT_IDLE_MINUTES = 120;
// When this browser last saw the person do something, shared by its tabs.
export const activeKey = (portal) => `lavish.active.${portal}`;

// Roles allowed into this dashboard. Customers use the mobile app.
export const DASHBOARD_ROLES = ['admin', 'vendor'];
