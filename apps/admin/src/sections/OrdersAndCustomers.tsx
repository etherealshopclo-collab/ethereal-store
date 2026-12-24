import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Ban, Download, FileText, Lock, MessageCircle, ShieldAlert, Trash2 } from 'lucide-react';
import {
  formatKarachiDateTime,
  formatPKR,
  type OrderFulfilmentStatus,
  type OrderRecord,
} from '@ethereal/shared';
import { adminFetch, API_BASE, getMemorySessionToken, type AdminUser } from '../api';
import { InvoiceModal } from '../components/InvoiceModal';
import { ConfirmModal } from '../components/ConfirmModal';

function escapeCsvCell(value: unknown): string {
  const s = String(value ?? '');
  return `"${s.replace(/"/g, '""')}"`;
}

export function OrdersAndCustomers({
  mode,
  user,
  onRequireReauth,
}: {
  mode: 'orders' | 'customers';
  user: AdminUser;
  onRequireReauth: (retryAction: () => Promise<void>) => void;
}) {
  const isOwner = user.role === 'Owner';

  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [ordersTotal, setOrdersTotal] = useState(0);
  const [orderPage, setOrderPage] = useState(1);
  const orderPageSize = 25;
  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);
  const [invoiceOrder, setInvoiceOrder] = useState<OrderRecord | null>(null);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [payFilter, setPayFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'total_desc' | 'total_asc'>('newest');
  const [proofBlobUrl, setProofBlobUrl] = useState<string | null>(null);
  const [proofLoadError, setProofLoadError] = useState<string | null>(null);

  // Customers state
  const [customers, setCustomers] = useState<
    Array<{
      id: string;
      phone: string;
      first_name: string;
      last_name: string;
      email: string | null;
      latest_city: string;
      latest_province: string;
      active_orders_count: number;
      total_spent_paisa: number;
    }>
  >([]);
  const [customerQ, setCustomerQ] = useState('');
  const [customerPage, setCustomerPage] = useState(1);
  const [customersTotal, setCustomersTotal] = useState(0);
  const customerPageSize = 50;
  const [retentionNotice, setRetentionNotice] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Order detail action inputs
  const [courierName, setCourierName] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const [payReason, setPayReason] = useState('');
  const [confirmBlockPhone, setConfirmBlockPhone] = useState<{ phone: string; orderNumber: string } | null>(null);
  const [blockingPhone, setBlockingPhone] = useState(false);
  const [holdType, setHoldType] = useState<'pending_payment' | 'pending_refund' | 'dispute' | 'fraud_review' | 'legal_accounting'>('dispute');
  const [holdReason, setHoldReason] = useState('');
  const [correctionDiscountPkr, setCorrectionDiscountPkr] = useState('');
  const [correctionDeliveryPkr, setCorrectionDeliveryPkr] = useState('');
  const [correctionReason, setCorrectionReason] = useState('');

  // Confirm modals
  const [confirmDeleteOrder, setConfirmDeleteOrder] = useState<OrderRecord | null>(null);
  const [confirmDeleteCustomer, setConfirmDeleteCustomer] = useState<{ id: string; label: string } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadData = useCallback(async () => {
    setError(null);
    try {
      if (mode === 'orders') {
        const qs = new URLSearchParams();
        if (q.trim()) qs.set('q', q.trim());
        if (statusFilter) qs.set('status', statusFilter);
        if (payFilter) qs.set('paymentStatus', payFilter);
        if (dateFrom) qs.set('dateFrom', dateFrom);
        if (dateTo) qs.set('dateTo', dateTo);
        qs.set('sort', sortBy);
        qs.set('page', String(orderPage));
        qs.set('pageSize', String(orderPageSize));
        const res = await adminFetch<{ orders: OrderRecord[]; total: number; page: number; pageSize: number }>(
          `/admin/orders?${qs.toString()}`
        );
        setOrders(res.orders);
        setOrdersTotal(res.total);
      } else {
        const qs = new URLSearchParams();
        if (customerQ.trim()) qs.set('q', customerQ.trim());
        qs.set('page', String(customerPage));
        qs.set('pageSize', String(customerPageSize));
        const res = await adminFetch<{
          customers: typeof customers;
          total: number;
          retentionNotice: string;
        }>(`/admin/customers?${qs.toString()}`);
        setCustomers(res.customers);
        setCustomersTotal(res.total);
        setRetentionNotice(res.retentionNotice);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load records.');
    }
  }, [mode, q, statusFilter, payFilter, dateFrom, dateTo, sortBy, orderPage, customerQ, customerPage]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setProofLoadError(null);

    if (selectedOrder) {
      setCourierName(selectedOrder.courierName || '');
      setTrackingNumber(selectedOrder.trackingNumber || '');
      setCorrectionDiscountPkr(String(Math.round(selectedOrder.discountPaisa / 100)));
      setCorrectionDeliveryPkr(String(Math.round(selectedOrder.deliveryPaisa / 100)));
      setCancelReason('');
      if (selectedOrder.paymentProofMediaId) {
        const tok = getMemorySessionToken();
        fetch(`${API_BASE}/admin/media/proof/${selectedOrder.paymentProofMediaId}`, {
          credentials: 'include',
          headers: tok ? { Authorization: `Bearer ${tok}` } : {},
        })
          .then(async (r) => {
            if (!r.ok) {
              const txt = await r.text().catch(() => '');
              throw new Error(txt || `Proof unavailable (HTTP ${r.status})`);
            }
            return r.blob();
          })
          .then((b) => {
            if (!active) return;
            createdUrl = URL.createObjectURL(b);
            setProofBlobUrl(createdUrl);
          })
          .catch((err) => {
            if (active) {
              setProofBlobUrl(null);
              setProofLoadError(err instanceof Error ? err.message : 'Failed to load payment proof from private storage.');
            }
          });
      } else {
        setProofBlobUrl(null);
      }
    } else {
      setProofBlobUrl(null);
    }

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [selectedOrder]);

  const exportOrdersCsv = () => {
    const header = [
      'Order Number',
      'Received (PKT)',
      'Customer',
      'Phone',
      'City',
      'Fulfilment',
      'Payment Method',
      'Payment Status',
      'Subtotal PKR',
      'Discount PKR',
      'Delivery PKR',
      'Total PKR',
      'Items',
    ].join(',');
    const lines = orders.map((o) =>
      [
        escapeCsvCell(o.orderNumber),
        escapeCsvCell(formatKarachiDateTime(o.receivedAt)),
        escapeCsvCell(`${o.firstName} ${o.lastName}`),
        escapeCsvCell(o.phone),
        escapeCsvCell(o.city),
        escapeCsvCell(o.fulfilmentStatus),
        escapeCsvCell(o.paymentMethod),
        escapeCsvCell(o.paymentStatus),
        Math.round(o.subtotalPaisa / 100),
        Math.round(o.discountPaisa / 100),
        Math.round(o.deliveryPaisa / 100),
        Math.round(o.totalPaisa / 100),
        escapeCsvCell(o.items.map((i) => `${i.quantity}x ${i.productName} (${i.variantSize})`).join(' | ')),
      ].join(',')
    );
    const blob = new Blob([`\uFEFF${[header, ...lines].join('\n')}`], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ethereal-orders-page${orderPage}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const deleteOrder = async (ord: OrderRecord) => {
    setDeleting(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await adminFetch<{ deleted: boolean; orderNumber: string; proofDeleted: boolean }>(
        `/admin/orders/${ord.id}`,
        { method: 'DELETE' }
      );
      setConfirmDeleteOrder(null);
      setSelectedOrder((prev) => (prev?.id === ord.id ? null : prev));
      setFeedback(
        `Order ${res.orderNumber} permanently deleted${res.proofDeleted ? ' (payment proof purged from B2)' : ''}. Aggregates updated.`
      );
      await loadData();
    } catch (e: unknown) {
      const apiErr = e as { code?: string; message?: string };
      if (apiErr.code === 'REAUTH_REQUIRED') {
        setConfirmDeleteOrder(null);
        onRequireReauth(() => deleteOrder(ord));
        return;
      }
      setError(apiErr.message || 'Unable to delete order.');
      setConfirmDeleteOrder(null);
    } finally {
      setDeleting(false);
    }
  };

  const deleteCustomer = async (target: { id: string; label: string }) => {
    setDeleting(true);
    setError(null);
    setFeedback(null);
    try {
      await adminFetch(`/admin/customers/${target.id}`, { method: 'DELETE' });
      setConfirmDeleteCustomer(null);
      setFeedback(`Customer record "${target.label}" deleted.`);
      await loadData();
    } catch (e: unknown) {
      const apiErr = e as { code?: string; message?: string };
      if (apiErr.code === 'REAUTH_REQUIRED') {
        setConfirmDeleteCustomer(null);
        onRequireReauth(() => deleteCustomer(target));
        return;
      }
      setError(apiErr.message || 'Unable to delete customer.');
      setConfirmDeleteCustomer(null);
    } finally {
      setDeleting(false);
    }
  };

  if (mode === 'customers') {
    const customerTotalPages = Math.max(1, Math.ceil(customersTotal / customerPageSize));
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
              3. Retained Customers
            </h1>
            <p className="text-xs text-[#A1A1AA]">Internal records created automatically from guest checkout.</p>
          </div>
          <input
            type="search"
            placeholder="Search name, phone, email, city..."
            value={customerQ}
            onChange={(e) => {
              setCustomerQ(e.target.value);
              setCustomerPage(1);
            }}
            className="h-9 min-w-[220px] px-3 bg-[#050505] border border-[#27272A] text-xs text-white"
          />
        </div>
        {retentionNotice && (
          <div className="border border-[#27272A] bg-[#0B0B0D] p-3.5 text-xs text-[#A1A1AA]">{retentionNotice}</div>
        )}
        {feedback && <p className="text-xs text-[#22C55E]">{feedback}</p>}
        {error && <p className="text-xs text-[#FCA5A5]">{error}</p>}
        <div className="border border-[#27272A] bg-[#0B0B0D] overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="border-b border-[#27272A] text-[#A1A1AA] text-left">
              <tr>
                <th className="p-3">Customer</th>
                <th className="p-3">Phone</th>
                <th className="p-3">Location</th>
                <th className="p-3 text-right">Retained Orders</th>
                <th className="p-3 text-right">Retained Spend</th>
                {isOwner && <th className="p-3 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#27272A]">
              {customers.length === 0 ? (
                <tr>
                  <td colSpan={isOwner ? 6 : 5} className="p-6 text-center text-[#71717A]">
                    No retained guest customer records matched.
                  </td>
                </tr>
              ) : (
                customers.map((c) => (
                  <tr key={c.id}>
                    <td className="p-3 text-white font-medium">
                      {c.first_name} {c.last_name}
                      {c.email && <div className="text-[10px] text-[#71717A] font-normal">{c.email}</div>}
                    </td>
                    <td className="p-3 tabular-nums text-[#D4D4D8] whitespace-nowrap">{c.phone}</td>
                    <td className="p-3 text-[#A1A1AA]">
                      {c.latest_city}, {c.latest_province}
                    </td>
                    <td className="p-3 text-right tabular-nums">{c.active_orders_count}</td>
                    <td className="p-3 text-right tabular-nums text-white whitespace-nowrap">{formatPKR(c.total_spent_paisa)}</td>
                    {isOwner && (
                      <td className="p-3 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmDeleteCustomer({
                              id: c.id,
                              label: `${c.first_name} ${c.last_name}`.trim() || c.phone,
                            })
                          }
                          className="px-2 py-1 border border-[#7F1D1D] text-[11px] text-[#FCA5A5] hover:bg-[#2A0E0E] inline-flex items-center gap-1 cursor-pointer"
                          title="Delete customer profile"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#A1A1AA]">
          <span>
            Showing {customers.length} of {customersTotal} customer(s)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={customerPage <= 1}
              onClick={() => setCustomerPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1 border border-[#27272A] disabled:opacity-40 cursor-pointer"
            >
              Prev
            </button>
            <span>
              Page {customerPage} / {customerTotalPages}
            </span>
            <button
              type="button"
              disabled={customerPage >= customerTotalPages}
              onClick={() => setCustomerPage((p) => Math.min(customerTotalPages, p + 1))}
              className="px-3 py-1 border border-[#27272A] disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>

        <ConfirmModal
          open={Boolean(confirmDeleteCustomer)}
          title="Delete customer profile?"
          description={
            confirmDeleteCustomer
              ? `Permanently delete guest customer "${confirmDeleteCustomer.label}"? Any retained orders remain intact but are unlinked from this profile. Requires Owner re-authentication.`
              : ''
          }
          confirmLabel="Delete Customer"
          tone="danger"
          busy={deleting}
          onCancel={() => setConfirmDeleteCustomer(null)}
          onConfirm={() => {
            if (confirmDeleteCustomer) void deleteCustomer(confirmDeleteCustomer);
          }}
        />
      </div>
    );
  }

  const orderTotalPages = Math.max(1, Math.ceil(ordersTotal / orderPageSize));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
            2. Orders &amp; Payments
          </h1>
          <p className="text-xs text-[#A1A1AA]">
            30-day automatic deletion applies strictly from order received timestamp unless an unresolved hold is active.
          </p>
        </div>

        <button
          type="button"
          onClick={exportOrdersCsv}
          disabled={orders.length === 0}
          className="px-3 py-2 border border-[#3F3F46] text-xs text-white hover:border-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
        >
          <Download className="w-3.5 h-3.5" /> Export Page CSV
        </button>
      </div>

      {/* Filters & Sorting */}
      <div className="flex flex-wrap gap-2">
        <input
          type="search"
          placeholder="Order #, phone, name..."
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOrderPage(1);
          }}
          className="h-9 flex-1 min-w-[160px] px-3 bg-[#050505] border border-[#27272A] text-xs text-white"
        />
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setOrderPage(1);
          }}
          className="h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
        >
          <option value="">All Fulfilment</option>
          {['Confirmed', 'Packed', 'Shipped', 'Delivered', 'Cancelled'].map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <select
          value={payFilter}
          onChange={(e) => {
            setPayFilter(e.target.value);
            setOrderPage(1);
          }}
          className="h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
        >
          <option value="">All Payments</option>
          {['Unpaid', 'Pending Verification', 'Verified', 'Rejected', 'Refunded'].map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <input
          type="date"
          aria-label="Orders from date"
          value={dateFrom}
          onChange={(e) => {
            setDateFrom(e.target.value);
            setOrderPage(1);
          }}
          className="h-9 px-2 bg-[#050505] border border-[#27272A] text-xs text-white [color-scheme:dark]"
        />
        <input
          type="date"
          aria-label="Orders to date"
          value={dateTo}
          onChange={(e) => {
            setDateTo(e.target.value);
            setOrderPage(1);
          }}
          className="h-9 px-2 bg-[#050505] border border-[#27272A] text-xs text-white [color-scheme:dark]"
        />
        <select
          value={sortBy}
          onChange={(e) => {
            setSortBy(e.target.value as typeof sortBy);
            setOrderPage(1);
          }}
          className="h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
        >
          <option value="newest">Newest First</option>
          <option value="oldest">Oldest First</option>
          <option value="total_desc">Highest Total</option>
          <option value="total_asc">Lowest Total</option>
        </select>
      </div>

      {feedback && <div className="border border-[#14532D] bg-[#052E16]/40 p-3 text-xs text-[#86EFAC]">{feedback}</div>}
      {error && <div className="border border-[#7F1D1D] bg-[#450A0A]/40 p-3 text-xs text-[#FCA5A5]">{error}</div>}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-7 space-y-3">
          <div className="border border-[#27272A] bg-[#0B0B0D] overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-b border-[#27272A] text-[#A1A1AA] text-left">
                <tr>
                  <th className="p-3">Order</th>
                  <th className="p-3">Customer</th>
                  <th className="p-3">Fulfilment</th>
                  <th className="p-3">Payment</th>
                  <th className="p-3 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#27272A]">
                {orders.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="p-6 text-center text-[#71717A]">
                      No retained orders matched.
                    </td>
                  </tr>
                ) : (
                  orders.map((ord) => {
                    const hasOpenHold = ord.holds.some((h) => !h.resolvedAt);
                    return (
                      <tr
                        key={ord.id}
                        onClick={() => setSelectedOrder(ord)}
                        className={`cursor-pointer hover:bg-[#141417] ${
                          selectedOrder?.id === ord.id ? 'bg-[#18181C]' : ''
                        }`}
                      >
                        <td className="p-3">
                          <div className="font-semibold text-white tabular-nums">{ord.orderNumber}</div>
                          <div className="text-[10px] text-[#71717A] whitespace-nowrap">{formatKarachiDateTime(ord.receivedAt)}</div>
                          {(ord.duplicateWarning || hasOpenHold) && (
                            <div className="flex flex-wrap gap-1 mt-1">
                              {ord.duplicateWarning && (
                                <span className="px-1.5 py-0.5 text-[9px] bg-[#EAB308]/20 text-[#FDE047] border border-[#EAB308]/40">
                                  DUP CHECK
                                </span>
                              )}
                              {hasOpenHold && (
                                <span className="px-1.5 py-0.5 text-[9px] bg-[#3B82F6]/20 text-[#93C5FD] border border-[#3B82F6]/40">
                                  HELD
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="p-3">
                          <div className="text-white">
                            {ord.firstName} {ord.lastName}
                          </div>
                          <div className="text-[11px] text-[#71717A]">{ord.city}</div>
                        </td>
                        <td className="p-3 text-[#D4D4D8]">{ord.fulfilmentStatus}</td>
                        <td className="p-3">
                          <span
                            className={`px-2 py-0.5 border text-[10px] whitespace-nowrap ${
                              ord.paymentStatus === 'Verified'
                                ? 'border-[#22C55E]/50 text-[#22C55E]'
                                : ord.paymentStatus === 'Pending Verification'
                                  ? 'border-[#EAB308]/50 text-[#EAB308]'
                                  : 'border-[#3F3F46] text-[#A1A1AA]'
                            }`}
                          >
                            {ord.paymentMethod}: {ord.paymentStatus}
                          </span>
                        </td>
                        <td className="p-3 text-right tabular-nums text-white whitespace-nowrap">{formatPKR(ord.totalPaisa)}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#A1A1AA]">
            <span>
              Showing {orders.length} of {ordersTotal} order(s)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={orderPage <= 1}
                onClick={() => setOrderPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 border border-[#27272A] disabled:opacity-40 cursor-pointer"
              >
                Prev
              </button>
              <span>
                Page {orderPage} / {orderTotalPages}
              </span>
              <button
                type="button"
                disabled={orderPage >= orderTotalPages}
                onClick={() => setOrderPage((p) => Math.min(orderTotalPages, p + 1))}
                className="px-3 py-1 border border-[#27272A] disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        </div>

        {/* Selected Order Management Drawer */}
        <div className="xl:col-span-5 border border-[#27272A] bg-[#0B0B0D] p-4 sm:p-5 space-y-5">
          {!selectedOrder ? (
            <p className="text-xs text-[#71717A]">Select an order to view line items, manage status, verify payment, add holds, or print invoice.</p>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#27272A] pb-3">
                <div className="min-w-0">
                  <h2 className="text-lg font-semibold text-white tabular-nums">{selectedOrder.orderNumber}</h2>
                  <p className="text-[11px] text-[#A1A1AA]">
                    Received: {formatKarachiDateTime(selectedOrder.receivedAt)} · Purge Eligible:{' '}
                    {formatKarachiDateTime(selectedOrder.retentionEligibleAt)}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setInvoiceOrder(selectedOrder)}
                    className="px-3 py-1.5 border border-[#52525B] text-xs text-white inline-flex items-center gap-1.5 hover:border-white cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Invoice</span>
                  </button>
                  {isOwner && (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteOrder(selectedOrder)}
                      className="px-2.5 py-1.5 border border-[#7F1D1D] text-xs text-[#FCA5A5] hover:bg-[#2A0E0E] inline-flex items-center gap-1 cursor-pointer"
                      title="Delete order permanently"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  )}
                </div>
              </div>

              {(() => {
                const totalUnits = selectedOrder.items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
                return totalUnits >= 5 ? (
                  <div className="border border-[#EF4444]/50 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5] flex items-start gap-2">
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      High-quantity order risk: <strong>{totalUnits} total units</strong>. Confirm by phone/WhatsApp before dispatching COD.
                    </span>
                  </div>
                ) : null;
              })()}

              {selectedOrder.duplicateWarning && (
                <div className="border border-[#EAB308]/50 bg-[#EAB308]/10 p-3 text-xs text-[#FDE047] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{selectedOrder.duplicateWarning}</span>
                </div>
              )}

              <div className="text-xs space-y-1 text-[#D4D4D8]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p>
                    <strong className="text-white">
                      {selectedOrder.firstName} {selectedOrder.lastName}
                    </strong>{' '}
                    · {selectedOrder.phone}
                  </p>
                  {(isOwner || user.role === 'Admin') && (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmBlockPhone({
                          phone: selectedOrder.phone,
                          orderNumber: selectedOrder.orderNumber,
                        })
                      }
                      className="px-2 py-1 border border-[#7F1D1D] text-[11px] text-[#FCA5A5] hover:bg-[#2A0E0E] inline-flex items-center gap-1 cursor-pointer"
                      title="Block this phone number from future orders"
                    >
                      <Ban className="w-3 h-3" />
                      <span>Block Phone</span>
                    </button>
                  )}
                </div>
                <p>
                  {selectedOrder.addressLine1}
                  {selectedOrder.addressLine2 ? `, ${selectedOrder.addressLine2}` : ''} — {selectedOrder.city},{' '}
                  {selectedOrder.province}
                </p>
                {selectedOrder.orderNotes && <p className="text-[#A1A1AA]">Notes: {selectedOrder.orderNotes}</p>}
              </div>

              {/* Line Items Breakdown */}
              <div className="space-y-2 border-t border-[#27272A] pt-3">
                <p className="text-xs font-semibold text-white">Order Items ({selectedOrder.items.length})</p>
                <div className="overflow-x-auto border border-[#27272A]">
                  <table className="w-full text-[11px]">
                    <thead className="bg-[#111114] text-[#A1A1AA] text-left">
                      <tr>
                        <th className="p-2">Item</th>
                        <th className="p-2 text-center">Size</th>
                        <th className="p-2 text-right">Qty</th>
                        <th className="p-2 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#27272A]">
                      {selectedOrder.items.map((item) => (
                        <tr key={item.id}>
                          <td className="p-2 text-white">
                            {item.productName}
                            {item.variantColor ? ` · ${item.variantColor}` : ''}
                            <div className="text-[10px] text-[#71717A]">{item.sku}</div>
                          </td>
                          <td className="p-2 text-center text-[#D4D4D8]">{item.variantSize}</td>
                          <td className="p-2 text-right tabular-nums text-[#D4D4D8]">{item.quantity}</td>
                          <td className="p-2 text-right tabular-nums text-white whitespace-nowrap">
                            {formatPKR(item.lineTotalPaisa)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="text-[11px] space-y-0.5 text-right text-[#A1A1AA] tabular-nums">
                  <p>Subtotal: {formatPKR(selectedOrder.subtotalPaisa)}</p>
                  {selectedOrder.discountPaisa > 0 && (
                    <p className="text-[#86EFAC]">Discount: −{formatPKR(selectedOrder.discountPaisa)}</p>
                  )}
                  <p>Delivery: {formatPKR(selectedOrder.deliveryPaisa)}</p>
                  <p className="text-white font-semibold text-xs">Total: {formatPKR(selectedOrder.totalPaisa)}</p>
                </div>
              </div>

              {/* Fulfilment Status Controls */}
              <div className="space-y-2 border-t border-[#27272A] pt-3">
                <label className="block text-xs font-semibold text-white">Fulfilment Status</label>
                <input
                  type="text"
                  placeholder="Optional cancellation reason (used when clicking Cancelled)"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  className="w-full h-8 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
                />
                <div className="flex flex-wrap gap-1.5">
                  {(['Confirmed', 'Packed', 'Shipped', 'Delivered', 'Cancelled'] as OrderFulfilmentStatus[]).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={async () => {
                        setError(null);
                        try {
                          const res = await adminFetch<{ order: OrderRecord }>(`/admin/orders/${selectedOrder.id}/status`, {
                            method: 'PATCH',
                            body: JSON.stringify({
                              fulfilmentStatus: st,
                              ...(st === 'Cancelled' ? { reason: cancelReason.trim() || 'Cancelled by owner' } : {}),
                            }),
                          });
                          setSelectedOrder(res.order);
                          setCancelReason('');
                          setFeedback(`Order marked ${st}.`);
                          await loadData();
                        } catch (e) {
                          setError(e instanceof Error ? e.message : 'Unable to update fulfilment status.');
                        }
                      }}
                      className={`px-2.5 py-1 text-[11px] border cursor-pointer ${
                        selectedOrder.fulfilmentStatus === st
                          ? 'border-white bg-white text-black font-semibold'
                          : 'border-[#3F3F46] text-[#A1A1AA] hover:text-white'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>

                {selectedOrder.fulfilmentStatus === 'Delivered' && (
                  <a
                    href={`https://wa.me/${selectedOrder.phone.replace(/^0/, '92')}?text=${encodeURIComponent(
                      `Hi ${selectedOrder.firstName}, thank you for ordering from ETHEREAL (${selectedOrder.orderNumber})! How did the piece fit?`
                    )}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs text-[#22C55E] underline pt-1"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>WhatsApp Click-to-Chat (Manual Review Follow-up)</span>
                  </a>
                )}
              </div>

              {/* Payment Verification */}
              <div className="space-y-2 border-t border-[#27272A] pt-3">
                <p className="text-xs font-semibold text-white">
                  Payment ({selectedOrder.paymentMethod}) — {selectedOrder.paymentStatus}
                </p>
                {selectedOrder.transactionReference && (
                  <p className="text-xs text-[#D4D4D8]">Tx Ref: {selectedOrder.transactionReference}</p>
                )}
                {proofBlobUrl && (
                  <a href={proofBlobUrl} target="_blank" rel="noreferrer" className="block border border-[#27272A] max-w-[200px]">
                    <img src={proofBlobUrl} alt="Customer payment proof" className="w-full h-auto" />
                  </a>
                )}
                {selectedOrder.paymentProofMediaId && proofLoadError && (
                  <div className="border border-[#EAB308]/50 bg-[#EAB308]/10 p-2.5 text-[11px] text-[#FDE047]">
                    Payment proof could not be loaded from private B2 storage: {proofLoadError}
                  </div>
                )}
                <input
                  type="text"
                  placeholder="Reason (required if Reject/Refund)"
                  value={payReason}
                  onChange={(e) => setPayReason(e.target.value)}
                  className="w-full h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
                />
                <div className="flex flex-wrap gap-2">
                  {(['Verified', 'Rejected', 'Refunded'] as const).map((ps) => (
                    <button
                      key={ps}
                      type="button"
                      onClick={async () => {
                        setError(null);
                        try {
                          const res = await adminFetch<{ order: OrderRecord }>(
                            `/admin/orders/${selectedOrder.id}/payment-verify`,
                            {
                              method: 'POST',
                              body: JSON.stringify({ paymentStatus: ps, reason: payReason }),
                            }
                          );
                          setSelectedOrder(res.order);
                          setPayReason('');
                          setFeedback(`Payment updated to ${ps}.`);
                          await loadData();
                        } catch (e) {
                          setError(e instanceof Error ? e.message : 'Payment update failed.');
                        }
                      }}
                      className="px-3 py-1 border border-[#3F3F46] text-[11px] text-white hover:border-white cursor-pointer"
                    >
                      Mark {ps}
                    </button>
                  ))}
                </div>
              </div>

              {/* Manual Courier Tracking */}
              <div className="space-y-2 border-t border-[#27272A] pt-3">
                <p className="text-xs font-semibold text-white">Manual Courier Details</p>
                <div className="flex flex-wrap gap-2">
                  <input
                    placeholder="Courier (TCS / Leopards)"
                    value={courierName}
                    onChange={(e) => setCourierName(e.target.value)}
                    className="flex-1 min-w-[120px] h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
                  />
                  <input
                    placeholder="Tracking #"
                    value={trackingNumber}
                    onChange={(e) => setTrackingNumber(e.target.value)}
                    className="flex-1 min-w-[120px] h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      setError(null);
                      try {
                        const res = await adminFetch<{ order: OrderRecord }>(`/admin/orders/${selectedOrder.id}/courier`, {
                          method: 'PATCH',
                          body: JSON.stringify({ courierName, trackingNumber }),
                        });
                        setSelectedOrder(res.order);
                        setFeedback('Courier info saved.');
                        await loadData();
                      } catch (e) {
                        setError(e instanceof Error ? e.message : 'Unable to save courier info.');
                      }
                    }}
                    className="px-3 h-9 border border-[#52525B] text-xs text-white cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </div>

              {/* Retention Exception Holds */}
              <div className="space-y-2 border-t border-[#27272A] pt-3">
                <p className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 text-[#3B82F6]" />
                  <span>Retention Holds (Prevents 30-Day Deletion While Open)</span>
                </p>
                {selectedOrder.holds.map((h) => (
                  <div key={h.id} className="border border-[#27272A] p-2.5 text-[11px] space-y-1">
                    <div className="flex justify-between gap-2">
                      <span className="font-semibold text-white">{h.holdType}</span>
                      <span className={h.resolvedAt ? 'text-[#22C55E]' : 'text-[#EAB308]'}>
                        {h.resolvedAt ? 'Resolved' : 'ACTIVE HOLD'}
                      </span>
                    </div>
                    <p className="text-[#D4D4D8]">{h.reason}</p>
                    {!h.resolvedAt && (
                      <button
                        type="button"
                        onClick={async () => {
                          setError(null);
                          try {
                            const res = await adminFetch<{ order: OrderRecord }>(
                              `/admin/orders/${selectedOrder.id}/holds/${h.id}/resolve`,
                              { method: 'POST', body: JSON.stringify({ resolutionNotes: 'Resolved by owner' }) }
                            );
                            setSelectedOrder(res.order);
                            await loadData();
                          } catch (e) {
                            setError(e instanceof Error ? e.message : 'Unable to resolve hold.');
                          }
                        }}
                        className="underline text-[#A1A1AA] hover:text-white cursor-pointer"
                      >
                        Resolve Hold
                      </button>
                    )}
                  </div>
                ))}
                <div className="flex flex-wrap gap-2">
                  <select
                    value={holdType}
                    onChange={(e) => setHoldType(e.target.value as typeof holdType)}
                    className="h-9 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                  >
                    <option value="dispute">dispute</option>
                    <option value="pending_payment">pending_payment</option>
                    <option value="pending_refund">pending_refund</option>
                    <option value="fraud_review">fraud_review</option>
                    <option value="legal_accounting">legal_accounting</option>
                  </select>
                  <input
                    placeholder="Documented reason..."
                    value={holdReason}
                    onChange={(e) => setHoldReason(e.target.value)}
                    className="flex-1 min-w-[130px] h-9 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      if (!holdReason.trim()) return;
                      setError(null);
                      try {
                        const res = await adminFetch<{ order: OrderRecord }>(`/admin/orders/${selectedOrder.id}/holds`, {
                          method: 'POST',
                          body: JSON.stringify({ holdType, reason: holdReason }),
                        });
                        setSelectedOrder(res.order);
                        setHoldReason('');
                        await loadData();
                      } catch (e) {
                        setError(e instanceof Error ? e.message : 'Unable to place retention hold.');
                      }
                    }}
                    className="px-3 h-9 border border-[#3B82F6] text-xs text-[#93C5FD] cursor-pointer"
                  >
                    Add Hold
                  </button>
                </div>
              </div>

              {/* Audited Order Total Correction */}
              <div className="space-y-2 border-t border-[#27272A] pt-3">
                <p className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5" />
                  <span>Audited Discount / Delivery Correction</span>
                </p>
                <div className="flex flex-wrap gap-2">
                  <label className="text-[10px] text-[#A1A1AA]">
                    Discount PKR
                    <input
                      type="number"
                      min={0}
                      value={correctionDiscountPkr}
                      onChange={(e) => setCorrectionDiscountPkr(e.target.value)}
                      className="block mt-0.5 w-24 h-9 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                    />
                  </label>
                  <label className="text-[10px] text-[#A1A1AA]">
                    Delivery PKR
                    <input
                      type="number"
                      min={0}
                      value={correctionDeliveryPkr}
                      onChange={(e) => setCorrectionDeliveryPkr(e.target.value)}
                      className="block mt-0.5 w-24 h-9 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                    />
                  </label>
                  <label className="text-[10px] text-[#A1A1AA] flex-1 min-w-[140px]">
                    Audit reason *
                    <input
                      placeholder="Reason for adjustment..."
                      value={correctionReason}
                      onChange={(e) => setCorrectionReason(e.target.value)}
                      className="block mt-0.5 w-full h-9 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                    />
                  </label>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    const run = async () => {
                      const res = await adminFetch<{ order: OrderRecord }>(
                        `/admin/orders/${selectedOrder.id}/correction`,
                        {
                          method: 'POST',
                          body: JSON.stringify({
                            discountPaisa: Math.round(Number(correctionDiscountPkr || 0) * 100),
                            deliveryPaisa: Math.round(Number(correctionDeliveryPkr || 0) * 100),
                            reason: correctionReason,
                          }),
                        }
                      );
                      setSelectedOrder(res.order);
                      setCorrectionReason('');
                      setFeedback('Audited correction recorded.');
                      await loadData();
                    };
                    try {
                      setError(null);
                      await run();
                    } catch (e: unknown) {
                      if ((e as { code?: string }).code === 'REAUTH_REQUIRED') {
                        onRequireReauth(run);
                      } else {
                        setError(e instanceof Error ? e.message : 'Correction failed');
                      }
                    }
                  }}
                  className="px-4 h-9 border border-[#52525B] text-xs text-white hover:border-white cursor-pointer"
                >
                  Apply Audited Correction
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      <InvoiceModal order={invoiceOrder} onClose={() => setInvoiceOrder(null)} />

      <ConfirmModal
        open={Boolean(confirmDeleteOrder)}
        title={`Permanently delete order ${confirmDeleteOrder?.orderNumber || ''}?`}
        description="This permanently removes the order, line items, holds, and any B2 payment proof, restores variant stock if non-cancelled, and adjusts daily/product aggregates. Intended for test or duplicate orders. Requires Owner re-authentication."
        confirmLabel="Delete Order Permanently"
        tone="danger"
        busy={deleting}
        onCancel={() => setConfirmDeleteOrder(null)}
        onConfirm={() => {
          if (confirmDeleteOrder) void deleteOrder(confirmDeleteOrder);
        }}
      />

      <ConfirmModal
        open={Boolean(confirmBlockPhone)}
        title={`Block phone ${confirmBlockPhone?.phone || ''}?`}
        description={`Future orders from ${confirmBlockPhone?.phone || ''} will be rejected automatically. You can unblock it later in 17. Store Settings.`}
        confirmLabel="Block Phone Number"
        tone="danger"
        busy={blockingPhone}
        onCancel={() => setConfirmBlockPhone(null)}
        onConfirm={async () => {
          if (!confirmBlockPhone) return;
          setBlockingPhone(true);
          setError(null);
          try {
            await adminFetch('/admin/security/blocklist', {
              method: 'POST',
              body: JSON.stringify({
                kind: 'phone',
                phone: confirmBlockPhone.phone,
                reason: `Blocked from order ${confirmBlockPhone.orderNumber}`,
              }),
            });
            setFeedback(`Blocked phone ${confirmBlockPhone.phone}.`);
            setConfirmBlockPhone(null);
          } catch (e) {
            setError(e instanceof Error ? e.message : 'Failed to block phone number.');
            setConfirmBlockPhone(null);
          } finally {
            setBlockingPhone(false);
          }
        }}
      />
    </div>
  );
}

