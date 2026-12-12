# ETHEREAL — Strict 30-Day Data Retention & Backup Policy

## 1. Core Retention Rule
- The retention clock begins strictly at `orders.received_at` (server receipt timestamp), **not** `delivered_at`.
- Exactly **30 days** after `received_at`, eligible customer/order PII is permanently deleted across D1 (`orders`, `order_items`, orphaned `customers`) and R2 (`payment_proof` screenshots).

## 2. Exception Holds
An order is **exempt** from automated deletion while any unresolved record exists in `order_holds` (or while `payment_status = 'Pending Verification'`):
- `pending_payment`, `pending_refund`, `dispute`, `fraud_review`, `legal_accounting`.
Every hold records `reason`, `created_at`, `created_by`, and resolution history. Once resolved, eligibility is recalculated immediately.

## 3. Non-Identifying Aggregate Preservation
Prior to purging expired orders, the retention engine verifies `daily_aggregates` and `product_aggregates` contain accurate non-identifying metrics (date, order count, units sold, gross revenue, verified receipts, estimated cost). Zero customer names, phones, addresses, transaction IDs, or order numbers remain.

## 4. Backup Deletion Consistency & Purge-on-Restore
- Automatic daily backups containing recent order data expire after **7 days** maximum.
- Every deleted order/R2 proof writes a minimal technical tombstone to `purge_manifest`.
- Restoring any backup automatically replays `purge_manifest` and executes retention cleanup **before** exposing restored data to admins or customers.
- Owner business data (products, variants, media assets, site designs, settings, coupons, feature flags) is **never** deleted by order retention cleanup.
