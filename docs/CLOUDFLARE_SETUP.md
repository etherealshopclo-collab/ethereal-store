# ETHEREAL — Consolidated Cloudflare Setup Guide

## 1. Selected Single-Environment Architecture

ETHEREAL deploys as **one unified environment** inside Cloudflare's free tier (no Cloudflare R2 bindings):
- **One Worker (`ethereal-api`)**: Backend Hono API + daily scheduled Cron Trigger (`0 19 * * *` UTC = `00:00 Asia/Karachi`).
- **One D1 Database (`ethereal-db-prod`)**: `4c6e6635-f35b-4b66-919a-b0c0c3587aa0`.
- **Two Separate Pages Apps (sharing the same Worker & D1)**:
  - `ethereal-store` (`apps/storefront` → `https://ethereal-store.pages.dev`)
  - `ethereal-admin` (`apps/admin` → `https://ethereal-admin.pages.dev`)

---

## 2. D1 Database Setup & Migration

Confirm in **Cloudflare Dashboard → Storage & Databases → D1** that **`ethereal-db-prod`** has Database ID **`4c6e6635-f35b-4b66-919a-b0c0c3587aa0`**. Check the **Tables** tab first—if empty, apply `apps/api/migrations/0001_initial.sql` and `apps/api/migrations/0002_cloudinary_b2_migration.sql` once (or via CLI):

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
  - The monorepo root `/functions/api/[[path]].ts` Pages Function proxies same-origin `/api/*` requests to `ethereal-api`, constrained by explicit `public/_routes.json` (`include: ["/api/*"]`, `exclude: ["/assets/*"]`).
  - Client API helpers also keep automatic failover to `VITE_API_BASE_URL` / `https://ethereal-api.ethereal-shop-clo.workers.dev/api`, backed by strict `ALLOWED_ORIGINS` CORS and `HttpOnly; Secure; SameSite=None` + Bearer auth.

---

## 5. Cloudflare Pages Settings (`.pages.dev` First → Storefront Custom Domain Later)

### Storefront (`ethereal-store`)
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
  - `VITE_STOREFRONT_URL=https://ethereal-store.pages.dev`
- **SPA Routing**: `public/_redirects` (`/* /index.html 200`) handles client-side routes, while `public/_routes.json` limits Pages Functions strictly to `/api/*`.
- **Strict CORS on `ethereal-api`**: After deploying both Pages apps, set `ALLOWED_ORIGINS` on `ethereal-api` to:
  ```text
  https://ethereal-store.pages.dev,https://ethereal-admin.pages.dev
  ```
- **Later Storefront Custom Domain Only**: Attach your domain only to `ethereal-store`, keep `ethereal-admin` on `.pages.dev`, add your custom Storefront domain to `ALLOWED_ORIGINS` on `ethereal-api`, and update `VITE_STOREFRONT_URL` on `ethereal-admin`.

---

## 6. Rollback

- **Pages**: Cloudflare Dashboard → Pages → Deployments → **Rollback to this deployment**.
- **Worker**: `npx wrangler rollback`.
- **Site Design / Content**: **Admin → 14. Activity & Versions** → **Rollback** to any prior published snapshot.
