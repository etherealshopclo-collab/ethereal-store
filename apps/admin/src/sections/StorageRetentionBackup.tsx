import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Cloud, Database, Download, HardDrive, RefreshCw, RotateCcw, ShieldCheck, Trash2 } from 'lucide-react';
import { formatKarachiDateTime, type StorageReport } from '@ethereal/shared';
import { adminFetch, API_BASE, getMemorySessionToken, type AdminUser } from '../api';
import { ConfirmModal } from '../components/ConfirmModal';

export function StorageRetentionBackup({
  mode,
  user,
  onNavigate,
  onRequireReauth,
}: {
  mode: 'storage_retention' | 'backups';
  user: AdminUser;
  onNavigate: (tab: string) => void;
  onRequireReauth: (retryAction: () => Promise<void>) => void;
}) {
  const isOwner = user.role === 'Owner';
  const [storage, setStorage] = useState<StorageReport | null>(null);
  const [runs, setRuns] = useState<
    Array<{
      id: string;
      mode: string;
      status: string;
      deleted_orders_count: number;
      deleted_customers_count: number;
      deleted_storage_count?: number;
      deleted_r2_count?: number;
      skipped_holds_count: number;
      flagged_ambiguous_count: number;
      started_at: string;
      completed_at: string | null;
      error_message: string | null;
    }>
  >([]);
  const [openHolds, setOpenHolds] = useState<
    Array<{
      id: string;
      order_number: string;
      hold_type: string;
      reason: string;
      received_at: string;
      retention_eligible_at: string;
      payment_status: string;
    }>
  >([]);
  const [dryRunResult, setDryRunResult] = useState<{
    eligibleCount?: number;
    deletedOrdersCount: number;
    skippedHoldsCount: number;
    flaggedAmbiguousCount: number;
  } | null>(null);
  const [confirmManualRun, setConfirmManualRun] = useState(false);

  // Backups
  const [backups, setBackups] = useState<
    Array<{
      id: string;
      storage_key?: string;
      r2_key?: string;
      storage_provider?: string;
      checksum_sha256?: string | null;
      manifest_key?: string | null;
      backup_type: string;
      size_bytes: number;
      status: string;
      expires_at: string;
      created_at: string;
      created_by: string;
    }>
  >([]);
  const [policyNote, setPolicyNote] = useState('');
  const [restoreConfirmId, setRestoreConfirmId] = useState<string | null>(null);
  const [deleteBackupId, setDeleteBackupId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setErr(null);
    try {
      if (mode === 'storage_retention') {
        const [sRes, rRes] = await Promise.all([
          adminFetch<{ storage: StorageReport }>('/admin/storage'),
          adminFetch<{ runs: typeof runs; openHolds: typeof openHolds }>('/admin/retention/runs'),
        ]);
        setStorage(sRes.storage);
        setRuns(rRes.runs);
        setOpenHolds(rRes.openHolds);
      } else {
        const bRes = await adminFetch<{ backups: typeof backups; policyNote: string }>('/admin/backups');
        setBackups(bRes.backups);
        setPolicyNote(bRes.policyNote);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to load storage/backup state.');
    }
  }, [mode]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const runDryRun = async () => {
    setErr(null);
    setMsg(null);
    try {
      const res = await adminFetch<{ result: typeof dryRunResult }>('/admin/retention/dry-run', { method: 'POST' });
      setDryRunResult(res.result);
      setMsg('Dry-run preview completed (zero records modified).');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to execute retention dry-run.');
    }
  };

  const executeManualRetention = async () => {
    if (!confirmManualRun) {
      setErr('Check the confirmation box before manually executing 30-day retention.');
      return;
    }
    try {
      const res = await adminFetch<{ result: { deletedOrdersCount: number; skippedHoldsCount: number } }>(
        '/admin/retention/run',
        { method: 'POST' }
      );
      setConfirmManualRun(false);
      setMsg(
        `Retention completed: ${res.result.deletedOrdersCount} expired order(s) purged; ${res.result.skippedHoldsCount} order(s) preserved on hold.`
      );
      await loadData();
    } catch (e: unknown) {
      const apiErr = e as { code?: string; message?: string };
      if (apiErr.code === 'REAUTH_REQUIRED') {
        onRequireReauth(() => executeManualRetention());
        return;
      }
      setErr(apiErr.message || 'Retention run failed.');
    }
  };

  if (mode === 'storage_retention') {
    const d1Pct = storage ? Math.min(100, Math.round((storage.d1EstimatedMb / Math.max(1, storage.d1TargetMb)) * 100)) : 0;

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
              18. Storage &amp; Retention
            </h1>
            <p className="text-xs text-[#A1A1AA]">
              Cloudflare D1, Cloudinary Media, and Backblaze B2 Private Storage monitor + strict 30-day receipt PII cleanup.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('media')}
              className="px-3.5 py-2 border border-[#3F3F46] text-xs text-white hover:border-white cursor-pointer"
            >
              Open 7. Media Library
            </button>
            <button
              type="button"
              onClick={() => void loadData()}
              className="px-3 py-2 border border-[#27272A] text-xs text-[#D4D4D8] inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Refresh
            </button>
          </div>
        </div>

        {msg && <div className="border border-[#22C55E]/50 bg-[#22C55E]/10 p-3 text-xs text-[#86EFAC]">{msg}</div>}
        {err && <div className="border border-[#EF4444]/50 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">{err}</div>}

        {storage && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white inline-flex items-center gap-2">
                  <Database className="w-4 h-4" /> Cloudflare D1 Database
                </span>
                <span className="text-xs uppercase text-[#D4D4D8]">{storage.d1WarningLevel}</span>
              </div>
              <p className="text-xl font-semibold text-white tabular-nums">
                {storage.d1EstimatedMb.toFixed(2)} MB / {storage.d1TargetMb} MB threshold
              </p>
              <div className="w-full h-2 bg-[#18181C]">
                <div className="h-full bg-[#EAEAEA]" style={{ width: `${d1Pct}%` }} />
              </div>
              <p className="text-[11px] text-[#71717A]">{storage.d1LimitNote}</p>
            </div>

            <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white inline-flex items-center gap-2">
                  <Cloud className="w-4 h-4" /> Cloudinary Website Media
                </span>
                <span className="text-xs uppercase text-[#D4D4D8]">
                  {storage.mediaProvider === 'cloudinary' ? 'Cloudinary' : 'Local Dev'}
                </span>
              </div>
              <p className="text-xl font-semibold text-white tabular-nums">
                {storage.mediaAssetsCount} assets · {storage.mediaEstimatedMb.toFixed(2)} MB
              </p>
              <p className="text-[11px] text-[#71717A]">{storage.mediaLimitNote}</p>
            </div>

            <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white inline-flex items-center gap-2">
                  <HardDrive className="w-4 h-4" /> Backblaze B2 Private Bucket
                </span>
                <span className="text-xs uppercase text-[#D4D4D8]">{storage.b2WarningLevel}</span>
              </div>
              <p className="text-xl font-semibold text-white tabular-nums">
                {storage.b2EstimatedMb.toFixed(3)} MB · {storage.b2BackupsCount} backups · {storage.b2ProofsCount} proofs
              </p>
              <p className="text-[11px] text-[#A1A1AA]">
                {storage.b2VerifiedLimitMb !== null
                  ? `Quota: ${storage.b2EstimatedMb.toFixed(2)} MB / ${storage.b2VerifiedLimitMb} MB`
                  : 'Verify exact B2 account quota in your Backblaze Console.'}
              </p>
              <p className="text-[11px] text-[#71717A]">
                Safe Mode: <strong className="text-white">{storage.safeModeActive ? 'ACTIVE' : 'Inactive'}</strong> ·{' '}
                {storage.b2LimitNote}
              </p>
            </div>
          </div>
        )}

        {/* Table Row Breakdown */}
        {storage && (
          <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-white">D1 Table Row Counts (Owner Data Protected Forever)</h2>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
              {Object.entries(storage.tableCounts).map(([tbl, cnt]) => (
                <div key={tbl} className="border border-[#27272A] bg-[#111114] p-2.5">
                  <p className="text-[11px] text-[#A1A1AA]">{tbl}</p>
                  <p className="text-base font-semibold text-white tabular-nums">{cnt}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 30-Day Retention Controls */}
        <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-white">Automatic 30-Day Order & Customer Cleanup</h2>
              <p className="text-xs text-[#A1A1AA]">
                Deletes individual orders, customer PII, and private B2 payment proofs 30 days after receipt (<code className="text-white">received_at</code>), while keeping business catalogue, site versions, and non-PII daily aggregates intact.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void runDryRun()}
              className="px-3.5 py-2 border border-[#3F3F46] text-xs text-white hover:border-white cursor-pointer"
            >
              Preview Eligible Orders (Dry Run)
            </button>
          </div>

          {dryRunResult && (
            <div className="border border-[#3B82F6]/50 bg-[#3B82F6]/10 p-3 text-xs text-[#BFDBFE] flex flex-wrap gap-6">
              <span>Eligible for Deletion: <strong>{dryRunResult.deletedOrdersCount}</strong></span>
              <span>Skipped (Open Holds / Pending Payment): <strong>{dryRunResult.skippedHoldsCount}</strong></span>
              <span>Flagged Ambiguous Dates: <strong>{dryRunResult.flaggedAmbiguousCount}</strong></span>
            </div>
          )}

          <div className="border-t border-[#27272A] pt-4 flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
              <input
                type="checkbox"
                checked={confirmManualRun}
                onChange={(e) => setConfirmManualRun(e.target.checked)}
              />
              I confirm executing 30-day retention cleanup now (open holds and owner business data remain protected).
            </label>
            <button
              type="button"
              onClick={() => void executeManualRetention()}
              className="px-4 py-2 bg-[#EF4444] text-white text-xs font-semibold uppercase tracking-wider cursor-pointer"
            >
              Run Retention Now (Requires Re-auth)
            </button>
          </div>

          {openHolds.length > 0 && (
            <div className="space-y-2 pt-3 border-t border-[#27272A]">
              <h3 className="text-xs font-semibold text-[#FDE047] flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5" /> Active Protection Holds ({openHolds.length})
              </h3>
              {openHolds.map((h) => (
                <div key={h.id} className="border border-[#EAB308]/40 bg-[#EAB308]/5 p-2.5 text-xs flex justify-between">
                  <span>
                    <strong className="text-white">{h.order_number}</strong> · {h.hold_type}: {h.reason}
                  </span>
                  <span className="text-[#A1A1AA]">Received {formatKarachiDateTime(h.received_at)}</span>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2 pt-3 border-t border-[#27272A]">
            <h3 className="text-xs font-semibold text-white">Recent Retention Runs</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="border-b border-[#27272A] text-[#A1A1AA] text-left">
                  <tr>
                    <th className="p-2">Started</th>
                    <th className="p-2">Mode</th>
                    <th className="p-2">Status</th>
                    <th className="p-2 text-right">Orders Deleted</th>
                    <th className="p-2 text-right">Proofs Purged</th>
                    <th className="p-2 text-right">Holds Skipped</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1C1C21]">
                  {runs.map((r) => (
                    <tr key={r.id}>
                      <td className="p-2 text-[#D4D4D8]">{formatKarachiDateTime(r.started_at)}</td>
                      <td className="p-2">{r.mode}</td>
                      <td className="p-2">{r.status}</td>
                      <td className="p-2 text-right tabular-nums">{r.deleted_orders_count}</td>
                      <td className="p-2 text-right tabular-nums">{r.deleted_storage_count ?? r.deleted_r2_count ?? 0}</td>
                      <td className="p-2 text-right tabular-nums">{r.skipped_holds_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Backup & Restore Manager (Backblaze B2 Private Storage + SHA-256 Manifest Verification)
  const createBackup = async () => {
    setErr(null);
    try {
      await adminFetch('/admin/backups/create', { method: 'POST' });
      setMsg('Encrypted D1 snapshot and manifest saved to private Backblaze B2 bucket (7-day rolling expiry).');
      await loadData();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Backup creation failed.');
    }
  };

  const downloadSanitizedExport = async () => {
    setErr(null);
    setMsg(null);
    try {
      const tok = getMemorySessionToken();
      const res = await fetch(`${API_BASE}/admin/backups/export-sanitized`, {
        credentials: 'include',
        headers: tok ? { Authorization: `Bearer ${tok}` } : {},
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => null);
        throw new Error((errBody as { error?: string } | null)?.error || `Export failed (HTTP ${res.status})`);
      }
      const text = await res.text();
      const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `ethereal-owner-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      setMsg('Sanitized owner export downloaded.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to export sanitized JSON.');
    }
  };

  const restoreBackup = async (backupId: string) => {
    setBusy(true);
    setErr(null);
    try {
      const res = await adminFetch<{ outcome: { replayedTombstones: number } }>(
        `/admin/backups/${backupId}/restore`,
        {
          method: 'POST',
          body: JSON.stringify({ confirmOverwrite: true }),
        }
      );
      setRestoreConfirmId(null);
      setMsg(
        `Backup integrity verified & restored safely. Pre-restore snapshot created and ${res.outcome.replayedTombstones} purge-manifest tombstone(s) replayed.`
      );
      await loadData();
    } catch (e: unknown) {
      const apiErr = e as { code?: string; message?: string };
      if (apiErr.code === 'REAUTH_REQUIRED') {
        setRestoreConfirmId(null);
        onRequireReauth(() => restoreBackup(backupId));
        return;
      }
      setErr(apiErr.message || 'Restore failed.');
      setRestoreConfirmId(null);
    } finally {
      setBusy(false);
    }
  };

  const deleteBackup = async (backupId: string) => {
    setBusy(true);
    setErr(null);
    try {
      await adminFetch(`/admin/backups/${backupId}`, { method: 'DELETE' });
      setDeleteBackupId(null);
      setMsg('Backup snapshot and manifest permanently removed.');
      await loadData();
    } catch (e: unknown) {
      const apiErr = e as { code?: string; message?: string };
      if (apiErr.code === 'REAUTH_REQUIRED') {
        setDeleteBackupId(null);
        onRequireReauth(() => deleteBackup(backupId));
        return;
      }
      setErr(apiErr.message || 'Failed to delete backup.');
      setDeleteBackupId(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
            19. Backups &amp; Restore
          </h1>
          <p className="text-xs text-[#A1A1AA]">
            AES-256-GCM encrypted D1 snapshots on private Backblaze B2 (7-day rolling cap) + SHA-256 manifests + purge-manifest replay.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void downloadSanitizedExport()}
            className="px-3.5 py-2 border border-[#3F3F46] text-xs text-white hover:border-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export Owner JSON (Sanitized)
          </button>
          <button
            type="button"
            onClick={() => void createBackup()}
            className="px-4 py-2 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5" /> Create Encrypted Backup
          </button>
        </div>
      </div>

      {policyNote && (
        <div className="border border-[#27272A] bg-[#0B0B0D] p-3.5 text-xs text-[#A1A1AA]">{policyNote}</div>
      )}
      {msg && <div className="border border-[#22C55E]/50 bg-[#22C55E]/10 p-3 text-xs text-[#86EFAC]">{msg}</div>}
      {err && <div className="border border-[#EF4444]/50 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">{err}</div>}

      <div className="border border-[#27272A] bg-[#0B0B0D] overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="border-b border-[#27272A] text-[#A1A1AA] text-left">
            <tr>
              <th className="p-3">Created</th>
              <th className="p-3">Type</th>
              <th className="p-3">Storage</th>
              <th className="p-3">SHA-256 Checksum</th>
              <th className="p-3">Size</th>
              <th className="p-3">Auto-Expires (7-Day Cap)</th>
              <th className="p-3">By</th>
              <th className="p-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1C1C21]">
            {backups.map((b) => (
              <tr key={b.id}>
                <td className="p-3 text-white whitespace-nowrap">{formatKarachiDateTime(b.created_at)}</td>
                <td className="p-3 uppercase">{b.backup_type}</td>
                <td className="p-3 uppercase text-[#A1A1AA]">{b.storage_provider || 'b2'}</td>
                <td className="p-3 font-mono text-[11px] text-[#A1A1AA]">
                  {b.checksum_sha256 ? `${b.checksum_sha256.slice(0, 12)}…` : 'Legacy'}
                </td>
                <td className="p-3 tabular-nums text-[#A1A1AA] whitespace-nowrap">{Math.max(1, Math.round(b.size_bytes / 1024))} KB</td>
                <td className="p-3 text-[#A1A1AA] whitespace-nowrap">{formatKarachiDateTime(b.expires_at)}</td>
                <td className="p-3 text-[#A1A1AA]">{b.created_by}</td>
                <td className="p-3 text-right whitespace-nowrap">
                  <div className="inline-flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setRestoreConfirmId(b.id)}
                      className="px-2.5 py-1 border border-[#3F3F46] text-[11px] text-white hover:border-white inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" /> Restore
                    </button>
                    {isOwner && (
                      <button
                        type="button"
                        onClick={() => setDeleteBackupId(b.id)}
                        className="px-2 py-1 border border-[#7F1D1D] text-[11px] text-[#FCA5A5] hover:bg-[#2A0E0E] inline-flex items-center gap-1 cursor-pointer"
                        title="Delete snapshot & manifest"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {backups.length === 0 && (
              <tr>
                <td colSpan={8} className="p-6 text-center text-[#71717A]">
                  No backup snapshots yet. Create your first encrypted snapshot above.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <ConfirmModal
        open={Boolean(restoreConfirmId)}
        title="Restore database from backup?"
        description="A safety pre-restore snapshot will be created automatically before overwriting D1. All purge-manifest tombstones and 30-day retention rules will be replayed immediately after restore. Requires Owner re-authentication."
        confirmLabel="Overwrite & Restore"
        tone="warning"
        busy={busy}
        onCancel={() => setRestoreConfirmId(null)}
        onConfirm={() => {
          if (restoreConfirmId) void restoreBackup(restoreConfirmId);
        }}
      />

      <ConfirmModal
        open={Boolean(deleteBackupId)}
        title="Delete backup snapshot permanently?"
        description="This deletes both the encrypted snapshot file and its SHA-256 manifest from private Backblaze B2 storage and D1. This cannot be undone."
        confirmLabel="Delete Snapshot"
        tone="danger"
        busy={busy}
        onCancel={() => setDeleteBackupId(null)}
        onConfirm={() => {
          if (deleteBackupId) void deleteBackup(deleteBackupId);
        }}
      />
    </div>
  );
}
