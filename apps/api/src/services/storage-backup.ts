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
  decryptAesGcm,
  detectImageMimeFromMagicBytes,
  encryptAesGcm,
  randomHex,
  recordAuditLog,
  sha256Hex,
} from './utils.js';
import { replayPurgeManifest, runRetentionEngine } from './retention.js';

function getBackupSecret(env: Env): string {
  return env.BACKUP_ENCRYPTION_KEY || env.SESSION_SECRET || 'ethereal-dev-backup-key';
}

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

  // Estimate JSON payload footprint + row bytes (explicitly labeled as an internal estimate)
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
    65_536; // baseline schema pages estimate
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

  let r2Bytes = 0;
  const mediaList = await env.MEDIA_BUCKET.list();
  for (const obj of mediaList.objects) r2Bytes += obj.size || 0;
  const backupList = await env.BACKUP_BUCKET.list();
  for (const obj of backupList.objects) r2Bytes += obj.size || 0;

  const r2EstimatedGb = Number((r2Bytes / (1024 * 1024 * 1024)).toFixed(4));
  let r2WarningLevel: StorageReport['r2WarningLevel'] = 'normal';
  if (r2EstimatedGb >= 7) r2WarningLevel = 'critical';
  else if (r2EstimatedGb >= 6) r2WarningLevel = 'strong_warning';
  else if (r2EstimatedGb >= 5) r2WarningLevel = 'warning';

  const safeModeActive = d1EstimatedMb >= 250 || r2EstimatedGb >= 6;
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
    `INSERT INTO storage_snapshots (id, d1_estimated_bytes, r2_estimated_bytes, safe_mode_active, checked_at)
     VALUES (?, ?, ?, ?, ?)`
  )
    .bind(`ss-${randomHex(8)}`, d1EstimatedBytes, r2Bytes, safeModeActive ? 1 : 0, checkedAt)
    .run();

  return {
    d1EstimatedBytes,
    d1EstimatedMb,
    d1TargetMb,
    d1VerifiedLimitMb: null,
    d1LimitNote:
      'Estimated from row counts and column sizes. Verify exact Cloudflare D1 & R2 usage in your Cloudflare Dashboard.',
    d1WarningLevel,
    r2EstimatedBytes: r2Bytes,
    r2EstimatedGb,
    r2VerifiedLimitGb: null,
    r2WarningLevel,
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

  const { results: prodRows } = await env.DB.prepare(
    `SELECT p.id, p.name FROM product_images pi JOIN products p ON p.id = pi.product_id WHERE pi.media_asset_id = ?`
  )
    .bind(mediaAssetId)
    .all<{ id: string; name: string }>();
  for (const p of prodRows) {
    usages.push({ entityType: 'product', entityId: p.id, label: `Product: ${p.name}` });
  }

  const { results: svRows } = await env.DB.prepare(
    `SELECT id, status, version_number, bundle_json FROM site_versions WHERE status IN ('draft', 'published')`
  ).all<{ id: string; status: string; version_number: number; bundle_json: string }>();

  for (const sv of svRows) {
    try {
      const bundle = JSON.parse(sv.bundle_json) as SiteBundle;
      if (
        bundle.header.desktopLogoMediaId === mediaAssetId ||
        bundle.header.mobileLogoMediaId === mediaAssetId ||
        bundle.header.faviconMediaId === mediaAssetId
      ) {
        usages.push({
          entityType: 'site_setting',
          entityId: sv.id,
          label: `Header Logo/Favicon (${sv.status} v${sv.version_number})`,
        });
      }
      for (const page of bundle.pages) {
        if (
          page.bannerMediaId === mediaAssetId ||
          page.bannerMobileMediaId === mediaAssetId ||
          page.ogImageMediaId === mediaAssetId
        ) {
          usages.push({
            entityType: 'page_section',
            entityId: page.id,
            label: `Page Banner: ${page.title} (${sv.status})`,
          });
        }
        for (const sec of page.sections) {
          if (
            sec.backgroundMediaId === mediaAssetId ||
            sec.backgroundMobileMediaId === mediaAssetId ||
            sec.foregroundMediaId === mediaAssetId
          ) {
            usages.push({
              entityType: 'page_section',
              entityId: sec.id,
              label: `Section "${sec.heading || sec.type}" on ${page.title} (${sv.status})`,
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
    const existing = await env.DB.prepare('SELECT id, r2_key FROM media_assets WHERE id = ?')
      .bind(params.replaceMediaId)
      .first<{ id: string; r2_key: string }>();
    if (!existing) throw new Error('Target media asset not found.');

    const newKey = `uploads/${params.replaceMediaId}-${randomHex(4)}.${ext}`;
    const newUrl = `/api/media/object/${encodeURIComponent(newKey)}`;

    // Upload new object to R2 FIRST; only swap DB and remove old object once succeeded
    await env.MEDIA_BUCKET.put(newKey, bytes, { httpMetadata: { contentType: detectedMime } });
    await env.DB.prepare(
      `UPDATE media_assets
       SET r2_key = ?, url = ?, mime_type = ?, size_bytes = ?, sha256 = ?,
           alt_text = COALESCE(NULLIF(?, ''), alt_text),
           focal_point = COALESCE(NULLIF(?, ''), focal_point),
           object_fit = COALESCE(NULLIF(?, ''), object_fit)
       WHERE id = ?`
    )
      .bind(
        newKey,
        newUrl,
        detectedMime,
        bytes.byteLength,
        hash,
        params.altText?.trim() || '',
        params.focalPoint?.trim() || '',
        params.objectFit || '',
        params.replaceMediaId
      )
      .run();

    if (existing.r2_key !== newKey && !existing.r2_key.startsWith('proofs/')) {
      await env.MEDIA_BUCKET.delete(existing.r2_key).catch(() => {});
    }

    await recordAuditLog(env, params.actorUserId, params.actorEmail, 'media_replaced', 'media_asset', params.replaceMediaId, {
      newKey,
      sizeBytes: bytes.byteLength,
    });

    return {
      id: params.replaceMediaId,
      key: newKey,
      url: newUrl,
      mimeType: detectedMime,
      sizeBytes: bytes.byteLength,
    };
  }

  // Deduplicate identical uploads by SHA-256 hash when not replacing
  const dup = await env.DB.prepare(
    `SELECT id, r2_key, url, mime_type, size_bytes FROM media_assets WHERE sha256 = ? AND archived_at IS NULL AND r2_key NOT LIKE 'proofs/%'`
  )
    .bind(hash)
    .first<Record<string, unknown>>();
  if (dup) {
    return {
      id: String(dup.id),
      key: String(dup.r2_key),
      url: String(dup.url),
      mimeType: String(dup.mime_type),
      sizeBytes: Number(dup.size_bytes),
      deduplicated: true,
    };
  }

  const id = `media-${randomHex(8)}`;
  const key = `uploads/${id}.${ext}`;
  const url = `/api/media/object/${encodeURIComponent(key)}`;

  await env.MEDIA_BUCKET.put(key, bytes, { httpMetadata: { contentType: detectedMime } });
  await env.DB.prepare(
    `INSERT INTO media_assets (id, r2_key, url, mime_type, size_bytes, width, height, sha256, alt_text, focal_point, object_fit, created_at)
     VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      key,
      url,
      detectedMime,
      bytes.byteLength,
      hash,
      params.altText?.trim() || '',
      params.focalPoint?.trim() || 'center center',
      params.objectFit || 'cover',
      now
    )
    .run();

  await recordAuditLog(env, params.actorUserId, params.actorEmail, 'media_uploaded', 'media_asset', id, {
    key,
    sizeBytes: bytes.byteLength,
  });

  return { id, key, url, mimeType: detectedMime, sizeBytes: bytes.byteLength };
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
  const r2Key = `backups/${backupId}.enc.json`;

  const snapshot: Record<string, unknown[]> = {};
  for (const tbl of BACKUP_TABLES) {
    const { results } = await env.DB.prepare(`SELECT * FROM ${tbl}`).all<Record<string, unknown>>();
    snapshot[tbl] = results;
  }

  const payload = JSON.stringify({
    version: 1,
    createdAt: now,
    expiresAt,
    containsPii: (snapshot.orders?.length ?? 0) > 0 || (snapshot.customers?.length ?? 0) > 0,
    tables: snapshot,
  });

  const encryptedText = await encryptAesGcm(payload, getBackupSecret(env));
  const sizeBytes = new TextEncoder().encode(encryptedText).byteLength;

  await env.BACKUP_BUCKET.put(r2Key, encryptedText, {
    httpMetadata: { contentType: 'application/json' },
  });

  await env.DB.prepare(
    `INSERT INTO backup_runs (id, backup_type, r2_key, size_bytes, encrypted, contains_pii, expires_at, status, created_by, created_at)
     VALUES (?, ?, ?, ?, 1, ?, ?, 'completed', ?, ?)`
  )
    .bind(
      backupId,
      options.backupType,
      r2Key,
      sizeBytes,
      (snapshot.orders?.length ?? 0) > 0 ? 1 : 0,
      expiresAt,
      options.createdBy,
      now
    )
    .run();

  // Rolling 7-day backup cleanup: expire & remove backups past expires_at
  const { results: expiredRows } = await env.DB.prepare(
    `SELECT id, r2_key FROM backup_runs WHERE expires_at <= ?`
  )
    .bind(now)
    .all<{ id: string; r2_key: string }>();

  for (const exp of expiredRows) {
    await env.BACKUP_BUCKET.delete(exp.r2_key).catch(() => {});
    await env.DB.prepare(`DELETE FROM backup_runs WHERE id = ?`).bind(exp.id).run();
  }

  return {
    id: backupId,
    r2Key,
    sizeBytes,
    expiresAt,
    createdAt: now,
  };
}

export async function buildSanitizedOwnerExport(env: Env) {
  // Always ensure retention cleanup is honored conceptually: exclude any orders past 30d without open holds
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
    const { results } = await env.DB.prepare(`SELECT * FROM ${tbl}`).all<Record<string, unknown>>();
    exportTables[tbl] = results;
  }

  // Only include active orders still within retention or under an unresolved hold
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
  const bkpRow = await env.DB.prepare(`SELECT * FROM backup_runs WHERE id = ?`)
    .bind(backupId)
    .first<{ id: string; r2_key: string; expires_at: string }>();
  if (!bkpRow) throw new Error('Backup snapshot not found.');

  const obj = await env.BACKUP_BUCKET.get(bkpRow.r2_key);
  if (!obj) throw new Error('Backup file missing in R2 backup bucket.');

  const encryptedText = await obj.text();
  const plainJson = await decryptAesGcm(encryptedText, getBackupSecret(env));
  const parsed = JSON.parse(plainJson) as { tables: Record<string, Array<Record<string, unknown>>> };

  // Safety requirement: always take a pre-restore backup before overwriting D1
  const preRestore = await createEncryptedBackup(env, {
    backupType: 'pre_restore',
    createdBy: actorEmail,
  });

  // Preserve current purge_manifest tombstones before clearing & restoring tables
  const { results: currentPurgeManifest } = await env.DB.prepare(`SELECT * FROM purge_manifest`).all<
    Record<string, unknown>
  >();

  // Clear restored tables in reverse dependency order
  const clearOrder = [...BACKUP_TABLES].reverse();
  const clearStmts = clearOrder.map((tbl) => env.DB.prepare(`DELETE FROM ${tbl}`));
  await env.DB.batch(clearStmts);

  // Restore rows per table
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
    await env.DB.prepare(
      `INSERT OR IGNORE INTO purge_manifest (id, entity_type, entity_id, r2_key, deleted_at, reason)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
      .bind(pm.id, pm.entity_type, pm.entity_id, pm.r2_key, pm.deleted_at, pm.reason)
      .run();
  }

  // Mandatory consistency step: replay purge_manifest AND run retention cleanup BEFORE exposing restored data
  const replayResult = await replayPurgeManifest(env);
  const retentionResult = await runRetentionEngine(env, { dryRun: false, mode: 'manual' });

  await recordAuditLog(env, actorUserId, actorEmail, 'backup_restored', 'backup_run', backupId, {
    preRestoreBackupId: preRestore.id,
    replayedTombstones: replayResult.replayedCount,
    retentionPurgedOrders: retentionResult.deletedOrdersCount,
  });

  return {
    restoredBackupId: backupId,
    preRestoreBackupId: preRestore.id,
    replayedTombstones: replayResult.replayedCount,
    retentionPurgedOrders: retentionResult.deletedOrdersCount,
  };
}
