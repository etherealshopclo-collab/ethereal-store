import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Search, ShoppingBag } from 'lucide-react';
import {
  HERO_IMAGE,
  PRODUCTS,
  type GarmentCategory,
  type GarmentSize,
  type Product,
} from './data/products';
import { ResilientImage } from './components/ResilientImage';
import { ProductDetailModal } from './components/ProductDetailModal';
import { CartDrawer, type CartItem } from './components/CartDrawer';

type CategoryFilter = 'All' | GarmentCategory;

const CATEGORIES: CategoryFilter[] = ['All', 'Outerwear', 'Shirting', 'Tailoring', 'Knitwear'];
const STORAGE_KEY = 'ethereal_store_bag_v1';

export function App() {
  const [selectedCategory, setSelectedCategory] = useState<CategoryFilter>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeProduct, setActiveProduct] = useState<Product | null>(null);
  const [isBagOpen, setIsBagOpen] = useState(false);
  const [cartItems, setCartItems] = useState<CartItem[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      return saved ? (JSON.parse(saved) as CartItem[]) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cartItems));
    } catch {
      // Ignore storage quota errors in restricted frames
    }
  }, [cartItems]);

  const filteredProducts = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return PRODUCTS.filter((product) => {
      const matchesCategory =
        selectedCategory === 'All' || product.category === selectedCategory;
      const matchesQuery =
        query === '' ||
        product.name.toLowerCase().includes(query) ||
        product.fabric.toLowerCase().includes(query) ||
        product.category.toLowerCase().includes(query);
      return matchesCategory && matchesQuery;
    });
  }, [selectedCategory, searchQuery]);

  const totalBagCount = cartItems.reduce((sum, item) => sum + item.quantity, 0);

  const handleAddToBag = (product: Product, size: GarmentSize = 'M') => {
    setCartItems((prev) => {
      const existingIndex = prev.findIndex(
        (entry) => entry.product.id === product.id && entry.size === size
      );
      if (existingIndex >= 0) {
        return prev.map((entry, idx) =>
          idx === existingIndex ? { ...entry, quantity: entry.quantity + 1 } : entry
        );
      }
      return [...prev, { product, size, quantity: 1 }];
    });
  };

  const handleUpdateQuantity = (productId: string, size: GarmentSize, delta: number) => {
    setCartItems((prev) =>
      prev
        .map((entry) =>
          entry.product.id === productId && entry.size === size
            ? { ...entry, quantity: entry.quantity + delta }
            : entry
        )
        .filter((entry) => entry.quantity > 0)
    );
  };

  const handleRemoveItem = (productId: string, size: GarmentSize) => {
    setCartItems((prev) =>
      prev.filter((entry) => !(entry.product.id === productId && entry.size === size))
    );
  };

  const handleNavFilter = (category: CategoryFilter) => {
    setSelectedCategory(category);
    const el = document.getElementById('collection');
    el?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F6F6F4] text-[#18181B]">
      {/* Top Bar Contract: 3 zones (Wordmark — 4 Nav Links — 1 Primary Action) */}
      <header className="sticky top-0 z-40 bg-[#F6F6F4]/95 backdrop-blur-sm border-b border-[#E4E4E7]">
        <div className="max-w-[1360px] mx-auto px-6 sm:px-10 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="font-display text-2xl font-semibold tracking-tight text-[#18181B] whitespace-nowrap shrink-0"
          >
            Ethereal
          </a>

          <nav
            aria-label="Primary"
            className="hidden md:flex items-center gap-8 text-sm font-medium text-[#52525B]"
          >
            <a
              href="#collection"
              onClick={(e) => {
                e.preventDefault();
                handleNavFilter('All');
              }}
              className="hover:text-[#18181B] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Collection
            </a>
            <a
              href="#collection"
              onClick={(e) => {
                e.preventDefault();
                handleNavFilter('Outerwear');
              }}
              className="hover:text-[#18181B] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Outerwear
            </a>
            <a
              href="#collection"
              onClick={(e) => {
                e.preventDefault();
                handleNavFilter('Tailoring');
              }}
              className="hover:text-[#18181B] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Tailoring
            </a>
            <a
              href="#atelier"
              className="hover:text-[#18181B] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Atelier
            </a>
          </nav>

          <button
            type="button"
            onClick={() => setIsBagOpen(true)}
            className="inline-flex items-center gap-2 h-10 px-4 bg-[#18181B] text-white text-xs font-medium hover:bg-[#27272A] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#18181B]"
          >
            <ShoppingBag className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="tabular-nums">Bag ({totalBagCount})</span>
          </button>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Section 1: Storefront Hero */}
        <section className="max-w-[1360px] mx-auto px-6 sm:px-10 pt-8 pb-16 sm:pt-12 sm:pb-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
            <div className="lg:col-span-5 flex flex-col justify-between py-2 sm:py-6 gap-8">
              <div className="space-y-5">
                <p className="text-xs font-medium text-[#52525B]">
                  Autumn / Winter Capsule · Natural Fibers
                </p>
                <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl font-semibold tracking-tight leading-[1.05] text-[#18181B] text-balance">
                  Architectural tailoring for quiet everyday wear.
                </h1>
                <p className="text-base text-[#52525B] leading-relaxed max-w-[44ch]">
                  Small-batch garments crafted from unbleached Belgian linen, Biella virgin melton
                  wool, and four-ply combed cashmere.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-6 pt-2">
                <a
                  href="#collection"
                  className="inline-flex items-center gap-2.5 h-12 px-7 bg-[#18181B] text-white text-sm font-medium hover:bg-[#27272A] transition-colors whitespace-nowrap"
                >
                  <span>Explore Collection</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </a>
                <span className="text-xs text-[#52525B]">
                  Complimentary express shipping over $400
                </span>
              </div>
            </div>

            <div className="lg:col-span-7 bg-[#E4E3DD] aspect-[16/9] lg:aspect-auto lg:min-h-[460px] overflow-hidden">
              <ResilientImage
                src={HERO_IMAGE.src}
                alt={HERO_IMAGE.alt}
                title="Ethereal Autumn / Winter Capsule"
                className="w-full h-full object-cover"
              />
            </div>
          </div>
        </section>

        {/* Section 2: Featured Collection Grid */}
        <section
          id="collection"
          className="border-t border-[#E4E4E7] bg-white py-16 sm:py-20"
        >
          <div className="max-w-[1360px] mx-auto px-6 sm:px-10 space-y-10">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
              <div className="space-y-2">
                <h2 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-[#18181B]">
                  Seasonal Collection
                </h2>
                <p className="text-sm text-[#52525B]">
                  Four foundational silhouettes designed to pair effortlessly across seasons.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                <div
                  className="inline-flex items-center gap-1 p-1 bg-[#F4F4F5] overflow-x-auto"
                  role="tablist"
                  aria-label="Filter garments by category"
                >
                  {CATEGORIES.map((category) => {
                    const active = selectedCategory === category;
                    return (
                      <button
                        key={category}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setSelectedCategory(category)}
                        className={`px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? 'bg-white text-[#18181B] shadow-xs'
                            : 'text-[#52525B] hover:text-[#18181B]'
                        }`}
                      >
                        {category}
                      </button>
                    );
                  })}
                </div>

                <div className="relative">
                  <Search
                    className="w-4 h-4 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search fabric or piece..."
                    aria-label="Search garments"
                    className="w-full sm:w-56 h-10 pl-9 pr-3 text-xs bg-[#F4F4F5] border border-transparent text-[#18181B] placeholder:text-[#71717A] focus:bg-white focus:border-[#18181B] focus:outline-none transition-colors"
                  />
                </div>
              </div>
            </div>

            {filteredProducts.length === 0 ? (
              <div className="py-16 text-center border border-[#E4E4E7] bg-[#FAFAFA] space-y-3">
                <p className="text-sm font-medium text-[#18181B]">
                  No garments match your current filter.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategory('All');
                    setSearchQuery('');
                  }}
                  className="px-4 py-2 text-xs font-medium border border-[#18181B] text-[#18181B] hover:bg-[#18181B] hover:text-white transition-colors"
                >
                  Reset Filters
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 sm:gap-8">
                {filteredProducts.map((product) => (
                  <article
                    key={product.id}
                    className="group flex flex-col justify-between bg-white border border-[#E4E4E7] transition-transform duration-150 hover:-translate-y-0.5"
                  >
                    <div>
                      <button
                        type="button"
                        onClick={() => setActiveProduct(product)}
                        className="block w-full text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#18181B]"
                      >
                        <div className="aspect-[4/3] bg-[#EFECE6] overflow-hidden">
                          <ResilientImage
                            src={product.image}
                            alt={product.imageAlt}
                            title={product.name}
                            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                          />
                        </div>
                        <div className="p-5 pb-3 space-y-2">
                          <div className="flex items-center gap-2 text-xs text-[#52525B]">
                            <span>{product.category}</span>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">{product.statusNote}</span>
                          </div>
                          <h3 className="text-base font-semibold text-[#18181B] leading-snug">
                            {product.name}
                          </h3>
                          <p className="text-xs text-[#52525B] truncate">{product.fabric}</p>
                        </div>
                      </button>
                    </div>

                    <div className="px-5 pb-5 pt-2 flex items-center justify-between gap-4">
                      <span className="text-[15px] font-semibold tabular-nums text-[#18181B]">
                        ${product.price}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          handleAddToBag(product, 'M');
                          setIsBagOpen(true);
                        }}
                        className="px-3.5 py-2 text-xs font-medium border border-[#18181B] text-[#18181B] hover:bg-[#18181B] hover:text-white transition-colors duration-150 whitespace-nowrap"
                      >
                        Add to Bag
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Section 3: Atelier & Craftsmanship */}
        <section id="atelier" className="border-t border-[#E4E4E7] bg-[#F6F6F4] py-16 sm:py-20">
          <div className="max-w-[1360px] mx-auto px-6 sm:px-10 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-16 items-start">
            <div className="lg:col-span-5 space-y-4">
              <h2 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-[#18181B] text-balance">
                Material Provenance &amp; Garment Longevity
              </h2>
              <p className="text-sm text-[#52525B] leading-relaxed">
                Every piece is produced in numbered batches with single-origin European mills,
                avoiding synthetic blends so each garment ages with character.
              </p>
            </div>

            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-3 gap-8 border-t lg:border-t-0 pt-8 lg:pt-0 border-[#E4E4E7]">
              <div className="space-y-2">
                <h3 className="text-sm font-semibold text-[#18181B]">01. Natural Fibers</h3>
                <p className="text-xs text-[#52525B] leading-relaxed">
                  Unbleached Belgian flax, Biella virgin wool, and Grade-A combed cashmere woven
                  without chemical coatings.
                </p>
              </div>
              <div className="space-y-2">
                <h3 className="text-sm font-semibold text-[#18181B]">02. Tailored Dispatch</h3>
                <p className="text-xs text-[#52525B] leading-relaxed">
                  Orders ship within 24 hours in recyclable garment boxes with complimentary
                  express delivery over $400.
                </p>
              </div>
              <div className="space-y-2">
                <h3 className="text-sm font-semibold text-[#18181B]">03. Atelier Care</h3>
                <p className="text-xs text-[#52525B] leading-relaxed">
                  30-day unworn returns and complimentary minor alterations or horn button
                  replacements for original owners.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-[#E4E4E7] bg-white py-10">
        <div className="max-w-[1360px] mx-auto px-6 sm:px-10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-[#52525B]">
          <div className="flex items-center gap-3">
            <span className="font-display text-base font-semibold text-[#18181B]">Ethereal</span>
            <span aria-hidden="true">·</span>
            <span>© 2026 Ethereal Store</span>
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <a href="#collection" className="hover:text-[#18181B] transition-colors">
              Collection
            </a>
            <a href="#atelier" className="hover:text-[#18181B] transition-colors">
              Materials
            </a>
            <a
              href="mailto:ethereal.shop.clo@gmail.com"
              className="hover:text-[#18181B] transition-colors"
            >
              ethereal.shop.clo@gmail.com
            </a>
          </div>
        </div>
      </footer>

      <ProductDetailModal
        product={activeProduct}
        onClose={() => setActiveProduct(null)}
        onAddToBag={handleAddToBag}
      />

      <CartDrawer
        isOpen={isBagOpen}
        items={cartItems}
        onClose={() => setIsBagOpen(false)}
        onUpdateQuantity={handleUpdateQuantity}
        onRemoveItem={handleRemoveItem}
        onClearCart={() => setCartItems([])}
      />
    </div>
  );
}

export default App;
