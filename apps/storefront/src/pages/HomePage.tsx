import { DEFAULT_PAGES } from '@ethereal/shared';
import { useStore } from '../context/StoreContext';
import { PageSectionRenderer } from '../components/PageSectionRenderer';
import { usePageSeo } from '../components/usePageSeo';

export function HomePage() {
  const { bundle, resolveMediaUrl } = useStore();
  const homePage =
    bundle.pages.find((p) => p.slug === '/') ?? DEFAULT_PAGES.find((p) => p.slug === '/')!;

  usePageSeo({
    title: homePage.seoTitle || 'ETHEREAL — Designed to stand apart.',
    description: homePage.seoDescription,
    ogImageUrl: resolveMediaUrl(homePage.ogImageMediaId, false),
  });

  const orderedSections = [...homePage.sections].sort((a, b) => a.order - b.order);

  return (
    <div>
      {orderedSections.map((section) => (
        <PageSectionRenderer key={section.id} section={section} />
      ))}
    </div>
  );
}
