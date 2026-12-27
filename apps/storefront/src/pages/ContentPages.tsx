import { Link, useParams } from 'react-router-dom';
import { DEFAULT_PAGES, sanitizeSafeHref } from '@ethereal/shared';
import { useStore } from '../context/StoreContext';
import { PageSectionRenderer } from '../components/PageSectionRenderer';
import { usePageSeo } from '../components/usePageSeo';
import { SafeBannerImage, optimizeCloudinaryDeliveryUrl } from '../components/MediaImage';

function PageBanner({
  title,
  subtitle,
  bannerMediaId,
  bannerMobileMediaId,
}: {
  title: string;
  subtitle?: string;
  bannerMediaId?: string | null;
  bannerMobileMediaId?: string | null;
}) {
  const { bundle, resolveMediaUrl } = useStore();
  const rawDesktop = resolveMediaUrl(bannerMediaId, false);
  const rawMobile = resolveMediaUrl(bannerMobileMediaId, true);
  const desktopBanner = rawDesktop || rawMobile;
  const mobileBanner = rawMobile || rawDesktop;
  return (
    <section className="relative overflow-hidden border-b border-[#27272A] min-h-[180px] flex items-center">
      {(desktopBanner || mobileBanner) && (
        <div className="absolute inset-0 pointer-events-none select-none">
          {desktopBanner && (
            <SafeBannerImage
              src={optimizeCloudinaryDeliveryUrl(desktopBanner, 1200)}
              alt=""
              aria-hidden="true"
              loading="lazy"
              decoding="async"
              className="hidden md:block w-full h-full object-cover"
            />
          )}
          {(mobileBanner || desktopBanner) && (
            <SafeBannerImage
              src={optimizeCloudinaryDeliveryUrl(mobileBanner || desktopBanner || '', 1200)}
              alt=""
              aria-hidden="true"
              loading="lazy"
              decoding="async"
              className="block md:hidden w-full h-full object-cover"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-r from-black/90 via-black/60 to-black/35" />
        </div>
      )}
      <div style={{ maxWidth: `${bundle.theme.contentMaxWidthPx}px` }} className="relative z-10 w-full mx-auto px-4 sm:px-8 py-10">
        <h1 style={{ fontFamily: bundle.theme.fontHeading }} className="text-3xl sm:text-4xl text-white font-medium">
          {title}
        </h1>
        {subtitle && <p className="mt-2 text-sm sm:text-base text-[#D4D4D8]">{subtitle}</p>}
      </div>
    </section>
  );
}

export function AboutPage() {
  const { bundle, resolveMediaUrl, t } = useStore();
  const page = bundle.pages.find((p) => p.slug === '/about') ?? DEFAULT_PAGES.find((p) => p.slug === '/about')!;
  usePageSeo({
    title: page.seoTitle || 'About — ETHEREAL',
    description: page.seoDescription,
    ogImageUrl: resolveMediaUrl(page.ogImageMediaId, false),
  });

  return (
    <div className="relative z-10">
      <PageBanner
        title={page.bannerTitle || t('about.title')}
        subtitle={page.bannerSubtitle || t('about.subtitle')}
        bannerMediaId={page.bannerMediaId}
        bannerMobileMediaId={page.bannerMobileMediaId}
      />
      {page.sections.length > 0 ? (
        page.sections.map((sec) => <PageSectionRenderer key={sec.id} section={sec} />)
      ) : (
        <div className="max-w-3xl mx-auto px-4 sm:px-8 py-12 text-sm text-[#D4D4D8] leading-relaxed">
          {t('about.body')}
        </div>
      )}
    </div>
  );
}

export function ContactPage() {
  const { bundle, resolveMediaUrl, t } = useStore();
  const page = bundle.pages.find((p) => p.slug === '/contact') ?? DEFAULT_PAGES.find((p) => p.slug === '/contact');
  usePageSeo({
    title: page?.seoTitle || 'Contact — ETHEREAL',
    description: page?.seoDescription,
    ogImageUrl: resolveMediaUrl(page?.ogImageMediaId, false),
  });

  const waClean = bundle.footer.whatsappNumber.replace(/[^0-9]/g, '');

  return (
    <div className="relative z-10">
      <PageBanner
        title={page?.bannerTitle || t('contact.title')}
        subtitle={page?.bannerSubtitle || t('contact.subtitle')}
        bannerMediaId={page?.bannerMediaId}
        bannerMobileMediaId={page?.bannerMobileMediaId}
      />
      <div className="max-w-3xl mx-auto px-4 sm:px-8 py-12 space-y-6">
        <p className="text-sm sm:text-base text-[#D4D4D8] leading-relaxed">{t('contact.body')}</p>
        <div className="border border-[#27272A] bg-[#0B0B0D] p-6 space-y-3 text-sm">
          <p>
            Location: <strong className="text-white">{bundle.storeMeta.location}</strong>
          </p>
          <p>
            Instagram:{' '}
            <a
              href={sanitizeSafeHref(bundle.footer.instagramUrl) || 'https://instagram.com/ethere4l.clo'}
              target="_blank"
              rel="noreferrer"
              className="text-white underline"
            >
              {bundle.storeMeta.instagramHandle}
            </a>
          </p>
          <p>
            Email:{' '}
            <a href={`mailto:${bundle.storeMeta.contactEmail}`} className="text-white underline">
              {bundle.storeMeta.contactEmail}
            </a>
          </p>
          {waClean && (
            <p>
              WhatsApp:{' '}
              <a
                href={`https://wa.me/${waClean}`}
                target="_blank"
                rel="noreferrer"
                className="text-white underline"
              >
                Message Studio on WhatsApp
              </a>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

export function FaqPage() {
  const { bundle, resolveMediaUrl, t } = useStore();
  const page = bundle.pages.find((p) => p.slug === '/faq') ?? DEFAULT_PAGES.find((p) => p.slug === '/faq')!;
  usePageSeo({
    title: page.seoTitle || 'FAQ — ETHEREAL',
    description: page.seoDescription,
    ogImageUrl: resolveMediaUrl(page.ogImageMediaId, false),
  });

  return (
    <div className="relative z-10">
      <PageBanner
        title={page.bannerTitle || t('faq.title')}
        subtitle={page.bannerSubtitle || t('faq.subtitle')}
        bannerMediaId={page.bannerMediaId}
        bannerMobileMediaId={page.bannerMobileMediaId}
      />
      {page.sections.map((sec) => (
        <PageSectionRenderer key={sec.id} section={sec} />
      ))}
    </div>
  );
}

export function PolicyPage({
  titleKey,
  bodyKey,
  defaultTitle,
}: {
  titleKey: string;
  bodyKey: string;
  defaultTitle: string;
}) {
  const { t } = useStore();
  const title = t(titleKey, defaultTitle);
  usePageSeo({
    title: `${title} — ETHEREAL`,
    description: t(bodyKey).slice(0, 160),
    ogImageUrl: null,
  });

  return (
    <div className="relative z-10">
      <PageBanner title={title} />
      <div className="max-w-3xl mx-auto px-4 sm:px-8 py-12 space-y-4 text-sm sm:text-base text-[#D4D4D8] leading-relaxed whitespace-pre-line">
        {t(bodyKey)}
      </div>
    </div>
  );
}

export function CustomOrNotFoundPage() {
  const { slug } = useParams<{ slug: string }>();
  const { bundle, resolveMediaUrl, t } = useStore();
  const customPage = bundle.pages.find(
    (p) => p.isPublished && (p.slug === `/${slug}` || p.slug === slug)
  );

  usePageSeo({
    title: customPage ? customPage.seoTitle || customPage.title : '404 — ETHEREAL',
    description: customPage?.seoDescription,
    ogImageUrl: customPage ? resolveMediaUrl(customPage.ogImageMediaId, false) : null,
  });

  if (customPage) {
    return (
      <div className="relative z-10">
        <PageBanner
          title={customPage.bannerTitle || customPage.title}
          subtitle={customPage.bannerSubtitle}
          bannerMediaId={customPage.bannerMediaId}
          bannerMobileMediaId={customPage.bannerMobileMediaId}
        />
        {customPage.sections.map((sec) => (
          <PageSectionRenderer key={sec.id} section={sec} />
        ))}
      </div>
    );
  }

  return (
    <div className="relative z-10 max-w-xl mx-auto px-4 sm:px-8 py-24 text-center space-y-5">
      <h1 style={{ fontFamily: bundle.theme.fontHeading }} className="text-4xl text-white">
        {t('notFound.title', '404 — Page Not Found')}
      </h1>
      <p className="text-sm text-[#A1A1AA]">
        {t('notFound.body', 'The page you looked for does not exist or has moved.')}
      </p>
      <Link
        to="/"
        className="inline-block px-6 py-2.5 border border-[#71717A] text-xs uppercase tracking-[0.16em] text-white hover:bg-white hover:text-black transition-colors"
      >
        {t('notFound.cta', 'RETURN HOME')}
      </Link>
    </div>
  );
}

export function MaintenancePage() {
  const { bundle, t } = useStore();
  usePageSeo({ title: 'Maintenance — ETHEREAL', description: null, ogImageUrl: null });

  return (
    <div className="relative z-10 min-h-screen bg-[#050505] text-[#F5F5F5] flex items-center justify-center p-6">
      <div className="max-w-lg border border-[#27272A] bg-[#0B0B0D] p-8 sm:p-10 text-center space-y-4">
        <p style={{ fontFamily: bundle.theme.fontHeading }} className="text-2xl tracking-[0.2em] uppercase text-white">
          {t('brand.name', 'ETHEREAL')}
        </p>
        <h1 style={{ fontFamily: bundle.theme.fontHeading }} className="text-3xl text-white">
          {t('maintenance.title', 'Store Maintenance')}
        </h1>
        <p className="text-sm text-[#A1A1AA] leading-relaxed">
          {t('maintenance.body', 'ETHEREAL is currently preparing the next release. Please check back shortly.')}
        </p>
      </div>
    </div>
  );
}
