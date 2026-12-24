export interface LocalObjectData {
  body: Uint8Array;
  contentType: string;
  metadata?: Record<string, string>;
}

export interface LocalObjectStore {
  put(key: string, body: Uint8Array | string, contentType: string, metadata?: Record<string, string>): Promise<void>;
  get(key: string): Promise<LocalObjectData | null>;
  delete(key: string): Promise<void>;
  list(prefix?: string): Promise<Array<{ key: string; sizeBytes: number }>>;
}

export interface Env {
  DB: D1Database;
  APP_ENV?: string;
  STORE_CURRENCY?: string;
  STORE_TIMEZONE?: string;
  RETENTION_DAYS?: string;
  BACKUP_RETENTION_DAYS?: string;
  ALLOWED_ORIGINS?: string;
  SESSION_SECRET?: string;
  BACKUP_ENCRYPTION_KEY?: string;
  OWNER_BOOTSTRAP_SECRET?: string;
  CLOUDINARY_CLOUD_NAME?: string;
  CLOUDINARY_API_KEY?: string;
  CLOUDINARY_API_SECRET?: string;
  B2_BUCKET_NAME?: string;
  B2_BUCKET_ID?: string;
  B2_REGION?: string;
  B2_ENDPOINT?: string;
  B2_KEY_ID?: string;
  B2_APPLICATION_KEY?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_REDIRECT_URI?: string;
  ADMIN_APP_URL?: string;
  // Optional ntfy push notification overrides / secrets (Worker env/secrets)
  NTFY_SERVER_URL?: string;
  NTFY_TOPIC?: string;
  NTFY_TOKEN?: string;
  // Optional Cloudflare Turnstile secret (gracefully skipped if unset)
  TURNSTILE_SECRET_KEY?: string;
  // Local dev/test parity stores (filesystem-backed in dev-server.ts or memory-backed in tests; unused in Cloudflare Workers)
  LOCAL_MEDIA_STORE?: LocalObjectStore;
  LOCAL_B2_STORE?: LocalObjectStore;
}
