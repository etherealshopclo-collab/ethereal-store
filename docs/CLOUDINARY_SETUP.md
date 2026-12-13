# ETHEREAL — Cloudinary Media Integration Guide

**Cloudinary** hosts all public website media (product studio photos, hero/banner backgrounds, editorial imagery, logos/favicons). Private customer payment proofs are **never** stored on Cloudinary—those go strictly to private Backblaze B2 buckets.

---

## 1. Account & Configuration

- **Cloud Name**: `cslaqsdf` (already configured as plaintext `CLOUDINARY_CLOUD_NAME` in `wrangler.toml`)
- **Upload Folder**: `ethereal/media`
- **Secrets (Server-Side Only)**:
  - `CLOUDINARY_API_KEY`
  - `CLOUDINARY_API_SECRET` (**must be rotated before production deployment**; never exposed to `apps/storefront` or `apps/admin`!)

---

## 2. How Signed Uploads, Replacements & Deletions Work

Implemented in `apps/api/src/services/cloudinary.ts` and `apps/api/src/services/storage-backup.ts`:
1. **Authentication & Validation**: Only authenticated Admins (`Owner`, `Admin`, or `Product Manager`) can upload or replace media via `POST /api/admin/media/upload`. Magic-byte inspection restricts uploads to `PNG`, `JPEG`, `WebP`, or safe `SVG` (no `<script>` or event handlers), max `8 MB`.
2. **Server-Side SHA-1 Signing**: `signCloudinaryParams()` sorts parameters (`folder`, `overwrite`, `public_id`, `timestamp`), appends `CLOUDINARY_API_SECRET`, computes WebCrypto `SHA-1`, and posts multipart form data directly to `https://api.cloudinary.com/v1_1/cslaqsdf/image/upload`.
3. **CDN Optimization**: Delivery URLs automatically apply `f_auto,q_auto` (plus optional `w_<width>,c_limit`) both server-side and client-side in `apps/storefront/src/components/MediaImage.tsx`. Images default to `loading="lazy"` and `decoding="async"`.
4. **Deduplication & Replacement**: Non-replacement uploads deduplicate identical SHA-256 content hashes in `media_assets` to avoid wasted Cloudinary credits. Replacements swap the D1 `media_assets` record **first** and only call `deleteImageFromCloudinary()` on the old `public_id` after the swap succeeds.
5. **Safe Deletion**: `DELETE /api/admin/media/:id` is Owner-only, checks `findMediaUsages()` across all products, headers, banners, and page sections (draft + published), rejects with HTTP `409` if still referenced, and destroys the Cloudinary asset via `POST /image/destroy` (`invalidate=true`).

---

## 3. Local Development Parity

When `CLOUDINARY_API_KEY` and `CLOUDINARY_API_SECRET` are omitted in local `development`, `apps/api/src/dev-server.ts` stores uploaded files locally inside `.local-data/media-local` and serves `/api/media/object/*` safely. In `APP_ENV=production`, local fallback is **disabled** and missing Cloudinary credentials fail fast with a clear configuration error.
