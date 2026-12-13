# ETHEREAL — Store Owner Operations Guide

Welcome to the **ETHEREAL Owner Console** (`https://admin.your-domain` or `/admin/` locally). Everything on the storefront—colors, fonts, text copy, background artwork, featured drops, delivery fees, payment accounts, and orders—can be managed visually without touching code.

---

## 1. First-Time Owner Sign-In & Security
1. Open the Admin Panel URL (`/admin/`). On first run, it displays **Initialize Owner Access**.
2. Enter your display name, email (`ethereal.shop.clo@gmail.com`), and a strong 10+ character password (plus `OWNER_BOOTSTRAP_SECRET` if configured in Cloudflare Secrets).
3. Immediately open **16. Security & Access**:
   - Click **Set Up 2FA Authenticator**, scan/copy the secret key into Google Authenticator or Authy, and confirm the 6-digit code.
   - Save your **8 single-use recovery codes** somewhere safe offline (they are displayed only once).

---

## 2. Managing Products & Stock
- Go to **2. Products & Reviews** to create products, edit prices (PKR), internal unit costs (for profit estimation), S/M/L/XL variants & stock counts, or upload/reorder product gallery images.
- You can bulk **Export CSV** or **Import CSV** with validation preview before committing changes.
- Go to **4. Inventory & Stock** to make audited stock adjustments (`+` restock / `-` shrinkage) and review low-stock warnings.
- Go to **3. Categories** when you want category filters—turn **Categories** ON inside **15. Feature Flags** first.

---

## 3. Customizing Storefront Design & Featured Products
1. Open **8. Website Visual Builder**:
   - Use **Pages & Sections** to reorder sections, toggle visibility on Desktop/Mobile, or add new blocks (Hero, Promo Banner, FAQ, etc.).
   - Click the **Featured Products** section on Home to pick **any published products** (such as replacing `The Blade` or `I Rejected Humanity` with new drops).
   - Replace Desktop or Mobile **Background Images**, adjust focal points (`center`, `top`, `bottom`), or change `Cover`/`Contain` framing via the **Cloudinary Media Library**.
   - Use **Colors & Backgrounds** and **Typography & Layout** to tune theme colors (with automatic WCAG contrast warnings) and grid columns.
2. Click **Save Draft** and inspect the **Desktop / Mobile Live Preview**. Customers still see the old live site until you click **Publish Live**.
3. Use **9. Header & Footer**, **10. Pages & Content**, and **12. SEO Settings** to edit menus, social URLs, policy copy, page banners, and SEO meta tags.
4. Need to undo a live design change? Open **14. Activity & Versions** (or the **Versions** tab in Visual Builder) and click **Rollback** on any past snapshot.

---

## 4. Processing Orders, Manual Payments & Invoices
1. Open **5. Orders & Payments**.
   - **JazzCash / Easypaisa / Bank Transfer** orders always enter as **Pending Verification**.
   - Click an order to inspect the uploaded payment screenshot and transaction reference, then click **Verify Payment**, **Reject**, or **Mark Refunded** (reject/refund require a written reason).
   - Notice any yellow **Repeat Customer Advisory** banner automatically flags repeat orders within 24 hours without blocking genuine repeat buyers.
2. Update status (`Confirmed` -> `Packed` -> `Shipped` -> `Delivered` -> `Cancelled`), add Courier & Tracking ID, or click **WhatsApp Follow-up**.
3. Click **Invoice (A4 / A5 / 80mm)** to print clean courier slips or thermal receipts.
4. To correct a delivery fee or discount after checkout, use **Order Total Correction** (requires written reason + fresh Owner re-authentication).

---

## 5. 30-Day Data Retention, Holds & Backups
- **Automatic Deletion**: Every order and guest customer profile is automatically deleted **30 days after the order was received (`received_at`)**, along with its payment proof image in private **Backblaze B2** storage (including file versions).
- **Business Data Protected**: Products, variants, published storefront versions, categories, media assets, and anonymous daily/product revenue totals are **never** deleted.
- **Protecting Specific Orders (Holds)**: If a dispute, pending refund, or verification issue takes longer than 30 days, open the order and add a **Protection Hold** (with reason). Held orders and `Pending Verification` orders are skipped during cleanup until you mark the hold resolved.
- **Backups & Restore (**19. Backups & Restore**)**:
  - Rolling encrypted D1 backups run automatically via Cron and expire after **7 days**.
  - **Restore** always creates a pre-restore safety snapshot first, restores data, and **replays the Purge Manifest** so previously expired 30-day customer records never reappear.
  - Use **Export Owner JSON (Sanitized)** anytime to download your full catalogue, design versions, and non-PII analytics.
