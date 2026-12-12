export function pkrToPaisa(pkr: number): number {
  if (!Number.isFinite(pkr)) return 0;
  return Math.max(0, Math.round(pkr * 100));
}

export function paisaToPkr(paisa: number): number {
  if (!Number.isFinite(paisa)) return 0;
  return Math.round(paisa) / 100;
}

export function formatPKR(paisa: number): string {
  const safePaisa = Number.isFinite(paisa) ? Math.max(0, Math.round(paisa)) : 0;
  const wholePkr = Math.round(safePaisa / 100);
  return `Rs. ${wholePkr.toLocaleString('en-PK')}`;
}

export function effectiveUnitPricePaisa(pricePaisa: number, salePricePaisa: number | null): number {
  if (salePricePaisa !== null && Number.isFinite(salePricePaisa) && salePricePaisa >= 0 && salePricePaisa < pricePaisa) {
    return Math.round(salePricePaisa);
  }
  return Math.max(0, Math.round(pricePaisa));
}

export function calculateOrderTotals(params: {
  subtotalPaisa: number;
  deliveryPaisa: number;
  discountType?: 'percentage' | 'fixed' | 'free_shipping' | null;
  discountValue?: number;
  minSpendPaisa?: number;
}): {
  subtotalPaisa: number;
  discountPaisa: number;
  deliveryPaisa: number;
  totalPaisa: number;
} {
  const subtotalPaisa = Math.max(0, Math.round(params.subtotalPaisa));
  let deliveryPaisa = Math.max(0, Math.round(params.deliveryPaisa));
  let discountPaisa = 0;

  const meetsMinSpend =
    params.minSpendPaisa === undefined || subtotalPaisa >= Math.max(0, params.minSpendPaisa);

  if (meetsMinSpend && params.discountType) {
    if (params.discountType === 'percentage') {
      const pct = Math.min(100, Math.max(0, params.discountValue ?? 0));
      discountPaisa = Math.round((subtotalPaisa * pct) / 100);
    } else if (params.discountType === 'fixed') {
      discountPaisa = Math.min(subtotalPaisa, Math.max(0, Math.round(params.discountValue ?? 0)));
    } else if (params.discountType === 'free_shipping') {
      deliveryPaisa = 0;
    }
  }

  discountPaisa = Math.min(subtotalPaisa, Math.max(0, discountPaisa));
  const totalPaisa = Math.max(0, subtotalPaisa - discountPaisa + deliveryPaisa);

  return {
    subtotalPaisa,
    discountPaisa,
    deliveryPaisa,
    totalPaisa,
  };
}
