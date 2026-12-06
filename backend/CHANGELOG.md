# Backend changelog

Check the running version at `GET /health` → `{ "ok": true, "version": "x.y.z" }`.

## 1.1.0 — 2026-12-01
- Security: customer-only sign-up, Thawani-verified payments, login required on payouts/admin/order details/saved cards, token re-checks, login throttling.
- Bug fixes: saved addresses, overselling, stock returned on cancelled payment, order history kept when deleting stores/products.
- New: store contact details and approval/suspension, product SKU and draft/hidden status, real-data stats endpoints.
- Details: `docs/API_CHANGES.md`.

## 1.0.0
- Previous release.
