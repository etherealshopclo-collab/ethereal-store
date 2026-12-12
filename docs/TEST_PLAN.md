# ETHEREAL — Test Plan & Verification Matrix

| Area | Test Case | Execution Method | Status |
|---|---|---|---|
| Currency & Timezone | Integer `paisa` <-> `Rs. X,XXX` formatting; Asia/Karachi date conversion; exact 30-day offset from `received_at` | `packages/shared/src/__tests__/money-and-time.test.ts` (Vitest) | **Passed (5/5)** |
| Catalogue & Seed | Published storefront bootstrap loads 8 products and initially features `The Blade` + `I Rejected Humanity` | `apps/api/src/__tests__/api-regression.test.ts` | **Passed** |
| Atomic Checkout & Stock Guard | Competing purchases for last stock unit reject second buyer (`409 Conflict`) and keep `stock >= 0`; `Idempotency-Key` replays safely | `apps/api/src/__tests__/api-regression.test.ts` | **Passed** |
| Manual Payment & Private Proof | Uploaded payment receipt lands under private `proofs/` R2 prefix; `/api/media/object/proofs/...` returns `404`; authenticated Admin route streams `200`; initial status is `Pending Verification` | `apps/api/src/__tests__/api-regression.test.ts` | **Passed** |
| Order Tracking & Cancel | Requires matching `orderNumber + phone`; customer cancel allowed on `Confirmed` (restores stock), blocked on `Shipped` | `apps/api/src/__tests__/api-regression.test.ts` | **Passed** |
| 30-Day Retention Engine | Anchors expiry strictly to `received_at` (never `delivered_at`); preserves orders <30d, unresolved `order_holds`, `Pending Verification`, non-PII aggregates, and Owner products/site_versions/media | `apps/api/src/__tests__/api-regression.test.ts` | **Passed** |
| Backup & Purge-Manifest Replay | Encrypted backup created before purge -> retention deletes expired order -> restore replays `purge_manifest` so deleted customer/order PII never reappears | `apps/api/src/__tests__/api-regression.test.ts` | **Passed** |
| RBAC, Staff Gate, Draft Isolation & 2FA | Unauthenticated `/api/admin/*` returns `401`; `/api/admin/security/staff` returns `403` when flag OFF; Draft stays isolated from public Storefront unless signed `previewToken` used; RFC 6238 TOTP verifies valid/invalid codes | `apps/api/src/__tests__/api-regression.test.ts` | **Passed** |
| Live Runtime & Media Delivery | All Storefront routes, `/admin/` SPA, `/api/health`, `/api/storefront/bootstrap`, `sitemap.xml`, `robots.txt`, and all 14 seeded R2 assets verified on `localhost:3000` | Node HTTP runtime verification on live dev server | **Passed (200 OK)** |
| Production Typecheck, Lint & Build | Full TypeScript compilation (`shared`, `api`, `storefront`, `admin`), ESLint/linting, and Vite production bundling | `npm run typecheck && npm run build`, `compile_applet`, `lint_applet` | **Verified** |
| Cloudflare Production Live Deploy | Deploy Worker (`ethereal-api-prod`), D1 (`ethereal-db-prod`), R2, and two Pages projects | Pending Owner Cloudflare/GitHub login (Stage 8) | **Blocked on Owner Credentials** |
