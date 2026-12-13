# ETHEREAL — Database Schema (Cloudflare D1)

All currency values are stored as integer **paisa** (`100 paisa = Rs. 1`), and all timestamps are stored as **UTC ISO-8601** strings and converted to **`Asia/Karachi`** (`UTC+5`) on display and daily aggregation.

## Table Groups

### 1. Owner Business Configuration (Permanent — Never Deleted by Order Retention)
- `admin_users`, `admin_sessions`, `audit_logs`
- `media_assets`, `media_usages`
- `categories`, `products`, `product_variants`, `product_images`, `stock_movements`, `product_reviews`
- `site_versions` (stores `draft`, `published`, and `archived` design/content snapshots)
- `feature_flags`, `shipping_zones`, `payment_methods`, `coupons`, `newsletter_subscribers`

### 2. Retention-Bound Customer & Order Tables (30-Day Deletion from `received_at`)
- `customers` (internal profiles linked from guest checkout orders; deleted once no retained orders reference them)
- `orders` (indexed on `received_at`, `retention_eligible_at`, `phone`, `order_number`; unique `idempotency_key`)
- `order_items` (`ON DELETE CASCADE` from `orders`)
- `order_holds` (`pending_payment`, `pending_refund`, `dispute`, `fraud_review`, `legal_accounting`)

### 3. Non-Identifying Aggregates, Purge Manifest & Recovery
- `daily_aggregates` (keyed by `date_karachi` `YYYY-MM-DD`, zero PII)
- `product_aggregates` (units, gross revenue, estimated cost, zero PII)
- `purge_manifest` (technical entity IDs + Backblaze B2 `storage_key`s + deletion timestamp so restoring a backup replays deletions before going live)
- `retention_runs`, `backup_runs`, `storage_snapshots`
