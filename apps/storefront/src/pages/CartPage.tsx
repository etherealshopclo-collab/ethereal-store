import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CreditCard, Lock, Minus, Plus, Trash2, Truck } from 'lucide-react';
import { DEFAULT_PAGES, formatPKR } from '@ethereal/shared';
import { useStore } from '../context/StoreContext';
import { MediaImage, SafeBannerImage, optimizeCloudinaryDeliveryUrl } from '../components/MediaImage';

export function CartPage() {
  const {
    bundle,
    products,
    cart,
    cartCount,
    cartSubtotalPaisa,
    orderLimits,
    updateCartQty,
    removeFromCart,
    clearCart,
    resolveMediaUrl,
    t,
  } = useStore();

  const cartPage =
    bundle.pages.find((p) => p.slug === '/cart') ?? DEFAULT_PAGES.find((p) => p.slug === '/cart')!;

  const activeZones = bundle.shippingZones.filter((z) => z.isActive);
  const [selectedZoneId, setSelectedZoneId] = useState<string>(
    activeZones[0]?.id || 'zone-karachi'
  );

  useEffect(() => {
    document.title = cartPage.seoTitle || 'Your Cart — ETHEREAL';
  }, [cartPage.seoTitle]);

  const selectedZone =
    activeZones.find((z) => z.id === selectedZoneId) ?? activeZones[0] ?? null;
  const deliveryPaisa = cart.length > 0 ? selectedZone?.ratePaisa ?? 25000 : 0;
  const totalPaisa = cartSubtotalPaisa + deliveryPaisa;

  const rawDesktop = resolveMediaUrl(cartPage.bannerMediaId, false);
  const rawMobile = resolveMediaUrl(cartPage.bannerMobileMediaId, true);
  const bannerDesktop = rawDesktop || rawMobile;
  const bannerMobile = rawMobile || rawDesktop;

  return (
    <div className="relative z-10">
      {/* Cart Banner matching Cart reference screenshot */}
      <section className="relative overflow-hidden border-b border-[#27272A] min-h-[200px] sm:min-h-[235px] flex items-center">
        {(bannerDesktop || bannerMobile) && (
          <div className="absolute inset-0 pointer-events-none select-none">
            {bannerDesktop && (
              <SafeBannerImage
                src={optimizeCloudinaryDeliveryUrl(bannerDesktop, 1200)}
                alt=""
                aria-hidden="true"
                loading="lazy"
                decoding="async"
                className="hidden md:block w-full h-full object-cover"
              />
            )}
            {(bannerMobile || bannerDesktop) && (
              <SafeBannerImage
                src={optimizeCloudinaryDeliveryUrl(bannerMobile || bannerDesktop || '', 1200)}
                alt=""
                aria-hidden="true"
                loading="lazy"
                decoding="async"
                className="block md:hidden w-full h-full object-cover"
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-r from-black/85 via-black/45 to-black/25" />
          </div>
        )}

        <div
          style={{ maxWidth: `${bundle.theme.contentMaxWidthPx}px` }}
          className="relative z-10 w-full mx-auto px-4 sm:px-8 py-12"
        >
          <h1
            style={{ fontFamily: bundle.theme.fontHeading }}
            className="text-4xl sm:text-5xl text-white font-medium tracking-wide"
          >
            {cartPage.bannerTitle || t('cart.title', 'Your Cart')}
          </h1>
          <p
            style={{ fontFamily: bundle.theme.fontHeading }}
            className="mt-2 text-base sm:text-lg text-[#D4D4D8]"
          >
            {cartPage.bannerSubtitle || t('cart.subtitle', 'Review your items before checkout.')}
          </p>
        </div>
      </section>

      <div
        style={{ maxWidth: `${bundle.theme.contentMaxWidthPx}px` }}
        className="mx-auto px-4 sm:px-8 pt-6 pb-16 space-y-6"
      >
        <nav aria-label="Breadcrumb" className="text-xs sm:text-sm text-[#A1A1AA]">
          <Link to="/" className="hover:text-white transition-colors">
            Home
          </Link>
          <span className="mx-2">/</span>
          <span className="text-[#F5F5F5]">Cart</span>
        </nav>

        {cart.length === 0 ? (
          <div className="border border-[#27272A] bg-[#0D0D0F] p-12 text-center space-y-4">
            <h2 style={{ fontFamily: bundle.theme.fontHeading }} className="text-2xl text-white">
              {t('cart.emptyHeading', 'Your cart is empty.')}
            </h2>
            <p className="text-sm text-[#A1A1AA]">
              {t('cart.emptyBody', 'Explore the collection to add pieces to your bag.')}
            </p>
            <Link
              to="/shop"
              className="inline-flex items-center gap-2 px-6 py-2.5 border border-[#71717A] text-xs uppercase tracking-[0.16em] text-white hover:bg-white hover:text-black transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('cart.continueShopping', 'CONTINUE SHOPPING')}</span>
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Left Line-Item Table */}
            <div className="lg:col-span-8 space-y-4">
              <div className="border border-[#27272A] bg-[#0B0B0D]">
                {/* Desktop Table Header */}
                <div className="hidden sm:grid grid-cols-12 gap-4 px-6 py-3.5 border-b border-[#27272A] text-sm text-[#D4D4D8]">
                  <span className="col-span-6">Product</span>
                  <span className="col-span-2 text-center">Price</span>
                  <span className="col-span-2 text-center">Quantity</span>
                  <span className="col-span-2 text-right">Total</span>
                </div>

                <div className="divide-y divide-[#27272A]">
                  {cart.map((item) => (
                    <div
                      key={item.variantId}
                      className="p-5 sm:px-6 sm:py-5 grid grid-cols-1 sm:grid-cols-12 gap-4 items-center"
                    >
                      <div className="sm:col-span-6 flex items-center gap-4">
                        <Link
                          to={`/product/${item.slug}`}
                          className="w-20 h-20 sm:w-24 sm:h-24 bg-[#18181C] border border-[#27272A] shrink-0 overflow-hidden"
                        >
                          <MediaImage
                            src={item.imageUrl}
                            alt={item.name}
                            loading="lazy"
                            decoding="async"
                            optimizeWidth={240}
                            className="w-full h-full object-cover"
                          />
                        </Link>
                        <div className="space-y-1 min-w-0">
                          <Link
                            to={`/product/${item.slug}`}
                            style={{ fontFamily: bundle.theme.fontHeading }}
                            className="block text-base sm:text-lg text-white hover:underline truncate"
                          >
                            {item.name}
                          </Link>
                          <p className="text-xs text-[#A1A1AA]">
                            Size: {item.size}
                            {item.color ? ` · ${item.color}` : ''}
                          </p>
                          <button
                            type="button"
                            onClick={() => removeFromCart(item.variantId)}
                            className="inline-flex items-center gap-1.5 text-xs text-[#A1A1AA] hover:text-white underline underline-offset-2 pt-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Remove</span>
                          </button>
                        </div>
                      </div>

                      <div className="sm:col-span-2 flex sm:block justify-between text-sm text-[#D4D4D8] sm:text-center tabular-nums">
                        <span className="sm:hidden text-[#A1A1AA]">Price</span>
                        <span>{formatPKR(item.unitPricePaisa)}</span>
                      </div>

                      <div className="sm:col-span-2 flex sm:justify-center items-center justify-between">
                        <span className="sm:hidden text-xs text-[#A1A1AA]">Quantity</span>
                        {(() => {
                          const prod = products.find((p) => p.id === item.productId);
                          const variant = prod?.variants.find((v) => v.id === item.variantId);
                          const stockCap = variant
                            ? variant.isActive
                              ? variant.stock
                              : 0
                            : orderLimits.maxQtyPerVariant;
                          const atLimit =
                            item.quantity >= Math.min(stockCap, orderLimits.maxQtyPerVariant) ||
                            cartCount >= orderLimits.maxTotalUnitsPerOrder;
                          return (
                            <div className="inline-flex items-center border border-[#3F3F46]">
                              <button
                                type="button"
                                aria-label={`Decrease ${item.name} quantity`}
                                onClick={() => updateCartQty(item.variantId, -1)}
                                className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#D4D4D8] hover:text-white cursor-pointer"
                              >
                                <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                              <span className="w-8 text-center text-xs tabular-nums text-white">
                                {item.quantity}
                              </span>
                              <button
                                type="button"
                                aria-label={`Increase ${item.name} quantity`}
                                disabled={atLimit}
                                onClick={() => updateCartQty(item.variantId, 1)}
                                className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#D4D4D8] hover:text-white disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          );
                        })()}
                      </div>

                      <div className="sm:col-span-2 flex sm:block justify-between text-sm text-white sm:text-right font-medium tabular-nums">
                        <span className="sm:hidden text-[#A1A1AA]">Total</span>
                        <span>{formatPKR(item.unitPricePaisa * item.quantity)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {cartCount >= orderLimits.maxTotalUnitsPerOrder && (
                <p className="text-xs text-[#A1A1AA]">
                  Order limit reached: max {orderLimits.maxTotalUnitsPerOrder} pieces per order ({orderLimits.maxQtyPerVariant} per size).
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
                <Link
                  to="/shop"
                  className="inline-flex items-center gap-2 px-5 py-2.5 border border-[#71717A] text-xs tracking-[0.14em] uppercase text-white hover:bg-white hover:text-black transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t('cart.continueShopping', 'CONTINUE SHOPPING')}</span>
                </Link>

                <button
                  type="button"
                  onClick={clearCart}
                  className="inline-flex items-center gap-1.5 text-xs text-[#A1A1AA] hover:text-white transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t('cart.clearCart', 'Clear Cart')}</span>
                </button>
              </div>
            </div>

            {/* Right Order Summary Card matching Cart reference */}
            <aside className="lg:col-span-4 border border-[#27272A] bg-[#0B0B0D] p-6 space-y-5">
              <h2
                style={{ fontFamily: bundle.theme.fontHeading }}
                className="text-2xl text-white border-b border-[#27272A] pb-3"
              >
                {t('cart.orderSummary', 'Order Summary')}
              </h2>

              <div className="space-y-3 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-[#D4D4D8]">{t('cart.subtotalLabel', 'Subtotal:')}</span>
                  <span className="text-white tabular-nums">{formatPKR(cartSubtotalPaisa)}</span>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[#D4D4D8]">
                      Delivery ({selectedZone?.name || 'Karachi'}):
                    </span>
                    <span className="text-white tabular-nums">{formatPKR(deliveryPaisa)}</span>
                  </div>
                  {activeZones.length > 1 && (
                    <select
                      aria-label="Estimate delivery zone"
                      value={selectedZone?.id || ''}
                      onChange={(e) => setSelectedZoneId(e.target.value)}
                      className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-[#D4D4D8] focus:outline-none focus:border-[#71717A]"
                    >
                      {activeZones.map((zone) => (
                        <option key={zone.id} value={zone.id}>
                          {zone.name} — {formatPKR(zone.ratePaisa)} ({zone.estimatedDaysMin}–
                          {zone.estimatedDaysMax} days est.)
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <div className="border-t border-[#27272A] pt-4 flex items-baseline justify-between">
                  <span style={{ fontFamily: bundle.theme.fontHeading }} className="text-xl text-white">
                    {t('cart.totalLabel', 'Total:')}
                  </span>
                  <span
                    style={{ fontFamily: bundle.theme.fontHeading }}
                    className="text-2xl text-white tabular-nums"
                  >
                    {formatPKR(totalPaisa)}
                  </span>
                </div>
              </div>

              <Link
                to="/checkout"
                style={{
                  backgroundColor: bundle.theme.btnPrimaryBg,
                  color: bundle.theme.btnPrimaryText,
                }}
                className="w-full h-11 px-5 flex items-center justify-center gap-2 text-xs tracking-[0.14em] uppercase font-semibold hover:bg-white transition-colors"
              >
                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('cart.proceedToCheckout', 'PROCEED TO CHECKOUT')}</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>

              <div className="flex items-center gap-3 text-xs text-[#71717A]">
                <div className="h-px flex-1 bg-[#27272A]" />
                <span>or</span>
                <div className="h-px flex-1 bg-[#27272A]" />
              </div>

              <div className="space-y-2.5 text-center text-xs text-[#D4D4D8]">
                <div className="flex items-center justify-center gap-2">
                  <Truck className="w-4 h-4 text-[#A1A1AA]" aria-hidden="true" />
                  <span>{t('cart.codBadge', 'Cash on Delivery')}</span>
                </div>
                <div className="flex items-center justify-center gap-2">
                  <CreditCard className="w-4 h-4 text-[#A1A1AA]" aria-hidden="true" />
                  <span>{t('cart.digitalBadge', 'JazzCash / Easypaisa / Bank Transfer')}</span>
                </div>
              </div>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}
