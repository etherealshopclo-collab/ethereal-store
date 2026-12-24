export type AppEnv = 'development' | 'production';

export type OrderFulfilmentStatus = 'Confirmed' | 'Packed' | 'Shipped' | 'Delivered' | 'Cancelled';
export type PaymentMethodType = 'COD' | 'JazzCash' | 'Easypaisa' | 'BankTransfer';
export type PaymentStatus = 'Unpaid' | 'Pending Verification' | 'Verified' | 'Rejected' | 'Refunded';

export type AdminRole = 'Owner' | 'Admin' | 'Product Manager' | 'Order Manager';

export interface MediaAsset {
  id: string;
  key: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  sha256: string;
  altText: string;
  focalPoint: string;
  objectFit: 'cover' | 'contain';
  mobileKey?: string | null;
  mobileUrl?: string | null;
  storageProvider?: 'cloudinary' | 'b2_private' | 'local';
  cloudinaryPublicId?: string | null;
  createdAt: string;
  archivedAt?: string | null;
}

export interface MediaUsageRef {
  entityType: 'product' | 'page_section' | 'site_setting' | 'order_proof';
  entityId: string;
  label: string;
}

export interface ProductVariant {
  id: string;
  productId: string;
  size: string;
  color: string | null;
  sku: string;
  stock: number;
  reservedStock: number;
  soldCount: number;
  lowStockThreshold: number;
  isActive: boolean;
}

export interface ProductImage {
  id: string;
  productId: string;
  mediaAssetId: string;
  url: string;
  altText: string;
  role: 'front' | 'back' | 'detail' | 'gallery';
  sortOrder: number;
  focalPoint: string;
}

export interface ProductReview {
  id: string;
  productId: string;
  reviewerName: string;
  rating: number;
  comment: string;
  verifiedPurchase: boolean;
  isApproved: boolean;
  createdAt: string;
}

export interface Product {
  id: string;
  name: string;
  slug: string;
  description: string;
  pricePaisa: number;
  salePricePaisa: number | null;
  costPaisa: number | null;
  sku: string;
  tags: string[];
  categoryId: string | null;
  status: 'draft' | 'published' | 'archived';
  isFeatured: boolean;
  specs: string[];
  seoTitle: string;
  seoDescription: string;
  variants: ProductVariant[];
  images: ProductImage[];
  reviews: ProductReview[];
  createdAt: string;
  updatedAt: string;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string;
  isActive: boolean;
  sortOrder: number;
}

export interface ThemeTokens {
  bgPrimary: string;
  bgSecondary: string;
  bgSurface: string;
  bgHeader: string;
  bgFooter: string;
  bgCard: string;
  bgProductStage: string;
  textPrimary: string;
  textMuted: string;
  textInverse: string;
  accent: string;
  borderSubtle: string;
  borderStrong: string;
  btnPrimaryBg: string;
  btnPrimaryText: string;
  btnPrimaryHoverBg: string;
  btnOutlineBorder: string;
  btnOutlineText: string;
  btnOutlineHoverBg: string;
  btnOutlineHoverText: string;
  saleBadgeBg: string;
  saleBadgeText: string;
  statusSuccess: string;
  statusWarning: string;
  statusError: string;
  statusInfo: string;
  fontHeading: string;
  fontBody: string;
  fontButton: string;
  headingScale: number;
  bodySizePx: number;
  letterSpacingDisplay: string;
  contentMaxWidthPx: number;
  headerHeightPx: number;
  logoHeightPx: number;
  buttonRadiusPx: number;
  buttonBorderWidthPx: number;
  cardRadiusPx: number;
  shopGridColumnsDesktop: 2 | 3 | 4;
  productImageAspectRatio: '1/1' | '4/5' | '4/3';
}

export interface NavLinkItem {
  id: string;
  label: string;
  href: string;
  openInNewTab?: boolean;
  visible: boolean;
  children?: NavLinkItem[];
}

export interface FooterColumn {
  id: string;
  title: string;
  links: { id: string; label: string; href: string }[];
}

export interface HeaderConfig {
  sticky: boolean;
  showAnnouncementBar: boolean;
  announcementText: string;
  announcementHref: string;
  showSearchIcon: boolean;
  showCartIcon: boolean;
  desktopLogoMediaId: string | null;
  mobileLogoMediaId: string | null;
  faviconMediaId: string | null;
  navLinks: NavLinkItem[];
}

export interface FooterConfig {
  tagline: string;
  copyrightText: string;
  instagramUrl: string;
  tiktokUrl: string;
  youtubeUrl: string;
  whatsappNumber: string;
  showNewsletter: boolean;
  columns: FooterColumn[];
  trustStrip: {
    visible: boolean;
    items: {
      id: string;
      icon: 'truck' | 'shield' | 'star';
      title: string;
      subtitle: string;
    }[];
  };
}

export type PageSectionType =
  | 'hero'
  | 'featured_products'
  | 'new_arrivals'
  | 'promo_banner'
  | 'product_collection'
  | 'brand_intro'
  | 'image_text'
  | 'newsletter'
  | 'testimonials'
  | 'faq'
  | 'custom_content'
  | 'spacer';

export interface PageSection {
  id: string;
  type: PageSectionType;
  visible: boolean;
  visibleDesktop: boolean;
  visibleMobile: boolean;
  order: number;
  eyebrow?: string;
  heading?: string;
  subheading?: string;
  body?: string;
  ctaLabel?: string;
  ctaHref?: string;
  secondaryCtaLabel?: string;
  secondaryCtaHref?: string;
  backgroundMediaId?: string | null;
  backgroundMobileMediaId?: string | null;
  backgroundFocalPoint?: string;
  backgroundFit?: 'cover' | 'contain';
  foregroundMediaId?: string | null;
  productIds?: string[];
  maxProducts?: number;
  columnsDesktop?: 2 | 3 | 4;
  paddingTopPx?: number;
  paddingBottomPx?: number;
  overlayOpacity?: number;
  textAlign?: 'left' | 'center' | 'right';
  faqItems?: { id: string; question: string; answer: string }[];
  customHtmlSafeText?: string;
  spacerHeightPx?: number;
  // Scroll-driven "Katana Split, Falling Ash & Marquee" Hero intro configuration (backward-compatible JSON)
  sliceAnimationEnabled?: boolean;
  frontMediaMode?: 'image' | 'text';
  frontImageUrl?: string;
  frontImageAlt?: string;
  frontText?: string;
  frontLogoMaxWidthDesktop?: number;
  frontLogoMaxWidthMobile?: number;
  frontLogoOffsetY?: number;
  heroLogoImageUrl?: string;
  heroLogoAlt?: string;
  heroLogoMaxWidthDesktop?: number;
  heroLogoMaxWidthMobile?: number;
  heroLogoOffsetY?: number;
  katanaEnabled?: boolean;
  katanaFlash?: boolean;
  screenShake?: boolean;
  sparkCount?: number;
  splitDistanceVw?: number;
  revealBackgroundImageUrl?: string;
  revealBackgroundMobileImageUrl?: string;
  revealOverlayOpacity?: number;
  revealBackgroundBlurPx?: number;
  revealBackgroundParallax?: boolean;
  scrollCueText?: string;
  katanaFlashEnabled?: boolean;
  screenShakeEnabled?: boolean;
  dustIntensity?: 'low' | 'medium' | 'high';
  ambientAshEnabled?: boolean;
  ashEnabled?: boolean;
  ashCount?: number;
  ashSpeed?: number;
  ashWind?: number;
  ashOpacity?: number;
  marqueeEnabled?: boolean;
  marqueeSpeedSeconds?: number;
  marqueeItems?: string[];
}

export interface StorefrontPage {
  id: string;
  slug: string;
  title: string;
  pageType: 'system' | 'custom';
  isPublished: boolean;
  seoTitle: string;
  seoDescription: string;
  ogImageMediaId: string | null;
  bannerMediaId: string | null;
  bannerMobileMediaId: string | null;
  bannerTitle: string;
  bannerSubtitle: string;
  sections: PageSection[];
}

export type ContentStrings = Record<string, string>;

export interface FeatureFlags {
  categoriesEnabled: boolean;
  customVariantsEnabled: boolean;
  returnsWorkflowEnabled: boolean;
  abandonedCartEnabled: boolean;
  orderNotesEnabled: boolean;
  customerReviewsEnabled: boolean;
  staffManagementEnabled: boolean;
  maintenanceMode: boolean;
  googleLoginEnabled: boolean;
  twoFactorRequired: boolean;
}

export interface ShippingZone {
  id: string;
  name: string;
  cityMatch: string | null;
  ratePaisa: number;
  estimatedDaysMin: number;
  estimatedDaysMax: number;
  estimateDisclaimer: string;
  isDefault: boolean;
  isActive: boolean;
}

export interface PaymentMethodConfig {
  method: PaymentMethodType;
  label: string;
  enabled: boolean;
  instructions: string;
  accountTitle: string;
  accountNumber: string;
  requiresProof: boolean;
}

export type NtfyPriority = 'default' | 'high' | 'urgent';

export interface NtfySettings {
  enabled: boolean;
  serverUrl: string;
  topic: string;
  adminOrdersUrl: string;
  notifyOnNewOrder: boolean;
  notifyOnCustomerCancel: boolean;
  priority: NtfyPriority;
}

export interface OrderLimitsSettings {
  maxQtyPerVariant: number;
  maxTotalUnitsPerOrder: number;
  maxCodOrderPaisa: number;
  maxPendingCodOrdersPerPhone: number;
  repeatOrderCooldownMinutes: number;
  turnstileEnabled: boolean;
  turnstileSiteKey: string;
}

export interface PublicOrderLimits {
  maxQtyPerVariant: number;
  maxTotalUnitsPerOrder: number;
  maxCodOrderPaisa: number;
  turnstileEnabled: boolean;
  turnstileSiteKey: string;
}

export interface SiteBundle {
  versionId: string;
  versionNumber: number;
  status: 'draft' | 'published';
  publishedAt: string | null;
  publishedBy: string | null;
  theme: ThemeTokens;
  header: HeaderConfig;
  footer: FooterConfig;
  content: ContentStrings;
  pages: StorefrontPage[];
  mediaMap: Record<string, MediaAsset>;
  featureFlags: FeatureFlags;
  shippingZones: ShippingZone[];
  paymentMethods: PaymentMethodConfig[];
  ntfy?: NtfySettings;
  orderLimits?: OrderLimitsSettings;
  storeMeta: {
    brandName: string;
    instagramHandle: string;
    location: string;
    currency: 'PKR';
    timezone: 'Asia/Karachi';
    country: 'Pakistan';
    returnsPolicyVersion: string;
    contactEmail: string;
  };
}

export interface CartItemInput {
  productId: string;
  variantId: string;
  quantity: number;
}

export interface CheckoutPayload {
  idempotencyKey: string;
  firstName: string;
  lastName: string;
  phone: string;
  email?: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  province: string;
  postalCode?: string;
  country: string;
  orderNotes?: string;
  paymentMethod: PaymentMethodType;
  transactionReference?: string;
  paymentProofMediaId?: string | null;
  couponCode?: string;
  acceptedNoReturnsPolicy: boolean;
  items: CartItemInput[];
  // Anti-bot fields (optional for backward compatibility)
  hpContact?: string;
  website?: string;
  formStartedAt?: number;
  turnstileToken?: string;
}

export interface TrackedOrderRecord {
  orderNumber: string;
  customerLabel: string;
  city: string;
  province: string;
  fulfilmentStatus: OrderFulfilmentStatus;
  paymentMethod: PaymentMethodType;
  paymentStatus: PaymentStatus;
  subtotalPaisa: number;
  discountPaisa: number;
  deliveryPaisa: number;
  totalPaisa: number;
  courierName: string | null;
  trackingNumber: string | null;
  cancellationReason: string | null;
  receivedAt: string;
  retentionEligibleAt: string;
  deliveredAt: string | null;
  items: Array<{
    id: string;
    productName: string;
    variantSize: string;
    variantColor: string | null;
    quantity: number;
    lineTotalPaisa: number;
  }>;
}

export interface OrderItem {
  id: string;
  orderId: string;
  productId: string | null;
  variantId: string | null;
  productName: string;
  variantSize: string;
  variantColor: string | null;
  sku: string;
  unitPricePaisa: number;
  quantity: number;
  lineTotalPaisa: number;
  imageUrl: string;
}

export interface OrderHold {
  id: string;
  orderId: string;
  holdType: 'pending_payment' | 'pending_refund' | 'dispute' | 'fraud_review' | 'legal_accounting';
  reason: string;
  createdAt: string;
  createdBy: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
  resolutionNotes: string | null;
}

export interface OrderRecord {
  id: string;
  orderNumber: string;
  customerId: string | null;
  firstName: string;
  lastName: string;
  phone: string;
  email: string | null;
  addressLine1: string;
  addressLine2: string | null;
  city: string;
  province: string;
  postalCode: string | null;
  country: string;
  orderNotes: string | null;
  fulfilmentStatus: OrderFulfilmentStatus;
  paymentMethod: PaymentMethodType;
  paymentStatus: PaymentStatus;
  transactionReference: string | null;
  paymentProofMediaId: string | null;
  paymentProofUrl: string | null;
  subtotalPaisa: number;
  discountPaisa: number;
  deliveryPaisa: number;
  totalPaisa: number;
  couponCode: string | null;
  policyVersionAccepted: string;
  duplicateWarning: string | null;
  courierName: string | null;
  trackingNumber: string | null;
  cancellationReason: string | null;
  receivedAt: string;
  retentionEligibleAt: string;
  deliveredAt: string | null;
  items: OrderItem[];
  holds: OrderHold[];
}

export interface Coupon {
  id: string;
  code: string;
  discountType: 'percentage' | 'fixed' | 'free_shipping';
  discountValue: number;
  minSpendPaisa: number;
  maxUses: number | null;
  perCustomerLimit?: number | null;
  usedCount: number;
  expiresAt: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface StorageReport {
  d1EstimatedBytes: number;
  d1EstimatedMb: number;
  d1TargetMb: number;
  d1VerifiedLimitMb: number | null;
  d1LimitNote: string;
  d1WarningLevel: 'normal' | 'monitor' | 'warning' | 'review' | 'strong_warning' | 'critical' | 'emergency';
  mediaProvider: 'cloudinary' | 'local_parity';
  mediaAssetsCount: number;
  mediaEstimatedBytes: number;
  mediaEstimatedMb: number;
  mediaLimitNote: string;
  b2BucketName: string;
  b2Configured: boolean;
  b2EstimatedBytes: number;
  b2EstimatedMb: number;
  b2VerifiedLimitMb: number | null;
  b2WarningLevel: 'normal' | 'warning' | 'strong_warning' | 'critical';
  b2LimitNote: string;
  b2BackupsCount: number;
  b2ProofsCount: number;
  safeModeActive: boolean;
  lastCheckedAt: string;
  tableCounts: Record<string, number>;
  lastBackupAt: string | null;
  lastBackupStatus: string | null;
  lastRetentionRunAt: string | null;
  pendingHoldCount: number;
}
