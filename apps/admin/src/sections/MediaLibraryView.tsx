import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from 'react';
import { Check, Copy, RefreshCw, Search, Trash2, Upload, X } from 'lucide-react';
import type { MediaUsageRef } from '@ethereal/shared';
import { adminFetch, resolveAdminMediaUrl, type AdminUser } from '../api';
import { ConfirmModal } from '../components/ConfirmModal';
import type { AdminMediaRow } from '../components/MediaPickerModal';

export function MediaLibraryView({ user }: { user: AdminUser }) {
  const isOwner = user.role === 'Owner';
  const [assets, setAssets] = useState<AdminMediaRow[]>([]);
  const [usageMap, setUsageMap] = useState<Record<string, MediaUsageRef[]>>({});
  const [loadingUsage, setLoadingUsage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [query, setQuery] = useState('');
  const [unusedOnly, setUnusedOnly] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Metadata edit state for inspector
  const [editAlt, setEditAlt] = useState('');
  const [editFocal, setEditFocal] = useState('center center');
  const [editFit, setEditFit] = useState<'cover' | 'contain'>('cover');
  const [savingMeta, setSavingMeta] = useState(false);

  // Confirmation modal state
  const [confirmDeleteAsset, setConfirmDeleteAsset] = useState<AdminMediaRow | null>(null);
  const [confirmBulkUnused, setConfirmBulkUnused] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const loadAssets = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminFetch<{ assets: AdminMediaRow[] }>('/admin/media');
      setAssets(res.assets);
      setSelectedId((prev) => (prev && res.assets.some((a) => a.id === prev) ? prev : res.assets[0]?.id ?? null));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load media library.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAssets();
  }, [loadAssets]);

  const checkAllUsages = useCallback(async (list: AdminMediaRow[]) => {
    if (list.length === 0) {
      setUsageMap({});
      return;
    }
    setLoadingUsage(true);
    setError(null);
    try {
      const next: Record<string, MediaUsageRef[]> = {};
      await Promise.all(
        list.map(async (asset) => {
          try {
            const res = await adminFetch<{ usages: MediaUsageRef[] }>(`/admin/media/${asset.id}/usages`);
            next[asset.id] = res.usages;
          } catch {
            next[asset.id] = [];
          }
        })
      );
      setUsageMap(next);
    } finally {
      setLoadingUsage(false);
    }
  }, []);

  const inspectSingleUsage = async (assetId: string) => {
    setError(null);
    try {
      const res = await adminFetch<{ usages: MediaUsageRef[] }>(`/admin/media/${assetId}/usages`);
      setUsageMap((prev) => ({ ...prev, [assetId]: res.usages }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not check asset references.');
    }
  };

  useEffect(() => {
    if (unusedOnly && Object.keys(usageMap).length === 0 && assets.length > 0 && !loadingUsage) {
      void checkAllUsages(assets);
    }
  }, [unusedOnly, usageMap, assets, loadingUsage, checkAllUsages]);

  const selectedAsset = useMemo(
    () => assets.find((a) => a.id === selectedId) ?? null,
    [assets, selectedId]
  );

  useEffect(() => {
    if (!selectedAsset) return;
    setEditAlt(selectedAsset.alt_text || '');
    setEditFocal(selectedAsset.focal_point || 'center center');
    setEditFit(selectedAsset.object_fit === 'contain' ? 'contain' : 'cover');
    if (usageMap[selectedAsset.id] === undefined) {
      void inspectSingleUsage(selectedAsset.id);
    }
  }, [selectedAsset]); // eslint-disable-line react-hooks/exhaustive-deps

  const filteredAssets = useMemo(() => {
    const q = query.trim().toLowerCase();
    return assets.filter((asset) => {
      const matchesQ =
        !q ||
        (asset.alt_text || '').toLowerCase().includes(q) ||
        asset.id.toLowerCase().includes(q) ||
        (asset.storage_key || '').toLowerCase().includes(q);
      if (!matchesQ) return false;
      if (unusedOnly) {
        const refs = usageMap[asset.id];
        return refs !== undefined && refs.length === 0;
      }
      return true;
    });
  }, [assets, query, unusedOnly, usageMap]);

  const unusedAssets = useMemo(
    () => assets.filter((a) => usageMap[a.id] !== undefined && usageMap[a.id].length === 0),
    [assets, usageMap]
  );

  const handleUpload = async (e: ChangeEvent<HTMLInputElement>, replaceMediaId?: string) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('altText', file.name.replace(/\.[^.]+$/, ''));
      if (replaceMediaId) fd.append('replaceMediaId', replaceMediaId);
      const res = await adminFetch<{ asset: { id: string; deduplicated?: boolean } }>('/admin/media/upload', {
        method: 'POST',
        body: fd,
      });
      await loadAssets();
      setSelectedId(res.asset.id);
      setNotice(
        replaceMediaId
          ? 'Image replaced in place. All references now serve the updated file.'
          : res.asset.deduplicated
            ? 'Identical image already existed in library and was deduplicated.'
            : 'Image uploaded to media library.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleSaveMetadata = async () => {
    if (!selectedAsset) return;
    setSavingMeta(true);
    setError(null);
    setNotice(null);
    try {
      const res = await adminFetch<{ asset: AdminMediaRow }>(`/admin/media/${selectedAsset.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          altText: editAlt,
          focalPoint: editFocal,
          objectFit: editFit,
        }),
      });
      setAssets((prev) => prev.map((a) => (a.id === selectedAsset.id ? { ...a, ...res.asset } : a)));
      setNotice('Asset metadata saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save metadata.');
    } finally {
      setSavingMeta(false);
    }
  };

  const handleCopyUrl = async (asset: AdminMediaRow) => {
    try {
      await navigator.clipboard.writeText(asset.url);
      setCopiedId(asset.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === asset.id ? null : prev)), 1800);
    } catch {
      setError('Clipboard access denied. Copy the URL manually from the inspector.');
    }
  };

  const confirmSingleDelete = async () => {
    if (!confirmDeleteAsset) return;
    setDeleting(true);
    setError(null);
    setNotice(null);
    try {
      await adminFetch(`/admin/media/${confirmDeleteAsset.id}`, { method: 'DELETE' });
      const deletedId = confirmDeleteAsset.id;
      setConfirmDeleteAsset(null);
      setAssets((prev) => prev.filter((a) => a.id !== deletedId));
      setUsageMap((prev) => {
        const next = { ...prev };
        delete next[deletedId];
        return next;
      });
      setSelectedId((prev) => (prev === deletedId ? null : prev));
      setNotice('Media asset permanently deleted.');
    } catch (err: unknown) {
      const apiErr = err as { data?: { usages?: MediaUsageRef[] }; message?: string };
      if (apiErr.data?.usages) {
        setUsageMap((prev) => ({ ...prev, [confirmDeleteAsset.id]: apiErr.data!.usages! }));
      }
      setError(apiErr.message || 'Cannot delete referenced media asset.');
      setConfirmDeleteAsset(null);
    } finally {
      setDeleting(false);
    }
  };

  const handleBulkDeleteUnused = async () => {
    setDeleting(true);
    setError(null);
    setNotice(null);
    let deletedCount = 0;
    const failures: string[] = [];
    try {
      for (const asset of unusedAssets) {
        try {
          await adminFetch(`/admin/media/${asset.id}`, { method: 'DELETE' });
          deletedCount += 1;
        } catch (err) {
          failures.push(`${asset.alt_text || asset.id}: ${err instanceof Error ? err.message : 'failed'}`);
        }
      }
      setConfirmBulkUnused(false);
      await loadAssets();
      setUsageMap({});
      if (failures.length > 0) {
        setError(`Deleted ${deletedCount}, skipped ${failures.length}: ${failures[0]}`);
      } else {
        setNotice(`Deleted ${deletedCount} unused media asset(s).`);
      }
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-white">7. Media Library</h1>
          <p className="text-xs text-[#A1A1AA]">
            Upload, inspect, rename, check references across live/draft/archived versions, replace in place, or prune unused assets.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void checkAllUsages(assets)}
            disabled={loadingUsage || assets.length === 0}
            className="px-3 py-2 border border-[#27272A] text-xs text-[#D4D4D8] hover:text-white cursor-pointer disabled:opacity-50"
          >
            {loadingUsage ? 'Scanning References...' : 'Scan All References'}
          </button>
          {isOwner && unusedAssets.length > 0 && (
            <button
              type="button"
              onClick={() => setConfirmBulkUnused(true)}
              className="px-3 py-2 border border-[#7F1D1D] bg-[#2A0E0E] text-xs text-[#FCA5A5] hover:bg-[#3B1212] cursor-pointer"
            >
              Delete Unused ({unusedAssets.length})
            </button>
          )}
          <label className="px-4 py-2 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase tracking-wider inline-flex items-center gap-2 cursor-pointer hover:bg-white">
            <Upload className="w-3.5 h-3.5" />
            <span>{uploading ? 'Uploading...' : 'Upload Image'}</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              onChange={(e) => void handleUpload(e)}
              className="sr-only"
            />
          </label>
        </div>
      </div>

      {notice && (
        <div className="border border-[#14532D] bg-[#052E16]/40 p-3 text-xs text-[#86EFAC]">{notice}</div>
      )}
      {error && (
        <div className="border border-[#7F1D1D] bg-[#450A0A]/40 p-3 text-xs text-[#FCA5A5]">{error}</div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by label, alt text, ID, or key..."
            className="w-full h-9 pl-9 pr-3 bg-[#09090B] border border-[#27272A] text-xs text-white focus:outline-none focus:border-[#71717A]"
          />
        </div>
        <label className="flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
          <input
            type="checkbox"
            checked={unusedOnly}
            onChange={(e) => setUnusedOnly(e.target.checked)}
          />
          <span>Unused Only</span>
        </label>
        <span className="text-xs text-[#71717A]">
          {filteredAssets.length} of {assets.length} shown
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Asset Grid */}
        <div className="lg:col-span-8">
          {loading ? (
            <div className="border border-[#27272A] bg-[#0B0B0D] p-12 text-center text-xs text-[#A1A1AA]">
              Loading media library...
            </div>
          ) : filteredAssets.length === 0 ? (
            <div className="border border-[#27272A] bg-[#0B0B0D] p-12 text-center text-xs text-[#A1A1AA]">
              {unusedOnly && loadingUsage
                ? 'Scanning references across products, live, draft, and archived versions...'
                : 'No media assets matched your current filter.'}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {filteredAssets.map((asset) => {
                const isSelected = selectedId === asset.id;
                const refs = usageMap[asset.id];
                return (
                  <button
                    key={asset.id}
                    type="button"
                    onClick={() => setSelectedId(asset.id)}
                    className={`border text-left bg-[#0D0D10] transition-colors cursor-pointer ${
                      isSelected ? 'border-white ring-1 ring-white/40' : 'border-[#27272A] hover:border-[#52525B]'
                    }`}
                  >
                    <div className="aspect-square bg-[#18181C] overflow-hidden">
                      <img
                        src={resolveAdminMediaUrl(asset.url)}
                        alt={asset.alt_text || asset.id}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="p-2 space-y-1">
                      <p className="text-[11px] text-white truncate" title={asset.alt_text || asset.id}>
                        {asset.alt_text || asset.id}
                      </p>
                      <div className="flex items-center justify-between text-[10px] text-[#71717A] tabular-nums">
                        <span>{Math.max(1, Math.round(asset.size_bytes / 1024))} KB</span>
                        {refs !== undefined ? (
                          <span className={refs.length === 0 ? 'text-[#FDE68A]' : 'text-[#86EFAC]'}>
                            {refs.length === 0 ? 'Unused' : `${refs.length} ref`}
                          </span>
                        ) : (
                          <span className="uppercase">
                            {asset.storage_provider === 'cloudinary' ? 'CDN' : 'Local'}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Detail Inspector */}
        <div className="lg:col-span-4 border border-[#27272A] bg-[#0B0B0D] p-4 space-y-4 lg:sticky lg:top-5">
          {!selectedAsset ? (
            <p className="text-xs text-[#71717A] py-8 text-center">Select an image to inspect details, edit metadata, or check references.</p>
          ) : (
            <>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white truncate">{selectedAsset.alt_text || selectedAsset.id}</p>
                  <p className="text-[11px] text-[#71717A] font-mono truncate">{selectedAsset.id}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="p-1 text-[#71717A] hover:text-white cursor-pointer lg:hidden"
                  aria-label="Close inspector"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="aspect-[4/3] bg-[#141418] border border-[#27272A] overflow-hidden">
                <img
                  src={resolveAdminMediaUrl(selectedAsset.url)}
                  alt={selectedAsset.alt_text || selectedAsset.id}
                  style={{ objectPosition: editFocal || 'center center', objectFit: editFit }}
                  className="w-full h-full"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyUrl(selectedAsset)}
                  className="px-2.5 py-1.5 border border-[#27272A] text-[11px] text-[#D4D4D8] hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedId === selectedAsset.id ? <Check className="w-3 h-3 text-[#86EFAC]" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedId === selectedAsset.id ? 'Copied' : 'Copy URL'}</span>
                </button>
                <label className="px-2.5 py-1.5 border border-[#27272A] text-[11px] text-[#D4D4D8] hover:text-white inline-flex items-center gap-1.5 cursor-pointer">
                  <RefreshCw className="w-3 h-3" />
                  <span>Replace File</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    onChange={(e) => void handleUpload(e, selectedAsset.id)}
                    className="sr-only"
                  />
                </label>
                {isOwner && (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteAsset(selectedAsset)}
                    className="px-2.5 py-1.5 border border-[#7F1D1D] text-[11px] text-[#FCA5A5] hover:bg-[#2A0E0E] inline-flex items-center gap-1 cursor-pointer ml-auto"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Delete</span>
                  </button>
                )}
              </div>

              <div className="space-y-2 border-t border-[#27272A] pt-3 text-[11px]">
                <div className="flex justify-between gap-2 text-[#A1A1AA]">
                  <span>Size / Type</span>
                  <span className="text-white">
                    {Math.max(1, Math.round(selectedAsset.size_bytes / 1024))} KB · {selectedAsset.mime_type}
                  </span>
                </div>
                <div className="flex justify-between gap-2 text-[#A1A1AA]">
                  <span>Provider</span>
                  <span className="text-white uppercase">{selectedAsset.storage_provider || 'local'}</span>
                </div>
                <div>
                  <span className="text-[#71717A] block mb-1">Asset URL</span>
                  <input
                    readOnly
                    value={selectedAsset.url}
                    className="w-full h-8 px-2 bg-[#09090B] border border-[#27272A] text-[10px] font-mono text-[#A1A1AA]"
                  />
                </div>
              </div>

              <div className="space-y-2.5 border-t border-[#27272A] pt-3">
                <p className="text-[11px] uppercase tracking-wider text-[#A1A1AA]">Metadata</p>
                <label className="block text-[11px] text-[#A1A1AA]">
                  Label / Alt Text
                  <input
                    value={editAlt}
                    onChange={(e) => setEditAlt(e.target.value)}
                    className="mt-1 w-full h-8 px-2.5 bg-[#09090B] border border-[#27272A] text-xs text-white"
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-[11px] text-[#A1A1AA]">
                    Focal Point
                    <select
                      value={editFocal}
                      onChange={(e) => setEditFocal(e.target.value)}
                      className="mt-1 w-full h-8 px-2 bg-[#09090B] border border-[#27272A] text-xs text-white"
                    >
                      <option value="center center">Center</option>
                      <option value="center top">Top Center</option>
                      <option value="center bottom">Bottom Center</option>
                      <option value="left center">Left</option>
                      <option value="right center">Right</option>
                    </select>
                  </label>
                  <label className="block text-[11px] text-[#A1A1AA]">
                    Object Fit
                    <select
                      value={editFit}
                      onChange={(e) => setEditFit(e.target.value === 'contain' ? 'contain' : 'cover')}
                      className="mt-1 w-full h-8 px-2 bg-[#09090B] border border-[#27272A] text-xs text-white"
                    >
                      <option value="cover">Cover</option>
                      <option value="contain">Contain</option>
                    </select>
                  </label>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSaveMetadata()}
                  disabled={savingMeta}
                  className="w-full py-2 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase tracking-wider cursor-pointer hover:bg-white disabled:opacity-50"
                >
                  {savingMeta ? 'Saving...' : 'Save Metadata'}
                </button>
              </div>

              <div className="space-y-2 border-t border-[#27272A] pt-3">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] uppercase tracking-wider text-[#A1A1AA]">References</p>
                  <button
                    type="button"
                    onClick={() => void inspectSingleUsage(selectedAsset.id)}
                    className="text-[11px] text-[#D4D4D8] hover:text-white underline cursor-pointer"
                  >
                    Refresh
                  </button>
                </div>
                {usageMap[selectedAsset.id] === undefined ? (
                  <p className="text-[11px] text-[#71717A]">Checking references...</p>
                ) : usageMap[selectedAsset.id].length === 0 ? (
                  <p className="text-[11px] text-[#FDE68A]">
                    Not referenced by any product, live page, draft, or archived version. Safe to delete.
                  </p>
                ) : (
                  <ul className="space-y-1 text-[11px] text-[#BFDBFE] list-disc pl-4 max-h-40 overflow-y-auto">
                    {usageMap[selectedAsset.id].map((ref, idx) => (
                      <li key={idx}>{ref.label}</li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      <ConfirmModal
        open={Boolean(confirmDeleteAsset)}
        title="Delete media asset?"
        description={
          confirmDeleteAsset
            ? `Permanently delete "${confirmDeleteAsset.alt_text || confirmDeleteAsset.id}" from Cloudinary/storage and D1? Assets still referenced by products, live/draft pages, or archived versions are blocked from deletion.`
            : ''
        }
        confirmLabel="Delete Asset"
        tone="danger"
        busy={deleting}
        onCancel={() => setConfirmDeleteAsset(null)}
        onConfirm={() => void confirmSingleDelete()}
      />

      <ConfirmModal
        open={confirmBulkUnused}
        title={`Delete ${unusedAssets.length} unused asset(s)?`}
        description="Every asset currently verified as having zero references across products, live pages, drafts, and archived versions will be permanently deleted."
        confirmLabel={`Delete ${unusedAssets.length} Unused`}
        tone="danger"
        busy={deleting}
        onCancel={() => setConfirmBulkUnused(false)}
        onConfirm={() => void handleBulkDeleteUnused()}
      />
    </div>
  );
}
