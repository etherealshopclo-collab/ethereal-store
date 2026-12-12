# ETHEREAL — Architecture Overview

## 1. System Topology
- **Storefront (`apps/storefront`)**: React + TypeScript + Tailwind v4 SPA deployed on Cloudflare Pages (`ethereal-storefront`). Fetches published storefront bundle, product catalog, and real-time variant availability from the Worker API.
- **Owner Admin Panel (`apps/admin`)**: Separately deployable React + TypeScript + Tailwind v4 SPA deployed on a separate Cloudflare Pages project (`ethereal-admin`). Authenticates via Worker API and manages products, inventory, orders, visual builder, media, storage, retention, and backups.
- **Worker Backend (`apps/api`)**: Hono-based Cloudflare Worker (`ethereal-api`) enforcing all authentication, RBAC, input validation, atomic D1 stock/order writes, R2 media uploads, smart storage protection, and daily Cron retention/backup execution.
- **Shared Package (`packages/shared`)**: Single source of truth for TypeScript contracts, PKR integer `paisa` arithmetic, `Asia/Karachi` formatting, and default theme/content/layout structures.

## 2. Environment Parity & Isolation
- **Local / AI Studio Preview (`npm run dev`)**: Node 22 Express host on port `3000` serves Storefront (`/`), Admin (`/admin/`), and `/api/*` directly through `worker.fetch` backed by `node:sqlite` (`ethereal-dev.sqlite`) and `.local-data/r2-*`.
- **Cloudflare Development vs. Production**: Separate `[env.development]` and `[env.production]` D1 databases, R2 buckets, Worker names, and Wrangler secrets.
