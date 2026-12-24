import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Bell,
  Check,
  Copy,
  Download,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  Shield,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  DEFAULT_FEATURE_FLAGS,
  DEFAULT_NTFY_SETTINGS,
  DEFAULT_ORDER_LIMITS,
  formatKarachiDateTime,
  formatPKR,
  paisaToPkr,
  pkrToPaisa,
  type AdminRole,
  type FeatureFlags,
  type NtfyPriority,
  type NtfySettings,
  type OrderLimitsSettings,
  type PaymentMethodConfig,
  type ShippingZone,
  type SiteBundle,
} from '@ethereal/shared';
import { adminFetch, type AdminUser } from '../api';
import { ConfirmModal } from '../components/ConfirmModal';

type SettingsMode = 'discounts' | 'marketing' | 'activity' | 'features' | 'security' | 'settings';

interface CouponRow {
  id: string;
  code: string;
  discount_type: 'percentage' | 'fixed' | 'free_shipping';
  discount_value: number;
  min_spend_paisa: number;
  max_uses: number | null;
  used_count: number;
  expires_at: string | null;
  is_active: number;
}

interface SubscriberRow {
  id: string;
  email: string;
  status: string;
  subscribed_at: string;
}

interface AuditLogRow {
  id: string;
  actor_email: string;
  action: string;
  target_type: string;
  target_id: string | null;
  created_at: string;
}

interface StaffRow {
  id: string;
  email: string;
  display_name: string;
  role: string;
  totp_enabled: number;
  is_active: number;
}

interface PendingConfirm {
  title: string;
  description: string;
  confirmLabel: string;
  tone: 'danger' | 'warning' | 'neutral';
  onConfirm: () => Promise<void>;
}

function toDateInputValue(iso: string | null): string {
  if (!iso) return '';
  return iso.slice(0, 10);
}

export function MarketingPromosSettings({
  mode,
  user,
  onUserUpdated,
  onRequireReauth,
}: {
  mode: SettingsMode;
  user: AdminUser;
  onUserUpdated: (u: AdminUser) => void;
  onRequireReauth: (retryAction: () => Promise<void>) => void;
}) {
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<PendingConfirm | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Discounts / Coupons (Section 8)
  const [coupons, setCoupons] = useState<CouponRow[]>([]);
  const [cCode, setCCode] = useState('');
  const [cType, setCType] = useState<'percentage' | 'fixed' | 'free_shipping'>('percentage');
  const [cValue, setCValue] = useState('10');
  const [cMinPkr, setCMinPkr] = useState('0');
  const [cMaxUses, setCMaxUses] = useState('');
  const [cExpiresAt, setCExpiresAt] = useState('');
  const [editingCouponId, setEditingCouponId] = useState<string | null>(null);
  const [editCoupon, setEditCoupon] = useState<{
    code: string;
    discountType: 'percentage' | 'fixed' | 'free_shipping';
    discountValue: string;
    minSpendPkr: string;
    maxUses: string;
    expiresAt: string;
    isActive: boolean;
  }>({
    code: '',
    discountType: 'percentage',
    discountValue: '10',
    minSpendPkr: '0',
    maxUses: '',
    expiresAt: '',
    isActive: true,
  });

  // Marketing / Subscribers (Section 9)
  const [subscribers, setSubscribers] = useState<SubscriberRow[]>([]);
  const [subQuery, setSubQuery] = useState('');
  const [subStatus, setSubStatus] = useState<'all' | 'subscribed' | 'unsubscribed'>('all');

  // Activity & Version History (Section 14)
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [logTotal, setLogTotal] = useState(0);
  const [logPage, setLogPage] = useState(1);
  const [logQuery, setLogQuery] = useState('');
  const [logAction, setLogAction] = useState('');
  const [logActions, setLogActions] = useState<string[]>([]);
  const [versions, setVersions] = useState<
    Array<{ id: string; version_number: number; status: string; note: string; created_at: string; published_at: string | null }>
  >([]);

  // Feature Flags (Section 15) & Settings (Section 17)
  const [flags, setFlags] = useState<FeatureFlags>(DEFAULT_FEATURE_FLAGS);
  const [zones, setZones] = useState<ShippingZone[]>([]);
  const [newZoneName, setNewZoneName] = useState('');
  const [newZoneCity, setNewZoneCity] = useState('');
  const [newZoneFeePkr, setNewZoneFeePkr] = useState('250');
  const [newZoneMinDays, setNewZoneMinDays] = useState('2');
  const [newZoneMaxDays, setNewZoneMaxDays] = useState('4');
  const [payments, setPayments] = useState<PaymentMethodConfig[]>([]);
  const [bundle, setBundle] = useState<SiteBundle | null>(null);
  const [ntfy, setNtfy] = useState<NtfySettings>(() => ({
    ...DEFAULT_NTFY_SETTINGS,
    adminOrdersUrl: typeof window !== 'undefined' ? window.location.origin : '',
  }));
  const [ntfyMeta, setNtfyMeta] = useState<{
    managedByEnvTopic: boolean;
    hasEnvToken: boolean;
    hasEnvServerUrl: boolean;
  }>({ managedByEnvTopic: false, hasEnvToken: false, hasEnvServerUrl: false });
  const [ntfySaving, setNtfySaving] = useState(false);
  const [ntfyTesting, setNtfyTesting] = useState(false);
  const [ntfyStatus, setNtfyStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [topicCopied, setTopicCopied] = useState(false);

  // Anti-Fake-Order Limits & Blocklist (Section 17)
  const [orderLimits, setOrderLimits] = useState<OrderLimitsSettings>(DEFAULT_ORDER_LIMITS);
  const [maxCodPkr, setMaxCodPkr] = useState(String(paisaToPkr(DEFAULT_ORDER_LIMITS.maxCodOrderPaisa)));
  const [limitsSaving, setLimitsSaving] = useState(false);
  const [blocklist, setBlocklist] = useState<
    Array<{ id: string; kind: 'phone' | 'ip'; value: string; reason: string; created_by: string; created_at: string }>
  >([]);
  const [blocklistReady, setBlocklistReady] = useState(true);
  const [blockKind, setBlockKind] = useState<'phone' | 'ip'>('phone');
  const [blockValue, setBlockValue] = useState('');
  const [blockReason, setBlockReason] = useState('');
  const [blockSaving, setBlockSaving] = useState(false);

  // Security (Section 16)
  const [totpSetup, setTotpSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [totpEnableCode, setTotpEnableCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [newPassword, setNewPassword] = useState('');
  const [staffEnabled, setStaffEnabled] = useState(false);
  const [staffUsers, setStaffUsers] = useState<StaffRow[]>([]);
  const [staffEmail, setStaffEmail] = useState('');
  const [staffName, setStaffName] = useState('');
  const [staffRole, setStaffRole] = useState<AdminRole>('Order Manager');
  const [staffPass, setStaffPass] = useState('');
  const [editingStaffId, setEditingStaffId] = useState<string | null>(null);
  const [editStaff, setEditStaff] = useState<{
    displayName: string;
    role: AdminRole;
    isActive: boolean;
    password: string;
  }>({ displayName: '', role: 'Order Manager', isActive: true, password: '' });

  const runConfirm = async (fn: () => Promise<void>) => {
    setConfirmBusy(true);
    try {
      await fn();
    } finally {
      setConfirmBusy(false);
    }
  };

  const loadData = useCallback(async () => {
    setErr(null);
    try {
      if (mode === 'discounts') {
        const res = await adminFetch<{ coupons: CouponRow[] }>('/admin/coupons');
        setCoupons(res.coupons);
      } else if (mode === 'marketing') {
        const qs = new URLSearchParams();
        if (subQuery.trim()) qs.set('q', subQuery.trim());
        if (subStatus !== 'all') qs.set('status', subStatus);
        const query = qs.toString();
        const res = await adminFetch<{ subscribers: SubscriberRow[] }>(
          `/admin/marketing/subscribers${query ? `?${query}` : ''}`
        );
        setSubscribers(res.subscribers);
      } else if (mode === 'activity') {
        const qs = new URLSearchParams({ page: String(logPage), pageSize: '50' });
        if (logQuery.trim()) qs.set('q', logQuery.trim());
        if (logAction) qs.set('action', logAction);
        const [lRes, bRes] = await Promise.all([
          adminFetch<{
            logs: AuditLogRow[];
            total?: number;
            actions?: string[];
          }>(`/admin/security/audit-logs?${qs.toString()}`),
          adminFetch<{ history: typeof versions }>('/admin/site/bundle'),
        ]);
        setLogs(lRes.logs || []);
        setLogTotal(Number(lRes.total ?? lRes.logs?.length ?? 0));
        setLogActions(lRes.actions || []);
        setVersions(bRes.history || []);
      } else if (mode === 'features' || mode === 'settings') {
        const [sRes, bRes, blRes] = await Promise.all([
          adminFetch<{
            flags: Array<{ key: keyof FeatureFlags; enabled: number }>;
            shippingZones: Array<Record<string, unknown>>;
            paymentMethods: Array<Record<string, unknown>>;
            ntfy?: Partial<NtfySettings>;
            ntfyMeta?: { managedByEnvTopic: boolean; hasEnvToken: boolean; hasEnvServerUrl: boolean };
            orderLimits?: OrderLimitsSettings;
          }>('/admin/settings'),
          adminFetch<{ draft: SiteBundle | null; published: SiteBundle | null }>('/admin/site/bundle'),
          mode === 'settings'
            ? adminFetch<{
                entries: Array<{ id: string; kind: 'phone' | 'ip'; value: string; reason: string; created_by: string; created_at: string }>;
                tableReady: boolean;
              }>('/admin/security/blocklist').catch(() => ({ entries: [], tableReady: false }))
            : Promise.resolve({ entries: [], tableReady: true }),
        ]);
        const nextFlags: FeatureFlags = { ...DEFAULT_FEATURE_FLAGS };
        for (const f of sRes.flags) {
          if (f.key in nextFlags) nextFlags[f.key] = Number(f.enabled) === 1;
        }
        setFlags(nextFlags);
        setZones(
          sRes.shippingZones.map((z) => ({
            id: String(z.id),
            name: String(z.name),
            cityMatch: z.city_match ? String(z.city_match) : null,
            ratePaisa: Number(z.rate_paisa),
            estimatedDaysMin: Number(z.estimated_days_min),
            estimatedDaysMax: Number(z.estimated_days_max),
            estimateDisclaimer: String(z.estimate_disclaimer || ''),
            isDefault: Number(z.is_default) === 1,
            isActive: Number(z.is_active) === 1,
          }))
        );
        setPayments(
          sRes.paymentMethods.map((pm) => ({
            method: String(pm.method) as PaymentMethodConfig['method'],
            label: String(pm.label),
            enabled: Number(pm.enabled) === 1,
            instructions: String(pm.instructions || ''),
            accountTitle: String(pm.account_title || ''),
            accountNumber: String(pm.account_number || ''),
            requiresProof: Number(pm.requires_proof) === 1,
          }))
        );
        if (sRes.ntfy) {
          setNtfy({
            ...DEFAULT_NTFY_SETTINGS,
            ...sRes.ntfy,
            adminOrdersUrl: sRes.ntfy.adminOrdersUrl || (typeof window !== 'undefined' ? window.location.origin : ''),
          });
        }
        if (sRes.ntfyMeta) {
          setNtfyMeta(sRes.ntfyMeta);
        }
        if (sRes.orderLimits) {
          setOrderLimits(sRes.orderLimits);
          setMaxCodPkr(String(paisaToPkr(sRes.orderLimits.maxCodOrderPaisa)));
        }
        if (mode === 'settings') {
          setBlocklist(blRes.entries || []);
          setBlocklistReady(blRes.tableReady !== false);
        }
        setBundle(bRes.published || bRes.draft);
      } else if (mode === 'security') {
        const res = await adminFetch<{ enabled: boolean; users: StaffRow[] }>('/admin/security/staff');
        setStaffEnabled(res.enabled);
        setStaffUsers(res.users);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to load settings.');
    }
  }, [mode, subQuery, subStatus, logPage, logQuery, logAction]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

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

  if (mode === 'discounts') {
    const createCoupon = async (e: FormEvent) => {
      e.preventDefault();
      setErr(null);
      setMsg(null);
      try {
        const valueNum = cType === 'fixed' ? pkrToPaisa(Number(cValue || 0)) : Number(cValue || 0);
        await adminFetch('/admin/coupons', {
          method: 'POST',
          body: JSON.stringify({
            code: cCode,
            discountType: cType,
            discountValue: valueNum,
            minSpendPaisa: pkrToPaisa(Number(cMinPkr || 0)),
            maxUses: cMaxUses ? Number(cMaxUses) : null,
            expiresAt: cExpiresAt ? `${cExpiresAt}T23:59:59.000Z` : null,
          }),
        });
        setCCode('');
        setCExpiresAt('');
        setCMaxUses('');
        setMsg('Promo code created.');
        await loadData();
      } catch (e2) {
        setErr(e2 instanceof Error ? e2.message : 'Failed to create coupon.');
      }
    };

    const saveCouponEdit = async (id: string) => {
      setErr(null);
      setMsg(null);
      try {
        const val =
          editCoupon.discountType === 'fixed'
            ? pkrToPaisa(Number(editCoupon.discountValue || 0))
            : editCoupon.discountType === 'free_shipping'
              ? 0
              : Number(editCoupon.discountValue || 0);
        await adminFetch(`/admin/coupons/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            code: editCoupon.code.trim().toUpperCase(),
            discountType: editCoupon.discountType,
            discountValue: val,
            minSpendPaisa: pkrToPaisa(Number(editCoupon.minSpendPkr || 0)),
            maxUses: editCoupon.maxUses.trim() ? Number(editCoupon.maxUses) : null,
            expiresAt: editCoupon.expiresAt ? `${editCoupon.expiresAt}T23:59:59.000Z` : null,
            isActive: editCoupon.isActive,
          }),
        });
        setEditingCouponId(null);
        setMsg('Promo code updated.');
        await loadData();
      } catch (e2) {
        setErr(e2 instanceof Error ? e2.message : 'Failed to update coupon.');
      }
    };

    const toggleCoupon = async (c: CouponRow) => {
      setErr(null);
      try {
        await adminFetch(`/admin/coupons/${c.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ isActive: Number(c.is_active) !== 1 }),
        });
        await loadData();
      } catch (e2) {
        setErr(e2 instanceof Error ? e2.message : 'Failed to toggle coupon.');
      }
    };

    const confirmDeleteCoupon = (c: CouponRow) => {
      setConfirmState({
        title: `Delete Coupon "${c.code}"?`,
        description: 'Customers will no longer be able to apply this discount code at checkout.',
        confirmLabel: 'Delete Coupon',
        tone: 'danger',
        onConfirm: () =>
          runConfirm(async () => {
            setErr(null);
            try {
              await adminFetch(`/admin/coupons/${c.id}`, { method: 'DELETE' });
              setMsg(`Deleted coupon "${c.code}".`);
              setConfirmState(null);
              await loadData();
            } catch (e2) {
              setErr(e2 instanceof Error ? e2.message : 'Failed to delete coupon.');
              setConfirmState(null);
            }
          }),
      });
    };

    return (
      <div className="space-y-6">
        <div>
          <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
            8. Discounts &amp; Coupons
          </h1>
          <p className="text-xs text-[#A1A1AA]">Create, edit, expire, or delete percentage, fixed PKR, or free shipping codes.</p>
        </div>
        {msg && <div className="border border-[#22C55E]/50 bg-[#22C55E]/10 p-3 text-xs text-[#86EFAC]">{msg}</div>}
        {err && <div className="border border-[#EF4444]/50 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">{err}</div>}

        <form onSubmit={createCoupon} className="border border-[#27272A] bg-[#0B0B0D] p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 items-end">
          <div>
            <label className="block text-[11px] text-[#A1A1AA] mb-1">Code</label>
            <input
              type="text"
              required
              placeholder="DROP10"
              value={cCode}
              onChange={(e) => setCCode(e.target.value.toUpperCase())}
              className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#A1A1AA] mb-1">Type</label>
            <select
              value={cType}
              onChange={(e) => setCType(e.target.value as typeof cType)}
              className="w-full h-9 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
            >
              <option value="percentage">Percentage (%)</option>
              <option value="fixed">Fixed (PKR)</option>
              <option value="free_shipping">Free Shipping</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-[#A1A1AA] mb-1">
              {cType === 'percentage' ? 'Percent %' : cType === 'fixed' ? 'Amount (PKR)' : 'Value (0)'}
            </label>
            <input
              type="number"
              value={cType === 'free_shipping' ? '0' : cValue}
              disabled={cType === 'free_shipping'}
              onChange={(e) => setCValue(e.target.value)}
              className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#A1A1AA] mb-1">Min Spend (PKR)</label>
            <input
              type="number"
              value={cMinPkr}
              onChange={(e) => setCMinPkr(e.target.value)}
              className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#A1A1AA] mb-1">Max Uses</label>
            <input
              type="number"
              placeholder="Unlimited"
              value={cMaxUses}
              onChange={(e) => setCMaxUses(e.target.value)}
              className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#A1A1AA] mb-1">Expires (opt)</label>
            <input
              type="date"
              value={cExpiresAt}
              onChange={(e) => setCExpiresAt(e.target.value)}
              className="w-full h-9 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
            />
          </div>
          <button
            type="submit"
            className="h-9 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase tracking-wider inline-flex items-center justify-center gap-1 cursor-pointer hover:bg-white"
          >
            <Plus className="w-3.5 h-3.5" /> Create
          </button>
        </form>

        <div className="border border-[#27272A] bg-[#0B0B0D] overflow-x-auto">
          <table className="w-full text-xs min-w-[700px]">
            <thead className="border-b border-[#27272A] text-[#A1A1AA] text-left">
              <tr>
                <th className="p-3">Code</th>
                <th className="p-3">Discount</th>
                <th className="p-3">Min Spend</th>
                <th className="p-3">Uses / Max</th>
                <th className="p-3">Expires</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1C1C21]">
              {coupons.map((c) => {
                const isEditing = editingCouponId === c.id;
                if (isEditing) {
                  return (
                    <tr key={c.id} className="bg-[#141417]">
                      <td className="p-2">
                        <input
                          type="text"
                          value={editCoupon.code}
                          onChange={(e) => setEditCoupon((d) => ({ ...d, code: e.target.value.toUpperCase() }))}
                          className="w-full h-8 px-2 bg-[#050505] border border-[#3F3F46] text-white font-mono"
                        />
                      </td>
                      <td className="p-2">
                        <div className="flex gap-1">
                          <select
                            value={editCoupon.discountType}
                            onChange={(e) =>
                              setEditCoupon((d) => ({
                                ...d,
                                discountType: e.target.value as CouponRow['discount_type'],
                              }))
                            }
                            className="h-8 px-1.5 bg-[#050505] border border-[#3F3F46] text-white"
                          >
                            <option value="percentage">%</option>
                            <option value="fixed">PKR</option>
                            <option value="free_shipping">Ship</option>
                          </select>
                          <input
                            type="number"
                            disabled={editCoupon.discountType === 'free_shipping'}
                            value={editCoupon.discountType === 'free_shipping' ? '0' : editCoupon.discountValue}
                            onChange={(e) => setEditCoupon((d) => ({ ...d, discountValue: e.target.value }))}
                            className="w-20 h-8 px-2 bg-[#050505] border border-[#3F3F46] text-white"
                          />
                        </div>
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          value={editCoupon.minSpendPkr}
                          onChange={(e) => setEditCoupon((d) => ({ ...d, minSpendPkr: e.target.value }))}
                          className="w-24 h-8 px-2 bg-[#050505] border border-[#3F3F46] text-white"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          placeholder="∞"
                          value={editCoupon.maxUses}
                          onChange={(e) => setEditCoupon((d) => ({ ...d, maxUses: e.target.value }))}
                          className="w-20 h-8 px-2 bg-[#050505] border border-[#3F3F46] text-white"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="date"
                          value={editCoupon.expiresAt}
                          onChange={(e) => setEditCoupon((d) => ({ ...d, expiresAt: e.target.value }))}
                          className="h-8 px-2 bg-[#050505] border border-[#3F3F46] text-white"
                        />
                      </td>
                      <td className="p-2">
                        <label className="inline-flex items-center gap-1 text-white cursor-pointer">
                          <input
                            type="checkbox"
                            checked={editCoupon.isActive}
                            onChange={(e) => setEditCoupon((d) => ({ ...d, isActive: e.target.checked }))}
                          />
                          On
                        </label>
                      </td>
                      <td className="p-2 text-right whitespace-nowrap">
                        <div className="inline-flex gap-1">
                          <button
                            type="button"
                            onClick={() => void saveCouponEdit(c.id)}
                            className="px-2 py-1 bg-[#EAEAEA] text-[#09090B] font-semibold cursor-pointer"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingCouponId(null)}
                            className="px-2 py-1 border border-[#3F3F46] text-[#A1A1AA] cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                }

                return (
                  <tr key={c.id}>
                    <td className="p-3 font-mono text-white font-semibold">{c.code}</td>
                    <td className="p-3 text-[#D4D4D8]">
                      {c.discount_type === 'percentage'
                        ? `${c.discount_value}% off`
                        : c.discount_type === 'fixed'
                          ? `${formatPKR(c.discount_value)} off`
                          : 'Free Shipping'}
                    </td>
                    <td className="p-3 text-[#A1A1AA]">{formatPKR(c.min_spend_paisa)}</td>
                    <td className="p-3 tabular-nums text-[#A1A1AA]">
                      {c.used_count} / {c.max_uses ?? '∞'}
                    </td>
                    <td className="p-3 text-[#A1A1AA]">{c.expires_at ? toDateInputValue(c.expires_at) : 'Never'}</td>
                    <td className="p-3">
                      <button
                        type="button"
                        onClick={() => void toggleCoupon(c)}
                        className={`px-2 py-0.5 text-[11px] border cursor-pointer ${
                          Number(c.is_active) === 1
                            ? 'border-[#22C55E]/50 text-[#86EFAC]'
                            : 'border-[#3F3F46] text-[#A1A1AA]'
                        }`}
                      >
                        {Number(c.is_active) === 1 ? 'Active' : 'Disabled'}
                      </button>
                    </td>
                    <td className="p-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCouponId(c.id);
                            setEditCoupon({
                              code: c.code,
                              discountType: c.discount_type,
                              discountValue:
                                c.discount_type === 'fixed'
                                  ? String(paisaToPkr(c.discount_value))
                                  : String(c.discount_value),
                              minSpendPkr: String(paisaToPkr(c.min_spend_paisa)),
                              maxUses: c.max_uses !== null && c.max_uses !== undefined ? String(c.max_uses) : '',
                              expiresAt: toDateInputValue(c.expires_at),
                              isActive: Number(c.is_active) === 1,
                            });
                          }}
                          className="px-2 py-1 border border-[#3F3F46] text-white hover:border-white cursor-pointer"
                          title="Edit coupon"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => confirmDeleteCoupon(c)}
                          className="px-2 py-1 border border-[#3F3F46] text-[#FCA5A5] hover:border-[#EF4444] cursor-pointer"
                          title="Delete coupon"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {coupons.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-[#71717A]">
                    No coupon codes created yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {confirmModalEl}
      </div>
    );
  }

  if (mode === 'marketing') {
    const exportSubscribersCsv = () => {
      const header = 'email,status,subscribed_at';
      const lines = subscribers.map((s) =>
        [
          `"${s.email.replace(/"/g, '""')}"`,
          `"${s.status}"`,
          `"${s.subscribed_at}"`,
        ].join(',')
      );
      const blob = new Blob([`\uFEFF${[header, ...lines].join('\n')}`], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'ethereal-subscribers.csv';
      a.click();
      URL.revokeObjectURL(a.href);
    };

    const toggleSubscriber = async (s: SubscriberRow) => {
      setErr(null);
      setMsg(null);
      try {
        const endpoint =
          s.status === 'subscribed'
            ? `/admin/marketing/subscribers/${s.id}/unsubscribe`
            : `/admin/marketing/subscribers/${s.id}/resubscribe`;
        await adminFetch(endpoint, { method: 'POST' });
        setMsg(s.status === 'subscribed' ? `Unsubscribed ${s.email}.` : `Re-subscribed ${s.email}.`);
        await loadData();
      } catch (e2) {
        setErr(e2 instanceof Error ? e2.message : 'Unable to update subscriber.');
      }
    };

    const confirmDeleteSubscriber = (s: SubscriberRow) => {
      setConfirmState({
        title: 'Delete Subscriber?',
        description: `Permanently delete "${s.email}" from the newsletter list?`,
        confirmLabel: 'Delete Subscriber',
        tone: 'danger',
        onConfirm: () =>
          runConfirm(async () => {
            setErr(null);
            try {
              await adminFetch(`/admin/marketing/subscribers/${s.id}`, { method: 'DELETE' });
              setMsg(`Removed ${s.email}.`);
              setConfirmState(null);
              await loadData();
            } catch (e2) {
              setErr(e2 instanceof Error ? e2.message : 'Unable to delete subscriber.');
              setConfirmState(null);
            }
          }),
      });
    };

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
              9. Marketing &amp; Subscribers
            </h1>
            <p className="text-xs text-[#A1A1AA]">
              Manage opt-in email subscribers separately from 30-day guest order data.
            </p>
          </div>
          <button
            type="button"
            onClick={exportSubscribersCsv}
            disabled={subscribers.length === 0}
            className="h-9 px-3 border border-[#3F3F46] text-xs text-white inline-flex items-center gap-1.5 cursor-pointer hover:border-white disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" /> Export CSV
          </button>
        </div>

        {msg && <div className="border border-[#22C55E]/50 bg-[#22C55E]/10 p-3 text-xs text-[#86EFAC]">{msg}</div>}
        {err && <div className="border border-[#EF4444]/50 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">{err}</div>}

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-[#71717A] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={subQuery}
              onChange={(e) => setSubQuery(e.target.value)}
              placeholder="Search email..."
              className="w-full h-9 pl-8 pr-3 bg-[#0B0B0D] border border-[#27272A] text-xs text-white"
            />
          </div>
          <select
            value={subStatus}
            onChange={(e) => setSubStatus(e.target.value as typeof subStatus)}
            className="h-9 px-2.5 bg-[#0B0B0D] border border-[#27272A] text-xs text-white"
          >
            <option value="all">All Statuses</option>
            <option value="subscribed">Subscribed</option>
            <option value="unsubscribed">Unsubscribed</option>
          </select>
        </div>

        <div className="border border-[#27272A] bg-[#0B0B0D] overflow-x-auto">
          <table className="w-full text-xs min-w-[540px]">
            <thead className="border-b border-[#27272A] text-[#A1A1AA] text-left">
              <tr>
                <th className="p-3">Email</th>
                <th className="p-3">Status</th>
                <th className="p-3">Subscribed At</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1C1C21]">
              {subscribers.map((s) => (
                <tr key={s.id}>
                  <td className="p-3 text-white">{s.email}</td>
                  <td className="p-3">
                    <span
                      className={`px-2 py-0.5 border text-[10px] uppercase ${
                        s.status === 'subscribed'
                          ? 'border-[#22C55E]/50 text-[#86EFAC]'
                          : 'border-[#52525B] text-[#A1A1AA]'
                      }`}
                    >
                      {s.status}
                    </span>
                  </td>
                  <td className="p-3 text-[#A1A1AA]">{formatKarachiDateTime(s.subscribed_at)}</td>
                  <td className="p-3 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void toggleSubscriber(s)}
                        className="px-2.5 py-1 border border-[#3F3F46] text-[11px] text-[#D4D4D8] hover:text-white cursor-pointer"
                      >
                        {s.status === 'subscribed' ? 'Unsubscribe' : 'Re-subscribe'}
                      </button>
                      <button
                        type="button"
                        onClick={() => confirmDeleteSubscriber(s)}
                        className="px-2 py-1 border border-[#3F3F46] text-[#FCA5A5] hover:border-[#EF4444] cursor-pointer"
                        title="Delete subscriber"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {subscribers.length === 0 && (
                <tr>
                  <td colSpan={4} className="p-6 text-center text-[#71717A]">
                    No newsletter subscribers match the current filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {confirmModalEl}
      </div>
    );
  }

  if (mode === 'activity') {
    const totalPages = Math.max(1, Math.ceil(logTotal / 50));

    const rollback = async (versionId: string) => {
      try {
        const res = await adminFetch<{ versionNumber: number }>('/admin/site/rollback', {
          method: 'POST',
          body: JSON.stringify({ versionId }),
        });
        setMsg(`Storefront rolled back to v${res.versionNumber}.`);
        setConfirmState(null);
        await loadData();
      } catch (e: unknown) {
        const apiErr = e as { code?: string; message?: string };
        setConfirmState(null);
        if (apiErr.code === 'REAUTH_REQUIRED') {
          onRequireReauth(() => rollback(versionId));
          return;
        }
        setErr(apiErr.message || 'Rollback failed');
      }
    };

    const confirmRollback = (v: { id: string; version_number: number }) => {
      setConfirmState({
        title: `Rollback Storefront to v${v.version_number}?`,
        description: `This publishes snapshot v${v.version_number} immediately to live customers. Owner re-authentication may be required.`,
        confirmLabel: `Rollback to v${v.version_number}`,
        tone: 'warning',
        onConfirm: () => runConfirm(() => rollback(v.id)),
      });
    };

    return (
      <div className="space-y-6">
        <div>
          <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
            14. Activity &amp; Versions
          </h1>
          <p className="text-xs text-[#A1A1AA]">PII-safe audit log of admin edits, publishes, rollbacks, and holds.</p>
        </div>
        {msg && <div className="border border-[#22C55E]/50 bg-[#22C55E]/10 p-3 text-xs text-[#86EFAC]">{msg}</div>}
        {err && <div className="border border-[#EF4444]/50 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">{err}</div>}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="border border-[#27272A] bg-[#0B0B0D] p-4 space-y-3">
            <h2 className="text-sm font-semibold text-white">Published Storefront Versions</h2>
            <div className="space-y-2 max-h-[540px] overflow-y-auto">
              {versions.map((v) => (
                <div key={v.id} className="border border-[#27272A] bg-[#111114] p-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs min-w-0">
                    <p className="text-white font-semibold">
                      v{v.version_number} · {v.status}
                    </p>
                    <p className="text-[11px] text-[#A1A1AA] break-words">{v.note}</p>
                    <p className="text-[10px] text-[#71717A]">{formatKarachiDateTime(v.published_at || v.created_at)}</p>
                  </div>
                  {v.status !== 'draft' && (
                    <button
                      type="button"
                      onClick={() => confirmRollback(v)}
                      className="px-2.5 py-1 border border-[#3F3F46] text-[11px] text-white hover:border-white cursor-pointer shrink-0"
                    >
                      Rollback
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="border border-[#27272A] bg-[#0B0B0D] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-white">Audit Trail ({logTotal})</h2>
              <span className="text-[11px] text-[#71717A]">
                Page {logPage} / {totalPages}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#71717A] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={logQuery}
                  onChange={(e) => {
                    setLogPage(1);
                    setLogQuery(e.target.value);
                  }}
                  placeholder="Search email, action, target..."
                  className="w-full h-8 pl-8 pr-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                />
              </div>
              <select
                value={logAction}
                onChange={(e) => {
                  setLogPage(1);
                  setLogAction(e.target.value);
                }}
                className="h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
              >
                <option value="">All Actions</option>
                {logActions.map((act) => (
                  <option key={act} value={act}>
                    {act}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2 max-h-[460px] overflow-y-auto">
              {logs.map((l) => (
                <div key={l.id} className="border-b border-[#1C1C21] pb-2 text-xs flex flex-wrap justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-white font-medium break-all">{l.action}</span>{' '}
                    <span className="text-[#71717A] break-all">
                      ({l.target_type} {l.target_id || ''})
                    </span>
                    <p className="text-[11px] text-[#A1A1AA] break-all">{l.actor_email}</p>
                  </div>
                  <span className="text-[10px] text-[#71717A] shrink-0">{formatKarachiDateTime(l.created_at)}</span>
                </div>
              ))}
              {logs.length === 0 && <p className="text-xs text-[#71717A] py-4 text-center">No audit entries match.</p>}
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-[#27272A] text-xs">
              <button
                type="button"
                disabled={logPage <= 1}
                onClick={() => setLogPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 border border-[#3F3F46] text-white disabled:opacity-40 cursor-pointer"
              >
                Prev
              </button>
              <span className="text-[#A1A1AA]">
                Page {logPage} of {totalPages}
              </span>
              <button
                type="button"
                disabled={logPage >= totalPages}
                onClick={() => setLogPage((p) => Math.min(totalPages, p + 1))}
                className="px-3 py-1 border border-[#3F3F46] text-white disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        </div>
        {confirmModalEl}
      </div>
    );
  }

  if (mode === 'features') {
    const flagDescriptions: Array<{ key: keyof FeatureFlags; label: string; desc: string }> = [
      { key: 'categoriesEnabled', label: 'Categories', desc: 'Enable storefront category filters and Admin category editing.' },
      { key: 'customVariantsEnabled', label: 'Custom Variants', desc: 'Allow color/attribute dimensions beyond standard S/M/L/XL sizes.' },
      { key: 'returnsWorkflowEnabled', label: 'Returns Workflow', desc: 'Unlock customer return request forms (kept OFF per ETHEREAL policy).' },
      { key: 'abandonedCartEnabled', label: 'Abandoned Cart', desc: 'Track abandoned bags when opted in.' },
      { key: 'orderNotesEnabled', label: 'Order Notes', desc: 'Show optional delivery landmark / sizing note field at checkout.' },
      { key: 'customerReviewsEnabled', label: 'Customer Reviews', desc: 'Display verified/curated product reviews on Product Details.' },
      { key: 'staffManagementEnabled', label: 'Staff Management', desc: 'Unlock inviting additional staff admin accounts (enforced server-side).' },
      { key: 'maintenanceMode', label: 'Maintenance Mode', desc: 'Replace storefront routes with Maintenance Mode page while keeping Admin accessible.' },
      { key: 'googleLoginEnabled', label: 'Google Sign-In', desc: 'Allow Google OAuth sign-in when configured in Wrangler secrets.' },
      { key: 'twoFactorRequired', label: 'Require 2FA for Staff', desc: 'Encourage/require 2FA authenticator setup for admin accounts.' },
    ];

    const saveFlags = async () => {
      setErr(null);
      setMsg(null);
      try {
        await adminFetch('/admin/settings/feature-flags', {
          method: 'PUT',
          body: JSON.stringify({ flags }),
        });
        setMsg('Feature flags updated. Disabling a module preserves existing stored records.');
      } catch (e) {
        setErr(e instanceof Error ? e.message : 'Unable to save flags.');
      }
    };

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
              15. Feature Flags
            </h1>
            <p className="text-xs text-[#A1A1AA]">
              Turn store modules ON or OFF anytime without losing underlying data.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void saveFlags()}
            className="px-4 py-2 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase cursor-pointer hover:bg-white"
          >
            Save Feature Flags
          </button>
        </div>

        {msg && <div className="border border-[#22C55E]/50 bg-[#22C55E]/10 p-3 text-xs text-[#86EFAC]">{msg}</div>}
        {err && <div className="border border-[#EF4444]/50 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">{err}</div>}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {flagDescriptions.map((item) => (
            <label
              key={item.key}
              className="border border-[#27272A] bg-[#0B0B0D] p-4 flex items-start justify-between gap-4 cursor-pointer"
            >
              <div className="space-y-1">
                <p className="text-sm font-medium text-white">{item.label}</p>
                <p className="text-xs text-[#A1A1AA]">{item.desc}</p>
              </div>
              <input
                type="checkbox"
                checked={flags[item.key]}
                onChange={(e) => setFlags((prev) => ({ ...prev, [item.key]: e.target.checked }))}
                className="mt-1 shrink-0"
              />
            </label>
          ))}
        </div>
      </div>
    );
  }

  if (mode === 'security') {
    const start2faSetup = async () => {
      setErr(null);
      try {
        const res = await adminFetch<{ secret: string; otpauthUri: string }>('/admin/auth/2fa/setup', {
          method: 'POST',
        });
        setTotpSetup(res);
      } catch (e2) {
        setErr(e2 instanceof Error ? e2.message : 'Unable to start 2FA setup.');
      }
    };

    const confirm2faEnable = async (e: FormEvent) => {
      e.preventDefault();
      if (!totpSetup) return;
      setErr(null);
      try {
        const res = await adminFetch<{ recoveryCodes: string[] }>('/admin/auth/2fa/enable', {
          method: 'POST',
          body: JSON.stringify({ secret: totpSetup.secret, code: totpEnableCode }),
        });
        setRecoveryCodes(res.recoveryCodes);
        setTotpSetup(null);
        setTotpEnableCode('');
        onUserUpdated({ ...user, totpEnabled: true });
        setMsg('2FA Authenticator enabled. Store the recovery codes below safely.');
      } catch (e2) {
        setErr(e2 instanceof Error ? e2.message : 'Invalid authenticator code.');
      }
    };

    const disable2fa = async () => {
      try {
        await adminFetch('/admin/auth/2fa/disable', { method: 'POST' });
        onUserUpdated({ ...user, totpEnabled: false });
        setMsg('2FA Authenticator disabled.');
      } catch (e2: unknown) {
        const apiErr = e2 as { code?: string; message?: string };
        if (apiErr.code === 'REAUTH_REQUIRED') {
          onRequireReauth(() => disable2fa());
          return;
        }
        setErr(apiErr.message || 'Unable to disable 2FA.');
      }
    };

    const changePassword = async (e: FormEvent) => {
      e.preventDefault();
      const submit = async () => {
        try {
          await adminFetch('/admin/auth/password', {
            method: 'POST',
            body: JSON.stringify({ newPassword }),
          });
          setNewPassword('');
          setMsg('Owner password updated.');
        } catch (e2: unknown) {
          const apiErr = e2 as { code?: string; message?: string };
          if (apiErr.code === 'REAUTH_REQUIRED') {
            onRequireReauth(submit);
            return;
          }
          setErr(apiErr.message || 'Password update failed.');
        }
      };
      await submit();
    };

    const inviteStaff = async (e: FormEvent) => {
      e.preventDefault();
      const submit = async () => {
        try {
          await adminFetch('/admin/security/staff', {
            method: 'POST',
            body: JSON.stringify({
              email: staffEmail,
              displayName: staffName,
              role: staffRole,
              password: staffPass,
            }),
          });
          setStaffEmail('');
          setStaffName('');
          setStaffPass('');
          setMsg('Staff account created.');
          await loadData();
        } catch (e2: unknown) {
          const apiErr = e2 as { code?: string; message?: string };
          if (apiErr.code === 'REAUTH_REQUIRED') {
            onRequireReauth(submit);
            return;
          }
          setErr(apiErr.message || 'Unable to create staff account.');
        }
      };
      await submit();
    };

    const saveStaffEdit = async (id: string) => {
      const submit = async () => {
        setErr(null);
        setMsg(null);
        try {
          const body: Record<string, unknown> = {
            displayName: editStaff.displayName.trim(),
            role: editStaff.role,
            isActive: editStaff.isActive,
          };
          if (editStaff.password.trim()) {
            body.password = editStaff.password.trim();
          }
          await adminFetch(`/admin/security/staff/${id}`, {
            method: 'PATCH',
            body: JSON.stringify(body),
          });
          setEditingStaffId(null);
          setMsg('Staff account updated.');
          await loadData();
        } catch (e2: unknown) {
          const apiErr = e2 as { code?: string; message?: string };
          if (apiErr.code === 'REAUTH_REQUIRED') {
            onRequireReauth(submit);
            return;
          }
          setErr(apiErr.message || 'Unable to update staff account.');
        }
      };
      await submit();
    };

    const confirmDeleteStaff = (u: StaffRow) => {
      const doDelete = async () => {
        setErr(null);
        try {
          await adminFetch(`/admin/security/staff/${u.id}`, { method: 'DELETE' });
          setMsg(`Deleted staff account ${u.email}.`);
          setConfirmState(null);
          await loadData();
        } catch (e2: unknown) {
          const apiErr = e2 as { code?: string; message?: string };
          setConfirmState(null);
          if (apiErr.code === 'REAUTH_REQUIRED') {
            onRequireReauth(doDelete);
            return;
          }
          setErr(apiErr.message || 'Unable to delete staff account.');
        }
      };
      setConfirmState({
        title: `Delete Staff Account "${u.display_name}"?`,
        description: `All active sessions for ${u.email} will be revoked immediately and the account will be permanently deleted.`,
        confirmLabel: 'Delete Staff',
        tone: 'danger',
        onConfirm: () => runConfirm(doDelete),
      });
    };

    return (
      <div className="space-y-6">
        <div>
          <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
            16. Security &amp; Access
          </h1>
          <p className="text-xs text-[#A1A1AA]">
            TOTP 2FA authenticator setup, recovery codes, password rotation, and staff account management.
          </p>
        </div>

        {msg && <div className="border border-[#22C55E]/50 bg-[#22C55E]/10 p-3 text-xs text-[#86EFAC]">{msg}</div>}
        {err && <div className="border border-[#EF4444]/50 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">{err}</div>}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* 2FA Card */}
          <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-[#EAEAEA]" />
                <h2 className="text-sm font-semibold text-white">Two-Factor Authentication (TOTP)</h2>
              </div>
              <span
                className={`text-[11px] px-2 py-0.5 border ${
                  user.totpEnabled ? 'border-[#22C55E]/50 text-[#86EFAC]' : 'border-[#3F3F46] text-[#A1A1AA]'
                }`}
              >
                {user.totpEnabled ? 'Enabled' : 'Disabled'}
              </span>
            </div>

            {!user.totpEnabled ? (
              !totpSetup ? (
                <button
                  type="button"
                  onClick={() => void start2faSetup()}
                  className="px-4 py-2 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase cursor-pointer"
                >
                  Set Up 2FA Authenticator
                </button>
              ) : (
                <form onSubmit={confirm2faEnable} className="space-y-3 border border-[#27272A] bg-[#111114] p-4">
                  <p className="text-xs text-[#D4D4D8]">
                    Add this secret key to Google Authenticator / Authy / 1Password:
                  </p>
                  <code className="block p-2 bg-[#050505] border border-[#27272A] text-xs text-white select-all break-all">
                    {totpSetup.secret}
                  </code>
                  <p className="text-[11px] text-[#71717A] break-all">
                    URI: {(totpSetup as { otpauthUri?: string; otpauthUrl?: string }).otpauthUrl || totpSetup.otpauthUri}
                  </p>
                  <input
                    type="text"
                    required
                    maxLength={6}
                    placeholder="Enter 6-digit code to verify"
                    value={totpEnableCode}
                    onChange={(e) => setTotpEnableCode(e.target.value)}
                    className="w-full h-9 px-3 bg-[#050505] border border-[#27272A] text-xs text-white tabular-nums"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase cursor-pointer"
                  >
                    Verify &amp; Enable 2FA
                  </button>
                </form>
              )
            ) : (
              <button
                type="button"
                onClick={() => void disable2fa()}
                className="px-4 py-2 border border-[#EF4444]/60 text-xs text-[#FCA5A5] cursor-pointer"
              >
                Disable 2FA (Requires Re-auth)
              </button>
            )}

            {recoveryCodes.length > 0 && (
              <div className="border border-[#EAB308]/50 bg-[#EAB308]/10 p-3 space-y-2">
                <p className="text-xs font-semibold text-[#FDE047]">
                  Save These Single-Use Recovery Codes Now (Shown Once):
                </p>
                <div className="grid grid-cols-2 gap-1.5 font-mono text-xs text-white">
                  {recoveryCodes.map((rc) => (
                    <code key={rc} className="px-2 py-1 bg-[#050505] border border-[#27272A]">
                      {rc}
                    </code>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Password Rotation */}
          <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#EAEAEA]" />
              <h2 className="text-sm font-semibold text-white">Update Owner Password</h2>
            </div>
            <form onSubmit={changePassword} className="space-y-3">
              <input
                type="password"
                minLength={10}
                required
                placeholder="New password (minimum 10 characters)"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full h-9 px-3 bg-[#050505] border border-[#27272A] text-xs text-white"
              />
              <button
                type="submit"
                className="px-4 py-2 border border-[#3F3F46] text-xs text-white hover:border-white cursor-pointer"
              >
                Change Password
              </button>
            </form>
          </div>
        </div>

        {/* Staff Accounts */}
        <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#EAEAEA]" />
            <h2 className="text-sm font-semibold text-white">Staff Access &amp; Roles</h2>
          </div>

          {!staffEnabled ? (
            <p className="text-xs text-[#A1A1AA]">
              Staff Management is currently turned OFF in 15. Feature Flags. Only the primary Owner operates the store.
              Existing accounts are preserved safely below.
            </p>
          ) : (
            <form onSubmit={inviteStaff} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
              <input
                type="email"
                required
                placeholder="Staff email"
                value={staffEmail}
                onChange={(e) => setStaffEmail(e.target.value)}
                className="h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
              />
              <input
                type="text"
                required
                placeholder="Display name"
                value={staffName}
                onChange={(e) => setStaffName(e.target.value)}
                className="h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
              />
              <select
                value={staffRole}
                onChange={(e) => setStaffRole(e.target.value as AdminRole)}
                className="h-9 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
              >
                <option value="Order Manager">Order Manager</option>
                <option value="Product Manager">Product Manager</option>
                <option value="Admin">Admin</option>
              </select>
              <input
                type="password"
                required
                minLength={10}
                placeholder="Temp password (10+)"
                value={staffPass}
                onChange={(e) => setStaffPass(e.target.value)}
                className="h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
              />
              <button
                type="submit"
                className="h-9 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase cursor-pointer"
              >
                Add Staff
              </button>
            </form>
          )}

          <div className="space-y-2 text-xs">
            {staffUsers.map((u) => {
              const isSelf = u.id === user.id;
              const isOwner = u.role === 'Owner';
              const isEditing = editingStaffId === u.id;
              return (
                <div key={u.id} className="border border-[#27272A] bg-[#111114] px-3 py-2.5 space-y-2">
                  {isEditing ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 items-center">
                      <input
                        type="text"
                        value={editStaff.displayName}
                        onChange={(e) => setEditStaff((d) => ({ ...d, displayName: e.target.value }))}
                        placeholder="Display Name"
                        className="h-8 px-2 bg-[#050505] border border-[#3F3F46] text-white"
                      />
                      <select
                        value={editStaff.role}
                        disabled={isOwner}
                        onChange={(e) => setEditStaff((d) => ({ ...d, role: e.target.value as AdminRole }))}
                        className="h-8 px-2 bg-[#050505] border border-[#3F3F46] text-white disabled:opacity-50"
                      >
                        {isOwner && <option value="Owner">Owner</option>}
                        <option value="Order Manager">Order Manager</option>
                        <option value="Product Manager">Product Manager</option>
                        <option value="Admin">Admin</option>
                      </select>
                      <input
                        type="password"
                        value={editStaff.password}
                        onChange={(e) => setEditStaff((d) => ({ ...d, password: e.target.value }))}
                        placeholder="Reset password (opt, 10+)"
                        className="h-8 px-2 bg-[#050505] border border-[#3F3F46] text-white"
                      />
                      <label className="inline-flex items-center gap-1.5 text-white cursor-pointer">
                        <input
                          type="checkbox"
                          disabled={isSelf}
                          checked={editStaff.isActive}
                          onChange={(e) => setEditStaff((d) => ({ ...d, isActive: e.target.checked }))}
                        />
                        Active
                      </label>
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => void saveStaffEdit(u.id)}
                          className="px-2.5 py-1 bg-[#EAEAEA] text-[#09090B] font-semibold cursor-pointer"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingStaffId(null)}
                          className="px-2 py-1 border border-[#3F3F46] text-[#A1A1AA] cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="text-white font-medium">{u.display_name}</span>{' '}
                        <span className="text-[#71717A] break-all">({u.email})</span>
                        {isSelf && <span className="ml-2 text-[10px] text-[#EAB308]">(You)</span>}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`px-1.5 py-0.5 border text-[10px] uppercase ${
                            Number(u.is_active) === 1
                              ? 'border-[#22C55E]/50 text-[#86EFAC]'
                              : 'border-[#EF4444]/50 text-[#FCA5A5]'
                          }`}
                        >
                          {Number(u.is_active) === 1 ? 'Active' : 'Disabled'}
                        </span>
                        <span className="text-[#A1A1AA]">
                          {u.role} · {u.totp_enabled ? '2FA ON' : '2FA OFF'}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingStaffId(u.id);
                            setEditStaff({
                              displayName: u.display_name,
                              role: u.role as AdminRole,
                              isActive: Number(u.is_active) === 1,
                              password: '',
                            });
                          }}
                          className="px-2 py-1 border border-[#3F3F46] text-white hover:border-white cursor-pointer"
                          title="Edit staff"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        {!isSelf && !isOwner && (
                          <button
                            type="button"
                            onClick={() => confirmDeleteStaff(u)}
                            className="px-2 py-1 border border-[#3F3F46] text-[#FCA5A5] hover:border-[#EF4444] cursor-pointer"
                            title="Delete staff"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        {confirmModalEl}
      </div>
    );
  }

  // Store Settings: Delivery Zones, Payments, ntfy, Store Meta (Section 17)
  const addShippingZone = () => {
    if (!newZoneName.trim()) return;
    const newZone: ShippingZone = {
      id: `zone-${Date.now().toString(36)}`,
      name: newZoneName.trim(),
      cityMatch: newZoneCity.trim() || null,
      ratePaisa: pkrToPaisa(Math.max(0, Number(newZoneFeePkr || 0))),
      estimatedDaysMin: Math.max(1, Number(newZoneMinDays || 1)),
      estimatedDaysMax: Math.max(1, Number(newZoneMaxDays || 3)),
      estimateDisclaimer: 'Estimated delivery window (not guaranteed)',
      isDefault: false,
      isActive: true,
    };
    setZones((prev) => [...prev, newZone]);
    setNewZoneName('');
    setNewZoneCity('');
    setMsg('New zone added to draft list — click "Save Shipping" to persist.');
  };

  const confirmDeleteZone = (z: ShippingZone) => {
    setConfirmState({
      title: `Delete Shipping Zone "${z.name}"?`,
      description: 'At least one active shipping zone must remain for checkout to work.',
      confirmLabel: 'Delete Zone',
      tone: 'danger',
      onConfirm: () =>
        runConfirm(async () => {
          setErr(null);
          try {
            await adminFetch(`/admin/settings/shipping/${z.id}`, { method: 'DELETE' });
            setZones((prev) => prev.filter((item) => item.id !== z.id));
            setMsg(`Deleted shipping zone "${z.name}".`);
            setConfirmState(null);
            await loadData();
          } catch (e2) {
            const msgText = e2 instanceof Error ? e2.message : 'Unable to delete shipping zone.';
            if (msgText.toLowerCase().includes('not found')) {
              setZones((prev) => prev.filter((item) => item.id !== z.id));
              setMsg(`Removed unsaved shipping zone "${z.name}".`);
            } else {
              setErr(msgText);
            }
            setConfirmState(null);
          }
        }),
    });
  };

  const saveShipping = async () => {
    setErr(null);
    setMsg(null);
    try {
      await adminFetch('/admin/settings/shipping', { method: 'PUT', body: JSON.stringify({ zones }) });
      setMsg('Shipping zones updated.');
      await loadData();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Failed to save shipping zones.');
    }
  };

  const savePayments = async () => {
    setErr(null);
    setMsg(null);
    try {
      await adminFetch('/admin/settings/payments', { method: 'PUT', body: JSON.stringify({ methods: payments }) });
      setMsg('Payment methods updated.');
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Failed to save payment methods.');
    }
  };

  const saveStoreMeta = async () => {
    if (!bundle) return;
    setErr(null);
    setMsg(null);
    try {
      const res = await adminFetch<{ ok: boolean; storeMeta: SiteBundle['storeMeta'] }>('/admin/site/meta', {
        method: 'PATCH',
        body: JSON.stringify({ storeMeta: bundle.storeMeta }),
      });
      if (res.storeMeta) {
        setBundle((prev) => (prev ? { ...prev, storeMeta: res.storeMeta } : prev));
      }
      setMsg('Store contact & identity saved live (Visual Builder draft left untouched).');
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Failed to save store metadata.');
    }
  };

  const generateSecureTopic = () => {
    const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const suffix = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
    setNtfy((prev) => ({ ...prev, topic: `ethereal-orders-${suffix}` }));
    setNtfyStatus(null);
    setTopicCopied(false);
  };

  const copyTopic = async () => {
    if (!ntfy.topic) return;
    try {
      await navigator.clipboard.writeText(ntfy.topic);
      setTopicCopied(true);
      window.setTimeout(() => setTopicCopied(false), 1800);
    } catch {
      setNtfyStatus({ ok: false, text: 'Could not copy automatically. Select and copy the topic manually.' });
    }
  };

  const saveNtfySettings = async () => {
    setNtfySaving(true);
    setNtfyStatus(null);
    setErr(null);
    try {
      const res = await adminFetch<{ ok: boolean; ntfy: NtfySettings; ntfyMeta: typeof ntfyMeta }>(
        '/admin/settings/ntfy',
        { method: 'PUT', body: JSON.stringify(ntfy) }
      );
      if (res.ntfy) setNtfy(res.ntfy);
      if (res.ntfyMeta) setNtfyMeta(res.ntfyMeta);
      setNtfyStatus({ ok: true, text: 'Notification settings saved.' });
    } catch (e) {
      setNtfyStatus({ ok: false, text: e instanceof Error ? e.message : 'Failed to save notification settings.' });
    } finally {
      setNtfySaving(false);
    }
  };

  const sendTestNtfy = async () => {
    setNtfyTesting(true);
    setNtfyStatus(null);
    try {
      const res = await adminFetch<{ ok: boolean; error?: string }>('/admin/notifications/ntfy/test', {
        method: 'POST',
        body: JSON.stringify({
          serverUrl: ntfy.serverUrl,
          topic: ntfyMeta.managedByEnvTopic ? '' : ntfy.topic,
          adminOrdersUrl: ntfy.adminOrdersUrl,
          priority: ntfy.priority,
        }),
      });
      if (res.ok) {
        setNtfyStatus({ ok: true, text: 'Test notification sent! Check your phone ntfy app.' });
      } else {
        setNtfyStatus({ ok: false, text: res.error || 'Test notification failed.' });
      }
    } catch (e) {
      setNtfyStatus({ ok: false, text: e instanceof Error ? e.message : 'Test notification failed.' });
    } finally {
      setNtfyTesting(false);
    }
  };

  const saveOrderLimits = async () => {
    setLimitsSaving(true);
    setErr(null);
    setMsg(null);
    try {
      const codNum = Number(maxCodPkr);
      if (!Number.isFinite(codNum) || codNum < 1000) {
        setErr('Max COD Order Value must be at least PKR 1,000.');
        return;
      }
      const payload: OrderLimitsSettings = {
        ...orderLimits,
        maxCodOrderPaisa: pkrToPaisa(Math.round(codNum)),
      };
      const res = await adminFetch<{ ok: boolean; orderLimits: OrderLimitsSettings }>('/admin/settings/order-limits', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      if (res.orderLimits) {
        setOrderLimits(res.orderLimits);
        setMaxCodPkr(String(paisaToPkr(res.orderLimits.maxCodOrderPaisa)));
      }
      setMsg('Order limits & anti-fake-order settings saved.');
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Failed to save order limits.');
    } finally {
      setLimitsSaving(false);
    }
  };

  const addBlocklistEntry = async (e: FormEvent) => {
    e.preventDefault();
    if (!blockValue.trim()) return;
    setBlockSaving(true);
    setErr(null);
    setMsg(null);
    try {
      await adminFetch('/admin/security/blocklist', {
        method: 'POST',
        body: JSON.stringify({
          kind: blockKind,
          value: blockValue.trim(),
          reason: blockReason.trim() || 'Blocked by store admin',
        }),
      });
      setBlockValue('');
      setBlockReason('');
      setMsg(`Added ${blockKind === 'ip' ? 'IP address' : 'phone number'} to blocklist.`);
      await loadData();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Failed to add blocklist entry.');
    } finally {
      setBlockSaving(false);
    }
  };

  const confirmRemoveBlockEntry = (entry: { id: string; kind: 'phone' | 'ip'; value: string }) => {
    setConfirmState({
      title: `Unblock ${entry.kind === 'ip' ? 'IP' : 'Phone'} ${entry.value}?`,
      description: 'Future orders from this phone or IP will be allowed again subject to standard rate limits.',
      confirmLabel: 'Unblock',
      tone: 'warning',
      onConfirm: () =>
        runConfirm(async () => {
          setErr(null);
          try {
            await adminFetch(`/admin/security/blocklist/${entry.id}`, { method: 'DELETE' });
            setBlocklist((prev) => prev.filter((item) => item.id !== entry.id));
            setMsg(`Unblocked ${entry.value}.`);
            setConfirmState(null);
          } catch (e2) {
            setErr(e2 instanceof Error ? e2.message : 'Failed to remove blocklist entry.');
            setConfirmState(null);
          }
        }),
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
          17. Store Settings
        </h1>
        <p className="text-xs text-[#A1A1AA]">
          Configure shipping zones, manual payment accounts, ntfy alerts, and studio identity.
        </p>
      </div>
      {msg && <div className="border border-[#22C55E]/50 bg-[#22C55E]/10 p-3 text-xs text-[#86EFAC]">{msg}</div>}
      {err && <div className="border border-[#EF4444]/50 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">{err}</div>}

      {/* Delivery Zones */}
      <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white">Shipping Zones (PKR)</h2>
          <button
            type="button"
            onClick={() => void saveShipping()}
            className="px-3 py-1.5 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase inline-flex items-center gap-1 cursor-pointer hover:bg-white"
          >
            <Check className="w-3.5 h-3.5" /> Save Shipping
          </button>
        </div>

        {/* Add new shipping zone */}
        <div className="border border-[#27272A] bg-[#111114] p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 items-end">
          <input
            type="text"
            placeholder="Zone name (e.g. Express Lahore)"
            value={newZoneName}
            onChange={(e) => setNewZoneName(e.target.value)}
            className="h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
          />
          <input
            type="text"
            placeholder="City match (optional)"
            value={newZoneCity}
            onChange={(e) => setNewZoneCity(e.target.value)}
            className="h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
          />
          <input
            type="number"
            placeholder="Fee (PKR)"
            value={newZoneFeePkr}
            onChange={(e) => setNewZoneFeePkr(e.target.value)}
            className="h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
          />
          <input
            type="number"
            placeholder="Min days"
            value={newZoneMinDays}
            onChange={(e) => setNewZoneMinDays(e.target.value)}
            className="h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
          />
          <input
            type="number"
            placeholder="Max days"
            value={newZoneMaxDays}
            onChange={(e) => setNewZoneMaxDays(e.target.value)}
            className="h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
          />
          <button
            type="button"
            onClick={addShippingZone}
            className="h-8 px-3 border border-[#3F3F46] text-xs text-white hover:border-white inline-flex items-center justify-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Add Zone
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {zones.map((z) => (
            <div key={z.id} className="border border-[#27272A] bg-[#111114] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <input
                  type="text"
                  value={z.name}
                  onChange={(e) =>
                    setZones((prev) =>
                      prev.map((item) => (item.id === z.id ? { ...item, name: e.target.value } : item))
                    )
                  }
                  className="flex-1 min-w-[140px] h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white font-semibold"
                />
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-[#EAEAEA] tabular-nums">{formatPKR(z.ratePaisa)}</span>
                  <button
                    type="button"
                    onClick={() => confirmDeleteZone(z)}
                    className="p-1 border border-[#3F3F46] text-[#FCA5A5] hover:border-[#EF4444] cursor-pointer"
                    title="Delete shipping zone"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <input
                type="text"
                placeholder="City match (comma-separated, blank for fallback)"
                value={z.cityMatch || ''}
                onChange={(e) =>
                  setZones((prev) =>
                    prev.map((item) => (item.id === z.id ? { ...item, cityMatch: e.target.value || null } : item))
                  )
                }
                className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-[#D4D4D8]"
              />
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="block text-[10px] text-[#A1A1AA] mb-1">Fee (PKR)</label>
                  <input
                    type="number"
                    value={paisaToPkr(z.ratePaisa)}
                    onChange={(e) =>
                      setZones((prev) =>
                        prev.map((item) =>
                          item.id === z.id ? { ...item, ratePaisa: pkrToPaisa(Number(e.target.value || 0)) } : item
                        )
                      )
                    }
                    className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-[#A1A1AA] mb-1">Min Days</label>
                  <input
                    type="number"
                    value={z.estimatedDaysMin}
                    onChange={(e) =>
                      setZones((prev) =>
                        prev.map((item) =>
                          item.id === z.id ? { ...item, estimatedDaysMin: Number(e.target.value || 1) } : item
                        )
                      )
                    }
                    className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-[#A1A1AA] mb-1">Max Days</label>
                  <input
                    type="number"
                    value={z.estimatedDaysMax}
                    onChange={(e) =>
                      setZones((prev) =>
                        prev.map((item) =>
                          item.id === z.id ? { ...item, estimatedDaysMax: Number(e.target.value || 3) } : item
                        )
                      )
                    }
                    className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                  />
                </div>
              </div>
              <input
                type="text"
                placeholder="Estimate disclaimer"
                value={z.estimateDisclaimer}
                onChange={(e) =>
                  setZones((prev) =>
                    prev.map((item) => (item.id === z.id ? { ...item, estimateDisclaimer: e.target.value } : item))
                  )
                }
                className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-[#A1A1AA]"
              />
              <div className="flex flex-wrap items-center gap-4 text-[11px] text-[#D4D4D8]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={z.isActive}
                    onChange={(e) =>
                      setZones((prev) =>
                        prev.map((item) => (item.id === z.id ? { ...item, isActive: e.target.checked } : item))
                      )
                    }
                  />
                  Active
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={z.isDefault}
                    onChange={(e) =>
                      setZones((prev) =>
                        prev.map((item) => (item.id === z.id ? { ...item, isDefault: e.target.checked } : item))
                      )
                    }
                  />
                  Default Zone
                </label>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Payment Methods */}
      <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white">Payment Methods &amp; Verification Accounts</h2>
          <button
            type="button"
            onClick={() => void savePayments()}
            className="px-3 py-1.5 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase inline-flex items-center gap-1 cursor-pointer hover:bg-white"
          >
            <Check className="w-3.5 h-3.5" /> Save Payments
          </button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {payments.map((pm) => (
            <div key={pm.method} className="border border-[#27272A] bg-[#111114] p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white">{pm.method}</span>
                <div className="flex flex-wrap items-center gap-3 text-xs text-[#D4D4D8]">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pm.requiresProof}
                      onChange={(e) =>
                        setPayments((prev) =>
                          prev.map((m) => (m.method === pm.method ? { ...m, requiresProof: e.target.checked } : m))
                        )
                      }
                    />
                    Requires Proof
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pm.enabled}
                      onChange={(e) =>
                        setPayments((prev) =>
                          prev.map((m) => (m.method === pm.method ? { ...m, enabled: e.target.checked } : m))
                        )
                      }
                    />
                    Enabled
                  </label>
                </div>
              </div>
              <input
                type="text"
                placeholder="Label"
                value={pm.label}
                onChange={(e) =>
                  setPayments((prev) =>
                    prev.map((m) => (m.method === pm.method ? { ...m, label: e.target.value } : m))
                  )
                }
                className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
              />
              {pm.method !== 'COD' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    placeholder="Account Title"
                    value={pm.accountTitle}
                    onChange={(e) =>
                      setPayments((prev) =>
                        prev.map((m) => (m.method === pm.method ? { ...m, accountTitle: e.target.value } : m))
                      )
                    }
                    className="h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                  />
                  <input
                    type="text"
                    placeholder="Account Number / IBAN"
                    value={pm.accountNumber}
                    onChange={(e) =>
                      setPayments((prev) =>
                        prev.map((m) => (m.method === pm.method ? { ...m, accountNumber: e.target.value } : m))
                      )
                    }
                    className="h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                  />
                </div>
              )}
              <textarea
                rows={2}
                value={pm.instructions}
                onChange={(e) =>
                  setPayments((prev) =>
                    prev.map((m) => (m.method === pm.method ? { ...m, instructions: e.target.value } : m))
                  )
                }
                className="w-full p-2 bg-[#050505] border border-[#27272A] text-xs text-[#D4D4D8]"
              />
            </div>
          ))}
        </div>
      </div>

      {/* Order Notifications (ntfy) */}
      <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Bell className="w-4 h-4 text-[#E4E4E7]" />
            <div>
              <h2 className="text-sm font-semibold text-white">Order Notifications (ntfy)</h2>
              <p className="text-[11px] text-[#A1A1AA]">
                Real-time phone alerts when a new order is placed or cancelled before shipping.
              </p>
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-[#E4E4E7] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={ntfy.enabled}
              onChange={(e) => setNtfy((prev) => ({ ...prev, enabled: e.target.checked }))}
              className="accent-white"
            />
            Enable ntfy Push Notifications
          </label>
        </div>

        {ntfyMeta.managedByEnvTopic && (
          <div className="border border-[#3F3F46] bg-[#111114] px-3 py-2 text-[11px] text-[#D4D4D8] inline-flex items-center gap-2">
            <Shield className="w-3.5 h-3.5 text-[#E4E4E7] shrink-0" />
            <span>Managed via Cloudflare Worker Secret (NTFY_TOPIC overrides the topic field below).</span>
          </div>
        )}

        {ntfyStatus && (
          <div
            className={`border p-3 text-xs ${
              ntfyStatus.ok
                ? 'border-[#22C55E]/50 bg-[#22C55E]/10 text-[#86EFAC]'
                : 'border-[#EF4444]/50 bg-[#EF4444]/10 text-[#FCA5A5]'
            }`}
          >
            {ntfyStatus.text}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-[10px] uppercase tracking-[0.14em] text-[#A1A1AA] mb-1">
              ntfy Server URL
            </label>
            <input
              type="url"
              value={ntfy.serverUrl}
              onChange={(e) => setNtfy((prev) => ({ ...prev, serverUrl: e.target.value }))}
              placeholder="https://ntfy.sh"
              disabled={ntfyMeta.hasEnvServerUrl}
              className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white placeholder:text-[#52525B] disabled:opacity-60"
            />
          </div>

          <div>
            <label className="block text-[10px] uppercase tracking-[0.14em] text-[#A1A1AA] mb-1">
              Admin Panel Click URL
            </label>
            <input
              type="url"
              value={ntfy.adminOrdersUrl}
              onChange={(e) => setNtfy((prev) => ({ ...prev, adminOrdersUrl: e.target.value }))}
              placeholder="https://ethereal-admin.pages.dev"
              className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white placeholder:text-[#52525B]"
            />
          </div>
        </div>

        <div>
          <label className="block text-[10px] uppercase tracking-[0.14em] text-[#A1A1AA] mb-1">
            Private Topic Name
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={ntfy.topic}
              onChange={(e) => setNtfy((prev) => ({ ...prev, topic: e.target.value }))}
              placeholder={
                ntfyMeta.managedByEnvTopic
                  ? 'Overridden by NTFY_TOPIC Worker secret'
                  : 'ethereal-orders-...'
              }
              disabled={ntfyMeta.managedByEnvTopic}
              className="flex-1 h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white font-mono placeholder:text-[#52525B] disabled:opacity-60"
            />
            <button
              type="button"
              onClick={generateSecureTopic}
              disabled={ntfyMeta.managedByEnvTopic}
              className="h-9 px-3 border border-[#3F3F46] text-xs text-white hover:border-white inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Generate Secure Topic
            </button>
            <button
              type="button"
              onClick={() => void copyTopic()}
              disabled={!ntfy.topic || ntfyMeta.managedByEnvTopic}
              className="h-9 px-3 border border-[#3F3F46] text-xs text-white hover:border-white inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <Copy className="w-3.5 h-3.5" /> {topicCopied ? 'Copied' : 'Copy Topic'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-center border-t border-[#18181B] pt-4">
          <label className="inline-flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
            <input
              type="checkbox"
              checked={ntfy.notifyOnNewOrder}
              onChange={(e) => setNtfy((prev) => ({ ...prev, notifyOnNewOrder: e.target.checked }))}
              className="accent-white"
            />
            Notify on New Order
          </label>
          <label className="inline-flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
            <input
              type="checkbox"
              checked={ntfy.notifyOnCustomerCancel}
              onChange={(e) => setNtfy((prev) => ({ ...prev, notifyOnCustomerCancel: e.target.checked }))}
              className="accent-white"
            />
            Notify on Customer Cancellation
          </label>
          <div className="flex items-center gap-2 sm:justify-end">
            <label className="text-[10px] uppercase tracking-[0.14em] text-[#A1A1AA]">Priority</label>
            <select
              value={ntfy.priority}
              onChange={(e) => setNtfy((prev) => ({ ...prev, priority: e.target.value as NtfyPriority }))}
              className="h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
            >
              <option value="default">Default</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="button"
            disabled={ntfySaving}
            onClick={() => void saveNtfySettings()}
            className="px-4 py-1.5 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Check className="w-3.5 h-3.5" /> {ntfySaving ? 'Saving...' : 'Save Settings'}
          </button>
          <button
            type="button"
            disabled={ntfyTesting}
            onClick={() => void sendTestNtfy()}
            className="px-4 py-1.5 border border-[#3F3F46] text-xs text-white hover:border-white uppercase inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" /> {ntfyTesting ? 'Sending...' : 'Send Test Notification'}
          </button>
        </div>

        <div className="border-t border-[#18181B] pt-3 space-y-1 text-[11px] text-[#A1A1AA]">
          <p className="text-[#D4D4D8] font-medium">3-step phone setup (Android / iOS)</p>
          <ol className="list-decimal list-inside space-y-0.5">
            <li>Install the free <span className="text-white">ntfy</span> app on both your phone and your partner&apos;s phone.</li>
            <li>Tap <span className="text-white">+</span>, enter your server URL (default <span className="font-mono text-[#D4D4D8]">https://ntfy.sh</span>), and paste the exact Private Topic Name above.</li>
            <li>Enable notifications, save settings here, and tap <span className="text-white">Send Test Notification</span> to verify delivery.</li>
          </ol>
        </div>
      </div>

      {/* Order Limits & Anti-Fake-Order Protection */}
      <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-white inline-flex items-center gap-2">
              <Shield className="w-4 h-4 text-[#A1A1AA]" /> Order Limits &amp; Anti-Fake-Order Protection
            </h2>
            <p className="text-[11px] text-[#71717A]">
              Caps bulk prank orders, Cash on Delivery exposure, repeat spam bursts, and optional Cloudflare Turnstile verification.
            </p>
          </div>
          <button
            type="button"
            disabled={limitsSaving || user.role !== 'Owner'}
            onClick={() => void saveOrderLimits()}
            className="px-3 py-1.5 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase inline-flex items-center gap-1 cursor-pointer hover:bg-white disabled:opacity-50"
          >
            <Check className="w-3.5 h-3.5" /> {limitsSaving ? 'Saving...' : 'Save Limits'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label className="block text-[10px] uppercase tracking-[0.12em] text-[#A1A1AA] mb-1">Max Qty / Size</label>
            <input
              type="number"
              min={1}
              max={50}
              disabled={user.role !== 'Owner'}
              value={orderLimits.maxQtyPerVariant}
              onChange={(e) =>
                setOrderLimits((prev) => ({ ...prev, maxQtyPerVariant: Number(e.target.value || 1) }))
              }
              className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-[10px] uppercase tracking-[0.12em] text-[#A1A1AA] mb-1">Max Units / Order</label>
            <input
              type="number"
              min={1}
              max={100}
              disabled={user.role !== 'Owner'}
              value={orderLimits.maxTotalUnitsPerOrder}
              onChange={(e) =>
                setOrderLimits((prev) => ({ ...prev, maxTotalUnitsPerOrder: Number(e.target.value || 1) }))
              }
              className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-[10px] uppercase tracking-[0.12em] text-[#A1A1AA] mb-1">Max COD (PKR)</label>
            <input
              type="number"
              min={1000}
              step={500}
              disabled={user.role !== 'Owner'}
              value={maxCodPkr}
              onChange={(e) => setMaxCodPkr(e.target.value)}
              className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-[10px] uppercase tracking-[0.12em] text-[#A1A1AA] mb-1">Max Pending COD / Phone</label>
            <input
              type="number"
              min={1}
              max={10}
              disabled={user.role !== 'Owner'}
              value={orderLimits.maxPendingCodOrdersPerPhone}
              onChange={(e) =>
                setOrderLimits((prev) => ({ ...prev, maxPendingCodOrdersPerPhone: Number(e.target.value || 1) }))
              }
              className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-[10px] uppercase tracking-[0.12em] text-[#A1A1AA] mb-1">Repeat Cooldown (min)</label>
            <input
              type="number"
              min={0}
              max={1440}
              disabled={user.role !== 'Owner'}
              value={orderLimits.repeatOrderCooldownMinutes}
              onChange={(e) =>
                setOrderLimits((prev) => ({ ...prev, repeatOrderCooldownMinutes: Number(e.target.value || 0) }))
              }
              className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white disabled:opacity-60"
            />
          </div>
        </div>

        <div className="border-t border-[#18181B] pt-4 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <label className="inline-flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer h-9">
            <input
              type="checkbox"
              disabled={user.role !== 'Owner'}
              checked={orderLimits.turnstileEnabled}
              onChange={(e) => setOrderLimits((prev) => ({ ...prev, turnstileEnabled: e.target.checked }))}
              className="accent-white"
            />
            Enable Optional Turnstile Check
          </label>
          <div className="sm:col-span-2">
            <label className="block text-[10px] uppercase tracking-[0.12em] text-[#A1A1AA] mb-1">
              Turnstile Site Key (optional — server only checks when TURNSTILE_SECRET_KEY is set)
            </label>
            <input
              type="text"
              disabled={user.role !== 'Owner'}
              placeholder="0x4AAAAAA..."
              value={orderLimits.turnstileSiteKey}
              onChange={(e) => setOrderLimits((prev) => ({ ...prev, turnstileSiteKey: e.target.value }))}
              className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white font-mono placeholder:text-[#52525B] disabled:opacity-60"
            />
          </div>
        </div>
        {user.role !== 'Owner' && (
          <p className="text-[11px] text-[#71717A]">Only the Owner account can modify order limits.</p>
        )}
      </div>

      {/* Blocked Phones & IPs */}
      <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-white">Blocked Phones &amp; IPs</h2>
          <p className="text-[11px] text-[#71717A]">
            Prevent repeat prank or abusive numbers and IPs from placing orders. Phones are normalized automatically to 03XXXXXXXXX.
          </p>
        </div>

        {!blocklistReady && (
          <div className="border border-[#EAB308]/40 bg-[#EAB308]/10 p-3 text-xs text-[#FDE047]">
            Apply migration <span className="font-mono">0003_anti_abuse_and_limits.sql</span> on D1 to enable persistent phone &amp; IP blocking.
          </div>
        )}

        <form onSubmit={addBlocklistEntry} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
          <div className="sm:col-span-2">
            <label className="block text-[10px] text-[#A1A1AA] mb-1">Type</label>
            <select
              value={blockKind}
              onChange={(e) => setBlockKind(e.target.value as 'phone' | 'ip')}
              className="w-full h-9 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
            >
              <option value="phone">Phone</option>
              <option value="ip">IP Address</option>
            </select>
          </div>
          <div className="sm:col-span-4">
            <label className="block text-[10px] text-[#A1A1AA] mb-1">
              {blockKind === 'phone' ? 'Pakistani Mobile Number' : 'IPv4 / IPv6 Address'}
            </label>
            <input
              type="text"
              required
              placeholder={blockKind === 'phone' ? '03XX-XXXXXXX' : '203.0.113.42'}
              value={blockValue}
              onChange={(e) => setBlockValue(e.target.value)}
              className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white font-mono"
            />
          </div>
          <div className="sm:col-span-4">
            <label className="block text-[10px] text-[#A1A1AA] mb-1">Reason</label>
            <input
              type="text"
              maxLength={200}
              placeholder="Prank 200-pc COD order"
              value={blockReason}
              onChange={(e) => setBlockReason(e.target.value)}
              className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
            />
          </div>
          <button
            type="submit"
            disabled={blockSaving || !blocklistReady}
            className="sm:col-span-2 h-9 px-3 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase inline-flex items-center justify-center gap-1 cursor-pointer hover:bg-white disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" /> {blockSaving ? 'Blocking...' : 'Block'}
          </button>
        </form>

        <div className="overflow-x-auto border border-[#27272A]">
          <table className="w-full text-xs">
            <thead className="bg-[#111114] text-[#A1A1AA] text-left">
              <tr>
                <th className="p-2.5">Type</th>
                <th className="p-2.5">Value</th>
                <th className="p-2.5">Reason</th>
                <th className="p-2.5">Added By</th>
                <th className="p-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#27272A]">
              {blocklist.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-4 text-center text-[#71717A]">
                    No blocked phones or IPs yet.
                  </td>
                </tr>
              ) : (
                blocklist.map((entry) => (
                  <tr key={entry.id}>
                    <td className="p-2.5 uppercase text-[10px] tracking-[0.1em] text-[#A1A1AA]">{entry.kind}</td>
                    <td className="p-2.5 font-mono text-white">{entry.value}</td>
                    <td className="p-2.5 text-[#D4D4D8]">{entry.reason}</td>
                    <td className="p-2.5 text-[#71717A] text-[11px]">{entry.created_by}</td>
                    <td className="p-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => confirmRemoveBlockEntry(entry)}
                        className="px-2.5 py-1 border border-[#3F3F46] text-[11px] text-[#FCA5A5] hover:border-[#EF4444] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" /> Remove
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Store Meta */}
      {bundle && (
        <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-white">Store Identity &amp; Contact</h2>
              <p className="text-[11px] text-[#71717A]">
                Updates store contact details directly on Live &amp; Draft without publishing unrelated Visual Builder edits.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void saveStoreMeta()}
              className="px-3 py-1.5 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase hover:bg-white cursor-pointer"
            >
              Save Store Meta
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[10px] text-[#A1A1AA] mb-1">Contact Email</label>
              <input
                type="email"
                value={bundle.storeMeta.contactEmail}
                onChange={(e) =>
                  setBundle({ ...bundle, storeMeta: { ...bundle.storeMeta, contactEmail: e.target.value } })
                }
                className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[10px] text-[#A1A1AA] mb-1">Instagram Handle</label>
              <input
                type="text"
                value={bundle.storeMeta.instagramHandle}
                onChange={(e) =>
                  setBundle({ ...bundle, storeMeta: { ...bundle.storeMeta, instagramHandle: e.target.value } })
                }
                className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[10px] text-[#A1A1AA] mb-1">Returns Policy Version</label>
              <input
                type="text"
                value={bundle.storeMeta.returnsPolicyVersion}
                onChange={(e) =>
                  setBundle({ ...bundle, storeMeta: { ...bundle.storeMeta, returnsPolicyVersion: e.target.value } })
                }
                className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
              />
            </div>
          </div>
        </div>
      )}
      {confirmModalEl}
    </div>
  );
}
