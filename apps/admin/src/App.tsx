import { Component, useCallback, useEffect, useState, type ErrorInfo, type ReactNode } from 'react';
import {
  Activity,
  BarChart3,
  Boxes,
  Database,
  ExternalLink,
  FileEdit,
  Globe,
  HardDrive,
  History,
  LayoutDashboard,
  LayoutTemplate,
  LogOut,
  Mail,
  Menu,
  Package,
  Paintbrush,
  Percent,
  Settings,
  Shield,
  Sliders,
  Tags,
  Users,
  X,
} from 'lucide-react';
import { adminFetch, buildStorefrontUrl, setMemorySessionToken, type AdminUser } from './api';
import { AdminAuthScreen, ReauthModal } from './components/AuthScreens';
import { DashboardAndAnalytics } from './sections/DashboardAndAnalytics';
import { ProductsAndCatalog } from './sections/ProductsAndCatalog';
import { OrdersAndCustomers } from './sections/OrdersAndCustomers';
import { VisualBuilderAndDesign } from './sections/VisualBuilderAndDesign';
import { MarketingPromosSettings } from './sections/MarketingPromosSettings';
import { StorageRetentionBackup } from './sections/StorageRetentionBackup';

type AdminTab =
  | 'dashboard'
  | 'products'
  | 'categories'
  | 'inventory'
  | 'orders'
  | 'customers'
  | 'discounts'
  | 'builder'
  | 'header_footer'
  | 'pages_content'
  | 'marketing'
  | 'seo'
  | 'analytics'
  | 'activity'
  | 'features'
  | 'security'
  | 'settings'
  | 'storage_retention'
  | 'backups';

const NAV_ITEMS: Array<{ id: AdminTab; label: string; group: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: '1. Dashboard', group: 'Overview', icon: LayoutDashboard },
  { id: 'analytics', label: '13. Analytics', group: 'Overview', icon: BarChart3 },
  { id: 'orders', label: '5. Orders & Payments', group: 'Operations', icon: Package },
  { id: 'customers', label: '6. Retained Customers', group: 'Operations', icon: Users },
  { id: 'products', label: '2. Products & Reviews', group: 'Catalogue', icon: Boxes },
  { id: 'categories', label: '3. Categories', group: 'Catalogue', icon: Tags },
  { id: 'inventory', label: '4. Inventory & Stock', group: 'Catalogue', icon: Activity },
  { id: 'discounts', label: '7. Discounts & Coupons', group: 'Growth', icon: Percent },
  { id: 'marketing', label: '11. Marketing & Emails', group: 'Growth', icon: Mail },
  { id: 'builder', label: '8. Visual Builder', group: 'Storefront Design', icon: Paintbrush },
  { id: 'header_footer', label: '9. Header & Footer', group: 'Storefront Design', icon: LayoutTemplate },
  { id: 'pages_content', label: '10. Pages & Content', group: 'Storefront Design', icon: FileEdit },
  { id: 'seo', label: '12. SEO Settings', group: 'Storefront Design', icon: Globe },
  { id: 'activity', label: '14. Activity & Versions', group: 'System', icon: History },
  { id: 'features', label: '15. Feature Flags', group: 'System', icon: Sliders },
  { id: 'security', label: '16. Security & Access', group: 'System', icon: Shield },
  { id: 'settings', label: '17. Store Settings', group: 'System', icon: Settings },
  { id: 'storage_retention', label: '18. Storage & Retention', group: 'System', icon: HardDrive },
  { id: 'backups', label: '19. Backups & Restore', group: 'System', icon: Database },
];

class AdminErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  state = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message || 'Unexpected admin console error' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Admin console error boundary:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#050505] text-[#F4F4F5] flex items-center justify-center p-6">
          <div className="max-w-md border border-[#27272A] bg-[#0B0B0D] p-8 text-center space-y-4">
            <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-xl text-white">
              ETHEREAL OWNER CONSOLE
            </h1>
            <p className="text-xs text-[#FCA5A5]">
              A view error occurred: {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase tracking-wider cursor-pointer"
            >
              Reload Console
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function App() {
  const [authStatus, setAuthStatus] = useState<{
    needsOwnerSetup: boolean;
    requiresBootstrapSecret: boolean;
    googleLoginAvailable: boolean;
    twoFactorRecommended: boolean;
  } | null>(null);
  const [user, setUser] = useState<AdminUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [activeTab, setActiveTab] = useState<AdminTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [authError, setAuthError] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const err = params.get('auth_error');
    if (err) {
      params.delete('auth_error');
      const next = params.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${next ? `?${next}` : ''}`);
    }
    return err;
  });

  // Re-auth modal state
  const [reauthOpen, setReauthOpen] = useState(false);
  const [pendingRetry, setPendingRetry] = useState<(() => Promise<void>) | null>(null);

  const loadSession = useCallback(async () => {
    setChecking(true);
    try {
      const status = await adminFetch<
        NonNullable<typeof authStatus> & {
          authenticated?: boolean;
          user?: AdminUser | null;
          currentUser?: AdminUser | null;
        }
      >('/admin/auth/status');
      setAuthStatus({
        needsOwnerSetup: status.needsOwnerSetup,
        requiresBootstrapSecret: status.requiresBootstrapSecret,
        googleLoginAvailable: status.googleLoginAvailable,
        twoFactorRecommended: status.twoFactorRecommended,
      });
      const resolvedUser = status.currentUser ?? status.user ?? null;
      if ((status.authenticated ?? Boolean(resolvedUser)) && resolvedUser) {
        setUser(resolvedUser);
      } else {
        setUser(null);
      }
    } catch (err) {
      if (err instanceof Error && err.message) {
        setAuthError(err.message);
      }
      setAuthStatus({
        needsOwnerSetup: false,
        requiresBootstrapSecret: false,
        googleLoginAvailable: false,
        twoFactorRecommended: true,
      });
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  const handleRequireReauth = useCallback((retryAction: () => Promise<void>) => {
    setPendingRetry(() => retryAction);
    setReauthOpen(true);
  }, []);

  const logout = async () => {
    await adminFetch('/admin/auth/logout', { method: 'POST' }).catch(() => {});
    setMemorySessionToken(null);
    setUser(null);
  };

  if (checking || !authStatus) {
    return (
      <div className="min-h-screen bg-[#050505] text-[#A1A1AA] flex items-center justify-center text-xs tracking-wider uppercase">
        Loading ETHEREAL Owner Console...
      </div>
    );
  }

  if (!user) {
    return (
      <AdminErrorBoundary>
        <AdminAuthScreen
          status={authStatus}
          initialError={authError}
          onAuthenticated={(u) => {
            setAuthError(null);
            setUser(u);
          }}
        />
      </AdminErrorBoundary>
    );
  }

  const visibleNavItems = NAV_ITEMS.filter((item) => {
    if (user.role === 'Owner' || user.role === 'Admin') return true;
    if (user.role === 'Product Manager') {
      return ['dashboard', 'analytics', 'products', 'categories', 'inventory'].includes(item.id);
    }
    if (user.role === 'Order Manager') {
      return ['dashboard', 'analytics', 'orders', 'customers'].includes(item.id);
    }
    return item.id === 'dashboard';
  });

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#09090B] border-r border-[#27272A]">
      <div className="p-4 border-b border-[#27272A] flex items-center justify-between">
        <div>
          <p style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-lg tracking-[0.16em] text-white">
            ETHEREAL
          </p>
          <p className="text-[10px] uppercase tracking-[0.16em] text-[#71717A]">Owner Admin Panel</p>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1 text-[#A1A1AA] hover:text-white"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto p-3 space-y-1">
        {visibleNavItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full px-3 py-2 text-left text-xs flex items-center gap-2.5 transition-colors cursor-pointer ${
                active ? 'bg-[#EAEAEA] text-[#09090B] font-semibold' : 'text-[#D4D4D8] hover:bg-[#18181C] hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-[#27272A] space-y-2 text-xs">
        <div className="px-2">
          <p className="text-white font-medium truncate">{user.displayName}</p>
          <p className="text-[11px] text-[#71717A] truncate">
            {user.role} · {user.email}
          </p>
        </div>
        <a
          href={buildStorefrontUrl('/')}
          target="_blank"
          rel="noreferrer"
          className="w-full px-3 py-2 border border-[#27272A] text-[#D4D4D8] hover:text-white flex items-center justify-between"
        >
          <span>View Storefront</span>
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
        <button
          type="button"
          onClick={() => void logout()}
          className="w-full px-3 py-2 border border-[#27272A] text-[#FCA5A5] hover:border-[#EF4444] flex items-center justify-between cursor-pointer"
        >
          <span>Sign Out</span>
          <LogOut className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );

  return (
    <AdminErrorBoundary>
      <div className="min-h-screen bg-[#050505] text-[#F4F4F5] flex">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">{sidebarContent}</aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div className="w-72 max-w-[85vw] h-full">{sidebarContent}</div>
            <div className="flex-1 bg-black/75" onClick={() => setMobileMenuOpen(false)} />
          </div>
        )}

        {/* Main Content Area */}
        <div className="flex-1 min-w-0 flex flex-col">
          <header className="lg:hidden h-14 px-4 border-b border-[#27272A] bg-[#09090B] flex items-center justify-between">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="p-1.5 border border-[#27272A] text-white"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <span style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-sm tracking-[0.16em]">
              ETHEREAL ADMIN
            </span>
            <span className="text-[11px] text-[#71717A]">{user.role}</span>
          </header>

          <main className="p-5 sm:p-7 max-w-[1440px] w-full mx-auto">
            {(activeTab === 'dashboard' || activeTab === 'analytics') && (
              <DashboardAndAnalytics mode={activeTab} onNavigate={(t) => setActiveTab(t as AdminTab)} />
            )}
            {(activeTab === 'products' || activeTab === 'categories' || activeTab === 'inventory') && (
              <ProductsAndCatalog mode={activeTab} />
            )}
            {(activeTab === 'orders' || activeTab === 'customers') && (
              <OrdersAndCustomers mode={activeTab} onRequireReauth={handleRequireReauth} />
            )}
            {(activeTab === 'builder' ||
              activeTab === 'header_footer' ||
              activeTab === 'pages_content' ||
              activeTab === 'seo') && (
              <VisualBuilderAndDesign mode={activeTab} onRequireReauth={handleRequireReauth} />
            )}
            {(activeTab === 'discounts' ||
              activeTab === 'marketing' ||
              activeTab === 'activity' ||
              activeTab === 'features' ||
              activeTab === 'security' ||
              activeTab === 'settings') && (
              <MarketingPromosSettings
                mode={activeTab}
                user={user}
                onUserUpdated={setUser}
                onRequireReauth={handleRequireReauth}
              />
            )}
            {(activeTab === 'storage_retention' || activeTab === 'backups') && (
              <StorageRetentionBackup mode={activeTab} onRequireReauth={handleRequireReauth} />
            )}
          </main>
        </div>

        <ReauthModal
          open={reauthOpen}
          totpEnabled={user.totpEnabled}
          onClose={() => {
            setReauthOpen(false);
            setPendingRetry(null);
          }}
          onSuccess={() => {
            setReauthOpen(false);
            const fn = pendingRetry;
            setPendingRetry(null);
            if (fn) void fn();
          }}
        />
      </div>
    </AdminErrorBoundary>
  );
}

export default App;
