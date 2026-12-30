import type { Hono } from 'hono';
import { z } from 'zod';
import type { AdminUserRow, AuditLogRow, VerificationStatus } from '../../shared/types';
import { all, changes, first, nowIso, run } from '../db';
import type { AppEnv } from '../env';
import { badRequest, notFound, parseBody } from '../http';
import { requireAppUser, requireRole } from '../middleware';
import { adminVerifySchema } from '../schema';
import { audit, listAuditLogs, notify } from '../services/notifications';

const uuidSchema = z.string().uuid();

export function registerAdminRoutes(app: Hono<AppEnv>): void {
  app.use('/api/admin/*', requireAppUser, requireRole('admin'));

  app.get('/api/admin/overview', async (c) => {
    const db = c.env.DB;
    const counts = await first<{ users: number; patients: number; physios: number; pending: number; verified: number; links: number }>(
      db,
      `SELECT
        (SELECT COUNT(*) FROM users) AS users,
        (SELECT COUNT(*) FROM users WHERE role = 'patient') AS patients,
        (SELECT COUNT(*) FROM users WHERE role = 'physiotherapist') AS physios,
        (SELECT COUNT(*) FROM physiotherapist_profiles WHERE verification_status = 'pending') AS pending,
        (SELECT COUNT(*) FROM physiotherapist_profiles WHERE verification_status = 'verified') AS verified,
        (SELECT COUNT(*) FROM doctor_patient_links WHERE status = 'active') AS links`,
    );
    const physios = await all<{
      id: string; name: string; email: string | null; created_at: string; last_seen_at: string | null;
      verification_status: VerificationStatus; clinic_name: string; license_number: string; specialty: string; bio: string; verified_at: string | null; patients: number;
    }>(
      db,
      `SELECT u.id, u.name, u.email, u.created_at, u.last_seen_at,
              pp.verification_status, pp.clinic_name, pp.license_number, pp.specialty, pp.bio, pp.verified_at,
              (SELECT COUNT(*) FROM doctor_patient_links l WHERE l.physiotherapist_id = u.id AND l.status = 'active') AS patients
       FROM users u JOIN physiotherapist_profiles pp ON pp.user_id = u.id
       WHERE u.role = 'physiotherapist'
       ORDER BY CASE pp.verification_status WHEN 'pending' THEN 0 WHEN 'rejected' THEN 1 ELSE 2 END, pp.created_at ASC`,
    );
    const users = await all<{
      id: string; name: string; email: string | null; role: 'patient' | 'physiotherapist' | 'admin'; created_at: string; last_seen_at: string | null;
      verification_status: VerificationStatus | null; clinic_name: string | null; license_number: string | null; patients: number | null;
    }>(
      db,
      `SELECT u.id, u.name, u.email, u.role, u.created_at, u.last_seen_at,
              pp.verification_status, pp.clinic_name, pp.license_number,
              CASE WHEN u.role = 'physiotherapist' THEN (SELECT COUNT(*) FROM doctor_patient_links l WHERE l.physiotherapist_id = u.id AND l.status = 'active') ELSE NULL END AS patients
       FROM users u LEFT JOIN physiotherapist_profiles pp ON pp.user_id = u.id
       ORDER BY u.created_at DESC LIMIT 100`,
    );
    const userRows: AdminUserRow[] = users.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      createdAt: u.created_at,
      lastSeenAt: u.last_seen_at,
      verificationStatus: u.verification_status,
      clinicName: u.clinic_name,
      licenseNumber: u.license_number,
      patients: u.patients != null ? Number(u.patients) : null,
    }));
    const audits: AuditLogRow[] = await listAuditLogs(db, 80);
    return c.json({
      stats: {
        users: Number(counts?.users ?? 0),
        patients: Number(counts?.patients ?? 0),
        physiotherapists: Number(counts?.physios ?? 0),
        pendingVerification: Number(counts?.pending ?? 0),
        verifiedPhysiotherapists: Number(counts?.verified ?? 0),
        activeCareLinks: Number(counts?.links ?? 0),
      },
      physiotherapists: physios.map((p) => ({
        id: p.id,
        name: p.name,
        email: p.email,
        createdAt: p.created_at,
        lastSeenAt: p.last_seen_at,
        verificationStatus: p.verification_status,
        clinicName: p.clinic_name,
        licenseNumber: p.license_number,
        specialty: p.specialty,
        bio: p.bio,
        verifiedAt: p.verified_at,
        activePatients: Number(p.patients ?? 0),
      })),
      users: userRows,
      audits,
    });
  });

  app.post('/api/admin/physiotherapists/:id/verify', async (c) => {
    const admin = c.get('user');
    const id = uuidSchema.safeParse(c.req.param('id'));
    if (!id.success) throw notFound('Physiotherapist not found');
    const body = await parseBody(c, adminVerifySchema);
    const db = c.env.DB;
    const physio = await first<{ user_id: string; name: string; email: string | null; verification_status: VerificationStatus; license_number: string; clinic_name: string }>(
      db,
      `SELECT pp.user_id, u.name, u.email, pp.verification_status, pp.license_number, pp.clinic_name
       FROM physiotherapist_profiles pp JOIN users u ON u.id = pp.user_id WHERE pp.user_id = ?`,
      id.data,
    );
    if (!physio) throw notFound('Physiotherapist not found');
    if (body.decision === 'verified' && !physio.license_number.trim()) {
      throw badRequest('This physiotherapist has not entered a license number yet.');
    }
    const now = nowIso();
    const result = await run(
      db,
      `UPDATE physiotherapist_profiles
       SET verification_status = ?, verified_at = ?, verified_by = ?, updated_at = ?
       WHERE user_id = ?`,
      body.decision,
      body.decision === 'verified' ? now : null,
      body.decision === 'verified' ? admin.id : null,
      now,
      id.data,
    );
    if (changes(result) === 0) throw notFound('Physiotherapist not found');
    await audit(db, {
      actorUserId: admin.id,
      action: body.decision === 'verified' ? 'physio.verified' : 'physio.rejected',
      entityType: 'physiotherapist_profile',
      entityId: id.data,
      metadata: { previousStatus: physio.verification_status, note: body.note || undefined },
    });
    await notify(db, {
      userId: id.data,
      type: 'verification',
      title: body.decision === 'verified' ? 'Your physiotherapist account is verified' : 'Your verification needs attention',
      body:
        body.decision === 'verified'
          ? 'You can now invite patients, build your library and assign routines.'
          : body.note || 'An administrator could not verify your details. Update your profile and resubmit, or contact support.',
      link: '/physio',
      dedupeKey: `verification:${body.decision}:${now}`,
    });
    return c.json({ ok: true, verificationStatus: body.decision });
  });
}
