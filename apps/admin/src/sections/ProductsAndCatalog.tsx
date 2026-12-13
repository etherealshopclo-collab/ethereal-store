import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, Download, Plus, Star, Trash2, Upload } from 'lucide-react';
import { formatPKR, paisaToPkr, pkrToPaisa, type Category, type Product } from '@ethereal/shared';
import { adminFetch, API_BASE, getMemorySessionToken, resolveAdminMediaUrl } from '../api';
import { MediaPickerModal, type AdminMediaRow } from '../components/MediaPickerModal';

export function ProductsAndCatalog({ mode }: { mode: 'products' | 'categories' | 'inventory' }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [editing, setEditing] = useState<Product | null>(null);
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // Categories state
  const [catEnabled, setCatEnabled] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [newCatName, setNewCatName] = useState('');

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
  const [adjustTarget, setAdjustTarget] = useState<string>('');
  const [adjustDelta, setAdjustDelta] = useState<number>(0);
  const [adjustReason, setAdjustReason] = useState<string>('');

  // Reviews modal/tab
  const [reviewText, setReviewText] = useState('');
  const [reviewerName, setReviewerName] = useState('');
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewProductId, setReviewProductId] = useState('');

  // CSV import preview
  const [csvPreview, setCsvPreview] = useState<
    Array<{
      rowIndex: number;
      name: string;
      sku: string;
      slug: string;
      pricePkr: number;
      status: 'draft' | 'published';
      valid: boolean;
      errors: string[];
    }>
  >([]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const pRes = await adminFetch<{ products: Product[] }>('/admin/products');
      setProducts(pRes.products);
      if (pRes.products[0] && !reviewProductId) {
        setReviewProductId(pRes.products[0].id);
      }
      if (mode === 'categories') {
        const cRes = await adminFetch<{ enabled: boolean; categories: Category[] }>('/admin/categories');
        setCatEnabled(cRes.enabled);
        setCategories(cRes.categories);
      }
      if (mode === 'inventory') {
        const iRes = await adminFetch<{ variants: typeof variants; movements: typeof movements }>('/admin/inventory');
        setVariants(iRes.variants);
        setMovements(iRes.movements);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to load catalogue data.');
    } finally {
      setLoading(false);
    }
  }, [mode, reviewProductId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleExportCsv = async () => {
    setErr(null);
    try {
      const token = getMemorySessionToken();
      const res = await fetch(`${API_BASE}/admin/products/export`, {
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        throw new Error(`Export failed (${res.status})`);
      }
      const text = await res.text();
      const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'ethereal-products.csv';
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Unable to export CSV.');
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
        setErr('CSV must contain header row (sku,name,slug,price_pkr,status) and at least 1 product row.');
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
      const res = await adminFetch<{ preview: typeof csvPreview }>('/admin/products/import-preview', {
        method: 'POST',
        body: JSON.stringify({ rows }),
      });
      setCsvPreview(res.preview);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Unable to preview CSV file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleCommitCsv = async () => {
    const validRows = csvPreview.filter((r) => r.valid);
    if (validRows.length === 0) return;
    try {
      const res = await adminFetch<{ importedCount: number }>('/admin/products/import-commit', {
        method: 'POST',
        body: JSON.stringify({ rows: validRows }),
      });
      setMsg(`Imported ${res.importedCount} valid product(s).`);
      setCsvPreview([]);
      await loadAll();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Import failed');
    }
  };

  const handleAdjustInventory = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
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
      setErr(e2 instanceof Error ? e2.message : 'Failed to adjust inventory');
    }
  };

  const handleAddReview = async (e: FormEvent) => {
    e.preventDefault();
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
      setErr(e2 instanceof Error ? e2.message : 'Unable to save review');
    }
  };

  if (mode === 'categories') {
    return (
      <div className="space-y-6">
        <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
          Categories &amp; Collections
        </h1>
        {!catEnabled ? (
          <div className="border border-[#27272A] bg-[#0B0B0D] p-6 space-y-2 text-xs text-[#A1A1AA]">
            <p className="text-white font-semibold">Categories Module Currently Disabled</p>
            <p>
              Categories are disabled by default to match ETHEREAL&apos;s clean initial storefront. Enable{' '}
              <code>categoriesEnabled</code> in Feature Management whenever you want to organize collections. Existing stored categories are safely preserved.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex gap-2">
              <input
                type="text"
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                placeholder="New category name"
                className="h-10 px-3 bg-[#050505] border border-[#27272A] text-sm text-white"
              />
              <button
                type="button"
                onClick={async () => {
                  await adminFetch('/admin/categories', {
                    method: 'POST',
                    body: JSON.stringify({ name: newCatName }),
                  });
                  setNewCatName('');
                  await loadAll();
                }}
                className="h-10 px-4 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase cursor-pointer"
              >
                Add Category
              </button>
            </div>
            <ul className="border border-[#27272A] divide-y divide-[#27272A] bg-[#0B0B0D]">
              {categories.map((c) => (
                <li key={c.id} className="p-3 text-sm text-white flex justify-between">
                  <span>{c.name}</span>
                  <span className="text-xs text-[#71717A]">{c.slug}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  }

  if (mode === 'inventory') {
    return (
      <div className="space-y-6">
        <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
          Variant Inventory &amp; Stock Movements
        </h1>
        {msg && <p className="text-xs text-[#22C55E]">{msg}</p>}
        {err && <p className="text-xs text-[#FCA5A5]">{err}</p>}

        <form onSubmit={handleAdjustInventory} className="border border-[#27272A] bg-[#0B0B0D] p-5 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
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
          <button type="submit" className="h-10 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase cursor-pointer">
            Apply Adjustment
          </button>
        </form>

        <div className="border border-[#27272A] bg-[#0B0B0D] p-5 overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="border-b border-[#27272A] text-[#A1A1AA] text-left">
              <tr>
                <th className="py-2">Product</th>
                <th className="py-2">Size</th>
                <th className="py-2">SKU</th>
                <th className="py-2 text-right">Available</th>
                <th className="py-2 text-right">Sold</th>
                <th className="py-2 text-right">Threshold</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#27272A]">
              {variants.map((v) => (
                <tr key={v.id}>
                  <td className="py-2 text-white">{v.product_name}</td>
                  <td className="py-2">{v.size}</td>
                  <td className="py-2 text-[#A1A1AA]">{v.sku}</td>
                  <td className={`py-2 text-right tabular-nums ${v.stock <= v.low_stock_threshold ? 'text-[#EAB308]' : 'text-white'}`}>
                    {v.stock}
                  </td>
                  <td className="py-2 text-right tabular-nums text-[#A1A1AA]">{v.sold_count}</td>
                  <td className="py-2 text-right tabular-nums text-[#71717A]">{v.low_stock_threshold}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-3">
          <h2 className="text-sm font-semibold text-white">Recent Stock Movements</h2>
          <div className="space-y-1.5 max-h-60 overflow-y-auto text-xs">
            {movements.map((m) => (
              <div key={m.id} className="flex justify-between border-b border-[#18181B] py-1.5">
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
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
            Products Catalogue
          </h1>
          <p className="text-xs text-[#A1A1AA]">
            Manage pieces, sizes/SKUs, Cloudinary photo ordering, CSV import/export, and verified reviews.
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

      {msg && <p className="text-xs text-[#22C55E]">{msg}</p>}
      {err && <p className="text-xs text-[#FCA5A5]">{err}</p>}

      {csvPreview.length > 0 && (
        <div className="border border-[#3B82F6] bg-[#0B0B0D] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-white">CSV Validation Preview ({csvPreview.length} rows)</h2>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setCsvPreview([])}
                className="px-3 py-1 border border-[#3F3F46] text-xs cursor-pointer"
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
              <div key={r.rowIndex} className="py-1.5 flex justify-between gap-4">
                <span className="text-white">
                  Row {r.rowIndex}: {r.name} ({r.sku}) — Rs. {r.pricePkr}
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
          onCancel={() => {
            setCreating(false);
            setEditing(null);
          }}
          onSaved={async () => {
            setCreating(false);
            setEditing(null);
            setMsg('Product saved to D1.');
            await loadAll();
          }}
        />
      )}

      <div className="border border-[#27272A] bg-[#0B0B0D] overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="border-b border-[#27272A] text-[#A1A1AA] text-left">
            <tr>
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
                <td colSpan={6} className="p-6 text-center text-[#A1A1AA]">
                  Loading products...
                </td>
              </tr>
            ) : (
              products.map((p) => {
                const totalStock = p.variants.reduce((s, v) => s + (v.isActive ? v.stock : 0), 0);
                return (
                  <tr key={p.id} className="hover:bg-[#141417]">
                    <td className="p-3 flex items-center gap-3">
                      <div className="w-10 h-10 bg-[#18181C] border border-[#27272A] overflow-hidden shrink-0">
                        {p.images[0]?.url && (
                          <img src={resolveAdminMediaUrl(p.images[0].url)} alt="" className="w-full h-full object-cover" />
                        )}
                      </div>
                      <div>
                        <p className="text-white font-medium">{p.name}</p>
                        <p className="text-[11px] text-[#71717A]">/{p.slug}</p>
                      </div>
                    </td>
                    <td className="p-3 text-[#A1A1AA]">{p.sku}</td>
                    <td className="p-3 text-white tabular-nums">{formatPKR(p.pricePaisa)}</td>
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
                    <td className="p-3 text-right space-x-2">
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
                      {p.status !== 'archived' && (
                        <button
                          type="button"
                          onClick={async () => {
                            await adminFetch(`/admin/products/${p.id}`, { method: 'DELETE' });
                            setMsg(`Archived ${p.name}`);
                            await loadAll();
                          }}
                          className="px-2.5 py-1 border border-[#3F3F46] text-[#A1A1AA] hover:text-[#FCA5A5] cursor-pointer"
                        >
                          Archive
                        </button>
                      )}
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
        <div className="flex items-center gap-2">
          <Star className="w-4 h-4 text-[#EAB308]" />
          <h2 className="text-sm font-semibold text-white">Add Verified Customer Review (Owner-Approved Only)</h2>
        </div>
        <p className="text-xs text-[#71717A]">
          Customers never publish reviews directly. After verifying genuine feedback manually, attach it to a product below.
        </p>
        <form onSubmit={handleAddReview} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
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
          <button type="submit" className="h-10 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase cursor-pointer">
            Publish Review
          </button>
          <input
            type="text"
            required
            placeholder="Authentic customer review quote..."
            value={reviewText}
            onChange={(e) => setReviewText(e.target.value)}
            className="sm:col-span-4 h-10 px-3 bg-[#050505] border border-[#27272A] text-xs text-white"
          />
        </form>
      </div>
    </div>
  );
}

function ProductEditorForm({
  initial,
  onCancel,
  onSaved,
}: {
  initial: Product | null;
  onCancel: () => void;
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState(initial?.name || '');
  const [slug, setSlug] = useState(initial?.slug || '');
  const [sku, setSku] = useState(initial?.sku || '');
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
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        name,
        slug,
        sku,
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
          color: v.color,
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
      setError(err instanceof Error ? err.message : 'Unable to save product.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="border border-[#52525B] bg-[#0B0B0D] p-6 space-y-5">
      <div className="flex justify-between items-center border-b border-[#27272A] pb-3">
        <h2 className="text-base font-semibold text-white">
          {initial ? `Edit Product: ${initial.name}` : 'Create New Product'}
        </h2>
        <button type="button" onClick={onCancel} className="text-xs text-[#A1A1AA] hover:text-white cursor-pointer">
          Close
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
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
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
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

      {/* Product Images Ordering + Cloudinary Media Picker */}
      <div className="space-y-2 border-t border-[#27272A] pt-4">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-white">Product Shots (Ordered Front → Back → Detail)</span>
          <button
            type="button"
            onClick={() => setPickerOpen(true)}
            className="px-3 py-1.5 border border-[#52525B] text-xs text-white hover:border-white cursor-pointer"
          >
            + Add Image from Media Library
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {images.map((img, idx) => (
            <div key={`${img.mediaAssetId}-${idx}`} className="border border-[#27272A] p-2.5 flex gap-3 items-center bg-[#111114]">
              <img src={resolveAdminMediaUrl(img.url)} alt="" className="w-14 h-14 object-cover border border-[#27272A]" />
              <div className="flex-1 min-w-0 space-y-1">
                <select
                  value={img.role}
                  onChange={(e) =>
                    setImages((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, role: e.target.value as typeof img.role } : item))
                    )
                  }
                  className="w-full h-7 px-1.5 bg-[#050505] border border-[#27272A] text-[11px] text-white"
                >
                  <option value="front">front</option>
                  <option value="back">back</option>
                  <option value="detail">detail</option>
                  <option value="gallery">gallery</option>
                </select>
                <div className="flex gap-1">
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
                  >
                    <ArrowDown className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setImages((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-1 border border-[#27272A] text-[#FCA5A5] cursor-pointer ml-auto"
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
        <div className="flex justify-between items-center">
          <span className="text-xs font-semibold text-white">Size &amp; Custom Variants</span>
          <button
            type="button"
            onClick={() =>
              setVariants((prev) => [
                ...prev,
                {
                  id: `new-${Date.now()}`,
                  productId: '',
                  size: 'XXL',
                  color: null,
                  sku: `${sku || 'ETH'}-XXL`,
                  stock: 5,
                  reservedStock: 0,
                  soldCount: 0,
                  lowStockThreshold: 5,
                  isActive: true,
                },
              ])
            }
            className="text-xs text-[#D4D4D8] hover:text-white underline cursor-pointer"
          >
            + Add Variant
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {variants.map((v, i) => (
            <div key={v.id} className="border border-[#27272A] p-3 space-y-2 bg-[#111114] text-xs">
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
                  className="flex-1 h-8 px-2 bg-[#050505] border border-[#27272A] text-white"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <label className="text-[#A1A1AA]">Stock</label>
                <input
                  type="number"
                  min={0}
                  value={v.stock}
                  onChange={(e) =>
                    setVariants((prev) =>
                      prev.map((x, idx) => (idx === i ? { ...x, stock: Math.max(0, Number(e.target.value)) } : x))
                    )
                  }
                  className="w-20 h-8 px-2 bg-[#050505] border border-[#27272A] text-white text-right"
                />
              </div>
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

      {error && <p className="text-xs text-[#FCA5A5]">{error}</p>}

      <div className="flex justify-end gap-3">
        <button type="button" onClick={onCancel} className="px-4 py-2 border border-[#3F3F46] text-xs cursor-pointer">
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="px-6 py-2 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase cursor-pointer"
        >
          {saving ? 'Saving...' : 'Save Product'}
        </button>
      </div>

      <MediaPickerModal
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onSelect={(asset: AdminMediaRow) =>
          setImages((prev) => [
            ...prev,
            {
              mediaAssetId: asset.id,
              url: asset.url,
              role: prev.length === 0 ? 'front' : prev.length === 1 ? 'back' : 'detail',
              altText: asset.alt_text || name,
              focalPoint: asset.focal_point || 'center center',
            },
          ])
        }
      />
    </form>
  );
}
