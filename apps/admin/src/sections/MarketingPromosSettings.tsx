import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Bell, Check, Copy, KeyRound, Plus, RefreshCw, Send, Shield, Trash2, Users } from 'lucide-react';
import {
  DEFAULT_FEATURE_FLAGS,
  DEFAULT_NTFY_SETTINGS,
  formatKarachiDateTime,
  formatPKR,
  paisaToPkr,
  pkrToPaisa,
  type AdminRole,
  type FeatureFlags,
  type NtfyPriority,
  type NtfySettings,
  type PaymentMethodConfig,
  type ShippingZone,
  type SiteBundle,
} from '@ethereal/shared';
import { adminFetch, type AdminUser } from '../api';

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

  // Discounts / Coupons (Section 7)
  const [coupons, setCoupons] = useState<CouponRow[]>([]);
  const [cCode, setCCode] = useState('');
  const [cType, setCType] = useState<'percentage' | 'fixed' | 'free_shipping'>('percentage');
  const [cValue, setCValue] = useState('10');
  const [cMinPkr, setCMinPkr] = useState('0');
  const [cMaxUses, setCMaxUses] = useState('');

  // Marketing / Subscribers (Section 11)
  const [subscribers, setSubscribers] = useState<
    Array<{ id: string; email: string; status: string; subscribed_at: string }>
  >([]);

  // Activity & Version History (Section 14)
  const [logs, setLogs] = useState<
    Array<{ id: string; actor_email: string; action: string; target_type: string; target_id: string | null; created_at: string }>
  >([]);
  const [versions, setVersions] = useState<
    Array<{ id: string; version_number: number; status: string; note: string; created_at: string; published_at: string | null }>
  >([]);

  // Feature Flags (Section 15) & Settings (Section 17)
  const [flags, setFlags] = useState<FeatureFlags>(DEFAULT_FEATURE_FLAGS);
  const [zones, setZones] = useState<ShippingZone[]>([]);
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

  // Security (Section 16)
  const [totpSetup, setTotpSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [totpEnableCode, setTotpEnableCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [newPassword, setNewPassword] = useState('');
  const [staffEnabled, setStaffEnabled] = useState(false);
  const [staffUsers, setStaffUsers] = useState<
    Array<{ id: string; email: string; display_name: string; role: string; totp_enabled: number; is_active: number }>
  >([]);
  const [staffEmail, setStaffEmail] = useState('');
  const [staffName, setStaffName] = useState('');
  const [staffRole, setStaffRole] = useState<AdminRole>('Order Manager');
  const [staffPass, setStaffPass] = useState('');

  const loadData = useCallback(async () => {
    setErr(null);
    try {
      if (mode === 'discounts') {
        const res = await adminFetch<{ coupons: CouponRow[] }>('/admin/coupons');
        setCoupons(res.coupons);
      } else if (mode === 'marketing') {
        const res = await adminFetch<{ subscribers: typeof subscribers }>('/admin/marketing/subscribers');
        setSubscribers(res.subscribers);
      } else if (mode === 'activity') {
        const [lRes, bRes] = await Promise.all([
          adminFetch<{ logs: typeof logs }>('/admin/security/audit-logs'),
          adminFetch<{ history: typeof versions }>('/admin/site/bundle'),
        ]);
        setLogs(lRes.logs);
        setVersions(bRes.history);
      } else if (mode === 'features' || mode === 'settings') {
        const [sRes, bRes] = await Promise.all([
          adminFetch<{
            flags: Array<{ key: keyof FeatureFlags; enabled: number }>;
            shippingZones: Array<Record<string, unknown>>;
            paymentMethods: Array<Record<string, unknown>>;
            ntfy?: Partial<NtfySettings>;
            ntfyMeta?: { managedByEnvTopic: boolean; hasEnvToken: boolean; hasEnvServerUrl: boolean };
          }>('/admin/settings'),
          adminFetch<{ draft: SiteBundle | null; published: SiteBundle | null }>('/admin/site/bundle'),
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
        setBundle(bRes.draft || bRes.published);
      } else if (mode === 'security') {
        const res = await adminFetch<{ enabled: boolean; users: typeof staffUsers }>('/admin/security/staff');
        setStaffEnabled(res.enabled);
        setStaffUsers(res.users);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to load settings.');
    }
  }, [mode]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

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
          }),
        });
        setCCode('');
        setMsg('Promo code created.');
        await loadData();
      } catch (e2) {
        setErr(e2 instanceof Error ? e2.message : 'Failed to create coupon.');
      }
    };

    return (
      <div className="space-y-6">
        <div>
          <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
            Discounts & Promotions
          </h1>
          <p className="text-xs text-[#A1A1AA]">Create percentage, fixed PKR, or free shipping coupon codes.</p>
        </div>
        {msg && <div className="border border-[#22C55E]/50 bg-[#22C55E]/10 p-3 text-xs text-[#86EFAC]">{msg}</div>}
        {err && <div className="border border-[#EF4444]/50 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">{err}</div>}

        <form onSubmit={createCoupon} className="border border-[#27272A] bg-[#0B0B0D] p-5 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end">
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
              <option value="fixed">Fixed Discount (PKR)</option>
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
          <button
            type="submit"
            className="h-9 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase tracking-wider inline-flex items-center justify-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Create
          </button>
        </form>

        <div className="border border-[#27272A] bg-[#0B0B0D] overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="border-b border-[#27272A] text-[#A1A1AA] text-left">
              <tr>
                <th className="p-3">Code</th>
                <th className="p-3">Discount</th>
                <th className="p-3">Min Spend</th>
                <th className="p-3">Uses</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1C1C21]">
              {coupons.map((c) => (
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
                  <td className="p-3">
                    <button
                      type="button"
                      onClick={async () => {
                        await adminFetch(`/admin/coupons/${c.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ isActive: Number(c.is_active) !== 1 }),
                        });
                        await loadData();
                      }}
                      className={`px-2 py-0.5 text-[11px] border cursor-pointer ${
                        Number(c.is_active) === 1
                          ? 'border-[#22C55E]/50 text-[#86EFAC]'
                          : 'border-[#3F3F46] text-[#A1A1AA]'
                      }`}
                    >
                      {Number(c.is_active) === 1 ? 'Active' : 'Disabled'}
                    </button>
                  </td>
                  <td className="p-3 text-right">
                    <button
                      type="button"
                      onClick={async () => {
                        await adminFetch(`/admin/coupons/${c.id}`, { method: 'DELETE' });
                        await loadData();
                      }}
                      className="text-[#FCA5A5] hover:text-[#EF4444] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5 inline" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (mode === 'marketing') {
    return (
      <div className="space-y-6">
        <div>
          <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
            Marketing & Newsletter Subscribers
          </h1>
          <p className="text-xs text-[#A1A1AA]">
            Manage opt-in email subscribers separately from 30-day guest order data.
          </p>
        </div>
        <div className="border border-[#27272A] bg-[#0B0B0D] overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="border-b border-[#27272A] text-[#A1A1AA] text-left">
              <tr>
                <th className="p-3">Email</th>
                <th className="p-3">Status</th>
                <th className="p-3">Subscribed At</th>
                <th className="p-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1C1C21]">
              {subscribers.map((s) => (
                <tr key={s.id}>
                  <td className="p-3 text-white">{s.email}</td>
                  <td className="p-3">{s.status}</td>
                  <td className="p-3 text-[#A1A1AA]">{formatKarachiDateTime(s.subscribed_at)}</td>
                  <td className="p-3 text-right">
                    {s.status === 'subscribed' && (
                      <button
                        type="button"
                        onClick={async () => {
                          await adminFetch(`/admin/marketing/subscribers/${s.id}/unsubscribe`, { method: 'POST' });
                          await loadData();
                        }}
                        className="px-2.5 py-1 border border-[#3F3F46] text-[11px] text-[#D4D4D8] cursor-pointer"
                      >
                        Unsubscribe
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {subscribers.length === 0 && (
                <tr>
                  <td colSpan={4} className="p-6 text-center text-[#71717A]">
                    No newsletter subscribers yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (mode === 'activity') {
    const rollback = async (versionId: string) => {
      try {
        const res = await adminFetch<{ versionNumber: number }>('/admin/site/rollback', {
          method: 'POST',
          body: JSON.stringify({ versionId }),
        });
        setMsg(`Storefront rolled back to v${res.versionNumber}.`);
        await loadData();
      } catch (e: unknown) {
        const apiErr = e as { code?: string; message?: string };
        if (apiErr.code === 'REAUTH_REQUIRED') {
          onRequireReauth(() => rollback(versionId));
          return;
        }
        setErr(apiErr.message || 'Rollback failed');
      }
    };

    return (
      <div className="space-y-6">
        <div>
          <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
            Activity Logs & Version History
          </h1>
          <p className="text-xs text-[#A1A1AA]">PII-safe audit log of admin edits, publishes, rollbacks, and holds.</p>
        </div>
        {msg && <div className="border border-[#22C55E]/50 bg-[#22C55E]/10 p-3 text-xs text-[#86EFAC]">{msg}</div>}
        {err && <div className="border border-[#EF4444]/50 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">{err}</div>}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="border border-[#27272A] bg-[#0B0B0D] p-4 space-y-3">
            <h2 className="text-sm font-semibold text-white">Published Storefront Versions</h2>
            <div className="space-y-2 max-h-[500px] overflow-y-auto">
              {versions.map((v) => (
                <div key={v.id} className="border border-[#27272A] bg-[#111114] p-3 flex items-center justify-between">
                  <div className="text-xs">
                    <p className="text-white font-semibold">
                      v{v.version_number} · {v.status}
                    </p>
                    <p className="text-[11px] text-[#A1A1AA]">{v.note}</p>
                    <p className="text-[10px] text-[#71717A]">{formatKarachiDateTime(v.published_at || v.created_at)}</p>
                  </div>
                  {v.status !== 'draft' && (
                    <button
                      type="button"
                      onClick={() => void rollback(v.id)}
                      className="px-2.5 py-1 border border-[#3F3F46] text-[11px] text-white cursor-pointer"
                    >
                      Rollback
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="border border-[#27272A] bg-[#0B0B0D] p-4 space-y-3">
            <h2 className="text-sm font-semibold text-white">Audit Trail</h2>
            <div className="space-y-2 max-h-[500px] overflow-y-auto">
              {logs.map((l) => (
                <div key={l.id} className="border-b border-[#1C1C21] pb-2 text-xs flex justify-between gap-2">
                  <div>
                    <span className="text-white font-medium">{l.action}</span>{' '}
                    <span className="text-[#71717A]">
                      ({l.target_type} {l.target_id || ''})
                    </span>
                    <p className="text-[11px] text-[#A1A1AA]">{l.actor_email}</p>
                  </div>
                  <span className="text-[10px] text-[#71717A] shrink-0">{formatKarachiDateTime(l.created_at)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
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
              Feature Management
            </h1>
            <p className="text-xs text-[#A1A1AA]">
              Turn store modules ON or OFF anytime without losing underlying data.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void saveFlags()}
            className="px-4 py-2 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase cursor-pointer"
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
                className="mt-1"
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
      const res = await adminFetch<{ secret: string; otpauthUri: string }>('/admin/auth/2fa/setup', {
        method: 'POST',
      });
      setTotpSetup(res);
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
          onRequireReauth(async () => {
            await adminFetch('/admin/auth/password', {
              method: 'POST',
              body: JSON.stringify({ newPassword }),
            });
            setNewPassword('');
            setMsg('Owner password updated.');
          });
          return;
        }
        setErr(apiErr.message || 'Password update failed.');
      }
    };

    const inviteStaff = async (e: FormEvent) => {
      e.preventDefault();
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
          onRequireReauth(async () => {
            await adminFetch('/admin/security/staff', {
              method: 'POST',
              body: JSON.stringify({
                email: staffEmail,
                displayName: staffName,
                role: staffRole,
                password: staffPass,
              }),
            });
            await loadData();
          });
          return;
        }
        setErr(apiErr.message || 'Unable to create staff account.');
      }
    };

    return (
      <div className="space-y-6">
        <div>
          <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
            Security & Access
          </h1>
          <p className="text-xs text-[#A1A1AA]">
            TOTP 2FA authenticator setup, recovery codes, password rotation, and optional staff access.
          </p>
        </div>

        {msg && <div className="border border-[#22C55E]/50 bg-[#22C55E]/10 p-3 text-xs text-[#86EFAC]">{msg}</div>}
        {err && <div className="border border-[#EF4444]/50 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">{err}</div>}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* 2FA Card */}
          <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-4">
            <div className="flex items-center justify-between">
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
                    Verify & Enable 2FA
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

        {/* Staff Accounts (Gated by Feature Flag) */}
        <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#EAEAEA]" />
            <h2 className="text-sm font-semibold text-white">Staff Access & Roles</h2>
          </div>

          {!staffEnabled ? (
            <p className="text-xs text-[#A1A1AA]">
              Staff Management is currently turned OFF in Feature Management. Only the primary Owner operates the store.
              Existing accounts are preserved safely.
            </p>
          ) : (
            <form onSubmit={inviteStaff} className="grid grid-cols-1 sm:grid-cols-5 gap-2">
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

          <div className="space-y-1.5 text-xs">
            {staffUsers.map((u) => (
              <div key={u.id} className="flex items-center justify-between border border-[#27272A] px-3 py-2">
                <div>
                  <span className="text-white font-medium">{u.display_name}</span>{' '}
                  <span className="text-[#71717A]">({u.email})</span>
                </div>
                <span className="text-[#A1A1AA]">
                  {u.role} · {u.totp_enabled ? '2FA ON' : '2FA OFF'}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Store Settings: Delivery Zones, Payments, Store Meta (Section 17)
  const saveShipping = async () => {
    setErr(null);
    await adminFetch('/admin/settings/shipping', { method: 'PUT', body: JSON.stringify({ zones }) });
    setMsg('Shipping zones updated.');
  };

  const savePayments = async () => {
    setErr(null);
    await adminFetch('/admin/settings/payments', { method: 'PUT', body: JSON.stringify({ methods: payments }) });
    setMsg('Payment methods updated.');
  };

  const saveStoreMeta = async () => {
    if (!bundle) return;
    await adminFetch('/admin/site/draft', { method: 'PUT', body: JSON.stringify({ bundle, note: 'Store meta update' }) });
    await adminFetch('/admin/site/publish', { method: 'POST', body: JSON.stringify({ note: 'Published store settings' }) });
    setMsg('Store contact & Instagram details saved & published.');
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

  return (
    <div className="space-y-6">
      <div>
        <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
          Store Settings
        </h1>
        <p className="text-xs text-[#A1A1AA]">
          Configure Karachi vs Outside-Karachi delivery fees, manual payment accounts, and studio metadata.
        </p>
      </div>
      {msg && <div className="border border-[#22C55E]/50 bg-[#22C55E]/10 p-3 text-xs text-[#86EFAC]">{msg}</div>}
      {err && <div className="border border-[#EF4444]/50 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">{err}</div>}

      {/* Delivery Zones */}
      <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Shipping Zones (PKR)</h2>
          <button
            type="button"
            onClick={() => void saveShipping()}
            className="px-3 py-1.5 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase inline-flex items-center gap-1 cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" /> Save Shipping
          </button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {zones.map((z) => (
            <div key={z.id} className="border border-[#27272A] bg-[#111114] p-4 space-y-3">
              <div className="flex justify-between text-xs text-white font-semibold">
                <span>{z.name}</span>
                <span>{formatPKR(z.ratePaisa)}</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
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
                value={z.estimateDisclaimer}
                onChange={(e) =>
                  setZones((prev) =>
                    prev.map((item) => (item.id === z.id ? { ...item, estimateDisclaimer: e.target.value } : item))
                  )
                }
                className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-xs text-[#A1A1AA]"
              />
            </div>
          ))}
        </div>
      </div>

      {/* Payment Methods */}
      <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Payment Methods & Verification Accounts</h2>
          <button
            type="button"
            onClick={() => void savePayments()}
            className="px-3 py-1.5 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase inline-flex items-center gap-1 cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" /> Save Payments
          </button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {payments.map((pm) => (
            <div key={pm.method} className="border border-[#27272A] bg-[#111114] p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white">{pm.method}</span>
                <label className="text-xs text-[#D4D4D8] flex items-center gap-1.5">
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
                <div className="grid grid-cols-2 gap-2">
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

      {/* Store Meta */}
      {bundle && (
        <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Store Identity & Contact</h2>
            <button
              type="button"
              onClick={() => void saveStoreMeta()}
              className="px-3 py-1.5 border border-[#3F3F46] text-xs text-white hover:border-white cursor-pointer"
            >
              Publish Store Meta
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
    </div>
  );
}
