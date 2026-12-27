import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, Check, CheckCircle2, Lock, Upload } from 'lucide-react';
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
import { storefrontFetch, useStore } from '../context/StoreContext';
import { MediaImage } from '../components/MediaImage';

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      theme?: 'light' | 'dark' | 'auto';
      callback?: (token: string) => void;
      'expired-callback'?: () => void;
      'error-callback'?: () => void;
    }
  ) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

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

export function CheckoutPage() {
  const navigate = useNavigate();
  const { bundle, cart, cartCount, cartSubtotalPaisa, orderLimits, clearCart, t } = useStore();

  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const formStartedAtRef = useRef<number>(Date.now());
  const topErrorRef = useRef<HTMLDivElement | null>(null);
  const turnstileContainerRef = useRef<HTMLDivElement | null>(null);
  const turnstileWidgetIdRef = useRef<string | null>(null);

  // Non-autofilled honeypot field (never labeled "Website" to avoid browser autofill traps)
  const [hpContact] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');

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
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const turnstileSiteKey = orderLimits.turnstileSiteKey?.trim() || '';
  const turnstileActive = Boolean(orderLimits.turnstileEnabled && turnstileSiteKey);

  useEffect(() => {
    document.title = 'Guest Checkout — ETHEREAL';
  }, []);

  useEffect(() => {
    if (enabledMethods.length > 0 && !enabledMethods.some((m) => m.method === paymentMethod)) {
      setPaymentMethod(enabledMethods[0].method);
    }
  }, [enabledMethods, paymentMethod]);

  useEffect(() => {
    if (submitError && topErrorRef.current) {
      topErrorRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [submitError]);

  // Dynamically load & render Cloudflare Turnstile only when enabled with a site key
  useEffect(() => {
    if (!turnstileActive) {
      setTurnstileToken('');
      return;
    }

    let cancelled = false;
    const renderWidget = () => {
      if (cancelled || !turnstileContainerRef.current || !window.turnstile) return;
      if (turnstileWidgetIdRef.current) {
        try {
          window.turnstile.remove(turnstileWidgetIdRef.current);
        } catch {
          // Ignore cleanup errors
        }
        turnstileWidgetIdRef.current = null;
      }
      turnstileWidgetIdRef.current = window.turnstile.render(turnstileContainerRef.current, {
        sitekey: turnstileSiteKey,
        theme: 'dark',
        callback: (token: string) => {
          if (!cancelled) {
            setTurnstileToken(token);
            setFieldErrors((prev) => {
              if (!prev.turnstile) return prev;
              const next = { ...prev };
              delete next.turnstile;
              return next;
            });
          }
        },
        'expired-callback': () => {
          if (!cancelled) setTurnstileToken('');
        },
        'error-callback': () => {
          if (!cancelled) setTurnstileToken('');
        },
      });
    };

    if (window.turnstile) {
      renderWidget();
    } else {
      const scriptId = 'cf-turnstile-script';
      let script = document.getElementById(scriptId) as HTMLScriptElement | null;
      const onLoad = () => renderWidget();
      if (!script) {
        script = document.createElement('script');
        script.id = scriptId;
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        script.async = true;
        script.defer = true;
        script.addEventListener('load', onLoad);
        document.head.appendChild(script);
      } else {
        script.addEventListener('load', onLoad);
      }
      return () => {
        cancelled = true;
        script?.removeEventListener('load', onLoad);
        if (turnstileWidgetIdRef.current && window.turnstile) {
          try {
            window.turnstile.remove(turnstileWidgetIdRef.current);
          } catch {
            // Ignore cleanup errors
          }
          turnstileWidgetIdRef.current = null;
        }
      };
    }

    return () => {
      cancelled = true;
      if (turnstileWidgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(turnstileWidgetIdRef.current);
        } catch {
          // Ignore cleanup errors
        }
        turnstileWidgetIdRef.current = null;
      }
    };
  }, [turnstileActive, turnstileSiteKey]);

  const clearFieldError = (field: string) => {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const resetTurnstileWidget = () => {
    if (!turnstileActive) return;
    setTurnstileToken('');
    if (turnstileWidgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(turnstileWidgetIdRef.current);
      } catch {
        // Ignore reset errors
      }
    }
  };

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
      const res = await storefrontFetch('/storefront/coupons/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, subtotalPaisa: cartSubtotalPaisa }),
      });
      const data = await parseJsonResponse<{
        valid?: boolean;
        error?: string;
        coupon?: {
          code: string;
          discountType: 'percentage' | 'fixed' | 'free_shipping';
          discountValue: number;
          minSpendPaisa: number;
        };
      }>(res);
      if (!res.ok || !data?.valid || !data.coupon) {
        setAppliedCoupon(null);
        setCouponFeedback(data?.error || 'Coupon is invalid or expired.');
        return;
      }
      setAppliedCoupon(data.coupon);
      setCouponFeedback(`Coupon ${data.coupon.code} applied.`);
    } catch (err) {
      setCouponFeedback(toFriendlyNetworkError(err, 'Could not validate coupon right now.'));
    }
  };

  const handleProofUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingProof(true);
    setSubmitError(null);
    clearFieldError('proof');
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await storefrontFetch('/storefront/payment-proof', {
        method: 'POST',
        body: formData,
      });
      const data = await parseJsonResponse<{ mediaAssetId?: string; error?: string }>(res);
      if (!res.ok || !data?.mediaAssetId) {
        throw new Error(data?.error || 'Upload failed. Please try a PNG, JPG, or WebP screenshot.');
      }
      setProofMediaId(data.mediaAssetId);
      setProofFilename(file.name);
    } catch (err) {
      const msg = toFriendlyNetworkError(err, 'Unable to upload payment screenshot.');
      setFieldErrors((prev) => ({ ...prev, proof: msg }));
      setSubmitError(msg);
    } finally {
      setUploadingProof(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitError(null);

    const nextErrors: Record<string, string> = {};

    if (cart.length === 0) {
      setSubmitError('Your cart is empty.');
      return;
    }
    if (cartCount > orderLimits.maxTotalUnitsPerOrder) {
      setSubmitError(`Maximum ${orderLimits.maxTotalUnitsPerOrder} pieces allowed per order.`);
      return;
    }

    const firstCheck = validatePersonName(firstName, 'First name');
    if (!firstCheck.ok) nextErrors.firstName = firstCheck.error || 'Please enter a valid first name.';

    const lastCheck = validatePersonName(lastName, 'Last name');
    if (!lastCheck.ok) nextErrors.lastName = lastCheck.error || 'Please enter a valid last name.';

    const phoneCheck = validatePakistaniPhone(phone);
    if (!phoneCheck.ok) {
      nextErrors.phone = phoneCheck.error || 'Please enter a valid Pakistani mobile number.';
    }

    const emailCheck = validateEmail(email, false);
    if (!emailCheck.ok) nextErrors.email = emailCheck.error || 'Please enter a valid email address.';

    const addrCheck = validateStreetAddress(addressLine1);
    if (!addrCheck.ok) {
      nextErrors.addressLine1 = addrCheck.error || 'Please enter a complete street address.';
    }

    const cityCheck = validateCity(city);
    if (!cityCheck.ok) nextErrors.city = cityCheck.error || 'Please enter a valid city.';

    const normalizedProv = normalizePakistanProvince(province);
    if (!normalizedProv) {
      nextErrors.province = 'Please select a valid Pakistani province or territory.';
    }

    const postalCheck = validatePostalCode(postalCode);
    if (!postalCheck.ok) nextErrors.postalCode = postalCheck.error || 'Postal code must be 5 digits.';

    const txCheck = validateTransactionRef(transactionReference);
    if (!txCheck.ok) nextErrors.transactionReference = txCheck.error || 'Invalid transaction reference.';

    if (paymentMethod === 'COD' && codExceeded) {
      nextErrors.paymentMethod = `Cash on Delivery is available up to ${formatPKR(orderLimits.maxCodOrderPaisa)}. Please choose an online payment method.`;
    }
    if (selectedMethodConfig?.requiresProof && !proofMediaId) {
      nextErrors.proof = 'Please upload your payment screenshot before placing this order.';
    }

    if (!bundle.featureFlags.returnsWorkflowEnabled && !acceptedPolicy) {
      nextErrors.acceptedPolicy =
        'Please acknowledge the No Returns & Exchange Policy before placing your order.';
    }

    if (turnstileActive && !turnstileToken) {
      nextErrors.turnstile = 'Please complete the human verification check before placing your order.';
    }

    const errorMessages = Object.values(nextErrors);
    if (errorMessages.length > 0) {
      setFieldErrors(nextErrors);
      setSubmitError(errorMessages[0]);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      const res = await storefrontFetch('/storefront/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          idempotencyKey,
          hpContact,
          formStartedAt: formStartedAtRef.current,
          turnstileToken: turnstileActive ? turnstileToken : undefined,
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

      const data = await parseJsonResponse<{ order?: OrderRecord; error?: string }>(res);
      if (!res.ok || !data?.order) {
        resetTurnstileWidget();
        throw new Error(
          data?.error ||
            (!res.ok && res.status >= 500
              ? NETWORK_ERROR_MESSAGE
              : 'Checkout could not be completed. Stock was not deducted.')
        );
      }

      clearCart();
      navigate(`/order-confirmed/${encodeURIComponent(data.order.orderNumber)}`, {
        state: { order: data.order },
      });
    } catch (err) {
      resetTurnstileWidget();
      setSubmitError(
        toFriendlyNetworkError(err, 'Unable to submit order right now. Please try again.')
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (cart.length === 0) {
    return (
      <div className="relative z-10 max-w-[1280px] mx-auto px-4 sm:px-8 py-20 text-center space-y-4">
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

  const inputClass = (field: string) =>
    `w-full h-11 px-3 bg-[#050505] border text-sm text-white placeholder:text-[#52525B] focus:outline-none focus:border-white ${
      fieldErrors[field] ? 'border-[#EF4444]' : 'border-[#27272A]'
    }`;

  return (
    <div
      style={{ maxWidth: `${bundle.theme.contentMaxWidthPx}px` }}
      className="relative z-10 mx-auto px-4 sm:px-8 py-10 space-y-6"
    >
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

      <form onSubmit={handleSubmit} noValidate className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Non-autofilled honeypot field to block automated spam bots */}
        <div className="sr-only" aria-hidden="true">
          <input
            id="eth_hp_contact"
            type="text"
            name="eth_hp_contact"
            tabIndex={-1}
            autoComplete="new-password"
            readOnly
            value={hpContact}
          />
        </div>

        {/* Left Checkout Form */}
        <div className="lg:col-span-7 space-y-6">
          {submitError && (
            <div
              ref={topErrorRef}
              role="alert"
              className="border border-[#EF4444]/60 bg-[#EF4444]/10 p-4 flex items-start gap-2.5 text-sm text-[#FCA5A5]"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{submitError}</span>
            </div>
          )}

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
                  maxLength={50}
                  value={firstName}
                  onChange={(e) => {
                    setFirstName(e.target.value);
                    clearFieldError('firstName');
                  }}
                  aria-invalid={Boolean(fieldErrors.firstName)}
                  className={inputClass('firstName')}
                />
                {fieldErrors.firstName && (
                  <p className="text-xs text-[#FCA5A5]">{fieldErrors.firstName}</p>
                )}
              </div>
              <div className="space-y-1.5">
                <label htmlFor="chk-last" className="block text-xs text-[#D4D4D8]">Last Name *</label>
                <input
                  id="chk-last"
                  type="text"
                  maxLength={50}
                  value={lastName}
                  onChange={(e) => {
                    setLastName(e.target.value);
                    clearFieldError('lastName');
                  }}
                  aria-invalid={Boolean(fieldErrors.lastName)}
                  className={inputClass('lastName')}
                />
                {fieldErrors.lastName && (
                  <p className="text-xs text-[#FCA5A5]">{fieldErrors.lastName}</p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="chk-phone" className="block text-xs text-[#D4D4D8]">Phone Number *</label>
                <input
                  id="chk-phone"
                  type="tel"
                  maxLength={22}
                  placeholder="03XX-XXXXXXX"
                  value={phone}
                  onChange={(e) => {
                    setPhone(e.target.value);
                    clearFieldError('phone');
                  }}
                  aria-invalid={Boolean(fieldErrors.phone)}
                  className={inputClass('phone')}
                />
                {fieldErrors.phone && (
                  <p className="text-xs text-[#FCA5A5]">{fieldErrors.phone}</p>
                )}
              </div>
              <div className="space-y-1.5">
                <label htmlFor="chk-email" className="block text-xs text-[#D4D4D8]">Email (Optional)</label>
                <input
                  id="chk-email"
                  type="email"
                  maxLength={160}
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    clearFieldError('email');
                  }}
                  aria-invalid={Boolean(fieldErrors.email)}
                  className={inputClass('email')}
                />
                {fieldErrors.email && (
                  <p className="text-xs text-[#FCA5A5]">{fieldErrors.email}</p>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="chk-addr1" className="block text-xs text-[#D4D4D8]">Address Line 1 *</label>
              <input
                id="chk-addr1"
                type="text"
                maxLength={220}
                placeholder="House/Flat #, Street, Block / Area"
                value={addressLine1}
                onChange={(e) => {
                  setAddressLine1(e.target.value);
                  clearFieldError('addressLine1');
                }}
                aria-invalid={Boolean(fieldErrors.addressLine1)}
                className={inputClass('addressLine1')}
              />
              {fieldErrors.addressLine1 && (
                <p className="text-xs text-[#FCA5A5]">{fieldErrors.addressLine1}</p>
              )}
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
                  maxLength={60}
                  value={city}
                  onChange={(e) => {
                    setCity(e.target.value);
                    clearFieldError('city');
                  }}
                  aria-invalid={Boolean(fieldErrors.city)}
                  className={inputClass('city')}
                />
                {fieldErrors.city && (
                  <p className="text-xs text-[#FCA5A5]">{fieldErrors.city}</p>
                )}
              </div>
              <div className="space-y-1.5">
                <label htmlFor="chk-prov" className="block text-xs text-[#D4D4D8]">Province *</label>
                <select
                  id="chk-prov"
                  value={province}
                  onChange={(e) => {
                    setProvince(e.target.value);
                    clearFieldError('province');
                  }}
                  aria-invalid={Boolean(fieldErrors.province)}
                  className={inputClass('province')}
                >
                  {PAKISTAN_PROVINCES.map((p) => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </select>
                {fieldErrors.province && (
                  <p className="text-xs text-[#FCA5A5]">{fieldErrors.province}</p>
                )}
              </div>
              <div className="space-y-1.5">
                <label htmlFor="chk-post" className="block text-xs text-[#D4D4D8]">Postal Code (Optional)</label>
                <input
                  id="chk-post"
                  type="text"
                  maxLength={5}
                  placeholder="75500"
                  value={postalCode}
                  onChange={(e) => {
                    setPostalCode(e.target.value);
                    clearFieldError('postalCode');
                  }}
                  aria-invalid={Boolean(fieldErrors.postalCode)}
                  className={inputClass('postalCode')}
                />
                {fieldErrors.postalCode && (
                  <p className="text-xs text-[#FCA5A5]">{fieldErrors.postalCode}</p>
                )}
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

            {fieldErrors.paymentMethod && (
              <p className="text-xs text-[#FCA5A5]">{fieldErrors.paymentMethod}</p>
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
                    <div className="flex items-center gap-3 min-h-[24px]">
                      <input
                        type="radio"
                        name="paymentMethod"
                        disabled={isDisabled}
                        checked={selected}
                        onChange={() => {
                          setPaymentMethod(pm.method);
                          clearFieldError('paymentMethod');
                        }}
                        className="sr-only peer"
                      />
                      <span
                        aria-hidden="true"
                        className={`w-4 h-4 shrink-0 rounded-full border flex items-center justify-center transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-white peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-[#0B0B0D] ${
                          selected ? 'border-white bg-[#0B0B0D]' : 'border-[#71717A] bg-[#0B0B0D]'
                        }`}
                      >
                        {selected && <span className="w-2 h-2 rounded-full bg-white" />}
                      </span>
                      <span className="text-sm font-medium text-white">{pm.label}</span>
                    </div>
                    {selected && !isDisabled && (
                      <div className="mt-3 pl-7 space-y-3 text-xs text-[#D4D4D8]">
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
                    onChange={(e) => {
                      setTransactionReference(e.target.value);
                      clearFieldError('transactionReference');
                    }}
                    placeholder="e.g. TXN-98421023 or TID:98765"
                    aria-invalid={Boolean(fieldErrors.transactionReference)}
                    className={inputClass('transactionReference')}
                  />
                  {fieldErrors.transactionReference && (
                    <p className="text-xs text-[#FCA5A5]">{fieldErrors.transactionReference}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs text-[#D4D4D8]">
                    Upload Payment Screenshot * (PNG, JPG, WebP · max 5MB)
                  </label>
                  <label
                    className={`flex items-center justify-center gap-2 h-12 border border-dashed bg-[#050505] text-xs text-[#D4D4D8] hover:border-white cursor-pointer px-4 ${
                      fieldErrors.proof ? 'border-[#EF4444]' : 'border-[#52525B]'
                    }`}
                  >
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
                  {fieldErrors.proof && (
                    <p className="text-xs text-[#FCA5A5]">{fieldErrors.proof}</p>
                  )}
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
            <div
              className={`border bg-[#0B0B0D] p-5 space-y-3 ${
                fieldErrors.acceptedPolicy ? 'border-[#EF4444]' : 'border-[#27272A]'
              }`}
            >
              <h3 className="text-xs tracking-[0.14em] uppercase text-white font-semibold">
                {t('checkout.noReturnsTitle', 'No Returns or Exchanges Policy')}
              </h3>
              <p className="text-xs text-[#A1A1AA] leading-relaxed">
                {t('checkout.noReturnsText')}
              </p>

              <div>
                <input
                  id="accept-no-returns-policy"
                  type="checkbox"
                  checked={acceptedPolicy}
                  onChange={(e) => {
                    setAcceptedPolicy(e.target.checked);
                    clearFieldError('acceptedPolicy');
                  }}
                  aria-invalid={Boolean(fieldErrors.acceptedPolicy)}
                  className="sr-only peer"
                />
                <label
                  htmlFor="accept-no-returns-policy"
                  className="flex items-start gap-3 min-h-[44px] py-1.5 text-xs text-[#F5F5F5] cursor-pointer select-none peer-focus-visible:outline peer-focus-visible:outline-1 peer-focus-visible:outline-white peer-focus-visible:outline-offset-2"
                >
                  <span
                    aria-hidden="true"
                    className={`w-5 h-5 shrink-0 flex items-center justify-center border transition-colors ${
                      acceptedPolicy
                        ? 'bg-white border-white text-[#050505]'
                        : fieldErrors.acceptedPolicy
                          ? 'bg-[#0B0B0D] border-[#EF4444] text-transparent'
                          : 'bg-[#0B0B0D] border-[#71717A] text-transparent'
                    }`}
                  >
                    {acceptedPolicy && <Check className="w-3.5 h-3.5 stroke-[3]" aria-hidden="true" />}
                  </span>
                  <span className="leading-snug pt-0.5">
                    {t('checkout.noReturnsCheckbox', 'I have read and accept the Returns & Exchange Policy.')}
                  </span>
                </label>
              </div>

              {fieldErrors.acceptedPolicy && (
                <p className="text-xs text-[#FCA5A5]">{fieldErrors.acceptedPolicy}</p>
              )}

              <div>
                <Link
                  to="/returns-policy"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block text-[11px] text-[#A1A1AA] hover:text-white underline underline-offset-2"
                >
                  Read full policy
                </Link>
              </div>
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
                  <MediaImage
                    src={item.imageUrl}
                    alt={item.name}
                    loading="lazy"
                    decoding="async"
                    optimizeWidth={200}
                    className="w-full h-full object-cover"
                  />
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
                className="h-10 px-4 border border-[#71717A] text-xs uppercase tracking-wider text-white hover:bg-white hover:text-black transition-colors cursor-pointer"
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

          {turnstileActive && (
            <div className="space-y-1.5">
              <div ref={turnstileContainerRef} className="min-h-[65px]" />
              {fieldErrors.turnstile && (
                <p className="text-xs text-[#FCA5A5]">{fieldErrors.turnstile}</p>
              )}
            </div>
          )}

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
