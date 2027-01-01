import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { ACCESSORY_CATALOG } from '../../shared/constants';
import {
  createSession,
  destroySession,
  hashPassword,
  setSessionCookie,
  verifyPassword,
} from '../../server/auth';
import type { AccessoryId, MeResponse } from '../../shared/types';
import {
  all,
  changes,
  first,
  getPhysioProfile,
  mapPhysioProfile,
  mapUser,
  nowIso,
  randomId,
  run,
} from '../db';
import type { AppEnv, UserRow } from '../env';
import { HttpError, badRequest, conflict, forbidden, isUniqueViolation, notFound, parseBody, parseQuery, unauthorized } from '../http';
import { isAdminEmail, requireAppUser, syncIdentity } from '../middleware';
import {
  acceptInviteSchema,
  companionUpdateSchema,
  loginSchema,
  notificationListSchema,
  onboardingSchema,
  profileUpdateSchema,
  registerSchema,
  reminderSchema,
  isValidTimezone,
} from '../schema';
import { setEquippedAccessory, syncCompanion } from '../services/companion';
import { audit, listNotifications, notify, unreadCount } from '../services/notifications';
import { getPatientProfileRow, reminderInfoFromProfile, reminderDaysFromCsv } from '../services/patient-state';

const DUMMY_PASSWORD_HASH = hashPassword('physiopal-dummy-password');
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

function clientIp(c: Context<AppEnv>): string {
  return (c.req.header('x-forwarded-for') ?? '').split(',')[0]?.trim() || 'local';
}

function pruneLoginAttempts(now: number): void {
  if (loginAttempts.size < 1000) return;
  for (const [key, value] of loginAttempts) {
    if (value.resetAt <= now) loginAttempts.delete(key);
  }
}

async function buildMe(c: Context<AppEnv>): Promise<MeResponse> {
  const authUser = c.get('authUser');
  if (!authUser) throw unauthorized();
  let row = await syncIdentity(c.env.DB, authUser);
  const userCount = Number((await first<{ count: number }>(c.env.DB, 'SELECT COUNT(*) AS count FROM users'))?.count ?? 0);
  const isFirstUser = !row && userCount === 0;
  let physioProfile = null;
  if (row?.role === 'physiotherapist') {
    const profile = await getPhysioProfile(c.env.DB, row.id);
    physioProfile = profile;
  }
  return {
    authenticated: true,
    user: row ? mapUser(row) : null,
    needsOnboarding: !row,
    isFirstUser,
    canBeAdmin: row?.role === 'admin' || isAdminEmail(c.env, authUser.email) || isFirstUser,
    identity: { name: authUser.name ?? null, email: authUser.email ?? null },
    physioProfile,
    unreadNotifications: row ? await unreadCount(c.env.DB, row.id) : 0,
  };
}

export function registerAuthRoutes(app: Hono<AppEnv>): void {
  app.get('/api/health', (c) =>
    c.json({ ok: true, service: 'physiopal', persistentStorage: c.env.storagePersistent ?? null }),
  );

  app.post('/api/auth/register', async (c) => {
    const body = await parseBody(c, registerSchema);
    const existing = await first<{ id: string }>(c.env.DB, 'SELECT id FROM auth_identities WHERE email = ?', body.email);
    if (existing) {
      throw conflict('An account with this email already exists. Sign in instead.', 'EMAIL_IN_USE');
    }
    const identityId = randomId();
    const now = nowIso();
    const passwordHash = hashPassword(body.password);
    try {
      await run(
        c.env.DB,
        `INSERT INTO auth_identities (id, email, name, password_hash, email_verified, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`,
        identityId,
        body.email,
        body.name,
        passwordHash,
        now,
        now,
      );
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict('An account with this email already exists. Sign in instead.', 'EMAIL_IN_USE');
      }
      throw error;
    }
    const token = await createSession(c.env.DB, identityId);
    setSessionCookie(c, token);
    await audit(c.env.DB, {
      actorUserId: null,
      action: 'auth.registered',
      entityType: 'auth_identity',
      entityId: identityId,
    });
    return c.json({ ok: true }, 201);
  });

  app.post('/api/auth/login', async (c) => {
    const body = await parseBody(c, loginSchema);
    const now = Date.now();
    pruneLoginAttempts(now);
    const attemptKey = `${clientIp(c)}|${body.email}`;
    const attempts = loginAttempts.get(attemptKey);
    if (attempts && attempts.resetAt > now && attempts.count >= LOGIN_MAX_ATTEMPTS) {
      throw new HttpError(429, 'Too many sign-in attempts. Wait a few minutes and try again.', 'RATE_LIMITED');
    }

    const identity = await first<{ id: string; email: string; name: string; password_hash: string }>(
      c.env.DB,
      'SELECT id, email, name, password_hash FROM auth_identities WHERE email = ?',
      body.email,
    );
    const passwordOk = verifyPassword(body.password, identity?.password_hash ?? DUMMY_PASSWORD_HASH);
    if (!identity || !passwordOk) {
      const next = attempts && attempts.resetAt > now
        ? { count: attempts.count + 1, resetAt: attempts.resetAt }
        : { count: 1, resetAt: now + LOGIN_WINDOW_MS };
      loginAttempts.set(attemptKey, next);
      throw new HttpError(401, 'Incorrect email or password.', 'INVALID_CREDENTIALS');
    }
    loginAttempts.delete(attemptKey);
    const token = await createSession(c.env.DB, identity.id);
    setSessionCookie(c, token);
    await audit(c.env.DB, {
      actorUserId: null,
      action: 'auth.signed_in',
      entityType: 'auth_identity',
      entityId: identity.id,
    });
    return c.json({ ok: true });
  });

  app.post('/api/auth/logout', async (c) => {
    await destroySession(c, c.env.DB);
    return c.json({ ok: true });
  });

  app.get('/api/me', async (c) => {
    const authUser = c.get('authUser');
    if (!authUser) throw unauthorized();
    return c.json(await buildMe(c));
  });

  app.post('/api/onboarding', async (c) => {
    const authUser = c.get('authUser');
    if (!authUser) throw unauthorized();
    const body = await parseBody(c, onboardingSchema);
    const existing = await first<UserRow>(c.env.DB, 'SELECT * FROM users WHERE auth_sub = ?', authUser.sub);
    if (existing) throw conflict('Your account is already set up', 'ALREADY_ONBOARDED');

    const countRow = await first<{ count: number }>(c.env.DB, 'SELECT COUNT(*) AS count FROM users');
    const userCount = Number(countRow?.count ?? 0);
    let role: UserRow['role'];
    if (userCount === 0) {
      role = 'admin';
    } else if (body.role === 'admin') {
      if (!isAdminEmail(c.env, authUser.email)) throw forbidden('Administrator access is not enabled for this account');
      role = 'admin';
    } else {
      role = body.role;
    }

    const email = authUser.email ? authUser.email.trim().toLowerCase() : null;
    const fallbackName = email ? email.split('@')[0].slice(0, 60) : 'Friend';
    const name = (body.name || authUser.name || fallbackName).trim().slice(0, 80) || 'Friend';
    const timezone = body.timezone && isValidTimezone(body.timezone) ? body.timezone : 'UTC';
    const now = nowIso();
    const userId = randomId();

    const statements = [
      c.env.DB.prepare(
        `INSERT INTO users (id, auth_sub, email, email_verified, name, role, created_at, updated_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(userId, authUser.sub, email, authUser.email_verified === true ? 1 : 0, name, role, now, now, now),
    ];
    if (role === 'patient') {
      statements.push(
        c.env.DB.prepare(
          `INSERT INTO patient_profiles (user_id, reminder_enabled, reminder_time, reminder_days, timezone, created_at, updated_at)
           VALUES (?, 0, '09:00', '1,2,3,4,5,6,0', ?, ?, ?)`,
        ).bind(userId, timezone, now, now),
        c.env.DB.prepare(
          `INSERT INTO companion_profiles (user_id, companion_name, equipped_accessory, unlocked_accessories, created_at, updated_at)
           VALUES (?, 'Pip', 'sprout', '["none","sprout"]', ?, ?)`,
        ).bind(userId, now, now),
      );
    } else if (role === 'physiotherapist') {
      statements.push(
        c.env.DB.prepare(
          `INSERT INTO physiotherapist_profiles (user_id, clinic_name, specialty, bio, license_number, verification_status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
        ).bind(userId, body.clinicName, body.specialty, body.bio, body.licenseNumber, now, now),
      );
    }

    try {
      await c.env.DB.batch(statements);
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict('Your account is already set up', 'ALREADY_ONBOARDED');
      throw error;
    }

    await audit(c.env.DB, {
      actorUserId: userId,
      action: role === 'admin' && userCount === 0 ? 'admin.bootstrapped' : 'user.onboarded',
      entityType: 'user',
      entityId: userId,
      metadata: { role },
    });
    if (role !== 'admin' && userCount === 0) {
      // Defensive: the first account is always the administrator.
      await run(c.env.DB, "UPDATE users SET role = 'admin' WHERE id = ?", userId);
      role = 'admin';
    }
    return c.json({ ok: true, role }, 201);
  });

  app.patch('/api/profile', requireAppUser, async (c) => {
    const user = c.get('user');
    const body = await parseBody(c, profileUpdateSchema);
    const now = nowIso();
    if (body.name !== undefined) {
      await run(c.env.DB, 'UPDATE users SET name = ?, updated_at = ? WHERE id = ?', body.name, now, user.id);
    }
    if (user.role === 'patient' && body.dateOfBirth !== undefined) {
      const dob = body.dateOfBirth === '' ? null : body.dateOfBirth;
      await getPatientProfileRow(c.env.DB, user.id);
      await run(c.env.DB, 'UPDATE patient_profiles SET date_of_birth = ?, updated_at = ? WHERE user_id = ?', dob, now, user.id);
    }
    if (user.role === 'physiotherapist' && c.get('authUser')) {
      const profile = await getPhysioProfile(c.env.DB, user.id);
      if (!profile) throw notFound('Physiotherapist profile not found');
      const clinicName = body.clinicName ?? profile.clinicName;
      const specialty = body.specialty ?? profile.specialty;
      const licenseNumber = body.licenseNumber ?? profile.licenseNumber;
      const bio = body.bio ?? profile.bio;
      // A rejected application returns to the review queue when the physiotherapist edits it.
      const status = profile.verificationStatus === 'rejected' ? 'pending' : profile.verificationStatus;
      await run(
        c.env.DB,
        `UPDATE physiotherapist_profiles
         SET clinic_name = ?, specialty = ?, license_number = ?, bio = ?, verification_status = ?,
             verified_at = CASE WHEN ? = 'pending' THEN NULL ELSE verified_at END,
             verified_by = CASE WHEN ? = 'pending' THEN NULL ELSE verified_by END,
             updated_at = ?
         WHERE user_id = ?`,
        clinicName,
        specialty,
        licenseNumber,
        bio,
        status,
        status,
        status,
        now,
        user.id,
      );
      await audit(c.env.DB, {
        actorUserId: user.id,
        action: status === 'pending' && profile.verificationStatus === 'rejected' ? 'physio.resubmitted' : 'physio.profile_updated',
        entityType: 'physiotherapist_profile',
        entityId: user.id,
      });
    }
    const row = await first<UserRow>(c.env.DB, 'SELECT * FROM users WHERE id = ?', user.id);
    const physioProfile = user.role === 'physiotherapist' ? await getPhysioProfile(c.env.DB, user.id) : null;
    return c.json({ user: row ? mapUser(row) : user, physioProfile });
  });

  app.get('/api/patient/profile', requireAppUser, async (c) => {
    const user = c.get('user');
    if (user.role !== 'patient') throw forbidden('Patient access required');
    const profile = await getPatientProfileRow(c.env.DB, user.id);
    const companion = await syncCompanion(c.env.DB, user.id, { persist: true });
    const link = await first<{ name: string; email: string | null; clinic_name: string; specialty: string; created_at: string }>(
      c.env.DB,
      `SELECT u.name, u.email, COALESCE(pp.clinic_name, '') AS clinic_name, COALESCE(pp.specialty, '') AS specialty, l.created_at
       FROM doctor_patient_links l JOIN users u ON u.id = l.physiotherapist_id
       LEFT JOIN physiotherapist_profiles pp ON pp.user_id = u.id
       WHERE l.patient_id = ? AND l.status = 'active' LIMIT 1`,
      user.id,
    );
    return c.json({
      user,
      profile: {
        userId: profile.user_id,
        dateOfBirth: profile.date_of_birth,
        reminder: reminderInfoFromProfile(profile),
        timezone: profile.timezone,
      },
      physiotherapist: link
        ? { name: link.name, email: link.email, clinicName: link.clinic_name, specialty: link.specialty, linkedSince: link.created_at }
        : null,
      companion: companion.state,
    });
  });

  app.patch('/api/patient/reminders', requireAppUser, async (c) => {
    const user = c.get('user');
    if (user.role !== 'patient') throw forbidden('Patient access required');
    const body = await parseBody(c, reminderSchema);
    await getPatientProfileRow(c.env.DB, user.id);
    const days = Array.from(new Set(body.days)).sort((a, b) => a - b);
    await run(
      c.env.DB,
      `UPDATE patient_profiles SET reminder_enabled = ?, reminder_time = ?, reminder_days = ?, timezone = ?, updated_at = ? WHERE user_id = ?`,
      body.enabled ? 1 : 0,
      body.time,
      days.join(','),
      body.timezone,
      nowIso(),
      user.id,
    );
    await audit(c.env.DB, {
      actorUserId: user.id,
      action: 'patient.reminders_updated',
      entityType: 'patient_profile',
      entityId: user.id,
      metadata: { enabled: body.enabled },
    });
    const profile = await getPatientProfileRow(c.env.DB, user.id);
    return c.json({ reminder: reminderInfoFromProfile(profile) });
  });

  app.get('/api/companion', requireAppUser, async (c) => {
    const user = c.get('user');
    if (user.role !== 'patient') throw forbidden('Patient access required');
    const result = await syncCompanion(c.env.DB, user.id, { persist: true });
    return c.json(result.state);
  });

  app.patch('/api/companion', requireAppUser, async (c) => {
    const user = c.get('user');
    if (user.role !== 'patient') throw forbidden('Patient access required');
    const body = await parseBody(c, companionUpdateSchema);
    const allowed = ACCESSORY_CATALOG.map((a) => a.id) as string[];
    if (!allowed.includes(body.equippedAccessory)) throw badRequest('Unknown accessory');
    try {
      const result = await setEquippedAccessory(c.env.DB, user.id, body.equippedAccessory);
      return c.json(result.state);
    } catch (error) {
      if (error instanceof Error && error.message === 'ACCESSORY_LOCKED') {
        throw forbidden('That accessory has not been unlocked yet');
      }
      throw error;
    }
  });

  app.get('/api/notifications', requireAppUser, async (c) => {
    const user = c.get('user');
    const query = parseQuery(c, notificationListSchema);
    return c.json({
      notifications: await listNotifications(c.env.DB, user.id, query.limit),
      unread: await unreadCount(c.env.DB, user.id),
    });
  });

  app.post('/api/notifications/read-all', requireAppUser, async (c) => {
    const user = c.get('user');
    await run(c.env.DB, 'UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL', nowIso(), user.id);
    return c.json({ ok: true, unread: 0 });
  });

  app.post('/api/notifications/:id/read', requireAppUser, async (c) => {
    const user = c.get('user');
    const id = c.req.param('id');
    if (!z.string().uuid().safeParse(id).success) throw badRequest('Invalid notification id');
    const result = await run(
      c.env.DB,
      'UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL',
      nowIso(),
      id,
      user.id,
    );
    if (changes(result) === 0) {
      // Idempotent for already-read notifications, 404 for foreign ids.
      const owned = await first<{ id: string }>(c.env.DB, 'SELECT id FROM notifications WHERE id = ? AND user_id = ?', id, user.id);
      if (!owned) throw notFound('Notification not found');
    }
    return c.json({ ok: true, unread: await unreadCount(c.env.DB, user.id) });
  });
}

export async function reminderDaysOrThrow(csv: string): Promise<number[]> {
  const days = reminderDaysFromCsv(csv);
  if (!days.length) throw badRequest('No reminder days configured');
  return days;
}
