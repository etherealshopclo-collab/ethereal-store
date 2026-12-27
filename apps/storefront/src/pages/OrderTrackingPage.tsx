import { useEffect, useState, type FormEvent } from 'react';
import {
  formatKarachiDateTime,
  formatPKR,
  validatePakistaniPhone,
  type TrackedOrderRecord,
} from '@ethereal/shared';
import { storefrontFetch, useStore } from '../context/StoreContext';

const NETWORK_ERROR_MESSAGE =
  'Unable to reach the store server right now. Please check your internet connection and try again.';

async function parseJsonResponse<T>(res: Response): Promise<T | null> {
  try {
    const raw = await res.text();
    if (!raw || !raw.trim()) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function toFriendlyNetworkError(err: unknown, fallback: string): string {
  if (err instanceof DOMException && err.name === 'AbortError') {
    return NETWORK_ERROR_MESSAGE;
  }
  if (err instanceof TypeError) {
    return NETWORK_ERROR_MESSAGE;
  }
  const msg = err instanceof Error ? err.message : '';
  if (/failed to fetch|networkerror|load failed|abort/i.test(msg)) {
    return NETWORK_ERROR_MESSAGE;
  }
  return msg || fallback;
}

export function OrderTrackingPage() {
  const { bundle, t } = useStore();
  const [orderNumber, setOrderNumber] = useState('');
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<TrackedOrderRecord | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    document.title = 'Track Order — ETHEREAL';
  }, []);

  const handleLookup = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setOrder(null);
    const phoneCheck = validatePakistaniPhone(phone);
    if (!phoneCheck.ok) {
      setError(phoneCheck.error || 'Enter a valid Pakistani mobile number.');
      return;
    }
    setLoading(true);
    try {
      const res = await storefrontFetch('/storefront/orders/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderNumber: orderNumber.trim(),
          phone: phoneCheck.normalized,
        }),
      });
      const data = await parseJsonResponse<{ order?: TrackedOrderRecord; error?: string }>(res);
      if (!res.ok || !data?.order) {
        throw new Error(
          data?.error ||
            (!res.ok && res.status >= 500
              ? NETWORK_ERROR_MESSAGE
              : 'No matching retained order found.')
        );
      }
      setOrder(data.order);
    } catch (err) {
      setError(toFriendlyNetworkError(err, 'Unable to locate order.'));
    } finally {
      setLoading(false);
    }
  };

  const handleCancelOrder = async () => {
    if (!order) return;
    const phoneCheck = validatePakistaniPhone(phone);
    if (!phoneCheck.ok) {
      setError(phoneCheck.error || 'Enter a valid Pakistani mobile number.');
      return;
    }
    setCancelling(true);
    setError(null);
    try {
      const res = await storefrontFetch('/storefront/orders/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderNumber: order.orderNumber,
          phone: phoneCheck.normalized,
          reason: cancelReason.trim().slice(0, 240) || 'Customer requested cancellation before shipping',
        }),
      });
      const data = await parseJsonResponse<{ order?: TrackedOrderRecord; error?: string }>(res);
      if (!res.ok || !data?.order) {
        throw new Error(
          data?.error ||
            (!res.ok && res.status >= 500 ? NETWORK_ERROR_MESSAGE : 'Cannot cancel this order.')
        );
      }
      setOrder(data.order);
    } catch (err) {
      setError(toFriendlyNetworkError(err, 'Cancellation failed.'));
    } finally {
      setCancelling(false);
    }
  };

  const canCancel =
    order && (order.fulfilmentStatus === 'Confirmed' || order.fulfilmentStatus === 'Packed');

  return (
    <div style={{ maxWidth: '820px' }} className="relative z-10 mx-auto px-4 sm:px-8 py-12 space-y-8">
      <div className="space-y-2">
        <h1 style={{ fontFamily: bundle.theme.fontHeading }} className="text-3xl sm:text-4xl text-white">
          {t('tracking.title', 'Track Your Order')}
        </h1>
        <p className="text-sm text-[#A1A1AA]">
          {t('tracking.subtitle', 'Enter your order number and phone number used at checkout.')}
        </p>
      </div>

      <form onSubmit={handleLookup} noValidate className="border border-[#27272A] bg-[#0B0B0D] p-6 grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
        <div className="space-y-1.5">
          <label htmlFor="trk-num" className="block text-xs text-[#D4D4D8]">Order Number</label>
          <input
            id="trk-num"
            type="text"
            placeholder="ETH-1001"
            value={orderNumber}
            onChange={(e) => setOrderNumber(e.target.value)}
            className="w-full h-11 px-3 bg-[#050505] border border-[#27272A] text-sm text-white placeholder:text-[#52525B] focus:outline-none focus:border-white"
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="trk-phone" className="block text-xs text-[#D4D4D8]">Phone Number</label>
          <input
            id="trk-phone"
            type="tel"
            maxLength={22}
            placeholder="03XX-XXXXXXX"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="w-full h-11 px-3 bg-[#050505] border border-[#27272A] text-sm text-white placeholder:text-[#52525B] focus:outline-none focus:border-white"
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="h-11 px-5 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold tracking-[0.14em] uppercase hover:bg-white transition-colors disabled:opacity-50 cursor-pointer"
        >
          {loading ? 'Searching...' : t('tracking.button', 'TRACK ORDER')}
        </button>
      </form>

      {error && (
        <div role="alert" className="border border-[#EF4444]/60 bg-[#EF4444]/10 p-4 text-sm text-[#FCA5A5]">
          {error}
        </div>
      )}

      {order && (
        <div className="border border-[#27272A] bg-[#0B0B0D] p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#27272A] pb-4">
            <div>
              <h2 style={{ fontFamily: bundle.theme.fontHeading }} className="text-2xl text-white tabular-nums">
                {order.orderNumber}
              </h2>
              <p className="text-xs text-[#A1A1AA]">
                Placed: {formatKarachiDateTime(order.receivedAt)} · {order.customerLabel} ({order.city}, {order.province})
              </p>
            </div>
            <div className="text-right text-xs space-y-1">
              <p>
                Fulfilment: <strong className="text-white">{order.fulfilmentStatus}</strong>
              </p>
              <p>
                Payment ({order.paymentMethod}): <strong className="text-white">{order.paymentStatus}</strong>
              </p>
            </div>
          </div>

          {/* 4-Step Progress Bar */}
          {order.fulfilmentStatus !== 'Cancelled' ? (
            <div className="grid grid-cols-4 gap-2 text-center text-xs">
              {(['Confirmed', 'Packed', 'Shipped', 'Delivered'] as const).map((step, idx) => {
                const stages = ['Confirmed', 'Packed', 'Shipped', 'Delivered'];
                const activeIdx = stages.indexOf(order.fulfilmentStatus);
                const done = idx <= activeIdx;
                return (
                  <div
                    key={step}
                    className={`py-2.5 border ${
                      done ? 'border-white text-white bg-[#18181C]' : 'border-[#27272A] text-[#71717A]'
                    }`}
                  >
                    {step}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="border border-[#EF4444]/50 bg-[#EF4444]/10 p-3 text-xs text-[#FCA5A5]">
              Order Cancelled: {order.cancellationReason || 'Cancelled'}
            </div>
          )}

          {order.courierName && (
            <div className="border border-[#27272A] p-3 text-xs text-[#D4D4D8]">
              Courier: <strong className="text-white">{order.courierName}</strong>
              {order.trackingNumber ? ` · Tracking #: ${order.trackingNumber}` : ''}
            </div>
          )}

          <ul className="divide-y divide-[#27272A] text-sm">
            {order.items.map((item) => (
              <li key={item.id} className="py-2.5 flex justify-between">
                <span className="text-[#D4D4D8]">
                  {item.productName} ({item.variantSize}) × {item.quantity}
                </span>
                <span className="text-white tabular-nums">{formatPKR(item.lineTotalPaisa)}</span>
              </li>
            ))}
          </ul>

          <div className="flex justify-between text-base font-medium border-t border-[#27272A] pt-3">
            <span>Total</span>
            <span className="tabular-nums">{formatPKR(order.totalPaisa)}</span>
          </div>

          {canCancel && (
            <div className="border-t border-[#27272A] pt-4 space-y-3">
              <p className="text-xs text-[#A1A1AA]">
                Need to cancel? Cancellation is available before the parcel is marked Shipped.
              </p>
              <div className="flex flex-col sm:flex-row gap-3">
                <input
                  type="text"
                  maxLength={240}
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Optional cancellation reason"
                  className="flex-1 h-10 px-3 bg-[#050505] border border-[#27272A] text-xs text-white"
                />
                <button
                  type="button"
                  disabled={cancelling}
                  onClick={handleCancelOrder}
                  className="h-10 px-5 border border-[#EF4444] text-xs uppercase tracking-wider text-[#FCA5A5] hover:bg-[#EF4444] hover:text-white transition-colors cursor-pointer"
                >
                  {cancelling ? 'Cancelling...' : 'Cancel Order'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <p className="text-xs text-[#71717A]">
        {t(
          'tracking.retentionNote',
          'Order details are automatically removed 30 days after receipt under ETHEREAL privacy & storage rules.'
        )}
      </p>
    </div>
  );
}
