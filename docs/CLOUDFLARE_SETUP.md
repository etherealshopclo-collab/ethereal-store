# ETHEREAL — Consolidated Cloudflare Setup Guide

## 1. Selected Single-Environment Architecture

ETHEREAL deploys as **one unified environment** inside Cloudflare's free tier (no Cloudflare R2 bindings):
- **One Worker (`ethereal-api`)**: Backend Hono API + daily scheduled Cron Trigger (`0 19 * * *` UTC = `00:00 Asia/Karachi`).
- **One D1 Database (`ethereal-db-dev`)**: `4c6e6635-f35b-4b66-919a-b0c0c3587aa0`.
- **Two Separate Pages Apps (sharing the same Worker & D1)**:
  - `ethereal-storefront` (`apps/storefront`)
  - `ethereal-admin` (`apps/admin`)

---

## 2. D1 Database Setup & Migration

Confirm in **Cloudflare Dashboard → Storage & Databases → D1** that **`ethereal-db-dev`** has Database ID **`4c6e6635-f35b-4b66-919a-b0c0c3587aa0`**, then apply migrations once remotely:

```bash
npx wrangler d1 migrations apply ethereal-db-dev --remote
```

*(Note: Previously planned `ethereal-db-prod` is unused; do not deploy duplicate migrations to it.)*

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
- **Build command**: `npm ci && npm run build --workspace=@ethereal/shared && npm run build --workspace=@ethereal/storefront`
- **Build output directory**: `apps/storefront/dist`
- **Build Env Var**: `VITE_API_BASE_URL=https://<your-worker>.workers.dev/api`

### Admin Console (`ethereal-admin`)
- **Build command**: `npm ci && npm run build --workspace=@ethereal/shared && npm run build --workspace=@ethereal/admin`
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
