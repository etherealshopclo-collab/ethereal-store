# ETHEREAL — Design Reference Analysis

## 1. Reference Image Identification & Mapping
Inspected all four attached PNG references individually against visible layout, headings, breadcrumbs, and controls:

| Attachment File | Identified Page | Viewport | Key Visual Landmarks |
|---|---|---|---|
| `public/assets/aistudio/file_000000009afc8211baaa10139a1b4976_7ed28606.png` | **Home Page** | Desktop | Full-bleed gothic anime + cathedral artwork, `ETHEREAL / STREETWEAR BUILT DIFFERENT.`, `SHOP NOW ->`, `WEAR THE DARKNESS / — FEATURED PRODUCTS —`, 2 centered product cards (`The Blade`, `I Rejected Humanity`), 3-col trust strip, footer |
| `public/assets/aistudio/file_0000000093a48211a2f89d80eced240f_b4a5dc5b.png` | **Shop Page** | Desktop | Dark chains/anime hero banner (`SHOP` / `Explore our collection.`), right-aligned `Home / Shop`, 4×2 product grid (8 cards), 3-col trust strip, footer |
| `public/assets/aistudio/file_00000000aa548211a1c9e95aa62d3711_8be0b082.png` | **Product Details (PDP)** | Desktop | Dark gothic cathedral/anime backdrop, left-aligned `Home / Shop / I Rejected Humanity`, 2-column framed card: square product photo + 3 thumbnails left; serif title, `Rs. 1,800`, 5-star rating UI, description, 4 spec rows, `S/M/L/XL`, `Qty` stepper, solid `ADD TO CART`, outlined `BUY NOW`, trust strip, footer |
| `public/assets/aistudio/file_00000000737482119ed1c15c3f17340c_f7bf0a36.png` | **Cart Page** | Desktop | Dark chains/anime banner (`Your Cart` / `Review your items before checkout.`), left-aligned `Home / Cart`, 2-column split: left item table (`Product / Price / Quantity / Total`) + `<- CONTINUE SHOPPING` + `Clear Cart`; right `Order Summary` card (`Subtotal`, `Delivery (Karachi)`, `Total`, solid `[lock] PROCEED TO CHECKOUT ->`, `or`, `Cash on Delivery`, `JazzCash / Easypaisa / Bank Transfer`), trust strip, footer |

---

## 2. Visual Design Tokens (Extracted from References)
- **Colour Palette (Dark Gothic Monochrome)**:
  - Canvas background: `#050505` / `#080808`
  - Header & Footer solid background: `#000000`
  - Card & Panel surface: `#0D0D0F` / `#121215` (translucent `~92%` dark fill over page backdrop where applicable)
  - Product photo studio pedestal/backdrop: radial charcoal `#1E1E22` to `#0E0E10`
  - Hairline borders & dividers: `#27272A` (subtle dividers) and `#52525B` / `#A1A1AA` (outlined button borders)
  - Text primary: `#F5F5F5` / `#FFFFFF`
  - Text secondary / muted: `#A1A1AA` / `#D4D4D8`
  - Primary Solid CTA (`ADD TO CART` on PDP, `PROCEED TO CHECKOUT` on Cart): `#EAEAEA` background with `#09090B` dark text, sharp rectangular corners (`0px–2px`)
  - Secondary Outlined CTA (`SHOP NOW`, `ADD TO CART` on cards, `BUY NOW`, `CONTINUE SHOPPING`): transparent fill, `1px solid #8A8A93`, `#F5F5F5` text, sharp rectangular corners
  - Semantic Admin & Rating Colours: Green (success), Amber/Gold (`#EAB308` for stars / warnings), Red (danger/errors), Blue (info)
- **Typography**:
  - Display / Wordmark / Titles / Prices: Editorial high-contrast serif (`Cinzel` for uppercase brand wordmark & hero headline + `Cormorant Garamond` / classic serif for page titles, product titles, and PKR figures)
  - Navigation / Spec rows / Form labels / Micro-copy: Clean geometric sans-serif (`Plus Jakarta Sans`) with `tabular-nums` for PKR currency (`Rs. 1,800`), counts, and subtotals
- **Global Chrome (Consistent Across All 4 Pages)**:
  - **Top Navigation Bar**: Single-row `64px–72px` pure black bar with bottom hairline border:
    - Left: `Shop`, `About`, `Contact` (single-line text links)
    - Center: `ETHEREAL` serif wordmark
    - Right: Search icon button, Cart icon + live count (`0` / `2`), Menu drawer button (`≡`)
  - **Trust Strip (Directly Above Footer)**: 3 equal columns divided by vertical hairlines:
    1. Truck icon — `FAST DELIVERY` / `Based in Karachi`
    2. Shield check icon — `SECURE PAYMENTS` / `JazzCash / Easypaisa`
    3. Star icon — `PREMIUM QUALITY` / `(240 GSM)`
  - **Footer**: Solid black bar with top hairline border:
    - Left: `ETHEREAL` serif wordmark
    - Center: `Designed to stand apart.`
    - Right: Social icons (Instagram `@ethere4l.clo`, TikTok, YouTube) + copyright line (`© 2026 ETHEREAL. All rights reserved.`)

---

## 3. Page-by-Page Visual & Functional Checklist

### A. Home Page
- Full-bleed dark gothic/anime hero artwork (`hero_home_desktop` / `hero_home_mobile`, replaceable in Admin Media Library—never hardcoded in CSS).
- Left-aligned overlay: 4-point star emblem (`editable`), `ETHEREAL` wordmark, stacked uppercase `STREETWEAR BUILT DIFFERENT.`, tagline `Designed to stand apart.`, outlined `SHOP NOW →` CTA.
- Divider row: horizontal hairline rules flanking `WEAR THE DARKNESS`, followed by `— FEATURED PRODUCTS —`.
- Featured Products container: **initially 2 centered product cards** matching reference (`The Blade`, `I Rejected Humanity` as seeded editable examples).
  - **Mandatory Owner Control**: Admin Visual Builder lets Owner pick **any** published catalogue products, reorder them, add/remove them, and adjust count (1, 2, 3, 4+), headings, spacing, and visibility—publishing only when saved & published.

### B. Shop Page
- Dark atmospheric top banner (`banner_shop_desktop` / `banner_shop_mobile`, replaceable in Admin) with left-aligned serif `SHOP` + `Explore our collection.`.
- Right-aligned breadcrumb `Home / Shop` (plus optional search/filter drawer and future-ready category filter bar controlled by feature flags).
- 4-column desktop grid (`2-col` tablet, `1–2 col` mobile) of uniform square-image product cards:
  - 1:1 dark studio garment image
  - Centered serif title
  - Centered price (`Rs. 1,800` or active sale price)
  - Centered outlined `ADD TO CART` button (or `SOLD OUT` disabled state when stock is `0`)

### C. Product Details Page (PDP)
- Full-bleed dark gothic backdrop (`bg_pdp_desktop` / `bg_pdp_mobile`, replaceable in Admin).
- Left-aligned breadcrumb `Home / Shop / <Product Name>`.
- Framed 2-column dark card (`border: 1px solid #27272A`):
  - **Left**: 1:1 main garment photo + row of square gallery thumbnails (front, back, detail shots) with active white border highlight.
  - **Right**: Serif product name, PKR price, real owner-approved star rating & count (rendered only when real approved reviews exist in D1; never fake hardcoded `120 reviews`), short editorial description, hairline rule, 4 icon+text fabric/fit spec lines (`240 GSM Premium Cotton`, `Oversized / Boxy Fit`, `High-Quality Print`, `Long Lasting` — editable), `Size:` selector (`S`, `M`, `L`, `XL` with per-variant stock check), `Qty:` stepper, full-width solid `ADD TO CART`, full-width outlined `BUY NOW`.

### D. Cart Page
- Dark atmospheric banner (`banner_cart_desktop` / `banner_cart_mobile`, replaceable in Admin) with `Your Cart` / `Review your items before checkout.`.
- Left-aligned breadcrumb `Home / Cart`.
- 2-column split:
  - **Left**: Framed cart table (`Product | Price | Quantity | Total`) with thumbnail, product title, selected size (`Size: L`), `Remove` action, quantity stepper, line total; below table: outlined `← CONTINUE SHOPPING` and `Clear Cart`.
  - **Right**: Framed `Order Summary` card (`Subtotal`, `Delivery (Karachi / Outside Karachi)` estimate, `Total`, full-width solid `[lock] PROCEED TO CHECKOUT →`, `or`, `Cash on Delivery` & `JazzCash / Easypaisa / Bank Transfer` indicators).

### E. Additional Required Storefront Pages (Same Visual Language)
- Checkout (guest-only form, Pakistan preselected, Karachi vs. outside-Karachi rate calculation, payment method + manual transaction ID & screenshot proof upload, required no-returns acknowledgment checkbox, idempotency protection).
- Order Confirmation (shown strictly after atomic server confirmation & stock deduction).
- Order Tracking (order number + phone verification; reveals only matching retained order; shows cancel option if `Confirmed` or `Packed`).
- About, Contact, FAQ, Shipping Policy, Returns/Exchange Policy, Privacy Policy, Terms & Conditions, Unlimited Custom Pages, Custom 404, Maintenance Mode Page.

---

## 4. Responsive & Acceptance Verification Criteria
- **Desktop (`1440px`)**: Exact grid columns, card aspect ratios, and spacing matching the 4 reference images.
- **Tablet (`768px`)**: Shop collapses cleanly to 2 columns; PDP & Cart adapt without horizontal scrolling or clipped labels.
- **Mobile (`390px`)**: Hamburger drawer menu (`≡`) reveals all links cleanly; Cart rows adapt into readable stacked cards; Checkout buttons remain reachable above mobile keyboard.
- **Media Replacement & Fallbacks**: Every background, banner, logo, icon, and product photo loads from Cloudinary (in production) or local dev media storage with focal point, mobile/desktop variants, and bundled geometric gothic vector fallbacks if unuploaded.

---

## 5. Browser Visual QA Notes (`playwright-cli`, Chromium)
- **Desktop (`1440×900`)**:
  - **Home (`/`)**: Full-bleed dark backdrop, left-aligned star mark + `ETHEREAL / STREETWEAR BUILT DIFFERENT.`, `SHOP NOW →`, hairline `WEAR THE DARKNESS`, centered 2-up featured cards (`The Blade`, `I Rejected Humanity`), 3-column trust strip, and footer match reference proportions cleanly with `0` broken images and `0` horizontal overflow.
  - **Shop (`/shop`)**: Dark hero banner, right-aligned `Home / Shop` breadcrumb, and 4-column desktop grid matching the 8-card layout.
  - **Product Detail (`/product/i-rejected-humanity`)**: Framed 2-column PDP with square gallery + 3 bottom thumbnails, serif price, real-only approved review display (never hardcoded fake counts), 4 spec lines, `S/M/L/XL` size radios, qty stepper, high-contrast `ADD TO CART`, and outlined `BUY NOW`.
  - **Cart, Checkout, Confirmation & Track Order**: Verified end-to-end guest COD order (`ETH-8618-2363`, Karachi Rs. 250 delivery, `Rs. 2,050` total) and privacy-preserving Track Order lookup.
- **Mobile (`390×844`)**: Verified `0` horizontal overflow on Home and Shop, crisp single-column card stacking, and accessible hamburger navigation toggle.

