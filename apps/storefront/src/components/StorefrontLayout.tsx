import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ChevronDown,
  Instagram,
  Menu,
  Search,
  ShieldCheck,
  ShoppingCart,
  Star,
  Truck,
  X,
  Youtube,
} from 'lucide-react';
import { sanitizeSafeHref } from '@ethereal/shared';
import { storefrontFetch, useStore } from '../context/StoreContext';
import { AmbientOverlays } from './AmbientOverlays';
import { optimizeCloudinaryDeliveryUrl } from '../utils/media';

export function StorefrontLayout({
  children,
  prefetchRoute,
}: {
  children: ReactNode;
  prefetchRoute?: (href: string) => void;
}) {
  const { bundle, cartCount, isPreviewMode, resolveMediaUrl, t } = useStore();
  const navigate = useNavigate();

  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [newsletterEmail, setNewsletterEmail] = useState('');
  const [newsletterStatus, setNewsletterStatus] = useState<string | null>(null);
  const [failedDesktopLogoSrc, setFailedDesktopLogoSrc] = useState<string | null>(null);
  const [failedMobileLogoSrc, setFailedMobileLogoSrc] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const drawerCloseRef = useRef<HTMLButtonElement | null>(null);

  const faviconUrl = resolveMediaUrl(bundle.header.faviconMediaId, false);
  const rawDesktopLogo =
    bundle.header.desktopLogoMediaId && bundle.header.desktopLogoMediaId !== 'media-logo-star'
      ? resolveMediaUrl(bundle.header.desktopLogoMediaId, false)
      : null;
  const rawMobileLogo =
    bundle.header.mobileLogoMediaId && bundle.header.mobileLogoMediaId !== 'media-logo-star'
      ? resolveMediaUrl(bundle.header.mobileLogoMediaId, true)
      : null;
  const effectiveDesktopLogo = rawDesktopLogo || rawMobileLogo;
  const effectiveMobileLogo = rawMobileLogo || rawDesktopLogo;
  const desktopLogoSrc = effectiveDesktopLogo
    ? optimizeCloudinaryDeliveryUrl(effectiveDesktopLogo, 400)
    : null;
  const mobileLogoSrc = effectiveMobileLogo
    ? optimizeCloudinaryDeliveryUrl(effectiveMobileLogo, 400)
    : null;
  const showDesktopLogo = Boolean(desktopLogoSrc && failedDesktopLogoSrc !== desktopLogoSrc);
  const showMobileLogo = Boolean(mobileLogoSrc && failedMobileLogoSrc !== mobileLogoSrc);

  useEffect(() => {
    const existing = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!faviconUrl) {
      if (existing) existing.remove();
      return;
    }
    const link = existing ?? document.createElement('link');
    if (!existing) {
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    link.href = faviconUrl;
  }, [faviconUrl]);

  useEffect(() => {
    if (!menuOpen && !searchOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (menuOpen) setMenuOpen(false);
        if (searchOpen) setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen, searchOpen]);

  useEffect(() => {
    if (menuOpen) {
      window.setTimeout(() => drawerCloseRef.current?.focus({ preventScroll: true }), 60);
    }
  }, [menuOpen]);

  useEffect(() => {
    if (searchOpen) {
      window.setTimeout(() => searchInputRef.current?.focus({ preventScroll: true }), 60);
    }
  }, [searchOpen]);

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    const q = searchText.trim();
    setSearchOpen(false);
    navigate(q ? `/shop?q=${encodeURIComponent(q)}` : '/shop');
  };

  const handleNewsletterSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!newsletterEmail.trim()) return;
    setNewsletterStatus('Saving...');
    try {
      const res = await storefrontFetch('/storefront/newsletter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: newsletterEmail.trim() }),
      });
      if (!res.ok) throw new Error('Failed');
      setNewsletterEmail('');
      setNewsletterStatus('Subscribed. You can unsubscribe anytime.');
    } catch {
      setNewsletterStatus('Unable to subscribe right now.');
    }
  };

  const renderTrustIcon = (icon: 'truck' | 'shield' | 'star') => {
    if (icon === 'truck') return <Truck className="w-6 h-6 stroke-[1.4]" aria-hidden="true" />;
    if (icon === 'shield') return <ShieldCheck className="w-6 h-6 stroke-[1.4]" aria-hidden="true" />;
    return <Star className="w-6 h-6 stroke-[1.4] fill-current" aria-hidden="true" />;
  };

  return (
    <div
      style={{
        backgroundColor: bundle.theme.bgPrimary,
        color: bundle.theme.textPrimary,
        fontFamily: bundle.theme.fontBody,
        fontSize: `${bundle.theme.bodySizePx}px`,
      }}
      className="min-h-screen flex flex-col"
    >
      <AmbientOverlays />
      <div
        data-storefront-chrome="true"
        className={`${bundle.header.sticky ? 'sticky top-0 z-40' : 'relative z-40'} w-full`}
      >
        {isPreviewMode && (
          <div className="relative bg-[#EAB308] text-[#09090B] text-xs font-semibold text-center py-1.5 px-4">
            DRAFT PREVIEW MODE — Showing unpublished Admin Visual Builder draft.
          </div>
        )}

        {bundle.header.showAnnouncementBar && bundle.header.announcementText && (
          <Link
            to={sanitizeSafeHref(bundle.header.announcementHref) || '/shop'}
            onMouseEnter={() => prefetchRoute?.(sanitizeSafeHref(bundle.header.announcementHref) || '/shop')}
            onFocus={() => prefetchRoute?.(sanitizeSafeHref(bundle.header.announcementHref) || '/shop')}
            className="relative block bg-[#141417] border-b border-[#27272A] text-center text-xs tracking-wider py-2 px-4 text-[#E4E4E7] hover:text-white transition-colors"
          >
            {bundle.header.announcementText}
          </Link>
        )}

        {/* Top Navigation Bar matching all 4 reference images */}
        <header
          data-storefront-header="true"
          data-header-sticky={bundle.header.sticky ? 'true' : 'false'}
          style={{
            backgroundColor: bundle.theme.bgHeader,
            borderColor: bundle.theme.borderSubtle,
            minHeight: `${bundle.theme.headerHeightPx}px`,
          }}
          className="relative border-b"
        >
        <div
          style={{
            maxWidth: `${bundle.theme.contentMaxWidthPx}px`,
            minHeight: `${bundle.theme.headerHeightPx}px`,
          }}
          className="mx-auto px-4 sm:px-8 flex items-center justify-between gap-4"
        >
          {/* Left Zone: Nav Links */}
          <nav aria-label="Primary Navigation" className="hidden md:flex items-center gap-7 text-sm">
            {bundle.header.navLinks
              .filter((link) => link.visible)
              .map((link) =>
                link.children && link.children.length > 0 ? (
                  <div key={link.id} className="relative group">
                    <Link
                      to={sanitizeSafeHref(link.href) || '/'}
                      className="inline-flex items-center gap-1 text-[#D4D4D8] hover:text-white transition-colors whitespace-nowrap py-2"
                    >
                      <span>{link.label}</span>
                      <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                    </Link>
                    <div className="hidden group-hover:block absolute left-0 top-full min-w-[170px] bg-[#09090B] border border-[#27272A] py-1.5 shadow-xl z-50">
                      {link.children
                        .filter((c) => c.visible)
                        .map((child) => (
                          <Link
                            key={child.id}
                            to={sanitizeSafeHref(child.href) || '/'}
                            className="block px-4 py-2 text-xs text-[#D4D4D8] hover:text-white hover:bg-[#141417]"
                          >
                            {child.label}
                          </Link>
                        ))}
                    </div>
                  </div>
                ) : (
                  <Link
                    key={link.id}
                    to={sanitizeSafeHref(link.href) || '/'}
                    onMouseEnter={() => prefetchRoute?.(sanitizeSafeHref(link.href) || '/')}
                    onFocus={() => prefetchRoute?.(sanitizeSafeHref(link.href) || '/')}
                    target={link.openInNewTab ? '_blank' : undefined}
                    rel={link.openInNewTab ? 'noreferrer' : undefined}
                    className="text-[#D4D4D8] hover:text-white transition-colors whitespace-nowrap"
                  >
                    {link.label}
                  </Link>
                )
              )}
          </nav>

          {/* Mobile left menu button */}
          <div className="flex md:hidden items-center">
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-label="Open menu"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center -ml-2 text-[#E4E4E7] hover:text-white cursor-pointer"
            >
              <Menu className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>

          {/* Center Zone: ETHEREAL Wordmark or Custom Uploaded Header Logo */}
          <Link
            to="/"
            style={{ fontFamily: bundle.theme.fontHeading }}
            className="text-xl sm:text-2xl tracking-[0.18em] uppercase text-white font-medium whitespace-nowrap flex items-center"
          >
            {showDesktopLogo || showMobileLogo ? (
              <>
                {showDesktopLogo ? (
                  <img
                    src={desktopLogoSrc!}
                    alt={t('brand.name', 'ETHEREAL')}
                    loading="eager"
                    decoding="sync"
                    onError={() => setFailedDesktopLogoSrc(desktopLogoSrc)}
                    style={{ height: `${bundle.theme.logoHeightPx}px` }}
                    className="hidden md:block w-auto object-contain"
                  />
                ) : (
                  <span className="hidden md:inline">{t('brand.name', 'ETHEREAL')}</span>
                )}
                {showMobileLogo ? (
                  <img
                    src={mobileLogoSrc!}
                    alt={t('brand.name', 'ETHEREAL')}
                    loading="eager"
                    decoding="sync"
                    onError={() => setFailedMobileLogoSrc(mobileLogoSrc)}
                    style={{ height: `${bundle.theme.logoHeightPx}px` }}
                    className="block md:hidden w-auto object-contain"
                  />
                ) : (
                  <span className="inline md:hidden">{t('brand.name', 'ETHEREAL')}</span>
                )}
              </>
            ) : (
              t('brand.name', 'ETHEREAL')
            )}
          </Link>

          {/* Right Zone: Search, Cart + count, Menu Drawer toggle */}
          <div className="flex items-center gap-1 sm:gap-4 shrink-0">
            {bundle.header.showSearchIcon && (
              <button
                type="button"
                onClick={() => setSearchOpen((v) => !v)}
                aria-label="Search products"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[#E4E4E7] hover:text-white transition-colors cursor-pointer"
              >
                <Search className="w-[18px] h-[18px]" aria-hidden="true" />
              </button>
            )}

            {bundle.header.showCartIcon && (
              <Link
                to="/cart"
                onMouseEnter={() => prefetchRoute?.('/cart')}
                onFocus={() => prefetchRoute?.('/cart')}
                aria-label={`Shopping cart with ${cartCount} items`}
                className="inline-flex items-center justify-center gap-1.5 min-w-[44px] min-h-[44px] px-2 text-[#E4E4E7] hover:text-white transition-colors"
              >
                <ShoppingCart className="w-[18px] h-[18px]" aria-hidden="true" />
                <span className="text-sm tabular-nums">{cartCount}</span>
              </Link>
            )}

            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-label="Open navigation drawer"
              className="hidden md:inline-flex p-1.5 text-[#E4E4E7] hover:text-white transition-colors cursor-pointer"
            >
              <Menu className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Smooth Inline Search Bar */}
        <div
          className={`eth-search-collapse bg-[#09090B]${searchOpen ? ' is-open' : ''}`}
          aria-hidden={!searchOpen}
          inert={!searchOpen}
        >
          <div className="eth-search-collapse-inner px-4">
            <form
              onSubmit={handleSearchSubmit}
              style={{ maxWidth: `${bundle.theme.contentMaxWidthPx}px` }}
              className="mx-auto py-3 flex items-center gap-3"
            >
              <Search className="w-4 h-4 text-[#A1A1AA] shrink-0" aria-hidden="true" />
              <input
                ref={searchInputRef}
                type="search"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder={t('nav.searchPlaceholder', 'Search graphic tees...')}
                className="flex-1 bg-transparent text-sm text-white placeholder:text-[#71717A] focus:outline-none"
              />
              <button
                type="submit"
                className="px-4 py-1.5 text-xs uppercase tracking-wider border border-[#52525B] text-white hover:bg-white hover:text-black transition-colors cursor-pointer"
              >
                Search
              </button>
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                aria-label="Close search"
                className="p-1 text-[#A1A1AA] hover:text-white transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </form>
          </div>
        </div>
      </header>
      </div>

      {/* Permanently Mounted Backdrop & Right-Edge Navigation Drawer */}
      <div
        className={`eth-drawer-backdrop${menuOpen ? ' is-open' : ''}`}
        aria-hidden={!menuOpen}
        onClick={() => setMenuOpen(false)}
      />
      <aside
        role="dialog"
        aria-modal={menuOpen ? true : undefined}
        aria-label="Navigation menu"
        aria-hidden={!menuOpen}
        inert={!menuOpen}
        className={`eth-drawer-panel p-6 flex flex-col justify-between${menuOpen ? ' is-open' : ''}`}
      >
        <div className="space-y-6">
          <div className="flex items-center justify-between border-b border-[#27272A] pb-4">
            <span style={{ fontFamily: bundle.theme.fontHeading }} className="tracking-[0.16em] text-lg">
              {t('brand.name', 'ETHEREAL')}
            </span>
            <button
              ref={drawerCloseRef}
              type="button"
              onClick={() => setMenuOpen(false)}
              aria-label="Close menu"
              className="p-1.5 text-[#A1A1AA] hover:text-white transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>

          <nav className="flex flex-col gap-3 text-sm">
            <Link to="/" onClick={() => setMenuOpen(false)} className="eth-drawer-item py-1.5 text-[#E4E4E7] hover:text-white">
              Home
            </Link>
            {bundle.header.navLinks
              .filter((l) => l.visible)
              .map((link) => (
                <Link
                  key={link.id}
                  to={sanitizeSafeHref(link.href) || '/'}
                  onClick={() => setMenuOpen(false)}
                  className="eth-drawer-item py-1.5 text-[#E4E4E7] hover:text-white"
                >
                  {link.label}
                </Link>
              ))}
            <Link to="/track-order" onMouseEnter={() => prefetchRoute?.('/track-order')} onFocus={() => prefetchRoute?.('/track-order')} onClick={() => setMenuOpen(false)} className="eth-drawer-item py-1.5 text-[#E4E4E7] hover:text-white">
              {t('nav.trackOrder', 'Track Order')}
            </Link>
            <Link to="/faq" onClick={() => setMenuOpen(false)} className="eth-drawer-item py-1.5 text-[#E4E4E7] hover:text-white">
              {t('nav.faq', 'FAQ')}
            </Link>
            <Link to="/cart" onMouseEnter={() => prefetchRoute?.('/cart')} onFocus={() => prefetchRoute?.('/cart')} onClick={() => setMenuOpen(false)} className="eth-drawer-item py-1.5 text-[#E4E4E7] hover:text-white">
              Cart ({cartCount})
            </Link>
          </nav>

          <div className="border-t border-[#27272A] pt-4 flex flex-col gap-2 text-xs text-[#A1A1AA]">
            <Link to="/shipping-policy" onClick={() => setMenuOpen(false)} className="eth-drawer-item hover:text-white">
              Shipping Policy
            </Link>
            <Link to="/returns-policy" onClick={() => setMenuOpen(false)} className="eth-drawer-item hover:text-white">
              Returns &amp; Exchange Policy
            </Link>
            <Link to="/privacy-policy" onClick={() => setMenuOpen(false)} className="eth-drawer-item hover:text-white">
              Privacy Policy
            </Link>
            <Link to="/terms" onClick={() => setMenuOpen(false)} className="eth-drawer-item hover:text-white">
              Terms &amp; Conditions
            </Link>
          </div>
        </div>

        <div className="eth-drawer-item text-xs text-[#71717A] border-t border-[#27272A] pt-4">
          {bundle.storeMeta.location} · {bundle.storeMeta.instagramHandle}
        </div>
      </aside>

      {/* Page Body */}
      <main className="flex-1">{children}</main>

      {/* 3-Column Trust Strip matching all 4 reference images */}
      {bundle.footer.trustStrip.visible && (
        <section
          aria-label="Store Highlights"
          style={{ borderColor: bundle.theme.borderSubtle }}
          className="relative z-10 border-t bg-[#070709]"
        >
          <div
            style={{ maxWidth: `${bundle.theme.contentMaxWidthPx}px` }}
            className="mx-auto grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[#27272A]"
          >
            {bundle.footer.trustStrip.items.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-center gap-3.5 py-5 px-6 text-left"
              >
                <div className="text-[#E4E4E7] shrink-0">{renderTrustIcon(item.icon)}</div>
                <div>
                  <p className="text-xs tracking-[0.12em] font-semibold uppercase text-white">
                    {item.title}
                  </p>
                  <p className="text-xs text-[#A1A1AA]">{item.subtitle}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Footer matching all 4 reference images */}
      <footer
        style={{
          backgroundColor: bundle.theme.bgFooter,
          borderColor: bundle.theme.borderSubtle,
        }}
        className="relative z-10 border-t py-7 px-4 sm:px-8"
      >
        <div
          style={{ maxWidth: `${bundle.theme.contentMaxWidthPx}px` }}
          className="mx-auto space-y-6"
        >
          <div className="flex flex-col md:flex-row items-center justify-between gap-4">
            <Link
              to="/"
              style={{ fontFamily: bundle.theme.fontHeading }}
              className="text-xl tracking-[0.18em] uppercase text-white"
            >
              {t('brand.name', 'ETHEREAL')}
            </Link>

            <p style={{ fontFamily: bundle.theme.fontHeading }} className="text-sm text-[#D4D4D8]">
              {bundle.footer.tagline}
            </p>

            <div className="flex flex-col items-center md:items-end gap-2">
              <div className="flex items-center gap-4 text-[#E4E4E7]">
                {sanitizeSafeHref(bundle.footer.instagramUrl) && (
                  <a
                    href={sanitizeSafeHref(bundle.footer.instagramUrl)}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="ETHEREAL Instagram"
                    className="hover:text-white transition-colors"
                  >
                    <Instagram className="w-4 h-4" aria-hidden="true" />
                  </a>
                )}
                {sanitizeSafeHref(bundle.footer.tiktokUrl) && (
                  <a
                    href={sanitizeSafeHref(bundle.footer.tiktokUrl)}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="ETHEREAL TikTok"
                    className="text-xs font-semibold hover:text-white transition-colors"
                  >
                    TikTok
                  </a>
                )}
                {sanitizeSafeHref(bundle.footer.youtubeUrl) && (
                  <a
                    href={sanitizeSafeHref(bundle.footer.youtubeUrl)}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="ETHEREAL YouTube"
                    className="hover:text-white transition-colors"
                  >
                    <Youtube className="w-4 h-4" aria-hidden="true" />
                  </a>
                )}
              </div>
              <p className="text-[11px] text-[#71717A]">{bundle.footer.copyrightText}</p>
            </div>
          </div>

          {/* Subtle policy & tracking links row */}
          <div className="border-t border-[#18181B] pt-4 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-[#71717A]">
            {bundle.footer.columns.flatMap((col) => col.links).map((link) => (
              <Link key={link.id} to={sanitizeSafeHref(link.href) || '/'} className="hover:text-[#D4D4D8] transition-colors">
                {link.label}
              </Link>
            ))}
          </div>

          {bundle.footer.showNewsletter && (
            <form
              onSubmit={handleNewsletterSubmit}
              className="border-t border-[#18181B] pt-5 flex flex-col sm:flex-row items-center justify-center gap-3 max-w-md mx-auto"
            >
              <input
                type="email"
                value={newsletterEmail}
                onChange={(e) => setNewsletterEmail(e.target.value)}
                placeholder="Enter email for drop alerts..."
                className="w-full sm:flex-1 h-9 px-3 bg-[#111114] border border-[#27272A] text-xs text-white placeholder:text-[#71717A] focus:outline-none focus:border-[#71717A]"
              />
              <button
                type="submit"
                className="h-9 px-4 border border-[#71717A] text-xs uppercase tracking-wider text-white hover:bg-white hover:text-black transition-colors whitespace-nowrap"
              >
                Subscribe
              </button>
              {newsletterStatus && <p className="text-xs text-[#A1A1AA]">{newsletterStatus}</p>}
            </form>
          )}
        </div>
      </footer>
    </div>
  );
}
