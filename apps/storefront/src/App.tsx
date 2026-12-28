import {
  Component,
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ErrorInfo,
  type ReactNode,
  type TransitionEvent,
} from 'react';
import { Route, Routes, useLocation, type Location } from 'react-router-dom';
import { StoreProvider, useStore } from './context/StoreContext';
import { StorefrontLayout } from './components/StorefrontLayout';
import { HomePage } from './pages/HomePage';

const loadShopPage = () => import('./pages/ShopPage');
const loadProductDetailPage = () => import('./pages/ProductDetailPage');
const loadCartPage = () => import('./pages/CartPage');
const loadCheckoutPage = () => import('./pages/CheckoutPage');
const loadOrderConfirmationPage = () => import('./pages/OrderConfirmationPage');
const loadOrderTrackingPage = () => import('./pages/OrderTrackingPage');
const loadContentPages = () => import('./pages/ContentPages');

const ShopPage = lazy(() => loadShopPage().then((m) => ({ default: m.ShopPage })));
const ProductDetailPage = lazy(() =>
  loadProductDetailPage().then((m) => ({ default: m.ProductDetailPage }))
);
const CartPage = lazy(() => loadCartPage().then((m) => ({ default: m.CartPage })));
const CheckoutPage = lazy(() => loadCheckoutPage().then((m) => ({ default: m.CheckoutPage })));
const OrderConfirmationPage = lazy(() =>
  loadOrderConfirmationPage().then((m) => ({ default: m.OrderConfirmationPage }))
);
const OrderTrackingPage = lazy(() =>
  loadOrderTrackingPage().then((m) => ({ default: m.OrderTrackingPage }))
);
const AboutPage = lazy(() => loadContentPages().then((m) => ({ default: m.AboutPage })));
const ContactPage = lazy(() => loadContentPages().then((m) => ({ default: m.ContactPage })));
const FaqPage = lazy(() => loadContentPages().then((m) => ({ default: m.FaqPage })));
const PolicyPage = lazy(() => loadContentPages().then((m) => ({ default: m.PolicyPage })));
const MaintenancePage = lazy(() =>
  loadContentPages().then((m) => ({ default: m.MaintenancePage }))
);
const CustomOrNotFoundPage = lazy(() =>
  loadContentPages().then((m) => ({ default: m.CustomOrNotFoundPage }))
);

export function prefetchRouteForHref(href: string | null | undefined): void {
  if (!href) return;
  const clean = href.split(/[?#]/, 1)[0] || '';
  if (clean === '/shop' || clean.startsWith('/shop/')) {
    void loadShopPage();
  } else if (clean === '/cart') {
    void loadCartPage();
  } else if (clean === '/track-order') {
    void loadOrderTrackingPage();
  } else if (clean === '/checkout') {
    void loadCheckoutPage();
  } else if (clean.startsWith('/product/')) {
    void loadProductDetailPage();
  } else if (clean === '/about' || clean === '/contact' || clean === '/faq' || clean.includes('policy') || clean === '/terms') {
    void loadContentPages();
  }
}

function RouteSuspenseFallback() {
  return <div className="min-h-[60vh] bg-[#050505]" aria-busy="true" aria-label="Loading view" />;
}

type TransitionStage = 'idle' | 'fading-out' | 'fading-in';

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

const SOCIAL_TRACKING_PARAMS = new Set([
  'fbclid',
  'igsh',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
]);

function getRouteKey(loc: Location): string {
  if (!loc.search) return loc.pathname;
  const params = new URLSearchParams(loc.search);
  for (const key of Array.from(params.keys())) {
    if (SOCIAL_TRACKING_PARAMS.has(key.toLowerCase())) {
      params.delete(key);
    }
  }
  const cleanSearch = params.toString();
  return cleanSearch ? `${loc.pathname}?${cleanSearch}` : loc.pathname;
}

function scrollForLocation(loc: Location) {
  if (typeof window === 'undefined') return;
  if (loc.hash) {
    const id = decodeURIComponent(loc.hash.slice(1));
    window.requestAnimationFrame(() => {
      const target = document.getElementById(id);
      if (target) {
        target.scrollIntoView({ behavior: 'auto' });
      }
    });
    return;
  }
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function StorefrontRoutes() {
  const { bundle, isPreviewMode } = useStore();
  const location = useLocation();

  const [displayLocation, setDisplayLocation] = useState<Location>(location);
  const [transitionStage, setTransitionStage] = useState<TransitionStage>('idle');

  const pendingLocationRef = useRef<Location>(location);
  const stageRef = useRef<TransitionStage>('idle');
  const fadeOutTimerRef = useRef<number | null>(null);
  const fadeInTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);

  stageRef.current = transitionStage;

  const clearTimers = useCallback(() => {
    if (fadeOutTimerRef.current !== null) {
      window.clearTimeout(fadeOutTimerRef.current);
      fadeOutTimerRef.current = null;
    }
    if (fadeInTimerRef.current !== null) {
      window.clearTimeout(fadeInTimerRef.current);
      fadeInTimerRef.current = null;
    }
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const commitLocationSwap = useCallback(() => {
    if (fadeOutTimerRef.current !== null) {
      window.clearTimeout(fadeOutTimerRef.current);
      fadeOutTimerRef.current = null;
    }
    if (stageRef.current !== 'fading-out') return;

    const nextLoc = pendingLocationRef.current;
    setDisplayLocation(nextLoc);
    scrollForLocation(nextLoc);

    // Wait for React to paint the newly swapped page at opacity: 0 before fading in.
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
    }
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        setTransitionStage('fading-in');
        if (fadeInTimerRef.current !== null) {
          window.clearTimeout(fadeInTimerRef.current);
        }
        fadeInTimerRef.current = window.setTimeout(() => {
          fadeInTimerRef.current = null;
          setTransitionStage((current) => (current === 'fading-in' ? 'idle' : current));
        }, 380);
      });
    });
  }, []);

  useEffect(() => {
    const nextKey = getRouteKey(location);
    const currentKey = getRouteKey(displayLocation);

    if (nextKey === currentKey) {
      pendingLocationRef.current = location;
      if (location.hash !== displayLocation.hash) {
        setDisplayLocation(location);
        scrollForLocation(location);
      }
      return;
    }

    pendingLocationRef.current = location;

    if (prefersReducedMotion()) {
      clearTimers();
      setDisplayLocation(location);
      setTransitionStage('idle');
      scrollForLocation(location);
      return;
    }

    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (fadeInTimerRef.current !== null) {
      window.clearTimeout(fadeInTimerRef.current);
      fadeInTimerRef.current = null;
    }

    setTransitionStage('fading-out');

    if (fadeOutTimerRef.current !== null) {
      window.clearTimeout(fadeOutTimerRef.current);
    }
    fadeOutTimerRef.current = window.setTimeout(commitLocationSwap, 210);
  }, [location, displayLocation, clearTimers, commitLocationSwap]);

  useEffect(() => clearTimers, [clearTimers]);

  const handleStageTransitionEnd = (e: TransitionEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || e.propertyName !== 'opacity') return;
    if (stageRef.current === 'fading-out') {
      commitLocationSwap();
    } else if (stageRef.current === 'fading-in') {
      if (fadeInTimerRef.current !== null) {
        window.clearTimeout(fadeInTimerRef.current);
        fadeInTimerRef.current = null;
      }
      setTransitionStage('idle');
    }
  };

  if (bundle.featureFlags.maintenanceMode && !isPreviewMode) {
    return (
      <Suspense fallback={<RouteSuspenseFallback />}>
        <MaintenancePage />
      </Suspense>
    );
  }

  return (
    <StorefrontLayout prefetchRoute={prefetchRouteForHref}>
      <div
        className={`eth-route-stage${transitionStage === 'fading-out' ? ' is-fading-out' : ''}`}
        data-route-stage={transitionStage}
        onTransitionEnd={handleStageTransitionEnd}
      >
        <Suspense fallback={<RouteSuspenseFallback />}>
        <Routes location={displayLocation}>
          <Route path="/" element={<HomePage />} />
          <Route path="/shop" element={<ShopPage />} />
          <Route path="/product/:slug" element={<ProductDetailPage />} />
          <Route path="/cart" element={<CartPage />} />
          <Route path="/checkout" element={<CheckoutPage />} />
          <Route path="/order-confirmed/:orderNumber" element={<OrderConfirmationPage />} />
          <Route path="/track-order" element={<OrderTrackingPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/contact" element={<ContactPage />} />
          <Route path="/faq" element={<FaqPage />} />
          <Route
            path="/shipping-policy"
            element={
              <PolicyPage
                titleKey="policies.shippingTitle"
                bodyKey="policies.shippingBody"
                defaultTitle="Shipping Policy"
              />
            }
          />
          <Route
            path="/returns-policy"
            element={
              <PolicyPage
                titleKey="policies.returnsTitle"
                bodyKey="policies.returnsBody"
                defaultTitle="Returns & Exchange Policy"
              />
            }
          />
          <Route
            path="/privacy-policy"
            element={
              <PolicyPage
                titleKey="policies.privacyTitle"
                bodyKey="policies.privacyBody"
                defaultTitle="Privacy Policy"
              />
            }
          />
          <Route
            path="/terms"
            element={
              <PolicyPage
                titleKey="policies.termsTitle"
                bodyKey="policies.termsBody"
                defaultTitle="Terms & Conditions"
              />
            }
          />
          <Route path="/:slug" element={<CustomOrNotFoundPage />} />
          <Route path="*" element={<CustomOrNotFoundPage />} />
        </Routes>
        </Suspense>
      </div>
    </StorefrontLayout>
  );
}

class StorefrontErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  state = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message || 'Unexpected rendering error' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Storefront error boundary:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#050505] text-[#F5F5F5] flex items-center justify-center p-6">
          <div className="max-w-md border border-[#27272A] bg-[#0B0B0D] p-8 text-center space-y-4">
            <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
              ETHEREAL
            </h1>
            <p className="text-sm text-[#A1A1AA]">
              Something interrupted this view: {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-5 py-2 border border-[#71717A] text-xs uppercase tracking-[0.14em] text-white hover:bg-white hover:text-black transition-colors cursor-pointer"
            >
              Reload Store
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function App() {
  return (
    <StorefrontErrorBoundary>
      <StoreProvider>
        <StorefrontRoutes />
      </StoreProvider>
    </StorefrontErrorBoundary>
  );
}

export default App;
