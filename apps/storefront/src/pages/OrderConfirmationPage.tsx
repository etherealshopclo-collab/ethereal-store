import { useEffect } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { CheckCircle2, Clock } from 'lucide-react';
import { formatKarachiDateTime, formatPKR, type OrderRecord } from '@ethereal/shared';
import { useStore } from '../context/StoreContext';

export function OrderConfirmationPage() {
  const { orderNumber } = useParams<{ orderNumber: string }>();
  const location = useLocation();
  const { bundle, t } = useStore();
  const stateOrder = (location.state as { order?: OrderRecord } | null)?.order;

  useEffect(() => {
    document.title = `Order ${orderNumber || ''} Confirmed — ETHEREAL`;
  }, [orderNumber]);

  const isManualPending =
    stateOrder &&
    stateOrder.paymentMethod !== 'COD' &&
    stateOrder.paymentStatus === 'Pending Verification';

  return (
    <div style={{ maxWidth: '780px' }} className="relative z-10 mx-auto px-4 sm:px-8 py-14 space-y-6">
      <div className="border border-[#27272A] bg-[#0B0B0D] p-6 sm:p-8 space-y-6">
        <div className="flex items-start gap-4 border-b border-[#27272A] pb-5">
          <CheckCircle2 className="w-7 h-7 text-[#22C55E] shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <h1 style={{ fontFamily: bundle.theme.fontHeading }} className="text-3xl text-white">
              {t('confirmation.title', 'Order Confirmed')}
            </h1>
            <p className="text-sm text-[#D4D4D8]">
              Order Number: <strong className="text-white tabular-nums">{orderNumber}</strong>
            </p>
            {stateOrder && (
              <p className="text-xs text-[#A1A1AA]">
                Received (Karachi Time): {formatKarachiDateTime(stateOrder.receivedAt)}
              </p>
            )}
          </div>
        </div>

        {isManualPending && (
          <div className="border border-[#EAB308]/50 bg-[#EAB308]/10 p-4 flex items-start gap-3 text-xs sm:text-sm text-[#FDE047]">
            <Clock className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <p>
              {t(
                'checkout.paymentPendingNotice',
                'Payment verification in progress. We have received your payment details and will update your order once they are checked.'
              )}
            </p>
          </div>
        )}

        {stateOrder ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs text-[#D4D4D8] border-b border-[#27272A] pb-4">
              <div className="space-y-1">
                <p className="uppercase tracking-wider text-[#71717A]">Shipping To</p>
                <p className="text-white font-medium">
                  {stateOrder.firstName} {stateOrder.lastName}
                </p>
                <p>{stateOrder.addressLine1}</p>
                {stateOrder.addressLine2 && <p>{stateOrder.addressLine2}</p>}
                <p>
                  {stateOrder.city}, {stateOrder.province}
                </p>
                <p className="tabular-nums">{stateOrder.phone}</p>
              </div>
              <div className="space-y-1">
                <p className="uppercase tracking-wider text-[#71717A]">Order &amp; Payment Status</p>
                <p>
                  Fulfilment: <strong className="text-white">{stateOrder.fulfilmentStatus}</strong>
                </p>
                <p>
                  Payment ({stateOrder.paymentMethod}):{' '}
                  <strong className="text-white">{stateOrder.paymentStatus}</strong>
                </p>
                <p className="pt-2 text-sm">
                  Total: <strong className="text-white tabular-nums">{formatPKR(stateOrder.totalPaisa)}</strong>
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs uppercase tracking-wider text-[#71717A]">Items</p>
              <ul className="divide-y divide-[#27272A]">
                {stateOrder.items.map((item) => (
                  <li key={item.id} className="py-2.5 flex justify-between text-sm">
                    <span className="text-[#D4D4D8]">
                      {item.productName} ({item.variantSize}) × {item.quantity}
                    </span>
                    <span className="text-white tabular-nums">{formatPKR(item.lineTotalPaisa)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ) : (
          <p className="text-sm text-[#D4D4D8]">
            Your order <strong className="text-white">{orderNumber}</strong> has been recorded. Use the Order Tracking page with your order number and phone number to inspect live fulfilment status.
          </p>
        )}

        <div className="flex flex-wrap gap-3 pt-2">
          <Link
            to="/track-order"
            className="px-6 py-2.5 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold tracking-[0.14em] uppercase hover:bg-white transition-colors"
          >
            Track Order
          </Link>
          <Link
            to="/shop"
            className="px-6 py-2.5 border border-[#71717A] text-xs tracking-[0.14em] uppercase text-white hover:bg-white hover:text-black transition-colors"
          >
            Continue Shopping
          </Link>
        </div>
      </div>
    </div>
  );
}
