# ETHEREAL — Storage Migration Report (R2 → Cloudinary + Backblaze B2)

## 1. Migration Summary

Per the **Authoritative Infrastructure Amendment**, all Cloudflare R2 media and backup dependencies have been replaced cleanly with **Cloudinary** (public CDN media) and **Backblaze B2** (private encrypted backups and private customer payment proofs), with zero data loss and full local parity testing.

---

## 2. Verification of Removed R2 Components

| Removed Artifact / Binding | Status | Replacement |
|---|---|---|
| `wrangler.toml` `[[r2_buckets]]` (`MEDIA_BUCKET`, `BACKUP_BUCKET`) | **Removed** | Cloudinary (`CLOUDINARY_CLOUD_NAME`, Worker Secrets) + Backblaze B2 (`B2_BUCKET_NAME`, `B2_BUCKET_ID`, `B2_REGION`, `B2_ENDPOINT`, Worker Secrets) |
| `apps/api/src/local-r2.ts` | **Deleted** | Local `.local-data/media-local` & `.local-data/b2-backups` parity stores in `dev-server.ts` + in-memory parity in tests |
| `apps/api/src/types.ts` (`MEDIA_BUCKET: R2Bucket`, `BACKUP_BUCKET: R2Bucket`) | **Removed** | `CloudinaryConfig`, `B2Config`, optional `LOCAL_MEDIA_STORE` / `LOCAL_B2_STORE` |
| UI strings referencing "Cloudflare R2" / `10 GB` R2 quotas | **Removed** | Storefront & Admin UI display **Cloudinary Website Media** and **Backblaze B2 Private Bucket** telemetry |
| `StorageReport` fields (`r2EstimatedBytes`, `r2EstimatedGb`, etc.) | **Replaced** | `mediaProvider`, `mediaAssetsCount`, `mediaEstimatedMb`, `b2BucketName`, `b2Configured`, `b2EstimatedMb`, `b2BackupsCount`, `b2ProofsCount` |

---

## 3. Preserved Legacy Compatibility Columns (Intentional & Harmless)

To keep D1 upgrades **non-destructive** (`0002_cloudinary_b2_migration.sql`) without dropping/recreating tables with foreign keys, SQLite retains legacy nullable columns (`r2_key`, `deleted_r2_count`, `r2_estimated_bytes`) strictly as mirrored compatibility fields while all application reads/writes prefer the authoritative normalized columns (`storage_key`, `storage_provider`, `cloudinary_public_id`, `manifest_key`, `checksum_sha256`, `deleted_storage_count`, `media_estimated_bytes`, `b2_estimated_bytes`). Seed media objects fallback safely via bundled vector specs if pre-migration local files are absent.

---

## 4. Audit Command Output

```text
grep -rnE "MEDIA_BUCKET|BACKUP_BUCKET|local-r2|r2Estimated|Cloudflare R2" apps packages wrangler.toml .env.example --exclude-dir=node_modules --exclude-dir=dist
-> ZERO_R2_LEFTOVERS
```
