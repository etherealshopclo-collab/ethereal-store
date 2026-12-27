import type { Context } from 'hono';
import {
  calculateOrderTotals,
  computeOrderRetentionEligibleAt,
  DEFAULT_RETENTION_DAYS,
  effectiveUnitPricePaisa,
  getKarachiDateKey,
  matchShippingZoneForCity,
  normalizePakistanProvince,
  nowUtcIso,
  validateCity,
  validateEmail,
  validatePakistaniPhone,
  validatePersonName,
  validatePostalCode,
  validateStreetAddress,
  validateTransactionRef,
  type CheckoutPayload,
  type OrderHold,
  type OrderItem,
  type OrderRecord,
  type ShippingZone,
  type TrackedOrderRecord,
} from '@ethereal/shared';
import type { Env } from '../types.js';
import { readStoredOrderLimits } from './catalog.js';
import {
  checkPersistentRateLimit,
  detectImageMimeFromMagicBytes,
  normalizePhone,
  parseImageDimensions,
  randomHex,
  sha256Hex,
} from './utils.js';
import { putPrivateObject } from './b2-s3.js';
import { scheduleBackgroundTask, sendCustomerCancelNtfy, sendNewOrderNtfy } from './ntfy.js';

const MIN_FORM_SUBMIT_MS = 800;
const MIN_PROOF_DIMENSION_PX = 120;
const MAX_PROOF_DIMENSION_PX = 8000;

function getClientIp(c: Context<{ Bindings: Env }>): string {
  const cfIp = c.req.header('CF-Connecting-IP')?.trim();
  if (cfIp) return cfIp;
  const xff = c.req.header('X-Forwarded-For')?.split(',')[0]?.trim();
  if (xff) return xff;
  return 'local';
}

async function isBlockedByAbuseList(
  db: D1Database,
  phoneNorm: string,
  ip: string
): Promise<boolean> {
  try {
    const row = await db
      .prepare(
        `SELECT id FROM abuse_blocklist
         WHERE (type = 'phone' AND value = ?) OR (type = 'ip' AND value = ?)
         LIMIT 1`
      )
      .bind(phoneNorm, ip)
      .first<{ id: string }>();
    return Boolean(row);
  } catch {
    // Graceful when migration 0003 is not yet applied
    return false;
  }
}

async function verifyTurnstileToken(
  secret: string,
  token: string,
  ip: string
): Promise<boolean> {
  if (!token || token.length < 10) return false;
  try {
    const form = new URLSearchParams();
    form.set('secret', secret);
    form.set('response', token);
    if (ip && ip !== 'local') form.set('remoteip', ip);
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { success?: boolean };
    return Boolean(data.success);
  } catch {
    return false;
  }
}

export async function validateCouponHandler(c: Context<{ Bindings: Env }>) {
  const ip = getClientIp(c);
  if (!(await checkPersistentRateLimit(c.env.DB, `coupon:${ip}`, 15, 600))) {
    return c.json({ valid: false, error: 'Too many coupon checks. Please wait a few minutes.' }, 429);
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    code?: string;
    subtotalPaisa?: number;
  };
  const code = (body.code || '').trim().toUpperCase();
  const subtotalNum = Number(body.subtotalPaisa ?? 0);
  const subtotalPaisa = Number.isFinite(subtotalNum) ? Math.max(0, Math.round(subtotalNum)) : 0;

  if (!code || code.length > 40) {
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
  const ip = getClientIp(c);
  if (!(await checkPersistentRateLimit(c.env.DB, `proof:${ip}`, 5, 600))) {
    return c.json({ error: 'Too many proof uploads. Please wait 10 minutes before trying again.' }, 429);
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

  const dims = parseImageDimensions(buffer, detectedMime);
  if (!dims) {
    return c.json({ error: 'Unable to verify payment screenshot dimensions. Upload a valid PNG, JPEG, or WebP.' }, 400);
  }
  if (dims.width < MIN_PROOF_DIMENSION_PX || dims.height < MIN_PROOF_DIMENSION_PX) {
    return c.json(
      { error: `Payment screenshot is too small (minimum ${MIN_PROOF_DIMENSION_PX}×${MIN_PROOF_DIMENSION_PX} px).` },
      400
    );
  }
  if (dims.width > MAX_PROOF_DIMENSION_PX || dims.height > MAX_PROOF_DIMENSION_PX) {
    return c.json(
      { error: `Payment screenshot dimensions exceed maximum (${MAX_PROOF_DIMENSION_PX}×${MAX_PROOF_DIMENSION_PX} px).` },
      400
    );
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
     VALUES (?, ?, ?, 'b2_private', ?, ?, ?, ?, ?, ?, 'Order payment proof', 'center center', 'contain', ?)`
  )
    .bind(id, key, key, adminReadUrl, detectedMime, buffer.byteLength, dims.width, dims.height, hash, now)
    .run();

  return c.json({ mediaAssetId: id, sizeBytes: buffer.byteLength, width: dims.width, height: dims.height });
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

function toTrackedOrderRecord(order: OrderRecord): TrackedOrderRecord {
  const lastInitial = order.lastName ? `${order.lastName.trim().charAt(0).toUpperCase()}.` : '';
  return {
    orderNumber: order.orderNumber,
    customerLabel: `${order.firstName.trim()}${lastInitial ? ` ${lastInitial}` : ''}`,
    city: order.city,
    province: order.province,
    fulfilmentStatus: order.fulfilmentStatus,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    subtotalPaisa: order.subtotalPaisa,
    discountPaisa: order.discountPaisa,
    deliveryPaisa: order.deliveryPaisa,
    totalPaisa: order.totalPaisa,
    courierName: order.courierName,
    trackingNumber: order.trackingNumber,
    cancellationReason: order.cancellationReason,
    receivedAt: order.receivedAt,
    retentionEligibleAt: order.retentionEligibleAt,
    deliveredAt: order.deliveredAt,
    items: order.items.map((item) => ({
      id: item.id,
      productName: item.productName,
      variantSize: item.variantSize,
      variantColor: item.variantColor,
      quantity: item.quantity,
      lineTotalPaisa: item.lineTotalPaisa,
    })),
  };
}

export async function submitCheckoutHandler(c: Context<{ Bindings: Env }>) {
  const ip = getClientIp(c);

  const body = (await c.req.json().catch(() => null)) as CheckoutPayload | null;
  if (!body) {
    return c.json({ error: 'Invalid checkout request body.' }, 400);
  }

  // Bot protection: non-autofilled honeypot field
  if (typeof body.hpContact === 'string' && body.hpContact.trim().length > 0) {
    return c.json({ error: 'Unable to process checkout submission.' }, 400);
  }

  // Bot protection: form-load-to-submit timing guard (only when client supplies timestamp)
  if (body.formStartedAt !== undefined) {
    const startedAt = Number(body.formStartedAt);
    if (Number.isFinite(startedAt) && Date.now() - startedAt < MIN_FORM_SUBMIT_MS) {
      return c.json({ error: 'Please take a moment to review your details before placing the order.' }, 400);
    }
  }

  const idempotencyKey = (c.req.header('Idempotency-Key') || body.idempotencyKey || '').trim();
  if (!idempotencyKey || idempotencyKey.length < 8 || idempotencyKey.length > 128) {
    return c.json({ error: 'Valid idempotency key (8–128 characters) is required.' }, 400);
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

  // Strict Pakistan-specific & general field validation (runs BEFORE rate limiting so typos never burn quota)
  const firstCheck = validatePersonName(body.firstName || '', 'First name');
  if (!firstCheck.ok) return c.json({ error: firstCheck.error }, 400);

  const lastCheck = validatePersonName(body.lastName || '', 'Last name');
  if (!lastCheck.ok) return c.json({ error: lastCheck.error }, 400);

  const phoneCheck = validatePakistaniPhone(body.phone || '');
  if (!phoneCheck.ok || !phoneCheck.normalized) return c.json({ error: phoneCheck.error }, 400);
  const phoneNorm = phoneCheck.normalized;

  const emailCheck = validateEmail(body.email, false);
  if (!emailCheck.ok) return c.json({ error: emailCheck.error }, 400);

  const addrCheck = validateStreetAddress(body.addressLine1 || '');
  if (!addrCheck.ok) return c.json({ error: addrCheck.error }, 400);

  const addressLine2 = (body.addressLine2 || '').trim();
  if (addressLine2.length > 160 || /[<>]/.test(addressLine2)) {
    return c.json({ error: 'Address line 2 must be 160 characters or fewer and contain valid characters.' }, 400);
  }

  const cityCheck = validateCity(body.city || '');
  if (!cityCheck.ok) return c.json({ error: cityCheck.error }, 400);

  const normalizedProvince = normalizePakistanProvince(body.province || '');
  if (!normalizedProvince) {
    return c.json({ error: 'Please select a valid Pakistani province or territory.' }, 400);
  }

  const postalCheck = validatePostalCode(body.postalCode);
  if (!postalCheck.ok) return c.json({ error: postalCheck.error }, 400);

  const txRefCheck = validateTransactionRef(body.transactionReference);
  if (!txRefCheck.ok) return c.json({ error: txRefCheck.error }, 400);

  const firstName = firstCheck.normalized!;
  const lastName = lastCheck.normalized!;
  const addressLine1 = addrCheck.normalized!;
  const city = cityCheck.normalized!;
  const province = normalizedProvince;
  const emailVal = emailCheck.normalized || null;
  const postalVal = postalCheck.normalized || null;
  const txRef = txRefCheck.normalized || null;

  const returnsFlag = await c.env.DB.prepare(
    `SELECT enabled FROM feature_flags WHERE key = 'returnsWorkflowEnabled'`
  ).first<{ enabled: number }>();
  const returnsWorkflowEnabled = Number(returnsFlag?.enabled ?? 0) === 1;
  if (!returnsWorkflowEnabled && !body.acceptedNoReturnsPolicy) {
    return c.json({ error: 'You must accept the Returns & Exchange Policy before placing an order.' }, 400);
  }

  const orderLimits = await readStoredOrderLimits(c.env);

  if (!Array.isArray(body.items) || body.items.length === 0) {
    return c.json({ error: 'Your cart is empty.' }, 400);
  }

  // Merge duplicate variant entries safely & reject floats/negatives/over-limit quantities
  const qtyByVariant = new Map<string, number>();
  let requestedTotalUnits = 0;
  for (const line of body.items) {
    const rawQty = Number(line.quantity);
    if (!line.variantId || !Number.isFinite(rawQty) || !Number.isInteger(rawQty) || rawQty <= 0) {
      return c.json({ error: 'Cart item quantities must be positive whole numbers.' }, 400);
    }
    const nextVariantQty = (qtyByVariant.get(line.variantId) ?? 0) + rawQty;
    if (nextVariantQty > orderLimits.maxQtyPerVariant) {
      return c.json(
        {
          error: `Maximum ${orderLimits.maxQtyPerVariant} pieces allowed per size/variant. For bulk orders, please contact us on Instagram.`,
        },
        400
      );
    }
    qtyByVariant.set(line.variantId, nextVariantQty);
    requestedTotalUnits += rawQty;
    if (requestedTotalUnits > orderLimits.maxTotalUnitsPerOrder) {
      return c.json(
        {
          error: `Maximum ${orderLimits.maxTotalUnitsPerOrder} total pieces allowed per order. For wholesale inquiries, please contact us directly.`,
        },
        400
      );
    }
  }

  // Persistent rate limits (applied AFTER basic field/policy/items validation)
  // IP limit is CGNAT-friendly (15 / 10 min); per-phone limit stays strict (5 / 10 min)
  if (!(await checkPersistentRateLimit(c.env.DB, `checkout:ip:${ip}`, 15, 600))) {
    return c.json({ error: 'Too many checkout requests. Please wait a few minutes and try again.' }, 429);
  }
  if (!(await checkPersistentRateLimit(c.env.DB, `checkout:phone:${phoneNorm}`, 5, 600))) {
    return c.json({ error: 'Too many orders submitted from this phone number. Please wait before trying again.' }, 429);
  }

  // Abuse blocklist check (phone or IP) — polite generic message
  if (await isBlockedByAbuseList(c.env.DB, phoneNorm, ip)) {
    return c.json(
      { error: 'We are unable to accept online orders from your details right now. Please contact support.' },
      403
    );
  }

  // Optional Cloudflare Turnstile verification (only when enabled, site key configured, AND secret env var set)
  if (
    orderLimits.turnstileEnabled === true &&
    orderLimits.turnstileSiteKey.trim().length > 0 &&
    Boolean(c.env.TURNSTILE_SECRET_KEY)
  ) {
    const ok = await verifyTurnstileToken(c.env.TURNSTILE_SECRET_KEY!, body.turnstileToken || '', ip);
    if (!ok) {
      return c.json({ error: 'Security verification failed. Please retry the human check.' }, 400);
    }
  }

  // Repeat-order cooldown check strictly scoped to normalized phone (avoids Pakistani carrier CGNAT false positives)
  if (orderLimits.repeatOrderCooldownMinutes > 0) {
    const cooldownCutoff = new Date(Date.now() - orderLimits.repeatOrderCooldownMinutes * 60_000).toISOString();
    const recentPhoneOrder = await c.env.DB.prepare(
      `SELECT received_at FROM orders
       WHERE phone = ? AND idempotency_key != ? AND received_at >= ?
       ORDER BY received_at DESC LIMIT 1`
    )
      .bind(phoneNorm, idempotencyKey, cooldownCutoff)
      .first<{ received_at: string }>();
    if (recentPhoneOrder) {
      return c.json(
        {
          error: `An order was recently placed with this phone number. Please wait ${orderLimits.repeatOrderCooldownMinutes} minutes before placing another order.`,
        },
        429
      );
    }
  }

  // Load payment method configuration
  const pm = await c.env.DB.prepare(`SELECT * FROM payment_methods WHERE method = ? AND enabled = 1`)
    .bind(body.paymentMethod)
    .first<Record<string, unknown>>();
  if (!pm) {
    return c.json({ error: 'Selected payment method is not enabled.' }, 400);
  }
  const requiresProof = Number(pm.requires_proof) === 1;
  const proofMediaId = (body.paymentProofMediaId || '').trim() || null;
  if (requiresProof && !proofMediaId) {
    return c.json(
      { error: 'A payment screenshot upload is required for manual digital payments.' },
      400
    );
  }
  if (proofMediaId) {
    const proofAsset = await c.env.DB.prepare(
      `SELECT id, COALESCE(storage_key, r2_key) AS storage_key FROM media_assets WHERE id = ?`
    )
      .bind(proofMediaId)
      .first<{ id: string; storage_key: string }>();
    if (!proofAsset || !proofAsset.storage_key.startsWith('proofs/')) {
      return c.json({ error: 'Uploaded payment proof reference is invalid.' }, 400);
    }
    const alreadyUsed = await c.env.DB.prepare(
      `SELECT id FROM orders WHERE payment_proof_media_id = ? LIMIT 1`
    )
      .bind(proofMediaId)
      .first<{ id: string }>();
    if (alreadyUsed) {
      return c.json({ error: 'This payment screenshot has already been used for another order.' }, 400);
    }
  }

  // Pending COD order limit per phone
  if (body.paymentMethod === 'COD') {
    const pendingCod = await c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM orders
       WHERE phone = ? AND payment_method = 'COD' AND fulfilment_status IN ('Confirmed', 'Packed')`
    )
      .bind(phoneNorm)
      .first<{ cnt: number }>();
    if (Number(pendingCod?.cnt ?? 0) >= orderLimits.maxPendingCodOrdersPerPhone) {
      return c.json(
        {
          error: `You already have ${orderLimits.maxPendingCodOrdersPerPhone} active unfulfilled Cash on Delivery orders. Please wait for dispatch or pay via JazzCash / Easypaisa / Bank Transfer.`,
        },
        400
      );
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

  // Shipping zone rate lookup (exact city / comma-separated token matching — prevents "not karachi" spoofing)
  const { results: zoneRows } = await c.env.DB.prepare(
    'SELECT * FROM shipping_zones WHERE is_active = 1'
  ).all<Record<string, unknown>>();
  const mappedZones: ShippingZone[] = zoneRows.map((z) => ({
    id: String(z.id),
    name: String(z.name),
    cityMatch: z.city_match ? String(z.city_match) : null,
    ratePaisa: Number(z.rate_paisa),
    estimatedDaysMin: Number(z.estimated_days_min),
    estimatedDaysMax: Number(z.estimated_days_max),
    estimateDisclaimer: String(z.estimate_disclaimer ?? ''),
    isDefault: Number(z.is_default) === 1,
    isActive: Number(z.is_active) === 1,
  }));
  const matchedZone = matchShippingZoneForCity(mappedZones, city);
  const baseDeliveryPaisa = matchedZone ? matchedZone.ratePaisa : 25000;

  // Server-side coupon validation (including minSpendPaisa & per-phone limit)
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
      !cRow ||
      Number(cRow.is_active) !== 1 ||
      (cRow.expires_at && Date.parse(String(cRow.expires_at)) <= Date.now()) ||
      (cRow.max_uses !== null && Number(cRow.used_count) >= Number(cRow.max_uses))
    ) {
      return c.json({ error: 'The applied coupon code is invalid, expired, or fully redeemed.' }, 400);
    }

    minSpendPaisa = Number(cRow.min_spend_paisa ?? 0);
    if (subtotalPaisa < minSpendPaisa) {
      return c.json(
        { error: `Coupon ${String(cRow.code)} requires a minimum subtotal of Rs. ${Math.round(minSpendPaisa / 100)}.` },
        400
      );
    }

    // Per-phone coupon limit (reads additive coupon_limits table; defaults to 1 per phone)
    let perCustomerLimit = 1;
    try {
      const limitRow = await c.env.DB.prepare(
        `SELECT per_customer_limit FROM coupon_limits WHERE coupon_id = ?`
      )
        .bind(String(cRow.id))
        .first<{ per_customer_limit: number }>();
      if (limitRow && Number(limitRow.per_customer_limit) >= 1) {
        perCustomerLimit = Number(limitRow.per_customer_limit);
      }
    } catch {
      // Fallback to default 1 if migration 0003 not yet applied
    }

    const phoneUsesRow = await c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM orders
       WHERE UPPER(coupon_code) = ? AND phone = ? AND fulfilment_status != 'Cancelled'`
    )
      .bind(String(cRow.code).toUpperCase(), phoneNorm)
      .first<{ cnt: number }>();
    if (Number(phoneUsesRow?.cnt ?? 0) >= perCustomerLimit) {
      return c.json(
        { error: `Coupon ${String(cRow.code)} has already reached the usage limit for your phone number.` },
        400
      );
    }

    couponId = String(cRow.id);
    couponCode = String(cRow.code);
    discountType = String(cRow.discount_type) as 'percentage' | 'fixed' | 'free_shipping';
    discountValue = Number(cRow.discount_value);
  }

  const totals = calculateOrderTotals({
    subtotalPaisa,
    deliveryPaisa: baseDeliveryPaisa,
    discountType,
    discountValue,
    minSpendPaisa,
  });

  // Enforce maximum COD order value cap
  if (
    body.paymentMethod === 'COD' &&
    orderLimits.maxCodOrderPaisa > 0 &&
    totals.totalPaisa > orderLimits.maxCodOrderPaisa
  ) {
    return c.json(
      {
        error: `Cash on Delivery is capped at Rs. ${Math.round(orderLimits.maxCodOrderPaisa / 100).toLocaleString('en-PK')}. Please pay via JazzCash, Easypaisa, or Bank Transfer for larger orders.`,
      },
      400
    );
  }

  // Reserve coupon atomically FIRST so concurrent requests can never exceed max_uses
  let couponReserved = false;
  if (couponId) {
    const reserveCouponRes = await c.env.DB.prepare(
      `UPDATE coupons SET used_count = used_count + 1 WHERE id = ? AND (max_uses IS NULL OR used_count < max_uses)`
    )
      .bind(couponId)
      .run();
    if ((reserveCouponRes.meta?.changes ?? 0) !== 1) {
      return c.json({ error: 'This coupon has reached its usage limit.' }, 409);
    }
    couponReserved = true;
  }

  const releaseCoupon = async () => {
    if (!couponReserved || !couponId) return;
    await c.env.DB.prepare(`UPDATE coupons SET used_count = MAX(0, used_count - 1) WHERE id = ?`)
      .bind(couponId)
      .run()
      .catch(() => {});
    couponReserved = false;
  };

  // Duplicate order warning detection (non-blocking audit flag for Admin review)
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
  const rawNotes = (body.orderNotes || '').trim();
  if (rawNotes.length > 400 || /[<>]/.test(rawNotes)) {
    await releaseCoupon();
    return c.json({ error: 'Order notes must be 400 characters or fewer and contain valid characters.' }, 400);
  }
  const orderNotes = Number(notesFlag?.enabled ?? 1) === 1 ? rawNotes || null : null;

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
      ).bind(firstName, lastName, emailVal, city, province, now, customerId)
    );
  } else {
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO customers (id, phone, first_name, last_name, email, latest_city, latest_province, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(customerId, phoneNorm, firstName, lastName, emailVal, city, province, now, now)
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
      emailVal,
      addressLine1,
      addressLine2 || null,
      city,
      province,
      postalVal,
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
    await releaseCoupon();
    return c.json(
      { error: 'Unable to complete order due to concurrent stock or database conflict. Stock was not deducted.' },
      409
    );
  }

  // Verify every conditional stock UPDATE (indices 1 .. resolvedLines.length) modified 1 row
  let stockConflict = false;
  for (let i = 1; i <= resolvedLines.length; i++) {
    if ((batchResults[i]?.meta?.changes ?? 0) !== 1) {
      stockConflict = true;
      break;
    }
  }
  if (stockConflict) {
    // Complete compensating rollback: delete order (+ cascaded order_items), remove stock_movements,
    // restore any stock rows that did update, roll back daily & product aggregates, and release coupon
    const rollbackStmts: D1PreparedStatement[] = [
      c.env.DB.prepare('DELETE FROM orders WHERE id = ?').bind(orderId),
      c.env.DB.prepare('DELETE FROM stock_movements WHERE reference_id = ?').bind(orderId),
      c.env.DB.prepare(
        `UPDATE daily_aggregates
         SET orders_count = MAX(0, orders_count - 1),
             units_sold = MAX(0, units_sold - ?),
             gross_revenue_paisa = MAX(0, gross_revenue_paisa - ?),
             estimated_cost_paisa = MAX(0, estimated_cost_paisa - ?),
             updated_at = ?
         WHERE date_karachi = ?`
      ).bind(totalUnits, totals.totalPaisa, estimatedCostPaisa, now, dateKarachi),
    ];
    for (let i = 0; i < resolvedLines.length; i++) {
      const line = resolvedLines[i];
      if ((batchResults[i + 1]?.meta?.changes ?? 0) === 1) {
        rollbackStmts.push(
          c.env.DB.prepare(
            `UPDATE product_variants SET stock = stock + ?, sold_count = MAX(0, sold_count - ?) WHERE id = ?`
          ).bind(line.quantity, line.quantity, line.variantId)
        );
      }
      rollbackStmts.push(
        c.env.DB.prepare(
          `UPDATE product_aggregates
           SET units_sold = MAX(0, units_sold - ?),
               gross_revenue_paisa = MAX(0, gross_revenue_paisa - ?),
               estimated_cost_paisa = MAX(0, estimated_cost_paisa - ?),
               updated_at = ?
           WHERE product_id = ?`
        ).bind(line.quantity, line.lineTotalPaisa, line.unitCostPaisa * line.quantity, now, line.productId)
      );
    }
    await c.env.DB.batch(rollbackStmts).catch(() => {});
    await releaseCoupon();
    return c.json(
      { error: 'One of the selected items sold out while you were checking out. Stock was not deducted.' },
      409
    );
  }

  const created = await loadOrderRecordById(c.env, orderId);
  if (created) {
    scheduleBackgroundTask(c, sendNewOrderNtfy(c.env, created));
  }
  return c.json({ order: created }, 201);
}

export async function trackOrderHandler(c: Context<{ Bindings: Env }>) {
  const ip = getClientIp(c);
  if (!(await checkPersistentRateLimit(c.env.DB, `track:ip:${ip}`, 15, 600))) {
    return c.json({ error: 'Too many order lookup requests. Please wait a few minutes.' }, 429);
  }

  const body = (await c.req.json().catch(() => ({}))) as { orderNumber?: string; phone?: string };
  const orderNumber = (body.orderNumber || '').trim().toUpperCase();
  const phoneNorm = normalizePhone(body.phone || '');

  if (!orderNumber || !/^03[0-79]\d{8}$/.test(phoneNorm)) {
    return c.json({ error: 'Enter both your Order Number and the valid Pakistani phone number used at checkout.' }, 400);
  }

  if (!(await checkPersistentRateLimit(c.env.DB, `track:ord:${orderNumber}`, 10, 600))) {
    return c.json({ error: 'Too many lookups for this order number. Please wait a few minutes.' }, 429);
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
  if (!order) {
    return c.json({ error: 'No matching retained order found.' }, 404);
  }
  return c.json({ order: toTrackedOrderRecord(order) });
}

export async function cancelOrderByCustomerHandler(c: Context<{ Bindings: Env }>) {
  const ip = getClientIp(c);
  if (!(await checkPersistentRateLimit(c.env.DB, `cancel:ip:${ip}`, 6, 600))) {
    return c.json({ error: 'Too many cancellation requests. Please wait a few minutes.' }, 429);
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    orderNumber?: string;
    phone?: string;
    reason?: string;
  };
  const orderNumber = (body.orderNumber || '').trim().toUpperCase();
  const phoneNorm = normalizePhone(body.phone || '');
  const reason = (body.reason || 'Customer requested cancellation before shipping').trim().slice(0, 240);

  if (!orderNumber || !/^03[0-79]\d{8}$/.test(phoneNorm)) {
    return c.json({ error: 'Order number and valid checkout phone number are required.' }, 400);
  }

  const row = await c.env.DB.prepare(
    `SELECT id, fulfilment_status, received_at, total_paisa, payment_status FROM orders WHERE UPPER(order_number) = ? AND phone = ?`
  )
    .bind(orderNumber, phoneNorm)
    .first<{
      id: string;
      fulfilment_status: string;
      received_at: string;
      total_paisa: number;
      payment_status: string;
    }>();

  if (!row) {
    return c.json({ error: 'Order not found.' }, 404);
  }

  if (row.fulfilment_status !== 'Confirmed' && row.fulfilment_status !== 'Packed') {
    return c.json(
      { error: `Order cannot be cancelled once it is ${row.fulfilment_status}.` },
      400
    );
  }

  // Atomic standalone status transition FIRST — prevents double-restoring stock on concurrent cancels
  const transitionRes = await c.env.DB.prepare(
    `UPDATE orders SET fulfilment_status = 'Cancelled', cancellation_reason = ?
     WHERE id = ? AND fulfilment_status IN ('Confirmed', 'Packed')`
  )
    .bind(reason, row.id)
    .run();

  if ((transitionRes.meta?.changes ?? 0) !== 1) {
    return c.json({ error: 'Order is already cancelled or can no longer be cancelled.' }, 409);
  }

  const { results: itemRows } = await c.env.DB.prepare(
    `SELECT product_id, variant_id, quantity, line_total_paisa FROM order_items WHERE order_id = ?`
  )
    .bind(row.id)
    .all<{ product_id: string | null; variant_id: string | null; quantity: number; line_total_paisa: number }>();

  const productCostMap = new Map<string, number>();
  const distinctProductIds = Array.from(
    new Set(itemRows.map((i) => i.product_id).filter((id): id is string => Boolean(id)))
  );
  for (const pid of distinctProductIds) {
    const prod = await c.env.DB.prepare(`SELECT cost_paisa FROM products WHERE id = ?`)
      .bind(pid)
      .first<{ cost_paisa: number | null }>();
    productCostMap.set(pid, Math.max(0, Number(prod?.cost_paisa ?? 0)));
  }

  let totalUnits = 0;
  let estimatedCostPaisa = 0;
  const now = nowUtcIso();
  const restoreStmts: D1PreparedStatement[] = [];

  for (const item of itemRows) {
    totalUnits += item.quantity;
    const lineCost = item.product_id ? (productCostMap.get(item.product_id) ?? 0) * item.quantity : 0;
    estimatedCostPaisa += lineCost;

    if (item.variant_id && item.product_id) {
      restoreStmts.push(
        c.env.DB.prepare(
          `UPDATE product_variants SET stock = stock + ?, sold_count = MAX(0, sold_count - ?) WHERE id = ?`
        ).bind(item.quantity, item.quantity, item.variant_id)
      );
      restoreStmts.push(
        c.env.DB.prepare(
          `INSERT INTO stock_movements (id, variant_id, product_id, delta, reason, actor, reference_id, created_at)
           VALUES (?, ?, ?, ?, 'customer_cancel', 'customer', ?, ?)`
        ).bind(`sm-${randomHex(8)}`, item.variant_id, item.product_id, item.quantity, row.id, now)
      );
    }

    if (item.product_id) {
      restoreStmts.push(
        c.env.DB.prepare(
          `UPDATE product_aggregates
           SET units_sold = MAX(0, units_sold - ?),
               gross_revenue_paisa = MAX(0, gross_revenue_paisa - ?),
               estimated_cost_paisa = MAX(0, estimated_cost_paisa - ?),
               updated_at = ?
           WHERE product_id = ?`
        ).bind(item.quantity, item.line_total_paisa, lineCost, now, item.product_id)
      );
    }
  }

  restoreStmts.push(
    c.env.DB.prepare(
      `UPDATE daily_aggregates
       SET orders_count = MAX(0, orders_count - 1),
           units_sold = MAX(0, units_sold - ?),
           gross_revenue_paisa = MAX(0, gross_revenue_paisa - ?),
           verified_receipts_paisa = CASE WHEN ? = 'Verified' THEN MAX(0, verified_receipts_paisa - ?) ELSE verified_receipts_paisa END,
           estimated_cost_paisa = MAX(0, estimated_cost_paisa - ?),
           cancelled_count = cancelled_count + 1,
           updated_at = ?
       WHERE date_karachi = ?`
    ).bind(
      totalUnits,
      row.total_paisa,
      row.payment_status,
      row.total_paisa,
      estimatedCostPaisa,
      now,
      getKarachiDateKey(row.received_at)
    )
  );

  await c.env.DB.batch(restoreStmts);
  const updated = await loadOrderRecordById(c.env, row.id);
  if (updated) {
    scheduleBackgroundTask(c, sendCustomerCancelNtfy(c.env, updated, reason));
    return c.json({ order: toTrackedOrderRecord(updated) });
  }
  return c.json({ error: 'Order cancelled.' }, 200);
}

export async function subscribeNewsletterHandler(c: Context<{ Bindings: Env }>) {
  const ip = getClientIp(c);
  if (!(await checkPersistentRateLimit(c.env.DB, `newsletter:${ip}`, 5, 600))) {
    return c.json({ error: 'Too many signup requests. Please wait a few minutes.' }, 429);
  }

  const body = (await c.req.json().catch(() => ({}))) as { email?: string };
  const emailCheck = validateEmail(body.email, true);
  if (!emailCheck.ok || !emailCheck.normalized) {
    return c.json({ error: emailCheck.error || 'Valid email address is required.' }, 400);
  }

  const now = nowUtcIso();
  await c.env.DB.prepare(
    `INSERT INTO newsletter_subscribers (id, email, status, subscribed_at, unsubscribed_at)
     VALUES (?, ?, 'subscribed', ?, NULL)
     ON CONFLICT(email) DO UPDATE SET status = 'subscribed', subscribed_at = excluded.subscribed_at, unsubscribed_at = NULL`
  )
    .bind(`sub-${randomHex(8)}`, emailCheck.normalized, now)
    .run();

  return c.json({ subscribed: true });
}

export async function unsubscribeNewsletterHandler(c: Context<{ Bindings: Env }>) {
  const ip = getClientIp(c);
  if (!(await checkPersistentRateLimit(c.env.DB, `newsletter_unsub:${ip}`, 5, 600))) {
    return c.json({ error: 'Too many requests. Please wait a few minutes.' }, 429);
  }

  const body = (await c.req.json().catch(() => ({}))) as { email?: string };
  const emailCheck = validateEmail(body.email, true);
  if (!emailCheck.ok || !emailCheck.normalized) {
    return c.json({ error: emailCheck.error || 'Valid email address is required.' }, 400);
  }
  await c.env.DB.prepare(
    `UPDATE newsletter_subscribers SET status = 'unsubscribed', unsubscribed_at = ? WHERE email = ?`
  )
    .bind(nowUtcIso(), emailCheck.normalized)
    .run();
  return c.json({ unsubscribed: true });
}
