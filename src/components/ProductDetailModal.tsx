import { useEffect, useState } from 'react';
import { Check, X } from 'lucide-react';
import type { GarmentSize, Product } from '../data/products';
import { ResilientImage } from './ResilientImage';

interface ProductDetailModalProps {
  product: Product | null;
  onClose: () => void;
  onAddToBag: (product: Product, size: GarmentSize) => void;
}

export function ProductDetailModal({
  product,
  onClose,
  onAddToBag,
}: ProductDetailModalProps) {
  const [selectedSize, setSelectedSize] = useState<GarmentSize>('M');
  const [justAdded, setJustAdded] = useState(false);

  useEffect(() => {
    setSelectedSize('M');
    setJustAdded(false);
  }, [product?.id]);

  useEffect(() => {
    if (!product) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [product, onClose]);

  if (!product) return null;

  const handleAdd = () => {
    onAddToBag(product, selectedSize);
    setJustAdded(true);
    window.setTimeout(() => setJustAdded(false), 1200);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 sm:p-6 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pdp-title"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-4xl bg-[#FFFFFF] border border-[#E4E4E7] overflow-hidden shadow-xl grid grid-cols-1 md:grid-cols-2 max-h-[90vh] overflow-y-auto"
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close garment details"
          className="absolute top-4 right-4 z-10 flex items-center justify-center w-10 h-10 bg-white/90 text-[#18181B] border border-[#E4E4E7] hover:bg-[#18181B] hover:text-white transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#18181B]"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>

        <div className="bg-[#EFECE6] aspect-[4/3] md:aspect-auto md:h-full">
          <ResilientImage
            src={product.image}
            alt={product.imageAlt}
            title={product.name}
            className="w-full h-full object-cover"
          />
        </div>

        <div className="flex flex-col justify-between p-6 sm:p-8 gap-6">
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-xs text-[#52525B]">
              <span>{product.category}</span>
              <span aria-hidden="true">·</span>
              <span>{product.fabric}</span>
              <span aria-hidden="true">·</span>
              <span>{product.statusNote}</span>
            </div>

            <div className="flex items-baseline justify-between gap-4 border-b border-[#E4E4E7] pb-4">
              <h2
                id="pdp-title"
                className="font-display text-3xl font-semibold tracking-tight text-[#18181B]"
              >
                {product.name}
              </h2>
              <span className="text-lg font-semibold tabular-nums text-[#18181B] shrink-0">
                ${product.price}
              </span>
            </div>

            <p className="text-sm leading-relaxed text-[#3F3F46]">{product.description}</p>

            <div className="space-y-2.5 pt-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#18181B]">Select Size</span>
                <span className="text-[#52525B]">True to tailored fit</span>
              </div>
              <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="Garment size">
                {product.sizes.map((size) => {
                  const active = selectedSize === size;
                  return (
                    <button
                      key={size}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setSelectedSize(size)}
                      className={`h-11 text-sm font-medium border transition-colors duration-150 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#18181B] ${
                        active
                          ? 'bg-[#18181B] text-white border-[#18181B]'
                          : 'bg-white text-[#18181B] border-[#D4D4D8] hover:border-[#18181B]'
                      }`}
                    >
                      {size}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="border-t border-[#E4E4E7] pt-4">
              <h3 className="text-xs font-semibold text-[#18181B] mb-2">
                Fabric &amp; Construction
              </h3>
              <ul className="space-y-1.5 text-xs text-[#52525B]">
                {product.details.map((detail) => (
                  <li key={detail} className="flex items-start gap-2">
                    <span aria-hidden="true">–</span>
                    <span>{detail}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <button
            type="button"
            onClick={handleAdd}
            className="w-full h-12 px-6 bg-[#18181B] text-white text-sm font-medium hover:bg-[#27272A] transition-colors duration-150 flex items-center justify-center gap-2 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#18181B]"
          >
            {justAdded ? (
              <>
                <Check className="w-4 h-4" aria-hidden="true" />
                <span>Added to Bag ({selectedSize})</span>
              </>
            ) : (
              <span>Add to Bag — ${product.price}</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
