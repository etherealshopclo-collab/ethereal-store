# ETHEREAL — Dark Gothic Anime Streetwear Storefront & Owner Console

**ETHEREAL** (`ethere4l.clo`) is a dark-gothic streetwear e-commerce platform built for **Karachi & nationwide Pakistan** commerce: **PKR currency**, **`Asia/Karachi` (`UTC+5`) display & daily aggregation**, **guest checkout** (COD, JazzCash, Easypaisa, Bank Transfer), **manual payment verification**, an isolated **Owner Admin Console** with **Live Draft/Publish Visual Builder**, **automatic 30-day customer & order retention cleanup**, and **AES-256-GCM encrypted backups**.

---

## Consolidated Single-Environment Architecture

ETHEREAL runs as **one unified environment** using the verified Development resource set (both Storefront and Admin share the same backend API, database, and storage):

| Layer | Resource / Identifier | Workspace / Config |
|---|---|---|
| **Public Storefront** | React + TypeScript + Vite → **Cloudflare Pages** (`ethereal-storefront`) | `apps/storefront` |
| **Owner Admin Console** | Separate React + TypeScript + Vite → **Cloudflare Pages** (`ethereal-admin`) | `apps/admin` |
| **API & Scheduled Cron** | Hono TypeScript Worker → **Cloudflare Workers** (`ethereal-api`) | `apps/api` + `wrangler.toml` |
| **Structured Database** | **Cloudflare D1**: `ethereal-db-dev` (`4c6e6635-f35b-4b66-919a-b0c0c3587aa0`) | `apps/api/migrations/` |
| **Public Website Media** | **Cloudinary**: `cslaqsdf` (`f_auto,q_auto` CDN transforms, signed uploads/cleanup) | `apps/api/src/services/cloudinary.ts` |
| **Private Backups & Payment Proofs** | **Backblaze B2**: `ethereal-backups-dev` (`cf812d8b0a9b6fb5a3210f12`, `eu-central-003`) | `apps/api/src/services/b2-s3.ts` |
| **Shared Types & Math** | Integer **paisa** arithmetic (`100 paisa = Rs. 1`), Karachi date formatting | `packages/shared` |

> **Storage Policy**: Cloudflare R2 has been **completely removed** from the application, Worker bindings, and `wrangler.toml`. Public website images reside on **Cloudinary**, while private encrypted D1 backups and customer payment proofs reside in **Backblaze B2** (`ethereal-backups-dev`) with version-aware deletion.

---

## Prerequisites

- **Node.js 20+** (22 LTS recommended) & **npm 10+**
- **Wrangler CLI** (for manual Cloudflare D1 migration, Worker secrets, and deployment)
- Local development uses Node's built-in SQLite (`node:sqlite`), `.local-data/media-local`, and `.local-data/b2-backups` parity stores automatically without requiring live cloud keys.

---

## Local Development & Verification Commands

```bash
# Install workspace dependencies
npm install

# Run local D1 migrations (0001_initial.sql + 0002_cloudinary_b2_migration.sql)
npm run db:migrate:local

# Start unified local preview server (Storefront /, Admin /admin/, Worker /api/*)
npm run dev

# Typecheck all packages and apps
npm run typecheck

# Run unit + regression tests (Shared + Worker API + Cloudinary/B2/Retention/Security)
npm test

# Production build (shared, storefront, admin, api)
npm run build
```

---

## Documentation Index

- [`PROJECT_STATUS.md`](./PROJECT_STATUS.md) — Current implementation, consolidation, and verification status.
- [`CURRENT_HANDOVER.md`](./CURRENT_HANDOVER.md) — Single-environment handover, resource map, and deployment checklist.
- [`DESIGN_REFERENCE_ANALYSIS.md`](./DESIGN_REFERENCE_ANALYSIS.md) — Visual specification matched against the 4 design references.
- [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) — System boundaries, data flows, and provider contracts.
- [`docs/ENVIRONMENT_VARIABLES.md`](./docs/ENVIRONMENT_VARIABLES.md) — Single-environment variable & Worker secret register (zero secret values).
- [`docs/CLOUDFLARE_SETUP.md`](./docs/CLOUDFLARE_SETUP.md) — Consolidated D1, Worker, Pages, `VITE_API_BASE_URL` routing, and CORS setup.
- [`docs/CLOUDINARY_SETUP.md`](./docs/CLOUDINARY_SETUP.md) — Cloudinary setup, signed upload/delete, and CDN transforms.
- [`docs/BACKBLAZE_B2_SETUP.md`](./docs/BACKBLAZE_B2_SETUP.md) — Private B2 bucket (`ethereal-backups-dev`), SigV4 client, and version cleanup.
- [`docs/BACKUP_AND_RESTORE_GUIDE.md`](./docs/BACKUP_AND_RESTORE_GUIDE.md) — AES-256-GCM encryption (`SHA-256` key derivation), manifests, and safe restore.
- [`docs/DATA_RETENTION_POLICY.md`](./docs/DATA_RETENTION_POLICY.md) — Strict 30-day order/PII deletion anchored to `received_at`, holds, and tombstones.
- [`docs/SECURITY_CHECKLIST.md`](./docs/SECURITY_CHECKLIST.md) — Secret rotation checklist, auth, RBAC, CORS, and upload hardening.
- [`docs/STORAGE_MIGRATION_REPORT.md`](./docs/STORAGE_MIGRATION_REPORT.md) — Verification evidence of R2 removal and Cloudinary/B2 adoption.
- [`docs/TEST_REPORT.md`](./docs/TEST_REPORT.md) — Exact local test/build/browser QA results and post-deployment live checks.
- [`docs/DEPLOYMENT_GUIDE.md`](./docs/DEPLOYMENT_GUIDE.md) — Unified single-environment deployment sequence, real-service verification, and rollback.
- [`docs/OWNER_GUIDE.md`](./docs/OWNER_GUIDE.md) — Owner operations manual for managing catalog, orders, visual builder, and retention.
