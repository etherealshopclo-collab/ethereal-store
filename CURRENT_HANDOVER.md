# ETHEREAL — Current Handover

**Status:** Stages 1 through 7 Complete & Locally Verified · Ready for Stage 8 Live Cloudflare Deployment
**Repository:** `etherealshopclo-collab/ethereal-store`

## Completed & Verified Systems
- **Customer Storefront (`apps/storefront`)**: Dark monochromatic visual fidelity matching all 4 reference screenshots (`Home`, `Shop`, `Product Details`, `Cart`) plus `Guest Checkout`, `Order Confirmation`, `Track Order`, `About`, `Contact`, `FAQ`, `Shipping Policy`, `Returns Policy`, `Privacy Policy`, `Terms`, Custom CMS pages, `404`, and `Maintenance`.
- **Owner Admin Panel (`apps/admin`)**: All 19 management sections including Dashboard, Products & CSV Import/Export, Categories (disabled by default via flag), Inventory & Stock Movements, Orders/Proofs/Holds/Audited Corrections/A4-A5-80mm Invoices, Retained Customers, Coupons, Website Visual Builder (Undo/Redo, Section CRUD & Reordering, Featured Products Selector, Background Pickers, WCAG Contrast Checker, Desktop/Mobile Live Preview), Header & Footer Designer, Pages & Copy Editor, Marketing, SEO, Analytics, Activity & Version Rollback, Feature Flags, Security/2FA, Store Settings, Storage & 30-Day Retention Manager, and Encrypted Backup/Restore Manager.
- **Cloudflare Worker API & Cron (`apps/api`)**: Atomic stock checkout, idempotency, private `proofs/` R2 prefix isolation, RBAC + re-auth + TOTP 2FA, exact 30-day retention anchored to `orders.received_at` with open-hold & pending-verification protection, non-PII daily/product aggregates, AES-GCM encrypted backups capped at 7 days, and purge-manifest replay on restore.
- **Documentation (`/docs/`)**: `ARCHITECTURE.md`, `DATABASE_SCHEMA.md`, `DATA_RETENTION_POLICY.md`, `OWNER_GUIDE.md`, `SETUP_AND_DEPLOYMENT.md`, `TEST_PLAN.md`, `BUG_LOG.md`.

## Next Step (Owner Action Required for Stage 8)
Follow `/docs/SETUP_AND_DEPLOYMENT.md` §4 to:
1. Run `npx wrangler login` and create your free-tier **D1 databases** (`ethereal-db-dev`, `ethereal-db-prod`) and **R2 buckets** (`ethereal-media-*`, `ethereal-backups-*`), pasting the D1 IDs into `/wrangler.toml`.
2. Apply remote migrations (`npx wrangler d1 migrations apply ethereal-db-prod --remote --env production`), set `SESSION_SECRET` & `BACKUP_ENCRYPTION_KEY` via `wrangler secret put`, and deploy the Worker (`npx wrangler deploy --env production`).
3. Deploy `apps/storefront` and `apps/admin` as two separate free Cloudflare Pages projects (`VITE_API_BASE_URL` pointing to your deployed Worker `/api`), update `ALLOWED_ORIGINS` in `wrangler.toml`, redeploy the Worker, and initialize your Owner account + 2FA at `<admin-url>/`.
