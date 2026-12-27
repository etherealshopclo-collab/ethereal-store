import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Eye,
  EyeOff,
  Globe,
  Monitor,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  Smartphone,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import {
  DEFAULT_CONTENT_STRINGS,
  DEFAULT_THEME_TOKENS,
  formatKarachiDateTime,
  type PageSection,
  type PageSectionType,
  type Product,
  type SiteBundle,
  type StorefrontPage,
} from '@ethereal/shared';
import { adminFetch, buildStorefrontUrl } from '../api';
import { ConfirmModal } from '../components/ConfirmModal';
import { MediaPickerModal, type AdminMediaRow } from '../components/MediaPickerModal';

type BuilderMode = 'builder' | 'header_footer' | 'pages_content' | 'seo';

const SECTION_TYPES: { type: PageSectionType; label: string }[] = [
  { type: 'hero', label: 'Hero Banner' },
  { type: 'featured_products', label: 'Featured Products' },
  { type: 'new_arrivals', label: 'New Arrivals' },
  { type: 'promo_banner', label: 'Promo Banner' },
  { type: 'product_collection', label: 'Product Collection' },
  { type: 'brand_intro', label: 'Brand Intro' },
  { type: 'image_text', label: 'Image + Text Split' },
  { type: 'newsletter', label: 'Newsletter Signup' },
  { type: 'testimonials', label: 'Testimonials' },
  { type: 'faq', label: 'FAQ Block' },
  { type: 'custom_content', label: 'Custom Content Block' },
  { type: 'spacer', label: 'Spacer' },
];

function hexToRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hex1: string, hex2: string): number {
  const l1 = relativeLuminance(hex1);
  const l2 = relativeLuminance(hex2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

interface MediaPickerTarget {
  label: string;
  selectedId?: string | null;
  onSelect: (mediaId: string) => void;
  onSelectAsset?: (asset: AdminMediaRow) => void;
}

const SYSTEM_SLUGS = new Set([
  '/',
  '/shop',
  '/product',
  '/about',
  '/contact',
  '/faq',
  '/shipping',
  '/returns',
  '/privacy',
  '/terms',
  '/cart',
  '/checkout',
  '/track',
]);

interface PendingConfirm {
  title: string;
  description: string;
  confirmLabel: string;
  tone: 'danger' | 'warning' | 'neutral';
  onConfirm: () => Promise<void>;
}

export function VisualBuilderAndDesign({
  mode,
  onRequireReauth,
  onDirtyChange,
}: {
  mode: BuilderMode;
  onRequireReauth: (retryAction: () => Promise<void>) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [draft, setDraft] = useState<SiteBundle | null>(null);
  const [publishedJson, setPublishedJson] = useState<string>('');
  const [savedDraftJson, setSavedDraftJson] = useState<string>('');
  const [undoStack, setUndoStack] = useState<SiteBundle[]>([]);
  const [redoStack, setRedoStack] = useState<SiteBundle[]>([]);
  const [history, setHistory] = useState<
    Array<{
      id: string;
      version_number: number;
      status: string;
      note: string;
      created_at: string;
      published_at: string | null;
      published_by: string | null;
    }>
  >([]);
  const [previewToken, setPreviewToken] = useState('');
  const [products, setProducts] = useState<Product[]>([]);
  const [selectedPageId, setSelectedPageId] = useState<string>('page-home');
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null);
  const [designSubTab, setDesignSubTab] = useState<'sections' | 'theme' | 'typography' | 'versions'>('sections');
  const [previewDevice, setPreviewDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [previewKey, setPreviewKey] = useState(0);
  const [unsavedChanges, setUnsavedChanges] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [newPageTitle, setNewPageTitle] = useState('');
  const [newPageSlug, setNewPageSlug] = useState('');
  const [contentFilter, setContentFilter] = useState('');
  const [mediaTarget, setMediaTarget] = useState<MediaPickerTarget | null>(null);
  const [confirmState, setConfirmState] = useState<PendingConfirm | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const loadAll = useCallback(async () => {
    setErr(null);
    try {
      const [bundleRes, prodRes] = await Promise.all([
        adminFetch<{
          draft: SiteBundle | null;
          published: SiteBundle | null;
          history: typeof history;
          previewToken: string;
        }>('/admin/site/bundle'),
        adminFetch<{ products: Product[] }>('/admin/products'),
      ]);
      const base = bundleRes.draft || bundleRes.published;
      if (base) {
        const serializedBase = JSON.stringify(base);
        setDraft(base);
        setSavedDraftJson(serializedBase);
        setPublishedJson(bundleRes.published ? JSON.stringify(bundleRes.published) : '');
        setUndoStack([]);
        setRedoStack([]);
        setUnsavedChanges(false);
        setSelectedPageId((prevId) => {
          const match = base.pages.find((p) => p.id === prevId) || base.pages[0];
          if (match) {
            setSelectedSectionId((prevSec) =>
              match.sections.some((s) => s.id === prevSec) ? prevSec : match.sections[0]?.id || null
            );
            return match.id;
          }
          return prevId;
        });
      }
      setHistory(bundleRes.history);
      setPreviewToken(bundleRes.previewToken);
      setProducts(prodRes.products);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to load website builder configuration.');
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    onDirtyChange?.(unsavedChanges);
  }, [unsavedChanges, onDirtyChange]);

  useEffect(() => {
    return () => {
      onDirtyChange?.(false);
    };
  }, [onDirtyChange]);

  const mutateDraft = useCallback(
    (updater: (prev: SiteBundle) => SiteBundle) => {
      setDraft((prev) => {
        if (!prev) return prev;
        const next = updater(prev);
        setUndoStack((u) => [...u.slice(-19), prev]);
        setRedoStack([]);
        setUnsavedChanges(JSON.stringify(next) !== savedDraftJson);
        return next;
      });
    },
    [savedDraftJson]
  );

  const handleUndo = () => {
    if (undoStack.length === 0 || !draft) return;
    const previous = undoStack[undoStack.length - 1];
    setUndoStack((u) => u.slice(0, -1));
    setRedoStack((r) => [...r, draft]);
    setDraft(previous);
    setUnsavedChanges(true);
  };

  const handleRedo = () => {
    if (redoStack.length === 0 || !draft) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u, draft]);
    setDraft(next);
    setUnsavedChanges(true);
  };

  const saveDraft = async () => {
    if (!draft) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await adminFetch('/admin/site/draft', {
        method: 'PUT',
        body: JSON.stringify({ bundle: draft, note: 'Updated via Admin Visual Builder' }),
      });
      setSavedDraftJson(JSON.stringify(draft));
      setUnsavedChanges(false);
      setPreviewKey((k) => k + 1);
      setMsg('Draft saved. Preview refreshed below (live customers still see published version until you Publish).');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to save draft.');
    } finally {
      setBusy(false);
    }
  };

  const publishLive = async () => {
    if (!draft) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      if (unsavedChanges) {
        await adminFetch('/admin/site/draft', {
          method: 'PUT',
          body: JSON.stringify({ bundle: draft, note: 'Pre-publish draft save' }),
        });
      }
      const res = await adminFetch<{ versionNumber: number }>('/admin/site/publish', {
        method: 'POST',
        body: JSON.stringify({ note: 'Published from ETHEREAL Admin' }),
      });
      setUnsavedChanges(false);
      setMsg(`Version v${res.versionNumber} is now live on the customer storefront.`);
      await loadAll();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Publish failed.');
    } finally {
      setBusy(false);
    }
  };

  const rollbackVersion = async (versionId: string) => {
    try {
      const res = await adminFetch<{ versionNumber: number }>('/admin/site/rollback', {
        method: 'POST',
        body: JSON.stringify({ versionId }),
      });
      setMsg(`Rolled back storefront to published snapshot v${res.versionNumber}.`);
      await loadAll();
    } catch (e: unknown) {
      const apiErr = e as { code?: string; message?: string };
      if (apiErr.code === 'REAUTH_REQUIRED') {
        onRequireReauth(() => rollbackVersion(versionId));
        return;
      }
      setErr(apiErr.message || 'Rollback failed.');
    }
  };

  const activePage = useMemo(
    () => draft?.pages.find((p) => p.id === selectedPageId) || draft?.pages[0] || null,
    [draft, selectedPageId]
  );

  const activeSection = useMemo(
    () => activePage?.sections.find((s) => s.id === selectedSectionId) || activePage?.sections[0] || null,
    [activePage, selectedSectionId]
  );

  const contrastWarnings = useMemo(() => {
    if (!draft) return [];
    const warnings: string[] = [];
    const bodyContrast = contrastRatio(draft.theme.textPrimary, draft.theme.bgPrimary);
    if (bodyContrast < 4.5) {
      warnings.push(
        `Low text-on-background contrast (${bodyContrast.toFixed(2)}:1, WCAG AA recommends >= 4.5:1) between Text Primary and Background Primary.`
      );
    }
    const btnContrast = contrastRatio(draft.theme.btnPrimaryText, draft.theme.btnPrimaryBg);
    if (btnContrast < 4.5) {
      warnings.push(
        `Low primary button contrast (${btnContrast.toFixed(2)}:1) between Button Text and Button Background.`
      );
    }
    return warnings;
  }, [draft]);

  const hasUnpublishedDraft = Boolean(publishedJson) && savedDraftJson !== publishedJson;

  const statusBadge = unsavedChanges ? (
    <span className="px-2 py-0.5 text-[10px] uppercase tracking-wider border border-[#EAB308]/60 bg-[#EAB308]/10 text-[#FDE047]">
      Unsaved Edits
    </span>
  ) : hasUnpublishedDraft ? (
    <span className="px-2 py-0.5 text-[10px] uppercase tracking-wider border border-[#3B82F6]/60 bg-[#3B82F6]/10 text-[#93C5FD]">
      Unpublished Draft Changes
    </span>
  ) : (
    <span className="px-2 py-0.5 text-[10px] uppercase tracking-wider border border-[#22C55E]/50 bg-[#22C55E]/10 text-[#86EFAC]">
      Live In Sync
    </span>
  );

  const runConfirm = async (fn: () => Promise<void>) => {
    setConfirmBusy(true);
    try {
      await fn();
    } finally {
      setConfirmBusy(false);
    }
  };

  const confirmModalEl = (
    <ConfirmModal
      open={Boolean(confirmState)}
      title={confirmState?.title || ''}
      description={confirmState?.description || ''}
      confirmLabel={confirmState?.confirmLabel}
      tone={confirmState?.tone}
      busy={confirmBusy}
      onConfirm={() => confirmState?.onConfirm()}
      onCancel={() => setConfirmState(null)}
    />
  );

  if (!draft) {
    return <p className="text-xs text-[#A1A1AA]">Loading ETHEREAL site configuration...</p>;
  }

  const updatePage = (pageId: string, fn: (p: StorefrontPage) => StorefrontPage) => {
    mutateDraft((prev) => ({
      ...prev,
      pages: prev.pages.map((p) => (p.id === pageId ? fn(p) : p)),
    }));
  };

  const updateSection = (pageId: string, sectionId: string, fn: (s: PageSection) => PageSection) => {
    updatePage(pageId, (page) => ({
      ...page,
      sections: page.sections.map((s) => (s.id === sectionId ? fn(s) : s)),
    }));
  };

  const addSection = (type: PageSectionType) => {
    if (!activePage) return;
    const newId = `sec-${Date.now().toString(36)}`;
    const nextSec: PageSection = {
      id: newId,
      type,
      visible: true,
      visibleDesktop: true,
      visibleMobile: true,
      order: activePage.sections.length + 1,
      eyebrow: type === 'hero' ? 'WEAR THE DARKNESS' : '',
      heading:
        type === 'featured_products'
          ? 'FEATURED PRODUCTS'
          : type === 'new_arrivals'
          ? 'NEW ARRIVALS'
          : type === 'promo_banner'
          ? 'LIMITED RELEASE'
          : 'ETHEREAL SECTION',
      subheading: 'Designed to stand apart.',
      body: 'Update this section copy and imagery in the Visual Builder.',
      ctaLabel: 'SHOP NOW',
      ctaHref: '/shop',
      productIds: type === 'featured_products' ? products.slice(0, 2).map((p) => p.id) : [],
      maxProducts: 4,
      columnsDesktop: type === 'featured_products' ? 2 : 4,
      backgroundFocalPoint: 'center center',
      backgroundFit: 'cover',
      overlayOpacity: 0.45,
      spacerHeightPx: 48,
      ...(type === 'hero'
        ? {
            sliceAnimationEnabled: true,
            katanaEnabled: true,
            frontMediaMode: 'image' as const,
            frontImageUrl: '',
            frontImageAlt: 'ETHEREAL',
            heroLogoImageUrl: '',
            heroLogoAlt: 'ETHEREAL',
            frontText: 'ETHEREAL',
            frontLogoMaxWidthDesktop: 860,
            frontLogoMaxWidthMobile: 340,
            frontLogoOffsetY: 0,
            heroLogoMaxWidthDesktop: 860,
            heroLogoMaxWidthMobile: 340,
            heroLogoOffsetY: 0,
            sparkCount: 220,
            splitDistanceVw: 65,
            revealBackgroundImageUrl: '',
            revealBackgroundMobileImageUrl: '',
            revealOverlayOpacity: 0.62,
            revealBackgroundBlurPx: 0,
            revealBackgroundParallax: true,
            scrollCueText: 'SCROLL TO UNSHEATHE',
            katanaFlashEnabled: true,
            katanaFlash: true,
            screenShakeEnabled: true,
            screenShake: true,
            dustIntensity: 'medium' as const,
            ambientAshEnabled: true,
            ashEnabled: true,
            ashCount: 78,
            ashSpeed: 1.0,
            ashWind: 0.35,
            ashOpacity: 0.72,
            marqueeEnabled: true,
            marqueeSpeedSeconds: 28,
            marqueeItems: [
              '240 GSM HEAVYWEIGHT COTTON',
              'NATIONWIDE PAKISTAN SHIPPING',
              'CASH ON DELIVERY, JAZZCASH & EASYPAISA',
              'LIMITED ARCHIVE DROPS',
              'DISPATCHED FROM KARACHI',
            ],
          }
        : {}),
    };
    updatePage(activePage.id, (p) => ({
      ...p,
      sections: [...p.sections, nextSec],
    }));
    setSelectedSectionId(newId);
  };

  const moveSection = (index: number, delta: -1 | 1) => {
    if (!activePage) return;
    const target = index + delta;
    if (target < 0 || target >= activePage.sections.length) return;
    updatePage(activePage.id, (p) => {
      const next = [...p.sections];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return {
        ...p,
        sections: next.map((s, idx) => ({ ...s, order: idx + 1 })),
      };
    });
  };

  const previewUrl = buildStorefrontUrl(
    `${activePage?.slug === '/' ? '/' : activePage?.slug || '/'}?preview=draft${
      previewToken ? `&previewToken=${encodeURIComponent(previewToken)}` : ''
    }&v=${previewKey}`
  );

  // Header & Footer Designer (Section 9)
  if (mode === 'header_footer') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
                11. Header &amp; Footer
              </h1>
              {statusBadge}
            </div>
            <p className="text-xs text-[#A1A1AA]">
              Edit navigation links, announcement bar, brand logos, trust strip, and social handles.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void saveDraft()}
              className="px-4 py-2 border border-[#3F3F46] text-xs text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" /> Save Draft
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void publishLive()}
              className="px-4 py-2 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5" /> Publish Live
            </button>
          </div>
        </div>

        {msg && <div className="border border-[#22C55E]/50 bg-[#22C55E]/10 p-3 text-xs text-[#86EFAC]">{msg}</div>}
        {err && <div className="border border-[#EF4444]/50 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">{err}</div>}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-4">
            <h2 className="text-sm font-semibold text-white">Header & Announcement Bar</h2>
            <div className="flex flex-wrap gap-4 text-xs text-[#D4D4D8]">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={draft.header.sticky}
                  onChange={(e) => mutateDraft((p) => ({ ...p, header: { ...p.header, sticky: e.target.checked } }))}
                />
                Sticky Header
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={draft.header.showAnnouncementBar}
                  onChange={(e) =>
                    mutateDraft((p) => ({ ...p, header: { ...p.header, showAnnouncementBar: e.target.checked } }))
                  }
                />
                Show Announcement Bar
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={draft.header.showSearchIcon}
                  onChange={(e) =>
                    mutateDraft((p) => ({ ...p, header: { ...p.header, showSearchIcon: e.target.checked } }))
                  }
                />
                Search Icon
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={draft.header.showCartIcon}
                  onChange={(e) =>
                    mutateDraft((p) => ({ ...p, header: { ...p.header, showCartIcon: e.target.checked } }))
                  }
                />
                Cart Icon
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[#A1A1AA] mb-1">Announcement Text</label>
                <input
                  type="text"
                  value={draft.header.announcementText}
                  onChange={(e) =>
                    mutateDraft((p) => ({ ...p, header: { ...p.header, announcementText: e.target.value } }))
                  }
                  className="w-full h-9 px-3 bg-[#050505] border border-[#27272A] text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#A1A1AA] mb-1">Announcement Link</label>
                <input
                  type="text"
                  value={draft.header.announcementHref}
                  onChange={(e) =>
                    mutateDraft((p) => ({ ...p, header: { ...p.header, announcementHref: e.target.value } }))
                  }
                  className="w-full h-9 px-3 bg-[#050505] border border-[#27272A] text-xs text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-[#27272A]">
              <div className="border border-[#27272A] p-2 space-y-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setMediaTarget({
                      label: 'Main Logo Image (Desktop & Mobile)',
                      selectedId: draft.header.desktopLogoMediaId,
                      onSelect: (id) =>
                        mutateDraft((p) => ({ ...p, header: { ...p.header, desktopLogoMediaId: id } })),
                    })
                  }
                  className="w-full text-left cursor-pointer hover:text-white"
                >
                  <span className="block text-[10px] text-[#A1A1AA]">Main Image (Desktop &amp; Mobile)</span>
                  <span className="text-[11px] text-white truncate block">
                    {draft.header.desktopLogoMediaId || 'Wordmark Text'}
                  </span>
                </button>
                {draft.header.desktopLogoMediaId && (
                  <button
                    type="button"
                    onClick={() =>
                      mutateDraft((p) => ({ ...p, header: { ...p.header, desktopLogoMediaId: null } }))
                    }
                    className="text-[10px] text-[#FCA5A5] hover:underline cursor-pointer"
                  >
                    Clear / Revert to Text
                  </button>
                )}
              </div>

              <div className="border border-[#27272A] p-2 space-y-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setMediaTarget({
                      label: 'Mobile Override (Optional — leave blank to auto-use Main Image)',
                      selectedId: draft.header.mobileLogoMediaId,
                      onSelect: (id) =>
                        mutateDraft((p) => ({ ...p, header: { ...p.header, mobileLogoMediaId: id } })),
                    })
                  }
                  className="w-full text-left cursor-pointer hover:text-white"
                >
                  <span className="block text-[10px] text-[#A1A1AA]">Mobile Override (Optional)</span>
                  <span className="text-[11px] text-white truncate block">
                    {draft.header.mobileLogoMediaId || 'Auto-use Main Image'}
                  </span>
                </button>
                {draft.header.mobileLogoMediaId && (
                  <button
                    type="button"
                    onClick={() =>
                      mutateDraft((p) => ({ ...p, header: { ...p.header, mobileLogoMediaId: null } }))
                    }
                    className="text-[10px] text-[#FCA5A5] hover:underline cursor-pointer"
                  >
                    Clear / Revert to Text
                  </button>
                )}
              </div>

              <div className="border border-[#27272A] p-2 space-y-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setMediaTarget({
                      label: 'Browser Favicon',
                      selectedId: draft.header.faviconMediaId,
                      onSelect: (id) =>
                        mutateDraft((p) => ({ ...p, header: { ...p.header, faviconMediaId: id } })),
                    })
                  }
                  className="w-full text-left cursor-pointer hover:text-white"
                >
                  <span className="block text-[10px] text-[#A1A1AA]">Favicon</span>
                  <span className="text-[11px] text-white truncate block">
                    {draft.header.faviconMediaId || 'Default'}
                  </span>
                </button>
                {draft.header.faviconMediaId && (
                  <button
                    type="button"
                    onClick={() =>
                      mutateDraft((p) => ({ ...p, header: { ...p.header, faviconMediaId: null } }))
                    }
                    className="text-[10px] text-[#FCA5A5] hover:underline cursor-pointer"
                  >
                    Clear / Remove Icon
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-2 pt-2 border-t border-[#27272A]">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-white">Navigation Links</h3>
                <button
                  type="button"
                  onClick={() =>
                    mutateDraft((p) => ({
                      ...p,
                      header: {
                        ...p.header,
                        navLinks: [
                          ...p.header.navLinks,
                          { id: `nav-${Date.now().toString(36)}`, label: 'New Link', href: '/shop', visible: true },
                        ],
                      },
                    }))
                  }
                  className="text-xs text-[#EAEAEA] hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> Add Link
                </button>
              </div>
              {draft.header.navLinks.map((link, idx) => (
                <div key={link.id} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center border border-[#1C1C21] sm:border-0 p-2 sm:p-0">
                  <input
                    type="text"
                    value={link.label}
                    onChange={(e) =>
                      mutateDraft((p) => ({
                        ...p,
                        header: {
                          ...p.header,
                          navLinks: p.header.navLinks.map((n) => (n.id === link.id ? { ...n, label: e.target.value } : n)),
                        },
                      }))
                    }
                    className="sm:col-span-4 h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                  />
                  <input
                    type="text"
                    value={link.href}
                    onChange={(e) =>
                      mutateDraft((p) => ({
                        ...p,
                        header: {
                          ...p.header,
                          navLinks: p.header.navLinks.map((n) => (n.id === link.id ? { ...n, href: e.target.value } : n)),
                        },
                      }))
                    }
                    className="sm:col-span-5 h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                  />
                  <div className="sm:col-span-3 flex items-center justify-between gap-2">
                    <label className="text-[11px] text-[#A1A1AA] flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={link.visible}
                        onChange={(e) =>
                          mutateDraft((p) => ({
                            ...p,
                            header: {
                              ...p.header,
                              navLinks: p.header.navLinks.map((n) =>
                                n.id === link.id ? { ...n, visible: e.target.checked } : n
                              ),
                            },
                          }))
                        }
                      />
                      Show
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmState({
                          title: `Remove Navigation Link "${link.label}"?`,
                          description: 'This removes the link from the draft header menu. Publish Live to apply to customers.',
                          confirmLabel: 'Remove Link',
                          tone: 'warning',
                          onConfirm: async () => {
                            mutateDraft((p) => ({
                              ...p,
                              header: {
                                ...p.header,
                                navLinks: p.header.navLinks.filter((_, i) => i !== idx),
                              },
                            }));
                            setConfirmState(null);
                          },
                        })
                      }
                      className="text-[#FCA5A5] hover:text-[#EF4444] cursor-pointer p-1"
                      title="Delete nav link"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-4">
            <h2 className="text-sm font-semibold text-white">Footer, Social Links & Trust Strip</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-[#A1A1AA] mb-1">Center Tagline</label>
                <input
                  type="text"
                  value={draft.footer.tagline}
                  onChange={(e) => mutateDraft((p) => ({ ...p, footer: { ...p.footer, tagline: e.target.value } }))}
                  className="w-full h-9 px-3 bg-[#050505] border border-[#27272A] text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#A1A1AA] mb-1">Copyright Text</label>
                <input
                  type="text"
                  value={draft.footer.copyrightText}
                  onChange={(e) =>
                    mutateDraft((p) => ({ ...p, footer: { ...p.footer, copyrightText: e.target.value } }))
                  }
                  className="w-full h-9 px-3 bg-[#050505] border border-[#27272A] text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#A1A1AA] mb-1">Instagram URL</label>
                <input
                  type="text"
                  value={draft.footer.instagramUrl}
                  onChange={(e) =>
                    mutateDraft((p) => ({ ...p, footer: { ...p.footer, instagramUrl: e.target.value } }))
                  }
                  className="w-full h-9 px-3 bg-[#050505] border border-[#27272A] text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#A1A1AA] mb-1">TikTok URL</label>
                <input
                  type="text"
                  value={draft.footer.tiktokUrl}
                  onChange={(e) => mutateDraft((p) => ({ ...p, footer: { ...p.footer, tiktokUrl: e.target.value } }))}
                  className="w-full h-9 px-3 bg-[#050505] border border-[#27272A] text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#A1A1AA] mb-1">YouTube URL</label>
                <input
                  type="text"
                  value={draft.footer.youtubeUrl}
                  onChange={(e) =>
                    mutateDraft((p) => ({ ...p, footer: { ...p.footer, youtubeUrl: e.target.value } }))
                  }
                  className="w-full h-9 px-3 bg-[#050505] border border-[#27272A] text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#A1A1AA] mb-1">WhatsApp Follow-up Number</label>
                <input
                  type="text"
                  placeholder="923001234567"
                  value={draft.footer.whatsappNumber}
                  onChange={(e) =>
                    mutateDraft((p) => ({ ...p, footer: { ...p.footer, whatsappNumber: e.target.value } }))
                  }
                  className="w-full h-9 px-3 bg-[#050505] border border-[#27272A] text-xs text-white"
                />
              </div>
            </div>

            <div className="flex items-center gap-4 pt-2 border-t border-[#27272A] text-xs text-[#D4D4D8]">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={draft.footer.trustStrip.visible}
                  onChange={(e) =>
                    mutateDraft((p) => ({
                      ...p,
                      footer: { ...p.footer, trustStrip: { ...p.footer.trustStrip, visible: e.target.checked } },
                    }))
                  }
                />
                Show 3-Column Trust Strip
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={draft.footer.showNewsletter}
                  onChange={(e) =>
                    mutateDraft((p) => ({ ...p, footer: { ...p.footer, showNewsletter: e.target.checked } }))
                  }
                />
                Show Footer Newsletter
              </label>
            </div>

            <div className="space-y-2">
              {draft.footer.trustStrip.items.map((item) => (
                <div key={item.id} className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={item.title}
                    onChange={(e) =>
                      mutateDraft((p) => ({
                        ...p,
                        footer: {
                          ...p.footer,
                          trustStrip: {
                            ...p.footer.trustStrip,
                            items: p.footer.trustStrip.items.map((t) =>
                              t.id === item.id ? { ...t, title: e.target.value } : t
                            ),
                          },
                        },
                      }))
                    }
                    className="h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                  />
                  <input
                    type="text"
                    value={item.subtitle}
                    onChange={(e) =>
                      mutateDraft((p) => ({
                        ...p,
                        footer: {
                          ...p.footer,
                          trustStrip: {
                            ...p.footer.trustStrip,
                            items: p.footer.trustStrip.items.map((t) =>
                              t.id === item.id ? { ...t, subtitle: e.target.value } : t
                            ),
                          },
                        },
                      }))
                    }
                    className="h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                  />
                </div>
              ))}
            </div>
          </div>
        </div>

        <MediaPickerModal
          open={Boolean(mediaTarget)}
          title={mediaTarget?.label || 'Choose Media'}
          selectedId={mediaTarget?.selectedId}
          onClose={() => setMediaTarget(null)}
          onSelect={(asset) => {
            if (mediaTarget) {
              mutateDraft((p) => ({
                ...p,
                mediaMap: {
                  ...p.mediaMap,
                  [asset.id]: {
                    id: asset.id,
                    key: asset.storage_key,
                    url: asset.url,
                    mimeType: asset.mime_type,
                    sizeBytes: asset.size_bytes,
                    width: 0,
                    height: 0,
                    sha256: '',
                    altText: asset.alt_text,
                    focalPoint: asset.focal_point,
                    objectFit: asset.object_fit === 'contain' ? 'contain' : 'cover',
                    storageProvider: asset.storage_provider,
                    cloudinaryPublicId: asset.cloudinary_public_id ?? null,
                    createdAt: asset.created_at,
                  },
                },
              }));
              mediaTarget.onSelect(asset.id);
            }
          }}
        />
        {confirmModalEl}
      </div>
    );
  }

  // Pages & Content Keys Editor (Section 10)
  if (mode === 'pages_content') {
    const allKeys = Array.from(
      new Set([...Object.keys(DEFAULT_CONTENT_STRINGS), ...Object.keys(draft.content)])
    ).filter((k) => !contentFilter.trim() || k.toLowerCase().includes(contentFilter.trim().toLowerCase()));

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
                12. Pages &amp; Content
              </h1>
              {statusBadge}
            </div>
            <p className="text-xs text-[#A1A1AA]">
              Create, rename, or remove custom pages, edit page banners, and customize every storefront copy string.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void saveDraft()}
              className="px-4 py-2 border border-[#3F3F46] text-xs text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" /> Save Draft
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void publishLive()}
              className="px-4 py-2 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5" /> Publish Live
            </button>
          </div>
        </div>

        {msg && <div className="border border-[#22C55E]/50 bg-[#22C55E]/10 p-3 text-xs text-[#86EFAC]">{msg}</div>}
        {err && <div className="border border-[#EF4444]/50 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">{err}</div>}

        {/* Create Custom Page */}
        <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-3">
          <h2 className="text-sm font-semibold text-white">Create Custom Page</h2>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              placeholder="Title (e.g. Lookbook)"
              value={newPageTitle}
              onChange={(e) => setNewPageTitle(e.target.value)}
              className="flex-1 h-9 px-3 bg-[#050505] border border-[#27272A] text-xs text-white"
            />
            <input
              type="text"
              placeholder="/lookbook"
              value={newPageSlug}
              onChange={(e) => setNewPageSlug(e.target.value)}
              className="sm:w-48 h-9 px-3 bg-[#050505] border border-[#27272A] text-xs text-white"
            />
            <button
              type="button"
              onClick={() => {
                if (!newPageTitle.trim()) return;
                const slug =
                  '/' +
                  (newPageSlug.trim() || newPageTitle.trim())
                    .toLowerCase()
                    .replace(/^\/+/, '')
                    .replace(/[^a-z0-9-]+/g, '-');
                if (draft.pages.some((pg) => pg.slug.toLowerCase() === slug.toLowerCase())) {
                  setErr(`A page with slug "${slug}" already exists.`);
                  return;
                }
                const id = `page-${Date.now().toString(36)}`;
                mutateDraft((prev) => ({
                  ...prev,
                  pages: [
                    ...prev.pages,
                    {
                      id,
                      slug,
                      title: newPageTitle.trim(),
                      pageType: 'custom',
                      isPublished: true,
                      seoTitle: `${newPageTitle.trim()} — ETHEREAL`,
                      seoDescription: newPageTitle.trim(),
                      ogImageMediaId: null,
                      bannerMediaId: null,
                      bannerMobileMediaId: null,
                      bannerTitle: newPageTitle.trim().toUpperCase(),
                      bannerSubtitle: '',
                      sections: [
                        {
                          id: `sec-${Date.now().toString(36)}`,
                          type: 'brand_intro',
                          visible: true,
                          visibleDesktop: true,
                          visibleMobile: true,
                          order: 1,
                          heading: newPageTitle.trim(),
                          body: 'Add your lookbook or brand story content here.',
                        },
                      ],
                    },
                  ],
                }));
                setSelectedPageId(id);
                setNewPageTitle('');
                setNewPageSlug('');
                setErr(null);
                setMsg(`Created draft page "${newPageTitle.trim()}" (${slug}). Save Draft or Publish Live.`);
              }}
              className="px-4 h-9 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase cursor-pointer hover:bg-white inline-flex items-center justify-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> Add Page
            </button>
          </div>
        </div>

        <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-4">
          <h2 className="text-sm font-semibold text-white">Pages, Banner Images &amp; Titles</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {draft.pages.map((page) => {
              const isCustom = page.pageType === 'custom' && !SYSTEM_SLUGS.has(page.slug.toLowerCase());
              return (
                <div key={page.id} className="border border-[#27272A] bg-[#111114] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">
                      {page.title} <span className="text-[#71717A]">({page.slug})</span>
                      {!isCustom && <span className="ml-2 text-[10px] uppercase text-[#71717A]">System</span>}
                    </span>
                    <div className="flex items-center gap-2.5">
                      <label className="text-[11px] text-[#A1A1AA] flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={page.isPublished}
                          onChange={(e) => updatePage(page.id, (p) => ({ ...p, isPublished: e.target.checked }))}
                        />
                        Published
                      </label>
                      {isCustom && (
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmState({
                              title: `Delete Custom Page "${page.title}"?`,
                              description: `This removes "${page.slug}" from the draft bundle. Publish Live to apply to the storefront.`,
                              confirmLabel: 'Delete Page',
                              tone: 'danger',
                              onConfirm: async () => {
                                mutateDraft((prev) => ({
                                  ...prev,
                                  pages: prev.pages.filter((pg) => pg.id !== page.id),
                                }));
                                if (selectedPageId === page.id) {
                                  setSelectedPageId(draft.pages[0]?.id || 'page-home');
                                }
                                setConfirmState(null);
                              },
                            })
                          }
                          className="p-1 border border-[#3F3F46] text-[#FCA5A5] hover:border-[#EF4444] cursor-pointer"
                          title="Delete custom page"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  {isCustom && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        placeholder="Page Title"
                        value={page.title}
                        onChange={(e) => updatePage(page.id, (p) => ({ ...p, title: e.target.value }))}
                        className="h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                      />
                      <input
                        type="text"
                        placeholder="/custom-slug"
                        value={page.slug}
                        onChange={(e) => {
                          const raw = e.target.value;
                          const cleaned = '/' + raw.toLowerCase().replace(/^\/+/, '').replace(/[^a-z0-9-]+/g, '-');
                          updatePage(page.id, (p) => ({ ...p, slug: cleaned }));
                        }}
                        className="h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white font-mono"
                      />
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="Banner Title"
                      value={page.bannerTitle}
                      onChange={(e) => updatePage(page.id, (p) => ({ ...p, bannerTitle: e.target.value }))}
                      className="h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                    />
                    <input
                      type="text"
                      placeholder="Banner Subtitle"
                      value={page.bannerSubtitle}
                      onChange={(e) => updatePage(page.id, (p) => ({ ...p, bannerSubtitle: e.target.value }))}
                      className="h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setMediaTarget({
                            label: `${page.title} Main Image (Desktop & Mobile)`,
                            selectedId: page.bannerMediaId,
                            onSelect: (id) => updatePage(page.id, (p) => ({ ...p, bannerMediaId: id })),
                          })
                        }
                        className="flex-1 min-w-0 px-2 py-1.5 border border-[#3F3F46] text-[#D4D4D8] hover:border-white text-left truncate cursor-pointer"
                      >
                        Main Image: {page.bannerMediaId || 'None'}
                      </button>
                      {page.bannerMediaId && (
                        <button
                          type="button"
                          onClick={() => updatePage(page.id, (p) => ({ ...p, bannerMediaId: null }))}
                          className="px-2 py-1.5 border border-[#27272A] text-[#FCA5A5] hover:border-[#EF4444] cursor-pointer"
                          title="Clear main banner image"
                        >
                          ×
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setMediaTarget({
                            label: `${page.title} Mobile Override (Optional — leave blank to auto-use Main Image)`,
                            selectedId: page.bannerMobileMediaId,
                            onSelect: (id) => updatePage(page.id, (p) => ({ ...p, bannerMobileMediaId: id })),
                          })
                        }
                        className="flex-1 min-w-0 px-2 py-1.5 border border-[#3F3F46] text-[#D4D4D8] hover:border-white text-left truncate cursor-pointer"
                      >
                        Mobile Override: {page.bannerMobileMediaId || 'Auto-use Main Image'}
                      </button>
                      {page.bannerMobileMediaId && (
                        <button
                          type="button"
                          onClick={() => updatePage(page.id, (p) => ({ ...p, bannerMobileMediaId: null }))}
                          className="px-2 py-1.5 border border-[#27272A] text-[#FCA5A5] hover:border-[#EF4444] cursor-pointer"
                          title="Clear mobile banner"
                        >
                          ×
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-white">Storefront Text Strings ({allKeys.length} keys)</h2>
            <input
              type="text"
              placeholder="Filter key (e.g. home., checkout., policies.)..."
              value={contentFilter}
              onChange={(e) => setContentFilter(e.target.value)}
              className="h-9 px-3 bg-[#050505] border border-[#27272A] text-xs text-white w-full sm:w-72"
            />
          </div>
          <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
            {allKeys.map((key) => (
              <div key={key} className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center border-b border-[#1C1C21] pb-2">
                <code className="md:col-span-4 text-[11px] text-[#A1A1AA] break-all">{key}</code>
                <input
                  type="text"
                  value={draft.content[key] ?? DEFAULT_CONTENT_STRINGS[key] ?? ''}
                  onChange={(e) =>
                    mutateDraft((p) => ({
                      ...p,
                      content: { ...p.content, [key]: e.target.value },
                    }))
                  }
                  className="md:col-span-8 h-8 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
                />
              </div>
            ))}
          </div>
        </div>

        <MediaPickerModal
          open={Boolean(mediaTarget)}
          title={mediaTarget?.label || 'Choose Banner Image'}
          selectedId={mediaTarget?.selectedId}
          onClose={() => setMediaTarget(null)}
          onSelect={(asset) => {
            if (mediaTarget) {
              mutateDraft((p) => ({
                ...p,
                mediaMap: {
                  ...p.mediaMap,
                  [asset.id]: {
                    id: asset.id,
                    key: asset.storage_key,
                    url: asset.url,
                    mimeType: asset.mime_type,
                    sizeBytes: asset.size_bytes,
                    width: 0,
                    height: 0,
                    sha256: '',
                    altText: asset.alt_text,
                    focalPoint: asset.focal_point,
                    objectFit: asset.object_fit === 'contain' ? 'contain' : 'cover',
                    storageProvider: asset.storage_provider,
                    cloudinaryPublicId: asset.cloudinary_public_id ?? null,
                    createdAt: asset.created_at,
                  },
                },
              }));
              mediaTarget.onSelect(asset.id);
            }
          }}
        />
        {confirmModalEl}
      </div>
    );
  }

  // SEO Manager (Section 12)
  if (mode === 'seo') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
                13. SEO Settings
              </h1>
              {statusBadge}
            </div>
            <p className="text-xs text-[#A1A1AA]">
              Per-page meta titles, descriptions, social share OG images, and live sitemap/robots links.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href="/api/storefront/sitemap.xml"
              target="_blank"
              rel="noreferrer"
              className="px-3 py-2 border border-[#3F3F46] text-xs text-[#D4D4D8] hover:text-white"
            >
              View sitemap.xml
            </a>
            <a
              href="/api/storefront/robots.txt"
              target="_blank"
              rel="noreferrer"
              className="px-3 py-2 border border-[#3F3F46] text-xs text-[#D4D4D8] hover:text-white"
            >
              View robots.txt
            </a>
            <button
              type="button"
              onClick={() => void saveDraft()}
              className="px-4 py-2 border border-[#3F3F46] text-xs text-white cursor-pointer"
            >
              Save Draft
            </button>
            <button
              type="button"
              onClick={() => void publishLive()}
              className="px-4 py-2 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase cursor-pointer"
            >
              Publish
            </button>
          </div>
        </div>

        {msg && <div className="border border-[#22C55E]/50 bg-[#22C55E]/10 p-3 text-xs text-[#86EFAC]">{msg}</div>}
        {err && <div className="border border-[#EF4444]/50 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">{err}</div>}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {draft.pages.map((page) => (
            <div key={page.id} className="border border-[#27272A] bg-[#0B0B0D] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-white">{page.title}</h2>
                <code className="text-[11px] text-[#71717A]">{page.slug}</code>
              </div>
              <div>
                <label className="block text-[11px] text-[#A1A1AA] mb-1">SEO Title</label>
                <input
                  type="text"
                  value={page.seoTitle}
                  onChange={(e) => updatePage(page.id, (p) => ({ ...p, seoTitle: e.target.value }))}
                  className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#A1A1AA] mb-1">Meta Description</label>
                <textarea
                  rows={2}
                  value={page.seoDescription}
                  onChange={(e) => updatePage(page.id, (p) => ({ ...p, seoDescription: e.target.value }))}
                  className="w-full p-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setMediaTarget({
                      label: `${page.title} OpenGraph Image`,
                      selectedId: page.ogImageMediaId,
                      onSelect: (id) => updatePage(page.id, (p) => ({ ...p, ogImageMediaId: id })),
                    })
                  }
                  className="px-3 py-1.5 border border-[#3F3F46] text-[11px] text-[#D4D4D8] hover:border-white cursor-pointer"
                >
                  OG Social Image: {page.ogImageMediaId || 'None'}
                </button>
                {page.ogImageMediaId && (
                  <button
                    type="button"
                    onClick={() => updatePage(page.id, (p) => ({ ...p, ogImageMediaId: null }))}
                    className="px-2.5 py-1.5 border border-[#27272A] text-[11px] text-[#FCA5A5] hover:border-[#EF4444] cursor-pointer"
                  >
                    Clear OG Image
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        <MediaPickerModal
          open={Boolean(mediaTarget)}
          title={mediaTarget?.label || 'Choose OG Image'}
          selectedId={mediaTarget?.selectedId}
          onClose={() => setMediaTarget(null)}
          onSelect={(asset) => {
            if (mediaTarget) {
              mutateDraft((p) => ({
                ...p,
                mediaMap: {
                  ...p.mediaMap,
                  [asset.id]: {
                    id: asset.id,
                    key: asset.storage_key,
                    url: asset.url,
                    mimeType: asset.mime_type,
                    sizeBytes: asset.size_bytes,
                    width: 0,
                    height: 0,
                    sha256: '',
                    altText: asset.alt_text,
                    focalPoint: asset.focal_point,
                    objectFit: asset.object_fit === 'contain' ? 'contain' : 'cover',
                    storageProvider: asset.storage_provider,
                    cloudinaryPublicId: asset.cloudinary_public_id ?? null,
                    createdAt: asset.created_at,
                  },
                },
              }));
              mediaTarget.onSelect(asset.id);
            }
          }}
        />
      </div>
    );
  }

  // Primary Visual Builder (Section 8)
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#27272A] pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
              10. Visual Builder
            </h1>
            {statusBadge}
          </div>
          <p className="text-xs text-[#A1A1AA]">
            Edit Home featured products, backgrounds, theme colors, typography, and page sections with draft preview.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
            className="px-2.5 py-2 border border-[#27272A] text-xs text-[#D4D4D8] disabled:opacity-40 cursor-pointer"
            title="Undo"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={redoStack.length === 0}
            onClick={handleRedo}
            className="px-2.5 py-2 border border-[#27272A] text-xs text-[#D4D4D8] disabled:opacity-40 cursor-pointer"
            title="Redo"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void saveDraft()}
            className="px-4 py-2 border border-[#3F3F46] text-xs text-white hover:border-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save Draft</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void publishLive()}
            className="px-4 py-2 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase tracking-wider hover:bg-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Globe className="w-3.5 h-3.5" />
            <span>Publish Live</span>
          </button>
        </div>
      </div>

      {msg && <div className="border border-[#22C55E]/50 bg-[#22C55E]/10 p-3 text-xs text-[#86EFAC]">{msg}</div>}
      {err && <div className="border border-[#EF4444]/50 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">{err}</div>}
      {contrastWarnings.length > 0 && (
        <div className="border border-[#EAB308]/50 bg-[#EAB308]/10 p-3 text-xs text-[#FDE047] space-y-1">
          {contrastWarnings.map((w, idx) => (
            <p key={idx}>{w}</p>
          ))}
        </div>
      )}

      {/* Sub-navigation inside Visual Builder */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {[
            { id: 'sections', label: 'Pages & Sections' },
            { id: 'theme', label: 'Colors & Backgrounds' },
            { id: 'typography', label: 'Typography & Layout' },
            { id: 'versions', label: `Versions (${history.length})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setDesignSubTab(t.id as typeof designSubTab)}
              className={`px-3 py-1.5 text-xs border cursor-pointer ${
                designSubTab === t.id
                  ? 'border-white bg-[#18181C] text-white'
                  : 'border-[#27272A] text-[#A1A1AA] hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span className="text-[#71717A]">Page:</span>
          <select
            value={activePage?.id || ''}
            onChange={(e) => {
              const p = draft.pages.find((pg) => pg.id === e.target.value);
              setSelectedPageId(e.target.value);
              setSelectedSectionId(p?.sections[0]?.id || null);
            }}
            className="h-8 px-2 bg-[#0B0B0D] border border-[#27272A] text-white text-xs"
          >
            {draft.pages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title} ({p.slug})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Main Split Workspace: Controls + Live Storefront Preview */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-5 border border-[#27272A] bg-[#0B0B0D] p-4 space-y-4 max-h-[82vh] overflow-y-auto">
          {designSubTab === 'sections' && activePage && (
            <>
              <p className="border-b border-[#27272A] pb-2.5 text-[11px] text-[#71717A]">
                Create, rename, or remove custom pages inside <strong className="text-[#D4D4D8]">12. Pages &amp; Content</strong>.
              </p>

              {/* Section Order List */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-white">Sections on {activePage.title}</p>
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) {
                        addSection(e.target.value as PageSectionType);
                        e.target.value = '';
                      }
                    }}
                    className="h-7 px-2 bg-[#111114] border border-[#3F3F46] text-[11px] text-white"
                  >
                    <option value="" disabled>
                      + Add Section...
                    </option>
                    {SECTION_TYPES.map((st) => (
                      <option key={st.type} value={st.type}>
                        {st.label}
                      </option>
                    ))}
                  </select>
                </div>

                {activePage.sections.map((sec, idx) => (
                  <div
                    key={sec.id}
                    className={`border p-2.5 flex items-center justify-between gap-2 ${
                      activeSection?.id === sec.id ? 'border-white bg-[#18181C]' : 'border-[#27272A] bg-[#111114]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedSectionId(sec.id)}
                      className="text-left flex-1 min-w-0 cursor-pointer"
                    >
                      <span className="block text-xs font-medium text-white truncate">
                        {sec.heading || sec.type}
                      </span>
                      <span className="text-[10px] text-[#71717A] uppercase">{sec.type}</span>
                    </button>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => moveSection(idx, -1)}
                        className="p-1 text-[#A1A1AA] hover:text-white cursor-pointer"
                        title="Move up"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveSection(idx, 1)}
                        className="p-1 text-[#A1A1AA] hover:text-white cursor-pointer"
                        title="Move down"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateSection(activePage.id, sec.id, (s) => ({ ...s, visible: !s.visible }))
                        }
                        className="p-1 text-[#A1A1AA] hover:text-white cursor-pointer"
                        title="Show/Hide"
                      >
                        {sec.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3 text-[#71717A]" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const cloneId = `sec-${Date.now().toString(36)}`;
                          updatePage(activePage.id, (p) => ({
                            ...p,
                            sections: [...p.sections, { ...sec, id: cloneId, order: p.sections.length + 1 }],
                          }));
                          setSelectedSectionId(cloneId);
                        }}
                        className="p-1 text-[#A1A1AA] hover:text-white cursor-pointer"
                        title="Duplicate"
                      >
                        <Copy className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmState({
                            title: `Delete Section "${sec.heading || sec.type}"?`,
                            description: 'This removes the section from the current draft page. Publish Live to apply to customers.',
                            confirmLabel: 'Delete Section',
                            tone: 'danger',
                            onConfirm: async () => {
                              updatePage(activePage.id, (p) => {
                                const nextSections = p.sections.filter((s) => s.id !== sec.id);
                                if (selectedSectionId === sec.id) {
                                  setSelectedSectionId(nextSections[0]?.id || null);
                                }
                                return { ...p, sections: nextSections };
                              });
                              setConfirmState(null);
                            },
                          })
                        }
                        className="p-1 text-[#FCA5A5] hover:text-[#EF4444] cursor-pointer"
                        title="Delete section"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Active Section Inspector */}
              {activeSection && (
                <div className="border-t border-[#27272A] pt-4 space-y-3">
                  <p className="text-xs font-semibold text-white">
                    Editing Section: <span className="text-[#A1A1AA]">{activeSection.type}</span>
                  </p>

                  <div className="flex gap-4 text-[11px] text-[#D4D4D8]">
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={activeSection.visibleDesktop}
                        onChange={(e) =>
                          updateSection(activePage.id, activeSection.id, (s) => ({
                            ...s,
                            visibleDesktop: e.target.checked,
                          }))
                        }
                      />
                      Desktop
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={activeSection.visibleMobile}
                        onChange={(e) =>
                          updateSection(activePage.id, activeSection.id, (s) => ({
                            ...s,
                            visibleMobile: e.target.checked,
                          }))
                        }
                      />
                      Mobile
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-[#A1A1AA] mb-1">Eyebrow</label>
                      <input
                        type="text"
                        value={activeSection.eyebrow || ''}
                        onChange={(e) =>
                          updateSection(activePage.id, activeSection.id, (s) => ({ ...s, eyebrow: e.target.value }))
                        }
                        className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-[#A1A1AA] mb-1">Heading</label>
                      <input
                        type="text"
                        value={activeSection.heading || ''}
                        onChange={(e) =>
                          updateSection(activePage.id, activeSection.id, (s) => ({ ...s, heading: e.target.value }))
                        }
                        className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div>
                      <label className="block text-[10px] text-[#A1A1AA] mb-1">Subheading</label>
                      <input
                        type="text"
                        value={activeSection.subheading || ''}
                        onChange={(e) =>
                          updateSection(activePage.id, activeSection.id, (s) => ({
                            ...s,
                            subheading: e.target.value,
                          }))
                        }
                        className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-[#A1A1AA] mb-1">Body Copy</label>
                      <textarea
                        rows={2}
                        value={activeSection.body || ''}
                        onChange={(e) =>
                          updateSection(activePage.id, activeSection.id, (s) => ({
                            ...s,
                            body: e.target.value,
                          }))
                        }
                        className="w-full p-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-[#A1A1AA] mb-1">Primary Button Label</label>
                      <input
                        type="text"
                        value={activeSection.ctaLabel || ''}
                        onChange={(e) =>
                          updateSection(activePage.id, activeSection.id, (s) => ({ ...s, ctaLabel: e.target.value }))
                        }
                        className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-[#A1A1AA] mb-1">Primary Button Link</label>
                      <input
                        type="text"
                        value={activeSection.ctaHref || ''}
                        onChange={(e) =>
                          updateSection(activePage.id, activeSection.id, (s) => ({ ...s, ctaHref: e.target.value }))
                        }
                        className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-[#A1A1AA] mb-1">Secondary Button Label (opt)</label>
                      <input
                        type="text"
                        value={activeSection.secondaryCtaLabel || ''}
                        onChange={(e) =>
                          updateSection(activePage.id, activeSection.id, (s) => ({
                            ...s,
                            secondaryCtaLabel: e.target.value,
                          }))
                        }
                        className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-[#A1A1AA] mb-1">Secondary Button Link (opt)</label>
                      <input
                        type="text"
                        value={activeSection.secondaryCtaHref || ''}
                        onChange={(e) =>
                          updateSection(activePage.id, activeSection.id, (s) => ({
                            ...s,
                            secondaryCtaHref: e.target.value,
                          }))
                        }
                        className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                      />
                    </div>
                  </div>

                  {/* Layout & Spacing Controls */}
                  <div className="border border-[#27272A] bg-[#111114] p-3 space-y-2">
                    <p className="text-[11px] font-semibold text-white">Layout &amp; Spacing</p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[10px] text-[#A1A1AA] mb-1">Padding Top (px)</label>
                        <input
                          type="number"
                          min={0}
                          max={240}
                          value={activeSection.paddingTopPx ?? 48}
                          onChange={(e) =>
                            updateSection(activePage.id, activeSection.id, (s) => ({
                              ...s,
                              paddingTopPx: Math.max(0, Number(e.target.value || 0)),
                            }))
                          }
                          className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-[#A1A1AA] mb-1">Padding Bottom (px)</label>
                        <input
                          type="number"
                          min={0}
                          max={240}
                          value={activeSection.paddingBottomPx ?? 48}
                          onChange={(e) =>
                            updateSection(activePage.id, activeSection.id, (s) => ({
                              ...s,
                              paddingBottomPx: Math.max(0, Number(e.target.value || 0)),
                            }))
                          }
                          className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-[#A1A1AA] mb-1">Text Align</label>
                        <select
                          value={activeSection.textAlign || 'center'}
                          onChange={(e) =>
                            updateSection(activePage.id, activeSection.id, (s) => ({
                              ...s,
                              textAlign: e.target.value as 'left' | 'center' | 'right',
                            }))
                          }
                          className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                        >
                          <option value="left">Left</option>
                          <option value="center">Center</option>
                          <option value="right">Right</option>
                        </select>
                      </div>
                    </div>
                    {activeSection.type === 'spacer' && (
                      <div>
                        <label className="block text-[10px] text-[#A1A1AA] mb-1">Spacer Height (px)</label>
                        <input
                          type="number"
                          min={8}
                          max={320}
                          value={activeSection.spacerHeightPx ?? 48}
                          onChange={(e) =>
                            updateSection(activePage.id, activeSection.id, (s) => ({
                              ...s,
                              spacerHeightPx: Math.max(8, Number(e.target.value || 48)),
                            }))
                          }
                          className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                        />
                      </div>
                    )}
                    {activeSection.type !== 'hero' && (
                      <div>
                        <div className="flex items-center justify-between text-[10px] text-[#A1A1AA] mb-1">
                          <span>Overlay Opacity</span>
                          <span className="font-mono text-white">
                            {(activeSection.overlayOpacity ?? 0.45).toFixed(2)}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={0.95}
                          step={0.05}
                          value={activeSection.overlayOpacity ?? 0.45}
                          onChange={(e) =>
                            updateSection(activePage.id, activeSection.id, (s) => ({
                              ...s,
                              overlayOpacity: Number(e.target.value),
                            }))
                          }
                          className="w-full accent-white cursor-pointer"
                        />
                      </div>
                    )}
                  </div>

                  {/* Image + Text Split Foreground Media Picker */}
                  {activeSection.type === 'image_text' && (
                    <div className="border border-[#27272A] bg-[#111114] p-3 space-y-2">
                      <p className="text-[11px] font-semibold text-white">Split Feature Image (Foreground)</p>
                      <div className="flex items-center gap-1.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() =>
                            setMediaTarget({
                              label: 'Image + Text Feature Image',
                              selectedId: activeSection.foregroundMediaId,
                              onSelect: (id) =>
                                updateSection(activePage.id, activeSection.id, (s) => ({
                                  ...s,
                                  foregroundMediaId: id,
                                })),
                            })
                          }
                          className="flex-1 min-w-0 px-2 py-1.5 border border-[#3F3F46] text-[#D4D4D8] hover:border-white text-left truncate cursor-pointer inline-flex items-center gap-1"
                        >
                          <Upload className="w-3 h-3 shrink-0" />
                          <span className="truncate">{activeSection.foregroundMediaId || 'Choose Feature Image'}</span>
                        </button>
                        {activeSection.foregroundMediaId && (
                          <button
                            type="button"
                            onClick={() =>
                              updateSection(activePage.id, activeSection.id, (s) => ({
                                ...s,
                                foregroundMediaId: null,
                              }))
                            }
                            className="px-2 py-1.5 border border-[#27272A] text-[#FCA5A5] hover:border-[#EF4444] cursor-pointer"
                            title="Clear foreground image"
                          >
                            ×
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* FAQ Items Editor */}
                  {activeSection.type === 'faq' && (
                    <div className="border border-[#27272A] bg-[#111114] p-3 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <p className="text-[11px] font-semibold text-white">FAQ Questions &amp; Answers</p>
                        <button
                          type="button"
                          onClick={() =>
                            updateSection(activePage.id, activeSection.id, (s) => ({
                              ...s,
                              faqItems: [
                                ...(s.faqItems || []),
                                { id: `faq-${Date.now().toString(36)}`, question: 'New Question', answer: 'Answer here.' },
                              ],
                            }))
                          }
                          className="text-[11px] text-[#EAEAEA] hover:underline cursor-pointer"
                        >
                          + Add Q&amp;A
                        </button>
                      </div>
                      <div className="space-y-2">
                        {(activeSection.faqItems || []).map((item, fIdx) => (
                          <div key={item.id} className="border border-[#27272A] bg-[#050505] p-2 space-y-1.5">
                            <div className="flex gap-1.5">
                              <input
                                type="text"
                                placeholder="Question"
                                value={item.question}
                                onChange={(e) =>
                                  updateSection(activePage.id, activeSection.id, (s) => ({
                                    ...s,
                                    faqItems: (s.faqItems || []).map((f, idx) =>
                                      idx === fIdx ? { ...f, question: e.target.value } : f
                                    ),
                                  }))
                                }
                                className="flex-1 h-7 px-2 bg-[#0B0B0D] border border-[#27272A] text-[11px] text-white"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  updateSection(activePage.id, activeSection.id, (s) => ({
                                    ...s,
                                    faqItems: (s.faqItems || []).filter((_, idx) => idx !== fIdx),
                                  }))
                                }
                                className="px-1.5 border border-[#27272A] text-[#FCA5A5] cursor-pointer"
                                title="Remove FAQ item"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                            <textarea
                              rows={2}
                              placeholder="Answer"
                              value={item.answer}
                              onChange={(e) =>
                                updateSection(activePage.id, activeSection.id, (s) => ({
                                  ...s,
                                  faqItems: (s.faqItems || []).map((f, idx) =>
                                    idx === fIdx ? { ...f, answer: e.target.value } : f
                                  ),
                                }))
                              }
                              className="w-full p-2 bg-[#0B0B0D] border border-[#27272A] text-[11px] text-[#D4D4D8]"
                            />
                          </div>
                        ))}
                        {(activeSection.faqItems || []).length === 0 && (
                          <p className="text-[11px] text-[#71717A]">No FAQ entries yet. Click &ldquo;+ Add Q&amp;A&rdquo; above.</p>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Background Image Controls */}
                  <div className="border border-[#27272A] bg-[#111114] p-3 space-y-2.5">
                    <p className="text-[11px] font-semibold text-white">Section Background Image (Desktop &amp; Mobile)</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setMediaTarget({
                              label: 'Desktop Section Background',
                              selectedId: activeSection.backgroundMediaId,
                              onSelect: (id) =>
                                updateSection(activePage.id, activeSection.id, (s) => ({
                                  ...s,
                                  backgroundMediaId: id,
                                })),
                            })
                          }
                          className="flex-1 min-w-0 px-2 py-1.5 border border-[#3F3F46] text-[#D4D4D8] hover:border-white text-left truncate cursor-pointer inline-flex items-center gap-1"
                        >
                          <Upload className="w-3 h-3 shrink-0" />
                          <span className="truncate">{activeSection.backgroundMediaId || 'Main Image (Desktop & Mobile)'}</span>
                        </button>
                        {activeSection.backgroundMediaId && (
                          <button
                            type="button"
                            onClick={() =>
                              updateSection(activePage.id, activeSection.id, (s) => ({
                                ...s,
                                backgroundMediaId: null,
                              }))
                            }
                            className="px-2 py-1.5 border border-[#27272A] text-[#FCA5A5] hover:border-[#EF4444] cursor-pointer"
                            title="Clear main background image"
                          >
                            ×
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setMediaTarget({
                              label: 'Mobile Override (Optional — leave blank to auto-use Main Image)',
                              selectedId: activeSection.backgroundMobileMediaId,
                              onSelect: (id) =>
                                updateSection(activePage.id, activeSection.id, (s) => ({
                                  ...s,
                                  backgroundMobileMediaId: id,
                                })),
                            })
                          }
                          className="flex-1 min-w-0 px-2 py-1.5 border border-[#3F3F46] text-[#D4D4D8] hover:border-white text-left truncate cursor-pointer inline-flex items-center gap-1"
                        >
                          <Upload className="w-3 h-3 shrink-0" />
                          <span className="truncate">{activeSection.backgroundMobileMediaId || 'Mobile Override (Optional)'}</span>
                        </button>
                        {activeSection.backgroundMobileMediaId && (
                          <button
                            type="button"
                            onClick={() =>
                              updateSection(activePage.id, activeSection.id, (s) => ({
                                ...s,
                                backgroundMobileMediaId: null,
                              }))
                            }
                            className="px-2 py-1.5 border border-[#27272A] text-[#FCA5A5] hover:border-[#EF4444] cursor-pointer"
                            title="Clear mobile background"
                          >
                            ×
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] text-[#A1A1AA] mb-1">Focal Point</label>
                        <select
                          value={activeSection.backgroundFocalPoint || 'center center'}
                          onChange={(e) =>
                            updateSection(activePage.id, activeSection.id, (s) => ({
                              ...s,
                              backgroundFocalPoint: e.target.value,
                            }))
                          }
                          className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                        >
                          <option value="center center">Center</option>
                          <option value="center top">Top</option>
                          <option value="center bottom">Bottom</option>
                          <option value="left center">Left</option>
                          <option value="right center">Right</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] text-[#A1A1AA] mb-1">Image Fit</label>
                        <select
                          value={activeSection.backgroundFit || 'cover'}
                          onChange={(e) =>
                            updateSection(activePage.id, activeSection.id, (s) => ({
                              ...s,
                              backgroundFit: e.target.value === 'contain' ? 'contain' : 'cover',
                            }))
                          }
                          className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                        >
                          <option value="cover">Cover</option>
                          <option value="contain">Contain</option>
                        </select>
                      </div>
                    </div>
                  </div>

                  {/* Scroll-Driven Katana Split, Falling Ash & Marquee Hero Controls */}
                  {activeSection.type === 'hero' && (
                    <div className="border border-[#3F3F46] bg-[#111114] p-3.5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-white">
                            Katana Split Intro, Ash &amp; Marquee
                          </p>
                          <p className="text-[10px] text-[#71717A]">
                            Pinned 240vh slash reveal, sparks, falling ash &amp; ticker strip.
                          </p>
                        </div>
                        <label className="flex items-center gap-1.5 text-[11px] text-[#EAEAEA] cursor-pointer shrink-0">
                          <input
                            type="checkbox"
                            checked={
                              (activeSection.katanaEnabled ?? activeSection.sliceAnimationEnabled) !==
                              false
                            }
                            onChange={(e) =>
                              updateSection(activePage.id, activeSection.id, (s) => ({
                                ...s,
                                katanaEnabled: e.target.checked,
                                sliceAnimationEnabled: e.target.checked,
                              }))
                            }
                          />
                          Enabled
                        </label>
                      </div>

                      {/* Front Focal Mode */}
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            updateSection(activePage.id, activeSection.id, (s) => ({
                              ...s,
                              frontMediaMode: 'image',
                            }))
                          }
                          className={`h-8 text-[11px] uppercase tracking-wider border cursor-pointer ${
                            (activeSection.frontMediaMode || 'image') === 'image'
                              ? 'border-white bg-[#18181C] text-white'
                              : 'border-[#27272A] bg-[#050505] text-[#A1A1AA] hover:text-white'
                          }`}
                        >
                          Front Logo / Image
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateSection(activePage.id, activeSection.id, (s) => ({
                              ...s,
                              frontMediaMode: 'text',
                            }))
                          }
                          className={`h-8 text-[11px] uppercase tracking-wider border cursor-pointer ${
                            activeSection.frontMediaMode === 'text'
                              ? 'border-white bg-[#18181C] text-white'
                              : 'border-[#27272A] bg-[#050505] text-[#A1A1AA] hover:text-white'
                          }`}
                        >
                          Display Text
                        </button>
                      </div>

                      {/* Front Image Picker & Alt */}
                      {(activeSection.frontMediaMode || 'image') === 'image' ? (
                        <div className="space-y-2">
                          <p className="text-[10px] uppercase tracking-wider text-[#A1A1AA]">
                            Hero Sliced Logo / Front Picture
                          </p>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setMediaTarget({
                                  label: 'Hero Sliced Logo / Front Picture (Cloudinary)',
                                  selectedId: activeSection.foregroundMediaId,
                                  onSelect: (id) =>
                                    updateSection(activePage.id, activeSection.id, (s) => ({
                                      ...s,
                                      foregroundMediaId: id,
                                    })),
                                  onSelectAsset: (asset) =>
                                    updateSection(activePage.id, activeSection.id, (s) => ({
                                      ...s,
                                      foregroundMediaId: asset.id,
                                      heroLogoImageUrl: asset.url,
                                      frontImageUrl: asset.url,
                                      heroLogoAlt: s.heroLogoAlt || asset.alt_text || 'ETHEREAL',
                                      frontImageAlt: s.frontImageAlt || asset.alt_text || 'ETHEREAL',
                                    })),
                                })
                              }
                              className="flex-1 h-8 px-2.5 border border-[#3F3F46] text-[11px] text-[#D4D4D8] hover:border-white inline-flex items-center gap-1.5 truncate cursor-pointer"
                            >
                              <Upload className="w-3 h-3 shrink-0" />
                              <span className="truncate">
                                {activeSection.heroLogoImageUrl || activeSection.frontImageUrl
                                  ? 'Replace Hero Sliced Logo'
                                  : 'Choose Sliced Logo (Cloudinary)'}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                updateSection(activePage.id, activeSection.id, (s) => ({
                                  ...s,
                                  foregroundMediaId: null,
                                  heroLogoImageUrl: '',
                                  frontImageUrl: '',
                                  heroLogoAlt: 'ETHEREAL',
                                  frontImageAlt: 'ETHEREAL',
                                }))
                              }
                              className="h-8 px-2 border border-[#27272A] text-[10px] text-[#A1A1AA] hover:text-white cursor-pointer whitespace-nowrap"
                              title="Reset to Default ETHEREAL SVG"
                            >
                              Reset SVG
                            </button>
                          </div>
                          <input
                            type="text"
                            placeholder="Hero logo URL (blank uses default ETHEREAL SVG wordmark)"
                            value={activeSection.heroLogoImageUrl ?? activeSection.frontImageUrl ?? ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateSection(activePage.id, activeSection.id, (s) => ({
                                ...s,
                                heroLogoImageUrl: val,
                                frontImageUrl: val,
                                foregroundMediaId: val.trim() ? s.foregroundMediaId : null,
                              }));
                            }}
                            className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-[11px] text-white"
                          />
                          <input
                            type="text"
                            placeholder="Hero logo alt text"
                            value={activeSection.heroLogoAlt ?? activeSection.frontImageAlt ?? 'ETHEREAL'}
                            onChange={(e) =>
                              updateSection(activePage.id, activeSection.id, (s) => ({
                                ...s,
                                heroLogoAlt: e.target.value,
                                frontImageAlt: e.target.value,
                              }))
                            }
                            className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-[11px] text-white"
                          />
                        </div>
                      ) : (
                        <div>
                          <label className="block text-[10px] text-[#A1A1AA] mb-1">
                            Sliceable Display Text (Cinzel)
                          </label>
                          <input
                            type="text"
                            placeholder="ETHEREAL"
                            value={activeSection.frontText ?? 'ETHEREAL'}
                            onChange={(e) =>
                              updateSection(activePage.id, activeSection.id, (s) => ({
                                ...s,
                                frontText: e.target.value,
                              }))
                            }
                            className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white tracking-widest uppercase"
                          />
                        </div>
                      )}

                      {/* Responsive Logo Sizing & Vertical Alignment */}
                      <div className="space-y-2 pt-2 border-t border-[#27272A]">
                        <p className="text-[10px] uppercase tracking-wider text-[#A1A1AA]">
                          Sliced Logo Size &amp; Vertical Alignment
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <div className="flex items-center justify-between text-[10px] text-[#A1A1AA] mb-1">
                              <span>Desktop Max Width</span>
                              <span className="font-mono text-white">
                                {activeSection.heroLogoMaxWidthDesktop ??
                                  activeSection.frontLogoMaxWidthDesktop ??
                                  860}
                                px
                              </span>
                            </div>
                            <input
                              type="range"
                              min={280}
                              max={1100}
                              step={10}
                              value={
                                activeSection.heroLogoMaxWidthDesktop ??
                                activeSection.frontLogoMaxWidthDesktop ??
                                860
                              }
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                updateSection(activePage.id, activeSection.id, (s) => ({
                                  ...s,
                                  heroLogoMaxWidthDesktop: val,
                                  frontLogoMaxWidthDesktop: val,
                                }));
                              }}
                              className="w-full accent-white cursor-pointer"
                            />
                          </div>
                          <div>
                            <div className="flex items-center justify-between text-[10px] text-[#A1A1AA] mb-1">
                              <span>Mobile Max Width</span>
                              <span className="font-mono text-white">
                                {activeSection.heroLogoMaxWidthMobile ??
                                  activeSection.frontLogoMaxWidthMobile ??
                                  340}
                                px
                              </span>
                            </div>
                            <input
                              type="range"
                              min={180}
                              max={420}
                              step={5}
                              value={
                                activeSection.heroLogoMaxWidthMobile ??
                                activeSection.frontLogoMaxWidthMobile ??
                                340
                              }
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                updateSection(activePage.id, activeSection.id, (s) => ({
                                  ...s,
                                  heroLogoMaxWidthMobile: val,
                                  frontLogoMaxWidthMobile: val,
                                }));
                              }}
                              className="w-full accent-white cursor-pointer"
                            />
                          </div>
                        </div>
                        <div>
                          <div className="flex items-center justify-between text-[10px] text-[#A1A1AA] mb-1">
                            <span>Logo Vertical Offset Y</span>
                            <span className="font-mono text-white">
                              {activeSection.heroLogoOffsetY ?? activeSection.frontLogoOffsetY ?? 0}px
                            </span>
                          </div>
                          <input
                            type="range"
                            min={-120}
                            max={120}
                            step={2}
                            value={activeSection.heroLogoOffsetY ?? activeSection.frontLogoOffsetY ?? 0}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              updateSection(activePage.id, activeSection.id, (s) => ({
                                ...s,
                                heroLogoOffsetY: val,
                                frontLogoOffsetY: val,
                              }));
                            }}
                            className="w-full accent-white cursor-pointer"
                          />
                        </div>
                      </div>

                      {/* Reveal Background Image (Desktop & Mobile) */}
                      <div className="space-y-2 pt-2 border-t border-[#27272A]">
                        <p className="text-[10px] uppercase tracking-wider text-[#A1A1AA]">
                          Revealed Background Image (Main Image &amp; Optional Mobile Override)
                        </p>
                        <p className="text-[10px] text-[#71717A]">
                          Leave Mobile Override blank to automatically use the Main Image on both Laptop &amp; Mobile.
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                setMediaTarget({
                                  label: 'Main Image (Desktop & Mobile)',
                                  selectedId: activeSection.backgroundMediaId,
                                  onSelect: (id) =>
                                    updateSection(activePage.id, activeSection.id, (s) => ({
                                      ...s,
                                      backgroundMediaId: id,
                                    })),
                                  onSelectAsset: (asset) =>
                                    updateSection(activePage.id, activeSection.id, (s) => ({
                                      ...s,
                                      backgroundMediaId: asset.id,
                                      revealBackgroundImageUrl: asset.url,
                                    })),
                                })
                              }
                              className="flex-1 h-8 px-2 border border-[#3F3F46] text-[11px] text-[#D4D4D8] hover:border-white inline-flex items-center gap-1 truncate cursor-pointer"
                            >
                              <Upload className="w-3 h-3 shrink-0" />
                              <span className="truncate">
                                {activeSection.revealBackgroundImageUrl ? 'Main Image ✓' : 'Main Image (Desktop & Mobile)'}
                              </span>
                            </button>
                            {(activeSection.revealBackgroundImageUrl || activeSection.backgroundMediaId) && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateSection(activePage.id, activeSection.id, (s) => ({
                                    ...s,
                                    backgroundMediaId: null,
                                    revealBackgroundImageUrl: '',
                                  }))
                                }
                                className="h-8 px-1.5 border border-[#27272A] text-[10px] text-[#FCA5A5] hover:border-[#EF4444] cursor-pointer"
                                title="Clear main revealed background"
                              >
                                ×
                              </button>
                            )}
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                setMediaTarget({
                                  label: 'Mobile Override (Optional — leave blank to auto-use Main Image)',
                                  selectedId: activeSection.backgroundMobileMediaId,
                                  onSelect: (id) =>
                                    updateSection(activePage.id, activeSection.id, (s) => ({
                                      ...s,
                                      backgroundMobileMediaId: id,
                                    })),
                                  onSelectAsset: (asset) =>
                                    updateSection(activePage.id, activeSection.id, (s) => ({
                                      ...s,
                                      backgroundMobileMediaId: asset.id,
                                      revealBackgroundMobileImageUrl: asset.url,
                                    })),
                                })
                              }
                              className="flex-1 h-8 px-2 border border-[#3F3F46] text-[11px] text-[#D4D4D8] hover:border-white inline-flex items-center gap-1 truncate cursor-pointer"
                            >
                              <Upload className="w-3 h-3 shrink-0" />
                              <span className="truncate">
                                {activeSection.revealBackgroundMobileImageUrl
                                  ? 'Mobile Override ✓'
                                  : 'Mobile Override (Optional)'}
                              </span>
                            </button>
                            {(activeSection.revealBackgroundMobileImageUrl || activeSection.backgroundMobileMediaId) && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateSection(activePage.id, activeSection.id, (s) => ({
                                    ...s,
                                    backgroundMobileMediaId: null,
                                    revealBackgroundMobileImageUrl: '',
                                  }))
                                }
                                className="h-8 px-1.5 border border-[#27272A] text-[10px] text-[#FCA5A5] hover:border-[#EF4444] cursor-pointer"
                                title="Clear mobile revealed background override"
                              >
                                ×
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <div className="flex items-center justify-between text-[10px] text-[#A1A1AA] mb-1">
                              <span>Overlay Opacity</span>
                              <span className="font-mono text-white">
                                {(activeSection.revealOverlayOpacity ?? 0.62).toFixed(2)}
                              </span>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={0.9}
                              step={0.02}
                              value={activeSection.revealOverlayOpacity ?? 0.62}
                              onChange={(e) =>
                                updateSection(activePage.id, activeSection.id, (s) => ({
                                  ...s,
                                  revealOverlayOpacity: Number(e.target.value),
                                }))
                              }
                              className="w-full accent-white cursor-pointer"
                            />
                          </div>
                          <div>
                            <div className="flex items-center justify-between text-[10px] text-[#A1A1AA] mb-1">
                              <span>Background Blur</span>
                              <span className="font-mono text-white">
                                {activeSection.revealBackgroundBlurPx ?? 0}px
                              </span>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={16}
                              step={1}
                              value={activeSection.revealBackgroundBlurPx ?? 0}
                              onChange={(e) =>
                                updateSection(activePage.id, activeSection.id, (s) => ({
                                  ...s,
                                  revealBackgroundBlurPx: Number(e.target.value),
                                }))
                              }
                              className="w-full accent-white cursor-pointer"
                            />
                          </div>
                        </div>

                        <label className="flex items-center gap-1.5 text-[11px] text-[#D4D4D8] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={activeSection.revealBackgroundParallax !== false}
                            onChange={(e) =>
                              updateSection(activePage.id, activeSection.id, (s) => ({
                                ...s,
                                revealBackgroundParallax: e.target.checked,
                              }))
                            }
                          />
                          Background Scroll Parallax
                        </label>
                      </div>

                      {/* Katana Slash Physics & Cue */}
                      <div className="space-y-2 pt-2 border-t border-[#27272A]">
                        <p className="text-[10px] uppercase tracking-wider text-[#A1A1AA]">
                          Katana Slash &amp; Sparks
                        </p>
                        <div>
                          <label className="block text-[10px] text-[#A1A1AA] mb-1">Scroll Cue Text</label>
                          <input
                            type="text"
                            value={activeSection.scrollCueText ?? 'SCROLL TO UNSHEATHE'}
                            onChange={(e) =>
                              updateSection(activePage.id, activeSection.id, (s) => ({
                                ...s,
                                scrollCueText: e.target.value,
                              }))
                            }
                            className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-[11px] text-white"
                          />
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <div className="flex items-center justify-between text-[10px] text-[#A1A1AA] mb-1">
                              <span>Spark Count</span>
                              <span className="font-mono text-white">{activeSection.sparkCount ?? 220}</span>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={400}
                              step={4}
                              value={activeSection.sparkCount ?? 220}
                              onChange={(e) =>
                                updateSection(activePage.id, activeSection.id, (s) => ({
                                  ...s,
                                  sparkCount: Number(e.target.value),
                                }))
                              }
                              className="w-full accent-white cursor-pointer"
                            />
                          </div>
                          <div>
                            <div className="flex items-center justify-between text-[10px] text-[#A1A1AA] mb-1">
                              <span>Split Distance</span>
                              <span className="font-mono text-white">
                                {activeSection.splitDistanceVw ?? 65}vw
                              </span>
                            </div>
                            <input
                              type="range"
                              min={25}
                              max={95}
                              step={1}
                              value={activeSection.splitDistanceVw ?? 65}
                              onChange={(e) =>
                                updateSection(activePage.id, activeSection.id, (s) => ({
                                  ...s,
                                  splitDistanceVw: Number(e.target.value),
                                }))
                              }
                              className="w-full accent-white cursor-pointer"
                            />
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[11px] text-[#D4D4D8] pt-1">
                          <label className="flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={
                                (activeSection.katanaFlash ?? activeSection.katanaFlashEnabled) !==
                                false
                              }
                              onChange={(e) =>
                                updateSection(activePage.id, activeSection.id, (s) => ({
                                  ...s,
                                  katanaFlash: e.target.checked,
                                  katanaFlashEnabled: e.target.checked,
                                }))
                              }
                            />
                            Katana Flash
                          </label>
                          <label className="flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={
                                (activeSection.screenShake ?? activeSection.screenShakeEnabled) !==
                                false
                              }
                              onChange={(e) =>
                                updateSection(activePage.id, activeSection.id, (s) => ({
                                  ...s,
                                  screenShake: e.target.checked,
                                  screenShakeEnabled: e.target.checked,
                                }))
                              }
                            />
                            Screen Shake
                          </label>
                          <label className="flex items-center gap-1.5">
                            <span className="text-[#A1A1AA]">Dust:</span>
                            <select
                              value={activeSection.dustIntensity || 'medium'}
                              onChange={(e) =>
                                updateSection(activePage.id, activeSection.id, (s) => ({
                                  ...s,
                                  dustIntensity: e.target.value as 'low' | 'medium' | 'high',
                                }))
                              }
                              className="h-7 px-1.5 bg-[#050505] border border-[#27272A] text-[11px] text-white"
                            >
                              <option value="low">Low</option>
                              <option value="medium">Medium</option>
                              <option value="high">High</option>
                            </select>
                          </label>
                        </div>
                      </div>

                      {/* Falling Ash Particle Canvas */}
                      <div className="space-y-2 pt-2 border-t border-[#27272A]">
                        <div className="flex items-center justify-between">
                          <p className="text-[10px] uppercase tracking-wider text-[#A1A1AA]">
                            Falling Ash Particles
                          </p>
                          <label className="flex items-center gap-1.5 text-[11px] text-[#EAEAEA] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={
                                (activeSection.ashEnabled ?? activeSection.ambientAshEnabled) !==
                                false
                              }
                              onChange={(e) =>
                                updateSection(activePage.id, activeSection.id, (s) => ({
                                  ...s,
                                  ashEnabled: e.target.checked,
                                  ambientAshEnabled: e.target.checked,
                                }))
                              }
                            />
                            Enabled
                          </label>
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <div className="flex items-center justify-between text-[10px] text-[#A1A1AA] mb-1">
                              <span>Ash Count</span>
                              <span className="font-mono text-white">{activeSection.ashCount ?? 78}</span>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={140}
                              step={2}
                              value={activeSection.ashCount ?? 78}
                              onChange={(e) =>
                                updateSection(activePage.id, activeSection.id, (s) => ({
                                  ...s,
                                  ashCount: Number(e.target.value),
                                }))
                              }
                              className="w-full accent-white cursor-pointer"
                            />
                          </div>
                          <div>
                            <div className="flex items-center justify-between text-[10px] text-[#A1A1AA] mb-1">
                              <span>Opacity</span>
                              <span className="font-mono text-white">
                                {(activeSection.ashOpacity ?? 0.72).toFixed(2)}
                              </span>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={1}
                              step={0.02}
                              value={activeSection.ashOpacity ?? 0.72}
                              onChange={(e) =>
                                updateSection(activePage.id, activeSection.id, (s) => ({
                                  ...s,
                                  ashOpacity: Number(e.target.value),
                                }))
                              }
                              className="w-full accent-white cursor-pointer"
                            />
                          </div>
                          <div>
                            <div className="flex items-center justify-between text-[10px] text-[#A1A1AA] mb-1">
                              <span>Fall Speed</span>
                              <span className="font-mono text-white">
                                {(activeSection.ashSpeed ?? 1.0).toFixed(1)}×
                              </span>
                            </div>
                            <input
                              type="range"
                              min={0.2}
                              max={2.5}
                              step={0.1}
                              value={activeSection.ashSpeed ?? 1.0}
                              onChange={(e) =>
                                updateSection(activePage.id, activeSection.id, (s) => ({
                                  ...s,
                                  ashSpeed: Number(e.target.value),
                                }))
                              }
                              className="w-full accent-white cursor-pointer"
                            />
                          </div>
                          <div>
                            <div className="flex items-center justify-between text-[10px] text-[#A1A1AA] mb-1">
                              <span>Wind Drift</span>
                              <span className="font-mono text-white">
                                {(activeSection.ashWind ?? 0.35).toFixed(2)}
                              </span>
                            </div>
                            <input
                              type="range"
                              min={-1.5}
                              max={1.5}
                              step={0.05}
                              value={activeSection.ashWind ?? 0.35}
                              onChange={(e) =>
                                updateSection(activePage.id, activeSection.id, (s) => ({
                                  ...s,
                                  ashWind: Number(e.target.value),
                                }))
                              }
                              className="w-full accent-white cursor-pointer"
                            />
                          </div>
                        </div>
                      </div>

                      {/* Infinite Editorial Marquee Ticker */}
                      <div className="space-y-2 pt-2 border-t border-[#27272A]">
                        <div className="flex items-center justify-between">
                          <p className="text-[10px] uppercase tracking-wider text-[#A1A1AA]">
                            Editorial Marquee Ticker
                          </p>
                          <label className="flex items-center gap-1.5 text-[11px] text-[#EAEAEA] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={activeSection.marqueeEnabled !== false}
                              onChange={(e) =>
                                updateSection(activePage.id, activeSection.id, (s) => ({
                                  ...s,
                                  marqueeEnabled: e.target.checked,
                                }))
                              }
                            />
                            Enabled
                          </label>
                        </div>
                        <div>
                          <div className="flex items-center justify-between text-[10px] text-[#A1A1AA] mb-1">
                            <span>Loop Duration</span>
                            <span className="font-mono text-white">
                              {activeSection.marqueeSpeedSeconds ?? 28}s
                            </span>
                          </div>
                          <input
                            type="range"
                            min={10}
                            max={60}
                            step={1}
                            value={activeSection.marqueeSpeedSeconds ?? 28}
                            onChange={(e) =>
                              updateSection(activePage.id, activeSection.id, (s) => ({
                                ...s,
                                marqueeSpeedSeconds: Number(e.target.value),
                              }))
                            }
                            className="w-full accent-white cursor-pointer"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-[#A1A1AA] mb-1">
                            Ticker Items (one per line)
                          </label>
                          <textarea
                            rows={4}
                            value={(
                              activeSection.marqueeItems ?? [
                                '240 GSM HEAVYWEIGHT COTTON',
                                'NATIONWIDE PAKISTAN SHIPPING',
                                'CASH ON DELIVERY, JAZZCASH & EASYPAISA',
                                'LIMITED ARCHIVE DROPS',
                                'DISPATCHED FROM KARACHI',
                              ]
                            ).join('\n')}
                            onChange={(e) =>
                              updateSection(activePage.id, activeSection.id, (s) => ({
                                ...s,
                                marqueeItems: e.target.value.split('\n'),
                              }))
                            }
                            className="w-full p-2 bg-[#050505] border border-[#27272A] text-[11px] text-white font-mono leading-relaxed"
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Featured Products Picker (Replaces/reorders any products dynamically) */}
                  {(activeSection.type === 'featured_products' ||
                    activeSection.type === 'product_collection' ||
                    activeSection.type === 'new_arrivals') && (
                    <div className="border border-[#27272A] bg-[#111114] p-3 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[11px] font-semibold text-white">
                          Featured Products Selector
                        </p>
                        <div className="flex items-center gap-2">
                          <label className="text-[10px] text-[#A1A1AA] inline-flex items-center gap-1">
                            Max:
                            <input
                              type="number"
                              min={1}
                              max={24}
                              value={activeSection.maxProducts ?? 4}
                              onChange={(e) =>
                                updateSection(activePage.id, activeSection.id, (s) => ({
                                  ...s,
                                  maxProducts: Math.max(1, Number(e.target.value || 1)),
                                }))
                              }
                              className="w-12 h-7 px-1.5 bg-[#050505] border border-[#27272A] text-[11px] text-white text-right"
                            />
                          </label>
                          <select
                            value={activeSection.columnsDesktop || 2}
                            onChange={(e) =>
                              updateSection(activePage.id, activeSection.id, (s) => ({
                                ...s,
                                columnsDesktop: Number(e.target.value) as 2 | 3 | 4,
                              }))
                            }
                            className="h-7 px-2 bg-[#050505] border border-[#27272A] text-[11px] text-white"
                          >
                            <option value={2}>2 Columns (Ref Home)</option>
                            <option value={3}>3 Columns</option>
                            <option value={4}>4 Columns</option>
                          </select>
                        </div>
                      </div>
                      <p className="text-[11px] text-[#71717A]">
                        Pick any published products from your catalogue (initially The Blade & I Rejected Humanity).
                      </p>
                      <div className="max-h-40 overflow-y-auto space-y-1">
                        {products.map((prod) => {
                          const selectedIds = activeSection.productIds || [];
                          const checked = selectedIds.includes(prod.id);
                          return (
                            <label
                              key={prod.id}
                              className="flex items-center justify-between px-2 py-1 border border-[#27272A] text-xs text-white cursor-pointer"
                            >
                              <span className="flex items-center gap-2 truncate">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    const next = e.target.checked
                                      ? [...selectedIds, prod.id]
                                      : selectedIds.filter((id) => id !== prod.id);
                                    updateSection(activePage.id, activeSection.id, (s) => ({
                                      ...s,
                                      productIds: next,
                                      maxProducts: Math.max(next.length, s.maxProducts || 2),
                                    }));
                                  }}
                                />
                                <span className="truncate">{prod.name}</span>
                              </span>
                              <span className="text-[10px] text-[#71717A]">{prod.status}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {designSubTab === 'theme' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white">Theme Color Tokens</h2>
                <button
                  type="button"
                  onClick={() => mutateDraft((p) => ({ ...p, theme: DEFAULT_THEME_TOKENS }))}
                  className="text-xs text-[#A1A1AA] hover:text-white inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" /> Reset Defaults
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(
                  [
                    ['bgPrimary', 'Page Background'],
                    ['bgHeader', 'Header Background'],
                    ['bgFooter', 'Footer Background'],
                    ['bgCard', 'Card Surface'],
                    ['bgProductStage', 'Product Stage BG'],
                    ['textPrimary', 'Primary Text'],
                    ['textMuted', 'Muted Text'],
                    ['btnPrimaryBg', 'Primary Button BG'],
                    ['btnPrimaryText', 'Primary Button Text'],
                    ['btnOutlineBorder', 'Outline Border'],
                    ['borderSubtle', 'Border Subtle'],
                    ['accent', 'Accent'],
                  ] as const
                ).map(([tokenKey, label]) => (
                  <div key={tokenKey} className="flex items-center justify-between gap-2 border border-[#27272A] p-2">
                    <span className="text-[11px] text-[#D4D4D8]">{label}</span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="color"
                        value={draft.theme[tokenKey]}
                        onChange={(e) =>
                          mutateDraft((p) => ({
                            ...p,
                            theme: { ...p.theme, [tokenKey]: e.target.value },
                          }))
                        }
                        className="w-7 h-7 bg-transparent border border-[#27272A] cursor-pointer"
                      />
                      <input
                        type="text"
                        value={draft.theme[tokenKey]}
                        onChange={(e) =>
                          mutateDraft((p) => ({
                            ...p,
                            theme: { ...p.theme, [tokenKey]: e.target.value },
                          }))
                        }
                        className="w-20 h-7 px-1.5 bg-[#050505] border border-[#27272A] text-[11px] text-white font-mono"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {designSubTab === 'typography' && (
            <div className="space-y-3">
              <h2 className="text-sm font-semibold text-white">Typography & Storefront Grid</h2>
              <div>
                <label className="block text-[11px] text-[#A1A1AA] mb-1">Heading Font Stack</label>
                <input
                  type="text"
                  value={draft.theme.fontHeading}
                  onChange={(e) =>
                    mutateDraft((p) => ({ ...p, theme: { ...p.theme, fontHeading: e.target.value } }))
                  }
                  className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#A1A1AA] mb-1">Body Font Stack</label>
                <input
                  type="text"
                  value={draft.theme.fontBody}
                  onChange={(e) =>
                    mutateDraft((p) => ({ ...p, theme: { ...p.theme, fontBody: e.target.value } }))
                  }
                  className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-[#A1A1AA] mb-1">Base Body Size (px)</label>
                  <input
                    type="number"
                    min={13}
                    max={18}
                    value={draft.theme.bodySizePx}
                    onChange={(e) =>
                      mutateDraft((p) => ({ ...p, theme: { ...p.theme, bodySizePx: Number(e.target.value || 15) } }))
                    }
                    className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#A1A1AA] mb-1">Container Max Width (px)</label>
                  <input
                    type="number"
                    min={1024}
                    max={1440}
                    value={draft.theme.contentMaxWidthPx}
                    onChange={(e) =>
                      mutateDraft((p) => ({
                        ...p,
                        theme: { ...p.theme, contentMaxWidthPx: Number(e.target.value || 1280) },
                      }))
                    }
                    className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#A1A1AA] mb-1">Shop Columns Desktop</label>
                  <select
                    value={draft.theme.shopGridColumnsDesktop}
                    onChange={(e) =>
                      mutateDraft((p) => ({
                        ...p,
                        theme: { ...p.theme, shopGridColumnsDesktop: Number(e.target.value) as 2 | 3 | 4 },
                      }))
                    }
                    className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
                  >
                    <option value={2}>2 Columns</option>
                    <option value={3}>3 Columns</option>
                    <option value={4}>4 Columns (Reference)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[#A1A1AA] mb-1">Button Radius (px)</label>
                  <input
                    type="number"
                    min={0}
                    max={16}
                    value={draft.theme.buttonRadiusPx}
                    onChange={(e) =>
                      mutateDraft((p) => ({
                        ...p,
                        theme: { ...p.theme, buttonRadiusPx: Number(e.target.value || 0) },
                      }))
                    }
                    className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
                  />
                </div>
              </div>
            </div>
          )}

          {designSubTab === 'versions' && (
            <div className="space-y-3">
              <h2 className="text-sm font-semibold text-white">Published Versions & Rollback</h2>
              <p className="text-[11px] text-[#A1A1AA]">
                Restore any prior published snapshot immediately (requires recent owner re-authentication).
              </p>
              <div className="space-y-2">
                {history.map((h) => (
                  <div key={h.id} className="border border-[#27272A] bg-[#111114] p-3 flex items-center justify-between gap-2">
                    <div className="text-xs">
                      <p className="text-white font-medium">
                        v{h.version_number} · {h.status.toUpperCase()}
                      </p>
                      <p className="text-[11px] text-[#A1A1AA]">{h.note || 'Storefront snapshot'}</p>
                      <p className="text-[10px] text-[#71717A]">
                        {formatKarachiDateTime(h.published_at || h.created_at)}
                      </p>
                    </div>
                    {h.status !== 'draft' && (
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmState({
                            title: `Rollback Storefront to v${h.version_number}?`,
                            description: `This publishes snapshot v${h.version_number} immediately to live customers. Owner re-authentication may be required.`,
                            confirmLabel: `Rollback to v${h.version_number}`,
                            tone: 'warning',
                            onConfirm: () =>
                              runConfirm(async () => {
                                setConfirmState(null);
                                await rollbackVersion(h.id);
                              }),
                          })
                        }
                        className="px-2.5 py-1.5 border border-[#3F3F46] text-[11px] text-white hover:border-white cursor-pointer"
                      >
                        Rollback
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Live Storefront Preview Frame */}
        <div className="xl:col-span-7 border border-[#27272A] bg-[#0B0B0D] flex flex-col">
          <div className="p-3 border-b border-[#27272A] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-[#D4D4D8]">
              <span>Live Draft Preview:</span>
              <code className="text-[11px] text-[#A1A1AA]">{activePage?.slug || '/'}</code>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPreviewDevice('desktop')}
                className={`px-2.5 py-1 text-xs border inline-flex items-center gap-1 cursor-pointer ${
                  previewDevice === 'desktop' ? 'border-white text-white' : 'border-[#27272A] text-[#A1A1AA]'
                }`}
              >
                <Monitor className="w-3.5 h-3.5" /> Desktop
              </button>
              <button
                type="button"
                onClick={() => setPreviewDevice('mobile')}
                className={`px-2.5 py-1 text-xs border inline-flex items-center gap-1 cursor-pointer ${
                  previewDevice === 'mobile' ? 'border-white text-white' : 'border-[#27272A] text-[#A1A1AA]'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" /> Mobile
              </button>
              <a
                href={previewUrl}
                target="_blank"
                rel="noreferrer"
                className="px-2.5 py-1 border border-[#27272A] text-[11px] text-[#A1A1AA] hover:text-white"
              >
                Open Tab
              </a>
            </div>
          </div>

          <div className="p-4 bg-[#050505] flex justify-center">
            <iframe
              key={`${activePage?.slug || '/'}-${previewKey}`}
              title="ETHEREAL Draft Storefront Preview"
              src={previewUrl}
              className="border border-[#27272A] bg-[#050505] transition-all"
              style={{
                width: previewDevice === 'mobile' ? '390px' : '100%',
                height: '680px',
              }}
            />
          </div>
        </div>
      </div>

      <MediaPickerModal
        open={Boolean(mediaTarget)}
        title={mediaTarget?.label || 'Choose Media'}
        selectedId={mediaTarget?.selectedId}
        onClose={() => setMediaTarget(null)}
        onSelect={(asset) => {
          if (mediaTarget) {
            mutateDraft((p) => ({
              ...p,
              mediaMap: {
                ...p.mediaMap,
                [asset.id]: {
                  id: asset.id,
                  key: asset.storage_key,
                  url: asset.url,
                  mimeType: asset.mime_type,
                  sizeBytes: asset.size_bytes,
                  width: 0,
                  height: 0,
                  sha256: '',
                  altText: asset.alt_text,
                  focalPoint: asset.focal_point,
                  objectFit: asset.object_fit === 'contain' ? 'contain' : 'cover',
                  storageProvider: asset.storage_provider,
                  cloudinaryPublicId: asset.cloudinary_public_id ?? null,
                  createdAt: asset.created_at,
                },
              },
            }));
            mediaTarget.onSelect(asset.id);
            mediaTarget.onSelectAsset?.(asset);
          }
        }}
      />
      {confirmModalEl}
    </div>
  );
}
