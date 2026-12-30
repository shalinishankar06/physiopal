import { createMiddleware } from 'hono/factory';
import type { Role } from '../shared/types';
import { first, getPhysioProfile, mapUser, nowIso, run } from './db';
import type { AppEnv, AuthUser, UserRow } from './env';
import { HttpError, forbidden, unauthorized } from './http';

const LAST_SEEN_THROTTLE_MS = 5 * 60 * 1000;

/**
 * Loads the existing PhysioPal user for a signed-in identity and keeps profile
 * fields fresh. It never creates an account: onboarding does.
 */
export async function syncIdentity(db: D1Database, authUser: AuthUser): Promise<UserRow | null> {
  const row = await first<UserRow>(db, 'SELECT * FROM users WHERE auth_sub = ?', authUser.sub);
  if (!row) return null;
  const email = authUser.email ? authUser.email.trim().toLowerCase() : null;
  const verified = authUser.email_verified === true ? 1 : 0;
  const now = Date.now();
  const lastSeen = row.last_seen_at ? Date.parse(row.last_seen_at) : 0;
  const shouldUpdate =
    (email && email !== row.email) ||
    verified !== row.email_verified ||
    !lastSeen ||
    now - lastSeen > LAST_SEEN_THROTTLE_MS;
  if (shouldUpdate) {
    const nextEmail = email ?? row.email;
    const nextVerified = email ? verified : row.email_verified;
    await run(
      db,
      'UPDATE users SET email = ?, email_verified = ?, last_seen_at = ?, updated_at = ? WHERE id = ?',
      nextEmail,
      nextVerified,
      nowIso(),
      nowIso(),
      row.id,
    );
    return { ...row, email: nextEmail, email_verified: nextVerified, last_seen_at: nowIso() };
  }
  return row;
}

export const requireAppUser = createMiddleware<AppEnv>(async (c, next) => {
  const authUser = c.get('authUser');
  if (!authUser) throw unauthorized();
  const row = await syncIdentity(c.env.DB, authUser);
  if (!row) throw new HttpError(403, 'Finish setting up your account first', 'ONBOARDING_REQUIRED');
  c.set('user', mapUser(row));
  await next();
});

export function requireRole(...roles: Role[]) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const user = c.get('user');
    if (!user) throw unauthorized();
    if (!roles.includes(user.role)) {
      throw forbidden('Your account role cannot access this area');
    }
    await next();
  });
}

/** Clinical physiotherapist routes require an administrator-verified profile. */
export const requireVerifiedPhysio = createMiddleware<AppEnv>(async (c, next) => {
  const user = c.get('user');
  if (!user) throw unauthorized();
  if (user.role !== 'physiotherapist') throw forbidden('Physiotherapist access required');
  const profile = await getPhysioProfile(c.env.DB, user.id);
  if (!profile || profile.verificationStatus !== 'verified') {
    throw new HttpError(403, 'Your physiotherapist account is waiting for administrator verification', 'PHYSIO_UNVERIFIED');
  }
  c.set('physioProfile', profile);
  await next();
});

export function adminEmails(env: { ADMIN_EMAILS?: string }): string[] {
  return (env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function isAdminEmail(env: { ADMIN_EMAILS?: string }, email: string | null | undefined): boolean {
  if (!email) return false;
  return adminEmails(env).includes(email.trim().toLowerCase());
}
