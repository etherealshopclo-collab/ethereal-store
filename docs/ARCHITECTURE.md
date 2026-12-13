# ETHEREAL — Technical Architecture

## 1. Separated Deployment Topology

ETHEREAL separates customer browsing, owner operations, API execution, relational state, public CDN images, and private encrypted backups across dedicated isolation boundaries:

```
┌────────────────────────────┐     ┌──────────────────────────────┐
│  apps/storefront           │     │  apps/admin                  │
│  Cloudflare Pages          │     │  Cloudflare Pages            │
│  (ethereal-storefront)     │     │  (ethereal-admin)            │
└─────────────┬──────────────┘     └──────────────┬───────────────┘
              │ HTTPS JSON / Multipart            │ HTTPS + Bearer / HttpOnly Cookie
              └─────────────────┬─────────────────┘
                                ▼
              ┌───────────────────────────────────┐
              │  apps/api (Cloudflare Worker)     │
              │  Hono Router + Cron Trigger       │
              │  (ethereal-api — single unified)  │
              └─────┬───────────────┬─────────┬───┘
                    │               │         │
         SQL (D1)   │  Signed REST  │         │ AWS SigV4 S3
                    ▼               ▼         ▼
       ┌──────────────────┐  ┌────────────┐  ┌──────────────────────────┐
       │  Cloudflare D1   │  │ Cloudinary │  │ Backblaze B2 (Private)   │
       │  Structured DB   │  │ Public CDN │  │ Backups (.enc.json +     │
       │  & Purge Manifest│  │ Media      │  │ .manifest.json) & Proofs │
       └──────────────────┘  └────────────┘  └──────────────────────────┘
```

---

## 2. Responsibility Boundaries

| Domain | Storage Layer | Encryption / Access Control | Retention Policy |
|---|---|---|---|
| **Products, Variants, Categories, Site Draft/Published Bundles, Settings, Audit Logs, Aggregates** | Cloudflare D1 | Parameterized queries; Admin write ops RBAC + Re-auth | **Permanent** (Never deleted by order retention) |
| **Public Storefront & Editorial Media** | **Cloudinary** (`ethereal/media`) + metadata in D1 `media_assets` | Server-signed SHA-1 upload/destroy; `CLOUDINARY_API_SECRET` never leaves Worker; public `f_auto,q_auto` CDN URLs | Permanent while active; delete checked against D1 usages |
| **Customer Orders, Guest Customer Profiles, Order Items, Holds** | Cloudflare D1 | Strict guest access via `orderNumber + phone` on Track Order; full PII only inside Admin | **30 days from `received_at`** (except active holds or `Pending Verification`) |
| **Payment Proof Screenshots** (`proofs/*`) | **Backblaze B2 Private Bucket** (`b2_private`) + pointer in D1 | Private S3 bucket; **strictly blocked** on public `/api/media/object/*`; streamed exclusively via authenticated Admin `/api/admin/media/proof/:id` | **Deleted permanently across all B2 versions** when parent order expires at 30 days |
| **Encrypted Database Backups** (`backups/*.enc.json`) | **Backblaze B2 Private Bucket** (`b2`) + checksum/manifest in D1 | Client-side **AES-256-GCM** (`SHA-256(BACKUP_ENCRYPTION_KEY)`, 12-byte random IV) + **SHA-256 checksum** verified before decryption; non-PII `.manifest.json` | **Rolling 7-day cap**; all versions purged automatically past `expires_at` |

---

## 3. Shared Workspace (`packages/shared`)

- Integer currency formatting (`formatPKR`: paisa to `Rs. 1,800`), zero float rounding bugs.
- Shipping & discount math (`calculateOrderTotals`: free shipping, percentage capped at subtotal, fixed discount).
- `Asia/Karachi` (`UTC+5`) date keys (`getKarachiDateKey`) and UI timestamps (`formatKarachiDateTime`).
- Shared TypeScript interfaces for Storefront bundles, Orders, Holds, Media Assets, and `StorageReport`.
