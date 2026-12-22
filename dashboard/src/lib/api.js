import { useMemo } from 'react';
import { DEFAULT_API_BASE, activeKey, currentPortal } from './config.js';
import { useApp } from '../context/app-context.js';

const normalizeBase = (value) => {
  if (!value) return DEFAULT_API_BASE;
  return value.endsWith('/') ? value.slice(0, -1) : value;
};

const parseResponse = async (res) => {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

const toError = (res, data, fallback) => {
  const message = (data && typeof data === 'object' && data.error) || res.statusText || fallback;
  const error = new Error(message);
  error.status = res.status;
  error.data = data;
  error.code = data?.code;
  error.field = data?.field;
  return error;
};

// 1.58.0: requests sent while nobody touched the page for 2 minutes (the bell
// checking for new notifications) are marked, so the server does not count
// them as someone using the dashboard.
const QUIET_AFTER_MS = 2 * 60000;
const quietHeader = () => {
  try {
    const active = Number(localStorage.getItem(activeKey(currentPortal()))) || 0;
    return active && Date.now() - active > QUIET_AFTER_MS ? { 'X-Lavish-Background': '1' } : {};
  } catch {
    return {};
  }
};

/**
 * Small fetch wrapper. `onUnauthorized` runs when the API rejects the token
 * (401), so an expired or revoked session signs the user out instead of
 * leaving them on a dashboard full of errors.
 */
export function createApiClient({ apiBase = DEFAULT_API_BASE, token, onUnauthorized }) {
  const base = normalizeBase(apiBase);
  const authHeader = token ? { Authorization: `Bearer ${token}` } : {};

  const handle = async (res, fallback) => {
    const data = await parseResponse(res);
    if (!res.ok) {
      if ((res.status === 401 || data?.code === 'VENDOR_SUSPENDED') && token && onUnauthorized) {
        // 1.58.0: SESSION_IDLE = nothing was done for 2 hours.
        const reasons = { VENDOR_SUSPENDED: 'suspended', SESSION_IDLE: 'idle' };
        onUnauthorized(reasons[data?.code] || 'expired');
      }
      throw toError(res, data, fallback);
    }
    return data;
  };

  const request = async (path, options = {}) => {
    const res = await fetch(`${base}${path}`, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...authHeader, ...quietHeader(), ...options.headers },
    });
    return handle(res, 'Request failed');
  };

  const get = (path) => request(path, { method: 'GET' });
  const post = (path, body) => request(path, { method: 'POST', body: JSON.stringify(body || {}) });
  const patch = (path, body) => request(path, { method: 'PATCH', body: JSON.stringify(body || {}) });
  const put = (path, body) => request(path, { method: 'PUT', body: JSON.stringify(body || {}) });
  const del = (path) => request(path, { method: 'DELETE' });
  const upload = async (path, file, field = 'file') => {
    const form = new FormData();
    form.append(field, file);
    const res = await fetch(`${base}${path}`, { method: 'POST', headers: authHeader, body: form });
    return handle(res, 'Upload failed');
  };

  return { base, token, request, get, post, put, patch, del, upload };
}

export function useApiClient() {
  const { apiBase, token, handleUnauthorized } = useApp();
  return useMemo(
    () => createApiClient({ apiBase, token, onUnauthorized: handleUnauthorized }),
    [apiBase, token, handleUnauthorized],
  );
}

export const buildQuery = (params = {}) => {
  const defined = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '');
  if (!defined.length) return '';
  return `?${new URLSearchParams(Object.fromEntries(defined)).toString()}`;
};

/** Upload a File and return the stored URL/path the API gives back. */
export async function uploadFile(api, file) {
  const res = await api.upload('/upload', file);
  return res?.file?.url || res?.file?.path || res?.url || '';
}

/** Human message for a failed request. */
export const errorMessage = (err, fallback = 'Something went wrong.') =>
  err?.data?.error || err?.message || fallback;
