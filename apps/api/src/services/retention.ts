import {
  DEFAULT_RETENTION_DAYS,
  isOrderRetentionExpired,
  nowUtcIso,
} from '@ethereal/shared';
import type { Env } from '../types.js';
import { pruneExpiredRateLimits, randomHex } from './utils.js';
import { deletePrivateObjectAllVersions } from './b2-s3.js';

export interface RetentionPreviewOrder {
  orderId: string;
  orderNumber: string;
  receivedAt: string;
  retentionEligibleAt: string;
  paymentStatus: string;
  hasOpenHold: boolean;
  ambiguousDate: boolean;
}

export interface RetentionRunResult {
  runId: string;
  mode: 'dry_run' | 'scheduled' | 'manual';
  status: 'completed' | 'failed';
  eligibleCount: number;
  deletedOrdersCount: number;
  deletedCustomersCount: number;
  deletedStorageCount: number;
  skippedHoldsCount: number;
  flaggedAmbiguousCount: number;
  startedAt: string;
  completedAt: string;
  previewOrders: RetentionPreviewOrder[];
  errorMessage?: string;
}

export async function runRetentionEngine(
  env: Env,
  options: {
    dryRun: boolean;
    mode?: 'dry_run' | 'scheduled' | 'manual';
    nowIso?: string;
  }
): Promise<RetentionRunResult> {
  const startedAt = options.nowIso || nowUtcIso();
  const retentionDays = Math.max(1, Number(env.RETENTION_DAYS || DEFAULT_RETENTION_DAYS));
  const mode = options.dryRun ? 'dry_run' : options.mode || 'manual';
  const runId = `ret-${randomHex(8)}`;

  let eligibleCount = 0;
  let deletedOrdersCount = 0;
  let deletedCustomersCount = 0;
  let deletedStorageCount = 0;
  let skippedHoldsCount = 0;
  let flaggedAmbiguousCount = 0;
  const previewOrders: RetentionPreviewOrder[] = [];

  try {
    // Prioritize unheld orders first so 500+ open holds never starve eligible expired orders
    const { results: allOrders } = await env.DB.prepare(
      `SELECT o.id, o.order_number, o.customer_id, o.payment_status, o.payment_proof_media_id,
              o.received_at, o.retention_eligible_at,
              (SELECT COUNT(*) FROM order_holds oh WHERE oh.order_id = o.id AND oh.resolved_at IS NULL) AS open_holds_count
       FROM orders o
       ORDER BY
         CASE WHEN o.payment_status = 'Pending Verification'
                OR EXISTS (SELECT 1 FROM order_holds oh WHERE oh.order_id = o.id AND oh.resolved_at IS NULL)
              THEN 1 ELSE 0 END ASC,
         o.received_at ASC
       LIMIT 1000`
    ).all<Record<string, unknown>>();

    const eligibleToDelete: Array<{
      id: string;
      orderNumber: string;
      customerId: string | null;
      proofMediaId: string | null;
      receivedAt: string;
      retentionEligibleAt: string;
    }> = [];

    for (const row of allOrders) {
      const receivedAt = row.received_at ? String(row.received_at) : '';
      const eligibleAt = row.retention_eligible_at ? String(row.retention_eligible_at) : '';
      const receivedMs = Date.parse(receivedAt);
      const eligibleMs = Date.parse(eligibleAt);
      const nowMs = Date.parse(startedAt);

      // Flag ambiguous/missing timestamps rather than silently deleting
      if (!receivedAt || !eligibleAt || Number.isNaN(receivedMs) || Number.isNaN(eligibleMs)) {
        flaggedAmbiguousCount += 1;
        previewOrders.push({
          orderId: String(row.id),
          orderNumber: String(row.order_number),
          receivedAt,
          retentionEligibleAt: eligibleAt,
          paymentStatus: String(row.payment_status),
          hasOpenHold: Number(row.open_holds_count ?? 0) > 0,
          ambiguousDate: true,
        });
        continue;
      }

      // Exact 30-day check anchored strictly to received_at (never delivered_at)
      const expiredByEligibleCol = eligibleMs <= nowMs;
      const expiredByReceived = isOrderRetentionExpired(receivedAt, startedAt, retentionDays);
      if (!expiredByEligibleCol && !expiredByReceived) {
        continue;
      }

      const openHolds = Number(row.open_holds_count ?? 0);
      const pendingPayment = String(row.payment_status) === 'Pending Verification';
      if (openHolds > 0 || pendingPayment) {
        skippedHoldsCount += 1;
        previewOrders.push({
          orderId: String(row.id),
          orderNumber: String(row.order_number),
          receivedAt,
          retentionEligibleAt: eligibleAt,
          paymentStatus: String(row.payment_status),
          hasOpenHold: true,
          ambiguousDate: false,
        });
        continue;
      }

      eligibleCount += 1;
      previewOrders.push({
        orderId: String(row.id),
        orderNumber: String(row.order_number),
        receivedAt,
        retentionEligibleAt: eligibleAt,
        paymentStatus: String(row.payment_status),
        hasOpenHold: false,
        ambiguousDate: false,
      });

      eligibleToDelete.push({
        id: String(row.id),
        orderNumber: String(row.order_number),
        customerId: row.customer_id ? String(row.customer_id) : null,
        proofMediaId: row.payment_proof_media_id ? String(row.payment_proof_media_id) : null,
        receivedAt,
        retentionEligibleAt: eligibleAt,
      });
    }

    if (!options.dryRun && eligibleToDelete.length > 0) {
      // Process in safe micro-batches of 25 orders
      const batchSize = 25;
      const touchedCustomerIds = new Set<string>();

      for (let idx = 0; idx < eligibleToDelete.length; idx += batchSize) {
        const chunk = eligibleToDelete.slice(idx, idx + batchSize);
        const stmts: D1PreparedStatement[] = [];

        for (const ord of chunk) {
          if (ord.customerId) touchedCustomerIds.add(ord.customerId);

          if (ord.proofMediaId) {
            const mediaRow = await env.DB.prepare(
              `SELECT id, COALESCE(storage_key, r2_key) AS storage_key FROM media_assets WHERE id = ?`
            )
              .bind(ord.proofMediaId)
              .first<{ id: string; storage_key: string }>();

            if (mediaRow) {
              await deletePrivateObjectAllVersions(env, mediaRow.storage_key);
              deletedStorageCount += 1;
              stmts.push(
                env.DB.prepare(
                  `INSERT INTO purge_manifest (id, entity_type, entity_id, r2_key, storage_key, deleted_at, reason)
                   VALUES (?, 'media_proof', ?, ?, ?, ?, '30_day_order_retention')`
                ).bind(`pm-${randomHex(8)}`, mediaRow.id, mediaRow.storage_key, mediaRow.storage_key, startedAt)
              );
              stmts.push(env.DB.prepare(`DELETE FROM media_assets WHERE id = ?`).bind(mediaRow.id));
            }
          }

          // Record minimal non-identifying tombstone before removing PII
          stmts.push(
            env.DB.prepare(
              `INSERT INTO purge_manifest (id, entity_type, entity_id, r2_key, storage_key, deleted_at, reason)
               VALUES (?, 'order', ?, NULL, NULL, ?, '30_day_retention_from_received_at')`
            ).bind(`pm-${randomHex(8)}`, ord.id, startedAt)
          );

          stmts.push(env.DB.prepare(`DELETE FROM order_items WHERE order_id = ?`).bind(ord.id));
          stmts.push(env.DB.prepare(`DELETE FROM order_holds WHERE order_id = ?`).bind(ord.id));
          stmts.push(env.DB.prepare(`DELETE FROM orders WHERE id = ?`).bind(ord.id));
          deletedOrdersCount += 1;
        }

        if (stmts.length > 0) {
          await env.DB.batch(stmts);
        }
      }

      // Clean up orphaned customer profiles that no longer have any retained orders
      for (const customerId of touchedCustomerIds) {
        const remaining = await env.DB.prepare(
          `SELECT COUNT(*) AS cnt FROM orders WHERE customer_id = ?`
        )
          .bind(customerId)
          .first<{ cnt: number }>();
        if (Number(remaining?.cnt ?? 0) === 0) {
          await env.DB.batch([
            env.DB.prepare(
              `INSERT INTO purge_manifest (id, entity_type, entity_id, r2_key, storage_key, deleted_at, reason)
               VALUES (?, 'customer', ?, NULL, NULL, ?, 'orphaned_after_30_day_order_purge')`
            ).bind(`pm-${randomHex(8)}`, customerId, startedAt),
            env.DB.prepare(`DELETE FROM customers WHERE id = ?`).bind(customerId),
          ]);
          deletedCustomersCount += 1;
        }
      }
    }

    if (!options.dryRun) {
      // Sweep unattached payment proofs older than 24h (orphan B2 upload cleanup)
      const orphanSwept = await sweepOrphanPaymentProofs(env, startedAt);
      deletedStorageCount += orphanSwept;
      // Prune expired rate-limit buckets so the table stays compact
      await pruneExpiredRateLimits(env.DB);
    }

    const completedAt = nowUtcIso();
    await env.DB.prepare(
      `INSERT INTO retention_runs (
        id, mode, status, eligible_count, deleted_orders_count, deleted_customers_count,
        deleted_r2_count, deleted_storage_count, skipped_holds_count, flagged_ambiguous_count, started_at, completed_at
      ) VALUES (?, ?, 'completed', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        runId,
        mode,
        eligibleCount,
        deletedOrdersCount,
        deletedCustomersCount,
        deletedStorageCount,
        deletedStorageCount,
        skippedHoldsCount,
        flaggedAmbiguousCount,
        startedAt,
        completedAt
      )
      .run();

    return {
      runId,
      mode,
      status: 'completed',
      eligibleCount,
      deletedOrdersCount,
      deletedCustomersCount,
      deletedStorageCount,
      skippedHoldsCount,
      flaggedAmbiguousCount,
      startedAt,
      completedAt,
      previewOrders,
    };
  } catch (err) {
    const completedAt = nowUtcIso();
    const message = err instanceof Error ? err.message : 'Retention job failed';
    await env.DB.prepare(
      `INSERT INTO retention_runs (
        id, mode, status, eligible_count, deleted_orders_count, deleted_customers_count,
        deleted_r2_count, deleted_storage_count, skipped_holds_count, flagged_ambiguous_count, error_message, started_at, completed_at
      ) VALUES (?, ?, 'failed', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        runId,
        mode,
        eligibleCount,
        deletedOrdersCount,
        deletedCustomersCount,
        deletedStorageCount,
        deletedStorageCount,
        skippedHoldsCount,
        flaggedAmbiguousCount,
        message,
        startedAt,
        completedAt
      )
      .run()
      .catch(() => {});

    return {
      runId,
      mode,
      status: 'failed',
      eligibleCount,
      deletedOrdersCount,
      deletedCustomersCount,
      deletedStorageCount,
      skippedHoldsCount,
      flaggedAmbiguousCount,
      startedAt,
      completedAt,
      previewOrders,
      errorMessage: message,
    };
  }
}

export async function replayPurgeManifest(env: Env): Promise<{ replayedCount: number; cleanedStorageCount: number }> {
  const { results: entries } = await env.DB.prepare(
    `SELECT entity_type, entity_id, COALESCE(storage_key, r2_key) AS storage_key FROM purge_manifest`
  ).all<{ entity_type: string; entity_id: string; storage_key: string | null }>();

  let replayedCount = 0;
  let cleanedStorageCount = 0;

  for (const entry of entries) {
    if (entry.entity_type === 'order') {
      const exists = await env.DB.prepare(`SELECT id FROM orders WHERE id = ?`)
        .bind(entry.entity_id)
        .first<{ id: string }>();
      if (exists) {
        await env.DB.batch([
          env.DB.prepare(`DELETE FROM order_items WHERE order_id = ?`).bind(entry.entity_id),
          env.DB.prepare(`DELETE FROM order_holds WHERE order_id = ?`).bind(entry.entity_id),
          env.DB.prepare(`DELETE FROM orders WHERE id = ?`).bind(entry.entity_id),
        ]);
        replayedCount += 1;
      }
    } else if (entry.entity_type === 'customer') {
      const res = await env.DB.prepare(`DELETE FROM customers WHERE id = ?`).bind(entry.entity_id).run();
      if ((res.meta?.changes ?? 0) > 0) replayedCount += 1;
    } else if (entry.entity_type === 'media_proof') {
      if (entry.storage_key) {
        await deletePrivateObjectAllVersions(env, entry.storage_key).catch(() => {});
        cleanedStorageCount += 1;
      }
      await env.DB.prepare(`DELETE FROM media_assets WHERE id = ?`).bind(entry.entity_id).run();
    }
  }

  return { replayedCount, cleanedStorageCount };
}

export async function sweepOrphanPaymentProofs(env: Env, nowIso = nowUtcIso()): Promise<number> {
  const cutoffIso = new Date(Date.parse(nowIso) - 24 * 3600 * 1000).toISOString();
  const { results: orphans } = await env.DB.prepare(
    `SELECT ma.id, COALESCE(ma.storage_key, ma.r2_key) AS storage_key
     FROM media_assets ma
     WHERE (ma.storage_key LIKE 'proofs/%' OR ma.r2_key LIKE 'proofs/%')
       AND ma.created_at < ?
       AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.payment_proof_media_id = ma.id)
     LIMIT 100`
  )
    .bind(cutoffIso)
    .all<{ id: string; storage_key: string }>();

  let swept = 0;
  for (const row of orphans) {
    try {
      await deletePrivateObjectAllVersions(env, row.storage_key);
      await env.DB.prepare(`DELETE FROM media_assets WHERE id = ?`).bind(row.id).run();
      swept += 1;
    } catch {
      // Leave DB row intact if storage deletion fails so next sweep retries
    }
  }
  return swept;
}
