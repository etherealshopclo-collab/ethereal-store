import { useEffect } from 'react';
import { DEFAULT_PAGES } from '@ethereal/shared';
import { useStore } from '../context/StoreContext';
import { PageSectionRenderer } from '../components/PageSectionRenderer';

export function HomePage() {
  const { bundle } = useStore();
  const homePage =
    bundle.pages.find((p) => p.slug === '/') ?? DEFAULT_PAGES.find((p) => p.slug === '/')!;

  useEffect(() => {
    document.title = homePage.seoTitle || 'ETHEREAL — Designed to stand apart.';
  }, [homePage.seoTitle]);

  const orderedSections = [...homePage.sections].sort((a, b) => a.order - b.order);

  return (
    <div>
      {orderedSections.map((section) => (
        <PageSectionRenderer key={section.id} section={section} />
      ))}
    </div>
  );
}
