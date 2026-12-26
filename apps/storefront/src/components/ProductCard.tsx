import { useState } from 'react';
import { Link } from 'react-router-dom';
import { effectiveUnitPricePaisa, formatPKR, type Product } from '@ethereal/shared';
import { useStore } from '../context/StoreContext';
import { MediaImage } from './MediaImage';

interface ProductCardProps {
  product: Product;
}

export function ProductCard({ product }: ProductCardProps) {
  const { bundle, addToCart, t } = useStore();
  const [quickFeedback, setQuickFeedback] = useState<'none' | 'added' | 'limit'>('none');

  const firstAvailableVariant = product.variants.find((v) => v.isActive && v.stock > 0);
  const totalStock = product.variants.reduce((sum, v) => sum + (v.isActive ? v.stock : 0), 0);
  const isSoldOut = totalStock <= 0 || !firstAvailableVariant;

  const activePrice = effectiveUnitPricePaisa(product.pricePaisa, product.salePricePaisa);
  const hasDiscount =
    product.salePricePaisa !== null && product.salePricePaisa < product.pricePaisa;
  const primaryImage = product.images[0];

  const handleQuickAdd = () => {
    if (isSoldOut || !firstAvailableVariant) return;
    const res = addToCart(product, firstAvailableVariant.id, 1);
    if (res.ok) {
      setQuickFeedback('added');
    } else if (res.reason === 'limit_reached') {
      setQuickFeedback('limit');
    } else {
      return;
    }
    window.setTimeout(() => setQuickFeedback('none'), 1400);
  };

  return (
    <article
      style={{
        backgroundColor: bundle.theme.bgCard,
        borderColor: bundle.theme.borderSubtle,
        borderRadius: `${bundle.theme.cardRadiusPx}px`,
      }}
      className="relative z-10 opacity-100 border flex flex-col justify-between transition-[border-color,transform] duration-200 hover:border-[#52525B] active:border-[#71717A]"
    >
      <Link
        to={`/product/${product.slug}`}
        className="block group transition-[opacity,transform] duration-150 active:opacity-80 active:scale-[0.985]"
      >
        <div
          style={{ backgroundColor: bundle.theme.bgProductStage }}
          className="relative aspect-square overflow-hidden"
        >
          <MediaImage
            src={primaryImage?.url}
            alt={primaryImage?.altText || product.name}
            focalPoint={primaryImage?.focalPoint}
            fallbackLabel={product.name}
            loading="lazy"
            decoding="async"
            optimizeWidth={640}
            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
          {isSoldOut && (
            <span className="absolute top-3 left-3 px-2.5 py-1 text-[10px] tracking-[0.14em] uppercase bg-[#09090B]/90 text-[#F5F5F5] border border-[#3F3F46]">
              {t('shop.soldOut', 'SOLD OUT')}
            </span>
          )}
          {!isSoldOut && hasDiscount && (
            <span
              style={{
                backgroundColor: bundle.theme.saleBadgeBg,
                color: bundle.theme.saleBadgeText,
              }}
              className="absolute top-3 left-3 px-2 py-0.5 text-[10px] font-semibold tracking-[0.12em] uppercase"
            >
              SALE
            </span>
          )}
        </div>
      </Link>

      <div className="px-4 pt-3 pb-5 flex flex-col items-center text-center gap-2">
        <Link
          to={`/product/${product.slug}`}
          style={{ fontFamily: bundle.theme.fontHeading, color: bundle.theme.textPrimary }}
          className="text-base sm:text-lg font-medium tracking-wide hover:opacity-80 active:opacity-65 transition-opacity duration-150 line-clamp-1"
        >
          {product.name}
        </Link>

        <div className="flex items-center justify-center gap-2 text-sm tabular-nums">
          <span style={{ color: bundle.theme.textPrimary }} className="font-medium">
            {formatPKR(activePrice)}
          </span>
          {hasDiscount && (
            <span style={{ color: bundle.theme.textMuted }} className="line-through text-xs">
              {formatPKR(product.pricePaisa)}
            </span>
          )}
        </div>

        <button
          type="button"
          disabled={isSoldOut}
          onClick={handleQuickAdd}
          style={{
            borderColor: isSoldOut ? bundle.theme.borderSubtle : bundle.theme.btnOutlineBorder,
            color: isSoldOut ? bundle.theme.textMuted : bundle.theme.btnOutlineText,
            borderRadius: `${bundle.theme.buttonRadiusPx}px`,
            borderWidth: `${bundle.theme.buttonBorderWidthPx}px`,
            fontFamily: bundle.theme.fontButton,
          }}
          className="mt-1.5 w-full max-w-[175px] h-9 px-4 text-[11px] tracking-[0.14em] uppercase font-medium transition-colors duration-150 hover:bg-[#F5F5F5] hover:text-[#09090B] disabled:opacity-45 disabled:hover:bg-transparent disabled:hover:text-[#A1A1AA] cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
        >
          {isSoldOut
            ? t('shop.soldOut', 'SOLD OUT')
            : quickFeedback === 'added'
              ? 'ADDED ✓'
              : quickFeedback === 'limit'
                ? 'LIMIT REACHED'
                : t('shop.addToCart', 'ADD TO CART')}
        </button>
      </div>
    </article>
  );
}
