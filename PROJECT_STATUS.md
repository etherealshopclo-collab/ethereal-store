# ETHEREAL — Project Status

**Current Stage:** Stage 0 — Full Review and Implementation Plan (Complete, awaiting confirmation to begin Stage 1)
**Repository:** `etherealshopclo-collab/ethereal-store`
**Last Updated:** 2026-12-12

---

## 1. Repository Inspection Summary
- Initial GitHub repository contained only `README.md` (`# ethereal-store`).
- A temporary minimal Vite + React scaffold was created in an earlier turn to resolve an empty-repo `bun install` failure before the Master Prompt and 4 reference images were attached.
- Reference attachments are stored in `public/assets/aistudio/`:
  - `ETHEREAL_COMPLETE_MASTER_PROMPT_v2_c5e4c57a.txt`
  - 4 reference PNG screenshots (Home, Shop, Product Details, Cart).
- Existing `README.md` will be preserved intact. Temporary placeholder files in `src/` will be refactored cleanly into the proper multi-app architecture starting in Stage 1.

---

## 2. Stage Progress Tracker
| Stage | Name | Status | Notes |
|---|---|---|---|
| Stage 0 | Full Review & Implementation Plan | **Completed** | Master prompt + 4 reference images inspected; Stage 0 docs created. |
| Stage 1 | Project Foundation | Pending | Separate Storefront, Admin, Worker API, Shared modules, CI, Wrangler config. |
| Stage 2 | Design System & Customer Storefront | Pending | Pixel-faithful Home, Shop, PDP, Cart + Checkout, Tracking, Policies, 404, Maintenance. |
| Stage 3 | Admin Panel & Complete Visual Management | Pending | Owner portal, Visual Page Builder, Header/Footer, Theme/Typography/Media controls. |
| Stage 4 | Backend, D1, R2 & Data Model | Pending | Normalized D1 schema (paisa money, UTC timestamps), R2 media, storage monitoring. |
| Stage 5 | Checkout, Orders, Stock & Payments | Pending | Guest checkout, atomic stock deduction, idempotency, COD/manual payment verification, invoices. |
| Stage 6 | Retention, Storage Protection, Security & Recovery | Pending | Exact 30-day deletion from received_at, exception holds, aggregates, purge-on-restore, auth/2FA. |
| Stage 7 | SEO, Analytics, Content, Polish & Accessibility | Pending | Sitemap/robots, OG metadata, reporting, WCAG AA & contrast checks. |
| Stage 8 | Deployment & End-to-End Verification | Pending | Cloudflare D1/R2/Workers/Pages deployment, live browser QA, handover. |

---

## 3. Architectural & Least-Assumptive Decisions (Recorded)
1. **Monorepo Structure (Single Repo, Separately Deployable)**:
   - `apps/storefront` — Customer-facing React + TypeScript + Tailwind storefront (Cloudflare Pages project 1).
   - `apps/admin` — Separate Owner-only React + TypeScript + Tailwind admin panel (Cloudflare Pages project 2).
   - `apps/api` — Cloudflare Workers backend API + Cron Trigger retention/backup engine (Hono + D1 + R2).
   - `packages/shared` — Shared TypeScript types, PKR paisa formatting, `Asia/Karachi` date utilities, validation schemas, and default CMS content/theme tokens.
2. **Local Preview vs. Cloudflare Production Parity**:
   - In AI Studio preview (Node.js 22 on port `3000`), a local dev runner will serve the Storefront (`/`), Admin (`/admin`), and Worker API (`/api/*`) backed by a local D1-compatible SQLite adapter (`node:sqlite` or JSON/SQL store if `node:sqlite` requires flag) + local R2 filesystem/disk shim, while keeping 100% native Cloudflare Workers (`wrangler.toml`, D1 SQL migrations, R2 bindings, Cron Triggers) for production deployment.
3. **Seeded Initial Catalogue vs. Example Copy**:
   - The Master Prompt notes that anime examples ("The Blade", "I Rejected Humanity", Chrollo, Dio, Sukuna, Gojo) are visual/domain examples, not a fixed catalogue, while Section 20.A requires reproducing the Home page's initial 2-card layout ("The Blade", "I Rejected Humanity") as the initial editable seed so the homepage visually matches the reference out-of-the-box—with full Admin ability to replace, edit, archive, or re-pick any published products.
4. **Reviews Policy Conflict Resolution**:
   - The PDP reference image shows `4.8 (120 reviews)`, whereas Master Prompt §5 & §13 explicitly prohibit fake/fabricated reviews and require owner-approved product-specific reviews only. Resolution: Implement the exact star + count UI component on PDP, displaying it dynamically when real owner-approved reviews exist in D1 (and hiding or showing `No reviews yet` cleanly when count is 0—never hardcoding fake 120 reviews).
5. **Authentication under Free-Only Cloudflare Constraints**:
   - Implement Email/Password (PBKDF2/Argon2-compatible Web Crypto hashing in Workers, HTTP-only Secure SameSite=Strict signed session cookies, TOTP 2FA + single-use recovery codes) and optional Google OAuth 2.0 (using standard free Google OAuth credentials configured via environment secrets), with backend RBAC enforcement and audit logging.
