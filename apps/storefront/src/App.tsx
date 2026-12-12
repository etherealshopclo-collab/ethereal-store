import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Route, Routes } from 'react-router-dom';
import { StoreProvider, useStore } from './context/StoreContext';
import { StorefrontLayout } from './components/StorefrontLayout';
import { HomePage } from './pages/HomePage';
import { ShopPage } from './pages/ShopPage';
import { ProductDetailPage } from './pages/ProductDetailPage';
import { CartPage } from './pages/CartPage';
import { CheckoutPage } from './pages/CheckoutPage';
import { OrderConfirmationPage } from './pages/OrderConfirmationPage';
import { OrderTrackingPage } from './pages/OrderTrackingPage';
import {
  AboutPage,
  ContactPage,
  CustomOrNotFoundPage,
  FaqPage,
  MaintenancePage,
  PolicyPage,
} from './pages/ContentPages';

function StorefrontRoutes() {
  const { bundle, isPreviewMode } = useStore();

  if (bundle.featureFlags.maintenanceMode && !isPreviewMode) {
    return <MaintenancePage />;
  }

  return (
    <StorefrontLayout>
      <Routes>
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
              Reload Storefront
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
