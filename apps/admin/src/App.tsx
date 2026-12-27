import { Component, useCallback, useEffect, useState, type ErrorInfo, type ReactNode } from 'react';
import {
  Activity,
  Boxes,
  Database,
  ExternalLink,
  FileEdit,
  Globe,
  HardDrive,
  History,
  Images,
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
import { ConfirmModal } from './components/ConfirmModal';
import { DashboardAndAnalytics } from './sections/DashboardAndAnalytics';
import { ProductsAndCatalog } from './sections/ProductsAndCatalog';
import { OrdersAndCustomers } from './sections/OrdersAndCustomers';
import { VisualBuilderAndDesign } from './sections/VisualBuilderAndDesign';
import { MarketingPromosSettings } from './sections/MarketingPromosSettings';
import { StorageRetentionBackup } from './sections/StorageRetentionBackup';
import { MediaLibraryView } from './sections/MediaLibraryView';

export type AdminTab =
  | 'dashboard'
  | 'orders'
  | 'customers'
  | 'products'
  | 'categories'
  | 'inventory'
  | 'media'
  | 'discounts'
  | 'marketing'
  | 'builder'
  | 'header_footer'
  | 'pages_content'
  | 'seo'
  | 'activity'
  | 'features'
  | 'security'
  | 'settings'
  | 'storage_retention'
  | 'backups';

const NAV_GROUPS: Array<{
  header: string;
  items: Array<{ id: AdminTab; label: string; icon: typeof LayoutDashboard }>;
}> = [
  {
    header: 'OVERVIEW',
    items: [{ id: 'dashboard', label: '1. Dashboard & Analytics', icon: LayoutDashboard }],
  },
  {
    header: 'OPERATIONS',
    items: [
      { id: 'orders', label: '2. Orders & Payments', icon: Package },
      { id: 'customers', label: '3. Retained Customers', icon: Users },
    ],
  },
  {
    header: 'CATALOGUE',
    items: [
      { id: 'products', label: '4. Products & Reviews', icon: Boxes },
      { id: 'categories', label: '5. Categories', icon: Tags },
      { id: 'inventory', label: '6. Inventory & Stock', icon: Activity },
      { id: 'media', label: '7. Media Library', icon: Images },
    ],
  },
  {
    header: 'GROWTH',
    items: [
      { id: 'discounts', label: '8. Discounts & Coupons', icon: Percent },
      { id: 'marketing', label: '9. Marketing & Subscribers', icon: Mail },
    ],
  },
  {
    header: 'STOREFRONT DESIGN',
    items: [
      { id: 'builder', label: '10. Visual Builder', icon: Paintbrush },
      { id: 'header_footer', label: '11. Header & Footer', icon: LayoutTemplate },
      { id: 'pages_content', label: '12. Pages & Content', icon: FileEdit },
      { id: 'seo', label: '13. SEO Settings', icon: Globe },
    ],
  },
  {
    header: 'SYSTEM',
    items: [
      { id: 'activity', label: '14. Activity & Versions', icon: History },
      { id: 'features', label: '15. Feature Flags', icon: Sliders },
      { id: 'security', label: '16. Security & Access', icon: Shield },
      { id: 'settings', label: '17. Store Settings', icon: Settings },
      { id: 'storage_retention', label: '18. Storage & Retention', icon: HardDrive },
      { id: 'backups', label: '19. Backups & Restore', icon: Database },
    ],
  },
];

const ALL_TABS = new Set<AdminTab>(NAV_GROUPS.flatMap((g) => g.items.map((i) => i.id)));
const DESIGN_TABS = new Set<AdminTab>(['builder', 'header_footer', 'pages_content', 'seo']);

function readTabFromHash(): AdminTab {
  if (typeof window === 'undefined') return 'dashboard';
  const raw = window.location.hash.replace(/^#\/?/, '').trim().toLowerCase();
  if (raw === 'analytics') return 'dashboard';
  return ALL_TABS.has(raw as AdminTab) ? (raw as AdminTab) : 'dashboard';
}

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
  const [activeTab, setActiveTab] = useState<AdminTab>(() => readTabFromHash());
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [builderDirty, setBuilderDirty] = useState(false);
  const [pendingTab, setPendingTab] = useState<AdminTab | null>(null);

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

  const applyTab = useCallback((next: AdminTab) => {
    setActiveTab(next);
    setMobileMenuOpen(false);
    if (typeof window !== 'undefined') {
      const targetHash = `#/${next}`;
      if (window.location.hash !== targetHash) {
        window.location.hash = targetHash;
      }
    }
  }, []);

  const navigateToTab = useCallback(
    (rawNext: string) => {
      const next: AdminTab = rawNext === 'analytics' ? 'dashboard' : ALL_TABS.has(rawNext as AdminTab) ? (rawNext as AdminTab) : 'dashboard';
      if (next === activeTab) {
        setMobileMenuOpen(false);
        return;
      }
      if (builderDirty && DESIGN_TABS.has(activeTab) && !DESIGN_TABS.has(next)) {
        setPendingTab(next);
        setMobileMenuOpen(false);
        return;
      }
      applyTab(next);
    },
    [activeTab, builderDirty, applyTab]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!window.location.hash) {
      window.history.replaceState(null, '', `#/${activeTab}`);
    }
    const onHashChange = () => {
      const next = readTabFromHash();
      if (next !== activeTab) {
        if (builderDirty && DESIGN_TABS.has(activeTab) && !DESIGN_TABS.has(next)) {
          setPendingTab(next);
        } else {
          setActiveTab(next);
        }
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [activeTab, builderDirty]);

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

  const allowedForRole = (id: AdminTab): boolean => {
    if (user.role === 'Owner' || user.role === 'Admin') return true;
    if (user.role === 'Product Manager') {
      return ['dashboard', 'products', 'categories', 'inventory', 'media'].includes(id);
    }
    if (user.role === 'Order Manager') {
      return ['dashboard', 'orders', 'customers'].includes(id);
    }
    return id === 'dashboard';
  };

  const visibleGroups = NAV_GROUPS.map((g) => ({
    header: g.header,
    items: g.items.filter((item) => allowedForRole(item.id)),
  })).filter((g) => g.items.length > 0);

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
          className="lg:hidden p-1 text-[#A1A1AA] hover:text-white cursor-pointer"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto p-3 space-y-4">
        {visibleGroups.map((group) => (
          <div key={group.header} className="space-y-1">
            <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-[#71717A]">
              {group.header}
            </p>
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateToTab(item.id)}
                  className={`w-full px-3 py-2 text-left text-xs flex items-center gap-2.5 transition-colors cursor-pointer ${
                    active ? 'bg-[#EAEAEA] text-[#09090B] font-semibold' : 'text-[#D4D4D8] hover:bg-[#18181C] hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{item.label}</span>
                  {builderDirty && DESIGN_TABS.has(item.id) && active && (
                    <span className="ml-auto w-1.5 h-1.5 rounded-full bg-[#F59E0B] shrink-0" title="Unsaved edits" />
                  )}
                </button>
              );
            })}
          </div>
        ))}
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

          <main className="p-4 sm:p-7 max-w-[1440px] w-full mx-auto">
            {activeTab === 'dashboard' && (
              <DashboardAndAnalytics user={user} onNavigate={navigateToTab} />
            )}
            {(activeTab === 'products' || activeTab === 'categories' || activeTab === 'inventory') && (
              <ProductsAndCatalog mode={activeTab} user={user} />
            )}
            {activeTab === 'media' && <MediaLibraryView user={user} />}
            {(activeTab === 'orders' || activeTab === 'customers') && (
              <OrdersAndCustomers mode={activeTab} user={user} onRequireReauth={handleRequireReauth} />
            )}
            {(activeTab === 'builder' ||
              activeTab === 'header_footer' ||
              activeTab === 'pages_content' ||
              activeTab === 'seo') && (
              <VisualBuilderAndDesign
                mode={activeTab}
                onRequireReauth={handleRequireReauth}
                onDirtyChange={setBuilderDirty}
              />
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
              <StorageRetentionBackup
                mode={activeTab}
                user={user}
                onNavigate={navigateToTab}
                onRequireReauth={handleRequireReauth}
              />
            )}
          </main>
        </div>

        <ConfirmModal
          open={Boolean(pendingTab)}
          title="Discard unsaved Storefront Design edits?"
          description="You have unsaved changes in Storefront Design. Leaving this area will discard those unsaved edits."
          confirmLabel="Discard & Leave"
          cancelLabel="Stay Here"
          tone="warning"
          onCancel={() => setPendingTab(null)}
          onConfirm={() => {
            const target = pendingTab;
            setPendingTab(null);
            setBuilderDirty(false);
            if (target) applyTab(target);
          }}
        />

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
