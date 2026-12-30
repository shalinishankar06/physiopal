import type { Hono } from 'hono';
import { z } from 'zod';
import { estimateTotalMinutes, summaryLine, totalReps } from '../../shared/calc';
import { ALLOWED_VIDEO_TYPES, INVITE_TTL_HOURS, MAX_EXERCISES_PER_ROUTINE, MAX_VIDEO_BYTES } from '../../shared/constants';
import type {
  Exercise,
  InvitationInfo,
  PhysioHomeResponse,
  PhysioPatientDetail,
  PhysioPatientSummary,
  PhysioPlaylistDetail,
  PhysioPlaylistSummary,
  PhysioPrescriptionDetail,
  PhysioPrescriptionSummary,
  PhysioReportsResponse,
  PhysioReportRow,
  PrescriptionItem,
} from '../../shared/types';
import { all, changes, first, getPhysioProfile, nowIso, randomId, run } from '../db';
import type { AppEnv } from '../env';
import { badRequest, conflict, forbidden, isUniqueViolation, notFound, parseBody, parseQuery } from '../http';
import { requireAppUser, requireRole, requireVerifiedPhysio } from '../middleware';
import {
  archiveSchema,
  exerciseInputSchema,
  inviteCreateSchema,
  isValidTimezone,
  playlistInputSchema,
  playlistPatchSchema,
  prescriptionConfigSchema,
  prescriptionCreateSchema,
  prescriptionUpdateSchema,
} from '../schema';
import { EXERCISE_SELECT, mapExercise, type ExerciseRow, type PlaylistRow } from '../services/exercise-map';
import { audit, notify } from '../services/notifications';
import {
  getActiveLinkForPair,
  getOwnedPlaylist,
  getOwnedPrescription,
  getPrescriptionItems,
  mapPrescriptionItem,
  type PrescriptionRow,
} from '../services/patient-data';
import {
  getPatientProfileRow,
  getRecentSessions,
  reminderDaysFromCsv,
} from '../services/patient-state';
import { buildPatientReport, summarizePeriod } from '../services/reports';
import { addDaysToKey, localDateKey, monthKey, nextReminderAt, startOfMonthKey, startOfWeekKey } from '../time';

const uuidSchema = z.string().uuid();
const listQuerySchema = z.object({
  archived: z.enum(['true', 'false', 'all']).optional().default('all'),
});

function idParam(c: { req: { param: (name: string) => string } }, name = 'id'): string {
  const parsed = uuidSchema.safeParse(c.req.param(name));
  if (!parsed.success) throw notFound('Resource not found');
  return parsed.data;
}

/** Reads the file signature so a renamed non-video file cannot be stored as a demonstration video. */
function detectVideoMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 12) {
    const box = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
    if (box === 'ftyp') {
      const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
      return brand.startsWith('qt') ? 'video/quicktime' : 'video/mp4';
    }
  }
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'video/webm';
  if (bytes.length >= 4 && bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) return 'video/ogg';
  return null;
}

async function hashInviteCode(code: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function newInviteCode(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

interface LinkPatientRow {
  id: string;
  email: string | null;
  name: string;
  created_at: string;
}

async function getLinkedPatient(db: D1Database, physioId: string, patientId: string): Promise<(LinkPatientRow & { linked_at: string }) | null> {
  return first<LinkPatientRow & { linked_at: string }>(
    db,
    `SELECT u.id, u.email, u.name, u.created_at, l.created_at AS linked_at
     FROM doctor_patient_links l JOIN users u ON u.id = l.patient_id
     WHERE l.physiotherapist_id = ? AND l.patient_id = ? AND l.status = 'active' LIMIT 1`,
    physioId,
    patientId,
  );
}

async function buildPatientSummary(db: D1Database, physioId: string, patientId: string): Promise<PhysioPatientSummary | null> {
  const patient = await first<{ id: string; name: string; email: string | null; created_at: string; date_of_birth: string | null; timezone: string }>(
    db,
    `SELECT u.id, u.name, u.email, u.created_at, pp.date_of_birth, COALESCE(pp.timezone, 'UTC') AS timezone
     FROM doctor_patient_links l JOIN users u ON u.id = l.patient_id
     LEFT JOIN patient_profiles pp ON pp.user_id = u.id
     WHERE l.physiotherapist_id = ? AND l.patient_id = ? AND l.status = 'active' LIMIT 1`,
    physioId,
    patientId,
  );
  if (!patient) return null;
  const tz = patient.timezone || 'UTC';
  const report = await buildPatientReport(db, patientId, tz);
  const rx = await first<{ prescriptions: number; exercises: number }>(
    db,
    `SELECT COUNT(DISTINCT p.id) AS prescriptions, COUNT(pe.id) AS exercises
     FROM prescriptions p
     JOIN doctor_patient_links l ON l.patient_id = p.patient_id AND l.physiotherapist_id = p.physiotherapist_id AND l.status = 'active'
     LEFT JOIN prescription_exercises pe ON pe.prescription_id = p.id
     WHERE p.physiotherapist_id = ? AND p.patient_id = ? AND p.status = 'active'`,
    physioId,
    patientId,
  );
  return {
    id: patient.id,
    name: patient.name,
    email: patient.email,
    joinedAt: patient.created_at,
    dateOfBirth: patient.date_of_birth,
    lastActiveAt: report.history[0]?.completedAt ?? null,
    activePrescriptions: Number(rx?.prescriptions ?? 0),
    activeExercises: Number(rx?.exercises ?? 0),
    currentWeek: report.currentWeek,
    currentMonth: report.currentMonth,
    totals: {
      finishedSessions: report.totals.finishedSessions,
      completedSessions: report.totals.completedSessions,
      partialSessions: report.totals.partialSessions,
      completedExercises: report.totals.completedExercises,
      assignedExercises: report.totals.assignedExercises,
      completionRate: report.totals.completionRate,
      durationSeconds: report.totals.durationSeconds,
    },
  };
}

function mapPlaylistSummary(row: PlaylistRow, exercises: { id: string; title: string; archived: boolean }[] = []): PhysioPlaylistSummary {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    estimatedMinutes: row.estimated_minutes,
    archived: Boolean(row.archived_at),
    exerciseCount: exercises.length,
    exercises,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function ownedExerciseIds(db: D1Database, physioId: string, ids: string[]): Promise<Map<string, ExerciseRow>> {
  const map = new Map<string, ExerciseRow>();
  for (const id of ids) {
    const row = await first<ExerciseRow>(db, `${EXERCISE_SELECT} WHERE e.id = ? AND e.physiotherapist_id = ?`, id, physioId);
    if (row) map.set(id, row);
  }
  return map;
}

interface ResolvedItem {
  id: string;
  exerciseId: string;
  position: number;
  exerciseName: string;
  description: string;
  instructions: string;
  exerciseType: 'repetition' | 'hold' | 'duration';
  videoId: string | null;
  sets: number;
  repsPerSet: number | null;
  sides: number;
  leftReps: number | null;
  rightReps: number | null;
  holdSeconds: number | null;
  restSeconds: number;
  durationSeconds: number | null;
  notes: string;
}

export function registerPhysioRoutes(app: Hono<AppEnv>): void {
  app.use('/api/physio/*', requireAppUser, requireRole('physiotherapist'));
  app.use('/api/physio/*', async (c, next) => {
    // Verification is required for every clinical resource. Home and profile
    // are the only routes available while an application is pending.
    const path = new URL(c.req.url).pathname;
    if (path === '/api/physio/home' || path === '/api/physio/profile') {
      await next();
      return;
    }
    await requireVerifiedPhysio(c, next);
  });

  app.get('/api/physio/home', async (c) => {
    const user = c.get('user');
    const db = c.env.DB;
    const profile = (await getPhysioProfile(db, user.id))!;
    const counts = await first<{ active_patients: number; active_prescriptions: number; exercises: number; playlists: number }>(
      db,
      `SELECT
        (SELECT COUNT(*) FROM doctor_patient_links WHERE physiotherapist_id = ? AND status = 'active') AS active_patients,
        (SELECT COUNT(*) FROM prescriptions WHERE physiotherapist_id = ? AND status = 'active') AS active_prescriptions,
        (SELECT COUNT(*) FROM exercises WHERE physiotherapist_id = ? AND archived_at IS NULL) AS exercises,
        (SELECT COUNT(*) FROM playlists WHERE physiotherapist_id = ? AND archived_at IS NULL) AS playlists`,
      user.id,
      user.id,
      user.id,
      user.id,
    );
    const pendingInvites = await first<{ count: number }>(
      db,
      'SELECT COUNT(*) AS count FROM patient_invitations WHERE physiotherapist_id = ? AND accepted_at IS NULL AND expires_at > ?',
      user.id,
      nowIso(),
    );
    const pendingRows = await all<{ id: string; patient_id: string; patient_name: string; title: string; created_at: string; exercise_count: number }>(
      db,
      `SELECT p.id, p.patient_id, u.name AS patient_name, p.title, p.created_at,
              (SELECT COUNT(*) FROM prescription_exercises pe WHERE pe.prescription_id = p.id) AS exercise_count
       FROM prescriptions p
       JOIN users u ON u.id = p.patient_id
       JOIN doctor_patient_links l ON l.patient_id = p.patient_id AND l.physiotherapist_id = p.physiotherapist_id AND l.status = 'active'
       WHERE p.physiotherapist_id = ? AND p.status = 'active'
         AND NOT EXISTS (
           SELECT 1 FROM workout_sessions ws
           WHERE ws.prescription_id = p.id AND ws.patient_id = p.patient_id AND ws.status IN ('completed', 'partial')
         )
       ORDER BY p.created_at DESC LIMIT 8`,
      user.id,
    );
    const links = await all<{ patient_id: string; timezone: string }>(
      db,
      `SELECT l.patient_id, COALESCE(pp.timezone, 'UTC') AS timezone
       FROM doctor_patient_links l LEFT JOIN patient_profiles pp ON pp.user_id = l.patient_id
       WHERE l.physiotherapist_id = ? AND l.status = 'active'`,
      user.id,
    );
    const today = new Date();
    const weekStart = startOfWeekKey(localDateKey(today, 'UTC'));
    const recentPatients: PhysioHomeResponse['recentPatients'] = [];
    let recentCompletions = 0;
    for (const link of links) {
      const patient = await buildPatientSummary(db, user.id, link.patient_id);
      if (!patient) continue;
      recentCompletions += patient.currentWeek.finishedSessions;
      recentPatients.push({
        id: patient.id,
        name: patient.name,
        lastActiveAt: patient.lastActiveAt,
        currentWeekRate: patient.currentWeek.completionRate,
      });
    }
    recentPatients.sort((a, b) => (b.lastActiveAt ?? '').localeCompare(a.lastActiveAt ?? ''));
    const home: PhysioHomeResponse = {
      physioProfile: profile,
      stats: {
        activePatients: Number(counts?.active_patients ?? 0),
        pendingInvitations: Number(pendingInvites?.count ?? 0),
        activePrescriptions: Number(counts?.active_prescriptions ?? 0),
        exercises: Number(counts?.exercises ?? 0),
        playlists: Number(counts?.playlists ?? 0),
        recentCompletions,
      },
      pendingAssignments: pendingRows.map((r) => ({
        prescriptionId: r.id,
        patientId: r.patient_id,
        patientName: r.patient_name,
        title: r.title,
        assignedAt: r.created_at,
        exerciseCount: Number(r.exercise_count),
      })),
      recentPatients: recentPatients.slice(0, 5),
    };
    return c.json(home);
  });

  app.get('/api/physio/patients', async (c) => {
    const user = c.get('user');
    const db = c.env.DB;
    const links = await all<{ patient_id: string }>(
      db,
      "SELECT patient_id FROM doctor_patient_links WHERE physiotherapist_id = ? AND status = 'active' ORDER BY created_at DESC",
      user.id,
    );
    const patients: PhysioPatientSummary[] = [];
    for (const link of links) {
      const summary = await buildPatientSummary(db, user.id, link.patient_id);
      if (summary) patients.push(summary);
    }
    const invites = await all<{ id: string; email: string; expires_at: string; created_at: string; accepted_at: string | null; accepted_by: string | null; accepted_name: string | null }>(
      db,
      `SELECT i.id, i.email, i.expires_at, i.created_at, i.accepted_at, i.accepted_by, u.name AS accepted_name
       FROM patient_invitations i LEFT JOIN users u ON u.id = i.accepted_by
       WHERE i.physiotherapist_id = ? ORDER BY i.created_at DESC LIMIT 30`,
      user.id,
    );
    const invitations: InvitationInfo[] = invites.map((i) => ({
      id: i.id,
      email: i.email,
      expiresAt: i.expires_at,
      createdAt: i.created_at,
      acceptedAt: i.accepted_at,
      link: i.accepted_by && i.accepted_name ? `/physio/patients/${i.accepted_by}` : undefined,
    }));
    return c.json({ patients, invitations });
  });

  app.get('/api/physio/patients/:id', async (c) => {
    const user = c.get('user');
    const patientId = idParam(c);
    const linked = await getLinkedPatient(c.env.DB, user.id, patientId);
    if (!linked) throw notFound('Patient not found');
    const stats = await buildPatientSummary(c.env.DB, user.id, patientId);
    if (!stats) throw notFound('Patient not found');
    const profile = await getPatientProfileRow(c.env.DB, patientId);
    const report = await buildPatientReport(c.env.DB, patientId, profile.timezone);
    const rxRows = await all<{ id: string; title: string; status: 'active' | 'archived'; created_at: string; exercise_count: number; completed_sessions: number; last_completed_at: string | null }>(
      c.env.DB,
      `SELECT p.id, p.title, p.status, p.created_at,
              (SELECT COUNT(*) FROM prescription_exercises pe WHERE pe.prescription_id = p.id) AS exercise_count,
              (SELECT COUNT(*) FROM workout_sessions ws WHERE ws.prescription_id = p.id AND ws.patient_id = p.patient_id AND ws.status = 'completed') AS completed_sessions,
              (SELECT MAX(ws.completed_at) FROM workout_sessions ws WHERE ws.prescription_id = p.id AND ws.patient_id = p.patient_id AND ws.status IN ('completed','partial')) AS last_completed_at
       FROM prescriptions p
       JOIN doctor_patient_links l ON l.patient_id = p.patient_id AND l.physiotherapist_id = p.physiotherapist_id AND l.status = 'active'
       WHERE p.physiotherapist_id = ? AND p.patient_id = ? ORDER BY p.created_at DESC`,
      user.id,
      patientId,
    );
    const detail: PhysioPatientDetail = {
      patient: {
        id: linked.id,
        name: linked.name,
        email: linked.email,
        joinedAt: linked.created_at,
        dateOfBirth: profile.date_of_birth,
        linkedAt: linked.linked_at,
      },
      stats,
      prescriptions: rxRows.map((r) => ({
        id: r.id,
        title: r.title,
        status: r.status,
        assignedAt: r.created_at,
        exerciseCount: Number(r.exercise_count),
        completedSessions: Number(r.completed_sessions),
        lastCompletedAt: r.last_completed_at,
      })),
      report,
    };
    return c.json(detail);
  });

  app.post('/api/physio/patients/:id/revoke', async (c) => {
    const user = c.get('user');
    const patientId = idParam(c);
    const linked = await getLinkedPatient(c.env.DB, user.id, patientId);
    if (!linked) throw notFound('Patient not found');
    const now = nowIso();
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE doctor_patient_links SET status = 'revoked', revoked_at = ?, revoked_by = ? WHERE physiotherapist_id = ? AND patient_id = ? AND status = 'active'").bind(now, user.id, user.id, patientId),
      c.env.DB.prepare("UPDATE workout_sessions SET status = 'abandoned', completed_at = ?, updated_at = ? WHERE patient_id = ? AND status = 'in_progress'").bind(now, now, patientId),
    ]);
    await audit(c.env.DB, { actorUserId: user.id, action: 'link.revoked', entityType: 'doctor_patient_link', entityId: patientId });
    return c.json({ ok: true });
  });

  // Invitations
  app.post('/api/physio/invitations', async (c) => {
    const user = c.get('user');
    const body = await parseBody(c, inviteCreateSchema);
    const db = c.env.DB;
    const existingPatient = await first<{ id: string }>(db, "SELECT id FROM users WHERE LOWER(email) = ? AND role = 'patient' LIMIT 1", body.email);
    if (existingPatient) {
      const already = await getActiveLinkForPair(db, user.id, existingPatient.id);
      if (already) throw conflict('This patient is already in your care team.');
    }
    const code = newInviteCode();
    const codeHash = await hashInviteCode(code);
    const id = randomId();
    const now = new Date();
    const expires = new Date(now.getTime() + INVITE_TTL_HOURS * 3600 * 1000);
    await run(
      db,
      `INSERT INTO patient_invitations (id, physiotherapist_id, email, code_hash, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      id,
      user.id,
      body.email,
      codeHash,
      expires.toISOString(),
      now.toISOString(),
    );
    await audit(db, { actorUserId: user.id, action: 'invitation.created', entityType: 'patient_invitation', entityId: id, metadata: { email: body.email } });
    return c.json({ invitation: { id, email: body.email, code, expiresAt: expires.toISOString(), createdAt: now.toISOString() } }, 201);
  });

  app.delete('/api/physio/invitations/:id', async (c) => {
    const user = c.get('user');
    const id = idParam(c);
    const result = await run(c.env.DB, 'DELETE FROM patient_invitations WHERE id = ? AND physiotherapist_id = ? AND accepted_at IS NULL', id, user.id);
    if (changes(result) === 0) throw notFound('Invitation not found');
    return c.json({ ok: true });
  });

  // Exercise library
  app.get('/api/physio/exercises', async (c) => {
    const user = c.get('user');
    const query = parseQuery(c, listQuerySchema);
    let sql = `${EXERCISE_SELECT} WHERE e.physiotherapist_id = ?`;
    if (query.archived === 'false') sql += ' AND e.archived_at IS NULL';
    if (query.archived === 'true') sql += ' AND e.archived_at IS NOT NULL';
    sql += ' ORDER BY e.archived_at IS NOT NULL, e.updated_at DESC';
    const rows = await all<ExerciseRow>(c.env.DB, sql, user.id);
    return c.json({ exercises: rows.map(mapExercise) });
  });

  async function saveExerciseFromBody(db: D1Database, body: z.infer<typeof exerciseInputSchema>, physioId: string, existingId?: string, existingVideoId?: string | null): Promise<Exercise> {
    const id = existingId ?? randomId();
    const now = nowIso();
    if (existingId) {
      const owned = await first<{ id: string }>(db, 'SELECT id FROM exercises WHERE id = ? AND physiotherapist_id = ?', id, physioId);
      if (!owned) throw notFound('Exercise not found');
      await run(
        db,
        `UPDATE exercises SET title = ?, description = ?, instructions = ?, exercise_type = ?, body_area = ?,
          default_sets = ?, default_reps_per_set = ?, default_sides = ?, default_left_reps = ?, default_right_reps = ?,
          default_hold_seconds = ?, default_rest_seconds = ?, default_duration_seconds = ?, default_notes = ?, updated_at = ?
         WHERE id = ? AND physiotherapist_id = ?`,
        body.title,
        body.description,
        body.instructions,
        body.exerciseType,
        body.bodyArea,
        body.sets,
        body.sides ? null : (body.repsPerSet ?? null),
        body.sides ? 1 : 0,
        body.sides ? (body.leftReps ?? null) : null,
        body.sides ? (body.rightReps ?? null) : null,
        body.exerciseType === 'duration' ? null : (body.holdSeconds ?? null),
        body.restSeconds,
        body.exerciseType === 'duration' ? (body.durationSeconds ?? null) : null,
        body.notes,
        now,
        id,
        physioId,
      );
    } else {
      await run(
        db,
        `INSERT INTO exercises (id, physiotherapist_id, title, description, instructions, exercise_type, body_area,
          default_sets, default_reps_per_set, default_sides, default_left_reps, default_right_reps,
          default_hold_seconds, default_rest_seconds, default_duration_seconds, default_notes, current_video_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        physioId,
        body.title,
        body.description,
        body.instructions,
        body.exerciseType,
        body.bodyArea,
        body.sets,
        body.sides ? null : (body.repsPerSet ?? null),
        body.sides ? 1 : 0,
        body.sides ? (body.leftReps ?? null) : null,
        body.sides ? (body.rightReps ?? null) : null,
        body.exerciseType === 'duration' ? null : (body.holdSeconds ?? null),
        body.restSeconds,
        body.exerciseType === 'duration' ? (body.durationSeconds ?? null) : null,
        body.notes,
        existingVideoId ?? null,
        now,
        now,
      );
    }
    await audit(db, { actorUserId: physioId, action: existingId ? 'exercise.updated' : 'exercise.created', entityType: 'exercise', entityId: id });
    const row = (await first<ExerciseRow>(db, `${EXERCISE_SELECT} WHERE e.id = ? AND e.physiotherapist_id = ?`, id, physioId))!;
    return mapExercise(row);
  }

  app.post('/api/physio/exercises', async (c) => {
    const user = c.get('user');
    const body = await parseBody(c, exerciseInputSchema);
    const exercise = await saveExerciseFromBody(c.env.DB, body, user.id);
    return c.json({ exercise }, 201);
  });

  app.patch('/api/physio/exercises/:id', async (c) => {
    const user = c.get('user');
    const id = idParam(c);
    const existing = await first<ExerciseRow>(c.env.DB, 'SELECT * FROM exercises WHERE id = ? AND physiotherapist_id = ?', id, user.id);
    if (!existing) throw notFound('Exercise not found');
    const body = await parseBody(c, exerciseInputSchema);
    const exercise = await saveExerciseFromBody(c.env.DB, body, user.id, id, existing.current_video_id);
    return c.json({ exercise });
  });

  app.post('/api/physio/exercises/:id/archive', async (c) => {
    const user = c.get('user');
    const id = idParam(c);
    const body = await parseBody(c, archiveSchema);
    const now = nowIso();
    const result = await run(
      c.env.DB,
      'UPDATE exercises SET archived_at = ?, updated_at = ? WHERE id = ? AND physiotherapist_id = ?',
      body.archived ? now : null,
      now,
      id,
      user.id,
    );
    if (changes(result) === 0) throw notFound('Exercise not found');
    await audit(c.env.DB, { actorUserId: user.id, action: body.archived ? 'exercise.archived' : 'exercise.restored', entityType: 'exercise', entityId: id });
    return c.json({ ok: true });
  });

  app.post('/api/physio/exercises/:id/video', async (c) => {
    const user = c.get('user');
    const exerciseId = idParam(c);
    const exercise = await first<{ id: string }>(c.env.DB, 'SELECT id FROM exercises WHERE id = ? AND physiotherapist_id = ?', exerciseId, user.id);
    if (!exercise) throw notFound('Exercise not found');
    let form: FormData;
    try {
      form = await c.req.formData();
    } catch {
      throw badRequest('Upload must be a multipart form');
    }
    const file = form.get('video');
    if (!(file instanceof File)) throw badRequest('Choose a video file to upload');
    if (file.size <= 0) throw badRequest('The video file is empty');
    if (file.size > MAX_VIDEO_BYTES) throw badRequest('Videos must be 50 MB or smaller');
    const declaredExtension = ALLOWED_VIDEO_TYPES[file.type];
    if (file.type && !declaredExtension) throw badRequest('Use an MP4, WebM, OGG or MOV video');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const mimeType = detectVideoMime(bytes);
    const ext = mimeType ? ALLOWED_VIDEO_TYPES[mimeType] : undefined;
    if (!mimeType || !ext) throw badRequest('That file is not a valid MP4, WebM, OGG or MOV video');
    const sizeBytes = bytes.byteLength;
    const videoId = randomId();
    const key = `physio/${user.id}/exercises/${exerciseId}/${videoId}.${ext}`;
    const cleanName = (file.name || `demonstration.${ext}`).replace(/[^\w .()\-]/g, '_').slice(0, 120);
    await c.env.FILES.put(key, bytes, { httpMetadata: { contentType: mimeType } });
    const now = nowIso();
    try {
      await c.env.DB.batch([
        c.env.DB.prepare(
          'INSERT INTO exercise_videos (id, exercise_id, physiotherapist_id, object_key, original_name, mime_type, size_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        ).bind(videoId, exerciseId, user.id, key, cleanName, mimeType, sizeBytes, now),
        c.env.DB.prepare('UPDATE exercises SET current_video_id = ?, updated_at = ? WHERE id = ? AND physiotherapist_id = ?').bind(videoId, now, exerciseId, user.id),
      ]);
    } catch (error) {
      await c.env.FILES.delete(key).catch(() => undefined);
      throw error;
    }
    await audit(c.env.DB, { actorUserId: user.id, action: 'exercise.video_uploaded', entityType: 'exercise_video', entityId: videoId, metadata: { exerciseId, mimeType, size: sizeBytes } });
    const row = (await first<ExerciseRow>(c.env.DB, `${EXERCISE_SELECT} WHERE e.id = ? AND e.physiotherapist_id = ?`, exerciseId, user.id))!;
    return c.json({ exercise: mapExercise(row), video: { id: videoId, filename: cleanName, mimeType, sizeBytes } }, 201);
  });

  // Playlists
  app.get('/api/physio/playlists', async (c) => {
    const user = c.get('user');
    const query = parseQuery(c, listQuerySchema);
    let sql = 'SELECT * FROM playlists WHERE physiotherapist_id = ?';
    if (query.archived === 'false') sql += ' AND archived_at IS NULL';
    if (query.archived === 'true') sql += ' AND archived_at IS NOT NULL';
    sql += ' ORDER BY archived_at IS NOT NULL, updated_at DESC';
    const rows = await all<PlaylistRow>(c.env.DB, sql, user.id);
    const playlists: PhysioPlaylistSummary[] = [];
    for (const row of rows) {
      const ex = await all<{ id: string; title: string; archived: boolean }>(
        c.env.DB,
        `SELECT e.id, e.title, e.archived_at IS NOT NULL AS archived
         FROM playlist_exercises pe JOIN exercises e ON e.id = pe.exercise_id
         WHERE pe.playlist_id = ? ORDER BY pe.position ASC`,
        row.id,
      );
      playlists.push(mapPlaylistSummary(row, ex.map((e) => ({ id: e.id, title: e.title, archived: Boolean(e.archived) }))));
    }
    return c.json({ playlists });
  });

  app.get('/api/physio/playlists/:id', async (c) => {
    const user = c.get('user');
    const id = idParam(c);
    const row = await getOwnedPlaylist(c.env.DB, user.id, id);
    if (!row) throw notFound('Playlist not found');
    const items = await all<ExerciseRow>(
      c.env.DB,
      `${EXERCISE_SELECT} JOIN playlist_exercises ple ON ple.exercise_id = e.id WHERE ple.playlist_id = ? AND e.physiotherapist_id = ? ORDER BY ple.position ASC`,
      id,
      user.id,
    );
    const exercises = items.map(mapExercise);
    const detail: PhysioPlaylistDetail = {
      ...mapPlaylistSummary(row, exercises.map((e) => ({ id: e.id, title: e.title, archived: e.archived }))),
      items: exercises,
    };
    return c.json({ playlist: detail });
  });

  async function savePlaylist(db: D1Database, body: z.infer<typeof playlistInputSchema>, physioId: string, existing?: PlaylistRow): Promise<PlaylistRow> {
    const ids = body.exerciseIds;
    if (new Set(ids).size !== ids.length) throw badRequest('An exercise can appear only once in a playlist');
    const owned = await ownedExerciseIds(db, physioId, ids);
    if (owned.size !== ids.length) throw forbidden('One or more exercises are not in your library');
    for (const row of owned.values()) {
      if (row.archived_at) throw badRequest(`“${row.title}” is archived. Restore it before adding it to a playlist.`);
    }
    const now = nowIso();
    const id = existing?.id ?? randomId();
    const statements = [];
    if (existing) {
      statements.push(
        db.prepare('UPDATE playlists SET name = ?, description = ?, estimated_minutes = ?, updated_at = ? WHERE id = ? AND physiotherapist_id = ?').bind(body.name, body.description, body.estimatedMinutes ?? null, now, id, physioId),
        db.prepare('DELETE FROM playlist_exercises WHERE playlist_id = ?').bind(id),
      );
    } else {
      statements.push(
        db.prepare('INSERT INTO playlists (id, physiotherapist_id, name, description, estimated_minutes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(id, physioId, body.name, body.description, body.estimatedMinutes ?? null, now, now),
      );
    }
    ids.forEach((exerciseId, index) => {
      statements.push(db.prepare('INSERT INTO playlist_exercises (id, playlist_id, exercise_id, position) VALUES (?, ?, ?, ?)').bind(randomId(), id, exerciseId, index + 1));
    });
    await db.batch(statements);
    await audit(db, { actorUserId: physioId, action: existing ? 'playlist.updated' : 'playlist.created', entityType: 'playlist', entityId: id, metadata: { exerciseCount: ids.length } });
    return (await first<PlaylistRow>(db, 'SELECT * FROM playlists WHERE id = ?', id))!;
  }

  app.post('/api/physio/playlists', async (c) => {
    const user = c.get('user');
    const body = await parseBody(c, playlistInputSchema);
    const row = await savePlaylist(c.env.DB, body, user.id);
    const detail = await getPlaylistResponse(c.env.DB, user.id, row.id);
    return c.json({ playlist: detail }, 201);
  });

  app.patch('/api/physio/playlists/:id', async (c) => {
    const user = c.get('user');
    const id = idParam(c);
    const existing = await getOwnedPlaylist(c.env.DB, user.id, id);
    if (!existing) throw notFound('Playlist not found');
    const body = await parseBody(c, playlistPatchSchema);
    if (body.archived !== undefined) {
      await run(c.env.DB, 'UPDATE playlists SET archived_at = ?, updated_at = ? WHERE id = ? AND physiotherapist_id = ?', body.archived ? nowIso() : null, nowIso(), id, user.id);
    }
    if (body.name !== undefined || body.description !== undefined || body.estimatedMinutes !== undefined || body.exerciseIds !== undefined) {
      const currentIds = await all<{ exercise_id: string }>(c.env.DB, 'SELECT exercise_id FROM playlist_exercises WHERE playlist_id = ? ORDER BY position', id);
      await savePlaylist(
        c.env.DB,
        {
          name: body.name ?? existing.name,
          description: body.description ?? existing.description,
          estimatedMinutes: body.estimatedMinutes !== undefined ? body.estimatedMinutes : existing.estimated_minutes,
          exerciseIds: body.exerciseIds ?? currentIds.map((r) => r.exercise_id),
        },
        user.id,
        existing,
      );
    }
    return c.json({ playlist: await getPlaylistResponse(c.env.DB, user.id, id) });
  });

  app.delete('/api/physio/playlists/:id', async (c) => {
    const user = c.get('user');
    const id = idParam(c);
    const existing = await getOwnedPlaylist(c.env.DB, user.id, id);
    if (!existing) throw notFound('Playlist not found');
    const used = await first<{ count: number }>(c.env.DB, 'SELECT COUNT(*) AS count FROM prescriptions WHERE playlist_id = ? AND physiotherapist_id = ?', id, user.id);
    if (Number(used?.count ?? 0) > 0) throw conflict('This playlist is used by a prescription. Archive it instead.');
    await run(c.env.DB, 'DELETE FROM playlists WHERE id = ? AND physiotherapist_id = ?', id, user.id);
    await audit(c.env.DB, { actorUserId: user.id, action: 'playlist.deleted', entityType: 'playlist', entityId: id });
    return c.json({ ok: true });
  });

  // Prescriptions
  app.get('/api/physio/prescriptions', async (c) => {
    const user = c.get('user');
    const status = c.req.query('status');
    let sql = `SELECT p.*, u.name AS patient_name,
        (SELECT COUNT(*) FROM prescription_exercises pe WHERE pe.prescription_id = p.id) AS exercise_count,
        (SELECT COUNT(*) FROM workout_sessions ws WHERE ws.prescription_id = p.id AND ws.status = 'completed') AS finished_sessions,
        (SELECT MAX(ws.completed_at) FROM workout_sessions ws WHERE ws.prescription_id = p.id AND ws.status IN ('completed','partial')) AS last_completed_at
       FROM prescriptions p
       JOIN users u ON u.id = p.patient_id
       JOIN doctor_patient_links l ON l.patient_id = p.patient_id AND l.physiotherapist_id = p.physiotherapist_id AND l.status = 'active'
       WHERE p.physiotherapist_id = ?`;
    const params: unknown[] = [user.id];
    if (status === 'active' || status === 'archived') {
      sql += ' AND p.status = ?';
      params.push(status);
    }
    sql += ' ORDER BY p.status ASC, p.created_at DESC';
    const rows = await all<PrescriptionRow & { patient_name: string; exercise_count: number; finished_sessions: number; last_completed_at: string | null }>(c.env.DB, sql, ...params);
    const prescriptions: PhysioPrescriptionSummary[] = [];
    for (const row of rows) {
      const items = await getPrescriptionItems(c.env.DB, row.id);
      prescriptions.push({
        id: row.id,
        patientId: row.patient_id,
        patientName: row.patient_name,
        title: row.title,
        notes: row.notes,
        status: row.status,
        exerciseCount: items.length,
        estimatedMinutes: estimateTotalMinutes(items),
        assignedAt: row.created_at,
        updatedAt: row.updated_at,
        finishedSessions: Number(row.finished_sessions),
        lastCompletedAt: row.last_completed_at,
      });
    }
    return c.json({ prescriptions });
  });

  app.get('/api/physio/prescriptions/:id', async (c) => {
    const user = c.get('user');
    const id = idParam(c);
    const rx = await getOwnedPrescription(c.env.DB, user.id, id);
    if (!rx) throw notFound('Prescription not found');
    const linked = await getActiveLinkForPair(c.env.DB, user.id, rx.patient_id);
    if (!linked) throw notFound('Prescription not found');
    return c.json({ prescription: await buildPrescriptionDetail(c.env.DB, rx) });
  });

  async function resolveItems(
    db: D1Database,
    physioId: string,
    prescriptionId: string | null,
    bodyItems: z.infer<typeof prescriptionCreateSchema>['items'],
  ): Promise<ResolvedItem[]> {
    const existingRows = prescriptionId
      ? await all<ResolvedItem & { prescription_id: string }>(db, 'SELECT * FROM prescription_exercises WHERE prescription_id = ?', prescriptionId)
      : [];
    const existingById = new Map(existingRows.map((r) => [r.id, r]));
    const seenExercises = new Set<string>();
    const seenIds = new Set<string>();
    const resolved: ResolvedItem[] = [];
    for (const [index, item] of bodyItems.entries()) {
      if (seenExercises.has(item.exerciseId)) throw badRequest('Each exercise can appear only once in a routine');
      seenExercises.add(item.exerciseId);
      let existing: ResolvedItem | undefined;
      if (item.id) {
        existing = existingById.get(item.id);
        if (!existing) throw badRequest('One prescription item does not belong to this routine');
        if (existing.exerciseId !== item.exerciseId) throw badRequest('An existing prescription item cannot switch exercises. Remove it and add the new one.');
        if (seenIds.has(item.id)) throw badRequest('Duplicate prescription item');
        seenIds.add(item.id);
      }
      const exercise = await first<ExerciseRow>(db, 'SELECT * FROM exercises WHERE id = ? AND physiotherapist_id = ?', item.exerciseId, physioId);
      if (!exercise) throw forbidden('One or more exercises are not in your library');
      const useFresh = !existing || item.refreshFromLibrary === true;
      if (!existing && exercise.archived_at && !prescriptionId) {
        throw badRequest(`“${exercise.title}” is archived. Restore it before prescribing it.`);
      }
      const resolvedType = useFresh ? exercise.exercise_type : existing!.exerciseType;
      const config = prescriptionConfigSchema.safeParse({
        exerciseType: resolvedType,
        sets: item.sets,
        repsPerSet: item.repsPerSet,
        sides: item.sides,
        leftReps: item.leftReps,
        rightReps: item.rightReps,
        holdSeconds: item.holdSeconds,
        restSeconds: item.restSeconds,
        durationSeconds: item.durationSeconds,
      });
      if (!config.success) {
        const issue = config.error.issues[0];
        throw badRequest(`Exercise ${index + 1} (${exercise.title}): ${issue?.path?.join('.') ?? 'values'} — ${issue?.message ?? 'invalid'}`);
      }
      if (!useFresh && existing) {
        const snapshotConfig = prescriptionConfigSchema.safeParse({
          exerciseType: existing.exerciseType,
          sets: item.sets,
          repsPerSet: item.repsPerSet,
          sides: item.sides,
          leftReps: item.leftReps,
          rightReps: item.rightReps,
          holdSeconds: item.holdSeconds,
          restSeconds: item.restSeconds,
          durationSeconds: item.durationSeconds,
        });
        if (!snapshotConfig.success) {
          const issue = snapshotConfig.error.issues[0];
          throw badRequest(`Exercise ${index + 1}: ${issue?.path?.join('.') ?? 'values'} — ${issue?.message ?? 'invalid'}`);
        }
      }
      resolved.push({
        id: existing?.id ?? randomId(),
        exerciseId: exercise.id,
        position: index + 1,
        exerciseName: useFresh ? exercise.title : existing!.exerciseName,
        description: useFresh ? exercise.description : existing!.description,
        instructions: useFresh ? exercise.instructions : existing!.instructions,
        exerciseType: resolvedType,
        videoId: useFresh ? exercise.current_video_id : existing!.videoId,
        sets: item.sets,
        repsPerSet: item.sides ? null : (item.repsPerSet ?? null),
        sides: item.sides ? 1 : 0,
        leftReps: item.sides ? (item.leftReps ?? null) : null,
        rightReps: item.sides ? (item.rightReps ?? null) : null,
        holdSeconds: resolvedType === 'duration' ? null : (item.holdSeconds ?? null),
        restSeconds: item.restSeconds,
        durationSeconds: resolvedType === 'duration' ? (item.durationSeconds ?? null) : null,
        notes: item.notes ?? '',
      });
    }
    return resolved;
  }

  async function writePrescriptionItems(db: D1Database, prescriptionId: string, items: ResolvedItem[], replacing: boolean): Promise<void> {
    const now = nowIso();
    const statements = [];
    if (replacing) statements.push(db.prepare('DELETE FROM prescription_exercises WHERE prescription_id = ?').bind(prescriptionId));
    for (const item of items) {
      statements.push(
        db.prepare(
          `INSERT INTO prescription_exercises
            (id, prescription_id, exercise_id, position, exercise_name, description, instructions, exercise_type, video_id,
             sets, reps_per_set, sides, left_reps, right_reps, hold_seconds, rest_seconds, duration_seconds, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          item.id, prescriptionId, item.exerciseId, item.position, item.exerciseName, item.description, item.instructions, item.exerciseType, item.videoId,
          item.sets, item.repsPerSet, item.sides, item.leftReps, item.rightReps, item.holdSeconds, item.restSeconds, item.durationSeconds, item.notes, now, now,
        ),
      );
    }
    await db.batch(statements);
  }

  app.post('/api/physio/prescriptions', async (c) => {
    const user = c.get('user');
    const body = await parseBody(c, prescriptionCreateSchema);
    const db = c.env.DB;
    const linked = await getActiveLinkForPair(db, user.id, body.patientId);
    if (!linked) throw forbidden('You can only prescribe to a patient in your active care team');
    if (body.playlistId) {
      const playlist = await getOwnedPlaylist(db, user.id, body.playlistId);
      if (!playlist) throw forbidden('Playlist not found in your workspace');
    }
    const rxId = randomId();
    const items = await resolveItems(db, user.id, null, body.items);
    const now = nowIso();
    try {
      await db.prepare(
        `INSERT INTO prescriptions (id, physiotherapist_id, patient_id, playlist_id, title, notes, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
      ).bind(rxId, user.id, body.patientId, body.playlistId ?? null, body.title, body.notes, now, now).run();
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict('Could not save this prescription.');
      throw error;
    }
    await writePrescriptionItems(db, rxId, items, false);
    await audit(db, { actorUserId: user.id, action: 'prescription.created', entityType: 'prescription', entityId: rxId, metadata: { patientId: body.patientId, exerciseCount: items.length } });
    await notify(db, {
      userId: body.patientId,
      type: 'prescription',
      title: 'A new routine is ready for you',
      body: `Your physiotherapist added “${body.title}”. Open My Playlist whenever you feel ready.`,
      link: '/app/playlists',
      dedupeKey: `rx-new:${rxId}`,
    });
    const rx = (await first<PrescriptionRow>(db, 'SELECT * FROM prescriptions WHERE id = ?', rxId))!;
    return c.json({ prescription: await buildPrescriptionDetail(db, rx) }, 201);
  });

  app.patch('/api/physio/prescriptions/:id', async (c) => {
    const user = c.get('user');
    const id = idParam(c);
    const body = await parseBody(c, prescriptionUpdateSchema);
    const db = c.env.DB;
    const rx = await getOwnedPrescription(db, user.id, id);
    if (!rx) throw notFound('Prescription not found');
    if (!(await getActiveLinkForPair(db, user.id, rx.patient_id))) throw notFound('Prescription not found');
    let items: ResolvedItem[] | null = null;
    if (body.items) items = await resolveItems(db, user.id, id, body.items);
    const now = nowIso();
    const title = body.title ?? rx.title;
    const notes = body.notes ?? rx.notes;
    await run(db, 'UPDATE prescriptions SET title = ?, notes = ?, updated_at = ? WHERE id = ? AND physiotherapist_id = ?', title, notes, now, id, user.id);
    if (items) {
      await writePrescriptionItems(db, id, items, true);
      await run(db, "UPDATE workout_sessions SET status = 'abandoned', completed_at = ?, updated_at = ? WHERE prescription_id = ? AND status = 'in_progress'", now, now, id);
      await notify(db, {
        userId: rx.patient_id,
        type: 'prescription',
        title: 'A routine was updated',
        body: `Your physiotherapist updated “${title}”. The new instructions are ready in My Playlist.`,
        link: '/app/playlists',
        dedupeKey: `rx-updated:${id}:${now}`,
      });
    }
    await audit(db, { actorUserId: user.id, action: 'prescription.updated', entityType: 'prescription', entityId: id, metadata: { itemsChanged: Boolean(items) } });
    const updated = (await first<PrescriptionRow>(db, 'SELECT * FROM prescriptions WHERE id = ?', id))!;
    return c.json({ prescription: await buildPrescriptionDetail(db, updated) });
  });

  app.post('/api/physio/prescriptions/:id/archive', async (c) => {
    const user = c.get('user');
    const id = idParam(c);
    const body = await parseBody(c, archiveSchema);
    const db = c.env.DB;
    const rx = await getOwnedPrescription(db, user.id, id);
    if (!rx) throw notFound('Prescription not found');
    if (!(await getActiveLinkForPair(db, user.id, rx.patient_id))) throw notFound('Prescription not found');
    const now = nowIso();
    await run(db, 'UPDATE prescriptions SET status = ?, archived_at = ?, updated_at = ? WHERE id = ? AND physiotherapist_id = ?', body.archived ? 'archived' : 'active', body.archived ? now : null, now, id, user.id);
    if (body.archived) {
      await run(db, "UPDATE workout_sessions SET status = 'abandoned', completed_at = ?, updated_at = ? WHERE prescription_id = ? AND status = 'in_progress'", now, now, id);
    }
    await audit(db, { actorUserId: user.id, action: body.archived ? 'prescription.archived' : 'prescription.restored', entityType: 'prescription', entityId: id });
    if (body.archived) {
      await notify(db, {
        userId: rx.patient_id,
        type: 'prescription',
        title: 'A routine was archived',
        body: `“${rx.title}” is no longer in your active playlist. Your other routines are still here.`,
        link: '/app/playlists',
        dedupeKey: `rx-archived:${id}`,
      });
    }
    const updated = (await first<PrescriptionRow>(db, 'SELECT * FROM prescriptions WHERE id = ?', id))!;
    return c.json({ prescription: await buildPrescriptionDetail(db, updated) });
  });

  // Reports
  app.get('/api/physio/reports', async (c) => {
    const user = c.get('user');
    const db = c.env.DB;
    const links = await all<{ patient_id: string }>(db, "SELECT patient_id FROM doctor_patient_links WHERE physiotherapist_id = ? AND status = 'active'", user.id);
    const patients: PhysioReportRow[] = [];
    let sessions = 0;
    let completed = 0;
    let completedExercises = 0;
    let assignedExercises = 0;
    let durationSeconds = 0;
    for (const link of links) {
      const summary = await buildPatientSummary(db, user.id, link.patient_id);
      if (!summary) continue;
      patients.push({
        patient: { id: summary.id, name: summary.name, email: summary.email },
        lastActiveAt: summary.lastActiveAt,
        currentWeek: summary.currentWeek,
        currentMonth: summary.currentMonth,
        totals: summary.totals,
        activePrescriptions: summary.activePrescriptions,
      });
      sessions += summary.totals.finishedSessions;
      completed += summary.totals.completedSessions;
      completedExercises += summary.totals.completedExercises;
      assignedExercises += summary.totals.assignedExercises;
      durationSeconds += summary.totals.durationSeconds;
    }
    patients.sort((a, b) => (b.lastActiveAt ?? '').localeCompare(a.lastActiveAt ?? ''));
    const response: PhysioReportsResponse = {
      patients,
      totals: {
        activePatients: patients.length,
        finishedSessions: sessions,
        completedSessions: completed,
        completionRate: assignedExercises > 0 ? Math.round((completedExercises / assignedExercises) * 100) : 0,
        durationSeconds,
      },
      generatedAt: new Date().toISOString(),
    };
    return c.json(response);
  });
}

async function getPlaylistResponse(db: D1Database, physioId: string, id: string): Promise<PhysioPlaylistDetail> {
  const row = (await getOwnedPlaylist(db, physioId, id))!;
  const items = await all<ExerciseRow>(
    db,
    `${EXERCISE_SELECT} JOIN playlist_exercises ple ON ple.exercise_id = e.id WHERE ple.playlist_id = ? AND e.physiotherapist_id = ? ORDER BY ple.position ASC`,
    id,
    physioId,
  );
  const exercises = items.map(mapExercise);
  return {
    ...mapPlaylistSummary(row, exercises.map((e) => ({ id: e.id, title: e.title, archived: e.archived }))),
    items: exercises,
  };
}

async function buildPrescriptionDetail(db: D1Database, rx: PrescriptionRow): Promise<PhysioPrescriptionDetail> {
  const patient = await first<{ name: string; email: string | null }>(db, 'SELECT name, email FROM users WHERE id = ?', rx.patient_id);
  const items = await getPrescriptionItems(db, rx.id);
  const playlist = rx.playlist_id ? await first<{ name: string }>(db, 'SELECT name FROM playlists WHERE id = ?', rx.playlist_id) : null;
  const sessionRows = await all<{ id: string; status: 'in_progress' | 'completed' | 'partial' | 'abandoned'; completed_at: string | null; duration_seconds: number; completed_exercises: number; total_exercises: number; note: string }>(
    db,
    'SELECT id, status, completed_at, duration_seconds, completed_exercises, total_exercises, note FROM workout_sessions WHERE prescription_id = ? AND status IN (\'completed\', \'partial\') ORDER BY completed_at DESC LIMIT 15',
    rx.id,
  );
  const totals = await first<{ completed: number; partial: number; duration: number; last: string | null }>(
    db,
    `SELECT SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
            SUM(CASE WHEN status = 'partial' THEN 1 ELSE 0 END) AS partial,
            COALESCE(SUM(duration_seconds), 0) AS duration, MAX(completed_at) AS last
     FROM workout_sessions WHERE prescription_id = ? AND status IN ('completed', 'partial')`,
    rx.id,
  );
  return {
    id: rx.id,
    patientId: rx.patient_id,
    patientName: patient?.name ?? 'Patient',
    patientEmail: patient?.email ?? null,
    title: rx.title,
    notes: rx.notes,
    status: rx.status,
    playlistId: rx.playlist_id,
    playlistName: playlist?.name ?? null,
    assignedAt: rx.created_at,
    updatedAt: rx.updated_at,
    items,
    estimatedMinutes: estimateTotalMinutes(items),
    stats: {
      completedSessions: Number(totals?.completed ?? 0),
      partialSessions: Number(totals?.partial ?? 0),
      totalDurationSeconds: Number(totals?.duration ?? 0),
      lastCompletedAt: totals?.last ?? null,
    },
    recentSessions: sessionRows.map((s) => ({
      id: s.id,
      status: s.status,
      completedAt: s.completed_at,
      durationSeconds: Number(s.duration_seconds),
      completedExercises: Number(s.completed_exercises),
      totalExercises: Number(s.total_exercises),
      note: s.note,
    })),
  };
}
