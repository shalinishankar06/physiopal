import type { PatientReport, PeriodSummary, SessionHistoryEntry } from '../../shared/types';
import { all } from '../db';
import {
  addDaysToKey,
  localDateKey,
  monthKey,
  monthLabel,
  shortDateLabel,
  startOfMonthKey,
  startOfWeekKey,
} from '../time';

interface ReportSessionRow {
  id: string;
  prescription_id: string;
  title: string;
  status: 'completed' | 'partial';
  started_at: string;
  completed_at: string;
  duration_seconds: number;
  completed_exercises: number;
  total_exercises: number;
  note: string;
}

interface ReportProgressRow {
  session_id: string;
  exercise_name: string;
  status: 'pending' | 'partial' | 'completed';
  completed_sets: number;
  total_sets: number;
  completed_reps: number;
  prescribed_reps: number;
}

interface DatedSession extends ReportSessionRow {
  localDate: string;
}

export function summarizePeriod(sessions: DatedSession[], fromKey?: string, toKey?: string): PeriodSummary {
  const filtered = sessions.filter((s) => {
    if (fromKey && s.localDate < fromKey) return false;
    if (toKey && s.localDate > toKey) return false;
    return true;
  });
  const completedExercises = filtered.reduce((sum, s) => sum + Number(s.completed_exercises), 0);
  const assignedExercises = filtered.reduce((sum, s) => sum + Number(s.total_exercises), 0);
  return {
    finishedSessions: filtered.length,
    completedSessions: filtered.filter((s) => s.status === 'completed').length,
    partialSessions: filtered.filter((s) => s.status === 'partial').length,
    completedExercises,
    assignedExercises,
    completionRate: assignedExercises > 0 ? Math.round((completedExercises / assignedExercises) * 100) : 0,
    durationSeconds: filtered.reduce((sum, s) => sum + Number(s.duration_seconds), 0),
  };
}

function addMonths(month: string, delta: number): string {
  const [year, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(year, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function monthEndKey(month: string): string {
  const next = addMonths(month, 1);
  return addDaysToKey(`${next}-01`, -1);
}

export async function buildPatientReport(
  db: D1Database,
  patientId: string,
  tz: string,
  now = new Date(),
): Promise<PatientReport> {
  const sessionRows = await all<ReportSessionRow>(
    db,
    `SELECT ws.id, ws.prescription_id, p.title, ws.status, ws.started_at, ws.completed_at,
            ws.duration_seconds, ws.completed_exercises, ws.total_exercises, ws.note
     FROM workout_sessions ws
     JOIN prescriptions p ON p.id = ws.prescription_id
     WHERE ws.patient_id = ? AND ws.status IN ('completed', 'partial')
     ORDER BY ws.completed_at DESC`,
    patientId,
  );
  const sessions: DatedSession[] = sessionRows.map((s) => ({
    ...s,
    localDate: localDateKey(new Date(s.completed_at), tz),
  }));

  const progressRows = await all<ReportProgressRow>(
    db,
    `SELECT ep.session_id, ep.exercise_name, ep.status, ep.completed_sets, ep.total_sets, ep.completed_reps, ep.prescribed_reps
     FROM exercise_progress ep
     JOIN workout_sessions ws ON ws.id = ep.session_id
     WHERE ep.patient_id = ? AND ws.status IN ('completed', 'partial')
     ORDER BY ep.position ASC`,
    patientId,
  );
  const progressBySession = new Map<string, ReportProgressRow[]>();
  for (const row of progressRows) {
    const list = progressBySession.get(row.session_id) ?? [];
    list.push(row);
    progressBySession.set(row.session_id, list);
  }

  const todayKey = localDateKey(now, tz);
  const weekStartKey = startOfWeekKey(todayKey);
  const weekEndKey = addDaysToKey(weekStartKey, 6);
  const month = monthKey(todayKey);

  const totalsBase = summarizePeriod(sessions);
  const totalCompletedSets = progressRows.reduce((sum, p) => sum + Number(p.completed_sets), 0);
  const activeDayKeys = new Set(sessions.map((s) => s.localDate));

  const weekly: PatientReport['weekly'] = [];
  for (let i = 7; i >= 0; i -= 1) {
    const ws = addDaysToKey(weekStartKey, -7 * i);
    const we = addDaysToKey(ws, 6);
    const bucket = summarizePeriod(sessions, ws, we);
    const days = new Set(sessions.filter((s) => s.localDate >= ws && s.localDate <= we).map((s) => s.localDate));
    weekly.push({
      weekStart: ws,
      label: shortDateLabel(ws),
      finishedSessions: bucket.finishedSessions,
      completedSessions: bucket.completedSessions,
      completionRate: bucket.completionRate,
      durationMinutes: Math.round(bucket.durationSeconds / 60),
      activeDays: days.size,
    });
  }

  const monthly: PatientReport['monthly'] = [];
  for (let i = 5; i >= 0; i -= 1) {
    const m = addMonths(month, -i);
    const bucket = summarizePeriod(sessions, `${m}-01`, monthEndKey(m));
    monthly.push({
      month: m,
      label: monthLabel(m),
      finishedSessions: bucket.finishedSessions,
      completedSessions: bucket.completedSessions,
      completionRate: bucket.completionRate,
      durationMinutes: Math.round(bucket.durationSeconds / 60),
    });
  }

  const dailyMap = new Map<string, { sessions: number; completedExercises: number; durationSeconds: number }>();
  for (const s of sessions) {
    const entry = dailyMap.get(s.localDate) ?? { sessions: 0, completedExercises: 0, durationSeconds: 0 };
    entry.sessions += 1;
    entry.completedExercises += Number(s.completed_exercises);
    entry.durationSeconds += Number(s.duration_seconds);
    dailyMap.set(s.localDate, entry);
  }
  const daily: PatientReport['daily'] = [];
  for (let i = 89; i >= 0; i -= 1) {
    const date = addDaysToKey(todayKey, -i);
    const entry = dailyMap.get(date);
    daily.push({
      date,
      sessions: entry?.sessions ?? 0,
      completedExercises: entry?.completedExercises ?? 0,
      durationSeconds: entry?.durationSeconds ?? 0,
    });
  }

  const history: SessionHistoryEntry[] = sessions.slice(0, 40).map((s) => ({
    id: s.id,
    prescriptionId: s.prescription_id,
    title: s.title,
    status: s.status,
    startedAt: s.started_at,
    completedAt: s.completed_at,
    durationSeconds: Number(s.duration_seconds),
    completedExercises: Number(s.completed_exercises),
    totalExercises: Number(s.total_exercises),
    note: s.note ?? '',
    exercises: (progressBySession.get(s.id) ?? []).map((p) => ({
      name: p.exercise_name,
      status: p.status,
      completedSets: Number(p.completed_sets),
      totalSets: Number(p.total_sets),
      completedReps: Number(p.completed_reps),
      prescribedReps: Number(p.prescribed_reps),
    })),
  }));

  return {
    totals: {
      ...totalsBase,
      completedSets: totalCompletedSets,
      activeDays: activeDayKeys.size,
    },
    currentWeek: summarizePeriod(sessions, weekStartKey, weekEndKey),
    currentMonth: summarizePeriod(sessions, `${month}-01`, monthEndKey(month)),
    weekly,
    monthly,
    daily,
    history,
    historyTotal: sessions.length,
    calendarMonth: month,
  };
}

export function localMonthStart(dateKey: string): string {
  return startOfMonthKey(dateKey);
}
