import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { DEFAULT_PAGES } from '@ethereal/shared';
import { useStore } from '../context/StoreContext';
import { ProductCard } from '../components/ProductCard';
import { PageSectionRenderer } from '../components/PageSectionRenderer';
import { usePageSeo } from '../components/usePageSeo';
import { SafeBannerImage, optimizeCloudinaryDeliveryUrl } from '../components/MediaImage';

export function ShopPage() {
  const { bundle, products, categories, loading, resolveMediaUrl, t } = useStore();
  const [searchParams, setSearchParams] = useSearchParams();
  const query = (searchParams.get('q') || '').trim();
  const [selectedFilter, setSelectedFilter] = useState<string>('all');

  const shopPage =
    bundle.pages.find((p) => p.slug === '/shop') ?? DEFAULT_PAGES.find((p) => p.slug === '/shop')!;

  usePageSeo({
    title: shopPage.seoTitle || 'Shop — ETHEREAL',
    description: shopPage.seoDescription,
    ogImageUrl: resolveMediaUrl(shopPage.ogImageMediaId, false),
  });

  const rawDesktop = resolveMediaUrl(shopPage.bannerMediaId, false);
  const rawMobile = resolveMediaUrl(shopPage.bannerMobileMediaId, true);
  const bannerDesktop = rawDesktop || rawMobile;
  const bannerMobile = rawMobile || rawDesktop;

  const filterOptions = useMemo(() => {
    if (categories.length > 0) {
      return categories.map((c) => ({ value: `cat:${c.id}`, label: c.name, id: c.id, name: c.name }));
    }
    const tags = new Set<string>();
    products.forEach((p) => p.tags.forEach((tag) => tags.add(tag)));
    return Array.from(tags).map((tag) => ({ value: `tag:${tag}`, label: tag, id: null as string | null, name: tag }));
  }, [categories, products]);

  const filteredProducts = useMemo(() => {
    const qLower = query.toLowerCase();
    return products.filter((p) => {
      const matchesQ =
        !qLower ||
        p.name.toLowerCase().includes(qLower) ||
        p.description.toLowerCase().includes(qLower) ||
        p.tags.some((tag) => tag.toLowerCase().includes(qLower));
      let matchesFilter = true;
      if (bundle.featureFlags.categoriesEnabled && selectedFilter !== 'all') {
        if (selectedFilter.startsWith('cat:')) {
          const catId = selectedFilter.slice(4);
          const matchedCat = categories.find((c) => c.id === catId);
          matchesFilter =
            p.categoryId === catId ||
            (!p.categoryId && matchedCat
              ? p.tags.some((tag) => tag.toLowerCase() === matchedCat.name.toLowerCase() || tag.toLowerCase() === matchedCat.slug.toLowerCase())
              : false);
        } else if (selectedFilter.startsWith('tag:')) {
          const tag = selectedFilter.slice(4);
          matchesFilter = p.tags.includes(tag);
        }
      }
      return matchesQ && matchesFilter;
    });
  }, [products, categories, query, bundle.featureFlags.categoriesEnabled, selectedFilter]);

  const colsDesktop = bundle.theme.shopGridColumnsDesktop || 4;
  const gridClass =
    colsDesktop === 2
      ? 'grid-cols-1 sm:grid-cols-2'
      : colsDesktop === 3
        ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
        : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4';

  return (
    <div className="relative z-10">
      {/* Shop Hero Banner matching Shop reference image */}
      <section className="relative overflow-hidden border-b border-[#27272A] min-h-[210px] sm:min-h-[250px] flex items-center">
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
            className="text-4xl sm:text-5xl tracking-[0.14em] uppercase text-white font-medium"
          >
            {shopPage.bannerTitle || t('shop.title', 'SHOP')}
          </h1>
          <p
            style={{ fontFamily: bundle.theme.fontHeading }}
            className="mt-2 text-lg sm:text-xl text-[#D4D4D8]"
          >
            {shopPage.bannerSubtitle || t('shop.subtitle', 'Explore our collection.')}
          </p>
        </div>
      </section>

      {/* Main Catalog Grid */}
      <section
        style={{ maxWidth: `${bundle.theme.contentMaxWidthPx}px` }}
        className="mx-auto px-4 sm:px-8 pt-6 pb-16 space-y-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {query && (
              <div className="flex items-center gap-2 text-xs text-[#D4D4D8] border border-[#27272A] px-3 py-1.5">
                <span>Search: “{query}”</span>
                <button
                  type="button"
                  onClick={() => setSearchParams({})}
                  className="text-[#A1A1AA] hover:text-white underline cursor-pointer"
                >
                  Clear
                </button>
              </div>
            )}

            {bundle.featureFlags.categoriesEnabled && filterOptions.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedFilter('all')}
                  className={`px-3 py-1 text-xs border ${
                    selectedFilter === 'all' ? 'border-white text-white' : 'border-[#27272A] text-[#A1A1AA]'
                  }`}
                >
                  All
                </button>
                {filterOptions.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setSelectedFilter(opt.value)}
                    className={`px-3 py-1 text-xs border ${
                      selectedFilter === opt.value ? 'border-white text-white' : 'border-[#27272A] text-[#A1A1AA]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <nav aria-label="Breadcrumb" className="ml-auto text-xs sm:text-sm text-[#A1A1AA]">
            <Link to="/" className="hover:text-white transition-colors">
              Home
            </Link>
            <span className="mx-2">/</span>
            <span className="text-[#F5F5F5]">Shop</span>
          </nav>
        </div>

        {loading && products.length === 0 ? (
          <div className={`grid gap-6 ${gridClass}`}>
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="border border-[#27272A] bg-[#111114] aspect-[3/4] animate-pulse" />
            ))}
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="border border-[#27272A] bg-[#0D0D0F] p-12 text-center space-y-3">
            <p className="text-sm text-[#D4D4D8]">{t('shop.emptyState', 'No products matched your search.')}</p>
            <button
              type="button"
              onClick={() => {
                setSelectedFilter('all');
                setSearchParams({});
              }}
              className="px-5 py-2 border border-[#71717A] text-xs uppercase tracking-widest text-white hover:bg-white hover:text-black transition-colors"
            >
              Reset Filter
            </button>
          </div>
        ) : (
          <div className={`grid gap-5 sm:gap-6 ${gridClass}`}>
            {filteredProducts.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        )}
      </section>

      {shopPage.sections.map((section) => (
        <PageSectionRenderer key={section.id} section={section} />
      ))}
    </div>
  );
}
