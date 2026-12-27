import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  DEFAULT_CONTENT_STRINGS,
  DEFAULT_FEATURE_FLAGS,
  DEFAULT_FOOTER_CONFIG,
  DEFAULT_HEADER_CONFIG,
  DEFAULT_ORDER_LIMITS,
  DEFAULT_PAGES,
  DEFAULT_PAYMENT_METHODS,
  DEFAULT_SHIPPING_ZONES,
  DEFAULT_THEME_TOKENS,
  toPublicOrderLimits,
  type Product,
  type PublicOrderLimits,
  type SiteBundle,
} from '@ethereal/shared';
import { HERO_LOGO_PRELOAD_KEY, optimizeCloudinaryDeliveryUrl } from '../utils/media';

export interface StoredCartItem {
  productId: string;
  variantId: string;
  size: string;
  color: string | null;
  name: string;
  slug: string;
  unitPricePaisa: number;
  imageUrl: string;
  quantity: number;
}

export interface StoreCategory {
  id: string;
  name: string;
  slug: string;
  description?: string;
  sort_order?: number;
}

export interface AddToCartResult {
  ok: boolean;
  reason?: 'sold_out' | 'limit_reached' | 'unavailable';
}

interface StoreContextValue {
  bundle: SiteBundle;
  products: Product[];
  categories: StoreCategory[];
  orderLimits: PublicOrderLimits;
  loading: boolean;
  error: string | null;
  isPreviewMode: boolean;
  cart: StoredCartItem[];
  cartCount: number;
  cartSubtotalPaisa: number;
  refreshStore: () => Promise<void>;
  addToCart: (product: Product, variantId: string, quantity?: number) => AddToCartResult;
  updateCartQty: (variantId: string, delta: number) => void;
  removeFromCart: (variantId: string) => void;
  clearCart: () => void;
  t: (key: string, fallback?: string) => string;
  resolveMediaUrl: (mediaId: string | null | undefined, mobile?: boolean) => string | null;
}

const FALLBACK_BUNDLE: SiteBundle = {
  versionId: 'fallback',
  versionNumber: 0,
  status: 'published',
  publishedAt: null,
  publishedBy: null,
  theme: DEFAULT_THEME_TOKENS,
  header: DEFAULT_HEADER_CONFIG,
  footer: DEFAULT_FOOTER_CONFIG,
  content: DEFAULT_CONTENT_STRINGS,
  pages: DEFAULT_PAGES,
  mediaMap: {},
  featureFlags: DEFAULT_FEATURE_FLAGS,
  shippingZones: DEFAULT_SHIPPING_ZONES,
  paymentMethods: DEFAULT_PAYMENT_METHODS,
  storeMeta: {
    brandName: 'ETHEREAL',
    instagramHandle: '@ethere4l.clo',
    location: 'Karachi, Pakistan',
    currency: 'PKR',
    timezone: 'Asia/Karachi',
    country: 'Pakistan',
    returnsPolicyVersion: '2026-v1-no-returns',
    contactEmail: 'ethereal.shop.clo@gmail.com',
  },
};

const CART_STORAGE_KEY = 'ethereal_cart_v1';
const STORE_CACHE_KEY = 'ethereal_storefront_cache_v1';
const BOOTSTRAP_TIMEOUT_MS = 12000;
const BOOTSTRAP_RETRY_DELAYS_MS = [600, 1500] as const;

const RAW_VITE_API_BASE = ((import.meta.env.VITE_API_BASE_URL as string | undefined) || '')
  .trim()
  .replace(/\/$/, '');

const IS_PAGES_PROD =
  typeof window !== 'undefined' &&
  !import.meta.env.DEV &&
  window.location.hostname.endsWith('.pages.dev');

const API_BASE = IS_PAGES_PROD ? '/api' : (RAW_VITE_API_BASE || '/api');

const FALLBACK_ABSOLUTE_API_BASE = /^https?:\/\//i.test(RAW_VITE_API_BASE)
  ? RAW_VITE_API_BASE
  : '';

interface StoreCachePayload {
  bundle: SiteBundle;
  products: Product[];
  categories?: StoreCategory[];
  orderLimits?: PublicOrderLimits;
  cachedAt: number;
}

function sanitizeStoredCart(raw: unknown, limits: PublicOrderLimits): StoredCartItem[] {
  if (!Array.isArray(raw)) return [];
  const result: StoredCartItem[] = [];
  let runningUnits = 0;
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Partial<StoredCartItem>;
    if (!item.productId || !item.variantId || typeof item.name !== 'string') continue;
    const unitPrice = Number(item.unitPricePaisa);
    if (!Number.isFinite(unitPrice) || unitPrice < 0) continue;
    const rawQty = Number(item.quantity);
    if (!Number.isFinite(rawQty) || rawQty < 1) continue;
    const remainingOrderUnits = limits.maxTotalUnitsPerOrder - runningUnits;
    if (remainingOrderUnits <= 0) break;
    const qty = Math.min(Math.floor(rawQty), limits.maxQtyPerVariant, remainingOrderUnits);
    if (qty < 1) continue;
    runningUnits += qty;
    result.push({
      productId: String(item.productId),
      variantId: String(item.variantId),
      size: String(item.size || ''),
      color: item.color ? String(item.color) : null,
      name: item.name,
      slug: String(item.slug || item.productId),
      unitPricePaisa: Math.round(unitPrice),
      imageUrl: typeof item.imageUrl === 'string' ? item.imageUrl : '',
      quantity: qty,
    });
  }
  return result;
}

function readStoreCache(): StoreCachePayload | null {
  try {
    const raw = localStorage.getItem(STORE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoreCachePayload>;
    if (!parsed || !parsed.bundle || !Array.isArray(parsed.bundle.pages) || !Array.isArray(parsed.products)) {
      return null;
    }
    const cachedLimits =
      parsed.orderLimits && typeof parsed.orderLimits === 'object'
        ? {
            ...toPublicOrderLimits(DEFAULT_ORDER_LIMITS),
            ...parsed.orderLimits,
          }
        : undefined;
    return {
      bundle: parsed.bundle,
      products: parsed.products,
      categories: Array.isArray(parsed.categories) ? parsed.categories : [],
      orderLimits: cachedLimits,
      cachedAt: typeof parsed.cachedAt === 'number' ? parsed.cachedAt : 0,
    };
  } catch {
    return null;
  }
}

function writeStoreCache(
  bundle: SiteBundle,
  products: Product[],
  categories: StoreCategory[],
  orderLimits?: PublicOrderLimits
): void {
  try {
    const payload: StoreCachePayload = {
      bundle,
      products,
      categories,
      orderLimits,
      cachedAt: Date.now(),
    };
    localStorage.setItem(STORE_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function isTransientBootstrapError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (err instanceof TypeError) return true;
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return (
      msg.includes('load failed') ||
      msg.includes('failed to fetch') ||
      msg.includes('network') ||
      msg.includes('timeout')
    );
  }
  return false;
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function extractHeroLogoPreloadUrl(bundle: SiteBundle): string {
  const homePage = bundle.pages.find((p) => p.slug === '/');
  const hero = homePage?.sections.find((s) => s.type === 'hero' && s.visible);
  if (!hero || hero.frontMediaMode === 'text') return '';
  const raw = (hero.heroLogoImageUrl || hero.frontImageUrl || '').trim();
  if (!raw) return '';
  return optimizeCloudinaryDeliveryUrl(resolveAssetUrl(raw), 1200);
}

function syncHeroLogoPreload(url: string): void {
  if (typeof document === 'undefined') return;
  const linkId = 'eth-hero-logo-preload';
  const existing = document.getElementById(linkId) as HTMLLinkElement | null;
  try {
    if (url && /^https?:\/\//i.test(url)) {
      localStorage.setItem(HERO_LOGO_PRELOAD_KEY, url);
    } else {
      localStorage.removeItem(HERO_LOGO_PRELOAD_KEY);
    }
  } catch {
    // Ignore storage quota/privacy failures
  }
  if (!url) {
    if (existing) existing.remove();
    return;
  }
  if (existing) {
    if (existing.href !== url) existing.href = url;
    return;
  }
  const alreadyPresent = Array.from(document.head.querySelectorAll<HTMLLinkElement>('link[rel="preload"][as="image"]'))
    .some((el) => el.href === url || el.getAttribute('href') === url);
  if (alreadyPresent) return;
  const link = document.createElement('link');
  link.id = linkId;
  link.rel = 'preload';
  link.as = 'image';
  link.href = url;
  link.setAttribute('fetchpriority', 'high');
  document.head.appendChild(link);
}

export function resolveAssetUrl(url: string | null | undefined): string {
  if (!url) return '';
  const effectiveBase = API_BASE.startsWith('http') ? API_BASE : '';
  if (url.startsWith('/api/') && effectiveBase) {
    const apiRoot = effectiveBase.replace(/\/api$/, '');
    return `${apiRoot}${url}`;
  }
  return url;
}

const StoreContext = createContext<StoreContextValue | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const isPreviewMode = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('preview') === 'draft';
  }, []);

  const initialCache = useMemo(
    () => (isPreviewMode ? null : readStoreCache()),
    [isPreviewMode]
  );

  const [bundle, setBundle] = useState<SiteBundle>(initialCache?.bundle ?? FALLBACK_BUNDLE);
  const [products, setProducts] = useState<Product[]>(initialCache?.products ?? []);
  const [categories, setCategories] = useState<StoreCategory[]>(initialCache?.categories ?? []);
  const [orderLimits, setOrderLimits] = useState<PublicOrderLimits>(
    initialCache?.orderLimits ?? toPublicOrderLimits(DEFAULT_ORDER_LIMITS)
  );
  const [loading, setLoading] = useState(!initialCache);
  const [error, setError] = useState<string | null>(null);
  const hasCacheRef = useRef(Boolean(initialCache));

  const [cart, setCart] = useState<StoredCartItem[]>(() => {
    try {
      const raw = localStorage.getItem(CART_STORAGE_KEY);
      if (!raw) return [];
      return sanitizeStoredCart(
        JSON.parse(raw),
        initialCache?.orderLimits ?? toPublicOrderLimits(DEFAULT_ORDER_LIMITS)
      );
    } catch {
      return [];
    }
  });

  const cartRef = useRef<StoredCartItem[]>(cart);
  cartRef.current = cart;

  useEffect(() => {
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
    } catch {
      // Ignore storage failures
    }
  }, [cart]);

  const refreshStore = useCallback(async () => {
    if (!hasCacheRef.current) {
      setLoading(true);
    }
    setError(null);

    const urlParams = new URLSearchParams(window.location.search);
    const previewToken = urlParams.get('previewToken');
    const qs = isPreviewMode
      ? `?preview=draft${previewToken ? `&previewToken=${encodeURIComponent(previewToken)}` : ''}`
      : '';

    const fetchOnce = async (base: string): Promise<Response> => {
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), BOOTSTRAP_TIMEOUT_MS);
      try {
        return await fetch(`${base}/storefront/bootstrap${qs}`, {
          cache: 'no-cache',
          signal: controller.signal,
        });
      } finally {
        window.clearTimeout(timeoutId);
      }
    };

    let lastErr: unknown = null;
    for (let attempt = 0; attempt <= BOOTSTRAP_RETRY_DELAYS_MS.length; attempt++) {
      try {
        let res = await fetchOnce(API_BASE);
        // Fallback if same-origin /api proxy returns 404 and an absolute VITE_API_BASE_URL is configured
        if (res.status === 404 && API_BASE === '/api' && FALLBACK_ABSOLUTE_API_BASE) {
          res = await fetchOnce(FALLBACK_ABSOLUTE_API_BASE);
        }
        if (res.status >= 500) {
          throw new Error(`HTTP ${res.status}`);
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as {
          bundle: SiteBundle;
          products: Product[];
          categories?: StoreCategory[];
          orderLimits?: PublicOrderLimits;
        };
        if (data.bundle) {
          setBundle(data.bundle);
          syncHeroLogoPreload(extractHeroLogoPreloadUrl(data.bundle));
        }
        if (Array.isArray(data.products)) setProducts(data.products);
        const nextCategories = Array.isArray(data.categories) ? data.categories : [];
        setCategories(nextCategories);
        let nextLimits: PublicOrderLimits | undefined;
        if (data.orderLimits && typeof data.orderLimits === 'object') {
          nextLimits = {
            ...toPublicOrderLimits(DEFAULT_ORDER_LIMITS),
            ...data.orderLimits,
          };
          setOrderLimits(nextLimits);
          setCart((prev) => sanitizeStoredCart(prev, nextLimits!));
        }
        if (!isPreviewMode && data.bundle && Array.isArray(data.products)) {
          hasCacheRef.current = true;
          writeStoreCache(data.bundle, data.products, nextCategories, nextLimits);
        }
        setLoading(false);
        return;
      } catch (err) {
        lastErr = err;
        const isHttp5xx = err instanceof Error && /^HTTP 5\d\d$/.test(err.message);
        const shouldRetry =
          attempt < BOOTSTRAP_RETRY_DELAYS_MS.length &&
          (isTransientBootstrapError(err) || isHttp5xx);
        if (!shouldRetry) break;
        await waitMs(BOOTSTRAP_RETRY_DELAYS_MS[attempt]);
      }
    }

    if (!hasCacheRef.current) {
      if (lastErr instanceof DOMException && lastErr.name === 'AbortError') {
        setError('Connection timed out. Please retry.');
      } else {
        setError(lastErr instanceof Error ? lastErr.message : 'Failed to load store');
      }
    }
    setLoading(false);
  }, [isPreviewMode]);

  useEffect(() => {
    void refreshStore();
  }, [refreshStore]);

  // Apply dynamic CSS custom properties from Admin Theme Tokens
  useEffect(() => {
    const root = document.documentElement;
    const th = bundle.theme;
    root.style.setProperty('--eth-bg-primary', th.bgPrimary);
    root.style.setProperty('--eth-bg-secondary', th.bgSecondary);
    root.style.setProperty('--eth-bg-surface', th.bgSurface);
    root.style.setProperty('--eth-bg-header', th.bgHeader);
    root.style.setProperty('--eth-bg-footer', th.bgFooter);
    root.style.setProperty('--eth-bg-card', th.bgCard);
    root.style.setProperty('--eth-bg-stage', th.bgProductStage);
    root.style.setProperty('--eth-text-primary', th.textPrimary);
    root.style.setProperty('--eth-text-muted', th.textMuted);
    root.style.setProperty('--eth-text-inverse', th.textInverse);
    root.style.setProperty('--eth-accent', th.accent);
    root.style.setProperty('--eth-border-subtle', th.borderSubtle);
    root.style.setProperty('--eth-border-strong', th.borderStrong);
    root.style.setProperty('--eth-btn-primary-bg', th.btnPrimaryBg);
    root.style.setProperty('--eth-btn-primary-text', th.btnPrimaryText);
    root.style.setProperty('--eth-btn-outline-border', th.btnOutlineBorder);
    root.style.setProperty('--eth-btn-outline-text', th.btnOutlineText);
    root.style.setProperty('--eth-font-heading', th.fontHeading);
    root.style.setProperty('--eth-font-body', th.fontBody);
    root.style.setProperty('--eth-font-button', th.fontButton);
  }, [bundle.theme]);

  const addToCart = useCallback(
    (product: Product, variantId: string, quantity = 1): AddToCartResult => {
      const variant = product.variants.find((v) => v.id === variantId);
      if (!variant || !variant.isActive) {
        return { ok: false, reason: 'unavailable' };
      }
      if (variant.stock <= 0) {
        return { ok: false, reason: 'sold_out' };
      }
      const unitPrice =
        product.salePricePaisa !== null && product.salePricePaisa < product.pricePaisa
          ? product.salePricePaisa
          : product.pricePaisa;
      const primaryImage = product.images[0]?.url || '';
      const addQty = Math.max(1, Math.floor(Number.isFinite(quantity) ? quantity : 1));
      const variantCap = Math.min(variant.stock, orderLimits.maxQtyPerVariant);

      const prev = cartRef.current;
      const existing = prev.find((item) => item.variantId === variant.id);
      const currentTotal = prev.reduce((sum, item) => sum + item.quantity, 0);
      const otherTotal = currentTotal - (existing?.quantity ?? 0);
      const maxForThisVariant = Math.max(
        0,
        Math.min(variantCap, orderLimits.maxTotalUnitsPerOrder - otherTotal)
      );
      if (maxForThisVariant <= 0 || (existing && existing.quantity >= maxForThisVariant)) {
        return { ok: false, reason: 'limit_reached' };
      }

      const nextQty = Math.min(maxForThisVariant, (existing?.quantity ?? 0) + addQty);
      const nextCart = existing
        ? prev.map((item) =>
            item.variantId === variant.id
              ? { ...item, quantity: nextQty, unitPricePaisa: unitPrice, imageUrl: primaryImage }
              : item
          )
        : [
            ...prev,
            {
              productId: product.id,
              variantId: variant.id,
              size: variant.size,
              color: variant.color,
              name: product.name,
              slug: product.slug,
              unitPricePaisa: unitPrice,
              imageUrl: primaryImage,
              quantity: nextQty,
            },
          ];

      cartRef.current = nextCart;
      setCart(nextCart);
      return { ok: true };
    },
    [orderLimits.maxQtyPerVariant, orderLimits.maxTotalUnitsPerOrder]
  );

  const updateCartQty = useCallback(
    (variantId: string, delta: number) => {
      const step = Math.trunc(Number.isFinite(delta) ? delta : 0);
      if (step === 0) return;
      setCart((prev) => {
        const target = prev.find((item) => item.variantId === variantId);
        if (!target) return prev;
        if (step < 0) {
          return prev
            .map((item) =>
              item.variantId === variantId ? { ...item, quantity: item.quantity + step } : item
            )
            .filter((item) => item.quantity > 0);
        }
        const matchedProduct = products.find((p) => p.id === target.productId);
        const matchedVariant = matchedProduct?.variants.find((v) => v.id === variantId);
        const stockCap = matchedVariant ? matchedVariant.stock : orderLimits.maxQtyPerVariant;
        const otherTotal = prev.reduce(
          (sum, item) => (item.variantId === variantId ? sum : sum + item.quantity),
          0
        );
        const maxAllowed = Math.max(
          target.quantity,
          Math.min(stockCap, orderLimits.maxQtyPerVariant, orderLimits.maxTotalUnitsPerOrder - otherTotal)
        );
        const nextQty = Math.min(maxAllowed, target.quantity + step);
        return prev.map((item) =>
          item.variantId === variantId ? { ...item, quantity: nextQty } : item
        );
      });
    },
    [products, orderLimits.maxQtyPerVariant, orderLimits.maxTotalUnitsPerOrder]
  );

  const removeFromCart = useCallback((variantId: string) => {
    setCart((prev) => prev.filter((item) => item.variantId !== variantId));
  }, []);

  const clearCart = useCallback(() => {
    setCart([]);
  }, []);

  const t = useCallback(
    (key: string, fallback?: string) => {
      return bundle.content[key] ?? DEFAULT_CONTENT_STRINGS[key] ?? fallback ?? key;
    },
    [bundle.content]
  );

  const resolveMediaUrl = useCallback(
    (mediaId: string | null | undefined, mobile = false): string | null => {
      if (!mediaId) return null;
      const asset = bundle.mediaMap[mediaId];
      if (!asset) return null;
      if (mobile && asset.mobileUrl) return resolveAssetUrl(asset.mobileUrl);
      return resolveAssetUrl(asset.url);
    },
    [bundle.mediaMap]
  );

  const cartCount = useMemo(() => cart.reduce((sum, i) => sum + i.quantity, 0), [cart]);
  const cartSubtotalPaisa = useMemo(
    () => cart.reduce((sum, i) => sum + i.unitPricePaisa * i.quantity, 0),
    [cart]
  );

  return (
    <StoreContext.Provider
      value={{
        bundle,
        products,
        categories,
        orderLimits,
        loading,
        error,
        isPreviewMode,
        cart,
        cartCount,
        cartSubtotalPaisa,
        refreshStore,
        addToCart,
        updateCartQty,
        removeFromCart,
        clearCart,
        t,
        resolveMediaUrl,
      }}
    >
      {children}
    </StoreContext.Provider>
  );
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside StoreProvider');
  return ctx;
}

export { API_BASE };
