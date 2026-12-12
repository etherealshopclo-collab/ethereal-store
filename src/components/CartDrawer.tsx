import { useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, Minus, Plus, ShoppingBag, Trash2, X } from 'lucide-react';
import type { GarmentSize, Product } from '../data/products';
import { ResilientImage } from './ResilientImage';

export interface CartItem {
  product: Product;
  size: GarmentSize;
  quantity: number;
}

interface CartDrawerProps {
  isOpen: boolean;
  items: CartItem[];
  onClose: () => void;
  onUpdateQuantity: (productId: string, size: GarmentSize, delta: number) => void;
  onRemoveItem: (productId: string, size: GarmentSize) => void;
  onClearCart: () => void;
}

interface OrderReceipt {
  orderNumber: string;
  customerName: string;
  email: string;
  address: string;
  total: number;
  itemCount: number;
}

const FREE_SHIPPING_THRESHOLD = 400;

export function CartDrawer({
  isOpen,
  items,
  onClose,
  onUpdateQuantity,
  onRemoveItem,
  onClearCart,
}: CartDrawerProps) {
  const [step, setStep] = useState<'bag' | 'checkout' | 'confirmed'>('bag');
  const [customerName, setCustomerName] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [formError, setFormError] = useState('');
  const [receipt, setReceipt] = useState<OrderReceipt | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (isOpen && items.length > 0 && step === 'confirmed') {
      setStep('bag');
      setReceipt(null);
    }
  }, [isOpen, items.length, step]);

  if (!isOpen) return null;

  const subtotal = items.reduce((sum, item) => sum + item.product.price * item.quantity, 0);
  const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);
  const shippingCost = subtotal === 0 || subtotal >= FREE_SHIPPING_THRESHOLD ? 0 : 20;
  const orderTotal = subtotal + shippingCost;
  const remainingForFreeShipping = Math.max(0, FREE_SHIPPING_THRESHOLD - subtotal);

  const handleCheckoutSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!customerName.trim() || !email.trim() || !address.trim() || !postalCode.trim()) {
      setFormError('Please complete all shipping fields before placing your order.');
      return;
    }
    setFormError('');
    const orderNumber = `ET-${Math.floor(1000 + Math.random() * 9000)}`;
    setReceipt({
      orderNumber,
      customerName: customerName.trim(),
      email: email.trim(),
      address: `${address.trim()}, ${postalCode.trim()}`,
      total: orderTotal,
      itemCount: totalQuantity,
    });
    onClearCart();
    setStep('confirmed');
  };

  const handleResetAfterOrder = () => {
    setStep('bag');
    setReceipt(null);
    setCustomerName('');
    setEmail('');
    setAddress('');
    setPostalCode('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Shopping Bag"
      onClick={onClose}
    >
      <aside
        className="w-full max-w-md bg-white h-full flex flex-col border-l border-[#E4E4E7] shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-5 border-b border-[#E4E4E7]">
          <div className="flex items-center gap-2.5">
            <h2 className="font-display text-2xl font-semibold text-[#18181B]">
              {step === 'checkout'
                ? 'Shipping Details'
                : step === 'confirmed'
                  ? 'Order Confirmed'
                  : 'Shopping Bag'}
            </h2>
            {step === 'bag' && (
              <span className="text-xs text-[#52525B] tabular-nums">({totalQuantity})</span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shopping bag"
            className="flex items-center justify-center w-10 h-10 text-[#52525B] hover:text-[#18181B] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#18181B]"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-6">
          {step === 'confirmed' && receipt ? (
            <div className="space-y-6 py-4">
              <div className="flex items-start gap-3 p-4 bg-[#F6F6F4] border border-[#E4E4E7]">
                <CheckCircle2
                  className="w-5 h-5 text-[#18181B] shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-[#18181B]">
                    Order {receipt.orderNumber} Confirmed — Preparing Shipment
                  </p>
                  <p className="text-xs text-[#52525B]">
                    A confirmation receipt has been prepared for {receipt.email}.
                  </p>
                </div>
              </div>

              <dl className="space-y-3 text-sm border-t border-b border-[#E4E4E7] py-4">
                <div className="flex justify-between gap-4">
                  <dt className="text-[#52525B]">Recipient</dt>
                  <dd className="font-medium text-[#18181B] text-right">{receipt.customerName}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-[#52525B]">Destination</dt>
                  <dd className="font-medium text-[#18181B] text-right">{receipt.address}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-[#52525B]">Garments</dt>
                  <dd className="font-medium tabular-nums text-[#18181B]">{receipt.itemCount}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-[#52525B]">Total Paid</dt>
                  <dd className="font-semibold tabular-nums text-[#18181B]">${receipt.total}</dd>
                </div>
              </dl>

              <button
                type="button"
                onClick={handleResetAfterOrder}
                className="w-full h-11 bg-[#18181B] text-white text-sm font-medium hover:bg-[#27272A] transition-colors whitespace-nowrap"
              >
                Continue Exploring
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center gap-4 py-12">
              <ShoppingBag className="w-8 h-8 text-[#A1A1AA] stroke-[1.5]" aria-hidden="true" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-[#18181B]">Your shopping bag is empty</p>
                <p className="text-xs text-[#52525B] max-w-[28ch]">
                  Select garments from the seasonal collection to begin your order.
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="mt-2 px-5 py-2.5 text-xs font-medium border border-[#18181B] text-[#18181B] hover:bg-[#18181B] hover:text-white transition-colors whitespace-nowrap"
              >
                Browse Collection
              </button>
            </div>
          ) : step === 'checkout' ? (
            <form id="checkout-form" onSubmit={handleCheckoutSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="checkout-name" className="block text-xs font-medium text-[#18181B]">
                  Full Name
                </label>
                <input
                  id="checkout-name"
                  type="text"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Claire Moreau"
                  className="w-full h-11 px-3 text-sm border border-[#D4D4D8] bg-white text-[#18181B] focus:outline-none focus:border-[#18181B]"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="checkout-email" className="block text-xs font-medium text-[#18181B]">
                  Email Address
                </label>
                <input
                  id="checkout-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="client@example.com"
                  className="w-full h-11 px-3 text-sm border border-[#D4D4D8] bg-white text-[#18181B] focus:outline-none focus:border-[#18181B]"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="checkout-address" className="block text-xs font-medium text-[#18181B]">
                  Street Address
                </label>
                <input
                  id="checkout-address"
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="48 Mercer Street, Apt 4B"
                  className="w-full h-11 px-3 text-sm border border-[#D4D4D8] bg-white text-[#18181B] focus:outline-none focus:border-[#18181B]"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="checkout-postal" className="block text-xs font-medium text-[#18181B]">
                  City &amp; Postal Code
                </label>
                <input
                  id="checkout-postal"
                  type="text"
                  value={postalCode}
                  onChange={(e) => setPostalCode(e.target.value)}
                  placeholder="New York, 10013"
                  className="w-full h-11 px-3 text-sm border border-[#D4D4D8] bg-white text-[#18181B] focus:outline-none focus:border-[#18181B]"
                />
              </div>

              {formError && (
                <p className="text-xs text-[#B91C1C]" role="alert">
                  {formError}
                </p>
              )}
            </form>
          ) : (
            <div className="space-y-6">
              <div className="text-xs text-[#52525B] pb-4 border-b border-[#E4E4E7]">
                {remainingForFreeShipping === 0
                  ? 'Complimentary express courier shipping unlocked.'
                  : `Add $${remainingForFreeShipping} more for complimentary express shipping.`}
              </div>

              <ul className="divide-y divide-[#E4E4E7]">
                {items.map((item) => (
                  <li key={`${item.product.id}-${item.size}`} className="py-4 flex gap-4">
                    <div className="w-20 h-24 bg-[#EFECE6] shrink-0 overflow-hidden">
                      <ResilientImage
                        src={item.product.image}
                        alt={item.product.imageAlt}
                        title={item.product.name}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="flex-1 flex flex-col justify-between min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="text-sm font-medium text-[#18181B] truncate">
                            {item.product.name}
                          </h3>
                          <p className="text-xs text-[#52525B] mt-0.5">
                            Size {item.size} · {item.product.category}
                          </p>
                        </div>
                        <span className="text-sm font-medium tabular-nums text-[#18181B] shrink-0">
                          ${item.product.price * item.quantity}
                        </span>
                      </div>

                      <div className="flex items-center justify-between pt-3">
                        <div className="inline-flex items-center border border-[#D4D4D8]">
                          <button
                            type="button"
                            onClick={() => onUpdateQuantity(item.product.id, item.size, -1)}
                            aria-label={`Decrease quantity of ${item.product.name}`}
                            className="w-9 h-9 flex items-center justify-center text-[#52525B] hover:text-[#18181B] transition-colors"
                          >
                            <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                          <span className="w-8 text-center text-xs font-medium tabular-nums text-[#18181B]">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => onUpdateQuantity(item.product.id, item.size, 1)}
                            aria-label={`Increase quantity of ${item.product.name}`}
                            className="w-9 h-9 flex items-center justify-center text-[#52525B] hover:text-[#18181B] transition-colors"
                          >
                            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => onRemoveItem(item.product.id, item.size)}
                          aria-label={`Remove ${item.product.name}`}
                          className="inline-flex items-center gap-1 text-xs text-[#52525B] hover:text-[#18181B] transition-colors h-9 px-2"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Remove</span>
                        </button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {items.length > 0 && step !== 'confirmed' && (
          <div className="border-t border-[#E4E4E7] px-6 py-5 bg-[#FAFAFA] space-y-4">
            <div className="space-y-1.5 text-sm">
              <div className="flex justify-between text-[#52525B]">
                <span>Subtotal</span>
                <span className="tabular-nums">${subtotal}</span>
              </div>
              <div className="flex justify-between text-[#52525B]">
                <span>Shipping</span>
                <span className="tabular-nums">
                  {shippingCost === 0 ? 'Complimentary' : `$${shippingCost}`}
                </span>
              </div>
              <div className="flex justify-between font-semibold text-[#18181B] pt-2 border-t border-[#E4E4E7]">
                <span>Total</span>
                <span className="tabular-nums">${orderTotal}</span>
              </div>
            </div>

            {step === 'bag' ? (
              <button
                type="button"
                onClick={() => setStep('checkout')}
                className="w-full h-12 bg-[#18181B] text-white text-sm font-medium hover:bg-[#27272A] transition-colors whitespace-nowrap"
              >
                Proceed to Checkout
              </button>
            ) : (
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setStep('bag')}
                  className="h-12 px-5 border border-[#D4D4D8] bg-white text-sm font-medium text-[#18181B] hover:border-[#18181B] transition-colors whitespace-nowrap"
                >
                  Back
                </button>
                <button
                  type="submit"
                  form="checkout-form"
                  className="flex-1 h-12 bg-[#18181B] text-white text-sm font-medium hover:bg-[#27272A] transition-colors whitespace-nowrap"
                >
                  Place Order — ${orderTotal}
                </button>
              </div>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
