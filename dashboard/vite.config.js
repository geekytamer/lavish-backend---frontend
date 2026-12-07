import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// Security policy for the built dashboard: only our own code runs, data only
// goes to our API, and photos can come from any https address. Added at build
// time only, so `npm run dev` keeps working.
function securityPolicy(apiBase) {
  let apiOrigin = 'https://api.lavishlook.app'
  try { apiOrigin = new URL(apiBase).origin } catch { /* keep default */ }
  const policy = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    `connect-src 'self' ${apiOrigin}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ')
  return {
    name: 'lavish-security-policy',
    apply: 'build',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head' },
      { tag: 'meta', attrs: { name: 'referrer', content: 'strict-origin-when-cross-origin' }, injectTo: 'head' },
    ],
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '')
  return {
    plugins: [react(), securityPolicy(env.VITE_API_BASE_URL || 'https://api.lavishlook.app/api')],
  }
})
