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

export function App() {
  return (
    <StoreProvider>
      <StorefrontRoutes />
    </StoreProvider>
  );
}

export default App;
