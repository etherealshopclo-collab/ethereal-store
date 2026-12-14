# ETHEREAL — Automated & Browser QA Test Report

**Verified After Final Code Edits**: `2026-12-13`

---

## 1. Automated Verification Summary

| Suite / Check | Exact Command | Outcome | Notes |
|---|---|---|---|
| **Workspace Typecheck** | `npm run typecheck` | **PASSED** (`0` errors) | `@ethereal/shared`, `@ethereal/api`, `@ethereal/storefront`, `@ethereal/admin` |
| **Shared Money & Time Tests** | `npm test` | **PASSED (5 / 5)** | PKR integer formatting, `calculateOrderTotals`, Karachi UTC+5 keys |
| **Worker API & Security Suite** | `npm test` | **PASSED (12 / 12)** | Stock concurrency + idempotency, B2 proofs, 30d retention + holds + tombstones, backup tamper detection, Cloudinary SHA-1 upload/destroy + URL optimization, B2 SigV4 + `?versions` deletion, production fail-closed CORS/secret/503 guards, RBAC + TOTP, audit corrections, coupons/reviews |
| **Production Build** | `npm run build` | **PASSED** | Built Vite SPA bundles (`storefront` & `admin`) + Worker TSC build cleanly |
| **Applet Compile & Lint** | `compile_applet` + `lint_applet` | **PASSED** | Re-run after all final documentation & code edits |
| **Secret & R2 Scan** | `grep` across `dist/` & source | **PASSED (`0` hits)** | Zero R2 leftovers and zero backend secrets inside frontend bundles |

---

## 2. Live Browser Verification (`playwright-cli`, Headless Chromium)

Tested against `http://localhost:3000/` and `http://localhost:3000/admin/` running the real Worker API + Vite SPAs + local SQLite/parity stores:

- **Desktop Storefront (`1440×900`)**:
  - **Home (`/`)**: Hero artwork, `ETHEREAL / STREETWEAR BUILT DIFFERENT.`, `SHOP NOW →`, hairline `WEAR THE DARKNESS`, 2-up featured cards (`The Blade`, `I Rejected Humanity`), trust strip, and footer rendered cleanly with `0` broken images (`naturalWidth === 0`: `[]`) and `0` horizontal overflow.
  - **Shop (`/shop`)**: Banner, `Home / Shop`, 8-card 4×2 grid verified.
  - **Product Detail (`/product/i-rejected-humanity`)**: Breadcrumb, square photo + 3 thumbnails, serif price (`Rs. 1,800`), 4 garment specs, `S/M/L/XL` size radios, qty stepper, `ADD TO CART`, and `BUY NOW` verified.
  - **Guest Checkout -> Order Confirmation -> Track Order**: Added size `L` to cart, completed Karachi COD checkout -> Order `ETH-8618-2363` confirmed (`Rs. 1,800` + `Rs. 250` Karachi shipping = `Rs. 2,050`, Karachi timestamp) -> looked up via `/track-order` with `orderNumber + phone` and confirmed PII-safe status/item rendering.
- **Mobile Storefront (`390×844`)**: Verified Home (`/`) and Shop (`/shop`) with `mobileOverflowHome: false` and `mobileOverflowShop: false`.
- **Admin Console (`1440×900`)**:
  - Verified `/admin/` unauthenticated owner initialization screen renders cleanly.
  - Verified Storage & Retention Manager (3 cards: Cloudflare D1, Cloudinary Website Media, Backblaze B2 Private Bucket + Retention Runs table columns) and Backup & Restore Manager (`Storage: B2`, `SHA-256 Checksum`) render with `0` React/app errors.
  - *(Note: Console logs contain only the expected disabled-HMR `@vite/client` WebSocket message during local dev preview, and `0` runtime JS or API errors.)*

---

## 3. Scope Verified Locally vs. Pending Real-Service Deployment Testing

- **Locally Verified (Automated & Live Chromium)**: Typecheck, lint, `17/17` Vitest regression tests, production Vite/TSC builds, `0` leaked secrets in `dist/`, `0` R2 leftovers, Storefront desktop/mobile (`1440×900` & `390×844`) checkout + tracking, and Admin auth/storage/backup UI rendering.
- **Pending Owner Deployment & Real-Service Testing**: Remote D1 migrations on `ethereal-db-prod`, live signed Cloudinary uploads/replacements/deletes (`cslaqsdf`), live Backblaze B2 encrypted backup/proof uploads & restores (`ethereal-backups-prod`), and deployed HTTPS `.pages.dev` ↔ `.workers.dev` end-to-end verification (detailed in `docs/DEPLOYMENT_GUIDE.md`).
- **Google OAuth Redirect Flow**: Guarded and disabled until owner sets rotated secret + live Worker/Admin callback URLs after deployment.
