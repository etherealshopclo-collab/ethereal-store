-- ETHEREAL Migration 0003: Strictly Additive Anti-Abuse, Rate Limiting & Blocklist Tables
-- Zero destructive operations; zero modifications to existing tables or rows.

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_reset_at ON rate_limits(reset_at);

CREATE TABLE IF NOT EXISTS abuse_blocklist (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('phone', 'ip')),
  value TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_by TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(type, value)
);
CREATE INDEX IF NOT EXISTS idx_abuse_blocklist_lookup ON abuse_blocklist(type, value);

CREATE TABLE IF NOT EXISTS coupon_limits (
  coupon_id TEXT PRIMARY KEY,
  per_customer_limit INTEGER NOT NULL DEFAULT 1 CHECK (per_customer_limit >= 1),
  updated_at TEXT NOT NULL,
  FOREIGN KEY (coupon_id) REFERENCES coupons(id) ON DELETE CASCADE
);
