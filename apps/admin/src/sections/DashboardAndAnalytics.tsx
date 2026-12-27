import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Calculator, RefreshCw } from 'lucide-react';
import { formatPKR, type StorageReport } from '@ethereal/shared';
import { adminFetch, type AdminUser } from '../api';
import { ConfirmModal } from '../components/ConfirmModal';

interface DashboardData {
  kpis: {
    ordersCount: number;
    unitsSold: number;
    ordersRevenuePaisa: number;
    verifiedReceiptsPaisa: number;
    estimatedCostPaisa: number;
    estimatedProfitPaisa: number;
    cancelledCount: number;
    retainedOrdersCount: number;
    retainedCustomersCount: number;
    pendingPaymentVerifications: number;
  };
  profitAssumptionNote: string;
  retentionNotice: string;
  dailySeries: Array<{
    date_karachi: string;
    orders_count: number;
    units_sold: number;
    gross_revenue_paisa: number;
    verified_receipts_paisa: number;
    estimated_cost_paisa: number;
    cancelled_count: number;
  }>;
  bestsellers: Array<{
    product_id: string;
    product_name: string;
    units_sold: number;
    gross_revenue_paisa: number;
    estimated_cost_paisa?: number;
  }>;
  lowStockAlerts: Array<{
    id: string;
    sku: string;
    size: string;
    stock: number;
    low_stock_threshold: number;
    product_name: string;
  }>;
  failedRetentionAlerts: Array<{ id: string; started_at: string; error_message: string | null }>;
  storage: StorageReport;
}

export function DashboardAndAnalytics({
  user,
  onNavigate,
}: {
  user?: AdminUser;
  onNavigate: (tab: string) => void;
}) {
  const isOwner = !user || user.role === 'Owner';
  const [subTab, setSubTab] = useState<'overview' | 'analytics'>('overview');
  const [data, setData] = useState<DashboardData | null>(null);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [confirmRecalcOpen, setConfirmRecalcOpen] = useState(false);
  const [recalculating, setRecalculating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (dateFrom) qs.set('from', dateFrom);
      if (dateTo) qs.set('to', dateTo);
      const res = await adminFetch<DashboardData>(`/admin/dashboard?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard metrics.');
    } finally {
      setLoading(false);
    }
  }, [dateFrom, dateTo]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRecalculate = async () => {
    setRecalculating(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await adminFetch<{ ok: boolean; daysRebuilt: number; productsRebuilt: number }>(
        '/admin/dashboard/recalculate',
        { method: 'POST' }
      );
      setConfirmRecalcOpen(false);
      setFeedback(
        `Analytics recalculated cleanly (${res.daysRebuilt} ${res.daysRebuilt === 1 ? 'day' : 'days'}, ${res.productsRebuilt} ${res.productsRebuilt === 1 ? 'product' : 'products'}). No orders were deleted.`
      );
      await load();
    } catch (err) {
      setConfirmRecalcOpen(false);
      setError(err instanceof Error ? err.message : 'Unable to recalculate analytics.');
    } finally {
      setRecalculating(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
            1. Dashboard &amp; Analytics
          </h1>
          <p className="text-xs text-[#A1A1AA]">
            Business dates grouped in Asia/Karachi (PKT) · Date filter applies to KPIs, daily breakdown, and bestsellers
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-[#A1A1AA]">
            <span>From</span>
            <input
              type="date"
              aria-label="From date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="h-9 min-w-[132px] px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white [color-scheme:dark]"
            />
          </label>
          <label className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-[#A1A1AA]">
            <span>To</span>
            <input
              type="date"
              aria-label="To date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="h-9 min-w-[132px] px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white [color-scheme:dark]"
            />
          </label>
          {(dateFrom || dateTo) && (
            <button
              type="button"
              onClick={() => {
                setDateFrom('');
                setDateTo('');
              }}
              className="h-9 px-3 border border-[#3F3F46] text-xs text-[#D4D4D8] cursor-pointer"
            >
              Reset
            </button>
          )}
          <button
            type="button"
            onClick={() => void load()}
            className="h-9 px-3 border border-[#3F3F46] text-xs text-white inline-flex items-center gap-1.5 hover:border-white cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
          {isOwner && (
            <button
              type="button"
              disabled={recalculating}
              onClick={() => setConfirmRecalcOpen(true)}
              className="h-9 px-3 border border-[#EAB308]/60 bg-[#EAB308]/10 text-xs text-[#FDE047] inline-flex items-center gap-1.5 hover:border-[#EAB308] hover:text-white disabled:opacity-50 cursor-pointer"
            >
              <Calculator className="w-3.5 h-3.5" />
              <span>Recalculate Analytics</span>
            </button>
          )}
        </div>
      </div>

      {/* Overview / Analytics Sub-tabs */}
      <div className="flex items-center gap-2 border-b border-[#27272A]">
        <button
          type="button"
          onClick={() => setSubTab('overview')}
          className={`px-4 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
            subTab === 'overview'
              ? 'border-white text-white'
              : 'border-transparent text-[#A1A1AA] hover:text-white'
          }`}
        >
          Overview
        </button>
        <button
          type="button"
          onClick={() => setSubTab('analytics')}
          className={`px-4 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
            subTab === 'analytics'
              ? 'border-white text-white'
              : 'border-transparent text-[#A1A1AA] hover:text-white'
          }`}
        >
          Analytics
        </button>
      </div>

      {feedback && (
        <div className="border border-[#22C55E]/60 bg-[#22C55E]/10 p-4 text-xs text-[#86EFAC]">{feedback}</div>
      )}

      {error && (
        <div className="border border-[#EF4444]/60 bg-[#EF4444]/10 p-4 text-xs text-[#FCA5A5]">{error}</div>
      )}

      {data && (
        <>
          {data.failedRetentionAlerts.length > 0 && (
            <div className="border border-[#EF4444] bg-[#EF4444]/10 p-4 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-2 text-xs text-[#FCA5A5]">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  Recent scheduled retention cleanup reported an error. Inspect Storage &amp; Retention immediately.
                </span>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('storage_retention')}
                className="px-3 py-1.5 border border-[#EF4444] text-xs text-white cursor-pointer"
              >
                Inspect Retention
              </button>
            </div>
          )}

          {data.storage.safeModeActive && (
            <div className="border border-[#EAB308] bg-[#EAB308]/10 p-4 text-xs text-[#FDE047]">
              SAFE OPERATING MODE ACTIVE: Storage usage crossed internal safety threshold. Bulk imports are paused while checkout remains protected.
            </div>
          )}

          <div className="border border-[#27272A] bg-[#0B0B0D] p-3.5 text-xs text-[#A1A1AA]">
            {data.retentionNotice}
          </div>

          {/* Primary KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-1">
              <p className="text-[11px] uppercase tracking-wider text-[#A1A1AA]">Orders Revenue (Booked)</p>
              <p className="text-2xl font-semibold text-white tabular-nums">
                {formatPKR(data.kpis.ordersRevenuePaisa)}
              </p>
              <p className="text-xs text-[#71717A]">
                {data.kpis.ordersCount} orders · {data.kpis.unitsSold} units ({data.kpis.cancelledCount} cancelled)
              </p>
            </div>

            <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-1">
              <p className="text-[11px] uppercase tracking-wider text-[#A1A1AA]">Verified Payment Receipts</p>
              <p className="text-2xl font-semibold text-[#22C55E] tabular-nums">
                {formatPKR(data.kpis.verifiedReceiptsPaisa)}
              </p>
              <p className="text-xs text-[#71717A]">
                {data.kpis.pendingPaymentVerifications} pending verification
              </p>
            </div>

            <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-1">
              <p className="text-[11px] uppercase tracking-wider text-[#A1A1AA]">Estimated Profit</p>
              <p className="text-2xl font-semibold text-white tabular-nums">
                {formatPKR(data.kpis.estimatedProfitPaisa)}
              </p>
              <p className="text-[11px] text-[#71717A]">Est. Cost: {formatPKR(data.kpis.estimatedCostPaisa)}</p>
            </div>

            <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-1">
              <p className="text-[11px] uppercase tracking-wider text-[#A1A1AA]">Active Retained Records</p>
              <p className="text-2xl font-semibold text-white tabular-nums">
                {data.kpis.retainedOrdersCount} Orders
              </p>
              <p className="text-xs text-[#71717A]">
                {data.kpis.retainedCustomersCount} guest profiles · {data.storage.pendingHoldCount} open holds
              </p>
            </div>
          </div>

          <p className="text-[11px] text-[#71717A]">{data.profitAssumptionNote}</p>

          {subTab === 'overview' ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Quick Low Stock Alerts */}
              <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-white">Low Stock Alerts</h2>
                  <button
                    type="button"
                    onClick={() => onNavigate('inventory')}
                    className="text-xs text-[#A1A1AA] hover:text-white underline cursor-pointer"
                  >
                    Open Inventory
                  </button>
                </div>
                {data.lowStockAlerts.length === 0 ? (
                  <p className="text-xs text-[#22C55E]">All active variants are above low-stock thresholds.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="border-b border-[#27272A] text-[#A1A1AA] text-left">
                        <tr>
                          <th className="py-2">Product / Size</th>
                          <th className="py-2">SKU</th>
                          <th className="py-2 text-right">Stock</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#27272A]">
                        {data.lowStockAlerts.map((a) => (
                          <tr key={a.id}>
                            <td className="py-2.5 text-white">
                              {a.product_name} ({a.size})
                            </td>
                            <td className="py-2.5 text-[#A1A1AA]">{a.sku}</td>
                            <td className="py-2.5 text-right tabular-nums text-[#EAB308] font-semibold">
                              {a.stock} / {a.low_stock_threshold}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Quick Actions & Top Sellers Preview */}
              <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-white">
                    Top Selling Pieces {dateFrom || dateTo ? '(Filtered)' : '(All-Time)'}
                  </h2>
                  <button
                    type="button"
                    onClick={() => setSubTab('analytics')}
                    className="text-xs text-[#A1A1AA] hover:text-white underline cursor-pointer"
                  >
                    Full Analytics
                  </button>
                </div>
                {data.bestsellers.length === 0 ? (
                  <p className="text-xs text-[#71717A]">No product sales recorded for this range.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="border-b border-[#27272A] text-[#A1A1AA] text-left">
                        <tr>
                          <th className="py-2">Product</th>
                          <th className="py-2 text-right">Units</th>
                          <th className="py-2 text-right">Revenue</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#27272A]">
                        {data.bestsellers.slice(0, 5).map((b) => (
                          <tr key={b.product_id}>
                            <td className="py-2.5 text-white">{b.product_name}</td>
                            <td className="py-2.5 text-right tabular-nums">{b.units_sold}</td>
                            <td className="py-2.5 text-right tabular-nums text-white">
                              {formatPKR(b.gross_revenue_paisa)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Full Bestsellers */}
              <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-4">
                <h2 className="text-sm font-semibold text-white">
                  Bestselling Pieces {dateFrom || dateTo ? `(Filtered ${dateFrom || 'start'} → ${dateTo || 'today'})` : '(All-Time Aggregate)'}
                </h2>
                {data.bestsellers.length === 0 ? (
                  <p className="text-xs text-[#71717A]">No product sales recorded for this range.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="border-b border-[#27272A] text-[#A1A1AA] text-left">
                        <tr>
                          <th className="py-2">Product</th>
                          <th className="py-2 text-right">Units</th>
                          <th className="py-2 text-right">Revenue</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#27272A]">
                        {data.bestsellers.map((b) => (
                          <tr key={b.product_id}>
                            <td className="py-2.5 text-white">{b.product_name}</td>
                            <td className="py-2.5 text-right tabular-nums">{b.units_sold}</td>
                            <td className="py-2.5 text-right tabular-nums text-white">
                              {formatPKR(b.gross_revenue_paisa)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Daily Karachi Series */}
              <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-4">
                <h2 className="text-sm font-semibold text-white">Daily Aggregate Breakdown (Asia/Karachi)</h2>
                {data.dailySeries.length === 0 ? (
                  <p className="text-xs text-[#71717A]">No daily aggregates yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="border-b border-[#27272A] text-[#A1A1AA] text-left">
                        <tr>
                          <th className="py-2">Date (PKT)</th>
                          <th className="py-2 text-right">Orders</th>
                          <th className="py-2 text-right">Units</th>
                          <th className="py-2 text-right">Booked Revenue</th>
                          <th className="py-2 text-right">Verified Receipts</th>
                          <th className="py-2 text-right">Cancelled</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#27272A]">
                        {data.dailySeries.map((day) => (
                          <tr key={day.date_karachi}>
                            <td className="py-2 text-white tabular-nums">{day.date_karachi}</td>
                            <td className="py-2 text-right tabular-nums">{day.orders_count}</td>
                            <td className="py-2 text-right tabular-nums">{day.units_sold}</td>
                            <td className="py-2 text-right tabular-nums text-white">
                              {formatPKR(day.gross_revenue_paisa)}
                            </td>
                            <td className="py-2 text-right tabular-nums text-[#22C55E]">
                              {formatPKR(day.verified_receipts_paisa)}
                            </td>
                            <td className="py-2 text-right tabular-nums text-[#A1A1AA]">{day.cancelled_count}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {loading && !data && <p className="text-xs text-[#A1A1AA]">Loading studio metrics...</p>}

      <ConfirmModal
        open={confirmRecalcOpen}
        title="Recalculate Dashboard Analytics?"
        description={
          'This re-syncs Orders Revenue, Verified Receipts, Estimated Cost/Profit, Units Sold, and Bestsellers from your current non-cancelled orders.\n\nNo orders or customer records will be deleted. Cancelled orders remain counted only under Cancelled.'
        }
        confirmLabel="Recalculate Now"
        cancelLabel="Cancel"
        tone="warning"
        busy={recalculating}
        onCancel={() => setConfirmRecalcOpen(false)}
        onConfirm={() => void handleRecalculate()}
      />
    </div>
  );
}

