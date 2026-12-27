import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Gem, Layers, Minus, Plus, ShieldCheck, Shirt, ShoppingCart, Star, Zap } from 'lucide-react';
import { DEFAULT_PAGES, effectiveUnitPricePaisa, formatPKR } from '@ethereal/shared';
import { useStore } from '../context/StoreContext';
import { MediaImage, SafeBannerImage, optimizeCloudinaryDeliveryUrl } from '../components/MediaImage';

export function ProductDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const { bundle, products, loading, cart, cartCount, orderLimits, addToCart, resolveMediaUrl, t } = useStore();

  const product = products.find((p) => p.slug === slug || p.id === slug);
  const pdpPage =
    bundle.pages.find((p) => p.slug === '/product') ?? DEFAULT_PAGES.find((p) => p.slug === '/product')!;

  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [selectedVariantId, setSelectedVariantId] = useState<string>('');
  const [qty, setQty] = useState(1);
  const [addedBanner, setAddedBanner] = useState(false);

  useEffect(() => {
    setActiveImageIdx(0);
    setQty(1);
    setAddedBanner(false);
    if (!product) return;

    const title = product.seoTitle || `${product.name} — ETHEREAL`;
    const description =
      product.seoDescription ||
      product.description ||
      `${product.name} — 240 GSM oversized gothic streetwear from ETHEREAL Karachi.`;
    document.title = title;

    const setMeta = (selector: string, attrs: Record<string, string>, content: string | null | undefined) => {
      const existing = document.querySelector<HTMLMetaElement>(selector);
      const val = (content || '').trim();
      if (!val) {
        if (existing) existing.remove();
        return;
      }
      const el = existing ?? document.createElement('meta');
      if (!existing) {
        Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
        document.head.appendChild(el);
      }
      el.setAttribute('content', val);
    };
    const ogImage = product.images[0]?.url || resolveMediaUrl(pdpPage.ogImageMediaId, false) || null;
    setMeta('meta[name="description"]', { name: 'description' }, description);
    setMeta('meta[property="og:title"]', { property: 'og:title' }, title);
    setMeta('meta[property="og:description"]', { property: 'og:description' }, description);
    setMeta('meta[property="og:image"]', { property: 'og:image' }, ogImage);

    const firstAvailable =
      product.variants.find((v) => v.isActive && v.stock > 0) ?? product.variants[0];
    setSelectedVariantId(firstAvailable?.id || '');

    const totalStock = product.variants.reduce((sum, v) => sum + (v.isActive ? v.stock : 0), 0);
    const unitPkr = Math.round(
      effectiveUnitPricePaisa(product.pricePaisa, product.salePricePaisa) / 100
    );
    const approved = bundle.featureFlags.customerReviewsEnabled
      ? product.reviews.filter((r) => r.isApproved)
      : [];
    const schema: Record<string, unknown> = {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: product.name,
      description,
      sku: product.sku,
      brand: { '@type': 'Brand', name: 'ETHEREAL' },
      offers: {
        '@type': 'Offer',
        priceCurrency: 'PKR',
        price: String(unitPkr),
        availability: totalStock > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      },
    };
    if (product.images[0]?.url) {
      schema.image = [product.images[0].url];
    }
    if (approved.length > 0) {
      const avg = approved.reduce((s, r) => s + r.rating, 0) / approved.length;
      schema.aggregateRating = {
        '@type': 'AggregateRating',
        ratingValue: avg.toFixed(1),
        reviewCount: approved.length,
      };
    }

    let script = document.getElementById('ethereal-product-jsonld') as HTMLScriptElement | null;
    if (!script) {
      script = document.createElement('script');
      script.id = 'ethereal-product-jsonld';
      script.type = 'application/ld+json';
      document.head.appendChild(script);
    }
    script.textContent = JSON.stringify(schema);

    return () => {
      document.getElementById('ethereal-product-jsonld')?.remove();
    };
  }, [product, bundle.featureFlags.customerReviewsEnabled]);

  const rawDesktop = resolveMediaUrl(pdpPage.bannerMediaId, false);
  const rawMobile = resolveMediaUrl(pdpPage.bannerMobileMediaId, true);
  const bgDesktop = rawDesktop || rawMobile;
  const bgMobile = rawMobile || rawDesktop;

  if (loading && !product) {
    return (
      <div className="max-w-[1280px] mx-auto px-4 sm:px-8 py-16">
        <div className="border border-[#27272A] bg-[#0D0D0F] h-[520px] animate-pulse" />
      </div>
    );
  }

  if (!product) {
    return (
      <div className="max-w-[1280px] mx-auto px-4 sm:px-8 py-20 text-center space-y-4">
        <h1 style={{ fontFamily: bundle.theme.fontHeading }} className="text-3xl text-white">
          Product Not Found
        </h1>
        <p className="text-sm text-[#A1A1AA]">This garment may have been archived or moved.</p>
        <Link
          to="/shop"
          className="inline-block px-6 py-2.5 border border-[#71717A] text-xs uppercase tracking-widest text-white hover:bg-white hover:text-black transition-colors"
        >
          Back to Shop
        </Link>
      </div>
    );
  }

  const activeVariant =
    product.variants.find((v) => v.id === selectedVariantId && v.isActive) ??
    product.variants.find((v) => v.isActive && v.stock > 0) ??
    product.variants.find((v) => v.isActive);
  const existingVariantQty = activeVariant
    ? cart.find((item) => item.variantId === activeVariant.id)?.quantity ?? 0
    : 0;
  const maxStock = activeVariant && activeVariant.isActive ? activeVariant.stock : 0;
  const maxAvailable = Math.max(
    0,
    Math.min(
      maxStock - existingVariantQty,
      orderLimits.maxQtyPerVariant - existingVariantQty,
      orderLimits.maxTotalUnitsPerOrder - cartCount
    )
  );
  const totalProductStock = product.variants.reduce((sum, v) => sum + (v.isActive ? v.stock : 0), 0);
  const isVariantSoldOut = !activeVariant || !activeVariant.isActive || maxStock <= 0;
  const isOrderLimitReached = !isVariantSoldOut && maxAvailable <= 0;
  const unitPrice = effectiveUnitPricePaisa(product.pricePaisa, product.salePricePaisa);
  const hasDiscount =
    product.salePricePaisa !== null && product.salePricePaisa < product.pricePaisa;

  const images = product.images.length > 0 ? product.images : [];
  const mainImage = images[activeImageIdx] ?? images[0];
  const specs =
    product.specs.length > 0
      ? product.specs
      : [
          t('pdp.spec1', '240 GSM Premium Cotton'),
          t('pdp.spec2', 'Oversized / Boxy Fit'),
          t('pdp.spec3', 'High-Quality Print'),
          t('pdp.spec4', 'Long Lasting'),
        ];

  const approvedReviews = product.reviews.filter((r) => r.isApproved);
  const avgRating =
    approvedReviews.length > 0
      ? (approvedReviews.reduce((s, r) => s + r.rating, 0) / approvedReviews.length).toFixed(1)
      : null;

  const specIcons = [Shirt, Layers, Gem, ShieldCheck];

  const handleAdd = () => {
    if (isVariantSoldOut || isOrderLimitReached || !activeVariant) return;
    const res = addToCart(product, activeVariant.id, qty);
    if (!res.ok) return;
    setQty(1);
    setAddedBanner(true);
    window.setTimeout(() => setAddedBanner(false), 1600);
  };

  const handleBuyNow = () => {
    if (isVariantSoldOut || isOrderLimitReached || !activeVariant) return;
    const res = addToCart(product, activeVariant.id, qty);
    if (!res.ok) return;
    navigate('/checkout');
  };

  return (
    <div className="relative overflow-hidden">
      {/* Full-bleed editable PDP gothic backdrop matching reference */}
      {(bgDesktop || bgMobile) && (
        <div className="absolute inset-0 pointer-events-none select-none">
          {bgDesktop && (
            <SafeBannerImage
              src={optimizeCloudinaryDeliveryUrl(bgDesktop, 1200)}
              alt=""
              aria-hidden="true"
              loading="lazy"
              decoding="async"
              className="hidden md:block w-full h-full object-cover"
            />
          )}
          {(bgMobile || bgDesktop) && (
            <SafeBannerImage
              src={optimizeCloudinaryDeliveryUrl(bgMobile || bgDesktop || '', 1200)}
              alt=""
              aria-hidden="true"
              loading="lazy"
              decoding="async"
              className="block md:hidden w-full h-full object-cover"
            />
          )}
          <div className="absolute inset-0 bg-black/70" />
        </div>
      )}

      <div
        key={product.id}
        style={{ maxWidth: `${bundle.theme.contentMaxWidthPx}px` }}
        className="eth-pdp-fade relative z-10 mx-auto px-4 sm:px-8 pt-10 pb-16 space-y-5"
      >
        {/* Breadcrumb matching PDP reference */}
        <nav aria-label="Breadcrumb" className="text-xs sm:text-sm text-[#A1A1AA]">
          <Link to="/" className="hover:text-white transition-colors">
            Home
          </Link>
          <span className="mx-2">/</span>
          <Link to="/shop" className="hover:text-white transition-colors">
            Shop
          </Link>
          <span className="mx-2">/</span>
          <span className="text-[#F5F5F5]">{product.name}</span>
        </nav>

        {/* Framed 2-Column Product Container */}
        <div className="border border-[#27272A] bg-[#0B0B0D]/95 p-5 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10">
          {/* Left Gallery */}
          <div className="lg:col-span-6 space-y-4">
            <div className="relative aspect-square bg-[#18181C] border border-[#27272A] overflow-hidden">
              {images.length > 0 ? (
                images.map((img, idx) => {
                  const isActive = idx === activeImageIdx || (idx === 0 && !mainImage);
                  return (
                    <div
                      key={img.id}
                      aria-hidden={!isActive}
                      className={`eth-pdp-image-layer${isActive ? ' is-active' : ''}`}
                    >
                      <MediaImage
                        src={img.url}
                        alt={img.altText || product.name}
                        focalPoint={img.focalPoint}
                        fallbackLabel={product.name}
                        loading={isActive ? 'eager' : 'lazy'}
                        decoding={isActive ? 'sync' : 'async'}
                        fetchPriority={isActive ? 'high' : undefined}
                        optimizeWidth={1100}
                        className="w-full h-full object-cover"
                      />
                    </div>
                  );
                })
              ) : (
                <MediaImage
                  src={undefined}
                  alt={product.name}
                  fallbackLabel={product.name}
                  className="w-full h-full object-cover"
                />
              )}
            </div>

            {images.length > 1 && (
              <div className="grid grid-cols-3 gap-3 max-w-[360px]">
                {images.slice(0, 3).map((img, idx) => (
                  <button
                    key={img.id}
                    type="button"
                    onClick={() => setActiveImageIdx(idx)}
                    aria-label={`View ${img.role} image`}
                    className={`aspect-square bg-[#18181C] border overflow-hidden transition-colors cursor-pointer ${
                      activeImageIdx === idx
                        ? 'border-white'
                        : 'border-[#27272A] hover:border-[#71717A]'
                    }`}
                  >
                    <MediaImage
                      src={img.url}
                      alt={img.altText || product.name}
                      loading="lazy"
                      decoding="async"
                      optimizeWidth={240}
                      className="w-full h-full object-cover"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Right Purchase Column */}
          <div className="lg:col-span-6 flex flex-col justify-between space-y-5">
            <div className="space-y-4">
              <div>
                <h1
                  style={{ fontFamily: bundle.theme.fontHeading }}
                  className="text-3xl sm:text-4xl text-white font-medium tracking-wide"
                >
                  {product.name}
                </h1>
                <div className="mt-2 flex items-baseline gap-3">
                  <span
                    style={{ fontFamily: bundle.theme.fontHeading }}
                    className="text-2xl sm:text-3xl text-white tabular-nums"
                  >
                    {formatPKR(unitPrice)}
                  </span>
                  {hasDiscount && (
                    <span className="text-base text-[#71717A] line-through tabular-nums">
                      {formatPKR(product.pricePaisa)}
                    </span>
                  )}
                </div>
              </div>

              {/* Real Owner-Approved Reviews Summary (Only rendered when real reviews exist) */}
              {bundle.featureFlags.customerReviewsEnabled && approvedReviews.length > 0 && avgRating && (
                <div className="flex items-center gap-2 text-sm">
                  <div className="flex items-center gap-0.5 text-[#EAB308]" aria-hidden="true">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <Star key={i} className="w-4 h-4 fill-current" />
                    ))}
                  </div>
                  <span className="text-[#F5F5F5] tabular-nums">
                    {avgRating} ({approvedReviews.length} {approvedReviews.length === 1 ? 'review' : 'reviews'})
                  </span>
                </div>
              )}

              <p className="text-sm text-[#D4D4D8] leading-relaxed">{product.description}</p>

              <div className="border-t border-[#27272A] pt-4 space-y-2.5">
                {specs.map((spec, idx) => {
                  const Icon = specIcons[idx % specIcons.length];
                  return (
                    <div key={spec} className="flex items-center gap-3 text-sm text-[#D4D4D8]">
                      <Icon className="w-4 h-4 text-[#A1A1AA] shrink-0" aria-hidden="true" />
                      <span>{spec}</span>
                    </div>
                  );
                })}
              </div>

              {/* Size / Variant Selector */}
              <div className="pt-2 space-y-4">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-sm text-[#D4D4D8] w-10">
                    {t('pdp.sizeLabel', 'Size:')}
                  </span>
                  <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Select size">
                    {product.variants
                      .filter((v) => v.isActive)
                      .map((variant) => {
                        const selected = variant.id === activeVariant?.id;
                        const outOfStock = variant.stock <= 0;
                        return (
                          <button
                            key={variant.id}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            disabled={outOfStock}
                            onClick={() => {
                              setSelectedVariantId(variant.id);
                              const existingForNext =
                                cart.find((item) => item.variantId === variant.id)?.quantity ?? 0;
                              const remainingOrderUnits = Math.max(
                                0,
                                orderLimits.maxTotalUnitsPerOrder - cartCount
                              );
                              const nextCap = Math.max(
                                1,
                                Math.min(
                                  variant.stock - existingForNext,
                                  orderLimits.maxQtyPerVariant - existingForNext,
                                  remainingOrderUnits
                                )
                              );
                              setQty((prev) => Math.max(1, Math.min(prev, nextCap)));
                            }}
                            className={`min-w-[44px] h-10 px-3 text-sm border transition-colors cursor-pointer disabled:opacity-40 disabled:line-through disabled:cursor-not-allowed ${
                              selected
                                ? 'border-white text-white bg-[#18181C]'
                                : 'border-[#3F3F46] text-[#A1A1AA] hover:border-[#A1A1AA] hover:text-white'
                            }`}
                          >
                            {variant.color ? `${variant.size} / ${variant.color}` : variant.size}
                          </button>
                        );
                      })}
                  </div>
                </div>

                {/* Quantity Stepper */}
                <div className="flex items-center gap-3">
                  <span className="text-sm text-[#D4D4D8] w-10">
                    {t('pdp.qtyLabel', 'Qty:')}
                  </span>
                  <div className="inline-flex items-center border border-[#3F3F46]">
                    <button
                      type="button"
                      aria-label="Decrease quantity"
                      disabled={qty <= 1 || isVariantSoldOut}
                      onClick={() => setQty((q) => Math.max(1, q - 1))}
                      className="w-10 h-10 flex items-center justify-center text-[#D4D4D8] hover:text-white disabled:opacity-40 cursor-pointer"
                    >
                      <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    <span className="w-10 text-center text-sm tabular-nums text-white">{qty}</span>
                    <button
                      type="button"
                      aria-label="Increase quantity"
                      disabled={qty >= maxAvailable || isVariantSoldOut || isOrderLimitReached}
                      onClick={() => setQty((q) => Math.min(Math.max(1, maxAvailable), q + 1))}
                      className="w-10 h-10 flex items-center justify-center text-[#D4D4D8] hover:text-white disabled:opacity-40 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  {activeVariant && (
                    <span className="text-xs text-[#71717A] tabular-nums">
                      {isVariantSoldOut
                        ? 'Out of stock'
                        : isOrderLimitReached
                          ? `Limit reached (max ${orderLimits.maxQtyPerVariant}/size, ${orderLimits.maxTotalUnitsPerOrder}/order)`
                          : activeVariant.stock <=
                              (typeof activeVariant.lowStockThreshold === 'number' &&
                              Number.isFinite(activeVariant.lowStockThreshold)
                                ? activeVariant.lowStockThreshold
                                : 5)
                            ? `Only ${activeVariant.stock} left`
                            : 'In stock'}
                    </span>
                  )}
                </div>
                {!isVariantSoldOut && (
                  <p className="text-[11px] text-[#71717A]">
                    Max {orderLimits.maxQtyPerVariant} per size · Max {orderLimits.maxTotalUnitsPerOrder} pieces per order.
                  </p>
                )}
              </div>
            </div>

            {/* Action Buttons matching PDP reference */}
            <div className="space-y-3 pt-2">
              <button
                type="button"
                disabled={isVariantSoldOut || isOrderLimitReached || totalProductStock <= 0}
                onClick={handleAdd}
                style={{
                  backgroundColor: bundle.theme.btnPrimaryBg,
                  color: bundle.theme.btnPrimaryText,
                  borderRadius: `${bundle.theme.buttonRadiusPx}px`,
                }}
                className="w-full h-12 px-6 flex items-center justify-center gap-2.5 text-xs tracking-[0.16em] uppercase font-semibold hover:bg-white transition-colors disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
              >
                <ShoppingCart className="w-4 h-4" aria-hidden="true" />
                <span>
                  {isVariantSoldOut
                    ? t('pdp.soldOut', 'SOLD OUT')
                    : isOrderLimitReached
                      ? 'ORDER LIMIT REACHED'
                      : addedBanner
                        ? 'ADDED TO CART ✓'
                        : t('pdp.addToCart', 'ADD TO CART')}
                </span>
              </button>

              <button
                type="button"
                disabled={isVariantSoldOut || isOrderLimitReached || totalProductStock <= 0}
                onClick={handleBuyNow}
                style={{
                  borderColor: bundle.theme.btnOutlineBorder,
                  color: bundle.theme.btnOutlineText,
                  borderRadius: `${bundle.theme.buttonRadiusPx}px`,
                  borderWidth: `${bundle.theme.buttonBorderWidthPx}px`,
                }}
                className="w-full h-12 px-6 flex items-center justify-center gap-2 text-xs tracking-[0.16em] uppercase font-medium hover:bg-white hover:text-black transition-colors disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
              >
                <Zap className="w-4 h-4" aria-hidden="true" />
                <span>{t('pdp.buyNow', 'BUY NOW')}</span>
              </button>

              {isOrderLimitReached && (
                <p className="text-xs text-[#A1A1AA] text-center">
                  You already have the maximum allowed units in your bag.{' '}
                  <Link to="/cart" className="underline text-white">
                    Review Cart
                  </Link>
                </p>
              )}

              {addedBanner && (
                <p className="text-xs text-[#D4D4D8] text-center">
                  Added to bag —{' '}
                  <Link to="/cart" className="underline text-white">
                    View Cart
                  </Link>
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Owner-Approved Product Reviews (when present) */}
        {bundle.featureFlags.customerReviewsEnabled && approvedReviews.length > 0 && (
          <section className="border border-[#27272A] bg-[#0B0B0D]/95 p-6 sm:p-8 space-y-4">
            <h2 style={{ fontFamily: bundle.theme.fontHeading }} className="text-xl text-white">
              Verified Customer Reviews
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {approvedReviews.map((review) => (
                <article key={review.id} className="border border-[#27272A] p-4 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-white">{review.reviewerName}</span>
                    <span className="text-[#EAB308]">{'★'.repeat(review.rating)}</span>
                  </div>
                  <p className="text-sm text-[#D4D4D8]">{review.comment}</p>
                </article>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
