import type { PatientHomeResponse, PhysiotherapistSummary, ReminderInfo } from '../../shared/types';
import { all, first, parseJson } from '../db';
import {
  addDaysToKey,
  fullDateLabel,
  localDateKey,
  nextReminderAt,
  shortDateLabel,
  weekdayShortLabel,
} from '../time';

export interface PatientAccess {
  linkId: string;
  physiotherapist: PhysiotherapistSummary;
}

export async function getActivePatientLink(db: D1Database, patientId: string): Promise<PatientAccess | null> {
  const row = await first<{
    link_id: string;
    physio_id: string;
    physio_name: string;
    clinic_name: string;
    specialty: string;
  }>(
    db,
    `SELECT l.id AS link_id, u.id AS physio_id, u.name AS physio_name,
            COALESCE(pp.clinic_name, '') AS clinic_name, COALESCE(pp.specialty, '') AS specialty
     FROM doctor_patient_links l
     JOIN users u ON u.id = l.physiotherapist_id
     LEFT JOIN physiotherapist_profiles pp ON pp.user_id = u.id
     WHERE l.patient_id = ? AND l.status = 'active'
     LIMIT 1`,
    patientId,
  );
  if (!row) return null;
  return {
    linkId: row.link_id,
    physiotherapist: {
      id: row.physio_id,
      name: row.physio_name,
      clinicName: row.clinic_name,
      specialty: row.specialty,
    },
  };
}

export interface PatientProfileRow {
  user_id: string;
  date_of_birth: string | null;
  reminder_enabled: number;
  reminder_time: string;
  reminder_days: string;
  timezone: string;
  created_at: string;
  updated_at: string;
}

export async function getPatientProfileRow(db: D1Database, patientId: string): Promise<PatientProfileRow> {
  let row = await first<PatientProfileRow>(db, 'SELECT * FROM patient_profiles WHERE user_id = ?', patientId);
  if (!row) {
    const now = new Date().toISOString();
    await db
      .prepare('INSERT OR IGNORE INTO patient_profiles (user_id, created_at, updated_at) VALUES (?, ?, ?)')
      .bind(patientId, now, now)
      .run();
    row = (await first<PatientProfileRow>(db, 'SELECT * FROM patient_profiles WHERE user_id = ?', patientId))!;
  }
  return row;
}

export function reminderDaysFromCsv(csv: string): number[] {
  return Array.from(
    new Set(
      csv
        .split(',')
        .map((v) => Number(v.trim()))
        .filter((v) => Number.isInteger(v) && v >= 0 && v <= 6),
    ),
  );
}

export function reminderInfoFromProfile(row: PatientProfileRow, now = new Date()): ReminderInfo {
  const days = reminderDaysFromCsv(row.reminder_days);
  const enabled = Boolean(row.reminder_enabled);
  const next = enabled ? nextReminderAt(now, row.reminder_time, days, row.timezone) : null;
  return {
    enabled,
    time: row.reminder_time,
    days,
    timezone: row.timezone,
    nextAt: next ? next.toISOString() : null,
  };
}

export interface TodayOverview {
  date: string;
  assignedExercises: number;
  completedExercises: number;
  routines: { id: string; title: string; total: number; completed: number }[];
  completedItemIds: string[];
  activePrescriptionIds: string[];
}

interface SessionCandidateRow {
  id: string;
  prescription_id: string;
  status: string;
  started_at: string;
  completed_at: string | null;
  updated_at: string;
  completed_exercises: number;
  total_exercises: number;
  duration_seconds: number;
}

/**
 * Today's routine across active prescriptions linked to an active physiotherapist.
 * An exercise counts as completed today only when the patient manually confirmed
 * all of its prescribed sets in a non-abandoned session today.
 */
export async function getTodayOverview(db: D1Database, patientId: string, tz: string, now = new Date()): Promise<TodayOverview> {
  const date = localDateKey(now, tz);
  const link = await getActivePatientLink(db, patientId);
  if (!link) {
    return { date, assignedExercises: 0, completedExercises: 0, routines: [], completedItemIds: [], activePrescriptionIds: [] };
  }

  const routineRows = await all<{ id: string; title: string; total: number }>(
    db,
    `SELECT p.id, p.title, COUNT(pe.id) AS total
     FROM prescriptions p
     JOIN doctor_patient_links l ON l.physiotherapist_id = p.physiotherapist_id AND l.patient_id = p.patient_id AND l.status = 'active'
     LEFT JOIN prescription_exercises pe ON pe.prescription_id = p.id
     WHERE p.patient_id = ? AND p.status = 'active'
     GROUP BY p.id, p.title
     ORDER BY p.created_at DESC`,
    patientId,
  );

  const itemRows = await all<{ id: string; prescription_id: string }>(
    db,
    `SELECT pe.id, pe.prescription_id
     FROM prescription_exercises pe
     JOIN prescriptions p ON p.id = pe.prescription_id
     JOIN doctor_patient_links l ON l.physiotherapist_id = p.physiotherapist_id AND l.patient_id = p.patient_id AND l.status = 'active'
     WHERE p.patient_id = ? AND p.status = 'active'`,
    patientId,
  );
  const itemToPrescription = new Map(itemRows.map((r) => [r.id, r.prescription_id]));

  // Look back 36 hours, then bucket by the patient's local calendar date.
  const cutoff = new Date(now.getTime() - 36 * 3600 * 1000).toISOString();
  const sessions = await all<SessionCandidateRow>(
    db,
    `SELECT id, prescription_id, status, started_at, completed_at, updated_at, completed_exercises, total_exercises, duration_seconds
     FROM workout_sessions
     WHERE patient_id = ? AND status IN ('in_progress', 'completed', 'partial')
       AND COALESCE(completed_at, updated_at) >= ?`,
    patientId,
    cutoff,
  );
  const todaysSessions = sessions.filter((s) => {
    const stamp = s.status === 'in_progress' ? s.updated_at : (s.completed_at ?? s.updated_at);
    return localDateKey(new Date(stamp), tz) === date;
  });
  const sessionIds = todaysSessions.map((s) => s.id);
  const completedItemIds = new Set<string>();
  if (sessionIds.length) {
    const placeholders = sessionIds.map(() => '?').join(',');
    const progress = await all<{ prescription_exercise_id: string | null }>(
      db,
      `SELECT DISTINCT prescription_exercise_id FROM exercise_progress
       WHERE session_id IN (${placeholders}) AND status = 'completed' AND prescription_exercise_id IS NOT NULL`,
      ...sessionIds,
    );
    for (const row of progress) {
      if (row.prescription_exercise_id && itemToPrescription.has(row.prescription_exercise_id)) {
        completedItemIds.add(row.prescription_exercise_id);
      }
    }
  }

  const perRoutine = new Map<string, number>();
  for (const id of completedItemIds) {
    const rxId = itemToPrescription.get(id);
    if (rxId) perRoutine.set(rxId, (perRoutine.get(rxId) ?? 0) + 1);
  }

  const routines = routineRows.map((r) => ({
    id: r.id,
    title: r.title,
    total: Number(r.total),
    completed: perRoutine.get(r.id) ?? 0,
  }));
  const assignedExercises = routines.reduce((sum, r) => sum + r.total, 0);
  return {
    date,
    assignedExercises,
    completedExercises: completedItemIds.size,
    routines,
    completedItemIds: Array.from(completedItemIds),
    activePrescriptionIds: routineRows.map((r) => r.id),
  };
}

export async function getRecentSessions(
  db: D1Database,
  patientId: string,
  options: { includeInProgress?: boolean; sinceIso?: string } = {},
): Promise<SessionCandidateRow[]> {
  const statuses = options.includeInProgress
    ? "('in_progress', 'completed', 'partial')"
    : "('completed', 'partial')";
  const rows = await all<SessionCandidateRow>(
    db,
    `SELECT id, prescription_id, status, started_at, completed_at, updated_at, completed_exercises, total_exercises, duration_seconds
     FROM workout_sessions
     WHERE patient_id = ? AND status IN ${statuses} ${options.sinceIso ? 'AND COALESCE(completed_at, updated_at) >= ?' : ''}
     ORDER BY COALESCE(completed_at, updated_at) DESC`,
    ...(options.sinceIso ? [patientId, options.sinceIso] : [patientId]),
  );
  return rows;
}

export async function buildHomeResponse(
  db: D1Database,
  patientId: string,
  profile: PatientProfileRow,
  timezone: string,
  now = new Date(),
): Promise<PatientHomeResponse> {
  const today = await getTodayOverview(db, patientId, timezone, now);
  const link = await getActivePatientLink(db, patientId);

  const todayKey = today.date;
  const weekStartKey = addDaysToKey(todayKey, -6);
  const sinceIso = new Date(now.getTime() - 8 * 86400 * 1000).toISOString();
  const sessions = await getRecentSessions(db, patientId, { sinceIso });
  const dayMap = new Map<string, { sessions: number; completedExercises: number }>();
  for (const s of sessions) {
    const stamp = s.completed_at ?? s.updated_at;
    const key = localDateKey(new Date(stamp), timezone);
    const current = dayMap.get(key) ?? { sessions: 0, completedExercises: 0 };
    current.sessions += 1;
    current.completedExercises += Number(s.completed_exercises ?? 0);
    dayMap.set(key, current);
  }

  const days: PatientHomeResponse['week']['days'] = [];
  for (let i = 0; i < 7; i += 1) {
    const key = addDaysToKey(weekStartKey, i);
    const bucket = dayMap.get(key);
    days.push({
      date: key,
      label: fullDateLabel(key),
      shortLabel: weekdayShortLabel(key),
      sessions: bucket?.sessions ?? 0,
      completedExercises: bucket?.completedExercises ?? 0,
      isToday: key === todayKey,
      isFuture: key > todayKey,
    });
  }

  return {
    today: {
      date: today.date,
      assignedExercises: today.assignedExercises,
      completedExercises: today.completedExercises,
      routines: today.routines,
    },
    week: {
      days,
      activeDays: days.filter((d) => !d.isFuture && d.sessions > 0).length,
      finishedSessions: days.reduce((sum, d) => sum + d.sessions, 0),
    },
    nextReminder: reminderInfoFromProfile(profile, now),
    physiotherapist: link?.physiotherapist ?? null,
    hasInviteOnboarding: link === null,
  };
}

export async function getActivePhysioForPatient(db: D1Database, patientId: string): Promise<PhysiotherapistSummary | null> {
  return (await getActivePatientLink(db, patientId))?.physiotherapist ?? null;
}

export function parseCompanionUnlocked(raw: string | null): string[] {
  return parseJson<string[]>(raw, ['none', 'sprout']);
}
