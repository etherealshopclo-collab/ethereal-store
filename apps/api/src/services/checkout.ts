import type { Context } from 'hono';
import {
  calculateOrderTotals,
  computeOrderRetentionEligibleAt,
  DEFAULT_RETENTION_DAYS,
  effectiveUnitPricePaisa,
  getKarachiDateKey,
  nowUtcIso,
  type CheckoutPayload,
  type OrderHold,
  type OrderItem,
  type OrderRecord,
} from '@ethereal/shared';
import type { Env } from '../types.js';
import {
  checkRateLimit,
  detectImageMimeFromMagicBytes,
  normalizePhone,
  randomHex,
  sha256Hex,
} from './utils.js';
import { putPrivateObject } from './b2-s3.js';
import { scheduleBackgroundTask, sendCustomerCancelNtfy, sendNewOrderNtfy } from './ntfy.js';

export async function validateCouponHandler(c: Context<{ Bindings: Env }>) {
  const body = (await c.req.json().catch(() => ({}))) as {
    code?: string;
    subtotalPaisa?: number;
  };
  const code = (body.code || '').trim().toUpperCase();
  const subtotalPaisa = Math.max(0, Math.round(Number(body.subtotalPaisa || 0)));

  if (!code) {
    return c.json({ valid: false, error: 'Coupon code is required.' }, 400);
  }

  const row = await c.env.DB.prepare(`SELECT * FROM coupons WHERE UPPER(code) = ?`)
    .bind(code)
    .first<Record<string, unknown>>();

  if (!row || Number(row.is_active) !== 1) {
    return c.json({ valid: false, error: 'Coupon code is not valid or inactive.' }, 404);
  }
  if (row.expires_at && Date.parse(String(row.expires_at)) <= Date.now()) {
    return c.json({ valid: false, error: 'Coupon code has expired.' }, 400);
  }
  if (row.max_uses !== null && Number(row.used_count) >= Number(row.max_uses)) {
    return c.json({ valid: false, error: 'Coupon usage limit reached.' }, 400);
  }
  const minSpend = Number(row.min_spend_paisa ?? 0);
  if (subtotalPaisa < minSpend) {
    return c.json(
      { valid: false, error: `Minimum order subtotal of Rs. ${Math.round(minSpend / 100)} required.` },
      400
    );
  }

  return c.json({
    valid: true,
    coupon: {
      code: String(row.code),
      discountType: String(row.discount_type) as 'percentage' | 'fixed' | 'free_shipping',
      discountValue: Number(row.discount_value),
      minSpendPaisa: minSpend,
    },
  });
}

export async function uploadPaymentProofHandler(c: Context<{ Bindings: Env }>) {
  const ip = c.req.header('CF-Connecting-IP') || 'local';
  if (!checkRateLimit(`proof:${ip}`, 20, 60_000)) {
    return c.json({ error: 'Too many uploads. Please wait a moment.' }, 429);
  }

  const formData = await c.req.formData().catch(() => null);
  const rawFile = formData?.get('file');
  if (!rawFile || typeof rawFile === 'string' || typeof (rawFile as unknown as Blob).arrayBuffer !== 'function') {
    return c.json({ error: 'Payment proof image file is required.' }, 400);
  }
  const file = rawFile as unknown as File;
  if (file.size <= 0 || file.size > 5 * 1024 * 1024) {
    return c.json({ error: 'Proof image must be between 1 byte and 5 MB.' }, 400);
  }

  const buffer = new Uint8Array(await file.arrayBuffer());
  const detectedMime = detectImageMimeFromMagicBytes(buffer, false);
  if (!detectedMime || detectedMime === 'image/svg+xml') {
    return c.json({ error: 'Only PNG, JPEG, or WebP images are accepted for payment proof.' }, 400);
  }

  const ext = detectedMime === 'image/png' ? 'png' : detectedMime === 'image/webp' ? 'webp' : 'jpg';
  const id = `media-proof-${randomHex(8)}`;
  const key = `proofs/${id}.${ext}`;
  const hash = await sha256Hex(buffer);
  const now = nowUtcIso();
  const adminReadUrl = `/api/admin/media/proof/${id}`;

  try {
    await putPrivateObject(c.env, {
      key,
      body: buffer,
      contentType: detectedMime,
      metadata: { kind: 'payment_proof' },
    });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : 'Private proof storage unavailable.' },
      503
    );
  }

  await c.env.DB.prepare(
    `INSERT INTO media_assets (id, r2_key, storage_key, storage_provider, url, mime_type, size_bytes, width, height, sha256, alt_text, focal_point, object_fit, created_at)
     VALUES (?, ?, ?, 'b2_private', ?, ?, ?, 0, 0, ?, 'Order payment proof', 'center center', 'contain', ?)`
  )
    .bind(id, key, key, adminReadUrl, detectedMime, buffer.byteLength, hash, now)
    .run();

  return c.json({ mediaAssetId: id, sizeBytes: buffer.byteLength });
}

export async function loadOrderRecordById(env: Env, orderId: string): Promise<OrderRecord | null> {
  const row = await env.DB.prepare(
    `SELECT o.*, ma.url AS proof_url
     FROM orders o
     LEFT JOIN media_assets ma ON ma.id = o.payment_proof_media_id
     WHERE o.id = ?`
  )
    .bind(orderId)
    .first<Record<string, unknown>>();
  if (!row) return null;

  const { results: itemRows } = await env.DB.prepare(
    `SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC`
  )
    .bind(orderId)
    .all<Record<string, unknown>>();

  const { results: holdRows } = await env.DB.prepare(
    `SELECT * FROM order_holds WHERE order_id = ? ORDER BY created_at DESC`
  )
    .bind(orderId)
    .all<Record<string, unknown>>();

  const items: OrderItem[] = itemRows.map((i) => ({
    id: String(i.id),
    orderId: String(i.order_id),
    productId: i.product_id ? String(i.product_id) : null,
    variantId: i.variant_id ? String(i.variant_id) : null,
    productName: String(i.product_name),
    variantSize: String(i.variant_size),
    variantColor: i.variant_color ? String(i.variant_color) : null,
    sku: String(i.sku),
    unitPricePaisa: Number(i.unit_price_paisa),
    quantity: Number(i.quantity),
    lineTotalPaisa: Number(i.line_total_paisa),
    imageUrl: String(i.image_url ?? ''),
  }));

  const holds: OrderHold[] = holdRows.map((h) => ({
    id: String(h.id),
    orderId: String(h.order_id),
    holdType: String(h.hold_type) as OrderHold['holdType'],
    reason: String(h.reason),
    createdAt: String(h.created_at),
    createdBy: String(h.created_by),
    resolvedAt: h.resolved_at ? String(h.resolved_at) : null,
    resolvedBy: h.resolved_by ? String(h.resolved_by) : null,
    resolutionNotes: h.resolution_notes ? String(h.resolution_notes) : null,
  }));

  return {
    id: String(row.id),
    orderNumber: String(row.order_number),
    customerId: row.customer_id ? String(row.customer_id) : null,
    firstName: String(row.first_name),
    lastName: String(row.last_name),
    phone: String(row.phone),
    email: row.email ? String(row.email) : null,
    addressLine1: String(row.address_line1),
    addressLine2: row.address_line2 ? String(row.address_line2) : null,
    city: String(row.city),
    province: String(row.province),
    postalCode: row.postal_code ? String(row.postal_code) : null,
    country: String(row.country),
    orderNotes: row.order_notes ? String(row.order_notes) : null,
    fulfilmentStatus: String(row.fulfilment_status) as OrderRecord['fulfilmentStatus'],
    paymentMethod: String(row.payment_method) as OrderRecord['paymentMethod'],
    paymentStatus: String(row.payment_status) as OrderRecord['paymentStatus'],
    transactionReference: row.transaction_reference ? String(row.transaction_reference) : null,
    paymentProofMediaId: row.payment_proof_media_id ? String(row.payment_proof_media_id) : null,
    paymentProofUrl: row.proof_url ? String(row.proof_url) : null,
    subtotalPaisa: Number(row.subtotal_paisa),
    discountPaisa: Number(row.discount_paisa),
    deliveryPaisa: Number(row.delivery_paisa),
    totalPaisa: Number(row.total_paisa),
    couponCode: row.coupon_code ? String(row.coupon_code) : null,
    policyVersionAccepted: String(row.policy_version_accepted),
    duplicateWarning: row.duplicate_warning ? String(row.duplicate_warning) : null,
    courierName: row.courier_name ? String(row.courier_name) : null,
    trackingNumber: row.tracking_number ? String(row.tracking_number) : null,
    cancellationReason: row.cancellation_reason ? String(row.cancellation_reason) : null,
    receivedAt: String(row.received_at),
    retentionEligibleAt: String(row.retention_eligible_at),
    deliveredAt: row.delivered_at ? String(row.delivered_at) : null,
    items,
    holds,
  };
}

export async function submitCheckoutHandler(c: Context<{ Bindings: Env }>) {
  const ip = c.req.header('CF-Connecting-IP') || 'local';
  if (!checkRateLimit(`checkout:${ip}`, 30, 60_000)) {
    return c.json({ error: 'Too many checkout requests. Please wait briefly and try again.' }, 429);
  }

  const body = (await c.req.json().catch(() => null)) as CheckoutPayload | null;
  if (!body) {
    return c.json({ error: 'Invalid checkout request body.' }, 400);
  }

  const idempotencyKey = (c.req.header('Idempotency-Key') || body.idempotencyKey || '').trim();
  if (!idempotencyKey || idempotencyKey.length < 8) {
    return c.json({ error: 'Valid idempotency key is required.' }, 400);
  }

  // Idempotency replay guard: return existing confirmed order without recreating or double-deducting stock
  const existingByIdemp = await c.env.DB.prepare(
    `SELECT id FROM orders WHERE idempotency_key = ?`
  )
    .bind(idempotencyKey)
    .first<{ id: string }>();
  if (existingByIdemp) {
    const existingOrder = await loadOrderRecordById(c.env, existingByIdemp.id);
    if (existingOrder) {
      return c.json({ order: existingOrder, idempotentReplay: true });
    }
  }

  const firstName = (body.firstName || '').trim();
  const lastName = (body.lastName || '').trim();
  const phoneRaw = (body.phone || '').trim();
  const phoneNorm = normalizePhone(phoneRaw);
  const addressLine1 = (body.addressLine1 || '').trim();
  const city = (body.city || '').trim();
  const province = (body.province || '').trim();

  if (!firstName || !lastName || phoneNorm.length < 9 || !addressLine1 || !city || !province) {
    return c.json({ error: 'Please complete all required customer and delivery fields.' }, 400);
  }

  const returnsFlag = await c.env.DB.prepare(
    `SELECT enabled FROM feature_flags WHERE key = 'returnsWorkflowEnabled'`
  ).first<{ enabled: number }>();
  const returnsWorkflowEnabled = Number(returnsFlag?.enabled ?? 0) === 1;
  if (!returnsWorkflowEnabled && !body.acceptedNoReturnsPolicy) {
    return c.json({ error: 'You must accept the Returns & Exchange Policy before placing an order.' }, 400);
  }

  if (!Array.isArray(body.items) || body.items.length === 0) {
    return c.json({ error: 'Your cart is empty.' }, 400);
  }

  // Merge duplicate variant entries safely
  const qtyByVariant = new Map<string, number>();
  for (const line of body.items) {
    const qty = Math.floor(Number(line.quantity));
    if (!line.variantId || !Number.isFinite(qty) || qty <= 0) {
      return c.json({ error: 'Invalid cart item quantity.' }, 400);
    }
    qtyByVariant.set(line.variantId, (qtyByVariant.get(line.variantId) ?? 0) + qty);
  }

  // Load payment method configuration
  const pm = await c.env.DB.prepare(`SELECT * FROM payment_methods WHERE method = ? AND enabled = 1`)
    .bind(body.paymentMethod)
    .first<Record<string, unknown>>();
  if (!pm) {
    return c.json({ error: 'Selected payment method is not enabled.' }, 400);
  }
  const requiresProof = Number(pm.requires_proof) === 1;
  const txRef = (body.transactionReference || '').trim() || null;
  const proofMediaId = body.paymentProofMediaId || null;
  if (requiresProof && !txRef && !proofMediaId) {
    return c.json(
      { error: 'Transaction reference or payment screenshot is required for manual digital payments.' },
      400
    );
  }
  if (proofMediaId) {
    const proofExists = await c.env.DB.prepare('SELECT id FROM media_assets WHERE id = ?')
      .bind(proofMediaId)
      .first<{ id: string }>();
    if (!proofExists) {
      return c.json({ error: 'Uploaded payment proof reference was not found.' }, 400);
    }
  }

  // Validate products & variants server-side
  let subtotalPaisa = 0;
  let estimatedCostPaisa = 0;
  let totalUnits = 0;
  const resolvedLines: Array<{
    productId: string;
    variantId: string;
    productName: string;
    variantSize: string;
    variantColor: string | null;
    sku: string;
    unitPricePaisa: number;
    unitCostPaisa: number;
    quantity: number;
    lineTotalPaisa: number;
    imageUrl: string;
  }> = [];

  for (const [variantId, quantity] of qtyByVariant.entries()) {
    const vRow = await c.env.DB.prepare(
      `SELECT pv.*, p.name AS product_name, p.price_paisa, p.sale_price_paisa, p.cost_paisa, p.status AS product_status,
              (SELECT ma.url FROM product_images pi JOIN media_assets ma ON ma.id = pi.media_asset_id WHERE pi.product_id = p.id ORDER BY pi.sort_order ASC LIMIT 1) AS primary_image_url
       FROM product_variants pv
       JOIN products p ON p.id = pv.product_id
       WHERE pv.id = ?`
    )
      .bind(variantId)
      .first<Record<string, unknown>>();

    if (!vRow || Number(vRow.is_active) !== 1 || String(vRow.product_status) !== 'published') {
      return c.json({ error: 'One or more items in your cart are no longer available.' }, 400);
    }
    if (Number(vRow.stock) < quantity) {
      return c.json(
        {
          error: `Insufficient stock for ${String(vRow.product_name)} (${String(vRow.size)}). Available: ${Number(vRow.stock)}. Stock was not deducted.`,
        },
        409
      );
    }

    const unitPricePaisa = effectiveUnitPricePaisa(
      Number(vRow.price_paisa),
      vRow.sale_price_paisa !== null ? Number(vRow.sale_price_paisa) : null
    );
    const unitCostPaisa = vRow.cost_paisa !== null ? Number(vRow.cost_paisa) : 0;
    const lineTotalPaisa = unitPricePaisa * quantity;
    subtotalPaisa += lineTotalPaisa;
    estimatedCostPaisa += unitCostPaisa * quantity;
    totalUnits += quantity;

    resolvedLines.push({
      productId: String(vRow.product_id),
      variantId,
      productName: String(vRow.product_name),
      variantSize: String(vRow.size),
      variantColor: vRow.color ? String(vRow.color) : null,
      sku: String(vRow.sku),
      unitPricePaisa,
      unitCostPaisa,
      quantity,
      lineTotalPaisa,
      imageUrl: vRow.primary_image_url ? String(vRow.primary_image_url) : '',
    });
  }

  // Shipping zone rate lookup
  const { results: zones } = await c.env.DB.prepare(
    'SELECT * FROM shipping_zones WHERE is_active = 1'
  ).all<Record<string, unknown>>();
  const cityLower = city.toLowerCase();
  const matchedZone =
    zones.find((z) => z.city_match && cityLower.includes(String(z.city_match).toLowerCase())) ??
    zones.find((z) => Number(z.is_default) === 1) ??
    zones[0];
  const baseDeliveryPaisa = matchedZone ? Number(matchedZone.rate_paisa) : 25000;

  // Server-side coupon calculation
  let couponCode: string | null = null;
  let couponId: string | null = null;
  let discountType: 'percentage' | 'fixed' | 'free_shipping' | null = null;
  let discountValue = 0;
  let minSpendPaisa = 0;

  if (body.couponCode && body.couponCode.trim()) {
    const cRow = await c.env.DB.prepare('SELECT * FROM coupons WHERE UPPER(code) = ?')
      .bind(body.couponCode.trim().toUpperCase())
      .first<Record<string, unknown>>();
    if (
      cRow &&
      Number(cRow.is_active) === 1 &&
      (!cRow.expires_at || Date.parse(String(cRow.expires_at)) > Date.now()) &&
      (cRow.max_uses === null || Number(cRow.used_count) < Number(cRow.max_uses))
    ) {
      couponId = String(cRow.id);
      couponCode = String(cRow.code);
      discountType = String(cRow.discount_type) as 'percentage' | 'fixed' | 'free_shipping';
      discountValue = Number(cRow.discount_value);
      minSpendPaisa = Number(cRow.min_spend_paisa ?? 0);
    } else {
      return c.json({ error: 'The applied coupon code is invalid or expired.' }, 400);
    }
  }

  const totals = calculateOrderTotals({
    subtotalPaisa,
    deliveryPaisa: baseDeliveryPaisa,
    discountType,
    discountValue,
    minSpendPaisa,
  });

  // Duplicate order warning detection (non-blocking — permits genuine family/repeat purchases)
  const twentyFourHoursAgo = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const recentSimilar = await c.env.DB.prepare(
    `SELECT order_number FROM orders
     WHERE received_at >= ?
       AND (phone = ? OR (LOWER(address_line1) = LOWER(?) AND LOWER(city) = LOWER(?)))
     LIMIT 3`
  )
    .bind(twentyFourHoursAgo, phoneNorm, addressLine1, city)
    .all<{ order_number: string }>();

  const duplicateWarning =
    recentSimilar.results.length > 0
      ? `Similar order(s) placed in last 24h (${recentSimilar.results.map((r) => r.order_number).join(', ')}). Review before dispatch.`
      : null;

  // Order numbers + strict 30-day retention anchored to receivedAt
  const now = nowUtcIso();
  const retentionDays = Math.max(1, Number(c.env.RETENTION_DAYS || DEFAULT_RETENTION_DAYS));
  const retentionEligibleAt = computeOrderRetentionEligibleAt(now, retentionDays);
  const orderId = `ord-${randomHex(8)}`;
  const orderNumber = `ETH-${Math.floor(1000 + (Date.now() % 9000))}-${randomHex(2).toUpperCase()}`;

  const notesFlag = await c.env.DB.prepare(
    `SELECT enabled FROM feature_flags WHERE key = 'orderNotesEnabled'`
  ).first<{ enabled: number }>();
  const orderNotes = Number(notesFlag?.enabled ?? 1) === 1 ? (body.orderNotes || '').trim() || null : null;

  const paymentStatus = body.paymentMethod === 'COD' ? 'Unpaid' : 'Pending Verification';

  // Upsert customer record keyed by normalized phone (retention-bound with orders)
  const existingCustomer = await c.env.DB.prepare('SELECT id FROM customers WHERE phone = ?')
    .bind(phoneNorm)
    .first<{ id: string }>();
  const customerId = existingCustomer?.id || `cust-${randomHex(8)}`;

  const statements: D1PreparedStatement[] = [];

  if (existingCustomer) {
    statements.push(
      c.env.DB.prepare(
        `UPDATE customers SET first_name = ?, last_name = ?, email = COALESCE(?, email), latest_city = ?, latest_province = ?, updated_at = ? WHERE id = ?`
      ).bind(firstName, lastName, body.email?.trim() || null, city, province, now, customerId)
    );
  } else {
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO customers (id, phone, first_name, last_name, email, latest_city, latest_province, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(customerId, phoneNorm, firstName, lastName, body.email?.trim() || null, city, province, now, now)
    );
  }

  // Atomic stock deduction guarded by CHECK (stock >= 0) + is_active = 1
  for (const line of resolvedLines) {
    statements.push(
      c.env.DB.prepare(
        `UPDATE product_variants
         SET stock = stock - ?, sold_count = sold_count + ?
         WHERE id = ? AND is_active = 1 AND stock >= ?`
      ).bind(line.quantity, line.quantity, line.variantId, line.quantity)
    );
  }

  statements.push(
    c.env.DB.prepare(
      `INSERT INTO orders (
        id, order_number, idempotency_key, customer_id,
        first_name, last_name, phone, email,
        address_line1, address_line2, city, province, postal_code, country, order_notes,
        fulfilment_status, payment_method, payment_status,
        transaction_reference, payment_proof_media_id,
        subtotal_paisa, discount_paisa, delivery_paisa, total_paisa,
        coupon_code, policy_version_accepted, duplicate_warning,
        received_at, retention_eligible_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pakistan', ?, 'Confirmed', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      orderId,
      orderNumber,
      idempotencyKey,
      customerId,
      firstName,
      lastName,
      phoneNorm,
      body.email?.trim() || null,
      addressLine1,
      body.addressLine2?.trim() || null,
      city,
      province,
      body.postalCode?.trim() || null,
      orderNotes,
      body.paymentMethod,
      paymentStatus,
      txRef,
      proofMediaId,
      totals.subtotalPaisa,
      totals.discountPaisa,
      totals.deliveryPaisa,
      totals.totalPaisa,
      couponCode,
      returnsWorkflowEnabled ? '2026-v1-returns-enabled' : '2026-v1-no-returns',
      duplicateWarning,
      now,
      retentionEligibleAt
    )
  );

  for (const line of resolvedLines) {
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO order_items (
          id, order_id, product_id, variant_id, product_name, variant_size, variant_color, sku,
          unit_price_paisa, quantity, line_total_paisa, image_url
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        `oi-${randomHex(8)}`,
        orderId,
        line.productId,
        line.variantId,
        line.productName,
        line.variantSize,
        line.variantColor,
        line.sku,
        line.unitPricePaisa,
        line.quantity,
        line.lineTotalPaisa,
        line.imageUrl
      )
    );

    statements.push(
      c.env.DB.prepare(
        `INSERT INTO stock_movements (id, variant_id, product_id, delta, reason, actor, reference_id, created_at)
         VALUES (?, ?, ?, ?, 'order_checkout', 'customer_checkout', ?, ?)`
      ).bind(`sm-${randomHex(8)}`, line.variantId, line.productId, -line.quantity, orderId, now)
    );
  }

  if (couponId) {
    statements.push(
      c.env.DB.prepare(
        `UPDATE coupons SET used_count = used_count + 1 WHERE id = ? AND (max_uses IS NULL OR used_count < max_uses)`
      ).bind(couponId)
    );
  }

  // Update non-identifying daily & product aggregates atomically with order creation
  const dateKarachi = getKarachiDateKey(now);
  statements.push(
    c.env.DB.prepare(
      `INSERT INTO daily_aggregates (date_karachi, orders_count, units_sold, gross_revenue_paisa, verified_receipts_paisa, estimated_cost_paisa, cancelled_count, updated_at)
       VALUES (?, 1, ?, ?, 0, ?, 0, ?)
       ON CONFLICT(date_karachi) DO UPDATE SET
         orders_count = orders_count + 1,
         units_sold = units_sold + excluded.units_sold,
         gross_revenue_paisa = gross_revenue_paisa + excluded.gross_revenue_paisa,
         estimated_cost_paisa = estimated_cost_paisa + excluded.estimated_cost_paisa,
         updated_at = excluded.updated_at`
    ).bind(dateKarachi, totalUnits, totals.totalPaisa, estimatedCostPaisa, now)
  );

  for (const line of resolvedLines) {
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO product_aggregates (product_id, product_name, units_sold, gross_revenue_paisa, estimated_cost_paisa, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(product_id) DO UPDATE SET
           product_name = excluded.product_name,
           units_sold = units_sold + excluded.units_sold,
           gross_revenue_paisa = gross_revenue_paisa + excluded.gross_revenue_paisa,
           estimated_cost_paisa = estimated_cost_paisa + excluded.estimated_cost_paisa,
           updated_at = excluded.updated_at`
      ).bind(
        line.productId,
        line.productName,
        line.quantity,
        line.lineTotalPaisa,
        line.unitCostPaisa * line.quantity,
        now
      )
    );
  }

  let batchResults: D1Result<unknown>[];
  try {
    batchResults = await c.env.DB.batch(statements);
  } catch {
    return c.json(
      { error: 'Unable to complete order due to concurrent stock or database conflict. Stock was not deducted.' },
      409
    );
  }

  // Verify every conditional stock UPDATE (indices 1 .. resolvedLines.length) modified 1 row
  for (let i = 1; i <= resolvedLines.length; i++) {
    if ((batchResults[i]?.meta?.changes ?? 0) !== 1) {
      // Compensating rollback of the batch if an environment allowed 0-row update without throwing
      await c.env.DB.prepare('DELETE FROM orders WHERE id = ?').bind(orderId).run();
      return c.json(
        { error: 'One of the selected items sold out while you were checking out. Stock was not deducted.' },
        409
      );
    }
  }

  const created = await loadOrderRecordById(c.env, orderId);
  if (created) {
    scheduleBackgroundTask(c, sendNewOrderNtfy(c.env, created));
  }
  return c.json({ order: created }, 201);
}

export async function trackOrderHandler(c: Context<{ Bindings: Env }>) {
  const ip = c.req.header('CF-Connecting-IP') || 'local';
  if (!checkRateLimit(`track:${ip}`, 30, 60_000)) {
    return c.json({ error: 'Too many order lookup requests. Please wait a minute.' }, 429);
  }

  const body = (await c.req.json().catch(() => ({}))) as { orderNumber?: string; phone?: string };
  const orderNumber = (body.orderNumber || '').trim().toUpperCase();
  const phoneNorm = normalizePhone(body.phone || '');

  if (!orderNumber || phoneNorm.length < 9) {
    return c.json({ error: 'Enter both your Order Number and the Phone Number used at checkout.' }, 400);
  }

  const row = await c.env.DB.prepare(
    `SELECT id FROM orders WHERE UPPER(order_number) = ? AND phone = ?`
  )
    .bind(orderNumber, phoneNorm)
    .first<{ id: string }>();

  if (!row) {
    return c.json(
      { error: 'No matching retained order found. Check your details or note that orders are removed 30 days after receipt.' },
      404
    );
  }

  const order = await loadOrderRecordById(c.env, row.id);
  return c.json({ order });
}

export async function cancelOrderByCustomerHandler(c: Context<{ Bindings: Env }>) {
  const body = (await c.req.json().catch(() => ({}))) as {
    orderNumber?: string;
    phone?: string;
    reason?: string;
  };
  const orderNumber = (body.orderNumber || '').trim().toUpperCase();
  const phoneNorm = normalizePhone(body.phone || '');
  const reason = (body.reason || 'Customer requested cancellation before shipping').trim().slice(0, 240);

  if (!orderNumber || phoneNorm.length < 9) {
    return c.json({ error: 'Order number and checkout phone number are required.' }, 400);
  }

  const row = await c.env.DB.prepare(
    `SELECT id, fulfilment_status, received_at FROM orders WHERE UPPER(order_number) = ? AND phone = ?`
  )
    .bind(orderNumber, phoneNorm)
    .first<{ id: string; fulfilment_status: string; received_at: string }>();

  if (!row) {
    return c.json({ error: 'Order not found.' }, 404);
  }

  if (row.fulfilment_status !== 'Confirmed' && row.fulfilment_status !== 'Packed') {
    return c.json(
      { error: `Order cannot be cancelled once it is ${row.fulfilment_status}.` },
      400
    );
  }

  const { results: itemRows } = await c.env.DB.prepare(
    `SELECT product_id, variant_id, quantity FROM order_items WHERE order_id = ?`
  )
    .bind(row.id)
    .all<{ product_id: string | null; variant_id: string | null; quantity: number }>();

  const now = nowUtcIso();
  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE orders SET fulfilment_status = 'Cancelled', cancellation_reason = ? WHERE id = ? AND fulfilment_status IN ('Confirmed', 'Packed')`
    ).bind(reason, row.id),
    c.env.DB.prepare(
      `UPDATE daily_aggregates SET cancelled_count = cancelled_count + 1, updated_at = ? WHERE date_karachi = ?`
    ).bind(now, getKarachiDateKey(row.received_at)),
  ];

  for (const item of itemRows) {
    if (item.variant_id && item.product_id) {
      stmts.push(
        c.env.DB.prepare(
          `UPDATE product_variants SET stock = stock + ?, sold_count = MAX(0, sold_count - ?) WHERE id = ?`
        ).bind(item.quantity, item.quantity, item.variant_id)
      );
      stmts.push(
        c.env.DB.prepare(
          `INSERT INTO stock_movements (id, variant_id, product_id, delta, reason, actor, reference_id, created_at)
           VALUES (?, ?, ?, ?, 'customer_cancel', 'customer', ?, ?)`
        ).bind(`sm-${randomHex(8)}`, item.variant_id, item.product_id, item.quantity, row.id, now)
      );
    }
  }

  const cancelBatch = await c.env.DB.batch(stmts);
  const updated = await loadOrderRecordById(c.env, row.id);
  if (updated && (cancelBatch[0]?.meta?.changes ?? 0) === 1) {
    scheduleBackgroundTask(c, sendCustomerCancelNtfy(c.env, updated, reason));
  }
  return c.json({ order: updated });
}

export async function subscribeNewsletterHandler(c: Context<{ Bindings: Env }>) {
  const body = (await c.req.json().catch(() => ({}))) as { email?: string };
  const email = (body.email || '').trim().toLowerCase();
  if (!email || !email.includes('@') || email.length > 180) {
    return c.json({ error: 'Valid email address is required.' }, 400);
  }

  const now = nowUtcIso();
  await c.env.DB.prepare(
    `INSERT INTO newsletter_subscribers (id, email, status, subscribed_at, unsubscribed_at)
     VALUES (?, ?, 'subscribed', ?, NULL)
     ON CONFLICT(email) DO UPDATE SET status = 'subscribed', subscribed_at = excluded.subscribed_at, unsubscribed_at = NULL`
  )
    .bind(`sub-${randomHex(8)}`, email, now)
    .run();

  return c.json({ subscribed: true });
}

export async function unsubscribeNewsletterHandler(c: Context<{ Bindings: Env }>) {
  const body = (await c.req.json().catch(() => ({}))) as { email?: string };
  const email = (body.email || '').trim().toLowerCase();
  if (!email) {
    return c.json({ error: 'Email is required.' }, 400);
  }
  await c.env.DB.prepare(
    `UPDATE newsletter_subscribers SET status = 'unsubscribed', unsubscribed_at = ? WHERE email = ?`
  )
    .bind(nowUtcIso(), email)
    .run();
  return c.json({ unsubscribed: true });
}
