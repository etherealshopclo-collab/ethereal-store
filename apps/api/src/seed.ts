import {
  DEFAULT_CONTENT_STRINGS,
  DEFAULT_FEATURE_FLAGS,
  DEFAULT_FOOTER_CONFIG,
  DEFAULT_HEADER_CONFIG,
  DEFAULT_PAGES,
  DEFAULT_PAYMENT_METHODS,
  DEFAULT_SHIPPING_ZONES,
  DEFAULT_THEME_TOKENS,
  nowUtcIso,
  type MediaAsset,
  type SiteBundle,
} from '@ethereal/shared';
import type { Env } from './types.js';
import { SEED_MEDIA_SPECS } from './seed-assets.js';

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

interface SeedProductSpec {
  id: string;
  name: string;
  slug: string;
  sku: string;
  pricePaisa: number;
  costPaisa: number;
  isFeatured: boolean;
  description: string;
  mediaId: string;
}

const SEED_PRODUCTS: SeedProductSpec[] = [
  {
    id: 'prod-the-blade',
    name: 'The Blade',
    slug: 'the-blade',
    sku: 'ETH-TEE-BLADE',
    pricePaisa: 180000,
    costPaisa: 95000,
    isFeatured: true,
    description: 'Cyber-sigilism blade motif screen-printed on 240 GSM heavyweight combed cotton. Cut in our signature boxy drop-shoulder silhouette.',
    mediaId: 'media-tee-the-blade',
  },
  {
    id: 'prod-i-rejected-humanity',
    name: 'I Rejected Humanity',
    slug: 'i-rejected-humanity',
    sku: 'ETH-TEE-IRH',
    pricePaisa: 180000,
    costPaisa: 95000,
    isFeatured: true,
    description: 'A powerful statement from the world of anime. Designed for those who stand apart.',
    mediaId: 'media-tee-rejected',
  },
  {
    id: 'prod-chrollo',
    name: 'Chrollo',
    slug: 'chrollo',
    sku: 'ETH-TEE-CHR',
    pricePaisa: 180000,
    costPaisa: 95000,
    isFeatured: false,
    description: 'Gothic phantom troupe inspired editorial graphic tee on 240 GSM heavyweight cotton.',
    mediaId: 'media-tee-chrollo',
  },
  {
    id: 'prod-gojo-void',
    name: 'Gojo — Limitless',
    slug: 'gojo-limitless',
    sku: 'ETH-TEE-GOJ1',
    pricePaisa: 180000,
    costPaisa: 95000,
    isFeatured: false,
    description: 'High-contrast monochrome anime silhouette in an oversized 240 GSM drop-shoulder fit.',
    mediaId: 'media-tee-gojo',
  },
  {
    id: 'prod-dio',
    name: 'Dio',
    slug: 'dio',
    sku: 'ETH-TEE-DIO',
    pricePaisa: 180000,
    costPaisa: 95000,
    isFeatured: false,
    description: 'Dark editorial portrait with subtle muted gold typography on heavyweight 240 GSM black cotton.',
    mediaId: 'media-tee-dio',
  },
  {
    id: 'prod-sukuna',
    name: 'Sukuna',
    slug: 'sukuna',
    sku: 'ETH-TEE-SUK',
    pricePaisa: 180000,
    costPaisa: 95000,
    isFeatured: false,
    description: 'King of Curses inkwork print with vertical Japanese lettering on boxy 240 GSM cotton.',
    mediaId: 'media-tee-sukuna',
  },
  {
    id: 'prod-gojo-blindfold',
    name: 'Gojo',
    slug: 'gojo',
    sku: 'ETH-TEE-GOJ2',
    pricePaisa: 180000,
    costPaisa: 95000,
    isFeatured: false,
    description: 'Stark monochrome portrait print built on heavyweight 240 GSM breathable cotton.',
    mediaId: 'media-tee-gojo',
  },
  {
    id: 'prod-itachi',
    name: 'Itachi',
    slug: 'itachi',
    sku: 'ETH-TEE-ITA',
    pricePaisa: 180000,
    costPaisa: 95000,
    isFeatured: false,
    description: 'Dark shinobi editorial print with crimson ocular highlight on boxy 240 GSM black cotton.',
    mediaId: 'media-tee-itachi',
  },
];

let seedPromise: Promise<void> | null = null;

export async function ensureSeeded(env: Env): Promise<void> {
  if (seedPromise) return seedPromise;
  seedPromise = runSeed(env).catch((err) => {
    seedPromise = null;
    throw err;
  });
  return seedPromise;
}

async function runSeed(env: Env): Promise<void> {
  const existing = await env.DB.prepare('SELECT id FROM site_versions LIMIT 1').first<{ id: string }>();
  if (existing) return;

  const now = nowUtcIso();
  const mediaMap: Record<string, MediaAsset> = {};

  for (const spec of SEED_MEDIA_SPECS) {
    const hash = await sha256Hex(spec.svg);
    const bytes = new TextEncoder().encode(spec.svg);
    if (env.LOCAL_MEDIA_STORE) {
      await env.LOCAL_MEDIA_STORE.put(spec.r2Key, bytes, 'image/svg+xml', {
        cacheControl: 'public, max-age=86400',
      });
    }
    const url = `/api/media/object/${encodeURIComponent(spec.r2Key)}`;
    await env.DB.prepare(
      `INSERT OR IGNORE INTO media_assets (id, r2_key, storage_key, storage_provider, url, mime_type, size_bytes, width, height, sha256, alt_text, focal_point, object_fit, created_at)
       VALUES (?, ?, ?, 'local', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(spec.id, spec.r2Key, spec.r2Key, url, 'image/svg+xml', bytes.byteLength, spec.width, spec.height, hash, spec.altText, spec.focalPoint, 'cover', now)
      .run();

    mediaMap[spec.id] = {
      id: spec.id,
      key: spec.r2Key,
      url,
      mimeType: 'image/svg+xml',
      sizeBytes: bytes.byteLength,
      width: spec.width,
      height: spec.height,
      sha256: hash,
      altText: spec.altText,
      focalPoint: spec.focalPoint,
      objectFit: 'cover',
      storageProvider: 'local',
      createdAt: now,
    };
  }

  for (const [key, enabled] of Object.entries(DEFAULT_FEATURE_FLAGS)) {
    await env.DB.prepare(
      `INSERT OR IGNORE INTO feature_flags (key, enabled, updated_at, updated_by) VALUES (?, ?, ?, ?)`
    )
      .bind(key, enabled ? 1 : 0, now, 'system-seed')
      .run();
  }

  for (const zone of DEFAULT_SHIPPING_ZONES) {
    await env.DB.prepare(
      `INSERT OR IGNORE INTO shipping_zones (id, name, city_match, rate_paisa, estimated_days_min, estimated_days_max, estimate_disclaimer, is_default, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        zone.id,
        zone.name,
        zone.cityMatch,
        zone.ratePaisa,
        zone.estimatedDaysMin,
        zone.estimatedDaysMax,
        zone.estimateDisclaimer,
        zone.isDefault ? 1 : 0,
        zone.isActive ? 1 : 0
      )
      .run();
  }

  for (const pm of DEFAULT_PAYMENT_METHODS) {
    await env.DB.prepare(
      `INSERT OR IGNORE INTO payment_methods (method, label, enabled, instructions, account_title, account_number, requires_proof)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(pm.method, pm.label, pm.enabled ? 1 : 0, pm.instructions, pm.accountTitle, pm.accountNumber, pm.requiresProof ? 1 : 0)
      .run();
  }

  const defaultSpecs = ['240 GSM Premium Cotton', 'Oversized / Boxy Fit', 'High-Quality Print', 'Long Lasting'];
  for (const prod of SEED_PRODUCTS) {
    await env.DB.prepare(
      `INSERT OR IGNORE INTO products (id, name, slug, description, price_paisa, sale_price_paisa, cost_paisa, sku, tags_json, status, is_featured, specs_json, seo_title, seo_description, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, 'published', ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        prod.id,
        prod.name,
        prod.slug,
        prod.description,
        prod.pricePaisa,
        prod.costPaisa,
        prod.sku,
        JSON.stringify(['240-gsm', 'boxy-fit', 'graphic-tee']),
        prod.isFeatured ? 1 : 0,
        JSON.stringify(defaultSpecs),
        `${prod.name} — ETHEREAL`,
        prod.description,
        now,
        now
      )
      .run();

    for (const size of ['S', 'M', 'L', 'XL']) {
      await env.DB.prepare(
        `INSERT OR IGNORE INTO product_variants (id, product_id, size, color, sku, stock, reserved_stock, sold_count, low_stock_threshold, is_active)
         VALUES (?, ?, ?, NULL, ?, 15, 0, 0, 5, 1)`
      )
        .bind(`${prod.id}-${size.toLowerCase()}`, prod.id, size, `${prod.sku}-${size}`)
        .run();
    }

    const galleryRoles: { mediaId: string; role: string; order: number; alt: string }[] = [
      { mediaId: prod.mediaId, role: 'front', order: 0, alt: `${prod.name} front graphic print` },
      { mediaId: 'media-tee-back', role: 'back', order: 1, alt: `${prod.name} back detail` },
      { mediaId: 'media-tee-collar', role: 'detail', order: 2, alt: `${prod.name} 240 GSM collar detail` },
    ];
    for (const img of galleryRoles) {
      await env.DB.prepare(
        `INSERT OR IGNORE INTO product_images (id, product_id, media_asset_id, role, sort_order, alt_text, focal_point)
         VALUES (?, ?, ?, ?, ?, ?, 'center center')`
      )
        .bind(`${prod.id}-img-${img.order}`, prod.id, img.mediaId, img.role, img.order, img.alt)
        .run();

      await env.DB.prepare(
        `INSERT OR IGNORE INTO media_usages (id, media_asset_id, entity_type, entity_id, label)
         VALUES (?, ?, 'product', ?, ?)`
      )
        .bind(`usage-${prod.id}-${img.order}`, img.mediaId, prod.id, `Product: ${prod.name}`)
        .run();
    }
  }

  const initialBundle: SiteBundle = {
    versionId: 'ver-1',
    versionNumber: 1,
    status: 'published',
    publishedAt: now,
    publishedBy: 'system-seed',
    theme: DEFAULT_THEME_TOKENS,
    header: DEFAULT_HEADER_CONFIG,
    footer: DEFAULT_FOOTER_CONFIG,
    content: DEFAULT_CONTENT_STRINGS,
    pages: DEFAULT_PAGES,
    mediaMap,
    featureFlags: DEFAULT_FEATURE_FLAGS,
    shippingZones: DEFAULT_SHIPPING_ZONES,
    paymentMethods: DEFAULT_PAYMENT_METHODS,
    storeMeta: {
      brandName: 'ETHEREAL',
      instagramHandle: '@ethere4l.clo',
      location: 'Karachi, Pakistan',
      currency: 'PKR',
      timezone: 'Asia/Karachi',
      country: 'Pakistan',
      returnsPolicyVersion: '2026-v1-no-returns',
      contactEmail: 'ethereal.shop.clo@gmail.com',
    },
  };

  await env.DB.prepare(
    `INSERT OR IGNORE INTO site_versions (id, version_number, status, bundle_json, note, created_by, created_at, published_at, published_by)
     VALUES (?, 1, 'published', ?, 'Initial ETHEREAL reference design baseline', 'system-seed', ?, ?, 'system-seed')`
  )
    .bind('ver-1', JSON.stringify(initialBundle), now, now)
    .run();

  await env.DB.prepare(
    `INSERT OR IGNORE INTO site_versions (id, version_number, status, bundle_json, note, created_by, created_at, published_at, published_by)
     VALUES (?, 2, 'draft', ?, 'Working draft copy', 'system-seed', ?, NULL, NULL)`
  )
    .bind('ver-2', JSON.stringify({ ...initialBundle, versionId: 'ver-2', versionNumber: 2, status: 'draft', publishedAt: null, publishedBy: null }), now)
    .run();
}
