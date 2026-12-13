# ETHEREAL — 30-Day Data Retention & Privacy Policy

## 1. Core Retention Rule

Every customer order and linked guest profile (`orders`, `order_items`, `order_holds`, `customers`) and every private customer payment proof screenshot (`media_assets` under `proofs/*` in Backblaze B2) is automatically purged **exactly 30 days after the order receipt timestamp (`received_at`)**.

- Deletion is **never anchored** to shipping or delivery date (`delivered_at`). Even if an order took 14 days in transit, `retention_eligible_at = received_at + 30 days` unless an active legal/operational exception applies.
- All timestamps are evaluated cleanly in UTC ISO-8601, while daily business statistics aggregate by **`Asia/Karachi` (`UTC+5`)** calendar days.

---

## 2. Documented Exceptions (Holds & Unresolved Payments)

During `runRetentionEngine()` (`apps/api/src/services/retention.ts`), an order is preserved past `retention_eligible_at` **only** if at least one of the following holds is active:
1. Unresolved documented entry in `order_holds` (`resolved_at IS NULL`):
   - `pending_payment`
   - `pending_refund`
   - `dispute`
   - `fraud_review`
   - `legal_accounting`
2. Payment remains in `'Pending Verification'` status.

Once all holds on that order are resolved in **Admin → Orders & Payments** (and payment is no longer pending verification), the next scheduled or manual retention run deletes the order, removes any orphaned guest `customers` row (with no remaining retained orders), and permanently deletes all Backblaze B2 versions of its payment proof (`deletePrivateObjectAllVersions`).

---

## 3. Business Data Preserved Forever

Retention cleanup **never** deletes owner-owned business data:
- `products`, `product_variants`, `product_images`, `categories`, `stock_movements`, `product_reviews`
- `site_versions` (draft/published/archived design versions), `media_assets` (Cloudinary editorial/product imagery)
- `coupons`, `shipping_zones`, `payment_methods`, `feature_flags`, `audit_logs`
- Non-identifying aggregates (`daily_aggregates`, `product_aggregates`) — zero customer names, phones, addresses, or proof files.

---

## 4. Purge Manifest Tombstones (Backup Anti-Resurrection)

Whenever retention deletes an order, customer profile, or payment proof key, a non-PII tombstone row (`entity_type`, `entity_id`, `storage_key`, `deleted_at`, `reason`) is written to `purge_manifest`. Restoring any encrypted backup automatically preserves tombstones and replays `replayPurgeManifest()` + `runRetentionEngine()` before completing, guaranteeing erased customer PII can never be resurrected by an older snapshot.
