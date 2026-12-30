import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { first, nowIso, randomId, run } from '../worker/db';
import type { AuthUser } from '../worker/env';

export const SESSION_COOKIE = 'physiopal_session';
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

const PASSWORD_KEY_BYTES = 64;
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const derived = scryptSync(password, salt, PASSWORD_KEY_BYTES, SCRYPT_OPTIONS);
  return `scrypt$${salt.toString('base64url')}$${derived.toString('base64url')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  try {
    const salt = Buffer.from(parts[1], 'base64url');
    const expected = Buffer.from(parts[2], 'base64url');
    if (expected.length !== PASSWORD_KEY_BYTES) return false;
    const actual = scryptSync(password, salt, expected.length, SCRYPT_OPTIONS);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function isHttpsRequest(c: Context): boolean {
  const forwarded = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  if (forwarded) return forwarded === 'https';
  try {
    return new URL(c.req.url).protocol === 'https:';
  } catch {
    return false;
  }
}

export function setSessionCookie(c: Context, token: string): void {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: isHttpsRequest(c),
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  });
}

export async function createSession(db: D1Database, identityId: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  const id = hashSessionToken(token);
  const now = Date.now();
  const createdAt = nowIso();
  const expiresAt = new Date(now + SESSION_TTL_SECONDS * 1000).toISOString();
  await run(db, 'DELETE FROM auth_sessions WHERE expires_at < ?', createdAt);
  await run(
    db,
    'INSERT INTO auth_sessions (id, identity_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
    id,
    identityId,
    expiresAt,
    createdAt,
  );
  return token;
}

export async function destroySession(c: Context, db: D1Database): Promise<void> {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    await run(db, 'DELETE FROM auth_sessions WHERE id = ?', hashSessionToken(token));
  }
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
}

function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

/** Resolves the signed-in identity from the HttpOnly session cookie. */
export async function resolveAuthUser(request: Request, db: D1Database): Promise<AuthUser | null> {
  const token = readCookie(request.headers.get('cookie'), SESSION_COOKIE);
  if (!token) return null;
  const sessionId = hashSessionToken(token);
  const row = await first<{
    identity_id: string;
    expires_at: string;
    email: string;
    name: string;
    email_verified: number;
  }>(
    db,
    `SELECT s.identity_id, s.expires_at, i.email, i.name, i.email_verified
     FROM auth_sessions s JOIN auth_identities i ON i.id = s.identity_id
     WHERE s.id = ?`,
    sessionId,
  );
  if (!row) return null;
  if (Date.parse(row.expires_at) <= Date.now()) {
    await run(db, 'DELETE FROM auth_sessions WHERE id = ?', sessionId);
    return null;
  }
  return {
    sub: row.identity_id,
    email: row.email,
    name: row.name,
    email_verified: Number(row.email_verified) === 1,
  };
}

export function newIdentityId(): string {
  return randomId();
}
