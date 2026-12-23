import {
  addDaysUtcIso,
  DEFAULT_BACKUP_RETENTION_DAYS,
  nowUtcIso,
  type MediaUsageRef,
  type SiteBundle,
  type StorageReport,
} from '@ethereal/shared';
import type { Env } from '../types.js';
import {
  constantTimeEqual,
  decryptAesGcm,
  detectImageMimeFromMagicBytes,
  encryptAesGcm,
  getRequiredBackupKey,
  randomHex,
  recordAuditLog,
  sha256Hex,
} from './utils.js';
import {
  deleteImageFromCloudinary,
  getCloudinaryConfig,
  uploadImageToCloudinary,
} from './cloudinary.js';
import {
  deletePrivateObjectAllVersions,
  getB2Config,
  getPrivateObject,
  listPrivateObjects,
  putPrivateObject,
} from './b2-s3.js';
import { replayPurgeManifest, runRetentionEngine } from './retention.js';

export async function getStorageReport(env: Env): Promise<StorageReport> {
  const trackedTables = [
    'products',
    'product_variants',
    'product_images',
    'orders',
    'order_items',
    'customers',
    'order_holds',
    'site_versions',
    'media_assets',
    'audit_logs',
    'daily_aggregates',
    'product_aggregates',
    'purge_manifest',
    'retention_runs',
    'backup_runs',
  ];

  const tableCounts: Record<string, number> = {};
  let totalEstimatedRows = 0;
  for (const tbl of trackedTables) {
    const row = await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM ${tbl}`).first<{ cnt: number }>();
    const cnt = Number(row?.cnt ?? 0);
    tableCounts[tbl] = cnt;
    totalEstimatedRows += cnt;
  }

  const svBytesRow = await env.DB.prepare(
    `SELECT COALESCE(SUM(LENGTH(bundle_json)), 0) AS bytes FROM site_versions`
  ).first<{ bytes: number }>();
  const auditBytesRow = await env.DB.prepare(
    `SELECT COALESCE(SUM(LENGTH(details_json)), 0) AS bytes FROM audit_logs`
  ).first<{ bytes: number }>();

  const d1EstimatedBytes =
    totalEstimatedRows * 640 +
    Number(svBytesRow?.bytes ?? 0) +
    Number(auditBytesRow?.bytes ?? 0) +
    65_536;
  const d1EstimatedMb = Number((d1EstimatedBytes / (1024 * 1024)).toFixed(3));
  const isProd = env.APP_ENV === 'production';
  const d1TargetMb = isProd ? 200 : 50;

  let d1WarningLevel: StorageReport['d1WarningLevel'] = 'normal';
  if (d1EstimatedMb >= 350) d1WarningLevel = 'emergency';
  else if (d1EstimatedMb >= 300) d1WarningLevel = 'critical';
  else if (d1EstimatedMb >= 250) d1WarningLevel = 'strong_warning';
  else if (d1EstimatedMb >= 200) d1WarningLevel = 'review';
  else if (d1EstimatedMb >= 150) d1WarningLevel = 'warning';
  else if (d1EstimatedMb >= 100) d1WarningLevel = 'monitor';

  const mediaStats = await env.DB.prepare(
    `SELECT COUNT(*) AS cnt, COALESCE(SUM(size_bytes), 0) AS bytes
     FROM media_assets
     WHERE archived_at IS NULL AND COALESCE(storage_key, r2_key) NOT LIKE 'proofs/%'`
  ).first<{ cnt: number; bytes: number }>();
  const mediaAssetsCount = Number(mediaStats?.cnt ?? 0);
  const mediaEstimatedBytes = Number(mediaStats?.bytes ?? 0);
  const mediaEstimatedMb = Number((mediaEstimatedBytes / (1024 * 1024)).toFixed(3));
  const cloudinaryConfigured = Boolean(getCloudinaryConfig(env));

  const b2Cfg = getB2Config(env);
  const b2BucketName = b2Cfg?.bucketName || env.B2_BUCKET_NAME || 'ethereal-backups-prod';
  let b2EstimatedBytes = 0;
  let b2BackupsCount = 0;
  let b2ProofsCount = 0;
  let b2QueryFailed = false;

  try {
    const objects = await listPrivateObjects(env);
    for (const obj of objects) {
      b2EstimatedBytes += obj.sizeBytes || 0;
      if (obj.key.startsWith('backups/') && obj.key.endsWith('.enc.json')) b2BackupsCount += 1;
      else if (obj.key.startsWith('proofs/')) b2ProofsCount += 1;
    }
  } catch {
    b2QueryFailed = true;
    const bkpFallback = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt, COALESCE(SUM(size_bytes), 0) AS bytes FROM backup_runs`
    ).first<{ cnt: number; bytes: number }>();
    const proofFallback = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt, COALESCE(SUM(size_bytes), 0) AS bytes FROM media_assets WHERE COALESCE(storage_key, r2_key) LIKE 'proofs/%'`
    ).first<{ cnt: number; bytes: number }>();
    b2BackupsCount = Number(bkpFallback?.cnt ?? 0);
    b2ProofsCount = Number(proofFallback?.cnt ?? 0);
    b2EstimatedBytes = Number(bkpFallback?.bytes ?? 0) + Number(proofFallback?.bytes ?? 0);
  }

  const b2EstimatedMb = Number((b2EstimatedBytes / (1024 * 1024)).toFixed(3));
  let b2WarningLevel: StorageReport['b2WarningLevel'] = 'normal';
  if (b2EstimatedMb >= 7168) b2WarningLevel = 'critical';
  else if (b2EstimatedMb >= 6144) b2WarningLevel = 'strong_warning';
  else if (b2EstimatedMb >= 5120) b2WarningLevel = 'warning';

  const safeModeActive = d1EstimatedMb >= 250 || b2EstimatedMb >= 6144;
  const checkedAt = nowUtcIso();

  const lastBackup = await env.DB.prepare(
    `SELECT created_at, status FROM backup_runs ORDER BY created_at DESC LIMIT 1`
  ).first<{ created_at: string; status: string }>();

  const lastRet = await env.DB.prepare(
    `SELECT completed_at FROM retention_runs WHERE status = 'completed' ORDER BY completed_at DESC LIMIT 1`
  ).first<{ completed_at: string | null }>();

  const openHolds = await env.DB.prepare(
    `SELECT COUNT(*) AS cnt FROM order_holds WHERE resolved_at IS NULL`
  ).first<{ cnt: number }>();

  await env.DB.prepare(
    `INSERT INTO storage_snapshots (id, d1_estimated_bytes, r2_estimated_bytes, media_estimated_bytes, b2_estimated_bytes, safe_mode_active, checked_at)
     VALUES (?, ?, 0, ?, ?, ?, ?)`
  )
    .bind(
      `ss-${randomHex(8)}`,
      d1EstimatedBytes,
      mediaEstimatedBytes,
      b2EstimatedBytes,
      safeModeActive ? 1 : 0,
      checkedAt
    )
    .run();

  return {
    d1EstimatedBytes,
    d1EstimatedMb,
    d1TargetMb,
    d1VerifiedLimitMb: null,
    d1LimitNote:
      'Estimated from row counts and column sizes. Verify exact Cloudflare D1 usage in your Cloudflare Dashboard.',
    d1WarningLevel,
    mediaProvider: cloudinaryConfigured ? 'cloudinary' : 'local_parity',
    mediaAssetsCount,
    mediaEstimatedBytes,
    mediaEstimatedMb,
    mediaLimitNote: cloudinaryConfigured
      ? `Tracked from uploaded website media assets (Cloud Name: ${env.CLOUDINARY_CLOUD_NAME || 'configured'}). Verify Cloudinary plan credits/bandwidth in your Cloudinary Console.`
      : 'Running in local parity mode until CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET are configured.',
    b2BucketName,
    b2Configured: Boolean(b2Cfg),
    b2EstimatedBytes,
    b2EstimatedMb,
    b2VerifiedLimitMb: null,
    b2WarningLevel,
    b2LimitNote: b2QueryFailed
      ? `D1 fallback estimate for private bucket "${b2BucketName}" (live B2 S3 list unavailable). Verify usage in Backblaze B2 Console.`
      : b2Cfg
        ? `Live S3 object total from private Backblaze B2 bucket "${b2BucketName}" (backups & private payment proofs). Verify B2 account quota in Backblaze Console.`
        : `Local dev parity store for "${b2BucketName}" (configure B2_KEY_ID and B2_APPLICATION_KEY in Worker secrets for cloud storage).`,
    b2BackupsCount,
    b2ProofsCount,
    safeModeActive,
    lastCheckedAt: checkedAt,
    tableCounts,
    lastBackupAt: lastBackup?.created_at ?? null,
    lastBackupStatus: lastBackup?.status ?? null,
    lastRetentionRunAt: lastRet?.completed_at ?? null,
    pendingHoldCount: Number(openHolds?.cnt ?? 0),
  };
}

export async function findMediaUsages(env: Env, mediaAssetId: string): Promise<MediaUsageRef[]> {
  const usages: MediaUsageRef[] = [];
  const seen = new Set<string>();
  const addUsage = (ref: MediaUsageRef) => {
    const key = `${ref.entityType}:${ref.entityId}:${ref.label}`;
    if (seen.has(key)) return;
    seen.add(key);
    usages.push(ref);
  };

  const assetRow = await env.DB.prepare(
    `SELECT url, cloudinary_public_id, COALESCE(storage_key, r2_key) AS storage_key FROM media_assets WHERE id = ?`
  )
    .bind(mediaAssetId)
    .first<{ url: string | null; cloudinary_public_id: string | null; storage_key: string | null }>();

  const assetUrl = (assetRow?.url || '').trim();
  const assetPublicId = (assetRow?.cloudinary_public_id || '').trim();
  const assetStorageKey = (assetRow?.storage_key || '').trim();
  const encodedStorageKey = assetStorageKey ? encodeURIComponent(assetStorageKey) : '';

  const matches = (value: string | null | undefined): boolean => {
    if (!value) return false;
    const v = value.trim();
    if (!v) return false;
    if (v === mediaAssetId) return true;
    if (assetUrl && (v === assetUrl || v.includes(assetUrl))) return true;
    if (assetPublicId && v.includes(assetPublicId)) return true;
    if (encodedStorageKey && v.includes(encodedStorageKey)) return true;
    if (assetStorageKey && v.includes(assetStorageKey)) return true;
    return false;
  };

  const { results: prodRows } = await env.DB.prepare(
    `SELECT p.id, p.name FROM product_images pi JOIN products p ON p.id = pi.product_id WHERE pi.media_asset_id = ?`
  )
    .bind(mediaAssetId)
    .all<{ id: string; name: string }>();
  for (const p of prodRows) {
    addUsage({ entityType: 'product', entityId: p.id, label: `Product: ${p.name}` });
  }

  const { results: svRows } = await env.DB.prepare(
    `SELECT id, status, version_number, bundle_json FROM site_versions WHERE status IN ('draft', 'published', 'archived')`
  ).all<{ id: string; status: string; version_number: number; bundle_json: string }>();

  for (const sv of svRows) {
    try {
      const bundle = JSON.parse(sv.bundle_json) as SiteBundle;
      const svTag = `${sv.status} v${sv.version_number}`;
      if (
        matches(bundle.header?.desktopLogoMediaId) ||
        matches(bundle.header?.mobileLogoMediaId) ||
        matches(bundle.header?.faviconMediaId)
      ) {
        addUsage({
          entityType: 'site_setting',
          entityId: sv.id,
          label: `Header Logo/Favicon (${svTag})`,
        });
      }
      for (const page of bundle.pages || []) {
        if (
          matches(page.bannerMediaId) ||
          matches(page.bannerMobileMediaId) ||
          matches(page.ogImageMediaId)
        ) {
          addUsage({
            entityType: 'page_section',
            entityId: page.id,
            label: `Page Banner/OG: ${page.title} (${svTag})`,
          });
        }
        for (const sec of page.sections || []) {
          const secLabel = sec.heading || sec.type;
          if (
            matches(sec.backgroundMediaId) ||
            matches(sec.backgroundMobileMediaId) ||
            matches(sec.foregroundMediaId)
          ) {
            addUsage({
              entityType: 'page_section',
              entityId: sec.id,
              label: `Section "${secLabel}" on ${page.title} (${svTag})`,
            });
          }
          if (
            matches(sec.heroLogoImageUrl) ||
            matches(sec.frontImageUrl) ||
            matches(sec.revealBackgroundImageUrl) ||
            matches(sec.revealBackgroundMobileImageUrl)
          ) {
            addUsage({
              entityType: 'page_section',
              entityId: sec.id,
              label: `Hero Media URL "${secLabel}" on ${page.title} (${svTag})`,
            });
          }
        }
      }
    } catch {
      // Ignore malformed JSON
    }
  }

  return usages;
}

export async function uploadOrReplaceMedia(
  env: Env,
  params: {
    file: File;
    altText?: string;
    focalPoint?: string;
    objectFit?: 'cover' | 'contain';
    replaceMediaId?: string;
    actorUserId: string;
    actorEmail: string;
  }
) {
  if (params.file.size <= 0 || params.file.size > 8 * 1024 * 1024) {
    throw new Error('Media file must be between 1 byte and 8 MB.');
  }
  const bytes = new Uint8Array(await params.file.arrayBuffer());
  const detectedMime = detectImageMimeFromMagicBytes(bytes, true);
  if (!detectedMime) {
    throw new Error('Only PNG, JPEG, WebP, or safe SVG image files are supported.');
  }

  const cloudCfg = getCloudinaryConfig(env);
  if (!cloudCfg && (env.APP_ENV === 'production' || !env.LOCAL_MEDIA_STORE)) {
    throw new Error(
      'Cloudinary credentials (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET) are required for media uploads.'
    );
  }

  const hash = await sha256Hex(bytes);
  const ext =
    detectedMime === 'image/png'
      ? 'png'
      : detectedMime === 'image/webp'
        ? 'webp'
        : detectedMime === 'image/svg+xml'
          ? 'svg'
          : 'jpg';
  const now = nowUtcIso();

  if (params.replaceMediaId) {
    const existing = await env.DB.prepare(
      `SELECT id, COALESCE(storage_key, r2_key) AS storage_key, storage_provider, cloudinary_public_id
       FROM media_assets WHERE id = ?`
    )
      .bind(params.replaceMediaId)
      .first<{
        id: string;
        storage_key: string;
        storage_provider: string | null;
        cloudinary_public_id: string | null;
      }>();
    if (!existing) throw new Error('Target media asset not found.');
    if (existing.storage_key.startsWith('proofs/')) {
      throw new Error('Private customer payment proofs cannot be replaced via public media upload.');
    }

    let newKey = `uploads/${params.replaceMediaId}-${randomHex(4)}.${ext}`;
    let newUrl = `/api/media/object/${encodeURIComponent(newKey)}`;
    let storageProvider: 'cloudinary' | 'local' = 'local';
    let cloudinaryPublicId: string | null = null;
    let width = 0;
    let height = 0;
    let storedBytes = bytes.byteLength;

    if (cloudCfg) {
      const uploaded = await uploadImageToCloudinary(cloudCfg, {
        bytes,
        mimeType: detectedMime,
        publicId: `${params.replaceMediaId}-${randomHex(4)}`,
        folder: 'ethereal/media',
      });
      newKey = uploaded.publicId;
      newUrl = uploaded.secureUrl;
      storageProvider = 'cloudinary';
      cloudinaryPublicId = uploaded.publicId;
      width = uploaded.width;
      height = uploaded.height;
      storedBytes = uploaded.bytes;
    } else {
      await env.LOCAL_MEDIA_STORE!.put(newKey, bytes, detectedMime);
    }

    await env.DB.prepare(
      `UPDATE media_assets
       SET r2_key = ?, storage_key = ?, storage_provider = ?, cloudinary_public_id = ?,
           url = ?, mime_type = ?, size_bytes = ?, width = ?, height = ?, sha256 = ?,
           alt_text = COALESCE(NULLIF(?, ''), alt_text),
           focal_point = COALESCE(NULLIF(?, ''), focal_point),
           object_fit = COALESCE(NULLIF(?, ''), object_fit)
       WHERE id = ?`
    )
      .bind(
        newKey,
        newKey,
        storageProvider,
        cloudinaryPublicId,
        newUrl,
        detectedMime,
        storedBytes,
        width,
        height,
        hash,
        params.altText?.trim() || '',
        params.focalPoint?.trim() || '',
        params.objectFit || '',
        params.replaceMediaId
      )
      .run();

    // Clean up replaced asset AFTER DB swap succeeds
    if (existing.storage_provider === 'cloudinary' && existing.cloudinary_public_id && cloudCfg) {
      if (existing.cloudinary_public_id !== cloudinaryPublicId) {
        await deleteImageFromCloudinary(cloudCfg, existing.cloudinary_public_id).catch(() => {});
      }
    } else if (existing.storage_key !== newKey && env.LOCAL_MEDIA_STORE) {
      await env.LOCAL_MEDIA_STORE.delete(existing.storage_key).catch(() => {});
    }

    await recordAuditLog(env, params.actorUserId, params.actorEmail, 'media_replaced', 'media_asset', params.replaceMediaId, {
      storageProvider,
      newKey,
      sizeBytes: storedBytes,
    });

    return {
      id: params.replaceMediaId,
      key: newKey,
      url: newUrl,
      mimeType: detectedMime,
      sizeBytes: storedBytes,
      storageProvider,
      cloudinaryPublicId,
    };
  }

  // Deduplicate identical public uploads by SHA-256 hash when not replacing
  const dup = await env.DB.prepare(
    `SELECT id, COALESCE(storage_key, r2_key) AS storage_key, storage_provider, cloudinary_public_id, url, mime_type, size_bytes
     FROM media_assets
     WHERE sha256 = ? AND archived_at IS NULL AND COALESCE(storage_key, r2_key) NOT LIKE 'proofs/%'`
  )
    .bind(hash)
    .first<Record<string, unknown>>();
  if (dup) {
    return {
      id: String(dup.id),
      key: String(dup.storage_key),
      url: String(dup.url),
      mimeType: String(dup.mime_type),
      sizeBytes: Number(dup.size_bytes),
      storageProvider: String(dup.storage_provider || 'local'),
      cloudinaryPublicId: dup.cloudinary_public_id ? String(dup.cloudinary_public_id) : null,
      deduplicated: true,
    };
  }

  const storageReport = await getStorageReport(env);
  if (storageReport.d1WarningLevel === 'emergency' || storageReport.b2WarningLevel === 'critical') {
    throw new Error(
      'Safe Operating Mode blocked new media uploads because storage reached critical capacity. Replace an existing asset or prune unused media first.'
    );
  }

  const id = `media-${randomHex(8)}`;
  let key = `uploads/${id}.${ext}`;
  let url = `/api/media/object/${encodeURIComponent(key)}`;
  let storageProvider: 'cloudinary' | 'local' = 'local';
  let cloudinaryPublicId: string | null = null;
  let width = 0;
  let height = 0;
  let storedBytes = bytes.byteLength;

  if (cloudCfg) {
    const uploaded = await uploadImageToCloudinary(cloudCfg, {
      bytes,
      mimeType: detectedMime,
      publicId: id,
      folder: 'ethereal/media',
    });
    key = uploaded.publicId;
    url = uploaded.secureUrl;
    storageProvider = 'cloudinary';
    cloudinaryPublicId = uploaded.publicId;
    width = uploaded.width;
    height = uploaded.height;
    storedBytes = uploaded.bytes;
  } else {
    await env.LOCAL_MEDIA_STORE!.put(key, bytes, detectedMime);
  }

  await env.DB.prepare(
    `INSERT INTO media_assets (
       id, r2_key, storage_key, storage_provider, cloudinary_public_id,
       url, mime_type, size_bytes, width, height, sha256, alt_text, focal_point, object_fit, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      key,
      key,
      storageProvider,
      cloudinaryPublicId,
      url,
      detectedMime,
      storedBytes,
      width,
      height,
      hash,
      params.altText?.trim() || '',
      params.focalPoint?.trim() || 'center center',
      params.objectFit || 'cover',
      now
    )
    .run();

  await recordAuditLog(env, params.actorUserId, params.actorEmail, 'media_uploaded', 'media_asset', id, {
    storageProvider,
    key,
    sizeBytes: storedBytes,
  });

  return {
    id,
    key,
    url,
    mimeType: detectedMime,
    sizeBytes: storedBytes,
    storageProvider,
    cloudinaryPublicId,
  };
}

export async function deleteMediaAsset(
  env: Env,
  id: string,
  actorUserId: string,
  actorEmail: string
): Promise<void> {
  const row = await env.DB.prepare(
    `SELECT COALESCE(storage_key, r2_key) AS storage_key, storage_provider, cloudinary_public_id
     FROM media_assets WHERE id = ?`
  )
    .bind(id)
    .first<{
      storage_key: string;
      storage_provider: string | null;
      cloudinary_public_id: string | null;
    }>();
  if (!row) throw new Error('Media asset not found');

  if (row.storage_key.startsWith('proofs/')) {
    throw new Error('Private payment proofs cannot be manually deleted from public media library.');
  }

  const cloudCfg = getCloudinaryConfig(env);
  if (row.storage_provider === 'cloudinary' && row.cloudinary_public_id && cloudCfg) {
    await deleteImageFromCloudinary(cloudCfg, row.cloudinary_public_id).catch(() => {});
  } else if (env.LOCAL_MEDIA_STORE) {
    await env.LOCAL_MEDIA_STORE.delete(row.storage_key).catch(() => {});
  }

  await env.DB.prepare(`DELETE FROM media_assets WHERE id = ?`).bind(id).run();
  await recordAuditLog(env, actorUserId, actorEmail, 'media_deleted', 'media_asset', id, {
    storageProvider: row.storage_provider || 'local',
    storageKey: row.storage_key,
  });
}

export async function updateMediaMetadata(
  env: Env,
  id: string,
  patch: { altText?: string; focalPoint?: string; objectFit?: 'cover' | 'contain' },
  actorUserId: string,
  actorEmail: string
) {
  const row = await env.DB.prepare(
    `SELECT id, COALESCE(storage_key, r2_key) AS storage_key, alt_text, focal_point, object_fit
     FROM media_assets WHERE id = ? AND archived_at IS NULL`
  )
    .bind(id)
    .first<{ id: string; storage_key: string; alt_text: string | null; focal_point: string | null; object_fit: string | null }>();
  if (!row) throw new Error('Media asset not found');
  if (row.storage_key.startsWith('proofs/')) {
    throw new Error('Private payment proofs cannot be edited in public media library.');
  }

  const nextAlt = patch.altText !== undefined ? patch.altText.trim().slice(0, 200) : (row.alt_text ?? '');
  const nextFocal = patch.focalPoint !== undefined ? patch.focalPoint.trim().slice(0, 60) || 'center center' : (row.focal_point ?? 'center center');
  const nextFit = patch.objectFit === 'contain' || patch.objectFit === 'cover' ? patch.objectFit : ((row.object_fit as 'cover' | 'contain') || 'cover');

  await env.DB.prepare(
    `UPDATE media_assets SET alt_text = ?, focal_point = ?, object_fit = ? WHERE id = ?`
  )
    .bind(nextAlt, nextFocal, nextFit, id)
    .run();

  await recordAuditLog(env, actorUserId, actorEmail, 'media_metadata_updated', 'media_asset', id, {
    altText: nextAlt,
    focalPoint: nextFocal,
    objectFit: nextFit,
  });

  return env.DB.prepare(
    `SELECT id, COALESCE(storage_key, r2_key) AS storage_key, storage_provider, cloudinary_public_id,
            url, mime_type, size_bytes, width, height, sha256, alt_text, focal_point, object_fit,
            mobile_r2_key, mobile_url, created_at, archived_at
     FROM media_assets WHERE id = ?`
  )
    .bind(id)
    .first<Record<string, unknown>>();
}

export async function deleteBackupRun(
  env: Env,
  backupId: string,
  actorUserId: string,
  actorEmail: string
): Promise<void> {
  const row = await env.DB.prepare(
    `SELECT id, COALESCE(storage_key, r2_key) AS storage_key, manifest_key, backup_type
     FROM backup_runs WHERE id = ?`
  )
    .bind(backupId)
    .first<{ id: string; storage_key: string; manifest_key: string | null; backup_type: string }>();
  if (!row) throw new Error('Backup snapshot not found.');

  if (row.storage_key) {
    await deletePrivateObjectAllVersions(env, row.storage_key).catch(() => {});
  }
  if (row.manifest_key) {
    await deletePrivateObjectAllVersions(env, row.manifest_key).catch(() => {});
  }
  await env.DB.prepare(`DELETE FROM backup_runs WHERE id = ?`).bind(backupId).run();
  await recordAuditLog(env, actorUserId, actorEmail, 'backup_deleted', 'backup_run', backupId, {
    backupType: row.backup_type,
    storageKey: row.storage_key,
  });
}

const BACKUP_TABLES = [
  'categories',
  'media_assets',
  'products',
  'product_variants',
  'product_images',
  'stock_movements',
  'product_reviews',
  'site_versions',
  'feature_flags',
  'shipping_zones',
  'payment_methods',
  'coupons',
  'newsletter_subscribers',
  'customers',
  'orders',
  'order_items',
  'order_holds',
  'daily_aggregates',
  'product_aggregates',
  'purge_manifest',
] as const;

export async function createEncryptedBackup(
  env: Env,
  options: { backupType: 'auto' | 'manual' | 'pre_restore'; createdBy: string }
) {
  const now = nowUtcIso();
  const retentionDays = Math.min(7, Math.max(1, Number(env.BACKUP_RETENTION_DAYS || DEFAULT_BACKUP_RETENTION_DAYS)));
  const expiresAt = addDaysUtcIso(now, retentionDays);
  const backupId = `bkp-${randomHex(8)}`;
  const backupKey = `backups/${backupId}.enc.json`;
  const manifestKey = `backups/${backupId}.manifest.json`;

  const snapshot: Record<string, unknown[]> = {};
  const tableRowCounts: Record<string, number> = {};
  for (const tbl of BACKUP_TABLES) {
    const { results } = await env.DB.prepare(`SELECT * FROM ${tbl}`).all<Record<string, unknown>>();
    snapshot[tbl] = results;
    tableRowCounts[tbl] = results.length;
  }

  const payload = JSON.stringify({
    version: 2,
    createdAt: now,
    expiresAt,
    containsPii: (snapshot.orders?.length ?? 0) > 0 || (snapshot.customers?.length ?? 0) > 0,
    tables: snapshot,
  });

  const backupKeySecret = getRequiredBackupKey(env);
  const encryptedText = await encryptAesGcm(payload, backupKeySecret);
  const checksumSha256 = await sha256Hex(encryptedText);
  const sizeBytes = new TextEncoder().encode(encryptedText).byteLength;
  const containsPii = (snapshot.orders?.length ?? 0) > 0 || (snapshot.customers?.length ?? 0) > 0;

  const manifest = JSON.stringify(
    {
      backupId,
      backupType: options.backupType,
      storageProvider: getB2Config(env) ? 'b2' : 'local_parity',
      bucketName: getB2Config(env)?.bucketName || env.B2_BUCKET_NAME || 'ethereal-backups-prod',
      backupKey,
      createdAt: now,
      expiresAt,
      encrypted: true,
      algorithm: 'AES-256-GCM',
      keyDerivation: 'SHA-256(BACKUP_ENCRYPTION_KEY)',
      ivBytes: 12,
      checksumSha256,
      sizeBytes,
      containsPii,
      tableRowCounts,
    },
    null,
    2
  );

  // Upload encrypted payload AND non-PII manifest to private Backblaze B2 storage BEFORE recording D1 metadata
  await putPrivateObject(env, {
    key: backupKey,
    body: encryptedText,
    contentType: 'application/json',
    metadata: {
      checksum_sha256: checksumSha256,
      backup_type: options.backupType,
    },
  });

  await putPrivateObject(env, {
    key: manifestKey,
    body: manifest,
    contentType: 'application/json',
  });

  const storageProvider = getB2Config(env) ? 'b2' : 'local_parity';
  await env.DB.prepare(
    `INSERT INTO backup_runs (
       id, backup_type, r2_key, storage_provider, storage_key, manifest_key, checksum_sha256,
       size_bytes, encrypted, contains_pii, expires_at, status, created_by, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'completed', ?, ?)`
  )
    .bind(
      backupId,
      options.backupType,
      backupKey,
      storageProvider,
      backupKey,
      manifestKey,
      checksumSha256,
      sizeBytes,
      containsPii ? 1 : 0,
      expiresAt,
      options.createdBy,
      now
    )
    .run();

  // Rolling 7-day backup cleanup: expire & permanently purge all B2 versions past expires_at
  const { results: expiredRows } = await env.DB.prepare(
    `SELECT id, COALESCE(storage_key, r2_key) AS storage_key, manifest_key
     FROM backup_runs WHERE expires_at <= ?`
  )
    .bind(now)
    .all<{ id: string; storage_key: string; manifest_key: string | null }>();

  for (const exp of expiredRows) {
    await deletePrivateObjectAllVersions(env, exp.storage_key).catch(() => {});
    if (exp.manifest_key) {
      await deletePrivateObjectAllVersions(env, exp.manifest_key).catch(() => {});
    }
    await env.DB.prepare(`DELETE FROM backup_runs WHERE id = ?`).bind(exp.id).run();
  }

  return {
    id: backupId,
    storageKey: backupKey,
    manifestKey,
    checksumSha256,
    storageProvider,
    sizeBytes,
    expiresAt,
    createdAt: now,
  };
}

export async function buildSanitizedOwnerExport(env: Env) {
  const now = nowUtcIso();
  const exportTables: Record<string, unknown[]> = {};
  const businessTables = [
    'categories',
    'products',
    'product_variants',
    'product_images',
    'product_reviews',
    'site_versions',
    'feature_flags',
    'shipping_zones',
    'payment_methods',
    'coupons',
    'daily_aggregates',
    'product_aggregates',
    'purge_manifest',
    'media_assets',
  ];
  for (const tbl of businessTables) {
    const sql =
      tbl === 'media_assets'
        ? `SELECT * FROM media_assets WHERE COALESCE(storage_key, r2_key) NOT LIKE 'proofs/%'`
        : `SELECT * FROM ${tbl}`;
    const { results } = await env.DB.prepare(sql).all<Record<string, unknown>>();
    exportTables[tbl] = results;
  }

  const { results: activeOrders } = await env.DB.prepare(
    `SELECT o.* FROM orders o
     WHERE o.retention_eligible_at > ?
        OR o.payment_status = 'Pending Verification'
        OR EXISTS (SELECT 1 FROM order_holds oh WHERE oh.order_id = o.id AND oh.resolved_at IS NULL)`
  )
    .bind(now)
    .all<Record<string, unknown>>();
  exportTables.active_retained_orders = activeOrders;

  return {
    exportedAt: now,
    retentionPolicyNotice:
      'Expired order/customer records past 30 days from receipt (without holds) are excluded from this export.',
    tables: exportTables,
  };
}

export async function restoreFromBackup(
  env: Env,
  backupId: string,
  actorUserId: string,
  actorEmail: string
) {
  const bkpRow = await env.DB.prepare(
    `SELECT id, COALESCE(storage_key, r2_key) AS storage_key, manifest_key, checksum_sha256, expires_at
     FROM backup_runs WHERE id = ?`
  )
    .bind(backupId)
    .first<{
      id: string;
      storage_key: string;
      manifest_key: string | null;
      checksum_sha256: string | null;
      expires_at: string;
    }>();
  if (!bkpRow) throw new Error('Backup snapshot not found.');

  const obj = await getPrivateObject(env, bkpRow.storage_key);
  if (!obj) throw new Error('Backup file missing in private Backblaze B2 storage.');

  const encryptedText = new TextDecoder().decode(obj.body);
  const actualChecksum = await sha256Hex(encryptedText);

  if (bkpRow.checksum_sha256 && !constantTimeEqual(actualChecksum, bkpRow.checksum_sha256)) {
    throw new Error('Backup integrity check failed: SHA-256 checksum mismatch.');
  }

  if (bkpRow.manifest_key) {
    const manifestObj = await getPrivateObject(env, bkpRow.manifest_key).catch(() => null);
    if (manifestObj) {
      const manifestParsed = JSON.parse(new TextDecoder().decode(manifestObj.body)) as {
        checksumSha256?: string;
      };
      if (manifestParsed.checksumSha256 && !constantTimeEqual(actualChecksum, manifestParsed.checksumSha256)) {
        throw new Error('Backup integrity check failed: manifest SHA-256 mismatch.');
      }
    }
  }

  const plainJson = await decryptAesGcm(encryptedText, getRequiredBackupKey(env));
  const parsed = JSON.parse(plainJson) as { tables: Record<string, Array<Record<string, unknown>>> };

  // Mandatory safety step: always take a pre-restore backup before overwriting D1
  const preRestore = await createEncryptedBackup(env, {
    backupType: 'pre_restore',
    createdBy: actorEmail,
  });

  // Preserve current purge_manifest tombstones before clearing & restoring tables
  const { results: currentPurgeManifest } = await env.DB.prepare(`SELECT * FROM purge_manifest`).all<
    Record<string, unknown>
  >();

  const clearOrder = [...BACKUP_TABLES].reverse();
  const clearStmts = clearOrder.map((tbl) => env.DB.prepare(`DELETE FROM ${tbl}`));
  await env.DB.batch(clearStmts);

  for (const tbl of BACKUP_TABLES) {
    const rows = parsed.tables[tbl] ?? [];
    for (const row of rows) {
      const cols = Object.keys(row);
      if (cols.length === 0) continue;
      const placeholders = cols.map(() => '?').join(', ');
      const values = cols.map((c) => row[c]);
      await env.DB.prepare(
        `INSERT OR IGNORE INTO ${tbl} (${cols.join(', ')}) VALUES (${placeholders})`
      )
        .bind(...values)
        .run();
    }
  }

  // Re-insert any newer purge_manifest tombstones accumulated after the backup timestamp
  for (const pm of currentPurgeManifest) {
    const sk = pm.storage_key ?? pm.r2_key ?? null;
    await env.DB.prepare(
      `INSERT OR IGNORE INTO purge_manifest (id, entity_type, entity_id, r2_key, storage_key, deleted_at, reason)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(pm.id, pm.entity_type, pm.entity_id, sk, sk, pm.deleted_at, pm.reason)
      .run();
  }

  // Mandatory consistency step: replay purge_manifest AND run retention cleanup BEFORE exposing restored data
  const replayResult = await replayPurgeManifest(env);
  const retentionResult = await runRetentionEngine(env, { dryRun: false, mode: 'manual' });

  await recordAuditLog(env, actorUserId, actorEmail, 'backup_restored', 'backup_run', backupId, {
    preRestoreBackupId: preRestore.id,
    verifiedChecksumSha256: actualChecksum,
    replayedTombstones: replayResult.replayedCount,
    retentionPurgedOrders: retentionResult.deletedOrdersCount,
  });

  return {
    restoredBackupId: backupId,
    preRestoreBackupId: preRestore.id,
    verifiedChecksumSha256: actualChecksum,
    replayedTombstones: replayResult.replayedCount,
    retentionPurgedOrders: retentionResult.deletedOrdersCount,
  };
}
