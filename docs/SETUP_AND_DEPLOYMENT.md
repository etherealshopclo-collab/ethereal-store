# ETHEREAL — Setup & Cloudflare Free-Tier Deployment Guide

## 1. Local Development & Parity Testing
1. Install dependencies (Node.js 22+):
   ```bash
   npm install
   ```
2. Run typechecks, regression tests (shared math/timezone + D1/R2 API, concurrency, RBAC, 30-day retention & backup restore), and production builds across all workspaces:
   ```bash
   npm run typecheck
   npm test
   npm run build
   ```
3. Start the unified local preview on port `3000`:
   ```bash
   npm run dev
   ```
   - Customer Storefront: `http://localhost:3000/`
   - Owner Admin Panel: `http://localhost:3000/admin/`
   - Worker API Health: `http://localhost:3000/api/health`

---

## 2. Verified Cloudflare Free-Tier Limits (Checked Dec 2026)
From official Cloudflare documentation (`developers.cloudflare.com`):
- **Workers Free**: `100,000` requests/day (resets midnight UTC), `10 ms` CPU time per invocation, `128 MB` memory, `50` subrequests/request.
- **D1 Free**: Max `500 MB` per database (`5 GB` account total), `5,000,000` rows read/day, `100,000` rows written/day.
- **R2 Free**: `10 GB-month` Standard storage/month, `1,000,000` Class A ops/month (writes/lists), `10,000,000` Class B ops/month (reads/gets), `$0` egress fees.
- **Pages Free**: Unlimited static sites & bandwidth, `500` builds/month (`1` concurrent build), max `20,000` files & `25 MiB` per file.

> **Important**: Never enable Cloudflare Paid Workers, automatic billing upgrades, or paid queues/add-ons without explicit Owner approval. ETHEREAL includes built-in D1 (100–350 MB) and R2 (5–7 GB) internal threshold alerts and Safe Mode to protect these limits.

---

## 3. Environment Variables & Secrets
Copy `.env.example` to `.dev.vars` for local Wrangler testing (never commit `.dev.vars` or `.env`).

| Variable | Where Set | Purpose |
|---|---|---|
| `APP_ENV` | `wrangler.toml` `[vars]` | `'development'` or `'production'` |
| `ALLOWED_ORIGINS` | `wrangler.toml` `[vars]` | Exact `https://...` origin URLs of your Storefront & Admin Pages sites |
| `SESSION_SECRET` | **Wrangler Secret** | 32+ byte random hex string for Admin HMAC session tokens & preview tokens |
| `BACKUP_ENCRYPTION_KEY` | **Wrangler Secret** | 32+ byte random hex string for AES-GCM backup encryption in R2 |
| `OWNER_BOOTSTRAP_SECRET` | **Wrangler Secret (Optional)** | Required during first-ever Owner setup if set |
| `GOOGLE_CLIENT_ID` / `SECRET` / `REDIRECT_URI` | **Wrangler Secret (Optional)** | Only needed if you turn ON Google Sign-In in Feature Flags |
| `VITE_API_BASE_URL` | Cloudflare Pages Build Env | Your deployed Worker API URL + `/api` (e.g. `https://ethereal-api-prod.<sub >.workers.dev/api`) |
| `VITE_STOREFRONT_URL` | Admin Pages Build Env | Deployed Storefront Pages URL (for Admin preview & "View Storefront" links) |

---

## 4. Stage 8 — Exact Cloudflare Live Deployment Commands

### Step 1: Authenticate Wrangler
```bash
npx wrangler login
```

### Step 2: Provision Separate Dev & Prod D1 Databases
```bash
npx wrangler d1 create ethereal-db-dev
npx wrangler d1 create ethereal-db-prod
```
Copy the printed `database_id` values into `/wrangler.toml` (`[env.development.d1_databases]` and `[env.production.d1_databases]`).

### Step 3: Apply D1 Schema Migrations
```bash
npx wrangler d1 migrations apply ethereal-db-prod --remote --env production
```

### Step 4: Provision Separate R2 Buckets
```bash
npx wrangler r2 bucket create ethereal-media-dev
npx wrangler r2 bucket create ethereal-backups-dev
npx wrangler r2 bucket create ethereal-media-prod
npx wrangler r2 bucket create ethereal-backups-prod
```

### Step 5: Set Worker Secrets (Production)
Generate two strong 64-character hex secrets (`openssl rand -hex 32` or `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`):
```bash
npx wrangler secret put SESSION_SECRET --env production
npx wrangler secret put BACKUP_ENCRYPTION_KEY --env production
```
(Optional bootstrap guard before your first login:)
```bash
npx wrangler secret put OWNER_BOOTSTRAP_SECRET --env production
```

### Step 6: Deploy Worker API + Daily Cron (`0 21 * * *` UTC = 02:00 PKT)
First update `ALLOWED_ORIGINS` in `wrangler.toml` `[env.production.vars]` with your Pages URLs (or update after Step 7 and re-run deploy):
```bash
npx wrangler deploy --env production
```
Record the deployed `https://ethereal-api-prod.<subdomain>.workers.dev` URL.

### Step 7: Deploy Two Separate Cloudflare Pages Sites (Zero-Cost Static SPAs)
Create **two** Cloudflare Pages projects in the Cloudflare Dashboard connected to `etherealshopclo-collab/ethereal-store` (or deploy via `npx wrangler pages deploy`):

1. **ETHEREAL Storefront Pages Project**:
   - Build command: `npm run build --workspace=@ethereal/shared && npm run build --workspace=@ethereal/storefront`
   - Output directory: `apps/storefront/dist`
   - Environment variable: `VITE_API_BASE_URL=https://ethereal-api-prod.<subdomain>.workers.dev/api`
2. **ETHEREAL Admin Panel Pages Project**:
   - Build command: `npm run build --workspace=@ethereal/shared && npm run build --workspace=@ethereal/admin`
   - Output directory: `apps/admin/dist`
   - Environment variables:
     - `VITE_API_BASE_URL=https://ethereal-api-prod.<subdomain>.workers.dev/api`
     - `VITE_STOREFRONT_URL=https://<your-storefront-pages-domain>`

Finally, ensure `[env.production.vars] ALLOWED_ORIGINS` in `wrangler.toml` lists both deployed `https://...` origins (comma-separated, no trailing slash) and re-run `npx wrangler deploy --env production`.
