-- ETHEREAL Migration 0002: Cloudinary Media & Backblaze B2 Private Storage Transition
-- Non-destructive additive schema update preserving all existing data and references.

ALTER TABLE media_assets ADD COLUMN storage_provider TEXT NOT NULL DEFAULT 'local';
ALTER TABLE media_assets ADD COLUMN storage_key TEXT;
ALTER TABLE media_assets ADD COLUMN cloudinary_public_id TEXT;

UPDATE media_assets
SET storage_key = COALESCE(storage_key, r2_key),
    storage_provider = CASE
      WHEN r2_key LIKE 'proofs/%' THEN 'b2_private'
      WHEN url LIKE 'https://res.cloudinary.com/%' THEN 'cloudinary'
      ELSE 'local'
    END;

ALTER TABLE backup_runs ADD COLUMN storage_provider TEXT NOT NULL DEFAULT 'b2';
ALTER TABLE backup_runs ADD COLUMN storage_key TEXT;
ALTER TABLE backup_runs ADD COLUMN manifest_key TEXT;
ALTER TABLE backup_runs ADD COLUMN checksum_sha256 TEXT;

UPDATE backup_runs
SET storage_key = COALESCE(storage_key, r2_key);

ALTER TABLE purge_manifest ADD COLUMN storage_key TEXT;
UPDATE purge_manifest
SET storage_key = COALESCE(storage_key, r2_key);

ALTER TABLE retention_runs ADD COLUMN deleted_storage_count INTEGER NOT NULL DEFAULT 0;
UPDATE retention_runs
SET deleted_storage_count = COALESCE(deleted_storage_count, deleted_r2_count, 0);

ALTER TABLE storage_snapshots ADD COLUMN media_estimated_bytes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE storage_snapshots ADD COLUMN b2_estimated_bytes INTEGER NOT NULL DEFAULT 0;
