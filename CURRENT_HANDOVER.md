# ETHEREAL — Current Handover

**Current Phase:** Stage 0 Complete — Ready for Stage 1 (Project Foundation)
**Active Branch:** Default workspace (connected to `etherealshopclo-collab/ethereal-store`)

---

## 1. Stage 0 Implementation Plan Summary

### A. Proposed Repository File Structure
```text
/
├── README.md                         # Preserved original repository README
├── package.json                      # Workspace root scripts (dev, build, lint, test)
├── wrangler.toml                     # Cloudflare Workers API + D1 + R2 + Cron config
├── .env.example                      # Documented non-secret environment variables
├── .github/workflows/ci.yml          # GitHub Actions CI (typecheck, lint, test, build)
├── packages/
│   └── shared/                       # Shared types, paisa/PKR currency, Karachi time, defaults
├── apps/
│   ├── api/                          # Cloudflare Worker API (Hono), D1 migrations, R2, Cron
│   ├── storefront/                   # Customer-facing React SPA (Cloudflare Pages)
│   └── admin/                        # Separate Owner-only Admin Panel (Cloudflare Pages)
└── docs/                             # Architecture, DB Schema, Retention Policy, QA, Owner Guide
```

### B. Database Plan (Cloudflare D1)
- **Money & Time**: All prices/totals stored as integer `paisa` (`100 paisa = 1 PKR`); timestamps stored in UTC ISO-8601 and formatted in `Asia/Karachi`.
- **Core Business Tables (Never Deleted by Order Cleanup)**:
  - `owners_users` (owner auth, password hash, TOTP 2FA secret, recovery codes hash, login methods)
  - `sessions`, `audit_logs` (security & admin actions without customer PII)
  - `products`, `product_variants` (size/custom attributes, SKU, stock, reserved_stock, low_stock_threshold, internal cost)
  - `stock_movements` (delta, reason, actor, timestamp)
  - `media_assets`, `media_usages` (R2 key, hash, mime, size_bytes, width/height, focal point, usage refs)
  - `site_versions`, `site_settings`, `theme_tokens`, `content_strings`, `pages`, `page_sections` (draft vs. published snapshots + rollback history)
  - `coupons`, `shipping_zones`, `payment_methods`, `feature_flags`, `product_reviews`
- **Retention-Bound Customer & Order Tables (Strict 30-Day Deletion from `received_at`)**:
  - `customers` (internal guest checkout records linked to retained orders; deleted when no active/held orders remain)
  - `orders`, `order_items`, `payment_proofs` (R2 keys + transaction ID + verification status)
  - `order_holds` (documented operational/legal/dispute/pending-payment hold reason + creation/resolution metadata)
- **Analytics & Retention Consistency Tables**:
  - `daily_aggregates`, `product_aggregates` (strictly non-identifying counts/revenue/units updated before deletion)
  - `purge_manifest` (non-identifying order/R2 object IDs + deletion timestamp for purge-on-restore replay)
  - `backup_runs`, `retention_runs`, `storage_snapshots`

### C. Cloudflare Bindings & Environment Isolation Plan
- **Environments**: `development` and `production` configured in `wrangler.toml` with distinct:
  - D1 bindings (`DB`): `ethereal-db-dev` vs. `ethereal-db-prod`
  - R2 bindings (`MEDIA_BUCKET`, `BACKUP_BUCKET`): isolated dev/prod buckets or prefixes
  - Secrets (via `wrangler secret put`, never committed): `SESSION_SECRET`, `BACKUP_ENCRYPTION_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `OWNER_BOOTSTRAP_SECRET`
- **Cron Triggers**: Daily scheduled job (`0 19 * * *` UTC = `00:00 Asia/Karachi`) executing:
  1. Non-identifying aggregate verification
  2. Batched 30-day order/customer/R2 payment-proof purge (skipping active holds)
  3. Rolling 7-day backup cleanup & new sanitized/encrypted backup snapshot

### D. Security & Storage Protection Plan
- **Backend-Enforced RBAC**: Every `/api/admin/*` route verifies signed HTTP-only session cookie + role + optional recent re-auth for destructive/security/publish actions.
- **Checkout & Tracking Privacy**: Guest checkout uses server-issued idempotency keys and atomic D1 batch/conditional stock updates (`WHERE stock >= qty`). Order tracking requires `order_number + phone` match and returns tracking data only while retained.
- **Smart Storage Engine**: Preflight table-size & R2 byte tracking against configurable internal thresholds (D1: 100/150/200/250/300/350 MB; R2: 5/6/7 GB; plus 70%/85%/95% alerts) with Safe Operating Mode disabling bulk imports/non-essential logs while protecting checkout integrity.

### E. Verification & Regression Test Plan
- Automated unit/integration tests for: PKR paisa math, `Asia/Karachi` conversions, atomic stock/oversell prevention, idempotency retries, 30-day retention eligibility (from `received_at`, not `delivered_at`), hold exemption, purge-on-restore replay, and RBAC default-deny.
- Visual & responsive browser checks across Desktop (`1440px`), Tablet (`768px`), and Mobile (`390px`) comparing Home, Shop, PDP, and Cart directly against the 4 reference PNGs.

---

## 2. Exact Next Action
Begin **Stage 1 — Project Foundation** once the Owner reviews and approves this Stage 0 plan (or confirms whether they already have a Cloudflare account/domain ready for later Stage 8 deployment).
