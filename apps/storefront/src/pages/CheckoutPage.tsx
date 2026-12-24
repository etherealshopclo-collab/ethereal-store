import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Lock, Upload } from 'lucide-react';
import {
  calculateOrderTotals,
  formatPKR,
  matchShippingZoneForCity,
  normalizePakistanProvince,
  PAKISTAN_PROVINCES,
  validateCity,
  validateEmail,
  validatePakistaniPhone,
  validatePersonName,
  validatePostalCode,
  validateStreetAddress,
  validateTransactionRef,
  type OrderRecord,
  type PaymentMethodType,
} from '@ethereal/shared';
import { API_BASE, useStore } from '../context/StoreContext';
import { MediaImage } from '../components/MediaImage';

export function CheckoutPage() {
  const navigate = useNavigate();
  const { bundle, cart, cartCount, cartSubtotalPaisa, orderLimits, clearCart, t } = useStore();

  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const formStartedAtRef = useRef<number>(Date.now());
  const [website, setWebsite] = useState(''); // Honeypot trap for bots
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [addressLine1, setAddressLine1] = useState('');
  const [addressLine2, setAddressLine2] = useState('');
  const [city, setCity] = useState('Karachi');
  const [province, setProvince] = useState('Sindh');
  const [postalCode, setPostalCode] = useState('');
  const [country] = useState('Pakistan');
  const [orderNotes, setOrderNotes] = useState('');

  const enabledMethods = useMemo(
    () => bundle.paymentMethods.filter((pm) => pm.enabled),
    [bundle.paymentMethods]
  );
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodType>(
    enabledMethods[0]?.method || 'COD'
  );
  const [transactionReference, setTransactionReference] = useState('');
  const [proofMediaId, setProofMediaId] = useState<string | null>(null);
  const [proofFilename, setProofFilename] = useState<string | null>(null);
  const [uploadingProof, setUploadingProof] = useState(false);

  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<{
    code: string;
    discountType: 'percentage' | 'fixed' | 'free_shipping';
    discountValue: number;
    minSpendPaisa: number;
  } | null>(null);
  const [couponFeedback, setCouponFeedback] = useState<string | null>(null);

  const [acceptedPolicy, setAcceptedPolicy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'Guest Checkout — ETHEREAL';
  }, []);

  useEffect(() => {
    if (enabledMethods.length > 0 && !enabledMethods.some((m) => m.method === paymentMethod)) {
      setPaymentMethod(enabledMethods[0].method);
    }
  }, [enabledMethods, paymentMethod]);

  const matchedZone = useMemo(
    () => matchShippingZoneForCity(bundle.shippingZones, city),
    [bundle.shippingZones, city]
  );

  const totals = useMemo(() => {
    return calculateOrderTotals({
      subtotalPaisa: cartSubtotalPaisa,
      deliveryPaisa: matchedZone?.ratePaisa ?? 25000,
      discountType: appliedCoupon?.discountType ?? null,
      discountValue: appliedCoupon?.discountValue ?? 0,
      minSpendPaisa: appliedCoupon?.minSpendPaisa ?? 0,
    });
  }, [cartSubtotalPaisa, matchedZone, appliedCoupon]);

  const codExceeded =
    orderLimits.maxCodOrderPaisa > 0 && totals.totalPaisa > orderLimits.maxCodOrderPaisa;

  useEffect(() => {
    if (codExceeded && paymentMethod === 'COD') {
      const alternative = enabledMethods.find((m) => m.method !== 'COD');
      if (alternative) {
        setPaymentMethod(alternative.method);
      }
    }
  }, [codExceeded, paymentMethod, enabledMethods]);

  const selectedMethodConfig = enabledMethods.find((m) => m.method === paymentMethod);

  const handleApplyCoupon = async () => {
    const code = couponInput.trim().toUpperCase();
    if (!code) return;
    setCouponFeedback('Checking coupon...');
    try {
      const res = await fetch(`${API_BASE}/storefront/coupons/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, subtotalPaisa: cartSubtotalPaisa }),
      });
      const data = (await res.json()) as {
        valid?: boolean;
        error?: string;
        coupon?: {
          code: string;
          discountType: 'percentage' | 'fixed' | 'free_shipping';
          discountValue: number;
          minSpendPaisa: number;
        };
      };
      if (!res.ok || !data.valid || !data.coupon) {
        setAppliedCoupon(null);
        setCouponFeedback(data.error || 'Coupon is invalid or expired.');
        return;
      }
      setAppliedCoupon(data.coupon);
      setCouponFeedback(`Coupon ${data.coupon.code} applied.`);
    } catch {
      setCouponFeedback('Could not validate coupon right now.');
    }
  };

  const handleProofUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingProof(true);
    setSubmitError(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch(`${API_BASE}/storefront/payment-proof`, {
        method: 'POST',
        body: formData,
      });
      const data = (await res.json()) as { mediaAssetId?: string; error?: string };
      if (!res.ok || !data.mediaAssetId) {
        throw new Error(data.error || 'Upload failed');
      }
      setProofMediaId(data.mediaAssetId);
      setProofFilename(file.name);
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Unable to upload payment screenshot.'
      );
    } finally {
      setUploadingProof(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitError(null);

    if (cart.length === 0) {
      setSubmitError('Your cart is empty.');
      return;
    }
    if (cartCount > orderLimits.maxTotalUnitsPerOrder) {
      setSubmitError(`Maximum ${orderLimits.maxTotalUnitsPerOrder} pieces allowed per order.`);
      return;
    }
    const firstCheck = validatePersonName(firstName, 'First name');
    if (!firstCheck.ok) {
      setSubmitError(firstCheck.error || 'Please enter a valid first name.');
      return;
    }
    const lastCheck = validatePersonName(lastName, 'Last name');
    if (!lastCheck.ok) {
      setSubmitError(lastCheck.error || 'Please enter a valid last name.');
      return;
    }
    const phoneCheck = validatePakistaniPhone(phone);
    if (!phoneCheck.ok) {
      setSubmitError(phoneCheck.error || 'Please enter a valid Pakistani mobile number.');
      return;
    }
    const emailCheck = validateEmail(email, false);
    if (!emailCheck.ok) {
      setSubmitError(emailCheck.error || 'Please enter a valid email address.');
      return;
    }
    const addrCheck = validateStreetAddress(addressLine1);
    if (!addrCheck.ok) {
      setSubmitError(addrCheck.error || 'Please enter a complete street address.');
      return;
    }
    const cityCheck = validateCity(city);
    if (!cityCheck.ok) {
      setSubmitError(cityCheck.error || 'Please enter a valid city.');
      return;
    }
    const normalizedProv = normalizePakistanProvince(province);
    if (!normalizedProv) {
      setSubmitError('Please select a valid Pakistani province or territory.');
      return;
    }
    const postalCheck = validatePostalCode(postalCode);
    if (!postalCheck.ok) {
      setSubmitError(postalCheck.error || 'Postal code must be 5 digits.');
      return;
    }
    const txCheck = validateTransactionRef(transactionReference);
    if (!txCheck.ok) {
      setSubmitError(txCheck.error || 'Invalid transaction reference.');
      return;
    }
    if (!bundle.featureFlags.returnsWorkflowEnabled && !acceptedPolicy) {
      setSubmitError('Please acknowledge the No Returns & Exchange Policy before placing your order.');
      return;
    }
    if (paymentMethod === 'COD' && codExceeded) {
      setSubmitError(
        `Cash on Delivery is available up to ${formatPKR(orderLimits.maxCodOrderPaisa)}. Please choose an online payment method.`
      );
      return;
    }
    if (selectedMethodConfig?.requiresProof && !proofMediaId) {
      setSubmitError('Please upload your payment screenshot before placing this order.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`${API_BASE}/storefront/checkout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          idempotencyKey,
          website,
          formStartedAt: formStartedAtRef.current,
          firstName: firstCheck.normalized,
          lastName: lastCheck.normalized,
          phone: phoneCheck.normalized,
          email: emailCheck.normalized || undefined,
          addressLine1: addrCheck.normalized,
          addressLine2: addressLine2.trim() || undefined,
          city: cityCheck.normalized,
          province: normalizedProv,
          postalCode: postalCheck.normalized || undefined,
          country,
          orderNotes: bundle.featureFlags.orderNotesEnabled ? orderNotes.trim() || undefined : undefined,
          paymentMethod,
          transactionReference: txCheck.normalized || undefined,
          paymentProofMediaId: proofMediaId,
          couponCode: appliedCoupon?.code,
          acceptedNoReturnsPolicy: bundle.featureFlags.returnsWorkflowEnabled ? true : acceptedPolicy,
          items: cart.map((c) => ({
            productId: c.productId,
            variantId: c.variantId,
            quantity: c.quantity,
          })),
        }),
      });

      const data = (await res.json()) as { order?: OrderRecord; error?: string };
      if (!res.ok || !data.order) {
        throw new Error(data.error || 'Checkout could not be completed. Stock was not deducted.');
      }

      clearCart();
      navigate(`/order-confirmed/${encodeURIComponent(data.order.orderNumber)}`, {
        state: { order: data.order },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setSubmitError(
        /failed to fetch|networkerror/i.test(msg)
          ? 'Unable to reach the order server right now. Please check your connection and try again.'
          : msg || 'Unable to submit order right now. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (cart.length === 0) {
    return (
      <div className="max-w-[1280px] mx-auto px-4 sm:px-8 py-20 text-center space-y-4">
        <h1 style={{ fontFamily: bundle.theme.fontHeading }} className="text-3xl text-white">
          Your Bag is Empty
        </h1>
        <p className="text-sm text-[#A1A1AA]">Add items from our shop before checking out.</p>
        <Link
          to="/shop"
          className="inline-block px-6 py-2.5 border border-[#71717A] text-xs uppercase tracking-widest text-white hover:bg-white hover:text-black transition-colors"
        >
          Go to Shop
        </Link>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: `${bundle.theme.contentMaxWidthPx}px` }} className="mx-auto px-4 sm:px-8 py-10 space-y-6">
      <nav aria-label="Breadcrumb" className="text-xs sm:text-sm text-[#A1A1AA]">
        <Link to="/" className="hover:text-white">Home</Link>
        <span className="mx-2">/</span>
        <Link to="/cart" className="hover:text-white">Cart</Link>
        <span className="mx-2">/</span>
        <span className="text-[#F5F5F5]">Checkout</span>
      </nav>

      <div className="space-y-1">
        <h1 style={{ fontFamily: bundle.theme.fontHeading }} className="text-3xl sm:text-4xl text-white">
          {t('checkout.title', 'Guest Checkout')}
        </h1>
        <p className="text-sm text-[#A1A1AA]">
          {t('checkout.subtitle', 'No account needed. Orders dispatch from Karachi.')}
        </p>
      </div>

      <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Hidden honeypot field to block automated spam bots */}
        <div className="sr-only" aria-hidden="true">
          <label htmlFor="chk-website">Website</label>
          <input
            id="chk-website"
            type="text"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
          />
        </div>

        {/* Left Checkout Form */}
        <div className="lg:col-span-7 space-y-6">
          <div className="border border-[#27272A] bg-[#0B0B0D] p-6 space-y-4">
            <h2 style={{ fontFamily: bundle.theme.fontHeading }} className="text-xl text-white border-b border-[#27272A] pb-3">
              Contact &amp; Delivery Address
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="chk-first" className="block text-xs text-[#D4D4D8]">First Name *</label>
                <input
                  id="chk-first"
                  type="text"
                  required
                  maxLength={50}
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  className="w-full h-11 px-3 bg-[#050505] border border-[#27272A] text-sm text-white focus:outline-none focus:border-white"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="chk-last" className="block text-xs text-[#D4D4D8]">Last Name *</label>
                <input
                  id="chk-last"
                  type="text"
                  required
                  maxLength={50}
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  className="w-full h-11 px-3 bg-[#050505] border border-[#27272A] text-sm text-white focus:outline-none focus:border-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="chk-phone" className="block text-xs text-[#D4D4D8]">Phone Number *</label>
                <input
                  id="chk-phone"
                  type="tel"
                  required
                  maxLength={16}
                  placeholder="03XX-XXXXXXX"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full h-11 px-3 bg-[#050505] border border-[#27272A] text-sm text-white placeholder:text-[#52525B] focus:outline-none focus:border-white"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="chk-email" className="block text-xs text-[#D4D4D8]">Email (Optional)</label>
                <input
                  id="chk-email"
                  type="email"
                  maxLength={160}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full h-11 px-3 bg-[#050505] border border-[#27272A] text-sm text-white focus:outline-none focus:border-white"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="chk-addr1" className="block text-xs text-[#D4D4D8]">Address Line 1 *</label>
              <input
                id="chk-addr1"
                type="text"
                required
                minLength={10}
                maxLength={220}
                placeholder="House/Flat #, Street, Block / Area"
                value={addressLine1}
                onChange={(e) => setAddressLine1(e.target.value)}
                className="w-full h-11 px-3 bg-[#050505] border border-[#27272A] text-sm text-white placeholder:text-[#52525B] focus:outline-none focus:border-white"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="chk-addr2" className="block text-xs text-[#D4D4D8]">Address Line 2 (Optional)</label>
              <input
                id="chk-addr2"
                type="text"
                maxLength={160}
                value={addressLine2}
                onChange={(e) => setAddressLine2(e.target.value)}
                className="w-full h-11 px-3 bg-[#050505] border border-[#27272A] text-sm text-white focus:outline-none focus:border-white"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="chk-city" className="block text-xs text-[#D4D4D8]">City *</label>
                <input
                  id="chk-city"
                  type="text"
                  required
                  maxLength={60}
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full h-11 px-3 bg-[#050505] border border-[#27272A] text-sm text-white focus:outline-none focus:border-white"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="chk-prov" className="block text-xs text-[#D4D4D8]">Province *</label>
                <select
                  id="chk-prov"
                  required
                  value={province}
                  onChange={(e) => setProvince(e.target.value)}
                  className="w-full h-11 px-3 bg-[#050505] border border-[#27272A] text-sm text-white focus:outline-none focus:border-white"
                >
                  {PAKISTAN_PROVINCES.map((p) => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="chk-post" className="block text-xs text-[#D4D4D8]">Postal Code (Optional)</label>
                <input
                  id="chk-post"
                  type="text"
                  maxLength={5}
                  placeholder="75500"
                  value={postalCode}
                  onChange={(e) => setPostalCode(e.target.value)}
                  className="w-full h-11 px-3 bg-[#050505] border border-[#27272A] text-sm text-white placeholder:text-[#52525B] focus:outline-none focus:border-white"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="chk-country" className="block text-xs text-[#D4D4D8]">Country</label>
              <input
                id="chk-country"
                type="text"
                readOnly
                value={country}
                className="w-full h-11 px-3 bg-[#111114] border border-[#27272A] text-sm text-[#A1A1AA]"
              />
            </div>

            {bundle.featureFlags.orderNotesEnabled && (
              <div className="space-y-1.5">
                <label htmlFor="chk-notes" className="block text-xs text-[#D4D4D8]">
                  {t('checkout.orderNotesLabel', 'Order Notes (Optional)')}
                </label>
                <textarea
                  id="chk-notes"
                  rows={2}
                  maxLength={400}
                  value={orderNotes}
                  onChange={(e) => setOrderNotes(e.target.value)}
                  placeholder={t('checkout.orderNotesPlaceholder', 'Delivery landmark or note...')}
                  className="w-full p-3 bg-[#050505] border border-[#27272A] text-sm text-white placeholder:text-[#52525B] focus:outline-none focus:border-white"
                />
              </div>
            )}
          </div>

          {/* Payment Method Section */}
          <div className="border border-[#27272A] bg-[#0B0B0D] p-6 space-y-4">
            <h2 style={{ fontFamily: bundle.theme.fontHeading }} className="text-xl text-white border-b border-[#27272A] pb-3">
              Payment Method
            </h2>

            {codExceeded && (
              <div className="border border-[#EAB308]/50 bg-[#EAB308]/10 p-3 text-xs text-[#FDE047]">
                Orders above {formatPKR(orderLimits.maxCodOrderPaisa)} require online payment (JazzCash / Easypaisa / Bank Transfer).
              </div>
            )}

            <div className="space-y-2.5">
              {enabledMethods.map((pm) => {
                const selected = paymentMethod === pm.method;
                const isDisabled = pm.method === 'COD' && codExceeded;
                return (
                  <label
                    key={pm.method}
                    className={`block border p-4 transition-colors ${
                      isDisabled
                        ? 'border-[#27272A] opacity-50 cursor-not-allowed'
                        : selected
                          ? 'border-white bg-[#141417] cursor-pointer'
                          : 'border-[#27272A] hover:border-[#52525B] cursor-pointer'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <input
                        type="radio"
                        name="paymentMethod"
                        disabled={isDisabled}
                        checked={selected}
                        onChange={() => setPaymentMethod(pm.method)}
                        className="accent-white"
                      />
                      <span className="text-sm font-medium text-white">{pm.label}</span>
                    </div>
                    {selected && !isDisabled && (
                      <div className="mt-3 pl-6 space-y-3 text-xs text-[#D4D4D8]">
                        <p>{pm.instructions}</p>
                        {pm.accountNumber && (
                          <div className="border border-[#27272A] bg-[#09090B] p-3 space-y-1">
                            {pm.accountTitle && <p>Account Title: <strong className="text-white">{pm.accountTitle}</strong></p>}
                            <p>Account / IBAN: <strong className="text-white tabular-nums">{pm.accountNumber}</strong></p>
                          </div>
                        )}
                      </div>
                    )}
                  </label>
                );
              })}
            </div>

            {selectedMethodConfig?.requiresProof && (
              <div className="border-t border-[#27272A] pt-4 space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="chk-txref" className="block text-xs text-[#D4D4D8]">
                    Transaction ID / Reference Number (Optional)
                  </label>
                  <input
                    id="chk-txref"
                    type="text"
                    maxLength={80}
                    value={transactionReference}
                    onChange={(e) => setTransactionReference(e.target.value)}
                    placeholder="e.g. TXN-98421023"
                    className="w-full h-11 px-3 bg-[#050505] border border-[#27272A] text-sm text-white placeholder:text-[#52525B] focus:outline-none focus:border-white"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs text-[#D4D4D8]">
                    Upload Payment Screenshot * (PNG, JPG, WebP · max 5MB)
                  </label>
                  <label className="flex items-center justify-center gap-2 h-12 border border-dashed border-[#52525B] bg-[#050505] text-xs text-[#D4D4D8] hover:border-white cursor-pointer px-4">
                    <Upload className="w-4 h-4" aria-hidden="true" />
                    <span>
                      {uploadingProof
                        ? 'Uploading proof...'
                        : proofFilename
                          ? `Uploaded: ${proofFilename}`
                          : 'Choose Screenshot'}
                    </span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleProofUpload}
                      className="sr-only"
                    />
                  </label>
                  {proofMediaId && (
                    <p className="text-xs text-[#22C55E] flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Payment evidence attached. Will remain Pending Verification until reviewed by owner.</span>
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Returns / Exchange Acknowledgment */}
          {!bundle.featureFlags.returnsWorkflowEnabled && (
            <div className="border border-[#27272A] bg-[#0B0B0D] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs tracking-[0.14em] uppercase text-white font-semibold">
                  {t('checkout.noReturnsTitle', 'No Returns or Exchanges Policy')}
                </h3>
                <Link to="/returns-policy" className="text-[11px] text-[#A1A1AA] hover:text-white underline">
                  Read full policy
                </Link>
              </div>
              <p className="text-xs text-[#A1A1AA] leading-relaxed">
                {t('checkout.noReturnsText')}
              </p>
              <label className="flex items-start gap-2.5 text-xs text-[#F5F5F5] cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={acceptedPolicy}
                  onChange={(e) => setAcceptedPolicy(e.target.checked)}
                  className="mt-0.5 accent-white"
                />
                <span>{t('checkout.noReturnsCheckbox', 'I have read and accept the Returns & Exchange Policy.')}</span>
              </label>
            </div>
          )}
        </div>

        {/* Right Summary Column */}
        <aside className="lg:col-span-5 border border-[#27272A] bg-[#0B0B0D] p-6 space-y-5">
          <h2 style={{ fontFamily: bundle.theme.fontHeading }} className="text-2xl text-white border-b border-[#27272A] pb-3">
            Order Summary
          </h2>

          <ul className="divide-y divide-[#27272A] max-h-72 overflow-y-auto">
            {cart.map((item) => (
              <li key={item.variantId} className="py-3 flex items-center gap-3">
                <div className="w-14 h-14 bg-[#18181C] border border-[#27272A] shrink-0 overflow-hidden">
                  <MediaImage src={item.imageUrl} alt={item.name} className="w-full h-full object-cover" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-white truncate">{item.name}</p>
                  <p className="text-xs text-[#A1A1AA]">
                    Size: {item.size} × {item.quantity}
                  </p>
                </div>
                <span className="text-sm text-white tabular-nums">
                  {formatPKR(item.unitPricePaisa * item.quantity)}
                </span>
              </li>
            ))}
          </ul>

          {/* Coupon Input */}
          <div className="border-t border-[#27272A] pt-4 space-y-2">
            <div className="flex gap-2">
              <input
                type="text"
                value={couponInput}
                onChange={(e) => setCouponInput(e.target.value)}
                placeholder="Discount / coupon code"
                className="flex-1 h-10 px-3 bg-[#050505] border border-[#27272A] text-xs text-white placeholder:text-[#52525B] focus:outline-none focus:border-white"
              />
              <button
                type="button"
                onClick={handleApplyCoupon}
                className="h-10 px-4 border border-[#71717A] text-xs uppercase tracking-wider text-white hover:bg-white hover:text-black transition-colors"
              >
                Apply
              </button>
            </div>
            {couponFeedback && <p className="text-xs text-[#A1A1AA]">{couponFeedback}</p>}
          </div>

          <div className="border-t border-[#27272A] pt-4 space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-[#D4D4D8]">Subtotal:</span>
              <span className="text-white tabular-nums">{formatPKR(totals.subtotalPaisa)}</span>
            </div>
            {totals.discountPaisa > 0 && (
              <div className="flex justify-between text-[#22C55E]">
                <span>Discount ({appliedCoupon?.code}):</span>
                <span className="tabular-nums">- {formatPKR(totals.discountPaisa)}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-[#D4D4D8]">
                Delivery ({matchedZone?.name || 'Standard'}):
              </span>
              <span className="text-white tabular-nums">{formatPKR(totals.deliveryPaisa)}</span>
            </div>
            {matchedZone && (
              <p className="text-[11px] text-[#71717A]">
                Estimated window: {matchedZone.estimatedDaysMin}–{matchedZone.estimatedDaysMax} days ({matchedZone.estimateDisclaimer})
              </p>
            )}
            <div className="border-t border-[#27272A] pt-3 flex items-baseline justify-between">
              <span style={{ fontFamily: bundle.theme.fontHeading }} className="text-xl text-white">Total:</span>
              <span style={{ fontFamily: bundle.theme.fontHeading }} className="text-2xl text-white tabular-nums">
                {formatPKR(totals.totalPaisa)}
              </span>
            </div>
          </div>

          {submitError && (
            <div role="alert" className="border border-[#EF4444]/60 bg-[#EF4444]/10 p-3 flex items-start gap-2 text-xs text-[#FCA5A5]">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{submitError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || uploadingProof}
            style={{
              backgroundColor: bundle.theme.btnPrimaryBg,
              color: bundle.theme.btnPrimaryText,
            }}
            className="w-full h-12 px-6 flex items-center justify-center gap-2 text-xs tracking-[0.16em] uppercase font-semibold hover:bg-white transition-colors disabled:opacity-50 cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {submitting
                ? t('checkout.processing', 'PROCESSING ORDER...')
                : `${t('checkout.placeOrder', 'PLACE ORDER')} — ${formatPKR(totals.totalPaisa)}`}
            </span>
          </button>
        </aside>
      </form>
    </div>
  );
}
