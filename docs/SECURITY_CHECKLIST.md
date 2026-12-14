# ETHEREAL — Security Checklist & Hardening Record

## 1. Secret Management & Incident Remediation

- Zero API secrets, keys, encryption keys, or tokens are committed in source files, `wrangler.toml`, or documentation.
- Production frontend bundles (`apps/storefront/dist` and `apps/admin/dist`) scanned and verified `0` matches for `CLOUDINARY_API_SECRET`, `B2_APPLICATION_KEY`, `BACKUP_ENCRYPTION_KEY`, `OWNER_BOOTSTRAP_SECRET`, and `GOOGLE_CLIENT_SECRET`.
- **Mandatory Pre-Live Owner Action**: Rotate every credential previously pasted in chat history (Cloudinary API Secret, fresh restricted Backblaze B2 key for `ethereal-backups-prod` only, Google OAuth Client Secret if enabling Google Login, plus fresh `SESSION_SECRET`, `BACKUP_ENCRYPTION_KEY`, and `OWNER_BOOTSTRAP_SECRET`).

---

## 2. Fail-Closed Production Guards (`APP_ENV === 'production'`)

| Control | Implementation | Verification |
|---|---|---|
| **Session Signing (`getSecretKey`)** | Throws explicitly if `SESSION_SECRET` is empty in `production` (never falls back to static dev secret) | Verified in `auth.ts` + `utils.ts` |
| **Backup Key (`getRequiredBackupKey`)** | Throws explicitly if `BACKUP_ENCRYPTION_KEY` is empty in `production` | Unit-tested in `api-regression.test.ts` |
| **CORS Origin Isolation** | Exact match against comma-separated `ALLOWED_ORIGINS` only in `production`; preview `.run.app`/`.pages.dev` flexibility disabled | Unit-tested with `evil-clone.pages.dev` rejection |
| **Private Proof Storage** | Fails closed (`HTTP 503`) in `production` if B2 credentials are missing; never writes proofs locally | Unit-tested in `api-regression.test.ts` |
| **Public Media Uploads** | Refuses local fallback in `production` when Cloudinary credentials are absent | Verified in `storage-backup.ts` |

---

## 3. Authentication, Authorization & Audit Trail

- Passwords hashed via **100,000-iteration PBKDF2-SHA-256** with unique random per-user salts (`verifyPbkdf2` uses constant-time comparison).
- Admin tokens stored hashed (`SHA-256`) in `admin_sessions` with `HttpOnly` cookie flags (`Secure; SameSite=None` over HTTPS) + bearer header support for split Pages/Worker domains.
- RFC 6238 **TOTP 2FA** (`otpauthUrl` / `otpauthUri`) + single-use **8 hashed recovery codes**.
- **Owner-only Fresh Re-Authentication (`requireReauth`)**: Required within 15 minutes for order financial corrections, manual retention purge, backup restore, site rollback, and staff user creation.
- **Default-Deny RBAC**: Enforced server-side on every admin endpoint (`Owner`, `Admin`, `Product Manager`, `Order Manager`). Disabling `staffManagementEnabled` immediately blocks and invalidates staff sessions (`401`) without deleting records.
- **Google OAuth Safety**: Safely disabled unless `googleLoginEnabled=1` AND `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REDIRECT_URI` are all set; CSRF state verified in constant time; never auto-creates admin users.

---

## 4. Upload, Injection & Privacy Controls

- Magic-byte MIME verification (`PNG`, `JPEG`, `WebP` strictly for payment proofs; safe `SVG` stripped of `<script>`/`onload`/`onerror` allowed only for Admin media library).
- Payment proofs (`proofs/*`) strictly blocked on public `/api/media/object/*` (`404`) and streamed only via `/api/admin/media/proof/:id` with `Cache-Control: private, no-store`.
- All D1 SQL queries use bound parameters (`?`). No `dangerouslySetInnerHTML` with untrusted inputs. Security headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`) set on all Worker responses.
