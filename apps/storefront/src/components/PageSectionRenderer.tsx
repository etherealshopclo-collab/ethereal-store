import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ChevronDown } from 'lucide-react';
import type { PageSection } from '@ethereal/shared';
import { API_BASE, resolveAssetUrl, useStore } from '../context/StoreContext';
import { MediaImage, optimizeCloudinaryDeliveryUrl } from './MediaImage';
import { ProductCard } from './ProductCard';
import { HeroKatanaSplit } from './HeroKatanaSplit';

export function PageSectionRenderer({ section }: { section: PageSection }) {
  const { bundle, products, resolveMediaUrl } = useStore();
  const [openFaqId, setOpenFaqId] = useState<string | null>(null);
  const [newsletterEmail, setNewsletterEmail] = useState('');
  const [newsletterMsg, setNewsletterMsg] = useState<string | null>(null);

  if (!section.visible) return null;

  const visClasses = [
    section.visibleMobile ? 'block' : 'hidden',
    section.visibleDesktop ? 'md:block' : 'md:hidden',
  ].join(' ');

  const bgDesktop = resolveMediaUrl(section.backgroundMediaId, false);
  const bgMobile = resolveMediaUrl(section.backgroundMobileMediaId || section.backgroundMediaId, true);
  const fgUrl = resolveMediaUrl(section.foregroundMediaId, false);
  const overlay = section.overlayOpacity ?? 0.45;
  const focalPoint = section.backgroundFocalPoint || 'center center';
  const fit = section.backgroundFit || 'cover';

  const renderBackground = () => {
    if (!bgDesktop && !bgMobile) return null;
    return (
      <div className="absolute inset-0 overflow-hidden pointer-events-none select-none">
        {bgDesktop && (
          <img
            src={bgDesktop}
            alt=""
            aria-hidden="true"
            style={{ objectPosition: focalPoint, objectFit: fit }}
            className="hidden md:block w-full h-full"
          />
        )}
        {(bgMobile || bgDesktop) && (
          <img
            src={bgMobile || bgDesktop || ''}
            alt=""
            aria-hidden="true"
            style={{ objectPosition: focalPoint, objectFit: fit }}
            className="block md:hidden w-full h-full"
          />
        )}
        <div
          className="absolute inset-0"
          style={{
            background: `linear-gradient(180deg, rgba(5,5,5,${overlay * 0.6}) 0%, rgba(5,5,5,${overlay}) 100%)`,
          }}
        />
      </div>
    );
  };

  if (section.type === 'hero') {
    const customFront = (section.heroLogoImageUrl || section.frontImageUrl || '').trim();
    const resolvedFrontRaw = customFront ? resolveAssetUrl(customFront) : '';
    const resolvedFrontUrl = resolvedFrontRaw
      ? optimizeCloudinaryDeliveryUrl(resolvedFrontRaw, 1200)
      : '';

    const customBgDesktop = (section.revealBackgroundImageUrl || '').trim();
    const resolvedBgDesktopRaw = customBgDesktop
      ? resolveAssetUrl(customBgDesktop)
      : bgDesktop || '';
    const resolvedBgDesktopUrl = resolvedBgDesktopRaw
      ? optimizeCloudinaryDeliveryUrl(resolvedBgDesktopRaw, 1920)
      : '';

    const customBgMobile = (section.revealBackgroundMobileImageUrl || '').trim();
    const resolvedBgMobileRaw = customBgMobile
      ? resolveAssetUrl(customBgMobile)
      : bgMobile && bgMobile !== bgDesktop
      ? bgMobile
      : '';
    const resolvedBgMobileUrl = resolvedBgMobileRaw
      ? optimizeCloudinaryDeliveryUrl(resolvedBgMobileRaw, 960)
      : undefined;

    const rawCta = (section.ctaLabel || 'SHOP NOW').trim();
    const ctaText = rawCta.includes('→') ? rawCta : `${rawCta} →`;

    return (
      <div className={visClasses}>
        <HeroKatanaSplit
          katanaEnabled={section.katanaEnabled ?? section.sliceAnimationEnabled ?? true}
          frontMediaMode={section.frontMediaMode || 'image'}
          heroLogoImageUrl={resolvedFrontUrl}
          heroLogoAlt={section.heroLogoAlt || section.frontImageAlt || section.eyebrow || 'ETHEREAL'}
          frontText={section.frontText || section.eyebrow || 'ETHEREAL'}
          heroLogoMaxWidthDesktop={section.heroLogoMaxWidthDesktop ?? section.frontLogoMaxWidthDesktop ?? 860}
          heroLogoMaxWidthMobile={section.heroLogoMaxWidthMobile ?? section.frontLogoMaxWidthMobile ?? 340}
          heroLogoOffsetY={section.heroLogoOffsetY ?? section.frontLogoOffsetY ?? 0}
          revealBackgroundImageUrl={resolvedBgDesktopUrl}
          revealBackgroundMobileImageUrl={resolvedBgMobileUrl}
          revealOverlayOpacity={section.revealOverlayOpacity ?? 0.62}
          revealBackgroundBlurPx={section.revealBackgroundBlurPx ?? 0}
          revealBackgroundParallax={section.revealBackgroundParallax ?? true}
          scrollCueText={section.scrollCueText || 'SCROLL TO UNSHEATHE'}
          katanaFlash={section.katanaFlash ?? section.katanaFlashEnabled ?? true}
          screenShake={section.screenShake ?? section.screenShakeEnabled ?? true}
          sparkCount={section.sparkCount ?? 220}
          splitDistanceVw={section.splitDistanceVw ?? 65}
          eyebrow={section.eyebrow || ''}
          title={section.heading || ''}
          subtitle={section.subheading || section.body || ''}
          ctaText={ctaText}
          ctaLink={section.ctaHref || '/shop'}
          marqueeEnabled={section.marqueeEnabled ?? true}
          marqueeSpeedSeconds={section.marqueeSpeedSeconds ?? 28}
          marqueeItems={section.marqueeItems || []}
        />
      </div>
    );
  }

  if (
    section.type === 'featured_products' ||
    section.type === 'new_arrivals' ||
    section.type === 'product_collection'
  ) {
    const maxCount = section.maxProducts ?? 2;
    let selectedProducts =
      section.productIds && section.productIds.length > 0
        ? section.productIds
            .map((pid) => products.find((p) => p.id === pid))
            .filter((p): p is NonNullable<typeof p> => Boolean(p))
        : products.filter((p) => (section.type === 'featured_products' ? p.isFeatured : true));

    if (selectedProducts.length === 0 && products.length > 0) {
      selectedProducts = products;
    }
    selectedProducts = selectedProducts.slice(0, maxCount);

    const cols = section.columnsDesktop ?? (selectedProducts.length <= 2 ? 2 : 4);
    const gridColsClass =
      cols === 2
        ? 'grid-cols-1 sm:grid-cols-2 max-w-[740px]'
        : cols === 3
          ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 max-w-[1060px]'
          : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 max-w-[1280px]';

    return (
      <section
        className={`relative z-10 overflow-hidden bg-[#050505] ${visClasses}`}
        style={{
          paddingTop: `${section.paddingTopPx ?? 24}px`,
          paddingBottom: `${section.paddingBottomPx ?? 64}px`,
        }}
      >
        {renderBackground()}
        <div
          style={{ maxWidth: `${bundle.theme.contentMaxWidthPx}px` }}
          className="relative z-10 mx-auto px-4 sm:px-8 space-y-6"
        >
          {section.eyebrow && (
            <div className="flex items-center gap-4">
              <div className="h-px flex-1 bg-[#3F3F46]" />
              <span className="text-[11px] tracking-[0.26em] uppercase text-[#E4E4E7] whitespace-nowrap">
                {section.eyebrow}
              </span>
              <div className="h-px flex-1 bg-[#3F3F46]" />
            </div>
          )}

          {section.heading && (
            <div className="flex items-center justify-center gap-4">
              <span className="w-8 h-px bg-[#52525B]" aria-hidden="true" />
              <h2
                style={{ fontFamily: bundle.theme.fontHeading }}
                className="text-xl sm:text-2xl tracking-[0.22em] uppercase text-white text-center"
              >
                {section.heading}
              </h2>
              <span className="w-8 h-px bg-[#52525B]" aria-hidden="true" />
            </div>
          )}

          <div className={`mx-auto grid gap-6 ${gridColsClass}`}>
            {selectedProducts.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        </div>
      </section>
    );
  }

  if (section.type === 'promo_banner') {
    return (
      <section
        className={`relative z-10 overflow-hidden border-y border-[#27272A] bg-[#050505] ${visClasses}`}
        style={{
          paddingTop: `${section.paddingTopPx ?? 48}px`,
          paddingBottom: `${section.paddingBottomPx ?? 48}px`,
        }}
      >
        {renderBackground()}
        <div
          style={{ maxWidth: `${bundle.theme.contentMaxWidthPx}px` }}
          className="relative z-10 mx-auto px-4 sm:px-8 text-center space-y-3"
        >
          {section.eyebrow && (
            <p className="text-xs tracking-[0.22em] uppercase text-[#A1A1AA]">{section.eyebrow}</p>
          )}
          {section.heading && (
            <h2
              style={{ fontFamily: bundle.theme.fontHeading }}
              className="text-2xl sm:text-4xl tracking-[0.12em] uppercase text-white"
            >
              {section.heading}
            </h2>
          )}
          {section.subheading && <p className="text-sm text-[#D4D4D8] max-w-xl mx-auto">{section.subheading}</p>}
          {section.ctaLabel && (
            <div className="pt-2">
              <Link
                to={section.ctaHref || '/shop'}
                className="inline-flex items-center gap-2 px-6 py-2.5 border border-[#8A8A93] text-xs tracking-[0.16em] uppercase text-white hover:bg-white hover:text-black transition-colors"
              >
                <span>{section.ctaLabel}</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </div>
          )}
        </div>
      </section>
    );
  }

  if (section.type === 'brand_intro' || section.type === 'custom_content') {
    return (
      <section
        className={`relative z-10 overflow-hidden ${visClasses}`}
        style={{
          paddingTop: `${section.paddingTopPx ?? 44}px`,
          paddingBottom: `${section.paddingBottomPx ?? 44}px`,
        }}
      >
        {renderBackground()}
        <div
          style={{ maxWidth: `${bundle.theme.contentMaxWidthPx}px` }}
          className={`relative z-10 mx-auto px-4 sm:px-8 space-y-4 ${
            section.textAlign === 'center' ? 'text-center max-w-3xl' : 'max-w-4xl'
          }`}
        >
          {section.eyebrow && (
            <p className="text-xs tracking-[0.2em] uppercase text-[#A1A1AA]">{section.eyebrow}</p>
          )}
          {section.heading && (
            <h2
              style={{ fontFamily: bundle.theme.fontHeading }}
              className="text-2xl sm:text-3xl tracking-wide text-white"
            >
              {section.heading}
            </h2>
          )}
          {(section.body || section.customHtmlSafeText) && (
            <p className="text-sm sm:text-base leading-relaxed text-[#D4D4D8] whitespace-pre-line">
              {section.body || section.customHtmlSafeText}
            </p>
          )}
        </div>
      </section>
    );
  }

  if (section.type === 'image_text') {
    return (
      <section
        className={`relative z-10 overflow-hidden ${visClasses}`}
        style={{
          paddingTop: `${section.paddingTopPx ?? 48}px`,
          paddingBottom: `${section.paddingBottomPx ?? 48}px`,
        }}
      >
        {renderBackground()}
        <div
          style={{ maxWidth: `${bundle.theme.contentMaxWidthPx}px` }}
          className="relative z-10 mx-auto px-4 sm:px-8 grid grid-cols-1 md:grid-cols-2 gap-8 items-center"
        >
          <div className="aspect-[4/3] bg-[#141417] border border-[#27272A] overflow-hidden">
            <MediaImage
              src={fgUrl}
              alt={section.heading || 'ETHEREAL editorial image'}
              className="w-full h-full object-cover"
            />
          </div>
          <div className="space-y-4">
            {section.eyebrow && (
              <p className="text-xs tracking-[0.18em] uppercase text-[#A1A1AA]">{section.eyebrow}</p>
            )}
            {section.heading && (
              <h2 style={{ fontFamily: bundle.theme.fontHeading }} className="text-2xl sm:text-3xl text-white">
                {section.heading}
              </h2>
            )}
            {section.body && <p className="text-sm leading-relaxed text-[#D4D4D8]">{section.body}</p>}
            {section.ctaLabel && (
              <Link
                to={section.ctaHref || '/shop'}
                className="inline-flex items-center gap-2 px-5 py-2.5 border border-[#8A8A93] text-xs tracking-[0.14em] uppercase text-white hover:bg-white hover:text-black transition-colors"
              >
                {section.ctaLabel}
              </Link>
            )}
          </div>
        </div>
      </section>
    );
  }

  if (section.type === 'faq') {
    return (
      <section
        className={`relative z-10 overflow-hidden ${visClasses}`}
        style={{
          paddingTop: `${section.paddingTopPx ?? 40}px`,
          paddingBottom: `${section.paddingBottomPx ?? 56}px`,
        }}
      >
        <div
          style={{ maxWidth: `${bundle.theme.contentMaxWidthPx}px` }}
          className="mx-auto px-4 sm:px-8 max-w-3xl space-y-6"
        >
          {section.heading && (
            <h2 style={{ fontFamily: bundle.theme.fontHeading }} className="text-2xl sm:text-3xl text-white">
              {section.heading}
            </h2>
          )}
          <div className="divide-y divide-[#27272A] border-y border-[#27272A]">
            {(section.faqItems ?? []).map((item) => {
              const isOpen = openFaqId === item.id;
              return (
                <div key={item.id} className="py-4">
                  <button
                    type="button"
                    onClick={() => setOpenFaqId(isOpen ? null : item.id)}
                    aria-expanded={isOpen}
                    className="w-full flex items-center justify-between gap-4 text-left text-sm sm:text-base font-medium text-white cursor-pointer"
                  >
                    <span>{item.question}</span>
                    <ChevronDown
                      className={`w-4 h-4 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`}
                      aria-hidden="true"
                    />
                  </button>
                  {isOpen && <p className="mt-3 text-sm text-[#A1A1AA] leading-relaxed">{item.answer}</p>}
                </div>
              );
            })}
          </div>
        </div>
      </section>
    );
  }

  if (section.type === 'newsletter') {
    const handleSub = async (e: FormEvent) => {
      e.preventDefault();
      if (!newsletterEmail.trim()) return;
      try {
        const res = await fetch(`${API_BASE}/storefront/newsletter`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: newsletterEmail.trim() }),
        });
        if (!res.ok) throw new Error('Error');
        setNewsletterEmail('');
        setNewsletterMsg('Subscribed to ETHEREAL drop notifications.');
      } catch {
        setNewsletterMsg('Could not subscribe right now.');
      }
    };

    return (
      <section
        className={`relative z-10 border-y border-[#27272A] bg-[#0B0B0D] ${visClasses}`}
        style={{
          paddingTop: `${section.paddingTopPx ?? 48}px`,
          paddingBottom: `${section.paddingBottomPx ?? 48}px`,
        }}
      >
        <div className="mx-auto px-4 sm:px-8 max-w-xl text-center space-y-4">
          <h2 style={{ fontFamily: bundle.theme.fontHeading }} className="text-2xl text-white">
            {section.heading || 'Drop Alerts'}
          </h2>
          {section.subheading && <p className="text-sm text-[#A1A1AA]">{section.subheading}</p>}
          <form onSubmit={handleSub} className="flex flex-col sm:flex-row gap-3">
            <input
              type="email"
              required
              value={newsletterEmail}
              onChange={(e) => setNewsletterEmail(e.target.value)}
              placeholder="Email address"
              className="flex-1 h-11 px-4 bg-[#050505] border border-[#27272A] text-sm text-white placeholder:text-[#71717A] focus:outline-none focus:border-[#71717A]"
            />
            <button
              type="submit"
              className="h-11 px-6 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold tracking-[0.14em] uppercase hover:bg-white transition-colors"
            >
              {section.ctaLabel || 'Join'}
            </button>
          </form>
          {newsletterMsg && <p className="text-xs text-[#D4D4D8]">{newsletterMsg}</p>}
        </div>
      </section>
    );
  }

  if (section.type === 'testimonials') {
    const approvedReviews = products.flatMap((p) => p.reviews.map((r) => ({ ...r, productName: p.name })));
    if (approvedReviews.length === 0) return null;
    return (
      <section
        className={`relative z-10 ${visClasses}`}
        style={{
          paddingTop: `${section.paddingTopPx ?? 40}px`,
          paddingBottom: `${section.paddingBottomPx ?? 48}px`,
        }}
      >
        <div
          style={{ maxWidth: `${bundle.theme.contentMaxWidthPx}px` }}
          className="mx-auto px-4 sm:px-8 space-y-6"
        >
          <h2 style={{ fontFamily: bundle.theme.fontHeading }} className="text-2xl text-center text-white">
            {section.heading || 'Verified Wearer Notes'}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {approvedReviews.slice(0, 3).map((rev) => (
              <div key={rev.id} className="border border-[#27272A] bg-[#0D0D0F] p-5 space-y-2">
                <p className="text-xs text-[#EAB308]">{'★'.repeat(rev.rating)}</p>
                <p className="text-sm text-[#D4D4D8]">“{rev.comment}”</p>
                <p className="text-xs text-[#71717A]">
                  {rev.reviewerName} · {rev.productName}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>
    );
  }

  if (section.type === 'spacer') {
    return (
      <div
        className={visClasses}
        style={{ height: `${section.spacerHeightPx ?? 40}px` }}
        aria-hidden="true"
      />
    );
  }

  return null;
}
