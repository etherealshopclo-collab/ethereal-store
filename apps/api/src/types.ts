export interface Env {
  DB: D1Database;
  MEDIA_BUCKET: R2Bucket;
  BACKUP_BUCKET: R2Bucket;
  APP_ENV?: string;
  STORE_CURRENCY?: string;
  STORE_TIMEZONE?: string;
  RETENTION_DAYS?: string;
  BACKUP_RETENTION_DAYS?: string;
  ALLOWED_ORIGINS?: string;
  SESSION_SECRET?: string;
  BACKUP_ENCRYPTION_KEY?: string;
  OWNER_BOOTSTRAP_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_REDIRECT_URI?: string;
}
