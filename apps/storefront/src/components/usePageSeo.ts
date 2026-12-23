import { useEffect } from 'react';

function upsertMeta(selector: string, attrs: Record<string, string>, content: string | null | undefined) {
  const existing = document.querySelector<HTMLMetaElement>(selector);
  const value = (content || '').trim();
  if (!value) {
    if (existing) existing.remove();
    return;
  }
  const el = existing ?? document.createElement('meta');
  if (!existing) {
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, v);
    }
    document.head.appendChild(el);
  }
  el.setAttribute('content', value);
}

export function usePageSeo(params: {
  title: string;
  description?: string | null;
  ogImageUrl?: string | null;
}) {
  const { title, description, ogImageUrl } = params;
  useEffect(() => {
    document.title = title;
    upsertMeta('meta[name="description"]', { name: 'description' }, description);
    upsertMeta('meta[property="og:title"]', { property: 'og:title' }, title);
    upsertMeta('meta[property="og:description"]', { property: 'og:description' }, description);
    upsertMeta('meta[property="og:image"]', { property: 'og:image' }, ogImageUrl);
  }, [title, description, ogImageUrl]);
}
