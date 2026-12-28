# ETHEREAL — Consolidated Deployment & Real-Service Verification Guide

> **Single Environment Policy**: Both Storefront (`ethereal-store` → `https://ethereal-store.pages.dev`) and Admin (`ethereal-admin` → `https://ethereal-admin.pages.dev`) share ONE Worker (`ethereal-api`), ONE D1 database (`ethereal-db-prod`), ONE Cloudinary cloud (`cslaqsdf`), and ONE private Backblaze B2 bucket (`ethereal-backups-prod`).

---

## 1. Pre-Deployment Preparation (Offline Secrets & D1 Check)

1. **Rotate Compromised Secrets** (never paste secret values into chat or Git):
   - **Backblaze B2**: Revoke earlier keys pasted into chat; create **one** fresh restricted key limited **only** to `ethereal-backups-prod` (`B2_KEY_ID` + `B2_APPLICATION_KEY`).
   - **Cloudinary**: Regenerate **Cloudinary API Secret** in Account → Security / API Keys (`cslaqsdf`).
   - **Cryptographic Secrets**: Generate fresh 64-char hex keys via `openssl rand -hex 32` for `SESSION_SECRET` and `BACKUP_ENCRYPTION_KEY` (keep an offline backup of `BACKUP_ENCRYPTION_KEY` in a password manager!), plus a strong private passphrase for `OWNER_BOOTSTRAP_SECRET`.
   - *(Optional later)*: Rotate Google OAuth Client Secret in GCP `ethereal-d8f2f`.
2. **Verify D1 UUID in Cloudflare Dashboard**:
   - Open **Cloudflare Dashboard → Storage & Databases → D1** and confirm `ethereal-db-prod` has Database ID **`4c6e6635-f35b-4b66-919a-b0c0c3587aa0`**.

---

## 2. Exact Single-Environment Deployment Sequence

### Step A — Migrate D1 & Deploy the Shared Worker (`ethereal-api`)
```bash
npx wrangler login
npx wrangler d1 migrations apply ethereal-db-prod --remote
bun run --filter=@ethereal/shared build
npx wrangler deploy
```
*(In Cloudflare Dashboard GitHub builds, use Root directory `/`, Build command `bun run --filter=@ethereal/shared build`, and Deploy command `npx wrangler deploy`—never run `npm install` after Cloudflare's automatic `bun install`.)*
Note the live Worker URL printed by Wrangler (e.g. `https://ethereal-api.ethereal-shop-clo.workers.dev`).

### Step B — Set All 7 Required Worker Secrets on `ethereal-api`
```bash
npx wrangler secret put SESSION_SECRET
npx wrangler secret put BACKUP_ENCRYPTION_KEY
npx wrangler secret put OWNER_BOOTSTRAP_SECRET
npx wrangler secret put CLOUDINARY_API_KEY
npx wrangler secret put CLOUDINARY_API_SECRET
npx wrangler secret put B2_KEY_ID
npx wrangler secret put B2_APPLICATION_KEY
```
Check health immediately:
- Open `https://<your-worker-url>/api/health` -> verify `status: "ok"`, `currency: "PKR"`, `timezone: "Asia/Karachi"`, `databaseReady: true`.

### Step C — Deploy Separate Storefront & Admin Cloudflare Pages Projects (`.pages.dev`)
1. **Storefront (`ethereal-store`)**:
   - Root directory: `/` (blank)
   - Build command: `bun run --filter=@ethereal/shared build && bun run --filter=@ethereal/storefront build`
   - Output directory: `apps/storefront/dist`
   - Build Env Var: `VITE_API_BASE_URL=https://<your-worker-url>/api`
   - Deploy and note URL (`https://ethereal-store.pages.dev`).
2. **Admin Panel (`ethereal-admin`)**:
   - Root directory: `/` (blank)
   - Build command: `bun run --filter=@ethereal/shared build && bun run --filter=@ethereal/admin build`
   - Output directory: `apps/admin/dist`
   - Build Env Vars:
     - `VITE_API_BASE_URL=https://<your-worker-url>/api`
     - `VITE_STOREFRONT_URL=https://ethereal-store.pages.dev`
   - Deploy and note URL (`https://ethereal-admin.pages.dev`).

### Step D — Lock Strict CORS & Initialize Owner Security
1. In **Cloudflare Dashboard → `ethereal-api` → Settings → Variables**:
   - Set `ALLOWED_ORIGINS` = `https://ethereal-store.pages.dev,https://ethereal-admin.pages.dev`
   - Set `ADMIN_APP_URL` = `https://ethereal-admin.pages.dev`
2. Open `https://ethereal-admin.pages.dev` → complete **Initialize Owner Access** (`ethereal.shop.clo@gmail.com` + `OWNER_BOOTSTRAP_SECRET`).
3. Immediately open **16. Security & Access** → enable **2FA TOTP** and store your 8 recovery codes offline.

---

## 3. Real-Service End-to-End Verification Checklist (After You Deploy)

Once deployed with real secrets, run through every item below on your live URLs:

1. **D1 & Seeding**: Confirm Storefront `/` renders `The Blade`, `I Rejected Humanity`, and `/shop` renders all 8 products persisted in remote D1.
2. **Auth & 2FA**: Sign out of Admin, sign back in with password + 6-digit TOTP code, and confirm session persists across reload.
3. **Cloudinary Media Upload, Replace & Delete**: In **Admin → Media Library** (or Product Editor), upload a real image -> verify URL begins with `https://res.cloudinary.com/cslaqsdf/image/upload/...` -> replace an existing banner/product image -> publish live -> hard-refresh Storefront and confirm the new photo renders.
4. **Stock & COD Order Lifecycle**: Submit a test Karachi COD checkout -> verify order appears immediately in Admin Orders & public `/track-order` -> check variant stock decremented by `1` in D1 -> mark Confirmed/Packed/Delivered/Cancelled.
5. **Manual Payment & Private Backblaze B2 Proof**: Submit a test JazzCash/Easypaisa checkout with a payment screenshot -> verify `/api/media/object/proofs/...` fails (`404`) publicly -> open the order in Admin and verify the proof loads from `ethereal-backups-prod` -> verify or reject payment -> cancel/purge test order when done.
6. **B2 Encrypted Backup & Safe Restore**: In **Admin → Backups & Restore**, click **Create Backup** -> confirm `.enc.json` + `.manifest.json` appear in Backblaze B2 `ethereal-backups-prod` -> verify Admin shows Storage = B2 and valid SHA-256 checksum -> test **Export Sanitized JSON** and (using a clean test product/setting) confirm Restore creates a `pre_restore` snapshot and preserves Purge Manifest tombstones.

---

## 4. Later Updates: Storefront Custom Domain & Optional Google OAuth

- **Custom Domain on Storefront Only**: Attach your custom domain exclusively to `ethereal-store` in Cloudflare Pages, keep `ethereal-admin` on `.pages.dev`, add your new custom domain (`https://yourdomain.pk,https://www.yourdomain.pk,https://ethereal-admin.pages.dev`) to `ALLOWED_ORIGINS` on `ethereal-api`, update `VITE_STOREFRONT_URL` on `ethereal-admin`, and redeploy Pages.
- **Optional Google Sign-In**: In GCP Project `ethereal-d8f2f`, rotate the Client Secret, set **Authorized JavaScript Origin** = `https://<your-admin>.pages.dev` and **Authorized Redirect URI** = `https://<your-worker-url>/api/admin/auth/google/callback`, add `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REDIRECT_URI` on `ethereal-api`, and toggle **Google Sign-In** ON in **Admin → 15. Feature Flags**.

---

## 5. Fast Rollback

- **Storefront / Admin UI**: Cloudflare Pages → **Rollback to this deployment**.
- **Worker API / Cron**: `npx wrangler rollback`.
- **Published Site Content**: **Admin → 14. Activity & Versions** → **Rollback** to any earlier snapshot.
- **Database State**: **Admin → 19. Backups & Restore** (triggers `pre_restore` safety backup + SHA-256 check + tombstone replay).
