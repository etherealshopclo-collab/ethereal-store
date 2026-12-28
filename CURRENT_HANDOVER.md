# ETHEREAL — Consolidated Single-Environment Handover

**Prepared**: `2026-12-13`  
**Status**: **Consolidated & Ready for Manual Owner Deployment (No Live Resources Modified)**

---

## 1. Selected Single-Environment Resource Map

ETHEREAL runs as **one unified Production environment** across all configs, code, and documentation:

- **Storefront (Cloudflare Pages)**: `ethereal-store` (`apps/storefront` → `https://ethereal-store.pages.dev`)
- **Admin Console (Cloudflare Pages)**: `ethereal-admin` (`apps/admin`)
- **API Worker & Daily Cron (Cloudflare Workers)**: `ethereal-api` (`apps/api`, `wrangler.toml`)
  - Runs with `APP_ENV = "production"` on Cloudflare Workers so fail-closed security guards (`SESSION_SECRET`, `BACKUP_ENCRYPTION_KEY`, mandatory B2/Cloudinary creds, strict `ALLOWED_ORIGINS`) remain enforced.
- **Database (Cloudflare D1)**: `ethereal-db-prod` (`4c6e6635-f35b-4b66-919a-b0c0c3587aa0`)
- **Public Website Media (Cloudinary)**: `CLOUDINARY_CLOUD_NAME=cslaqsdf` (server-signed uploads/deletes, `f_auto,q_auto` CDN URLs)
- **Private Encrypted Backups & Payment Proofs (Backblaze B2)**:
  - Bucket: `ethereal-backups-prod`
  - Bucket ID: `9fb10d0b0abb6fb5a3210f12`
  - Region / Endpoint: `eu-central-003` / `https://s3.eu-central-003.backblazeb2.com`
- **Google OAuth**: GCP Project `ethereal-d8f2f`, Client ID `179324760838-8lgnfvcj3ndieth09b0t8g1r8u0aeve7.apps.googleusercontent.com` (**disabled by default until rotated secret & live Worker/Admin URLs are set after deployment**).

---

## 2. Architecture & Cross-Origin Summary

- **Code & `.env.example` Default**: `VITE_API_BASE_URL=/api` (works natively on `localhost:3000` or same-domain custom Worker routes).
- **Cloudflare `.pages.dev` + `.workers.dev` Deployment**: Both Pages projects deploy with Root directory `/` so the monorepo root `/functions/api/[[path]].ts` proxy handles same-origin `/api/*` requests with automatic client failover to `https://ethereal-api.ethereal-shop-clo.workers.dev/api` (and Admin sets `VITE_STOREFRONT_URL=https://ethereal-store.pages.dev` or auto-derives it from `ethereal-admin.pages.dev`).
- **Cloudflare GitHub Builds**: Always leave Root directory blank (`/`) and use `bun run --filter=...` build commands (never `npm install`, because `bun.lock` makes Cloudflare auto-run `bun install`).
- **Later Custom Domain (Storefront Only)**: Attach your domain to `ethereal-store` only, keep `ethereal-admin` on `.pages.dev`, update `ALLOWED_ORIGINS` on `ethereal-api` and `VITE_STOREFRONT_URL` on `ethereal-admin`, and redeploy Pages.

---

## 3. Owner Action Checklist Before Going Live

1. **Rotate & Store 7 Required Secrets Directly on `ethereal-api` Worker** (never paste into chat/GitHub):
   - `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` (rotate secret first)
   - `B2_KEY_ID`, `B2_APPLICATION_KEY` (**revoke chat-shared keys first**, create one fresh key restricted **only** to `ethereal-backups-prod`)
   - `SESSION_SECRET` (`openssl rand -hex 32`)
   - `BACKUP_ENCRYPTION_KEY` (`openssl rand -hex 32` — **store cold offline copy safely!**)
   - `OWNER_BOOTSTRAP_SECRET` (strong one-time setup passphrase)
2. **Verify D1 UUID**: Confirm `ethereal-db-prod` matches `4c6e6635-f35b-4b66-919a-b0c0c3587aa0` in Cloudflare Dashboard.
3. **Follow `docs/DEPLOYMENT_GUIDE.md`** in order (Migrate D1 → Deploy Worker `ethereal-api` → Enter 7 Secrets → Deploy Storefront & Admin Pages → Lock `ALLOWED_ORIGINS` & `ADMIN_APP_URL` → Initialize Owner + Enable 2FA → Test live Cloudinary, B2, Orders, and Backups).
