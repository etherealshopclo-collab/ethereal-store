import type { Context } from 'hono';
import type { AdminRole } from '@ethereal/shared';
import { nowUtcIso } from '@ethereal/shared';
import type { Env } from '../types.js';
import {
  checkPersistentRateLimit,
  constantTimeEqual,
  decryptAesGcm,
  encryptAesGcm,
  generateBase32Secret,
  pbkdf2Hash,
  randomHex,
  recordAuditLog,
  sha256Hex,
  verifyPbkdf2,
  verifyTotp,
} from './utils.js';

export interface AdminUserView {
  id: string;
  email: string;
  displayName: string;
  role: AdminRole;
  totpEnabled: boolean;
  hasGoogle: boolean;
  isActive: boolean;
  reauthVerifiedAt: string | null;
}

const SESSION_COOKIE_NAME = 'eth_admin_session';
const SESSION_TTL_HOURS = 12;
const REAUTH_FRESH_MINUTES = 15;

export function getSecretKey(env: Env): string {
  const secret = (env.SESSION_SECRET || '').trim();
  if (secret) return secret;
  if (env.APP_ENV === 'production') {
    throw new Error('SESSION_SECRET is missing in production Worker secrets.');
  }
  return env.BACKUP_ENCRYPTION_KEY || 'ethereal-dev-ephemeral-secret';
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const map: Record<string, string> = {};
  if (!cookieHeader) return map;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      map[k] = decodeURIComponent(v);
    }
  }
  return map;
}

function extractSessionToken(c: Context<{ Bindings: Env }>): string | null {
  const authHeader = c.req.header('Authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const tok = authHeader.slice(7).trim();
    if (tok) return tok;
  }
  const cookies = parseCookies(c.req.header('Cookie'));
  return cookies[SESSION_COOKIE_NAME] || null;
}

export function buildCookieString(
  name: string,
  value: string,
  requestUrl: string,
  maxAgeSeconds: number,
  sameSiteOverride?: 'Lax' | 'None'
): string {
  const isHttps = requestUrl.startsWith('https://');
  const attrs = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    'HttpOnly',
  ];
  if (isHttps && sameSiteOverride !== 'Lax') {
    attrs.push('Secure', 'SameSite=None');
  } else {
    if (isHttps) attrs.push('Secure');
    attrs.push('SameSite=Lax');
  }
  return attrs.join('; ');
}

export function buildSessionCookie(token: string, requestUrl: string, maxAgeSeconds: number): string {
  return buildCookieString(SESSION_COOKIE_NAME, token, requestUrl, maxAgeSeconds);
}

export { SESSION_TTL_HOURS };

export async function createAdminSession(
  env: Env,
  userId: string,
  userAgent: string | null,
  reauthVerifiedNow = false
): Promise<{ token: string; expiresAt: string }> {
  const token = randomHex(32);
  const tokenHash = await sha256Hex(token);
  const now = nowUtcIso();
  const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 3600 * 1000).toISOString();

  await env.DB.prepare(
    `INSERT INTO admin_sessions (id, user_id, token_hash, reauth_verified_at, expires_at, created_at, user_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      `sess-${randomHex(8)}`,
      userId,
      tokenHash,
      reauthVerifiedNow ? now : null,
      expiresAt,
      now,
      userAgent
    )
    .run();

  return { token, expiresAt };
}

export async function getAuthenticatedAdmin(
  c: Context<{ Bindings: Env }>
): Promise<{ user: AdminUserView; sessionId: string } | null> {
  const token = extractSessionToken(c);
  if (!token) return null;

  const tokenHash = await sha256Hex(token);
  const row = await c.env.DB.prepare(
    `SELECT s.id AS session_id, s.reauth_verified_at, s.expires_at,
            u.id AS user_id, u.email, u.display_name, u.role, u.totp_enabled, u.google_sub, u.is_active
     FROM admin_sessions s
     JOIN admin_users u ON u.id = s.user_id
     WHERE s.token_hash = ?`
  )
    .bind(tokenHash)
    .first<Record<string, unknown>>();

  if (!row) return null;
  if (Date.parse(String(row.expires_at)) <= Date.now()) {
    await c.env.DB.prepare('DELETE FROM admin_sessions WHERE id = ?').bind(row.session_id).run();
    return null;
  }
  if (Number(row.is_active) !== 1) return null;

  const role = String(row.role) as AdminRole;
  // Enforce backend staff flag: when staffManagementEnabled is OFF, only Owner may hold active access.
  if (role !== 'Owner') {
    const flag = await c.env.DB.prepare(
      `SELECT enabled FROM feature_flags WHERE key = 'staffManagementEnabled'`
    ).first<{ enabled: number }>();
    if (!flag || Number(flag.enabled) !== 1) {
      return null;
    }
  }

  return {
    sessionId: String(row.session_id),
    user: {
      id: String(row.user_id),
      email: String(row.email),
      displayName: String(row.display_name),
      role,
      totpEnabled: Number(row.totp_enabled) === 1,
      hasGoogle: Boolean(row.google_sub),
      isActive: Number(row.is_active) === 1,
      reauthVerifiedAt: row.reauth_verified_at ? String(row.reauth_verified_at) : null,
    },
  };
}

export async function requireAdmin(
  c: Context<{ Bindings: Env }>,
  options: { ownerOnly?: boolean; allowedRoles?: AdminRole[]; requireReauth?: boolean } = {}
): Promise<{ user: AdminUserView; sessionId: string } | Response> {
  const auth = await getAuthenticatedAdmin(c);
  if (!auth) {
    return c.json({ error: 'Authentication required' }, 401);
  }
  if (options.ownerOnly && auth.user.role !== 'Owner') {
    return c.json({ error: 'Owner authorization required' }, 403);
  }
  if (
    options.allowedRoles &&
    auth.user.role !== 'Owner' &&
    !options.allowedRoles.includes(auth.user.role)
  ) {
    return c.json({ error: 'Insufficient role permissions for this section.' }, 403);
  }
  if (options.requireReauth) {
    const verifiedMs = auth.user.reauthVerifiedAt ? Date.parse(auth.user.reauthVerifiedAt) : 0;
    if (!verifiedMs || Date.now() - verifiedMs > REAUTH_FRESH_MINUTES * 60_000) {
      return c.json(
        { error: 'Recent password/2FA re-authentication required for this sensitive action', code: 'REAUTH_REQUIRED' },
        403
      );
    }
  }
  return auth;
}

export async function getAuthStatusHandler(c: Context<{ Bindings: Env }>) {
  const ownerCount = await c.env.DB.prepare(
    `SELECT COUNT(*) AS cnt FROM admin_users WHERE role = 'Owner' AND is_active = 1`
  ).first<{ cnt: number }>();
  const googleFlag = await c.env.DB.prepare(
    `SELECT enabled FROM feature_flags WHERE key = 'googleLoginEnabled'`
  ).first<{ enabled: number }>();
  const twoFaFlag = await c.env.DB.prepare(
    `SELECT enabled FROM feature_flags WHERE key = 'twoFactorRequired'`
  ).first<{ enabled: number }>();

  const hasOwner = Number(ownerCount?.cnt ?? 0) > 0;
  const googleConfigured = Boolean(
    c.env.GOOGLE_CLIENT_ID && c.env.GOOGLE_CLIENT_SECRET && c.env.GOOGLE_REDIRECT_URI
  );
  const auth = await getAuthenticatedAdmin(c);

  return c.json({
    needsOwnerSetup: !hasOwner,
    requiresBootstrapSecret: Boolean(!hasOwner && c.env.OWNER_BOOTSTRAP_SECRET),
    googleLoginAvailable: googleConfigured && Number(googleFlag?.enabled ?? 0) === 1,
    twoFactorRecommended: Number(twoFaFlag?.enabled ?? 0) === 1,
    authenticated: Boolean(auth?.user),
    user: auth?.user ?? null,
    currentUser: auth?.user ?? null,
  });
}

export async function bootstrapOwnerHandler(c: Context<{ Bindings: Env }>) {
  const ip = c.req.header('CF-Connecting-IP') || 'local';
  if (!(await checkPersistentRateLimit(c.env.DB, `bootstrap:${ip}`, 10, 900))) {
    return c.json({ error: 'Too many setup attempts. Please wait a minute.' }, 429);
  }

  const existingOwner = await c.env.DB.prepare(
    `SELECT COUNT(*) AS cnt FROM admin_users WHERE role = 'Owner'`
  ).first<{ cnt: number }>();
  if (Number(existingOwner?.cnt ?? 0) > 0) {
    return c.json({ error: 'Owner account has already been initialized.' }, 403);
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    email?: string;
    displayName?: string;
    password?: string;
    bootstrapSecret?: string;
  };

  if (c.env.OWNER_BOOTSTRAP_SECRET) {
    if (!body.bootstrapSecret || !constantTimeEqual(body.bootstrapSecret, c.env.OWNER_BOOTSTRAP_SECRET)) {
      return c.json({ error: 'Invalid bootstrap setup secret.' }, 403);
    }
  }

  const email = (body.email || '').trim().toLowerCase();
  const displayName = (body.displayName || 'ETHEREAL Owner').trim();
  const password = body.password || '';

  if (!email || !email.includes('@')) {
    return c.json({ error: 'Valid owner email is required.' }, 400);
  }
  if (password.length < 10) {
    return c.json({ error: 'Owner password must be at least 10 characters.' }, 400);
  }

  const { hash, salt } = await pbkdf2Hash(password);
  const now = nowUtcIso();
  const userId = `usr-owner-${randomHex(6)}`;

  await c.env.DB.prepare(
    `INSERT INTO admin_users (id, email, display_name, role, password_hash, password_salt, totp_enabled, recovery_codes_json, is_active, created_at, updated_at)
     VALUES (?, ?, ?, 'Owner', ?, ?, 0, '[]', 1, ?, ?)`
  )
    .bind(userId, email, displayName, hash, salt, now, now)
    .run();

  const { token, expiresAt } = await createAdminSession(c.env, userId, c.req.header('User-Agent') || null, true);
  await recordAuditLog(c.env, userId, email, 'owner_account_initialized', 'admin_user', userId, {
    displayName,
  });

  c.header('Set-Cookie', buildSessionCookie(token, c.req.url, SESSION_TTL_HOURS * 3600));
  return c.json({
    token,
    expiresAt,
    user: {
      id: userId,
      email,
      displayName,
      role: 'Owner' as AdminRole,
      totpEnabled: false,
      hasGoogle: false,
      isActive: true,
      reauthVerifiedAt: now,
    },
  });
}

export async function loginAdminHandler(c: Context<{ Bindings: Env }>) {
  const ip = c.req.header('CF-Connecting-IP') || 'local';
  if (!(await checkPersistentRateLimit(c.env.DB, `login:ip:${ip}`, 10, 900))) {
    return c.json({ error: 'Too many login attempts. Try again shortly.' }, 429);
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    email?: string;
    password?: string;
    totpCode?: string;
    recoveryCode?: string;
  };

  const email = (body.email || '').trim().toLowerCase();
  const password = body.password || '';
  if (!email || !password) {
    return c.json({ error: 'Email and password are required.' }, 400);
  }

  if (!(await checkPersistentRateLimit(c.env.DB, `login:email:${email}`, 6, 900))) {
    return c.json({ error: 'Too many attempts for this account. Please wait 15 minutes.' }, 429);
  }

  const row = await c.env.DB.prepare(`SELECT * FROM admin_users WHERE email = ?`)
    .bind(email)
    .first<Record<string, unknown>>();

  if (!row || !row.password_hash || !row.password_salt || Number(row.is_active) !== 1) {
    return c.json({ error: 'Invalid credentials.' }, 401);
  }

  const ok = await verifyPbkdf2(password, String(row.password_hash), String(row.password_salt));
  if (!ok) {
    return c.json({ error: 'Invalid credentials.' }, 401);
  }

  const role = String(row.role) as AdminRole;
  if (role !== 'Owner') {
    const flag = await c.env.DB.prepare(
      `SELECT enabled FROM feature_flags WHERE key = 'staffManagementEnabled'`
    ).first<{ enabled: number }>();
    if (!flag || Number(flag.enabled) !== 1) {
      return c.json({ error: 'Staff access is currently disabled by Owner.' }, 403);
    }
  }

  const totpEnabled = Number(row.totp_enabled) === 1;
  if (totpEnabled) {
    let verified2fa = false;
    if (body.totpCode && row.totp_secret_encrypted) {
      const secret = await decryptAesGcm(String(row.totp_secret_encrypted), getSecretKey(c.env));
      verified2fa = await verifyTotp(secret, body.totpCode);
    } else if (body.recoveryCode) {
      const recoveryHash = await sha256Hex(body.recoveryCode.trim().toUpperCase());
      const storedHashes = JSON.parse(String(row.recovery_codes_json || '[]')) as string[];
      if (storedHashes.includes(recoveryHash)) {
        verified2fa = true;
        const remaining = storedHashes.filter((h) => h !== recoveryHash);
        await c.env.DB.prepare(
          `UPDATE admin_users SET recovery_codes_json = ?, updated_at = ? WHERE id = ?`
        )
          .bind(JSON.stringify(remaining), nowUtcIso(), row.id)
          .run();
      }
    }

    if (!verified2fa) {
      return c.json({ requiresTwoFactor: true, error: 'Two-factor authentication code required.' }, 401);
    }
  }

  const { token, expiresAt } = await createAdminSession(
    c.env,
    String(row.id),
    c.req.header('User-Agent') || null,
    true
  );
  await recordAuditLog(c.env, String(row.id), email, 'admin_login', 'admin_user', String(row.id), {
    totpUsed: totpEnabled,
  });

  c.header('Set-Cookie', buildSessionCookie(token, c.req.url, SESSION_TTL_HOURS * 3600));
  return c.json({
    token,
    expiresAt,
    user: {
      id: String(row.id),
      email,
      displayName: String(row.display_name),
      role,
      totpEnabled,
      hasGoogle: Boolean(row.google_sub),
      isActive: true,
      reauthVerifiedAt: nowUtcIso(),
    },
  });
}

export async function logoutAdminHandler(c: Context<{ Bindings: Env }>) {
  const token = extractSessionToken(c);
  if (token) {
    const tokenHash = await sha256Hex(token);
    await c.env.DB.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').bind(tokenHash).run();
  }
  c.header('Set-Cookie', buildSessionCookie('', c.req.url, 0));
  return c.json({ ok: true });
}

export async function reauthAdminHandler(c: Context<{ Bindings: Env }>) {
  const auth = await requireAdmin(c);
  if (auth instanceof Response) return auth;
  const ip = c.req.header('CF-Connecting-IP') || 'local';
  if (!(await checkPersistentRateLimit(c.env.DB, `reauth:${auth.user.id}:${ip}`, 10, 900))) {
    return c.json({ error: 'Too many verification attempts. Please wait 15 minutes.' }, 429);
  }

  const body = (await c.req.json().catch(() => ({}))) as { password?: string; totpCode?: string };
  const row = await c.env.DB.prepare('SELECT * FROM admin_users WHERE id = ?')
    .bind(auth.user.id)
    .first<Record<string, unknown>>();
  if (!row || !row.password_hash || !row.password_salt) {
    return c.json({ error: 'Password verification unavailable.' }, 400);
  }
  const passOk = await verifyPbkdf2(body.password || '', String(row.password_hash), String(row.password_salt));
  if (!passOk) {
    return c.json({ error: 'Invalid password.' }, 401);
  }
  if (Number(row.totp_enabled) === 1 && row.totp_secret_encrypted) {
    const secret = await decryptAesGcm(String(row.totp_secret_encrypted), getSecretKey(c.env));
    const totpOk = await verifyTotp(secret, body.totpCode || '');
    if (!totpOk) {
      return c.json({ error: 'Valid 2FA authenticator code is required.' }, 401);
    }
  }

  const now = nowUtcIso();
  await c.env.DB.prepare('UPDATE admin_sessions SET reauth_verified_at = ? WHERE id = ?')
    .bind(now, auth.sessionId)
    .run();
  await recordAuditLog(c.env, auth.user.id, auth.user.email, 'admin_reauthenticated', 'admin_session', auth.sessionId);
  return c.json({ ok: true, reauthVerifiedAt: now });
}

export async function setup2faHandler(c: Context<{ Bindings: Env }>) {
  const auth = await requireAdmin(c, { ownerOnly: true });
  if (auth instanceof Response) return auth;

  const secret = generateBase32Secret(20);
  const encrypted = await encryptAesGcm(secret, getSecretKey(c.env));
  await c.env.DB.prepare('UPDATE admin_users SET totp_secret_encrypted = ?, updated_at = ? WHERE id = ?')
    .bind(encrypted, nowUtcIso(), auth.user.id)
    .run();

  const issuer = 'ETHEREAL Admin';
  const otpauthUrl = `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(auth.user.email)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;

  return c.json({ secret, otpauthUrl, otpauthUri: otpauthUrl });
}

export async function enable2faHandler(c: Context<{ Bindings: Env }>) {
  const auth = await requireAdmin(c, { ownerOnly: true });
  if (auth instanceof Response) return auth;
  const ip = c.req.header('CF-Connecting-IP') || 'local';
  if (!(await checkPersistentRateLimit(c.env.DB, `2fa_enable:${auth.user.id}:${ip}`, 10, 900))) {
    return c.json({ error: 'Too many 2FA verification attempts. Please wait 15 minutes.' }, 429);
  }

  const body = (await c.req.json().catch(() => ({}))) as { code?: string };
  const row = await c.env.DB.prepare('SELECT totp_secret_encrypted FROM admin_users WHERE id = ?')
    .bind(auth.user.id)
    .first<{ totp_secret_encrypted: string | null }>();

  if (!row?.totp_secret_encrypted) {
    return c.json({ error: 'Start 2FA setup first.' }, 400);
  }
  const secret = await decryptAesGcm(row.totp_secret_encrypted, getSecretKey(c.env));
  const ok = await verifyTotp(secret, body.code || '');
  if (!ok) {
    return c.json({ error: 'Verification code did not match. Check your device time.' }, 400);
  }

  const plainCodes = Array.from({ length: 8 }, () => randomHex(4).toUpperCase());
  const hashedCodes = await Promise.all(plainCodes.map((code) => sha256Hex(code)));

  await c.env.DB.prepare(
    'UPDATE admin_users SET totp_enabled = 1, recovery_codes_json = ?, updated_at = ? WHERE id = ?'
  )
    .bind(JSON.stringify(hashedCodes), nowUtcIso(), auth.user.id)
    .run();

  await recordAuditLog(c.env, auth.user.id, auth.user.email, '2fa_enabled', 'admin_user', auth.user.id);
  return c.json({ enabled: true, recoveryCodes: plainCodes });
}

export async function disable2faHandler(c: Context<{ Bindings: Env }>) {
  const auth = await requireAdmin(c, { ownerOnly: true, requireReauth: true });
  if (auth instanceof Response) return auth;

  await c.env.DB.prepare(
    `UPDATE admin_users SET totp_enabled = 0, totp_secret_encrypted = NULL, recovery_codes_json = '[]', updated_at = ? WHERE id = ?`
  )
    .bind(nowUtcIso(), auth.user.id)
    .run();

  await recordAuditLog(c.env, auth.user.id, auth.user.email, '2fa_disabled', 'admin_user', auth.user.id);
  return c.json({ enabled: false });
}

export async function changePasswordHandler(c: Context<{ Bindings: Env }>) {
  const auth = await requireAdmin(c, { ownerOnly: true, requireReauth: true });
  if (auth instanceof Response) return auth;

  const body = (await c.req.json().catch(() => ({}))) as { newPassword?: string };
  if (!body.newPassword || body.newPassword.length < 10) {
    return c.json({ error: 'New password must be at least 10 characters.' }, 400);
  }
  const { hash, salt } = await pbkdf2Hash(body.newPassword);
  await c.env.DB.prepare(
    'UPDATE admin_users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE id = ?'
  )
    .bind(hash, salt, nowUtcIso(), auth.user.id)
    .run();

  await recordAuditLog(c.env, auth.user.id, auth.user.email, 'password_changed', 'admin_user', auth.user.id);
  return c.json({ ok: true });
}
