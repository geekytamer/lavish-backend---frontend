// Use the build-time env variable or fall back to the production API.
export const DEFAULT_API_BASE = import.meta.env.VITE_API_BASE_URL || 'https://api.lavishlook.app/api';

export const STORAGE_KEYS = {
  token: 'lavish.jwt',
  role: 'lavish.role',
  vendorId: 'lavish.vendorId',
};

// Roles allowed into this dashboard. Customers use the mobile app.
export const DASHBOARD_ROLES = ['admin', 'vendor'];
