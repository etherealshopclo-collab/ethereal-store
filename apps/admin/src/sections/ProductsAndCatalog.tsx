import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Download,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { formatPKR, paisaToPkr, pkrToPaisa, type Category, type Product } from '@ethereal/shared';
import { adminFetch, API_BASE, getMemorySessionToken, resolveAdminMediaUrl, type AdminUser } from '../api';
import { ConfirmModal } from '../components/ConfirmModal';
import { MediaPickerModal, type AdminMediaRow } from '../components/MediaPickerModal';

interface RawCategoryRow {
  id: string;
  name: string;
  slug: string;
  description?: string;
  is_active?: number;
  isActive?: boolean;
  sort_order?: number;
  sortOrder?: number;
}

interface ReviewRow {
  id: string;
  product_id: string;
  product_name: string;
  reviewer_name: string;
  rating: number;
  comment: string;
  verified_purchase: number;
  is_approved: number;
  created_at: string;
}

interface CsvPreviewRow {
  rowIndex: number;
  name: string;
  sku: string;
  slug: string;
  pricePkr: number;
  salePricePkr?: number | null;
  tags?: string[];
  sizesStock?: string;
  status: 'draft' | 'published';
  valid: boolean;
  errors: string[];
}

interface PendingConfirm {
  title: string;
  description: string;
  confirmLabel: string;
  secondaryLabel?: string;
  tone: 'danger' | 'warning' | 'neutral';
  onConfirm: () => Promise<void>;
  onSecondary?: () => Promise<void>;
}

const SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'];

function normalizeCategory(row: RawCategoryRow): Category {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description ?? '',
    isActive: row.isActive !== undefined ? Boolean(row.isActive) : Number(row.is_active ?? 1) === 1,
    sortOrder: row.sortOrder !== undefined ? Number(row.sortOrder) : Number(row.sort_order ?? 0),
  };
}

function getApiError(err: unknown): { message: string; status?: number; orderRefCount?: number; canForceAsOwner?: boolean } {
  if (err && typeof err === 'object') {
    const e = err as {
      message?: string;
      status?: number;
      data?: { orderRefCount?: number; canForceAsOwner?: boolean; error?: string };
      orderRefCount?: number;
      canForceAsOwner?: boolean;
    };
    return {
      message: e.data?.error || e.message || 'Request failed.',
      status: e.status,
      orderRefCount: e.orderRefCount ?? e.data?.orderRefCount,
      canForceAsOwner: e.canForceAsOwner ?? e.data?.canForceAsOwner,
    };
  }
  return { message: err instanceof Error ? err.message : 'Request failed.' };
}

export function ProductsAndCatalog({
  mode,
  user,
}: {
  mode: 'products' | 'categories' | 'inventory';
  user: AdminUser;
}) {
  const [products, setProducts] = useState<Product[]>([]);
  const [editing, setEditing] = useState<Product | null>(null);
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<PendingConfirm | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Filters, sorting, bulk selection
  const [searchQ, setSearchQ] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'published' | 'draft' | 'archived'>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'name_asc' | 'price_desc' | 'price_asc' | 'stock_asc'>('newest');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);

  // Categories state
  const [catEnabled, setCatEnabled] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [newCatName, setNewCatName] = useState('');
  const [newCatSlug, setNewCatSlug] = useState('');
  const [newCatDesc, setNewCatDesc] = useState('');
  const [newCatSort, setNewCatSort] = useState('0');
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editCatDraft, setEditCatDraft] = useState<{
    name: string;
    slug: string;
    description: string;
    sortOrder: string;
    isActive: boolean;
  }>({ name: '', slug: '', description: '', sortOrder: '0', isActive: true });

  // Inventory state
  const [variants, setVariants] = useState<
    Array<{
      id: string;
      product_id: string;
      product_name: string;
      size: string;
      sku: string;
      stock: number;
      sold_count: number;
      low_stock_threshold: number;
    }>
  >([]);
  const [movements, setMovements] = useState<
    Array<{
      id: string;
      product_name: string;
      variant_size: string;
      delta: number;
      reason: string;
      actor: string;
      created_at: string;
    }>
  >([]);
  const [invSearch, setInvSearch] = useState('');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [adjustTarget, setAdjustTarget] = useState<string>('');
  const [adjustDelta, setAdjustDelta] = useState<number>(0);
  const [adjustReason, setAdjustReason] = useState<string>('');

  // Reviews state
  const [reviews, setReviews] = useState<ReviewRow[]>([]);
  const [reviewFilterProduct, setReviewFilterProduct] = useState<string>('all');
  const [reviewText, setReviewText] = useState('');
  const [reviewerName, setReviewerName] = useState('');
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewProductId, setReviewProductId] = useState('');
  const [editingReviewId, setEditingReviewId] = useState<string | null>(null);
  const [editReviewDraft, setEditReviewDraft] = useState<{
    reviewerName: string;
    rating: number;
    comment: string;
    isApproved: boolean;
  }>({ reviewerName: '', rating: 5, comment: '', isApproved: true });

  // CSV import preview
  const [csvPreview, setCsvPreview] = useState<CsvPreviewRow[]>([]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [pRes, cRes] = await Promise.all([
        adminFetch<{ products: Product[] }>('/admin/products'),
        adminFetch<{ enabled: boolean; categories: RawCategoryRow[] }>('/admin/categories'),
      ]);
      setProducts(pRes.products);
      setCatEnabled(cRes.enabled);
      setCategories((cRes.categories || []).map(normalizeCategory));
      setReviewProductId((prev) => prev || pRes.products[0]?.id || '');

      if (mode === 'products') {
        const rRes = await adminFetch<{ reviews: ReviewRow[] }>('/admin/reviews');
        setReviews(rRes.reviews || []);
      }
      if (mode === 'inventory') {
        const iRes = await adminFetch<{ variants: typeof variants; movements: typeof movements }>('/admin/inventory');
        setVariants(iRes.variants || []);
        setMovements(iRes.movements || []);
      }
    } catch (e) {
      setErr(getApiError(e).message || 'Unable to load catalogue data.');
    } finally {
      setLoading(false);
    }
  }, [mode]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const categoryMap = useMemo(() => {
    const map = new Map<string, Category>();
    for (const c of categories) map.set(c.id, c);
    return map;
  }, [categories]);

  const filteredProducts = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    const list = products.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q) ||
        p.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === 'name_asc') return a.name.localeCompare(b.name);
      if (sortBy === 'price_desc') return b.pricePaisa - a.pricePaisa;
      if (sortBy === 'price_asc') return a.pricePaisa - b.pricePaisa;
      if (sortBy === 'stock_asc') {
        const sa = a.variants.reduce((s, v) => s + (v.isActive ? v.stock : 0), 0);
        const sb = b.variants.reduce((s, v) => s + (v.isActive ? v.stock : 0), 0);
        return sa - sb;
      }
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    });
    return sorted;
  }, [products, searchQ, statusFilter, sortBy]);

  const filteredReviews = useMemo(() => {
    if (reviewFilterProduct === 'all') return reviews;
    return reviews.filter((r) => r.product_id === reviewFilterProduct);
  }, [reviews, reviewFilterProduct]);

  const filteredVariants = useMemo(() => {
    const q = invSearch.trim().toLowerCase();
    return variants.filter((v) => {
      if (lowStockOnly && v.stock > v.low_stock_threshold) return false;
      if (!q) return true;
      return (
        v.product_name.toLowerCase().includes(q) ||
        v.sku.toLowerCase().includes(q) ||
        v.size.toLowerCase().includes(q)
      );
    });
  }, [variants, invSearch, lowStockOnly]);

  const runConfirm = async (fn: () => Promise<void>) => {
    setConfirmBusy(true);
    try {
      await fn();
    } finally {
      setConfirmBusy(false);
    }
  };

  const handleExportCsv = async () => {
    setErr(null);
    try {
      const token = getMemorySessionToken();
      const res = await fetch(`${API_BASE}/admin/products/export`, {
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error(`Export failed (${res.status})`);
      const text = await res.text();
      const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'ethereal-products.csv';
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      setErr(getApiError(e).message || 'Unable to export CSV.');
    }
  };

  const parseCsvLine = (line: string): string[] => {
    const out: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        out.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    out.push(current.trim());
    return out;
  };

  const handleCsvFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErr(null);
    try {
      const rawText = await file.text();
      const text = rawText.replace(/^\uFEFF/, '');
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length < 2) {
        setErr('CSV must contain a header row (sku,name,slug,price_pkr,sale_price_pkr,status,tags,sizes_stock) and at least 1 product row.');
        return;
      }
      const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
      const rows = lines.slice(1).map((line) => {
        const cols = parseCsvLine(line);
        const obj: Record<string, string> = {};
        headers.forEach((h, i) => {
          obj[h] = cols[i] || '';
        });
        return obj;
      });
      const res = await adminFetch<{ preview: CsvPreviewRow[] }>('/admin/products/import-preview', {
        method: 'POST',
        body: JSON.stringify({ rows }),
      });
      setCsvPreview(res.preview);
    } catch (e2) {
      setErr(getApiError(e2).message || 'Unable to preview CSV file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleCommitCsv = async () => {
    const validRows = csvPreview.filter((r) => r.valid);
    if (validRows.length === 0) return;
    setErr(null);
    try {
      const res = await adminFetch<{ importedCount: number }>('/admin/products/import-commit', {
        method: 'POST',
        body: JSON.stringify({
          rows: validRows.map((r) => ({
            name: r.name,
            sku: r.sku,
            slug: r.slug,
            pricePkr: r.pricePkr,
            salePricePkr: r.salePricePkr ?? null,
            tags: r.tags ?? [],
            sizesStock: r.sizesStock ?? '',
            status: r.status,
          })),
        }),
      });
      setMsg(`Imported ${res.importedCount} valid product(s).`);
      setCsvPreview([]);
      await loadAll();
    } catch (e) {
      setErr(getApiError(e).message || 'Import failed');
    }
  };

  const archiveProduct = async (p: Product) => {
    setErr(null);
    setMsg(null);
    try {
      const res = await adminFetch<{ archived?: boolean; reason?: string }>(`/admin/products/${p.id}`, {
        method: 'DELETE',
      });
      setMsg(res.reason || `Archived "${p.name}".`);
      setConfirmState(null);
      await loadAll();
    } catch (e) {
      setErr(getApiError(e).message);
      setConfirmState(null);
    }
  };

  const hardDeleteProduct = async (p: Product, force = false) => {
    setErr(null);
    setMsg(null);
    try {
      const url = force
        ? `/admin/products/${p.id}?mode=hard&force=true`
        : `/admin/products/${p.id}?mode=hard`;
      await adminFetch(url, { method: 'DELETE' });
      setMsg(`Permanently deleted "${p.name}".`);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(p.id);
        return next;
      });
      setConfirmState(null);
      await loadAll();
    } catch (e) {
      const info = getApiError(e);
      if (info.status === 409 && (info.orderRefCount ?? 0) > 0 && !force) {
        setConfirmState({
          title: `Referenced by ${info.orderRefCount} Order Line(s)`,
          description: info.canForceAsOwner && user.role === 'Owner'
            ? `"${p.name}" appears in ${info.orderRefCount} historical order item(s). Archiving keeps history intact. As Owner, you may also force permanent deletion (which unlinks order items).`
            : `"${p.name}" appears in ${info.orderRefCount} historical order item(s) and cannot be hard-deleted. Archive it instead to hide it from the storefront.`,
          confirmLabel: 'Archive Instead',
          secondaryLabel: info.canForceAsOwner && user.role === 'Owner' ? 'Force Permanent Delete' : undefined,
          tone: 'warning',
          onConfirm: () => runConfirm(() => archiveProduct(p)),
          onSecondary:
            info.canForceAsOwner && user.role === 'Owner'
              ? () => runConfirm(() => hardDeleteProduct(p, true))
              : undefined,
        });
        return;
      }
      setErr(info.message);
      setConfirmState(null);
    }
  };

  const openProductDeleteModal = (p: Product) => {
    setConfirmState({
      title: `Remove "${p.name}"?`,
      description:
        'Archiving hides this product from the storefront while preserving order history and allowing restore later. Permanent deletion removes the product, variants, images, and reviews.',
      confirmLabel: 'Archive Product',
      secondaryLabel: 'Delete Permanently',
      tone: 'warning',
      onConfirm: () => runConfirm(() => archiveProduct(p)),
      onSecondary: () => runConfirm(() => hardDeleteProduct(p, false)),
    });
  };

  const restoreProduct = async (p: Product, targetStatus: 'draft' | 'published' = 'draft') => {
    setErr(null);
    setMsg(null);
    try {
      await adminFetch(`/admin/products/${p.id}/restore`, {
        method: 'PATCH',
        body: JSON.stringify({ status: targetStatus }),
      });
      setMsg(`Restored "${p.name}" to ${targetStatus}.`);
      await loadAll();
    } catch (e) {
      setErr(getApiError(e).message);
    }
  };

  const bulkUpdateStatus = async (status: 'published' | 'draft' | 'archived') => {
    const targets = products.filter((p) => selectedIds.has(p.id));
    if (targets.length === 0) return;
    setBulkBusy(true);
    setErr(null);
    setMsg(null);
    let okCount = 0;
    let failCount = 0;
    try {
      for (const p of targets) {
        try {
          if (status === 'archived') {
            await adminFetch(`/admin/products/${p.id}`, { method: 'DELETE' });
          } else {
            await adminFetch(`/admin/products/${p.id}`, {
              method: 'PUT',
              body: JSON.stringify({
                name: p.name,
                slug: p.slug,
                description: p.description,
                pricePaisa: p.pricePaisa,
                salePricePaisa: p.salePricePaisa,
                costPaisa: p.costPaisa,
                sku: p.sku,
                tags: p.tags,
                categoryId: p.categoryId,
                status,
                isFeatured: p.isFeatured,
                specs: p.specs,
                seoTitle: p.seoTitle,
                seoDescription: p.seoDescription,
              }),
            });
          }
          okCount += 1;
        } catch {
          failCount += 1;
        }
      }
      setSelectedIds(new Set());
      setMsg(`Updated ${okCount} product(s) to ${status}${failCount ? ` (${failCount} failed)` : ''}.`);
      await loadAll();
    } finally {
      setBulkBusy(false);
    }
  };

  const bulkHardDelete = () => {
    const targets = products.filter((p) => selectedIds.has(p.id));
    if (targets.length === 0) return;
    setConfirmState({
      title: `Permanently Delete ${targets.length} Product(s)?`,
      description:
        'Products with no historical order references will be permanently deleted. Any product referenced by retained orders will be safely skipped (archive those individually or force-delete as Owner).',
      confirmLabel: 'Delete Selected',
      tone: 'danger',
      onConfirm: () =>
        runConfirm(async () => {
          let deleted = 0;
          let blocked = 0;
          for (const p of targets) {
            try {
              await adminFetch(`/admin/products/${p.id}?mode=hard`, { method: 'DELETE' });
              deleted += 1;
            } catch {
              blocked += 1;
            }
          }
          setSelectedIds(new Set());
          setConfirmState(null);
          setMsg(
            `Deleted ${deleted} product(s)${blocked ? `. ${blocked} skipped (referenced by orders or failed — archive them individually).` : '.'}`
          );
          await loadAll();
        }),
    });
  };

  const handleAdjustInventory = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await adminFetch('/admin/inventory/adjust', {
        method: 'POST',
        body: JSON.stringify({ variantId: adjustTarget, delta: adjustDelta, reason: adjustReason }),
      });
      setMsg('Inventory adjusted and stock movement logged.');
      setAdjustDelta(0);
      setAdjustReason('');
      await loadAll();
    } catch (e2) {
      setErr(getApiError(e2).message || 'Failed to adjust inventory');
    }
  };

  const handleAddReview = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await adminFetch('/admin/reviews', {
        method: 'POST',
        body: JSON.stringify({
          productId: reviewProductId,
          reviewerName,
          rating: reviewRating,
          comment: reviewText,
          isApproved: true,
        }),
      });
      setReviewerName('');
      setReviewText('');
      setMsg('Owner-approved review added to product.');
      await loadAll();
    } catch (e2) {
      setErr(getApiError(e2).message || 'Unable to save review');
    }
  };

  const saveReviewEdit = async (reviewId: string) => {
    setErr(null);
    setMsg(null);
    try {
      await adminFetch(`/admin/reviews/${reviewId}`, {
        method: 'PATCH',
        body: JSON.stringify(editReviewDraft),
      });
      setEditingReviewId(null);
      setMsg('Review updated.');
      await loadAll();
    } catch (e) {
      setErr(getApiError(e).message || 'Unable to update review.');
    }
  };

  const toggleReviewApproval = async (r: ReviewRow) => {
    setErr(null);
    try {
      await adminFetch(`/admin/reviews/${r.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isApproved: Number(r.is_approved) !== 1 }),
      });
      setMsg(Number(r.is_approved) === 1 ? 'Review hidden from storefront.' : 'Review approved.');
      await loadAll();
    } catch (e) {
      setErr(getApiError(e).message);
    }
  };

  const confirmDeleteReview = (r: ReviewRow) => {
    setConfirmState({
      title: 'Delete Customer Review?',
      description: `Permanently delete the review by "${r.reviewer_name}" on "${r.product_name}"?`,
      confirmLabel: 'Delete Review',
      tone: 'danger',
      onConfirm: () =>
        runConfirm(async () => {
          setErr(null);
          try {
            await adminFetch(`/admin/reviews/${r.id}`, { method: 'DELETE' });
            setMsg('Review deleted.');
            setConfirmState(null);
            await loadAll();
          } catch (e) {
            setErr(getApiError(e).message);
            setConfirmState(null);
          }
        }),
    });
  };

  const createCategory = async (e: FormEvent) => {
    e.preventDefault();
    if (!newCatName.trim()) return;
    setErr(null);
    setMsg(null);
    try {
      await adminFetch('/admin/categories', {
        method: 'POST',
        body: JSON.stringify({
          name: newCatName.trim(),
          slug: newCatSlug.trim() || undefined,
          description: newCatDesc.trim(),
          sortOrder: Number(newCatSort || 0),
          isActive: true,
        }),
      });
      setNewCatName('');
      setNewCatSlug('');
      setNewCatDesc('');
      setNewCatSort('0');
      setMsg('Category created.');
      await loadAll();
    } catch (e2) {
      setErr(getApiError(e2).message || 'Unable to create category.');
    }
  };

  const saveCategoryEdit = async (id: string) => {
    setErr(null);
    setMsg(null);
    try {
      await adminFetch(`/admin/categories/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editCatDraft.name.trim(),
          slug: editCatDraft.slug.trim(),
          description: editCatDraft.description.trim(),
          sortOrder: Number(editCatDraft.sortOrder || 0),
          isActive: editCatDraft.isActive,
        }),
      });
      setEditingCatId(null);
      setMsg('Category updated.');
      await loadAll();
    } catch (e) {
      setErr(getApiError(e).message || 'Unable to update category.');
    }
  };

  const confirmDeleteCategory = (c: Category) => {
    setConfirmState({
      title: `Delete Category "${c.name}"?`,
      description:
        'Products assigned to this category will not be deleted — their category field will be cleared (uncategorized).',
      confirmLabel: 'Delete Category',
      tone: 'danger',
      onConfirm: () =>
        runConfirm(async () => {
          setErr(null);
          try {
            await adminFetch(`/admin/categories/${c.id}`, { method: 'DELETE' });
            setMsg(`Category "${c.name}" deleted.`);
            setConfirmState(null);
            await loadAll();
          } catch (e) {
            setErr(getApiError(e).message);
            setConfirmState(null);
          }
        }),
    });
  };

  if (mode === 'categories') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
              5. Categories
            </h1>
            <p className="text-xs text-[#A1A1AA]">
              Organize storefront collections, slugs, sort order, and active visibility.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="h-9 px-3 border border-[#3F3F46] text-xs text-white inline-flex items-center gap-1.5 cursor-pointer hover:border-white"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>

        {msg && <div className="border border-[#22C55E]/50 bg-[#22C55E]/10 p-3 text-xs text-[#86EFAC]">{msg}</div>}
        {err && <div className="border border-[#EF4444]/50 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">{err}</div>}

        {!catEnabled && (
          <div className="border border-[#EAB308]/40 bg-[#EAB308]/10 p-4 space-y-1 text-xs text-[#FDE047]">
            <p className="font-semibold text-white">Categories Module Currently Disabled</p>
            <p className="text-[#D4D4D8]">
              Enable <code>categoriesEnabled</code> in 15. Feature Flags to create categories and display category filter
              tabs on the storefront. Existing records are safely preserved below.
            </p>
          </div>
        )}

        {catEnabled && (
          <form onSubmit={createCategory} className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-white">Add Category</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
              <div>
                <label className="block text-[11px] text-[#A1A1AA] mb-1">Name *</label>
                <input
                  type="text"
                  required
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  placeholder="Heavyweight Tees"
                  className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#A1A1AA] mb-1">Slug (optional)</label>
                <input
                  type="text"
                  value={newCatSlug}
                  onChange={(e) => setNewCatSlug(e.target.value)}
                  placeholder="heavyweight-tees"
                  className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#A1A1AA] mb-1">Description</label>
                <input
                  type="text"
                  value={newCatDesc}
                  onChange={(e) => setNewCatDesc(e.target.value)}
                  placeholder="240 GSM boxy cuts"
                  className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#A1A1AA] mb-1">Sort Order</label>
                <input
                  type="number"
                  value={newCatSort}
                  onChange={(e) => setNewCatSort(e.target.value)}
                  className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
                />
              </div>
              <button
                type="submit"
                className="h-9 px-4 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase tracking-wider inline-flex items-center justify-center gap-1.5 cursor-pointer hover:bg-white"
              >
                <Plus className="w-3.5 h-3.5" /> Add Category
              </button>
            </div>
          </form>
        )}

        <div className="border border-[#27272A] bg-[#0B0B0D] overflow-x-auto">
          <table className="w-full text-xs min-w-[560px]">
            <thead className="border-b border-[#27272A] text-[#A1A1AA] text-left">
              <tr>
                <th className="p-3">Name</th>
                <th className="p-3">Slug</th>
                <th className="p-3">Description</th>
                <th className="p-3 text-right">Order</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#27272A]">
              {categories.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-[#71717A]">
                    No categories created yet.
                  </td>
                </tr>
              ) : (
                categories.map((c) => {
                  const isEditing = editingCatId === c.id;
                  return (
                    <tr key={c.id} className="hover:bg-[#141417]">
                      <td className="p-3 text-white font-medium">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editCatDraft.name}
                            onChange={(e) => setEditCatDraft((d) => ({ ...d, name: e.target.value }))}
                            className="w-full h-8 px-2 bg-[#050505] border border-[#3F3F46] text-xs text-white"
                          />
                        ) : (
                          c.name
                        )}
                      </td>
                      <td className="p-3 text-[#A1A1AA] font-mono">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editCatDraft.slug}
                            onChange={(e) => setEditCatDraft((d) => ({ ...d, slug: e.target.value }))}
                            className="w-full h-8 px-2 bg-[#050505] border border-[#3F3F46] text-xs text-white"
                          />
                        ) : (
                          c.slug
                        )}
                      </td>
                      <td className="p-3 text-[#A1A1AA]">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editCatDraft.description}
                            onChange={(e) => setEditCatDraft((d) => ({ ...d, description: e.target.value }))}
                            className="w-full h-8 px-2 bg-[#050505] border border-[#3F3F46] text-xs text-white"
                          />
                        ) : (
                          c.description || '—'
                        )}
                      </td>
                      <td className="p-3 text-right tabular-nums text-[#A1A1AA]">
                        {isEditing ? (
                          <input
                            type="number"
                            value={editCatDraft.sortOrder}
                            onChange={(e) => setEditCatDraft((d) => ({ ...d, sortOrder: e.target.value }))}
                            className="w-16 h-8 px-2 bg-[#050505] border border-[#3F3F46] text-xs text-white text-right"
                          />
                        ) : (
                          c.sortOrder
                        )}
                      </td>
                      <td className="p-3">
                        {isEditing ? (
                          <label className="inline-flex items-center gap-1.5 text-[11px] text-white cursor-pointer">
                            <input
                              type="checkbox"
                              checked={editCatDraft.isActive}
                              onChange={(e) => setEditCatDraft((d) => ({ ...d, isActive: e.target.checked }))}
                            />
                            Active
                          </label>
                        ) : (
                          <span
                            className={`px-2 py-0.5 border text-[10px] uppercase ${
                              c.isActive ? 'border-[#22C55E]/50 text-[#86EFAC]' : 'border-[#52525B] text-[#A1A1AA]'
                            }`}
                          >
                            {c.isActive ? 'Active' : 'Hidden'}
                          </span>
                        )}
                      </td>
                      <td className="p-3 text-right whitespace-nowrap">
                        {isEditing ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void saveCategoryEdit(c.id)}
                              className="px-2 py-1 bg-[#EAEAEA] text-[#09090B] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Check className="w-3 h-3" /> Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingCatId(null)}
                              className="px-2 py-1 border border-[#3F3F46] text-[#A1A1AA] hover:text-white cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingCatId(c.id);
                                setEditCatDraft({
                                  name: c.name,
                                  slug: c.slug,
                                  description: c.description,
                                  sortOrder: String(c.sortOrder),
                                  isActive: c.isActive,
                                });
                              }}
                              className="px-2.5 py-1 border border-[#3F3F46] text-white hover:border-white inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" /> Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => confirmDeleteCategory(c)}
                              className="px-2 py-1 border border-[#3F3F46] text-[#FCA5A5] hover:border-[#EF4444] cursor-pointer"
                              title="Delete category"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <ConfirmModal
          open={Boolean(confirmState)}
          title={confirmState?.title || ''}
          description={confirmState?.description || ''}
          confirmLabel={confirmState?.confirmLabel}
          secondaryLabel={confirmState?.secondaryLabel}
          tone={confirmState?.tone}
          busy={confirmBusy}
          onConfirm={() => confirmState?.onConfirm()}
          onSecondary={confirmState?.onSecondary}
          onCancel={() => setConfirmState(null)}
        />
      </div>
    );
  }

  if (mode === 'inventory') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
              6. Inventory &amp; Stock
            </h1>
            <p className="text-xs text-[#A1A1AA]">
              Adjust variant stock levels, watch low-stock alerts, and inspect movement history.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="h-9 px-3 border border-[#3F3F46] text-xs text-white inline-flex items-center gap-1.5 cursor-pointer hover:border-white"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>

        {msg && <div className="border border-[#22C55E]/50 bg-[#22C55E]/10 p-3 text-xs text-[#86EFAC]">{msg}</div>}
        {err && <div className="border border-[#EF4444]/50 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">{err}</div>}

        <form onSubmit={handleAdjustInventory} className="border border-[#27272A] bg-[#0B0B0D] p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
          <div className="space-y-1">
            <label className="text-xs text-[#A1A1AA]">Variant SKU</label>
            <select
              required
              value={adjustTarget}
              onChange={(e) => setAdjustTarget(e.target.value)}
              className="w-full h-10 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
            >
              <option value="">Select variant...</option>
              {variants.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.product_name} ({v.size}) — Stock: {v.stock}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs text-[#A1A1AA]">Delta (+/-)</label>
            <input
              type="number"
              required
              value={adjustDelta}
              onChange={(e) => setAdjustDelta(Number(e.target.value))}
              className="w-full h-10 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs text-[#A1A1AA]">Reason *</label>
            <input
              type="text"
              required
              placeholder="Restock batch / damaged unit"
              value={adjustReason}
              onChange={(e) => setAdjustReason(e.target.value)}
              className="w-full h-10 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
            />
          </div>
          <button type="submit" className="h-10 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase cursor-pointer hover:bg-white">
            Apply Adjustment
          </button>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-[#71717A] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={invSearch}
              onChange={(e) => setInvSearch(e.target.value)}
              placeholder="Search product, SKU, or size..."
              className="w-full h-9 pl-8 pr-3 bg-[#0B0B0D] border border-[#27272A] text-xs text-white"
            />
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
            <input
              type="checkbox"
              checked={lowStockOnly}
              onChange={(e) => setLowStockOnly(e.target.checked)}
            />
            Low Stock Only
          </label>
        </div>

        <div className="border border-[#27272A] bg-[#0B0B0D] p-4 sm:p-5 overflow-x-auto">
          <table className="w-full text-xs min-w-[520px]">
            <thead className="border-b border-[#27272A] text-[#A1A1AA] text-left">
              <tr>
                <th className="py-2 pr-3">Product</th>
                <th className="py-2 pr-3">Size</th>
                <th className="py-2 pr-3">SKU</th>
                <th className="py-2 pr-3 text-right">Available</th>
                <th className="py-2 pr-3 text-right">Sold</th>
                <th className="py-2 text-right">Threshold</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#27272A]">
              {filteredVariants.map((v) => (
                <tr key={v.id}>
                  <td className="py-2 pr-3 text-white">{v.product_name}</td>
                  <td className="py-2 pr-3">{v.size}</td>
                  <td className="py-2 pr-3 text-[#A1A1AA]">{v.sku}</td>
                  <td className={`py-2 pr-3 text-right tabular-nums ${v.stock <= v.low_stock_threshold ? 'text-[#EAB308] font-semibold' : 'text-white'}`}>
                    {v.stock}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums text-[#A1A1AA]">{v.sold_count}</td>
                  <td className="py-2 text-right tabular-nums text-[#71717A]">{v.low_stock_threshold}</td>
                </tr>
              ))}
              {filteredVariants.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-[#71717A]">
                    No variants match the current filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-3">
          <h2 className="text-sm font-semibold text-white">Recent Stock Movements</h2>
          <div className="space-y-1.5 max-h-60 overflow-y-auto text-xs">
            {movements.map((m) => (
              <div key={m.id} className="flex flex-wrap justify-between gap-2 border-b border-[#18181B] py-1.5">
                <span className="text-[#D4D4D8]">
                  {m.product_name} ({m.variant_size}) ·{' '}
                  <strong className={m.delta >= 0 ? 'text-[#22C55E]' : 'text-[#EAB308]'}>
                    {m.delta >= 0 ? `+${m.delta}` : m.delta}
                  </strong>{' '}
                  — {m.reason}
                </span>
                <span className="text-[#71717A]">{m.actor}</span>
              </div>
            ))}
            {movements.length === 0 && <p className="text-[#71717A]">No stock movements logged yet.</p>}
          </div>
        </div>
      </div>
    );
  }

  const allFilteredSelected =
    filteredProducts.length > 0 && filteredProducts.every((p) => selectedIds.has(p.id));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
            4. Products &amp; Reviews
          </h1>
          <p className="text-xs text-[#A1A1AA]">
            Manage pieces, sizes/SKUs, photo ordering, CSV import/export, archive/restore, and verified reviews.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="h-9 px-3 border border-[#3F3F46] text-xs text-white inline-flex items-center gap-1.5 cursor-pointer hover:border-white">
            <Upload className="w-3.5 h-3.5" />
            <span>Import CSV</span>
            <input type="file" accept=".csv,text/csv" onChange={handleCsvFile} className="sr-only" />
          </label>
          <button
            type="button"
            onClick={() => void handleExportCsv()}
            className="h-9 px-3 border border-[#3F3F46] text-xs text-white inline-flex items-center gap-1.5 cursor-pointer hover:border-white"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setCreating(true);
              setEditing(null);
            }}
            className="h-9 px-4 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer hover:bg-white"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Product</span>
          </button>
        </div>
      </div>

      {msg && <div className="border border-[#22C55E]/50 bg-[#22C55E]/10 p-3 text-xs text-[#86EFAC]">{msg}</div>}
      {err && <div className="border border-[#EF4444]/50 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">{err}</div>}

      {csvPreview.length > 0 && (
        <div className="border border-[#3B82F6] bg-[#0B0B0D] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-semibold text-white">CSV Validation Preview ({csvPreview.length} rows)</h2>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setCsvPreview([])}
                className="px-3 py-1 border border-[#3F3F46] text-xs cursor-pointer text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleCommitCsv()}
                className="px-3 py-1 bg-[#EAEAEA] text-black text-xs font-semibold cursor-pointer"
              >
                Import {csvPreview.filter((r) => r.valid).length} Valid Row(s)
              </button>
            </div>
          </div>
          <div className="max-h-48 overflow-y-auto text-xs divide-y divide-[#27272A]">
            {csvPreview.map((r) => (
              <div key={r.rowIndex} className="py-1.5 flex flex-wrap justify-between gap-2">
                <span className="text-white">
                  Row {r.rowIndex}: {r.name} ({r.sku}) — Rs. {r.pricePkr}
                  {r.salePricePkr ? ` (Sale Rs. ${r.salePricePkr})` : ''}
                  {r.sizesStock ? ` · Sizes: ${r.sizesStock}` : ''}
                </span>
                <span className={r.valid ? 'text-[#22C55E]' : 'text-[#FCA5A5]'}>
                  {r.valid ? 'Valid' : r.errors.join('; ')}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {(creating || editing) && (
        <ProductEditorForm
          initial={editing}
          categories={categories}
          onCancel={() => {
            setCreating(false);
            setEditing(null);
          }}
          onRequestConfirm={(cfg) =>
            setConfirmState({
              ...cfg,
              onConfirm: async () => {
                await cfg.onConfirm();
                setConfirmState(null);
              },
            })
          }
          onSaved={async () => {
            setCreating(false);
            setEditing(null);
            setMsg('Product saved to D1.');
            await loadAll();
          }}
        />
      )}

      {/* Search, Filter & Sort Controls */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-[#71717A] absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            placeholder="Search name, SKU, slug, or tag..."
            className="w-full h-9 pl-8 pr-3 bg-[#0B0B0D] border border-[#27272A] text-xs text-white"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
          className="h-9 px-2.5 bg-[#0B0B0D] border border-[#27272A] text-xs text-white"
        >
          <option value="all">All Statuses</option>
          <option value="published">Published</option>
          <option value="draft">Draft</option>
          <option value="archived">Archived</option>
        </select>
        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
          className="h-9 px-2.5 bg-[#0B0B0D] border border-[#27272A] text-xs text-white"
        >
          <option value="newest">Sort: Newest</option>
          <option value="name_asc">Sort: Name A–Z</option>
          <option value="price_desc">Sort: Price High–Low</option>
          <option value="price_asc">Sort: Price Low–High</option>
          <option value="stock_asc">Sort: Lowest Stock</option>
        </select>
      </div>

      {/* Bulk Action Bar */}
      {selectedIds.size > 0 && (
        <div className="border border-[#52525B] bg-[#141417] p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-white font-medium">{selectedIds.size} product(s) selected</span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => void bulkUpdateStatus('published')}
              className="px-2.5 py-1 border border-[#22C55E]/50 text-[#86EFAC] hover:bg-[#22C55E]/10 cursor-pointer disabled:opacity-50"
            >
              Publish
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => void bulkUpdateStatus('draft')}
              className="px-2.5 py-1 border border-[#EAB308]/50 text-[#FDE047] hover:bg-[#EAB308]/10 cursor-pointer disabled:opacity-50"
            >
              Set Draft
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => void bulkUpdateStatus('archived')}
              className="px-2.5 py-1 border border-[#52525B] text-[#D4D4D8] hover:border-white cursor-pointer disabled:opacity-50"
            >
              Archive
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={bulkHardDelete}
              className="px-2.5 py-1 border border-[#EF4444]/60 text-[#FCA5A5] hover:bg-[#EF4444]/10 cursor-pointer disabled:opacity-50"
            >
              Delete
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="px-2 py-1 text-[#A1A1AA] hover:text-white cursor-pointer"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      <div className="border border-[#27272A] bg-[#0B0B0D] overflow-x-auto">
        <table className="w-full text-xs min-w-[680px]">
          <thead className="border-b border-[#27272A] text-[#A1A1AA] text-left">
            <tr>
              <th className="p-3 w-8">
                <input
                  type="checkbox"
                  checked={allFilteredSelected}
                  onChange={(e) => {
                    if (e.target.checked) {
                      setSelectedIds(new Set(filteredProducts.map((p) => p.id)));
                    } else {
                      setSelectedIds(new Set());
                    }
                  }}
                  aria-label="Select all visible products"
                />
              </th>
              <th className="p-3">Product</th>
              <th className="p-3">SKU</th>
              <th className="p-3">Price</th>
              <th className="p-3">Status</th>
              <th className="p-3 text-right">Stock</th>
              <th className="p-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#27272A]">
            {loading ? (
              <tr>
                <td colSpan={7} className="p-6 text-center text-[#A1A1AA]">
                  Loading products...
                </td>
              </tr>
            ) : filteredProducts.length === 0 ? (
              <tr>
                <td colSpan={7} className="p-6 text-center text-[#71717A]">
                  No products match the current filter.
                </td>
              </tr>
            ) : (
              filteredProducts.map((p) => {
                const totalStock = p.variants.reduce((s, v) => s + (v.isActive ? v.stock : 0), 0);
                const catName = p.categoryId ? categoryMap.get(p.categoryId)?.name : null;
                return (
                  <tr key={p.id} className="hover:bg-[#141417]">
                    <td className="p-3">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(p.id)}
                        onChange={(e) => {
                          setSelectedIds((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(p.id);
                            else next.delete(p.id);
                            return next;
                          });
                        }}
                        aria-label={`Select ${p.name}`}
                      />
                    </td>
                    <td className="p-3">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 bg-[#18181C] border border-[#27272A] overflow-hidden shrink-0">
                          {p.images[0]?.url && (
                            <img src={resolveAdminMediaUrl(p.images[0].url)} alt="" className="w-full h-full object-cover" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-white font-medium truncate">{p.name}</p>
                          <p className="text-[11px] text-[#71717A] truncate">
                            /{p.slug}
                            {catName ? ` · ${catName}` : ''}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="p-3 text-[#A1A1AA]">{p.sku}</td>
                    <td className="p-3 text-white tabular-nums">
                      {formatPKR(p.pricePaisa)}
                      {p.salePricePaisa !== null && p.salePricePaisa !== undefined && (
                        <span className="block text-[10px] text-[#22C55E]">Sale: {formatPKR(p.salePricePaisa)}</span>
                      )}
                    </td>
                    <td className="p-3">
                      <span
                        className={`px-2 py-0.5 border text-[10px] uppercase ${
                          p.status === 'published'
                            ? 'border-[#22C55E]/50 text-[#22C55E]'
                            : p.status === 'draft'
                              ? 'border-[#EAB308]/50 text-[#EAB308]'
                              : 'border-[#52525B] text-[#A1A1AA]'
                        }`}
                      >
                        {p.status}
                      </span>
                    </td>
                    <td className="p-3 text-right tabular-nums text-white">{totalStock}</td>
                    <td className="p-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditing(p);
                            setCreating(false);
                          }}
                          className="px-2.5 py-1 border border-[#3F3F46] text-white hover:border-white cursor-pointer"
                        >
                          Edit
                        </button>
                        {p.status === 'archived' && (
                          <button
                            type="button"
                            onClick={() => void restoreProduct(p, 'draft')}
                            className="px-2.5 py-1 border border-[#22C55E]/50 text-[#86EFAC] hover:bg-[#22C55E]/10 inline-flex items-center gap-1 cursor-pointer"
                            title="Restore to Draft"
                          >
                            <RotateCcw className="w-3 h-3" /> Restore
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openProductDeleteModal(p)}
                          className="px-2.5 py-1 border border-[#3F3F46] text-[#FCA5A5] hover:border-[#EF4444] cursor-pointer"
                        >
                          {p.status === 'archived' ? 'Delete' : 'Archive / Delete'}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Owner-Approved Customer Reviews Manager */}
      <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Star className="w-4 h-4 text-[#EAB308]" />
            <h2 className="text-sm font-semibold text-white">Customer Reviews (Owner-Approved Only)</h2>
          </div>
          <select
            value={reviewFilterProduct}
            onChange={(e) => setReviewFilterProduct(e.target.value)}
            className="h-8 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
          >
            <option value="all">All Products ({reviews.length})</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <form onSubmit={handleAddReview} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
          <select
            value={reviewProductId}
            onChange={(e) => setReviewProductId(e.target.value)}
            className="h-10 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
          >
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <input
            type="text"
            required
            placeholder="Customer first name / initial"
            value={reviewerName}
            onChange={(e) => setReviewerName(e.target.value)}
            className="h-10 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
          />
          <select
            value={reviewRating}
            onChange={(e) => setReviewRating(Number(e.target.value))}
            className="h-10 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
          >
            {[5, 4, 3, 2, 1].map((n) => (
              <option key={n} value={n}>
                {n} Stars
              </option>
            ))}
          </select>
          <button type="submit" className="h-10 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase cursor-pointer hover:bg-white">
            Publish Review
          </button>
          <input
            type="text"
            required
            placeholder="Authentic customer review quote..."
            value={reviewText}
            onChange={(e) => setReviewText(e.target.value)}
            className="sm:col-span-2 lg:col-span-4 h-10 px-3 bg-[#050505] border border-[#27272A] text-xs text-white"
          />
        </form>

        <div className="divide-y divide-[#1C1C21] border border-[#27272A] bg-[#111114]">
          {filteredReviews.length === 0 ? (
            <p className="p-4 text-xs text-[#71717A]">No reviews yet.</p>
          ) : (
            filteredReviews.map((r) => {
              const isEditing = editingReviewId === r.id;
              return (
                <div key={r.id} className="p-3 text-xs space-y-2">
                  {isEditing ? (
                    <div className="space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          type="text"
                          value={editReviewDraft.reviewerName}
                          onChange={(e) => setEditReviewDraft((d) => ({ ...d, reviewerName: e.target.value }))}
                          className="h-8 px-2 bg-[#050505] border border-[#3F3F46] text-white"
                        />
                        <select
                          value={editReviewDraft.rating}
                          onChange={(e) => setEditReviewDraft((d) => ({ ...d, rating: Number(e.target.value) }))}
                          className="h-8 px-2 bg-[#050505] border border-[#3F3F46] text-white"
                        >
                          {[5, 4, 3, 2, 1].map((n) => (
                            <option key={n} value={n}>
                              {n} Stars
                            </option>
                          ))}
                        </select>
                        <label className="inline-flex items-center gap-2 text-white cursor-pointer">
                          <input
                            type="checkbox"
                            checked={editReviewDraft.isApproved}
                            onChange={(e) => setEditReviewDraft((d) => ({ ...d, isApproved: e.target.checked }))}
                          />
                          Approved (Visible)
                        </label>
                      </div>
                      <textarea
                        rows={2}
                        value={editReviewDraft.comment}
                        onChange={(e) => setEditReviewDraft((d) => ({ ...d, comment: e.target.value }))}
                        className="w-full p-2 bg-[#050505] border border-[#3F3F46] text-white"
                      />
                      <div className="flex flex-wrap justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingReviewId(null)}
                          className="px-3 py-1 border border-[#3F3F46] text-[#A1A1AA] cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => void saveReviewEdit(r.id)}
                          className="px-3 py-1 bg-[#EAEAEA] text-[#09090B] font-semibold cursor-pointer"
                        >
                          Save Changes
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-white font-semibold">{r.reviewer_name}</span>
                          <span className="text-[#EAB308]">{'★'.repeat(r.rating)}</span>
                          <span className="text-[#71717A]">{r.product_name}</span>
                          <span
                            className={`px-1.5 py-0.5 border text-[10px] uppercase ${
                              Number(r.is_approved) === 1
                                ? 'border-[#22C55E]/50 text-[#86EFAC]'
                                : 'border-[#52525B] text-[#A1A1AA]'
                            }`}
                          >
                            {Number(r.is_approved) === 1 ? 'Approved' : 'Hidden'}
                          </span>
                        </div>
                        <p className="text-[#D4D4D8]">{r.comment}</p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void toggleReviewApproval(r)}
                          className="px-2 py-1 border border-[#3F3F46] text-[#D4D4D8] hover:text-white cursor-pointer"
                        >
                          {Number(r.is_approved) === 1 ? 'Hide' : 'Approve'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingReviewId(r.id);
                            setEditReviewDraft({
                              reviewerName: r.reviewer_name,
                              rating: r.rating,
                              comment: r.comment,
                              isApproved: Number(r.is_approved) === 1,
                            });
                          }}
                          className="px-2 py-1 border border-[#3F3F46] text-white hover:border-white cursor-pointer"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => confirmDeleteReview(r)}
                          className="px-2 py-1 border border-[#3F3F46] text-[#FCA5A5] hover:border-[#EF4444] cursor-pointer"
                          title="Delete review"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      <ConfirmModal
        open={Boolean(confirmState)}
        title={confirmState?.title || ''}
        description={confirmState?.description || ''}
        confirmLabel={confirmState?.confirmLabel}
        secondaryLabel={confirmState?.secondaryLabel}
        tone={confirmState?.tone}
        busy={confirmBusy}
        onConfirm={() => confirmState?.onConfirm()}
        onSecondary={confirmState?.onSecondary}
        onCancel={() => setConfirmState(null)}
      />
    </div>
  );
}

function ProductEditorForm({
  initial,
  categories,
  onCancel,
  onSaved,
  onRequestConfirm,
}: {
  initial: Product | null;
  categories: Category[];
  onCancel: () => void;
  onSaved: () => Promise<void>;
  onRequestConfirm: (cfg: PendingConfirm) => void;
}) {
  const [name, setName] = useState(initial?.name || '');
  const [slug, setSlug] = useState(initial?.slug || '');
  const [sku, setSku] = useState(initial?.sku || '');
  const [categoryId, setCategoryId] = useState<string>(initial?.categoryId || '');
  const [pricePkr, setPricePkr] = useState(initial ? paisaToPkr(initial.pricePaisa) : 1800);
  const [salePkr, setSalePkr] = useState(
    initial?.salePricePaisa !== null && initial?.salePricePaisa !== undefined
      ? String(paisaToPkr(initial.salePricePaisa))
      : ''
  );
  const [costPkr, setCostPkr] = useState(
    initial?.costPaisa !== null && initial?.costPaisa !== undefined ? String(paisaToPkr(initial.costPaisa)) : ''
  );
  const [status, setStatus] = useState<'draft' | 'published' | 'archived'>(initial?.status || 'published');
  const [isFeatured, setIsFeatured] = useState(initial?.isFeatured || false);
  const [description, setDescription] = useState(initial?.description || '');
  const [tagsText, setTagsText] = useState((initial?.tags || []).join(', '));
  const [specsText, setSpecsText] = useState(
    (initial?.specs || ['240 GSM Premium Cotton', 'Oversized / Boxy Fit', 'High-Quality Print', 'Long Lasting']).join('\n')
  );
  const [seoTitle, setSeoTitle] = useState(initial?.seoTitle || '');
  const [seoDescription, setSeoDescription] = useState(initial?.seoDescription || '');
  const [variants, setVariants] = useState(
    initial?.variants.length
      ? initial.variants
      : ['S', 'M', 'L', 'XL'].map((s, idx) => ({
          id: `new-${idx}`,
          productId: '',
          size: s,
          color: null as string | null,
          sku: `${sku || 'ETH'}-${s}`,
          stock: 15,
          reservedStock: 0,
          soldCount: 0,
          lowStockThreshold: 5,
          isActive: true,
        }))
  );
  const [images, setImages] = useState<
    Array<{ mediaAssetId: string; url: string; role: 'front' | 'back' | 'detail' | 'gallery'; altText: string; focalPoint: string }>
  >(
    initial?.images.map((i) => ({
      mediaAssetId: i.mediaAssetId,
      url: i.url,
      role: i.role,
      altText: i.altText,
      focalPoint: i.focalPoint,
    })) || []
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [replaceIndex, setReplaceIndex] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const addSmartVariant = () => {
    const used = new Set(variants.map((v) => v.size.trim().toUpperCase()));
    const nextSize = SIZE_ORDER.find((sz) => !used.has(sz)) || 'CUSTOM';
    setVariants((prev) => [
      ...prev,
      {
        id: `new-${Date.now()}`,
        productId: '',
        size: nextSize,
        color: null,
        sku: `${sku || 'ETH'}-${nextSize}`,
        stock: 5,
        reservedStock: 0,
        soldCount: 0,
        lowStockThreshold: 5,
        isActive: true,
      },
    ]);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        name,
        slug,
        sku,
        categoryId: categoryId || null,
        pricePaisa: pkrToPaisa(pricePkr),
        salePricePaisa: salePkr.trim() ? pkrToPaisa(Number(salePkr)) : null,
        costPaisa: costPkr.trim() ? pkrToPaisa(Number(costPkr)) : null,
        status,
        isFeatured,
        description,
        tags: tagsText.split(',').map((t) => t.trim()).filter(Boolean),
        specs: specsText.split('\n').map((s) => s.trim()).filter(Boolean),
        seoTitle,
        seoDescription,
        variants: variants.map((v) => ({
          id: v.id.startsWith('new-') ? undefined : v.id,
          size: v.size,
          color: v.color || null,
          sku: v.sku,
          stock: v.stock,
          lowStockThreshold: v.lowStockThreshold,
          isActive: v.isActive,
        })),
        images: images.map((im) => ({
          mediaAssetId: im.mediaAssetId,
          role: im.role,
          altText: im.altText,
          focalPoint: im.focalPoint,
        })),
      };

      if (initial) {
        await adminFetch(`/admin/products/${initial.id}`, { method: 'PUT', body: JSON.stringify(payload) });
      } else {
        await adminFetch('/admin/products', { method: 'POST', body: JSON.stringify(payload) });
      }
      await onSaved();
    } catch (err) {
      setError(getApiError(err).message || 'Unable to save product.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="border border-[#52525B] bg-[#0B0B0D] p-4 sm:p-6 space-y-5">
      <div className="flex flex-wrap justify-between items-center gap-2 border-b border-[#27272A] pb-3">
        <h2 className="text-base font-semibold text-white">
          {initial ? `Edit Product: ${initial.name}` : 'Create New Product'}
        </h2>
        <button type="button" onClick={onCancel} className="text-xs text-[#A1A1AA] hover:text-white cursor-pointer">
          Close
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div>
          <label className="block text-xs text-[#A1A1AA] mb-1">Product Name *</label>
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full h-10 px-3 bg-[#050505] border border-[#27272A] text-sm text-white"
          />
        </div>
        <div>
          <label className="block text-xs text-[#A1A1AA] mb-1">Slug</label>
          <input
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            placeholder="auto-generated-from-name"
            className="w-full h-10 px-3 bg-[#050505] border border-[#27272A] text-sm text-white"
          />
        </div>
        <div>
          <label className="block text-xs text-[#A1A1AA] mb-1">Base SKU *</label>
          <input
            required
            value={sku}
            onChange={(e) => setSku(e.target.value)}
            className="w-full h-10 px-3 bg-[#050505] border border-[#27272A] text-sm text-white"
          />
        </div>
        <div>
          <label className="block text-xs text-[#A1A1AA] mb-1">Category</label>
          <select
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            className="w-full h-10 px-3 bg-[#050505] border border-[#27272A] text-sm text-white"
          >
            <option value="">Uncategorized</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.isActive ? '' : ' (Hidden)'}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div>
          <label className="block text-xs text-[#A1A1AA] mb-1">Price (PKR) *</label>
          <input
            type="number"
            required
            min={0}
            value={pricePkr}
            onChange={(e) => setPricePkr(Number(e.target.value))}
            className="w-full h-10 px-3 bg-[#050505] border border-[#27272A] text-sm text-white"
          />
        </div>
        <div>
          <label className="block text-xs text-[#A1A1AA] mb-1">Sale Price (PKR optional)</label>
          <input
            type="number"
            min={0}
            value={salePkr}
            onChange={(e) => setSalePkr(e.target.value)}
            className="w-full h-10 px-3 bg-[#050505] border border-[#27272A] text-sm text-white"
          />
        </div>
        <div>
          <label className="block text-xs text-[#A1A1AA] mb-1">Internal Cost (PKR optional)</label>
          <input
            type="number"
            min={0}
            value={costPkr}
            onChange={(e) => setCostPkr(e.target.value)}
            className="w-full h-10 px-3 bg-[#050505] border border-[#27272A] text-sm text-white"
          />
        </div>
        <div>
          <label className="block text-xs text-[#A1A1AA] mb-1">Status</label>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as 'draft' | 'published' | 'archived')}
            className="w-full h-10 px-3 bg-[#050505] border border-[#27272A] text-sm text-white"
          >
            <option value="published">Published</option>
            <option value="draft">Draft</option>
            <option value="archived">Archived</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs text-[#A1A1AA] mb-1">Description</label>
          <textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full p-3 bg-[#050505] border border-[#27272A] text-sm text-white"
          />
        </div>
        <div>
          <label className="block text-xs text-[#A1A1AA] mb-1">Specs (1 per line)</label>
          <textarea
            rows={3}
            value={specsText}
            onChange={(e) => setSpecsText(e.target.value)}
            className="w-full p-3 bg-[#050505] border border-[#27272A] text-sm text-white"
          />
        </div>
      </div>

      {/* Product Images Ordering + Replace + Metadata */}
      <div className="space-y-3 border-t border-[#27272A] pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-white">Product Shots (Ordered Front → Back → Detail)</span>
          <button
            type="button"
            onClick={() => {
              setReplaceIndex(null);
              setPickerOpen(true);
            }}
            className="px-3 py-1.5 border border-[#52525B] text-xs text-white hover:border-white cursor-pointer"
          >
            + Add Image from Media Library
          </button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {images.map((img, idx) => (
            <div key={`${img.mediaAssetId}-${idx}`} className="border border-[#27272A] p-3 flex flex-col sm:flex-row gap-3 bg-[#111114]">
              <img
                src={resolveAdminMediaUrl(img.url)}
                alt={img.altText || ''}
                className="w-16 h-16 object-cover border border-[#27272A] shrink-0"
              />
              <div className="flex-1 min-w-0 space-y-1.5 text-[11px]">
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={img.role}
                    onChange={(e) =>
                      setImages((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, role: e.target.value as typeof img.role } : item))
                      )
                    }
                    className="h-7 px-1.5 bg-[#050505] border border-[#27272A] text-white"
                  >
                    <option value="front">front</option>
                    <option value="back">back</option>
                    <option value="detail">detail</option>
                    <option value="gallery">gallery</option>
                  </select>
                  <select
                    value={img.focalPoint || 'center center'}
                    onChange={(e) =>
                      setImages((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, focalPoint: e.target.value } : item))
                      )
                    }
                    className="h-7 px-1.5 bg-[#050505] border border-[#27272A] text-white"
                  >
                    <option value="center center">Center</option>
                    <option value="center top">Top</option>
                    <option value="center bottom">Bottom</option>
                    <option value="left center">Left</option>
                    <option value="right center">Right</option>
                  </select>
                </div>
                <input
                  type="text"
                  placeholder="Alt text"
                  value={img.altText}
                  onChange={(e) =>
                    setImages((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, altText: e.target.value } : item))
                    )
                  }
                  className="w-full h-7 px-2 bg-[#050505] border border-[#27272A] text-white"
                />
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setReplaceIndex(idx);
                      setPickerOpen(true);
                    }}
                    className="px-2 py-1 border border-[#3F3F46] text-[#D4D4D8] hover:text-white cursor-pointer"
                  >
                    Replace
                  </button>
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() =>
                      setImages((prev) => {
                        const copy = [...prev];
                        [copy[idx - 1], copy[idx]] = [copy[idx], copy[idx - 1]];
                        return copy;
                      })
                    }
                    className="p-1 border border-[#27272A] text-[#A1A1AA] disabled:opacity-30 cursor-pointer"
                    title="Move up"
                  >
                    <ArrowUp className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === images.length - 1}
                    onClick={() =>
                      setImages((prev) => {
                        const copy = [...prev];
                        [copy[idx + 1], copy[idx]] = [copy[idx], copy[idx + 1]];
                        return copy;
                      })
                    }
                    className="p-1 border border-[#27272A] text-[#A1A1AA] disabled:opacity-30 cursor-pointer"
                    title="Move down"
                  >
                    <ArrowDown className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onRequestConfirm({
                        title: 'Remove Image from Product?',
                        description:
                          'This detaches the photo from this product when you save. The underlying media file remains in 7. Media Library.',
                        confirmLabel: 'Remove Image',
                        tone: 'warning',
                        onConfirm: async () => {
                          setImages((prev) => prev.filter((_, i) => i !== idx));
                          // caller closes modal via separate helper — handled below
                        },
                      })
                    }
                    className="p-1 border border-[#27272A] text-[#FCA5A5] cursor-pointer ml-auto"
                    title="Remove image"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Variants */}
      <div className="space-y-2 border-t border-[#27272A] pt-4">
        <div className="flex flex-wrap justify-between items-center gap-2">
          <span className="text-xs font-semibold text-white">Size &amp; Custom Variants</span>
          <button
            type="button"
            onClick={addSmartVariant}
            className="text-xs text-[#D4D4D8] hover:text-white underline cursor-pointer"
          >
            + Add Variant
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {variants.map((v, i) => (
            <div key={v.id} className={`border p-3 space-y-2 bg-[#111114] text-xs ${v.isActive ? 'border-[#27272A]' : 'border-[#3F3F46] opacity-70'}`}>
              <div className="flex gap-2">
                <input
                  value={v.size}
                  onChange={(e) =>
                    setVariants((prev) => prev.map((x, idx) => (idx === i ? { ...x, size: e.target.value } : x)))
                  }
                  placeholder="Size"
                  className="w-16 h-8 px-2 bg-[#050505] border border-[#27272A] text-white"
                />
                <input
                  value={v.sku}
                  onChange={(e) =>
                    setVariants((prev) => prev.map((x, idx) => (idx === i ? { ...x, sku: e.target.value } : x)))
                  }
                  placeholder="Variant SKU"
                  className="flex-1 min-w-0 h-8 px-2 bg-[#050505] border border-[#27272A] text-white"
                />
                <button
                  type="button"
                  onClick={() =>
                    onRequestConfirm({
                      title: `Remove Variant "${v.size}"?`,
                      description:
                        'New unsaved variants are removed immediately. Existing variants are deactivated on save so past order references stay intact.',
                      confirmLabel: 'Remove Variant',
                      tone: 'warning',
                      onConfirm: async () => {
                        setVariants((prev) => prev.filter((_, idx) => idx !== i));
                      },
                    })
                  }
                  className="px-1.5 h-8 border border-[#27272A] text-[#FCA5A5] hover:border-[#EF4444] cursor-pointer"
                  title="Remove variant"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              <input
                value={v.color || ''}
                onChange={(e) =>
                  setVariants((prev) =>
                    prev.map((x, idx) => (idx === i ? { ...x, color: e.target.value || null } : x))
                  )
                }
                placeholder="Color (optional)"
                className="w-full h-7 px-2 bg-[#050505] border border-[#27272A] text-[11px] text-white"
              />
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] text-[#A1A1AA] mb-0.5">Stock</label>
                  <input
                    type="number"
                    min={0}
                    value={v.stock}
                    onChange={(e) =>
                      setVariants((prev) =>
                        prev.map((x, idx) => (idx === i ? { ...x, stock: Math.max(0, Number(e.target.value)) } : x))
                      )
                    }
                    className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-white text-right"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-[#A1A1AA] mb-0.5">Low Alert</label>
                  <input
                    type="number"
                    min={0}
                    value={v.lowStockThreshold}
                    onChange={(e) =>
                      setVariants((prev) =>
                        prev.map((x, idx) =>
                          idx === i ? { ...x, lowStockThreshold: Math.max(0, Number(e.target.value)) } : x
                        )
                      )
                    }
                    className="w-full h-8 px-2 bg-[#050505] border border-[#27272A] text-white text-right"
                  />
                </div>
              </div>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-[#D4D4D8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={v.isActive}
                  onChange={(e) =>
                    setVariants((prev) => prev.map((x, idx) => (idx === i ? { ...x, isActive: e.target.checked } : x)))
                  }
                />
                Active (Available)
              </label>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-[#27272A] pt-4 text-xs">
        <input
          value={tagsText}
          onChange={(e) => setTagsText(e.target.value)}
          placeholder="Tags (comma separated)"
          className="h-9 px-3 bg-[#050505] border border-[#27272A] text-white"
        />
        <input
          value={seoTitle}
          onChange={(e) => setSeoTitle(e.target.value)}
          placeholder="SEO Title"
          className="h-9 px-3 bg-[#050505] border border-[#27272A] text-white"
        />
        <input
          value={seoDescription}
          onChange={(e) => setSeoDescription(e.target.value)}
          placeholder="SEO Description"
          className="h-9 px-3 bg-[#050505] border border-[#27272A] text-white"
        />
      </div>

      <label className="inline-flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
        <input type="checkbox" checked={isFeatured} onChange={(e) => setIsFeatured(e.target.checked)} />
        <span>Mark as Featured Product Flag</span>
      </label>

      {error && <div className="border border-[#EF4444]/50 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">{error}</div>}

      <div className="flex flex-wrap justify-end gap-3">
        <button type="button" onClick={onCancel} className="px-4 py-2 border border-[#3F3F46] text-xs cursor-pointer text-white">
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="px-6 py-2 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase cursor-pointer hover:bg-white disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save Product'}
        </button>
      </div>

      <MediaPickerModal
        open={pickerOpen}
        title={replaceIndex !== null ? 'Replace Product Image' : 'Add Product Image'}
        selectedId={replaceIndex !== null ? images[replaceIndex]?.mediaAssetId : null}
        onClose={() => {
          setPickerOpen(false);
          setReplaceIndex(null);
        }}
        onSelect={(asset: AdminMediaRow) => {
          if (replaceIndex !== null) {
            setImages((prev) =>
              prev.map((item, idx) =>
                idx === replaceIndex
                  ? {
                      ...item,
                      mediaAssetId: asset.id,
                      url: asset.url,
                      altText: item.altText || asset.alt_text || name,
                      focalPoint: asset.focal_point || item.focalPoint || 'center center',
                    }
                  : item
              )
            );
          } else {
            setImages((prev) => [
              ...prev,
              {
                mediaAssetId: asset.id,
                url: asset.url,
                role: prev.length === 0 ? 'front' : prev.length === 1 ? 'back' : 'detail',
                altText: asset.alt_text || name,
                focalPoint: asset.focal_point || 'center center',
              },
            ]);
          }
          setReplaceIndex(null);
        }}
      />
    </form>
  );
}
