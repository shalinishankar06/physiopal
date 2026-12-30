import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { clampNumber, estimateTotalMinutes, totalReps } from '../../shared/calc';
import type {
  AppUser,
  PatientExerciseEntry,
  PatientPlaylistDetail,
  PatientPlaylistSummary,
  ProgressRow,
  WorkoutSession,
} from '../../shared/types';
import { all, changes, first, nowIso, randomId, run } from '../db';
import type { AppEnv } from '../env';
import { badRequest, conflict, forbidden, notFound, parseBody, parseQuery, unauthorized } from '../http';
import { requireAppUser } from '../middleware';
import {
  acceptInviteSchema,
  tzQuerySchema,
  workoutCompleteSchema,
  workoutProgressSchema,
  workoutStartSchema,
} from '../schema';
import { syncCompanion } from '../services/companion';
import { audit, notify } from '../services/notifications';
import {
  getPatientPrescriptionAccess,
  getPrescriptionItems,
  mapPrescriptionItem,
  type PrescriptionItemRow,
  type PrescriptionRow,
} from '../services/patient-data';
import {
  getActivePatientLink,
  getPatientProfileRow,
  getTodayOverview,
  reminderDaysFromCsv,
  reminderInfoFromProfile,
  buildHomeResponse,
} from '../services/patient-state';
import { buildPatientReport } from '../services/reports';
import { localDateKey, localTimeLabel, weekdayFromDateKey } from '../time';

const uuidSchema = z.string().uuid();

function requirePatient(c: Context<AppEnv>): AppUser {
  const user = c.get('user');
  if (user.role !== 'patient') throw forbidden('Patient access required');
  return user;
}

function coverTone(id: string): number {
  let sum = 0;
  for (let i = 0; i < id.length; i += 1) sum = (sum + id.charCodeAt(i)) % 7;
  return sum % 4;
}

interface ProgressDbRow {
  id: string;
  session_id: string;
  prescription_exercise_id: string | null;
  exercise_name: string;
  position: number;
  status: 'pending' | 'partial' | 'completed';
  completed_sets: number;
  total_sets: number;
  completed_reps: number;
  prescribed_reps: number;
  completed_seconds: number;
  updated_at: string;
}

function mapProgress(row: ProgressDbRow): ProgressRow {
  return {
    id: row.id,
    sessionId: row.session_id,
    prescriptionExerciseId: row.prescription_exercise_id ?? '',
    exerciseName: row.exercise_name,
    position: row.position,
    status: row.status,
    completedSets: row.completed_sets,
    totalSets: row.total_sets,
    completedReps: row.completed_reps,
    prescribedReps: row.prescribed_reps,
    completedSeconds: row.completed_seconds,
    updatedAt: row.updated_at,
  };
}

function mapSession(
  row: {
    id: string;
    patient_id: string;
    prescription_id: string;
    status: 'in_progress' | 'completed' | 'partial' | 'abandoned';
    started_at: string;
    completed_at: string | null;
    duration_seconds: number;
    completed_exercises: number;
    total_exercises: number;
    note: string;
  },
  progress: ProgressDbRow[],
): WorkoutSession {
  return {
    id: row.id,
    patientId: row.patient_id,
    prescriptionId: row.prescription_id,
    status: row.status,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    durationSeconds: row.duration_seconds,
    completedExercises: row.completed_exercises,
    totalExercises: row.total_exercises,
    note: row.note,
    progress: progress.map(mapProgress),
  };
}

interface SessionRow {
  id: string;
  patient_id: string;
  prescription_id: string;
  status: 'in_progress' | 'completed' | 'partial' | 'abandoned';
  started_at: string;
  completed_at: string | null;
  duration_seconds: number;
  completed_exercises: number;
  total_exercises: number;
  note: string;
  created_at: string;
  updated_at: string;
}

async function deliverInAppReminder(
  db: D1Database,
  patientId: string,
  profile: Awaited<ReturnType<typeof getPatientProfileRow>>,
  assigned: number,
  completed: number,
  now: Date,
): Promise<void> {
  if (!profile.reminder_enabled || assigned === 0 || completed >= assigned) return;
  const days = reminderDaysFromCsv(profile.reminder_days);
  const todayKey = localDateKey(now, profile.timezone);
  if (!days.includes(weekdayFromDateKey(todayKey))) return;
  const nowTime = localTimeLabel(now, profile.timezone);
  const [hour, minute] = profile.reminder_time.split(':').map(Number);
  if (nowTime.hour * 60 + nowTime.minute < hour * 60 + minute) return;
  const messages = [
    'Whenever you are ready, your routine is here for you.',
    'A few gentle minutes for yourself today? Your routine is waiting.',
    'No rush at all. Pip is here whenever you want to begin.',
  ];
  const message = messages[Number(todayKey.replace(/-/g, '')) % messages.length];
  await notify(db, {
    userId: patientId,
    type: 'reminder',
    title: 'A little nudge for today',
    body: message,
    link: '/app',
    dedupeKey: `reminder:${todayKey}`,
  });
}

export function registerPatientRoutes(app: Hono<AppEnv>): void {
  // -------------------------------------------------------------------------
  // Home
  // -------------------------------------------------------------------------
  app.get('/api/patient/home', requireAppUser, async (c) => {
    const user = requirePatient(c);
    const query = parseQuery(c, tzQuerySchema);
    const profile = await getPatientProfileRow(c.env.DB, user.id);
    const tz = query.tz ?? profile.timezone;
    const now = new Date();
    const home = await buildHomeResponse(c.env.DB, user.id, profile, tz, now);
    await deliverInAppReminder(c.env.DB, user.id, profile, home.today.assignedExercises, home.today.completedExercises, now);
    return c.json(home);
  });

  // -------------------------------------------------------------------------
  // Exercise library (prescription snapshots)
  // -------------------------------------------------------------------------
  app.get('/api/patient/exercises', requireAppUser, async (c) => {
    const user = requirePatient(c);
    const query = parseQuery(c, tzQuerySchema);
    const profile = await getPatientProfileRow(c.env.DB, user.id);
    const tz = query.tz ?? profile.timezone;
    const link = await getActivePatientLink(c.env.DB, user.id);
    if (!link) return c.json({ exercises: [], today: { assignedExercises: 0, completedExercises: 0 } });
    const today = await getTodayOverview(c.env.DB, user.id, tz);
    const completed = new Set(today.completedItemIds);
    const rows = await all<PrescriptionItemRow & { prescription_title: string; prescription_created_at: string }>(
      c.env.DB,
      `SELECT pe.*, ev.original_name AS video_filename, ev.mime_type AS video_mime, ev.size_bytes AS video_size,
              p.title AS prescription_title, p.created_at AS prescription_created_at
       FROM prescription_exercises pe
       JOIN prescriptions p ON p.id = pe.prescription_id
       LEFT JOIN exercise_videos ev ON ev.id = pe.video_id
       WHERE p.patient_id = ? AND p.physiotherapist_id = ? AND p.status = 'active'
       ORDER BY p.created_at DESC, pe.position ASC`,
      user.id,
      link.physiotherapist.id,
    );
    const exercises: PatientExerciseEntry[] = rows.map((row) => ({
      item: mapPrescriptionItem(row),
      prescriptionId: row.prescription_id,
      prescriptionTitle: row.prescription_title,
      physioName: link.physiotherapist.name,
      completedToday: completed.has(row.id),
    }));
    return c.json({
      exercises,
      today: { assignedExercises: today.assignedExercises, completedExercises: today.completedExercises },
    });
  });

  app.get('/api/patient/exercises/:id', requireAppUser, async (c) => {
    const user = requirePatient(c);
    const id = uuidSchema.safeParse(c.req.param('id'));
    if (!id.success) throw notFound('Exercise not found');
    const query = parseQuery(c, tzQuerySchema);
    const profile = await getPatientProfileRow(c.env.DB, user.id);
    const tz = query.tz ?? profile.timezone;
    const link = await getActivePatientLink(c.env.DB, user.id);
    if (!link) throw notFound('Exercise not found');
    const row = await first<PrescriptionItemRow & { prescription_title: string }>(
      c.env.DB,
      `SELECT pe.*, ev.original_name AS video_filename, ev.mime_type AS video_mime, ev.size_bytes AS video_size,
              p.title AS prescription_title
       FROM prescription_exercises pe
       JOIN prescriptions p ON p.id = pe.prescription_id
       LEFT JOIN exercise_videos ev ON ev.id = pe.video_id
       WHERE pe.id = ? AND p.patient_id = ? AND p.physiotherapist_id = ? AND p.status = 'active'
       LIMIT 1`,
      id.data,
      user.id,
      link.physiotherapist.id,
    );
    if (!row) throw notFound('Exercise not found');
    const today = await getTodayOverview(c.env.DB, user.id, tz);
    const entry: PatientExerciseEntry = {
      item: mapPrescriptionItem(row),
      prescriptionId: row.prescription_id,
      prescriptionTitle: row.prescription_title,
      physioName: link.physiotherapist.name,
      completedToday: today.completedItemIds.includes(row.id),
    };
    return c.json({ entry, today: { assignedExercises: today.assignedExercises, completedExercises: today.completedExercises } });
  });

  // -------------------------------------------------------------------------
  // Playlists (assigned prescriptions in prescribed order)
  // -------------------------------------------------------------------------
  app.get('/api/patient/playlists', requireAppUser, async (c) => {
    const user = requirePatient(c);
    const query = parseQuery(c, tzQuerySchema);
    const profile = await getPatientProfileRow(c.env.DB, user.id);
    const tz = query.tz ?? profile.timezone;
    const link = await getActivePatientLink(c.env.DB, user.id);
    if (!link) return c.json({ playlists: [] });
    const today = await getTodayOverview(c.env.DB, user.id, tz);
    const completedSet = new Set(today.completedItemIds);
    const prescriptions = await all<PrescriptionRow>(
      c.env.DB,
      "SELECT * FROM prescriptions WHERE patient_id = ? AND physiotherapist_id = ? AND status = 'active' ORDER BY created_at DESC",
      user.id,
      link.physiotherapist.id,
    );
    const now = new Date();
    const freshCutoff = new Date(now.getTime() - 12 * 3600 * 1000).toISOString();
    const playlists: PatientPlaylistSummary[] = [];
    for (const p of prescriptions) {
      const items = await getPrescriptionItems(c.env.DB, p.id);
      const completedToday = items.filter((i) => completedSet.has(i.id)).length;
      const lastFinished = await first<{ completed_at: string }>(
        c.env.DB,
        "SELECT completed_at FROM workout_sessions WHERE patient_id = ? AND prescription_id = ? AND status IN ('completed', 'partial') ORDER BY completed_at DESC LIMIT 1",
        user.id,
        p.id,
      );
      const active = await first<{ id: string }>(
        c.env.DB,
        "SELECT id FROM workout_sessions WHERE patient_id = ? AND prescription_id = ? AND status = 'in_progress' AND updated_at >= ? ORDER BY updated_at DESC LIMIT 1",
        user.id,
        p.id,
        freshCutoff,
      );
      const finishedToday =
        completedToday >= items.length && items.length > 0
          ? await first<{ id: string }>(
              c.env.DB,
              `SELECT id FROM workout_sessions
               WHERE patient_id = ? AND prescription_id = ? AND status IN ('completed', 'partial')
                 AND completed_at >= ?`,
              user.id,
              p.id,
              new Date(now.getTime() - 36 * 3600 * 1000).toISOString(),
            )
          : null;
      const doneToday = Boolean(finishedToday) && completedToday >= items.length;
      playlists.push({
        id: p.id,
        title: p.title,
        notes: p.notes,
        physioName: link.physiotherapist.name,
        exerciseCount: items.length,
        estimatedMinutes: estimateTotalMinutes(items),
        completedToday,
        status: doneToday ? 'completed_today' : active || completedToday > 0 ? 'in_progress' : 'not_started',
        lastCompletedAt: lastFinished?.completed_at ?? null,
        coverTone: coverTone(p.id),
      });
    }
    return c.json({ playlists });
  });

  app.get('/api/patient/playlists/:id', requireAppUser, async (c) => {
    const user = requirePatient(c);
    const id = uuidSchema.safeParse(c.req.param('id'));
    if (!id.success) throw notFound('Playlist not found');
    const access = await getPatientPrescriptionAccess(c.env.DB, user.id, id.data);
    if (!access) throw notFound('Playlist not found');
    const query = parseQuery(c, tzQuerySchema);
    const profile = await getPatientProfileRow(c.env.DB, user.id);
    const tz = query.tz ?? profile.timezone;
    const now = new Date();
    const today = await getTodayOverview(c.env.DB, user.id, tz, now);
    const freshCutoff = new Date(now.getTime() - 12 * 3600 * 1000).toISOString();
    const active = await first<{ id: string }>(
      c.env.DB,
      "SELECT id FROM workout_sessions WHERE patient_id = ? AND prescription_id = ? AND status = 'in_progress' AND updated_at >= ? ORDER BY updated_at DESC LIMIT 1",
      user.id,
      id.data,
      freshCutoff,
    );
    const lastFinished = await first<{ completed_at: string }>(
      c.env.DB,
      "SELECT completed_at FROM workout_sessions WHERE patient_id = ? AND prescription_id = ? AND status IN ('completed', 'partial') ORDER BY completed_at DESC LIMIT 1",
      user.id,
      id.data,
    );
    const detail: PatientPlaylistDetail = {
      id: access.prescription.id,
      title: access.prescription.title,
      notes: access.prescription.notes,
      physioName: access.physioName,
      estimatedMinutes: estimateTotalMinutes(access.items),
      items: access.items,
      completedToday: access.items.filter((i) => today.completedItemIds.includes(i.id)).length,
      inProgressSessionId: active?.id ?? null,
      lastCompletedAt: lastFinished?.completed_at ?? null,
    };
    return c.json({ playlist: detail });
  });

  // -------------------------------------------------------------------------
  // Guided workout sessions
  // -------------------------------------------------------------------------
  app.post('/api/patient/workouts', requireAppUser, async (c) => {
    const user = requirePatient(c);
    const body = await parseBody(c, workoutStartSchema);
    const access = await getPatientPrescriptionAccess(c.env.DB, user.id, body.prescriptionId);
    if (!access) throw notFound('Routine not found');
    if (!access.items.length) throw badRequest('This routine has no exercises yet');
    const now = new Date();
    const nowText = now.toISOString();
    const freshCutoff = new Date(now.getTime() - 12 * 3600 * 1000).toISOString();
    const existing = await first<SessionRow>(
      c.env.DB,
      "SELECT * FROM workout_sessions WHERE patient_id = ? AND prescription_id = ? AND status = 'in_progress' AND updated_at >= ? ORDER BY updated_at DESC LIMIT 1",
      user.id,
      body.prescriptionId,
      freshCutoff,
    );
    let session: SessionRow;
    if (existing) {
      session = existing;
    } else {
      // Stale open sessions are closed, never marked complete.
      await run(
        c.env.DB,
        "UPDATE workout_sessions SET status = 'abandoned', completed_at = ?, updated_at = ? WHERE patient_id = ? AND prescription_id = ? AND status = 'in_progress'",
        nowText,
        nowText,
        user.id,
        body.prescriptionId,
      );
      session = {
        id: randomId(),
        patient_id: user.id,
        prescription_id: body.prescriptionId,
        status: 'in_progress',
        started_at: nowText,
        completed_at: null,
        duration_seconds: 0,
        completed_exercises: 0,
        total_exercises: access.items.length,
        note: '',
        created_at: nowText,
        updated_at: nowText,
      };
      await run(
        c.env.DB,
        `INSERT INTO workout_sessions
         (id, patient_id, prescription_id, status, started_at, duration_seconds, completed_exercises, total_exercises, note, created_at, updated_at)
         VALUES (?, ?, ?, 'in_progress', ?, 0, 0, ?, '', ?, ?)`,
        session.id,
        user.id,
        body.prescriptionId,
        nowText,
        access.items.length,
        nowText,
        nowText,
      );
    }
    const progress = await all<ProgressDbRow>(
      c.env.DB,
      'SELECT * FROM exercise_progress WHERE session_id = ? ORDER BY position ASC',
      session.id,
    );
    return c.json({ session: mapSession(session, progress), playlist: { id: access.prescription.id, title: access.prescription.title } });
  });

  app.patch('/api/patient/workouts/:id/progress', requireAppUser, async (c) => {
    const user = requirePatient(c);
    const id = uuidSchema.safeParse(c.req.param('id'));
    if (!id.success) throw notFound('Workout session not found');
    const body = await parseBody(c, workoutProgressSchema);
    const session = await first<SessionRow>(
      c.env.DB,
      'SELECT * FROM workout_sessions WHERE id = ? AND patient_id = ?',
      id.data,
      user.id,
    );
    if (!session) throw notFound('Workout session not found');
    if (session.status !== 'in_progress') throw conflict('This workout session is already finished', 'SESSION_FINISHED');
    const item = await first<PrescriptionItemRow>(
      c.env.DB,
      'SELECT * FROM prescription_exercises WHERE id = ? AND prescription_id = ?',
      body.prescriptionExerciseId,
      session.prescription_id,
    );
    if (!item) throw notFound('Exercise not found in this routine');
    if (body.completedSets > item.sets) throw badRequest('Completed sets cannot exceed the prescribed sets');
    const mappedItem = mapPrescriptionItem(item);
    const maxReps = totalReps(mappedItem);
    if (body.completedReps > maxReps) throw badRequest('Completed repetitions cannot exceed the prescribed repetitions');
    const maxSeconds = mappedItem.exerciseType === 'duration' ? item.sets * (item.duration_seconds ?? 0) : 86400;
    if (body.completedSeconds > maxSeconds) throw badRequest('Completed seconds exceed the prescribed duration');
    const status = body.completedSets >= item.sets ? 'completed' : body.completedSets > 0 || body.completedReps > 0 ? 'partial' : 'pending';
    const now = new Date();
    const nowText = now.toISOString();
    const progressId = randomId();
    await run(
      c.env.DB,
      `INSERT INTO exercise_progress
         (id, session_id, patient_id, prescription_exercise_id, exercise_name, position, status, completed_sets, total_sets, completed_reps, prescribed_reps, completed_seconds, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id, prescription_exercise_id) DO UPDATE SET
         status = excluded.status,
         completed_sets = excluded.completed_sets,
         completed_reps = excluded.completed_reps,
         completed_seconds = excluded.completed_seconds,
         updated_at = excluded.updated_at`,
      progressId,
      session.id,
      user.id,
      item.id,
      item.exercise_name,
      item.position,
      status,
      body.completedSets,
      item.sets,
      body.completedReps,
      maxReps,
      body.completedSeconds,
      nowText,
      nowText,
    );
    // Keep the saved active duration for resume and reports. Never trust it past wall-clock + grace.
    const wallSeconds = Math.max(0, Math.floor((now.getTime() - Date.parse(session.started_at)) / 1000));
    const cap = Math.min(21600, wallSeconds + 120);
    const nextDuration = body.elapsedSeconds != null ? Math.max(session.duration_seconds, Math.min(body.elapsedSeconds, cap)) : session.duration_seconds;
    await run(c.env.DB, 'UPDATE workout_sessions SET duration_seconds = ?, updated_at = ? WHERE id = ?', nextDuration, nowText, session.id);
    const saved = await first<ProgressDbRow>(
      c.env.DB,
      'SELECT * FROM exercise_progress WHERE session_id = ? AND prescription_exercise_id = ?',
      session.id,
      item.id,
    );
    return c.json({ progress: mapProgress(saved!) });
  });

  app.post('/api/patient/workouts/:id/complete', requireAppUser, async (c) => {
    const user = requirePatient(c);
    const id = uuidSchema.safeParse(c.req.param('id'));
    if (!id.success) throw notFound('Workout session not found');
    const body = await parseBody(c, workoutCompleteSchema);
    const session = await first<SessionRow>(
      c.env.DB,
      'SELECT * FROM workout_sessions WHERE id = ? AND patient_id = ?',
      id.data,
      user.id,
    );
    if (!session) throw notFound('Workout session not found');
    const pendingCompanion = await syncCompanion(c.env.DB, user.id, { persist: true });
    const access = await first<PrescriptionRow & { physio_name: string }>(
      c.env.DB,
      `SELECT p.*, u.name AS physio_name FROM prescriptions p JOIN users u ON u.id = p.physiotherapist_id WHERE p.id = ? AND p.patient_id = ?`,
      session.prescription_id,
      user.id,
    );
    const title = access?.title ?? 'your routine';

    if (session.status !== 'in_progress') {
      return c.json({
        session: mapSession(session, await all<ProgressDbRow>(c.env.DB, 'SELECT * FROM exercise_progress WHERE session_id = ? ORDER BY position', session.id)),
        routineTitle: title,
        xpGained: 0,
        newlyUnlocked: [],
        companion: pendingCompanion.state,
        alreadyFinished: true,
      });
    }

    const items = await getPrescriptionItems(c.env.DB, session.prescription_id);
    const progressRows = await all<ProgressDbRow>(c.env.DB, 'SELECT * FROM exercise_progress WHERE session_id = ?', session.id);
    const progressByItem = new Map(progressRows.filter((p) => p.prescription_exercise_id).map((p) => [p.prescription_exercise_id as string, p]));
    let completedExercises = 0;
    let anyProgress = progressRows.length > 0;
    for (const item of items) {
      const p = progressByItem.get(item.id);
      if (p && (p.status === 'completed' || p.completed_sets >= item.sets)) completedExercises += 1;
    }
    const status: SessionRow['status'] =
      items.length > 0 && completedExercises >= items.length ? 'completed' : anyProgress || completedExercises > 0 ? 'partial' : 'abandoned';
    const now = new Date();
    const nowText = now.toISOString();
    const wallSeconds = Math.max(0, Math.floor((now.getTime() - Date.parse(session.started_at)) / 1000));
    const duration = Math.floor(clampNumber(body.durationSeconds, 0, Math.min(21600, wallSeconds + 120)));
    const note = body.note.trim().slice(0, 1000);
    // If it was ended before completion but progress exists, partial. If nothing was done, abandoned.
    await run(
      c.env.DB,
      `UPDATE workout_sessions
       SET status = ?, completed_at = ?, duration_seconds = ?, completed_exercises = ?, total_exercises = ?, note = ?, updated_at = ?
       WHERE id = ? AND patient_id = ? AND status = 'in_progress'`,
      status,
      nowText,
      duration,
      completedExercises,
      items.length,
      note,
      nowText,
      session.id,
      user.id,
    );
    await audit(c.env.DB, {
      actorUserId: user.id,
      action: 'workout.completed',
      entityType: 'workout_session',
      entityId: session.id,
      metadata: { status, prescriptionId: session.prescription_id, durationSeconds: duration, completedExercises, totalExercises: items.length },
    });
    if (status === 'completed') {
      await notify(c.env.DB, {
        userId: user.id,
        type: 'workout',
        title: 'Routine complete',
        body: `You completed “${title}”. Pip is doing a happy little spin for you.`,
        link: '/app/reports',
        dedupeKey: `session-complete:${session.id}`,
      });
    } else if (status === 'partial') {
      await notify(c.env.DB, {
        userId: user.id,
        type: 'workout',
        title: 'Progress saved',
        body: 'Every little bit counts. Pip is glad you made some time for yourself today.',
        link: '/app/reports',
        dedupeKey: `session-partial:${session.id}`,
      });
    }
    const finalCompanion = await syncCompanion(c.env.DB, user.id, { persist: true });
    const updated = (await first<SessionRow>(c.env.DB, 'SELECT * FROM workout_sessions WHERE id = ?', session.id))!;
    return c.json({
      session: mapSession(updated, await all<ProgressDbRow>(c.env.DB, 'SELECT * FROM exercise_progress WHERE session_id = ? ORDER BY position', updated.id)),
      routineTitle: title,
      xpGained: Math.max(0, finalCompanion.state.xp - pendingCompanion.state.xp),
      newlyUnlocked: finalCompanion.newlyUnlocked,
      companion: finalCompanion.state,
      alreadyFinished: false,
    });
  });

  // -------------------------------------------------------------------------
  // Reports
  // -------------------------------------------------------------------------
  app.get('/api/patient/reports', requireAppUser, async (c) => {
    const user = requirePatient(c);
    const query = parseQuery(c, tzQuerySchema);
    const profile = await getPatientProfileRow(c.env.DB, user.id);
    const tz = query.tz ?? profile.timezone;
    return c.json(await buildPatientReport(c.env.DB, user.id, tz));
  });

  // -------------------------------------------------------------------------
  // Invitation acceptance
  // -------------------------------------------------------------------------
  app.post('/api/patient/invitations/accept', requireAppUser, async (c) => {
    const user = requirePatient(c);
    const authUser = c.get('authUser');
    if (!authUser) throw unauthorized();
    const body = await parseBody(c, acceptInviteSchema);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body.code.trim()));
    const codeHash = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const invite = await first<{
      id: string;
      physiotherapist_id: string;
      email: string;
      expires_at: string;
      accepted_at: string | null;
    }>(c.env.DB, 'SELECT * FROM patient_invitations WHERE code_hash = ?', codeHash);
    if (!invite || invite.accepted_at || Date.parse(invite.expires_at) < Date.now()) {
      throw badRequest('This invitation is invalid or has expired. Ask your physiotherapist for a new one.');
    }
    const accountEmail = (authUser.email ?? '').trim().toLowerCase();
    if (!accountEmail || accountEmail !== invite.email || authUser.email_verified !== true) {
      throw forbidden('This invitation was sent to a different email address. Sign in with that verified email to accept it.');
    }
    if (accountEmail !== (user.email ?? '').toLowerCase()) {
      throw forbidden('Your account email changed. Ask your physiotherapist to resend the invitation.');
    }
    const existing = await first<{ id: string; physiotherapist_id: string }>(
      c.env.DB,
      "SELECT id, physiotherapist_id FROM doctor_patient_links WHERE patient_id = ? AND status = 'active' LIMIT 1",
      user.id,
    );
    if (existing) {
      if (existing.physiotherapist_id === invite.physiotherapist_id) {
        throw conflict('You are already connected with this physiotherapist.', 'ALREADY_LINKED');
      }
      throw conflict('You are already connected with another physiotherapist. Ask them to remove the link before joining a new one.', 'ALREADY_LINKED');
    }
    const physio = await first<{ id: string; name: string; verification_status: string; clinic_name: string }>(
      c.env.DB,
      `SELECT u.id, u.name, pp.verification_status, COALESCE(pp.clinic_name, '') AS clinic_name
       FROM users u JOIN physiotherapist_profiles pp ON pp.user_id = u.id WHERE u.id = ?`,
      invite.physiotherapist_id,
    );
    if (!physio || physio.verification_status !== 'verified') {
      throw conflict('This physiotherapist is not verified yet. Ask them to resend the invitation after verification.');
    }
    const now = nowIso();
    const linkId = randomId();
    try {
      await c.env.DB.batch([
        c.env.DB.prepare(
          `INSERT INTO doctor_patient_links (id, physiotherapist_id, patient_id, status, invited_by, created_at)
           VALUES (?, ?, ?, 'active', ?, ?)`,
        ).bind(linkId, physio.id, user.id, physio.id, now),
        c.env.DB.prepare(
          'UPDATE patient_invitations SET accepted_at = ?, accepted_by = ? WHERE id = ? AND accepted_at IS NULL',
        ).bind(now, user.id, invite.id),
      ]);
    } catch (error) {
      throw conflict('You already have an active physiotherapist link.', 'ALREADY_LINKED');
    }
    await audit(c.env.DB, {
      actorUserId: user.id,
      action: 'link.accepted',
      entityType: 'doctor_patient_link',
      entityId: linkId,
      metadata: { physiotherapistId: physio.id, invitationId: invite.id },
    });
    await notify(c.env.DB, {
      userId: physio.id,
      type: 'patient',
      title: 'A new patient joined your care team',
      body: `${user.name} accepted your invitation. You can now assign routines and follow their progress.`,
      link: `/physio/patients/${user.id}`,
      dedupeKey: `link-new:${linkId}`,
    });
    await notify(c.env.DB, {
      userId: user.id,
      type: 'care',
      title: `You are connected with ${physio.name}`,
      body: "Your physiotherapist's routines and playlists will appear in PhysioPal.",
      link: '/app',
      dedupeKey: `link-welcome:${linkId}`,
    });
    return c.json({ ok: true, physiotherapist: { id: physio.id, name: physio.name, clinicName: physio.clinic_name } });
  });
}
