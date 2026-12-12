import { useState } from 'react';
import { Printer, X } from 'lucide-react';
import { formatKarachiDateTime, formatPKR, type OrderRecord } from '@ethereal/shared';

type InvoiceFormat = 'A4' | 'A5' | 'thermal80mm';

export function InvoiceModal({
  order,
  onClose,
}: {
  order: OrderRecord | null;
  onClose: () => void;
}) {
  const [format, setFormat] = useState<InvoiceFormat>('A4');

  if (!order) return null;

  const widthClass =
    format === 'thermal80mm'
      ? 'max-w-[320px] text-[11px]'
      : format === 'A5'
        ? 'max-w-[560px] text-xs'
        : 'max-w-[780px] text-sm';

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-4xl border border-[#27272A] bg-[#0B0B0D] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#27272A] pb-3">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-white">Invoice — {order.orderNumber}</span>
            <div className="flex border border-[#27272A]">
              {(['A4', 'A5', 'thermal80mm'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setFormat(fmt)}
                  className={`px-3 py-1 text-xs cursor-pointer ${
                    format === fmt ? 'bg-white text-black font-semibold' : 'text-[#A1A1AA] hover:text-white'
                  }`}
                >
                  {fmt === 'thermal80mm' ? '80mm Thermal' : `${fmt} PDF`}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="px-4 py-1.5 bg-[#EAEAEA] text-[#09090B] text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print / Save PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-[#A1A1AA] hover:text-white cursor-pointer"
              aria-label="Close invoice"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Invoice Surface */}
        <div className="flex justify-center bg-[#18181B] p-4 overflow-x-auto">
          <div
            id="ethereal-printable-invoice"
            className={`w-full bg-white text-black p-6 space-y-4 border border-zinc-300 ${widthClass}`}
          >
            <div className="flex justify-between items-start border-b border-black pb-3">
              <div>
                <h2 style={{ fontFamily: '"Cinzel", Georgia, serif' }} className="text-xl tracking-[0.18em] font-bold">
                  ETHEREAL
                </h2>
                <p className="text-[11px] text-zinc-600">Designed to stand apart. · Karachi, Pakistan</p>
                <p className="text-[11px] text-zinc-600">@ethere4l.clo · ethereal.shop.clo@gmail.com</p>
              </div>
              <div className="text-right">
                <p className="font-bold uppercase tracking-wider">INVOICE</p>
                <p className="tabular-nums font-semibold">{order.orderNumber}</p>
                <p className="text-[11px] text-zinc-600">{formatKarachiDateTime(order.receivedAt)} PKT</p>
              </div>
            </div>

            <div className={`grid ${format === 'thermal80mm' ? 'grid-cols-1' : 'grid-cols-2'} gap-4 border-b border-zinc-200 pb-3`}>
              <div>
                <p className="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">Bill / Ship To</p>
                <p className="font-semibold">
                  {order.firstName} {order.lastName}
                </p>
                <p>{order.addressLine1}</p>
                {order.addressLine2 && <p>{order.addressLine2}</p>}
                <p>
                  {order.city}, {order.province}
                </p>
                <p className="tabular-nums">Phone: {order.phone}</p>
              </div>
              <div className={format === 'thermal80mm' ? '' : 'text-right'}>
                <p className="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">Payment &amp; Dispatch</p>
                <p>Method: {order.paymentMethod}</p>
                <p>Payment Status: {order.paymentStatus}</p>
                <p>Fulfilment: {order.fulfilmentStatus}</p>
                {order.courierName && (
                  <p>
                    Courier: {order.courierName} {order.trackingNumber ? `(${order.trackingNumber})` : ''}
                  </p>
                )}
              </div>
            </div>

            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-black text-left text-[11px] uppercase">
                  <th className="py-1.5">Item</th>
                  <th className="py-1.5 text-center">Qty</th>
                  <th className="py-1.5 text-right">Price</th>
                  <th className="py-1.5 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200">
                {order.items.map((item) => (
                  <tr key={item.id}>
                    <td className="py-2">
                      <div className="font-medium">{item.productName}</div>
                      <div className="text-[10px] text-zinc-600">
                        Size {item.variantSize} · {item.sku}
                      </div>
                    </td>
                    <td className="py-2 text-center tabular-nums">{item.quantity}</td>
                    <td className="py-2 text-right tabular-nums">{formatPKR(item.unitPricePaisa)}</td>
                    <td className="py-2 text-right tabular-nums font-medium">{formatPKR(item.lineTotalPaisa)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="border-t border-black pt-3 space-y-1 text-right">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="tabular-nums">{formatPKR(order.subtotalPaisa)}</span>
              </div>
              {order.discountPaisa > 0 && (
                <div className="flex justify-between">
                  <span>Discount {order.couponCode ? `(${order.couponCode})` : ''}</span>
                  <span className="tabular-nums">- {formatPKR(order.discountPaisa)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span>Delivery</span>
                <span className="tabular-nums">{formatPKR(order.deliveryPaisa)}</span>
              </div>
              <div className="flex justify-between text-base font-bold border-t border-zinc-300 pt-1.5">
                <span>Total (PKR)</span>
                <span className="tabular-nums">{formatPKR(order.totalPaisa)}</span>
              </div>
            </div>

            <p className="text-[10px] text-zinc-500 border-t border-zinc-200 pt-2">
              Policy accepted: {order.policyVersionAccepted}. Order details retained strictly up to 30 days from receipt unless held.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
