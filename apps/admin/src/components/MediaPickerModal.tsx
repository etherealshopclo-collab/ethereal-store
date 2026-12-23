import { useEffect, useMemo, useState, type ChangeEvent } from 'react';
import { RefreshCw, Search, Trash2, Upload, X } from 'lucide-react';
import type { MediaUsageRef } from '@ethereal/shared';
import { adminFetch, resolveAdminMediaUrl } from '../api';
import { ConfirmModal } from './ConfirmModal';

export interface AdminMediaRow {
  id: string;
  storage_key: string;
  storage_provider?: 'cloudinary' | 'local' | 'b2_private';
  cloudinary_public_id?: string | null;
  url: string;
  mime_type: string;
  size_bytes: number;
  alt_text: string;
  focal_point: string;
  object_fit: string;
  created_at: string;
}

export function MediaPickerModal({
  open,
  title = 'ETHEREAL Cloudinary Media Library',
  selectedId,
  onSelect,
  onClose,
}: {
  open: boolean;
  title?: string;
  selectedId?: string | null;
  onSelect: (asset: AdminMediaRow) => void;
  onClose: () => void;
}) {
  const [assets, setAssets] = useState<AdminMediaRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [unusedOnly, setUnusedOnly] = useState(false);
  const [usageMap, setUsageMap] = useState<Record<string, MediaUsageRef[]>>({});
  const [scanningUsage, setScanningUsage] = useState(false);
  const [usages, setUsages] = useState<{ assetId: string; refs: MediaUsageRef[] } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<AdminMediaRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadAssets = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminFetch<{ assets: AdminMediaRow[] }>('/admin/media');
      setAssets(res.assets);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load media assets');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      void loadAssets();
    }
  }, [open]);

  useEffect(() => {
    if (!open || !unusedOnly || assets.length === 0 || Object.keys(usageMap).length > 0 || scanningUsage) return;
    setScanningUsage(true);
    void (async () => {
      try {
        const next: Record<string, MediaUsageRef[]> = {};
        await Promise.all(
          assets.map(async (a) => {
            try {
              const res = await adminFetch<{ usages: MediaUsageRef[] }>(`/admin/media/${a.id}/usages`);
              next[a.id] = res.usages;
            } catch {
              next[a.id] = [];
            }
          })
        );
        setUsageMap(next);
      } finally {
        setScanningUsage(false);
      }
    })();
  }, [open, unusedOnly, assets, usageMap, scanningUsage]);

  const filteredAssets = useMemo(() => {
    const q = query.trim().toLowerCase();
    return assets.filter((asset) => {
      const matchesQ =
        !q ||
        (asset.alt_text || '').toLowerCase().includes(q) ||
        asset.id.toLowerCase().includes(q);
      if (!matchesQ) return false;
      if (unusedOnly) {
        const refs = usageMap[asset.id];
        return refs !== undefined && refs.length === 0;
      }
      return true;
    });
  }, [assets, query, unusedOnly, usageMap]);

  if (!open) return null;

  const handleUpload = async (e: ChangeEvent<HTMLInputElement>, replaceMediaId?: string) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('altText', file.name.replace(/\.[^.]+$/, ''));
      if (replaceMediaId) fd.append('replaceMediaId', replaceMediaId);
      await adminFetch('/admin/media/upload', { method: 'POST', body: fd });
      await loadAssets();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed; prior asset preserved.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const inspectUsages = async (assetId: string) => {
    setError(null);
    try {
      const res = await adminFetch<{ usages: MediaUsageRef[] }>(`/admin/media/${assetId}/usages`);
      setUsageMap((prev) => ({ ...prev, [assetId]: res.usages }));
      setUsages({ assetId, refs: res.usages });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to inspect media asset usages.');
    }
  };

  const handleDeleteConfirmed = async () => {
    if (!confirmDelete) return;
    setDeleting(true);
    setError(null);
    try {
      await adminFetch(`/admin/media/${confirmDelete.id}`, { method: 'DELETE' });
      setUsages(null);
      setUsageMap((prev) => {
        const next = { ...prev };
        delete next[confirmDelete.id];
        return next;
      });
      setConfirmDelete(null);
      await loadAssets();
    } catch (err: unknown) {
      const apiErr = err as { data?: { usages?: MediaUsageRef[] }; message?: string };
      if (apiErr.data?.usages) {
        setUsages({ assetId: confirmDelete.id, refs: apiErr.data.usages });
      }
      setError(apiErr.message || 'Cannot delete referenced asset.');
      setConfirmDelete(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-2 sm:p-4">
      <div className="w-full max-w-4xl max-h-[90vh] flex flex-col border border-[#27272A] bg-[#0B0B0D]">
        <div className="p-4 border-b border-[#27272A] flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-white truncate">{title}</h2>
            <p className="text-xs text-[#A1A1AA]">
              Public media delivered via Cloudinary · Metadata & usage indexed in D1
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="px-3 py-2 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase tracking-wider flex items-center gap-2 cursor-pointer hover:bg-white">
              <Upload className="w-3.5 h-3.5" />
              <span>{uploading ? 'Uploading...' : 'Upload New'}</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                onChange={(e) => handleUpload(e)}
                className="sr-only"
              />
            </label>
            <button onClick={onClose} className="p-1.5 text-[#A1A1AA] hover:text-white cursor-pointer" aria-label="Close">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="px-4 pt-3 flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-[#71717A] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search images..."
              className="w-full h-8 pl-8 pr-2.5 bg-[#09090B] border border-[#27272A] text-xs text-white"
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
            <input
              type="checkbox"
              checked={unusedOnly}
              onChange={(e) => setUnusedOnly(e.target.checked)}
            />
            <span>{scanningUsage ? 'Scanning...' : 'Unused Only'}</span>
          </label>
        </div>

        {error && (
          <div className="mx-4 mt-3 border border-[#EF4444]/60 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">
            {error}
          </div>
        )}

        {usages && (
          <div className="mx-4 mt-3 border border-[#3B82F6]/60 bg-[#3B82F6]/10 p-3 text-xs text-[#BFDBFE] space-y-1">
            <p className="font-semibold">
              Usage Check for {usages.assetId} ({usages.refs.length} reference{usages.refs.length === 1 ? '' : 's'}):
            </p>
            {usages.refs.length === 0 ? (
              <p>Not referenced by any active product, header, or page section. Safe to delete.</p>
            ) : (
              <ul className="list-disc pl-4">
                {usages.refs.map((u, idx) => (
                  <li key={idx}>{u.label}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="p-4 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
          {loading ? (
            <p className="text-xs text-[#A1A1AA] col-span-full py-10 text-center">Loading media library...</p>
          ) : filteredAssets.length === 0 ? (
            <p className="text-xs text-[#A1A1AA] col-span-full py-10 text-center">No matching media assets.</p>
          ) : (
            filteredAssets.map((asset) => {
              const isSelected = selectedId === asset.id;
              return (
                <div
                  key={asset.id}
                  className={`border flex flex-col justify-between bg-[#111114] ${
                    isSelected ? 'border-white' : 'border-[#27272A]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelect(asset);
                      onClose();
                    }}
                    className="block w-full aspect-square bg-[#18181C] overflow-hidden cursor-pointer"
                  >
                    <img src={resolveAdminMediaUrl(asset.url)} alt={asset.alt_text || asset.id} className="w-full h-full object-cover" />
                  </button>
                  <div className="p-2.5 space-y-2">
                    <p className="text-[11px] text-white truncate" title={asset.id}>
                      {asset.alt_text || asset.id}
                    </p>
                    <div className="flex items-center justify-between text-[10px] text-[#71717A] tabular-nums">
                      <span>{Math.max(1, Math.round(asset.size_bytes / 1024))} KB</span>
                      <span className="uppercase">{asset.storage_provider === 'cloudinary' ? 'Cloudinary' : 'Local'}</span>
                    </div>
                    <div className="flex items-center justify-between gap-1 pt-1 border-t border-[#27272A]">
                      <label className="text-[10px] text-[#D4D4D8] hover:text-white inline-flex items-center gap-1 cursor-pointer">
                        <RefreshCw className="w-3 h-3" />
                        <span>Replace</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/svg+xml"
                          onChange={(e) => handleUpload(e, asset.id)}
                          className="sr-only"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => void inspectUsages(asset.id)}
                        className="text-[10px] text-[#A1A1AA] hover:text-white cursor-pointer"
                      >
                        Usage
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(asset)}
                        aria-label={`Delete ${asset.alt_text || asset.id}`}
                        className="text-[10px] text-[#FCA5A5] hover:text-[#EF4444] inline-flex items-center gap-0.5 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      <ConfirmModal
        open={Boolean(confirmDelete)}
        title="Delete media asset?"
        description={
          confirmDelete
            ? `Permanently delete "${confirmDelete.alt_text || confirmDelete.id}"? References across products, live/draft pages, and archived versions are checked before deletion.`
            : ''
        }
        confirmLabel="Delete Asset"
        tone="danger"
        busy={deleting}
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => void handleDeleteConfirmed()}
      />
    </div>
  );
}

