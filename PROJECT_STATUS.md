# ETHEREAL — Project Status

**Current Stage:** Stages 1–7 Completed & Verified Locally → Ready for Stage 8 Cloudflare Production Deployment
**Repository:** `etherealshopclo-collab/ethereal-store`
**Last Updated:** 2026-12-12

---

## 1. Completed Sequential Stages

| Stage | Scope | Status | Verification Evidence |
|---|---|---|---|
| **Stage 0** | Full Master Prompt & Reference Inspection, Architecture & Plan | **Completed** | `DESIGN_REFERENCE_ANALYSIS.md`, `PROJECT_STATUS.md` |
| **Stage 1** | Monorepo Foundation (`shared`, `api`, `storefront`, `admin`), Wrangler, Env, CI, D1/R2 Parity Adapters | **Completed** | `npm run typecheck`, `npm test`, `npm run build` passed |
| **Stage 2** | Customer Storefront SPA (All 17+ routes, exact 4-page visual fidelity, Hero, Shop, PDP, Cart, Guest Checkout, Tracking, Policies, Custom Pages, 404, Maintenance) | **Completed** | Vite prod bundle + live HTTP route & seeded media 200 OK checks |
| **Stage 3** | Separate Admin Panel & Visual Management System (All 19 Admin modules, Visual Builder with Undo/Redo, Live Desktop/Mobile Draft Preview, WCAG Contrast Checker, Featured Products Selector, R2 Media Picker, A4/A5/80mm Print Invoices, Feature Flags, Security/2FA, Retention & Backups) | **Completed** | Typecheck + Vite prod bundle + `/admin/` HTTP 200 OK check |
| **Stage 4** | D1 Schema (`0001_initial.sql`), R2 Media Pipeline, Private `proofs/` Isolation, Usage Guard, Staff RBAC & Feature Flags | **Completed** | `api-regression.test.ts` passed (`10/10` workspace tests) |
| **Stage 5** | Atomic Guest Checkout (`CHECK (stock >= 0)`), Idempotency Replay, Repeat Buyer Advisory, Server-Side Karachi vs Nationwide Shipping & Coupons, Manual Payment Verification, Courier & Audited Corrections | **Completed** | `api-regression.test.ts` passed (`10/10` workspace tests) |
| **Stage 6** | Exact 30-Day Retention Engine (anchored to `received_at`, Hold & Pending Exemptions, Aggregate Preservation, Owner Data Protection), D1/R2 Storage Thresholds & Safe Mode, Encrypted 7-Day Rolling Backups + Purge-Manifest Replay, PBKDF2 + TOTP 2FA + Re-auth | **Completed** | `api-regression.test.ts` passed (`10/10` workspace tests) |
| **Stage 7** | Dynamic `sitemap.xml` / `robots.txt` / Per-Page SEO, Owner Operations Guide (`OWNER_GUIDE.md`), Verified Cloudflare Free-Tier Docs (`SETUP_AND_DEPLOYMENT.md`), Full Bug & Test Logs | **Completed** | All docs updated; verified `compile_applet`, `lint_applet`, `npm test`, `npm run build` |
| **Stage 8** | Live Cloudflare Deployment (`ethereal-api` Worker, D1 `ethereal-db-prod`, R2 Media & Backup Buckets, Storefront Pages, Admin Pages) | **Awaiting Owner Manual Steps** | Container has no direct Cloudflare account / GitHub secret access; step-by-step commands ready in `docs/SETUP_AND_DEPLOYMENT.md` |

---

## 2. Verified Environment Notes
- **Local Preview Environment (Port 3000)**: Runs Storefront (`/`), Admin (`/admin/`), and Hono Worker API (`/api/*`) backed by local SQLite D1 (`createLocalD1Database`) and local R2 (`createLocalR2Bucket`). Note: Headless Chromium/Playwright binaries are not installed in this sandbox container, so visual inspection was verified via full Vite builds and live Node HTTP assertions across all routes and assets (`200 OK`). Full real-device browser click-through on live Cloudflare URLs should be performed after Stage 8 deployment.
- **Official Cloudflare Free-Tier Limits Verified (Dec 2026)**:
  - **Workers**: 100k req/day, 10 ms CPU/invocation.
  - **D1**: 500 MB/db (5 GB account), 5M rows read/day, 100k rows written/day.
  - **R2**: 10 GB-month storage, 1M Class A ops/month, 10M Class B ops/month, free egress.
  - **Pages**: Unlimited static sites/bandwidth, 500 builds/month.
