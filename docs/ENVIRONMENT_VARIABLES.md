# ETHEREAL — Consolidated Single-Environment Variables & Secrets Register

> **Security Rule**: Never paste real secrets into chat or commit them to Git, `wrangler.toml`, or frontend bundles. Store all secrets exclusively in **Cloudflare Worker Secrets** (`npx wrangler secret put <NAME>`) on **`ethereal-api`** (and optional local untracked `.dev.vars` for local terminal testing).

---

## 1. Backend Worker Configuration (`apps/api` / `wrangler.toml`)

| Variable Name | Kind | Exact Value / Format | Where Configured | Required When | Purpose |
|---|---|---|---|---|---|
| `APP_ENV` | Plaintext Var | `production` (on Worker) / `development` (local `npm run dev`) | `wrangler.toml` `[vars]` | Always | Enforces fail-closed live security on the deployed Worker while keeping local preview ergonomic |
| `STORE_CURRENCY` | Plaintext Var | `PKR` | `wrangler.toml` `[vars]` | Always | Store currency |
| `STORE_TIMEZONE` | Plaintext Var | `Asia/Karachi` | `wrangler.toml` `[vars]` | Always | UTC+5 order formatting & daily aggregates |
| `RETENTION_DAYS` | Plaintext Var | `30` | `wrangler.toml` `[vars]` | Always | Strict 30-day order/PII retention anchored to `received_at` |
| `BACKUP_RETENTION_DAYS` | Plaintext Var | `7` | `wrangler.toml` `[vars]` | Always | Rolling 7-day backup retention cap |
| `ALLOWED_ORIGINS` | Plaintext Var | Exact comma-separated URLs (`https://<storefront>.pages.dev,https://<admin>.pages.dev`) | Cloudflare Worker Vars | **Required before live traffic** | Exact credentialed CORS allowlist |
| `ADMIN_APP_URL` | Plaintext Var | `https://<admin>.pages.dev` | Cloudflare Worker Vars | If using Google OAuth | Redirect destination after OAuth callback |
| `SESSION_SECRET` | **SECRET** | Random 64-hex string (`openssl rand -hex 32`) | Worker Secret | **Mandatory** | Signs preview/session tokens; checked strictly when `APP_ENV=production` |
| `BACKUP_ENCRYPTION_KEY` | **SECRET** | Random 64-hex string (`openssl rand -hex 32`) — **keep offline copy!** | Worker Secret | **Mandatory** | Derives 256-bit AES-GCM key via `SHA-256(UTF-8(BACKUP_ENCRYPTION_KEY))` |
| `OWNER_BOOTSTRAP_SECRET` | **SECRET** | Strong private passphrase | Worker Secret | **Mandatory** | One-time gate for initial Owner creation (`/api/admin/auth/bootstrap`) |
| `CLOUDINARY_CLOUD_NAME` | Plaintext Var | `cslaqsdf` | `wrangler.toml` `[vars]` | Always | Cloudinary account cloud name |
| `CLOUDINARY_API_KEY` | **SECRET / Key** | Cloudinary API Key | Worker Secret | **Mandatory** | Authenticates server-signed Cloudinary uploads & destroys |
| `CLOUDINARY_API_SECRET` | **SECRET** | **Rotate first** in Cloudinary Dashboard | Worker Secret | **Mandatory** | SHA-1 upload/destroy signature secret (never in browser!) |
| `B2_BUCKET_NAME` | Plaintext Var | `ethereal-backups-prod` | `wrangler.toml` `[vars]` | Always | Consolidated private B2 bucket |
| `B2_BUCKET_ID` | Plaintext Var | `9fb10d0b0abb6fb5a3210f12` | `wrangler.toml` `[vars]` | Always | Backblaze B2 bucket identifier |
| `B2_REGION` | Plaintext Var | `eu-central-003` | `wrangler.toml` `[vars]` | Always | Backblaze B2 S3 region |
| `B2_ENDPOINT` | Plaintext Var | `https://s3.eu-central-003.backblazeb2.com` | `wrangler.toml` `[vars]` | Always | Backblaze B2 S3 endpoint |
| `B2_KEY_ID` | **SECRET / Key** | Fresh restricted key ID (`ethereal-backups-prod` only) | Worker Secret | **Mandatory** | AWS SigV4 access key ID |
| `B2_APPLICATION_KEY` | **SECRET** | **Revoke chat-shared keys first**, create restricted key for `ethereal-backups-prod` | Worker Secret | **Mandatory** | AWS SigV4 secret signing key |
| `GOOGLE_CLIENT_ID` | Plaintext Var | `179324760838-8lgnfvcj3ndieth09b0t8g1r8u0aeve7.apps.googleusercontent.com` | Worker Vars/Secret | Optional (OAuth) | GCP Project `ethereal-d8f2f` OAuth Client ID |
| `GOOGLE_CLIENT_SECRET` | **SECRET** | Rotated secret from GCP Console | Worker Secret | If Google Login Enabled | OAuth authorization code exchange secret |
| `GOOGLE_REDIRECT_URI` | Plaintext Var | `https://<worker>.workers.dev/api/admin/auth/google/callback` | Worker Vars/Secret | If Google Login Enabled | Exact Worker OAuth callback URL |

---

## 2. Frontend Pages Build Variables (`apps/storefront` & `apps/admin`)

> **Never put private secrets in `VITE_*` variables.** Cloudflare Pages compiles them into public browser bundles.

| Variable Name | Target Pages App | Value for Local Dev | Value for Deployed `.pages.dev` |
|---|---|---|---|
| `VITE_API_BASE_URL` | **Both** `ethereal-storefront` & `ethereal-admin` | `/api` *(default in code)* | `https://<your-worker>.workers.dev/api` |
| `VITE_STOREFRONT_URL` | `ethereal-admin` only | `http://localhost:3000` | `https://<your-storefront>.pages.dev` *(later your custom storefront domain)* |
| `VITE_BASE_PATH` | `ethereal-admin` | `/admin/` (set by `dev-server.ts`) | `/` *(default in `vite.config.ts`)* |

---

## 3. Compromised Secrets Requiring Mandatory Rotation Before Live Use

Revoke and replace every credential previously shared in chat before going live:
- **Backblaze B2 Application Keys** (revoke any keys previously shown in chat; generate ONE fresh key restricted strictly to `ethereal-backups-prod`)
- **Cloudinary API Secret** (regenerate in Cloudinary Dashboard)
- **Google OAuth Client Secret** (regenerate in GCP `ethereal-d8f2f` before enabling Google Sign-In)
- **`SESSION_SECRET`**, **`BACKUP_ENCRYPTION_KEY`**, **`OWNER_BOOTSTRAP_SECRET`** (fresh `openssl rand -hex 32` / strong passphrase)
