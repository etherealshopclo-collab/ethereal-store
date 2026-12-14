# ETHEREAL — Consolidated Cloudflare Setup Guide

## 1. Selected Single-Environment Architecture

ETHEREAL deploys as **one unified environment** inside Cloudflare's free tier (no Cloudflare R2 bindings):
- **One Worker (`ethereal-api`)**: Backend Hono API + daily scheduled Cron Trigger (`0 19 * * *` UTC = `00:00 Asia/Karachi`).
- **One D1 Database (`ethereal-db-prod`)**: `56a2160b-74b6-45f9-80e3-5cd50df11e0e`.
- **Two Separate Pages Apps (sharing the same Worker & D1)**:
  - `ethereal-storefront` (`apps/storefront`)
  - `ethereal-admin` (`apps/admin`)

---

## 2. D1 Database Setup & Migration

Confirm in **Cloudflare Dashboard → Storage & Databases → D1** that **`ethereal-db-prod`** has Database ID **`56a2160b-74b6-45f9-80e3-5cd50df11e0e`**. Check the **Tables** tab first—if empty, apply `apps/api/migrations/0001_initial.sql` and `apps/api/migrations/0002_cloudinary_b2_migration.sql` once (or via CLI):

```bash
npx wrangler d1 migrations apply ethereal-db-prod --remote
```

---

## 3. Worker Secrets (`ethereal-api`)

Run once from the repository root after `npx wrangler login` and deploying `ethereal-api`:

```bash
npx wrangler secret put SESSION_SECRET
npx wrangler secret put BACKUP_ENCRYPTION_KEY
npx wrangler secret put OWNER_BOOTSTRAP_SECRET
npx wrangler secret put CLOUDINARY_API_KEY
npx wrangler secret put CLOUDINARY_API_SECRET
npx wrangler secret put B2_KEY_ID
npx wrangler secret put B2_APPLICATION_KEY
```

*(Optional, only after deploying Pages & configuring Google Cloud Console: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`.)*

---

## 4. API Routing (`VITE_API_BASE_URL=/api` Default vs `.pages.dev` + `.workers.dev`)

- **Code & `.env.example` Default**: Both `apps/storefront/src/context/StoreContext.tsx` and `apps/admin/src/api.ts` keep `VITE_API_BASE_URL=/api` as the fallback default for local unified dev (`localhost:3000`) and future same-domain custom Worker routes.
- **Why Initial `.pages.dev` + `.workers.dev` Builds Use `VITE_API_BASE_URL=https://<worker>.workers.dev/api`**:
  - `apps/storefront` and `apps/admin` deploy as static SPAs on separate `.pages.dev` subdomains, while `ethereal-api` sits on `.workers.dev`.
  - No Pages Function `/api/*` reverse proxy exists in the repo, Pages `_redirects` only performs `301/302` redirects (not HTTP proxying), and Cloudflare Worker Routes only attach to custom domains (not `.pages.dev`).
  - Therefore, configuring `VITE_API_BASE_URL=https://<your-worker>.workers.dev/api` inside Cloudflare Pages build settings routes all API calls and `/api/media/object/*` asset URLs directly to `ethereal-api`, backed by strict `ALLOWED_ORIGINS` CORS and `HttpOnly; Secure; SameSite=None` + Bearer auth.

---

## 5. Cloudflare Pages Settings (`.pages.dev` First → Storefront Custom Domain Later)

### Storefront (`ethereal-storefront`)
- **Root directory**: `/` (blank — never `apps/storefront`, because workspace dependencies resolve from root)
- **Build command**: `bun run --filter=@ethereal/shared build && bun run --filter=@ethereal/storefront build` *(Cloudflare auto-runs `bun install` via `bun.lock`; do not run `npm install`/`npm ci` on top of it)*
- **Build output directory**: `apps/storefront/dist`
- **Build Env Var**: `VITE_API_BASE_URL=https://<your-worker>.workers.dev/api`

### Admin Console (`ethereal-admin`)
- **Root directory**: `/` (blank)
- **Build command**: `bun run --filter=@ethereal/shared build && bun run --filter=@ethereal/admin build`
- **Build output directory**: `apps/admin/dist`
- **Build Env Vars**:
  - `VITE_API_BASE_URL=https://<your-worker>.workers.dev/api`
  - `VITE_STOREFRONT_URL=https://<your-storefront>.pages.dev`
- **SPA Routing**: Neither app contains `404.html` or `_redirects`, so Cloudflare Pages serves `/index.html` automatically (`200 OK`) on refresh/deep links.
- **Strict CORS on `ethereal-api`**: After deploying both Pages apps, set `ALLOWED_ORIGINS` on `ethereal-api` to:
  ```text
  https://<your-storefront>.pages.dev,https://<your-admin>.pages.dev
  ```
- **Later Storefront Custom Domain Only**: Attach your domain only to `ethereal-storefront`, keep `ethereal-admin` on `.pages.dev`, add your custom Storefront domain to `ALLOWED_ORIGINS` on `ethereal-api`, and update `VITE_STOREFRONT_URL` on `ethereal-admin`.

---

## 6. Rollback

- **Pages**: Cloudflare Dashboard → Pages → Deployments → **Rollback to this deployment**.
- **Worker**: `npx wrangler rollback`.
- **Site Design / Content**: **Admin → 14. Activity & Versions** → **Rollback** to any prior published snapshot.
