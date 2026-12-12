import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, FileText, Lock, MessageCircle, ShieldAlert } from 'lucide-react';
import {
  formatKarachiDateTime,
  formatPKR,
  type OrderFulfilmentStatus,
  type OrderRecord,
} from '@ethereal/shared';
import { adminFetch, API_BASE, getMemorySessionToken } from '../api';
import { InvoiceModal } from '../components/InvoiceModal';

export function OrdersAndCustomers({
  mode,
  onRequireReauth,
}: {
  mode: 'orders' | 'customers';
  onRequireReauth: (retryAction: () => Promise<void>) => void;
}) {
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);
  const [invoiceOrder, setInvoiceOrder] = useState<OrderRecord | null>(null);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [payFilter, setPayFilter] = useState('');
  const [proofBlobUrl, setProofBlobUrl] = useState<string | null>(null);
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
  const [retentionNotice, setRetentionNotice] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Order detail action inputs
  const [courierName, setCourierName] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [payReason, setPayReason] = useState('');
  const [holdType, setHoldType] = useState<'pending_payment' | 'pending_refund' | 'dispute' | 'fraud_review' | 'legal_accounting'>('dispute');
  const [holdReason, setHoldReason] = useState('');
  const [correctionDeliveryPkr, setCorrectionDeliveryPkr] = useState('');
  const [correctionReason, setCorrectionReason] = useState('');

  const loadData = useCallback(async () => {
    setError(null);
    try {
      if (mode === 'orders') {
        const qs = new URLSearchParams();
        if (q.trim()) qs.set('q', q.trim());
        if (statusFilter) qs.set('status', statusFilter);
        if (payFilter) qs.set('paymentStatus', payFilter);
        const res = await adminFetch<{ orders: OrderRecord[] }>(`/admin/orders?${qs.toString()}`);
        setOrders(res.orders);
      } else {
        const res = await adminFetch<{ customers: typeof customers; retentionNotice: string }>('/admin/customers');
        setCustomers(res.customers);
        setRetentionNotice(res.retentionNotice);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load records.');
    }
  }, [mode, q, statusFilter, payFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;

    if (selectedOrder) {
      setCourierName(selectedOrder.courierName || '');
      setTrackingNumber(selectedOrder.trackingNumber || '');
      setCorrectionDeliveryPkr(String(Math.round(selectedOrder.deliveryPaisa / 100)));
      if (selectedOrder.paymentProofMediaId) {
        const tok = getMemorySessionToken();
        fetch(`${API_BASE}/admin/media/proof/${selectedOrder.paymentProofMediaId}`, {
          credentials: 'include',
          headers: tok ? { Authorization: `Bearer ${tok}` } : {},
        })
          .then((r) => (r.ok ? r.blob() : null))
          .then((b) => {
            if (!active) return;
            if (b) {
              createdUrl = URL.createObjectURL(b);
              setProofBlobUrl(createdUrl);
            } else {
              setProofBlobUrl(null);
            }
          })
          .catch(() => {
            if (active) setProofBlobUrl(null);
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

  if (mode === 'customers') {
    return (
      <div className="space-y-6">
        <div>
          <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
            Retained Guest Customers
          </h1>
          <p className="text-xs text-[#A1A1AA]">Internal records created automatically from guest checkout.</p>
        </div>
        {retentionNotice && (
          <div className="border border-[#27272A] bg-[#0B0B0D] p-3.5 text-xs text-[#A1A1AA]">{retentionNotice}</div>
        )}
        <div className="border border-[#27272A] bg-[#0B0B0D] overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="border-b border-[#27272A] text-[#A1A1AA] text-left">
              <tr>
                <th className="p-3">Customer</th>
                <th className="p-3">Phone</th>
                <th className="p-3">Location</th>
                <th className="p-3 text-right">Retained Orders</th>
                <th className="p-3 text-right">Retained Spend</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#27272A]">
              {customers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-6 text-center text-[#71717A]">
                    No retained guest customer records currently stored.
                  </td>
                </tr>
              ) : (
                customers.map((c) => (
                  <tr key={c.id}>
                    <td className="p-3 text-white font-medium">
                      {c.first_name} {c.last_name}
                    </td>
                    <td className="p-3 tabular-nums text-[#D4D4D8]">{c.phone}</td>
                    <td className="p-3 text-[#A1A1AA]">
                      {c.latest_city}, {c.latest_province}
                    </td>
                    <td className="p-3 text-right tabular-nums">{c.active_orders_count}</td>
                    <td className="p-3 text-right tabular-nums text-white">{formatPKR(c.total_spent_paisa)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-2xl text-white">
            Orders, Payments &amp; Holds
          </h1>
          <p className="text-xs text-[#A1A1AA]">
            30-day automatic deletion applies strictly from order received timestamp unless an unresolved hold is active.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <input
            type="search"
            placeholder="Order #, phone, name..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="h-9 px-3 bg-[#050505] border border-[#27272A] text-xs text-white"
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
          >
            <option value="">All Fulfilment</option>
            {['Confirmed', 'Packed', 'Shipped', 'Delivered', 'Cancelled'].map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <select
            value={payFilter}
            onChange={(e) => setPayFilter(e.target.value)}
            className="h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
          >
            <option value="">All Payments</option>
            {['Unpaid', 'Pending Verification', 'Verified', 'Rejected', 'Refunded'].map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>
      </div>

      {feedback && <p className="text-xs text-[#22C55E]">{feedback}</p>}
      {error && <p className="text-xs text-[#FCA5A5]">{error}</p>}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-7 border border-[#27272A] bg-[#0B0B0D] overflow-x-auto">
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
                        <div className="text-[10px] text-[#71717A]">{formatKarachiDateTime(ord.receivedAt)}</div>
                        {(ord.duplicateWarning || hasOpenHold) && (
                          <div className="flex gap-1 mt-1">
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
                          className={`px-2 py-0.5 border text-[10px] ${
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
                      <td className="p-3 text-right tabular-nums text-white">{formatPKR(ord.totalPaisa)}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Selected Order Management Drawer */}
        <div className="xl:col-span-5 border border-[#27272A] bg-[#0B0B0D] p-5 space-y-5">
          {!selectedOrder ? (
            <p className="text-xs text-[#71717A]">Select an order to manage status, payment verification, holds, or invoice.</p>
          ) : (
            <>
              <div className="flex items-start justify-between border-b border-[#27272A] pb-3">
                <div>
                  <h2 className="text-lg font-semibold text-white tabular-nums">{selectedOrder.orderNumber}</h2>
                  <p className="text-[11px] text-[#A1A1AA]">
                    Received: {formatKarachiDateTime(selectedOrder.receivedAt)} · Purge Eligible:{' '}
                    {formatKarachiDateTime(selectedOrder.retentionEligibleAt)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setInvoiceOrder(selectedOrder)}
                  className="px-3 py-1.5 border border-[#52525B] text-xs text-white inline-flex items-center gap-1.5 hover:border-white cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Invoice</span>
                </button>
              </div>

              {selectedOrder.duplicateWarning && (
                <div className="border border-[#EAB308]/50 bg-[#EAB308]/10 p-3 text-xs text-[#FDE047] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{selectedOrder.duplicateWarning}</span>
                </div>
              )}

              <div className="text-xs space-y-1 text-[#D4D4D8]">
                <p>
                  <strong className="text-white">
                    {selectedOrder.firstName} {selectedOrder.lastName}
                  </strong>{' '}
                  · {selectedOrder.phone}
                </p>
                <p>
                  {selectedOrder.addressLine1}
                  {selectedOrder.addressLine2 ? `, ${selectedOrder.addressLine2}` : ''} — {selectedOrder.city},{' '}
                  {selectedOrder.province}
                </p>
                {selectedOrder.orderNotes && <p className="text-[#A1A1AA]">Notes: {selectedOrder.orderNotes}</p>}
              </div>

              {/* Fulfilment Status Controls */}
              <div className="space-y-2 border-t border-[#27272A] pt-3">
                <label className="block text-xs font-semibold text-white">Fulfilment Status</label>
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
                            body: JSON.stringify({ fulfilmentStatus: st }),
                          });
                          setSelectedOrder(res.order);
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
                <div className="flex gap-2">
                  <input
                    placeholder="Courier (TCS / Leopards)"
                    value={courierName}
                    onChange={(e) => setCourierName(e.target.value)}
                    className="flex-1 h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
                  />
                  <input
                    placeholder="Tracking #"
                    value={trackingNumber}
                    onChange={(e) => setTrackingNumber(e.target.value)}
                    className="flex-1 h-9 px-2.5 bg-[#050505] border border-[#27272A] text-xs text-white"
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
                    <div className="flex justify-between">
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
                <div className="flex gap-2">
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
                    className="flex-1 h-9 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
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
                  <span>Audited Delivery / Total Correction</span>
                </p>
                <div className="flex gap-2">
                  <input
                    type="number"
                    placeholder="Delivery PKR"
                    value={correctionDeliveryPkr}
                    onChange={(e) => setCorrectionDeliveryPkr(e.target.value)}
                    className="w-24 h-9 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                  />
                  <input
                    placeholder="Audit reason *"
                    value={correctionReason}
                    onChange={(e) => setCorrectionReason(e.target.value)}
                    className="flex-1 h-9 px-2 bg-[#050505] border border-[#27272A] text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const run = async () => {
                        const res = await adminFetch<{ order: OrderRecord }>(
                          `/admin/orders/${selectedOrder.id}/correction`,
                          {
                            method: 'POST',
                            body: JSON.stringify({
                              deliveryPaisa: Math.round(Number(correctionDeliveryPkr) * 100),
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
                        await run();
                      } catch (e: unknown) {
                        if ((e as { code?: string }).code === 'REAUTH_REQUIRED') {
                          onRequireReauth(run);
                        } else {
                          setError(e instanceof Error ? e.message : 'Correction failed');
                        }
                      }
                    }}
                    className="px-3 h-9 border border-[#52525B] text-xs text-white cursor-pointer"
                  >
                    Apply
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      <InvoiceModal order={invoiceOrder} onClose={() => setInvoiceOrder(null)} />
    </div>
  );
}
