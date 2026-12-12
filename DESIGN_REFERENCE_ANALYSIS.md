# ETHEREAL — Design Reference Analysis

## 1. Attachment Mapping & Page Identification
| Attachment File | Identified Page | Viewport | Primary Role |
|---|---|---|---|
| `file_000000009afc8211baaa10139a1b4976_7ed28606.png` | **Home Page** | Desktop (~1:1 square presentation of desktop canvas) | Hero artwork, brand statement, 2 featured products |
| `file_0000000093a48211a2f89d80eced240f_b4a5dc5b.png` | **Shop Page** | Desktop | Banner hero, breadcrumb, 4-column product catalog grid |
| `file_00000000aa548211a1c9e95aa62d3711_8be0b082.png` | **Product Details (PDP)** | Desktop | Gallery + 3 thumbnails, specs, size/qty, Add to Cart & Buy Now |
| `file_00000000737482119ed1c15c3f17340c_f7bf0a36.png` | **Cart Page** | Desktop | Line-item table, quantity steppers, Clear Cart, Order Summary |

---

## 2. Shared Design Tokens & Visual Language
- **Colour Palette (Monochrome Dark Editorial)**:
  - Page canvas: `#050505` / `#080808` (near-pure black)
  - Header & Footer bar: `#000000` with `1px solid #1F1F23` hairline borders
  - Card / Panel surface: `#0D0D0E` / `#121214` (subtle dark charcoal with `90–95%` opacity over backdrop where applicable)
  - Card inner product photo surface: `#141416`–`#1B1B1E` dark studio gradient backdrop
  - Structural hairline borders: `#27272A` / `#3F3F46`
  - Primary text: `#F5F5F5` / `#FFFFFF`
  - Secondary / muted text: `#A1A1AA` / `#D4D4D8`
  - Primary solid button (PDP `ADD TO CART`, Cart `PROCEED TO CHECKOUT`): `#EBEBEB` fill with `#0A0A0A` dark text, `0px` (sharp) or `2px` crisp border-radius
  - Secondary outlined button (Home `SHOP NOW`, Cards `ADD TO CART`, PDP `BUY NOW`, Cart `CONTINUE SHOPPING`): transparent fill, `1px solid #71717A`–`#A1A1AA`, `#F5F5F5` text, sharp rectangular geometry
  - Semantic accent (ratings when real reviews exist): `#EAB308` (gold stars)
- **Typography**:
  - Display / Headings / Brand Wordmark / Card Titles / Prices: Editorial serif (`Cinzel` / `Cormorant Garamond` pairing — specifically `Cinzel` for `ETHEREAL` wordmark & uppercase display headers like `STREETWEAR BUILT DIFFERENT.` and `Cormorant Garamond` / serif for product titles and body accents, ensuring high legibility).
  - UI / Navigation / Specs / Micro-labels: Clean geometric sans-serif (`Plus Jakarta Sans` / `Inter`-free clean sans) with tabular numerals for prices (`Rs. 1,800`), counts, and subtotals.
- **Top Bar (Shared Across All Pages)**:
  - Left zone: `Shop`, `About`, `Contact` (single-line text links)
  - Center zone: `ETHEREAL` centered serif wordmark
  - Right zone: Search icon button (opens search overlay/bar), Cart icon with live numeric count (`0`, `2`), Mobile/Drawer menu icon (`≡`)
- **Trust Strip (Shared Above Footer)**:
  - 3 equal columns separated by vertical hairline dividers (`1px solid #27272A`):
    1. Truck icon — `FAST DELIVERY` / `Based in Karachi`
    2. Shield check icon — `SECURE PAYMENTS` / `JazzCash / Easypaisa`
    3. Star icon — `PREMIUM QUALITY` / `(240 GSM)`
  - All copy and icons editable via Admin Storefront Content / Trust Strip settings.
- **Footer (Shared Across All Pages)**:
  - Left: `ETHEREAL` wordmark
  - Center: `Designed to stand apart.`
  - Right: Instagram (`@ethere4l.clo`), TikTok, YouTube links + `© 2026 ETHEREAL. All rights reserved.` (editable via Admin Header/Footer Designer).

---

## 3. Page-by-Page Reference Breakdown

### A. Home Page
- **Full-Bleed Hero + Atmospheric Backdrop**: Dark monochrome anime character + chains + gothic cathedral architecture artwork spanning behind hero and featured section.
  - **Replaceable Media Requirement**: Stored in R2/media library (`hero_home_desktop`, `hero_home_mobile`, focal point, cover/contain, fallback).
- **Hero Left Overlay**:
  - 4-point star/sigil mark (`editable media/SVG`)
  - Wordmark `ETHEREAL`
  - Headline `STREETWEAR BUILT DIFFERENT.`
  - Tagline `Designed to stand apart.`
  - Outlined button `SHOP NOW →` (navigates to `/shop`)
- **Divider + Section Header**:
  - Horizontal rule with centered `WEAR THE DARKNESS`
  - Sub-heading `— FEATURED PRODUCTS —`
- **Featured Products Section**:
  - Initially **2 centered product cards** matching reference (`The Blade`, `I Rejected Humanity` as initial seeded examples, or owner-selected published catalogue products).
  - **Owner Control Requirement**: Owner selects *which* published catalogue products appear here, their order, count (1, 2, 3, 4+), heading/eyebrow text, visibility, and layout spacing via Admin Visual Builder.

### B. Shop Page
- **Banner Header**: Wide dark atmospheric banner with `SHOP` heading and `Explore our collection.` subtitle (`banner_shop_desktop`, `banner_shop_mobile` replaceable in admin).
- **Breadcrumb**: Right-aligned `Home / Shop` (plus optional future-ready category filter bar controlled by feature flag, disabled initially so default matches reference cleanly).
- **Product Grid**: 4-column desktop (`2-col` tablet, `1–2 col` mobile) uniform card grid:
  - Square 1:1 dark studio image container
  - Centered serif title
  - Centered `Rs. X,XXX` (or sale price display when configured)
  - Centered outlined `ADD TO CART` button (or `SOLD OUT` disabled state when stock = 0)

### C. Product Details Page (PDP)
- **Backdrop & Breadcrumb**: Full-bleed editable dark gothic backdrop (`bg_pdp_desktop`, `bg_pdp_mobile`), left-aligned `Home / Shop / <Product Name>`.
- **2-Column Framed Card**:
  - Left: Large 1:1 main photo + row of square gallery thumbnails (front, back, detail) with active border state.
  - Right: Serif title, PKR price, real owner-approved review summary (shown only when approved reviews exist; never fabricated), description, hairline divider, 4 icon-prefixed fabric/fit specs (editable per product/global defaults), `Size:` selector (`S`, `M`, `L`, `XL` + stock availability state), `Qty:` stepper, full-width solid `ADD TO CART` button, full-width outlined `BUY NOW` button (adds to bag & routes directly to `/checkout`).

### D. Cart Page
- **Banner & Breadcrumb**: Editable dark banner (`Your Cart` / `Review your items before checkout.`) + `Home / Cart`.
- **2-Column Layout**:
  - Left (~65%): Framed cart table (`Product`, `Price`, `Quantity`, `Total`) with thumbnail, product title, selected size/variant, `Remove` button, quantity stepper, line total; below: `← CONTINUE SHOPPING` outlined button and `Clear Cart` button.
  - Right (~35%): Framed `Order Summary` card showing `Subtotal`, dynamic `Delivery (Karachi / Outside Karachi)` estimate, `Total`, solid `[lock] PROCEED TO CHECKOUT →` CTA, `or` divider, and accepted payment badges (`Cash on Delivery`, `JazzCash / Easypaisa / Bank Transfer`).

---

## 4. Responsive Behaviour Plan
- **Desktop (`>= 1024px`)**: Matches reference layouts directly (4-col Shop grid, 2-col PDP split, 2-col Cart split, 2-col centered Home featured products).
- **Tablet (`640px – 1023px`)**: Shop grid adapts to 2 columns; PDP & Cart stack cleanly or narrow proportionally; top nav stays single-row.
- **Mobile (`< 640px`)**: Hamburger drawer opens clean full-height slide-over navigation (`Shop`, `About`, `Contact`, `Track Order`, `FAQ`); Shop grid renders 1 or 2 columns cleanly; Cart table converts into stacked mobile item cards without horizontal overflow; mobile-sticky safe controls avoid keyboard overlap during checkout.
