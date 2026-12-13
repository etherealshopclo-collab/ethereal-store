# ETHEREAL — Encrypted Backup & Safe Restore Guide

## 1. Encryption Specification (`BACKUP_ENCRYPTION_KEY`)

- **Cipher**: **AES-256-GCM** (via WebCrypto `crypto.subtle` in `apps/api/src/services/utils.ts`)
- **Key Derivation**: `SHA-256(UTF-8(BACKUP_ENCRYPTION_KEY))` -> 256-bit AES-GCM key
- **IV / Nonce**: Fresh 12-byte CSPRNG IV per snapshot, prepended to ciphertext (`base64(iv || ciphertext_with_tag)`)
- **Recommended Secret Format**: 64 lowercase hexadecimal characters (`openssl rand -hex 32`), set as a Cloudflare Worker Secret on `ethereal-api`.

> **CRITICAL KEY PRESERVATION WARNING**: Encrypted backups stored in Backblaze B2 (`backups/*.enc.json`) cannot be decrypted without the exact `BACKUP_ENCRYPTION_KEY` used when they were created. Store a cold offline copy of `BACKUP_ENCRYPTION_KEY` in a password manager. Never share keys in chat or commit them to Git.

---

## 2. Two-File B2 Backup Format & Integrity Manifest

Each snapshot (`createEncryptedBackup()` in `apps/api/src/services/storage-backup.ts`) writes two objects to private Backblaze B2 storage before updating D1 `backup_runs`:
1. `backups/<backupId>.enc.json`: AES-256-GCM encrypted JSON snapshot of all catalog, site version, setting, aggregate, order, and purge-manifest tables.
2. `backups/<backupId>.manifest.json`: Non-PII JSON metadata containing `backupId`, `backupType`, `bucketName`, `createdAt`, `expiresAt`, `algorithm`, `checksumSha256` (hex SHA-256 of the encrypted payload), `sizeBytes`, `containsPii`, and per-table `tableRowCounts`.

---

## 3. Rolling 7-Day Backup Cap

- Scheduled Worker Cron runs daily (`0 19 * * *` UTC = `00:00 Asia/Karachi`, matching `wrangler.toml`), **after** the 30-day order retention purge completes.
- `BACKUP_RETENTION_DAYS` is enforced up to a strict `7`-day maximum (`Math.min(7, ...)`).
- Every snapshot past `expires_at <= now` is permanently deleted across all Backblaze B2 versions (`deletePrivateObjectAllVersions` on both `.enc.json` and `.manifest.json`), then removed from D1 `backup_runs`.

---

## 4. Safe Restore Protocol (Tamper Verification + Purge-Manifest Replay)

When the Store Owner runs Restore (`POST /api/admin/backups/:id/restore`, requiring Owner role + fresh re-authentication + `confirmOverwrite: true`):
1. Downloads `backups/<id>.enc.json` from Backblaze B2.
2. Computes `sha256Hex(encryptedText)` and verifies it in constant time against **both** `backup_runs.checksum_sha256` and `.manifest.json` (`checksumSha256`) **before** attempting decryption. Any tampering or corruption aborts immediately.
3. Decrypts payload using `getRequiredBackupKey(env)`.
4. Creates an automatic **`pre_restore` safety backup** of current D1 state before modifying rows.
5. Preserves all newer `purge_manifest` deletion tombstones created after the backup timestamp.
6. Restores snapshot rows inside D1, merges preserved tombstones, and **synchronously executes `replayPurgeManifest()` + `runRetentionEngine()` BEFORE returning**, ensuring previously purged 30-day customer records never reappear.

> **Sanitized Export Option**: Owners can download `GET /api/admin/backups/export-sanitized` anytime for a readable JSON archive of permanent catalog/design/aggregate data + active non-expired orders, excluding private `proofs/*` payment files.
