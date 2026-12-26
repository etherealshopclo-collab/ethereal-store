import {
  DEFAULT_ORDER_LIMITS,
  normalizeOrderLimits,
  type MediaAsset,
  type OrderLimitsSettings,
  type Product,
  type ProductImage,
  type ProductReview,
  type ProductVariant,
  type SiteBundle,
} from '@ethereal/shared';
import type { Env } from '../types.js';

function mapMediaRows(results: Array<Record<string, unknown>>, redactInternal: boolean): Record<string, MediaAsset> {
  const map: Record<string, MediaAsset> = {};
  for (const row of results) {
    const providerRaw = row.storage_provider ? String(row.storage_provider) : 'local';
    const storageProvider: MediaAsset['storageProvider'] =
      providerRaw === 'cloudinary' || providerRaw === 'b2_private' ? providerRaw : 'local';
    const asset: MediaAsset = {
      id: String(row.id),
      key: String(row.resolved_key),
      url: String(row.url),
      mimeType: String(row.mime_type),
      sizeBytes: redactInternal ? 0 : Number(row.size_bytes),
      width: Number(row.width),
      height: Number(row.height),
      sha256: redactInternal ? '' : String(row.sha256),
      altText: String(row.alt_text ?? ''),
      focalPoint: String(row.focal_point ?? 'center center'),
      objectFit: row.object_fit === 'contain' ? 'contain' : 'cover',
      mobileKey: row.mobile_r2_key ? String(row.mobile_r2_key) : null,
      mobileUrl: row.mobile_url ? String(row.mobile_url) : null,
      storageProvider,
      cloudinaryPublicId: redactInternal ? null : (row.cloudinary_public_id ? String(row.cloudinary_public_id) : null),
      createdAt: String(row.created_at),
      archivedAt: row.archived_at ? String(row.archived_at) : null,
    };
    if (redactInternal) {
      const publicCopy = { ...asset } as Record<string, unknown>;
      delete publicCopy.sha256;
      delete publicCopy.sizeBytes;
      delete publicCopy.cloudinaryPublicId;
      map[asset.id] = publicCopy as unknown as MediaAsset;
    } else {
      map[asset.id] = asset;
    }
  }
  return map;
}

export async function getMediaMap(env: Env, options: { redactInternal?: boolean } = {}): Promise<Record<string, MediaAsset>> {
  const { results } = await env.DB.prepare(
    `SELECT id, COALESCE(storage_key, r2_key) AS resolved_key, url, mime_type, size_bytes, width, height, sha256,
            alt_text, focal_point, object_fit, mobile_r2_key, mobile_url, storage_provider, cloudinary_public_id,
            created_at, archived_at
     FROM media_assets WHERE archived_at IS NULL`
  ).all<Record<string, unknown>>();

  return mapMediaRows(results, Boolean(options.redactInternal));
}

const SIZE_RANK: Record<string, number> = {
  XS: 1,
  S: 2,
  M: 3,
  L: 4,
  XL: 5,
  XXL: 6,
  '2XL': 6,
  XXXL: 7,
  '3XL': 7,
};

function assembleProducts(
  prodRows: Array<Record<string, unknown>>,
  variantRows: Array<Record<string, unknown>>,
  imageRows: Array<Record<string, unknown>>,
  reviewRows: Array<Record<string, unknown>>,
  redactPublic: boolean
): Product[] {
  const variantsByProduct = new Map<string, ProductVariant[]>();
  for (const v of variantRows) {
    if (redactPublic && Number(v.is_active) !== 1) continue;
    const pid = String(v.product_id);
    const list = variantsByProduct.get(pid) ?? [];
    const variant: ProductVariant = {
      id: String(v.id),
      productId: pid,
      size: String(v.size),
      color: v.color ? String(v.color) : null,
      sku: String(v.sku),
      stock: Number(v.stock),
      reservedStock: Number(v.reserved_stock),
      soldCount: Number(v.sold_count),
      lowStockThreshold: Number(v.low_stock_threshold),
      isActive: Number(v.is_active) === 1,
    };
    if (redactPublic) {
      const publicVariant = { ...variant } as Record<string, unknown>;
      delete publicVariant.reservedStock;
      delete publicVariant.soldCount;
      delete publicVariant.lowStockThreshold;
      list.push(publicVariant as unknown as ProductVariant);
    } else {
      list.push(variant);
    }
    variantsByProduct.set(pid, list);
  }

  for (const list of variantsByProduct.values()) {
    list.sort((a, b) => {
      const ra = SIZE_RANK[a.size.toUpperCase()] ?? 99;
      const rb = SIZE_RANK[b.size.toUpperCase()] ?? 99;
      if (ra !== rb) return ra - rb;
      return a.size.localeCompare(b.size);
    });
  }

  const imagesByProduct = new Map<string, ProductImage[]>();
  for (const img of imageRows) {
    const pid = String(img.product_id);
    const list = imagesByProduct.get(pid) ?? [];
    list.push({
      id: String(img.id),
      productId: pid,
      mediaAssetId: String(img.media_asset_id),
      url: String(img.media_url),
      altText: String(img.alt_text ?? ''),
      role: (img.role as ProductImage['role']) || 'gallery',
      sortOrder: Number(img.sort_order),
      focalPoint: String(img.focal_point ?? 'center center'),
    });
    imagesByProduct.set(pid, list);
  }

  const reviewsByProduct = new Map<string, ProductReview[]>();
  for (const r of reviewRows) {
    const pid = String(r.product_id);
    const list = reviewsByProduct.get(pid) ?? [];
    list.push({
      id: String(r.id),
      productId: pid,
      reviewerName: String(r.reviewer_name),
      rating: Number(r.rating),
      comment: String(r.comment),
      verifiedPurchase: Number(r.verified_purchase) === 1,
      isApproved: Number(r.is_approved) === 1,
      createdAt: String(r.created_at),
    });
    reviewsByProduct.set(pid, list);
  }

  return prodRows.map((p) => {
    const id = String(p.id);
    let tags: string[] = [];
    let specs: string[] = [];
    try {
      tags = JSON.parse(String(p.tags_json || '[]')) as string[];
    } catch {
      tags = [];
    }
    try {
      specs = JSON.parse(String(p.specs_json || '[]')) as string[];
    } catch {
      specs = [];
    }

    const product: Product = {
      id,
      name: String(p.name),
      slug: String(p.slug),
      description: String(p.description ?? ''),
      pricePaisa: Number(p.price_paisa),
      salePricePaisa: p.sale_price_paisa !== null ? Number(p.sale_price_paisa) : null,
      costPaisa: p.cost_paisa !== null ? Number(p.cost_paisa) : null,
      sku: String(p.sku),
      tags,
      categoryId: p.category_id ? String(p.category_id) : null,
      status: p.status as Product['status'],
      isFeatured: Number(p.is_featured) === 1,
      specs,
      seoTitle: String(p.seo_title ?? ''),
      seoDescription: String(p.seo_description ?? ''),
      variants: variantsByProduct.get(id) ?? [],
      images: imagesByProduct.get(id) ?? [],
      reviews: reviewsByProduct.get(id) ?? [],
      createdAt: String(p.created_at),
      updatedAt: String(p.updated_at),
    };
    if (redactPublic) {
      const publicProduct = { ...product } as Record<string, unknown>;
      delete publicProduct.costPaisa;
      return publicProduct as unknown as Product;
    }
    return product;
  });
}

function hydrateSiteBundle(
  row: Record<string, unknown>,
  mode: 'published' | 'draft',
  mediaMap: Record<string, MediaAsset>,
  flagRows: Array<Record<string, unknown>>,
  zoneRows: Array<Record<string, unknown>>,
  pmRows: Array<Record<string, unknown>>
): { bundle: SiteBundle; orderLimits: OrderLimitsSettings } {
  const bundle = JSON.parse(String(row.bundle_json)) as SiteBundle;
  const orderLimits = normalizeOrderLimits(bundle.orderLimits);
  delete bundle.ntfy;
  if (mode === 'published') {
    delete bundle.orderLimits;
  }
  bundle.mediaMap = mediaMap;

  // Sync live feature flags, shipping zones, and payment methods from authoritative D1 tables
  for (const f of flagRows) {
    const k = String(f.key) as keyof SiteBundle['featureFlags'];
    if (k in bundle.featureFlags) {
      bundle.featureFlags[k] = Number(f.enabled) === 1;
    }
  }

  if (zoneRows.length > 0) {
    bundle.shippingZones = zoneRows.map((z) => ({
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
  }

  if (pmRows.length > 0) {
    bundle.paymentMethods = pmRows.map((pm) => ({
      method: pm.method as SiteBundle['paymentMethods'][number]['method'],
      label: String(pm.label),
      enabled: Number(pm.enabled) === 1,
      instructions: String(pm.instructions ?? ''),
      accountTitle: String(pm.account_title ?? ''),
      accountNumber: String(pm.account_number ?? ''),
      requiresProof: Number(pm.requires_proof) === 1,
    }));
  }

  return { bundle, orderLimits };
}

export async function listProducts(
  env: Env,
  options: { includeNonPublished?: boolean } = {}
): Promise<Product[]> {
  const includeNonPublished = Boolean(options.includeNonPublished);
  const statusFilter = includeNonPublished ? '' : `WHERE status = 'published'`;
  const variantSql = includeNonPublished
    ? `SELECT * FROM product_variants ORDER BY id ASC`
    : `SELECT pv.* FROM product_variants pv
       JOIN products p ON p.id = pv.product_id
       WHERE p.status = 'published' AND pv.is_active = 1
       ORDER BY pv.id ASC`;
  const imageSql = includeNonPublished
    ? `SELECT pi.*, ma.url AS media_url
       FROM product_images pi
       JOIN media_assets ma ON ma.id = pi.media_asset_id
       ORDER BY pi.sort_order ASC`
    : `SELECT pi.*, ma.url AS media_url
       FROM product_images pi
       JOIN media_assets ma ON ma.id = pi.media_asset_id
       JOIN products p ON p.id = pi.product_id
       WHERE p.status = 'published'
       ORDER BY pi.sort_order ASC`;
  const reviewSql = includeNonPublished
    ? `SELECT * FROM product_reviews ORDER BY created_at DESC`
    : `SELECT * FROM product_reviews WHERE is_approved = 1 ORDER BY created_at DESC`;

  const [prodRes, variantRes, imageRes, revFlagRes, reviewRes] = await Promise.all([
    env.DB.prepare(`SELECT * FROM products ${statusFilter} ORDER BY is_featured DESC, created_at ASC`).all<Record<string, unknown>>(),
    env.DB.prepare(variantSql).all<Record<string, unknown>>(),
    env.DB.prepare(imageSql).all<Record<string, unknown>>(),
    includeNonPublished
      ? Promise.resolve(null)
      : env.DB.prepare(`SELECT enabled FROM feature_flags WHERE key = 'customerReviewsEnabled'`).first<{ enabled: number }>(),
    env.DB.prepare(reviewSql).all<Record<string, unknown>>(),
  ]);

  const includeReviews = includeNonPublished || Number(revFlagRes?.enabled ?? 0) === 1;
  return assembleProducts(
    prodRes.results,
    variantRes.results,
    imageRes.results,
    includeReviews ? reviewRes.results : [],
    !includeNonPublished
  );
}

export async function getSiteBundle(
  env: Env,
  mode: 'published' | 'draft'
): Promise<SiteBundle | null> {
  const [row, mediaMap, flagRes, zoneRes, pmRes] = await Promise.all([
    env.DB.prepare(
      `SELECT * FROM site_versions WHERE status = ? ORDER BY version_number DESC LIMIT 1`
    )
      .bind(mode)
      .first<Record<string, unknown>>(),
    getMediaMap(env, { redactInternal: mode === 'published' }),
    env.DB.prepare('SELECT key, enabled FROM feature_flags').all<Record<string, unknown>>(),
    env.DB.prepare(
      'SELECT * FROM shipping_zones WHERE is_active = 1 ORDER BY is_default ASC, name ASC'
    ).all<Record<string, unknown>>(),
    env.DB.prepare('SELECT * FROM payment_methods').all<Record<string, unknown>>(),
  ]);

  if (!row) return null;
  return hydrateSiteBundle(row, mode, mediaMap, flagRes.results, zoneRes.results, pmRes.results).bundle;
}

export async function getStorefrontBootstrapData(
  env: Env,
  mode: 'published' | 'draft'
): Promise<{
  bundle: SiteBundle;
  products: Product[];
  categories: Array<Record<string, unknown>>;
  orderLimits: OrderLimitsSettings;
} | null> {
  const [
    siteRow,
    mediaRes,
    flagRes,
    zoneRes,
    pmRes,
    prodRes,
    variantRes,
    imageRes,
    reviewRes,
    catRes,
  ] = await Promise.all([
    env.DB.prepare(
      `SELECT * FROM site_versions WHERE status = ? ORDER BY version_number DESC LIMIT 1`
    )
      .bind(mode)
      .first<Record<string, unknown>>(),
    env.DB.prepare(
      `SELECT id, COALESCE(storage_key, r2_key) AS resolved_key, url, mime_type, size_bytes, width, height, sha256,
              alt_text, focal_point, object_fit, mobile_r2_key, mobile_url, storage_provider, cloudinary_public_id,
              created_at, archived_at
       FROM media_assets WHERE archived_at IS NULL`
    ).all<Record<string, unknown>>(),
    env.DB.prepare('SELECT key, enabled FROM feature_flags').all<Record<string, unknown>>(),
    env.DB.prepare(
      'SELECT * FROM shipping_zones WHERE is_active = 1 ORDER BY is_default ASC, name ASC'
    ).all<Record<string, unknown>>(),
    env.DB.prepare('SELECT * FROM payment_methods').all<Record<string, unknown>>(),
    env.DB.prepare(
      `SELECT * FROM products WHERE status = 'published' ORDER BY is_featured DESC, created_at ASC`
    ).all<Record<string, unknown>>(),
    env.DB.prepare(
      `SELECT pv.* FROM product_variants pv
       JOIN products p ON p.id = pv.product_id
       WHERE p.status = 'published' AND pv.is_active = 1
       ORDER BY pv.id ASC`
    ).all<Record<string, unknown>>(),
    env.DB.prepare(
      `SELECT pi.*, ma.url AS media_url
       FROM product_images pi
       JOIN media_assets ma ON ma.id = pi.media_asset_id
       JOIN products p ON p.id = pi.product_id
       WHERE p.status = 'published'
       ORDER BY pi.sort_order ASC`
    ).all<Record<string, unknown>>(),
    env.DB.prepare(
      `SELECT * FROM product_reviews WHERE is_approved = 1 ORDER BY created_at DESC`
    ).all<Record<string, unknown>>(),
    env.DB.prepare(
      `SELECT id, name, slug, description, sort_order FROM categories WHERE is_active = 1 ORDER BY sort_order ASC, name ASC`
    ).all<Record<string, unknown>>(),
  ]);

  if (!siteRow) return null;

  const mediaMap = mapMediaRows(mediaRes.results, true);
  const { bundle, orderLimits: bundleOrderLimits } = hydrateSiteBundle(
    siteRow,
    mode,
    mediaMap,
    flagRes.results,
    zoneRes.results,
    pmRes.results
  );

  const rawParsedBundle = mode === 'draft'
    ? (JSON.parse(String(siteRow.bundle_json)) as Partial<SiteBundle>)
    : null;
  const orderLimits =
    mode === 'draft' && !rawParsedBundle?.orderLimits
      ? await readStoredOrderLimits(env)
      : bundleOrderLimits;

  const reviewsEnabled = Boolean(bundle.featureFlags.customerReviewsEnabled);
  const products = assembleProducts(
    prodRes.results,
    variantRes.results,
    imageRes.results,
    reviewsEnabled ? reviewRes.results : [],
    true
  );

  return {
    bundle,
    products,
    categories: catRes.results,
    orderLimits,
  };
}

export async function readStoredOrderLimits(env: Env): Promise<OrderLimitsSettings> {
  try {
    const row = await env.DB.prepare(
      `SELECT bundle_json FROM site_versions
       WHERE status IN ('published', 'draft')
       ORDER BY CASE status WHEN 'published' THEN 0 ELSE 1 END, version_number DESC
       LIMIT 1`
    ).first<{ bundle_json: string }>();
    if (!row?.bundle_json) return { ...DEFAULT_ORDER_LIMITS };
    const parsed = JSON.parse(String(row.bundle_json)) as Partial<SiteBundle>;
    return normalizeOrderLimits(parsed.orderLimits);
  } catch {
    return { ...DEFAULT_ORDER_LIMITS };
  }
}

export async function saveStoredOrderLimits(env: Env, next: OrderLimitsSettings): Promise<void> {
  const normalized = normalizeOrderLimits(next);
  const { results: rows } = await env.DB.prepare(
    `SELECT id, bundle_json FROM site_versions
     WHERE id IN (
       SELECT id FROM (
         SELECT id FROM site_versions WHERE status = 'published' ORDER BY version_number DESC LIMIT 1
       )
       UNION
       SELECT id FROM (
         SELECT id FROM site_versions WHERE status = 'draft' ORDER BY version_number DESC LIMIT 1
       )
     )`
  ).all<{ id: string; bundle_json: string }>();

  for (const row of rows) {
    const parsed = JSON.parse(String(row.bundle_json)) as SiteBundle;
    parsed.orderLimits = normalized;
    await env.DB.prepare(`UPDATE site_versions SET bundle_json = ? WHERE id = ?`)
      .bind(JSON.stringify(parsed), row.id)
      .run();
  }
}
