# ETHEREAL — Backblaze B2 Private Storage Setup Guide

**Backblaze B2** (S3-compatible API) stores all private binary data for ETHEREAL in **one consolidated private bucket**:
1. **Encrypted Database Backups** (`backups/<id>.enc.json` + non-PII `backups/<id>.manifest.json`)
2. **Customer Payment Proofs** (`proofs/<id>.<ext>`)

---

## 1. Selected Consolidated B2 Bucket (`wrangler.toml`)

| Setting | Verified Configuration |
|---|---|
| **Bucket Name (`B2_BUCKET_NAME`)** | `ethereal-backups-dev` |
| **Bucket ID (`B2_BUCKET_ID`)** | `cf812d8b0a9b6fb5a3210f12` |
| **Bucket Type** | **Private** (never public) |
| **Region (`B2_REGION`)** | `eu-central-003` |
| **S3 Endpoint (`B2_ENDPOINT`)** | `https://s3.eu-central-003.backblazeb2.com` |
| **Dashboard Server-Side Encryption** | Enabled *(supplemented by app-level AES-256-GCM)* |
| **File Lifecycle** | `Keep all versions` *(explicitly handled by `deletePrivateObjectAllVersions`)* |

*(Note: `ethereal-backups-prod` is unused under the single-environment consolidation and was left untouched.)*

---

## 2. Bucket-Restricted Application Key Setup

1. In **Backblaze B2 Console → App Keys**, revoke/delete **all previously shared keys** (never reuse keys pasted into chat history).
2. Click **Add a New Application Key**:
   - **Name**: e.g. `ethereal-backups-dev-live`
   - **Allow access to Bucket**: **`ethereal-backups-dev` ONLY** *(never Master Key, never All Buckets)*
   - **Type of Access**: **Read and Write** *(ensuring `listBuckets`, `listFiles`, `readFiles`, `writeFiles`, `deleteFiles`)*
3. Copy the new `keyID` and `applicationKey` straight into Cloudflare Worker Secrets (`npx wrangler secret put B2_KEY_ID` and `npx wrangler secret put B2_APPLICATION_KEY`).

---

## 3. AWS SigV4 Implementation & "Keep All Versions" Cleanup

Implemented with pure WebCrypto (`HMAC-SHA256` + `SHA-256`) in `apps/api/src/services/b2-s3.ts`:
- `signAwsSigV4Headers()`: Signs canonical S3 paths, sorted headers (`host`, `x-amz-content-sha256`, `x-amz-date`), and `AWS4-HMAC-SHA256` authorization headers.
- `deletePrivateObjectAllVersions()`: Queries `?prefix=<key>&versions=`, parses `<Version>` and `<DeleteMarker>` XML entries matching the key, and executes explicit `DELETE ...?versionId=<id>` requests for every version so expired **7-day backups** and purged **30-day payment proofs** never linger in B2 version history.

---

## 4. Fail-Closed Worker Guarantee

When deployed on Cloudflare (`APP_ENV=production` in `wrangler.toml`):
- If `B2_KEY_ID` or `B2_APPLICATION_KEY` are missing, payment proof uploads return HTTP `503` and encrypted backup creation aborts cleanly—sensitive proofs are never written unencrypted to local fallback storage.
