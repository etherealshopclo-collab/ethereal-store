import { useState, type FormEvent } from 'react';
import { KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { adminFetch, DIRECT_API_BASE, setMemorySessionToken, type AdminUser } from '../api';

interface AuthStatus {
  needsOwnerSetup: boolean;
  requiresBootstrapSecret: boolean;
  googleLoginAvailable: boolean;
  twoFactorRecommended: boolean;
}

export function AdminAuthScreen({
  status,
  initialError = null,
  onAuthenticated,
}: {
  status: AuthStatus;
  initialError?: string | null;
  onAuthenticated: (user: AdminUser) => void;
}) {
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('ETHEREAL Owner');
  const [password, setPassword] = useState('');
  const [bootstrapSecret, setBootstrapSecret] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [needs2fa, setNeeds2fa] = useState(false);
  const [useRecovery, setUseRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(initialError);

  const handleBootstrap = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await adminFetch<{ token: string; user: AdminUser }>('/admin/auth/bootstrap', {
        method: 'POST',
        body: JSON.stringify({
          email,
          displayName,
          password,
          bootstrapSecret: status.requiresBootstrapSecret ? bootstrapSecret : undefined,
        }),
      });
      setMemorySessionToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to initialize owner account.');
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await adminFetch<{ token: string; user: AdminUser }>('/admin/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email,
          password,
          totpCode: needs2fa && !useRecovery ? totpCode : undefined,
          recoveryCode: needs2fa && useRecovery ? recoveryCode : undefined,
        }),
      });
      setMemorySessionToken(res.token);
      onAuthenticated(res.user);
    } catch (err: unknown) {
      const apiErr = err as { data?: { requiresTwoFactor?: boolean }; message?: string };
      if (apiErr.data?.requiresTwoFactor) {
        setNeeds2fa(true);
        setError('Enter your 6-digit authenticator code (or a backup recovery code).');
      } else {
        setError(apiErr.message || 'Sign-in failed.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#050505] text-[#F4F4F5] flex items-center justify-center p-6">
      <div className="w-full max-w-md border border-[#27272A] bg-[#0B0B0D] p-8 space-y-6">
        <div className="space-y-1 border-b border-[#27272A] pb-4">
          <p className="text-[11px] uppercase tracking-[0.2em] text-[#71717A]">ETHEREAL OWNER CONSOLE</p>
          <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl tracking-[0.14em] text-white">
            {status.needsOwnerSetup ? 'Initialize Owner Access' : 'Admin Sign In'}
          </h1>
          <p className="text-xs text-[#A1A1AA]">
            {status.needsOwnerSetup
              ? 'No owner account exists yet. Create the primary owner credentials below.'
              : 'Authorised studio access only. All actions are audited.'}
          </p>
        </div>

        {status.needsOwnerSetup ? (
          <form onSubmit={handleBootstrap} className="space-y-4">
            <div className="space-y-1.5">
              <label className="block text-xs text-[#D4D4D8]">Owner Display Name</label>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full h-10 px-3 bg-[#050505] border border-[#27272A] text-sm text-white focus:outline-none focus:border-white"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs text-[#D4D4D8]">Owner Email</label>
              <input
                type="email"
                required
                placeholder="ethereal.shop.clo@gmail.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full h-10 px-3 bg-[#050505] border border-[#27272A] text-sm text-white focus:outline-none focus:border-white"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs text-[#D4D4D8]">Password (min 10 characters)</label>
              <input
                type="password"
                required
                minLength={10}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full h-10 px-3 bg-[#050505] border border-[#27272A] text-sm text-white focus:outline-none focus:border-white"
              />
            </div>
            {status.requiresBootstrapSecret && (
              <div className="space-y-1.5">
                <label className="block text-xs text-[#D4D4D8]">Setup Bootstrap Secret</label>
                <input
                  type="password"
                  required
                  value={bootstrapSecret}
                  onChange={(e) => setBootstrapSecret(e.target.value)}
                  className="w-full h-10 px-3 bg-[#050505] border border-[#27272A] text-sm text-white focus:outline-none focus:border-white"
                />
              </div>
            )}
            {error && <p className="text-xs text-[#FCA5A5]">{error}</p>}
            <button
              type="submit"
              disabled={busy}
              className="w-full h-11 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase tracking-[0.14em] hover:bg-white transition-colors cursor-pointer"
            >
              {busy ? 'Creating Owner...' : 'Create Owner Account'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleLogin} className="space-y-4">
            <div className="space-y-1.5">
              <label className="block text-xs text-[#D4D4D8]">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full h-10 px-3 bg-[#050505] border border-[#27272A] text-sm text-white focus:outline-none focus:border-white"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs text-[#D4D4D8]">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full h-10 px-3 bg-[#050505] border border-[#27272A] text-sm text-white focus:outline-none focus:border-white"
              />
            </div>

            {needs2fa && (
              <div className="border border-[#27272A] bg-[#111114] p-4 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 text-white font-medium">
                    <ShieldCheck className="w-4 h-4 text-[#22C55E]" />
                    {useRecovery ? 'Backup Recovery Code' : '2FA Authenticator Code'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setUseRecovery((v) => !v)}
                    className="text-[#A1A1AA] underline hover:text-white cursor-pointer"
                  >
                    {useRecovery ? 'Use 6-digit app code' : 'Use recovery code'}
                  </button>
                </div>
                {useRecovery ? (
                  <input
                    type="text"
                    placeholder="8-character recovery code"
                    value={recoveryCode}
                    onChange={(e) => setRecoveryCode(e.target.value)}
                    className="w-full h-10 px-3 bg-[#050505] border border-[#27272A] text-sm text-white"
                  />
                ) : (
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="000000"
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    className="w-full h-10 px-3 bg-[#050505] border border-[#27272A] text-sm text-white tracking-[0.3em] text-center tabular-nums"
                  />
                )}
              </div>
            )}

            {error && <p className="text-xs text-[#FCA5A5]">{error}</p>}

            <button
              type="submit"
              disabled={busy}
              className="w-full h-11 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase tracking-[0.14em] hover:bg-white transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>{busy ? 'Verifying...' : 'Sign In to Admin'}</span>
            </button>

            {status.googleLoginAvailable && (
              <a
                href={`${DIRECT_API_BASE}/admin/auth/google/start`}
                className="w-full h-10 border border-[#3F3F46] flex items-center justify-center gap-2 text-xs text-[#E4E4E7] hover:border-white hover:text-white transition-colors"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Sign in with Google</span>
              </a>
            )}
          </form>
        )}
      </div>
    </div>
  );
}

export function ReauthModal({
  open,
  totpEnabled,
  onClose,
  onSuccess,
}: {
  open: boolean;
  totpEnabled: boolean;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await adminFetch('/admin/auth/reauth', {
        method: 'POST',
        body: JSON.stringify({ password, totpCode: totpEnabled ? totpCode : undefined }),
      });
      setPassword('');
      setTotpCode('');
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
      <div className="w-full max-w-sm border border-[#3F3F46] bg-[#0B0B0D] p-6 space-y-4">
        <h2 className="text-base font-semibold text-white">Re-authenticate Owner Session</h2>
        <p className="text-xs text-[#A1A1AA]">
          This critical action requires fresh owner password{totpEnabled ? ' and 2FA code' : ''} verification.
        </p>
        <form onSubmit={submit} className="space-y-3">
          <input
            type="password"
            required
            placeholder="Owner password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full h-10 px-3 bg-[#050505] border border-[#27272A] text-sm text-white"
          />
          {totpEnabled && (
            <input
              type="text"
              required
              placeholder="6-digit 2FA code"
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value)}
              className="w-full h-10 px-3 bg-[#050505] border border-[#27272A] text-sm text-white tabular-nums"
            />
          )}
          {error && <p className="text-xs text-[#FCA5A5]">{error}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 border border-[#3F3F46] text-xs text-[#D4D4D8] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase cursor-pointer"
            >
              {busy ? 'Verifying...' : 'Confirm'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
