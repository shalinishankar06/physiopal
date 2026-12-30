import { ACCESSORY_CATALOG, accessoryById, levelFromXp } from '../../shared/constants';
import type { AccessoryId, CompanionState } from '../../shared/types';
import { all, first, nowIso, randomId, run } from '../db';
import { daysBetweenKeys, localDateKey } from '../time';
import { notify } from './notifications';
import { getActivePatientLink, getPatientProfileRow, getTodayOverview, parseCompanionUnlocked } from './patient-state';

interface CompanionRow {
  user_id: string;
  companion_name: string;
  equipped_accessory: string;
  unlocked_accessories: string;
  created_at: string;
  updated_at: string;
}

interface CompanionStats {
  finishedSessions: number;
  completedSessions: number;
  completedExercises: number;
  completedSets: number;
  activeDays: number;
  activeDaysLast7: number;
  lastFinishedDate: string | null;
}

/**
 * XP is derived only from saved positive activity, so retries cannot duplicate
 * it and missing days can never subtract from it.
 */
export function computeXp(stats: Pick<CompanionStats, 'finishedSessions' | 'completedSessions' | 'completedExercises' | 'completedSets'>): number {
  return (
    stats.completedSets * 2 +
    stats.completedExercises * 8 +
    stats.finishedSessions * 5 +
    stats.completedSessions * 15
  );
}

async function loadCompanionRow(db: D1Database, patientId: string): Promise<CompanionRow> {
  let row = await first<CompanionRow>(db, 'SELECT * FROM companion_profiles WHERE user_id = ?', patientId);
  if (!row) {
    const now = nowIso();
    await db
      .prepare(
        `INSERT OR IGNORE INTO companion_profiles (user_id, companion_name, equipped_accessory, unlocked_accessories, created_at, updated_at)
         VALUES (?, 'Pip', 'sprout', '["none","sprout"]', ?, ?)`,
      )
      .bind(patientId, now, now)
      .run();
    row = (await first<CompanionRow>(db, 'SELECT * FROM companion_profiles WHERE user_id = ?', patientId))!;
  }
  return row;
}

async function loadCompanionStats(db: D1Database, patientId: string, tz: string, now: Date): Promise<CompanionStats> {
  const totals = await first<{
    finished_sessions: number;
    completed_sessions: number;
    completed_exercises: number;
  }>(
    db,
    `SELECT
       SUM(CASE WHEN status IN ('completed', 'partial') THEN 1 ELSE 0 END) AS finished_sessions,
       SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_sessions,
       COALESCE(SUM(CASE WHEN status IN ('completed', 'partial') THEN completed_exercises ELSE 0 END), 0) AS completed_exercises
     FROM workout_sessions WHERE patient_id = ?`,
    patientId,
  );
  const setsRow = await first<{ completed_sets: number }>(
    db,
    `SELECT COALESCE(SUM(ep.completed_sets), 0) AS completed_sets
     FROM exercise_progress ep
     JOIN workout_sessions ws ON ws.id = ep.session_id
     WHERE ep.patient_id = ? AND ws.status IN ('completed', 'partial')`,
    patientId,
  );
  const sessions = await all<{ completed_at: string | null; updated_at: string }>(
    db,
    `SELECT completed_at, updated_at FROM workout_sessions
     WHERE patient_id = ? AND status IN ('completed', 'partial')
     ORDER BY COALESCE(completed_at, updated_at) DESC`,
    patientId,
  );
  const dayKeys = new Set<string>();
  for (const s of sessions) {
    dayKeys.add(localDateKey(new Date(s.completed_at ?? s.updated_at), tz));
  }
  const sortedKeys = Array.from(dayKeys).sort();
  const todayKey = localDateKey(now, tz);
  const last7Start = new Date(now.getTime() - 6 * 86400 * 1000);
  const last7StartKey = localDateKey(last7Start, tz);
  return {
    finishedSessions: Number(totals?.finished_sessions ?? 0),
    completedSessions: Number(totals?.completed_sessions ?? 0),
    completedExercises: Number(totals?.completed_exercises ?? 0),
    completedSets: Number(setsRow?.completed_sets ?? 0),
    activeDays: dayKeys.size,
    activeDaysLast7: sortedKeys.filter((k) => k >= last7StartKey && k <= todayKey).length,
    lastFinishedDate: sortedKeys.length ? sortedKeys[sortedKeys.length - 1] : null,
  };
}

function buildAchievements(stats: CompanionStats) {
  const definitions: { id: string; title: string; description: string; unlocked: boolean }[] = [
    { id: 'first-step', title: 'First step', description: 'Complete your very first set.', unlocked: stats.completedSets >= 1 },
    { id: 'first-routine', title: 'Showed up', description: 'Finish a workout session, at your own pace.', unlocked: stats.finishedSessions >= 1 },
    { id: 'full-circle', title: 'Full circle', description: 'Complete every exercise in a routine.', unlocked: stats.completedSessions >= 1 },
    { id: 'routine-builder', title: 'Routine builder', description: 'Complete five full routines.', unlocked: stats.completedSessions >= 5 },
    { id: 'steady-ten', title: 'Steady ten', description: 'Finish ten sessions in total.', unlocked: stats.finishedSessions >= 10 },
    { id: 'explorer', title: 'Movement explorer', description: 'Complete ten exercises.', unlocked: stats.completedExercises >= 10 },
    { id: 'momentum', title: 'Gentle momentum', description: 'Complete twenty-five exercises.', unlocked: stats.completedExercises >= 25 },
    { id: 'week-glow', title: 'Week glow', description: 'Move on three days in the last seven.', unlocked: stats.activeDaysLast7 >= 3 },
  ];
  return definitions;
}

export interface CompanionSyncResult {
  state: CompanionState;
  newlyUnlocked: AccessoryId[];
}

/**
 * Builds the companion state from real records. If `persist` is true, newly
 * earned accessories are saved and a friendly notification is created once.
 */
export async function syncCompanion(
  db: D1Database,
  patientId: string,
  options: { now?: Date; persist?: boolean } = {},
): Promise<CompanionSyncResult> {
  const now = options.now ?? new Date();
  const row = await loadCompanionRow(db, patientId);
  const profile = await getPatientProfileRow(db, patientId);
  const stats = await loadCompanionStats(db, patientId, profile.timezone, now);
  const xp = computeXp(stats);
  const level = levelFromXp(xp);

  const persisted = new Set(parseCompanionUnlocked(row.unlocked_accessories));
  persisted.add('none');
  persisted.add('sprout');
  const earned = ACCESSORY_CATALOG.filter((a) => a.unlockXp <= xp).map((a) => a.id);
  const newlyUnlocked = earned.filter((id) => !persisted.has(id));
  for (const id of earned) persisted.add(id);

  if (options.persist && newlyUnlocked.length) {
    const nowText = nowIso();
    await run(
      db,
      'UPDATE companion_profiles SET unlocked_accessories = ?, updated_at = ? WHERE user_id = ?',
      JSON.stringify(Array.from(persisted)),
      nowText,
      patientId,
    );
    for (const id of newlyUnlocked) {
      const def = accessoryById(id);
      if (def) {
        await notify(db, {
          userId: patientId,
          type: 'companion',
          title: `${def.name} unlocked!`,
          body: `Pip found a new little accessory for your journey. Equip it from your profile.`,
          link: '/app/profile',
          dedupeKey: `accessory:${id}`,
        });
      }
    }
  }

  let equipped = row.equipped_accessory as AccessoryId;
  if (!persisted.has(equipped)) equipped = 'sprout';
  const link = await getActivePatientLink(db, patientId);
  const today = await getTodayOverview(db, patientId, profile.timezone, now);
  const todayKey = localDateKey(now, profile.timezone);
  const inactiveDays = stats.lastFinishedDate ? Math.max(0, daysBetweenKeys(stats.lastFinishedDate, todayKey)) : 0;

  return {
    state: {
      name: row.companion_name || 'Pip',
      equippedAccessory: equipped,
      unlockedAccessories: Array.from(persisted) as AccessoryId[],
      xp,
      level: level.level,
      levelStartXp: level.levelStartXp,
      nextLevelXp: level.nextLevelXp,
      levelPercent: level.levelPercent,
      stats: {
        finishedSessions: stats.finishedSessions,
        completedSessions: stats.completedSessions,
        completedExercises: stats.completedExercises,
        completedSets: stats.completedSets,
        activeDays: stats.activeDays,
      },
      achievements: buildAchievements(stats),
      today: {
        assigned: today.assignedExercises,
        completed: today.completedExercises,
      },
      hasPhysiotherapist: Boolean(link),
      inactiveDays,
    },
    newlyUnlocked,
  };
}

export async function setEquippedAccessory(
  db: D1Database,
  patientId: string,
  accessory: string,
): Promise<CompanionSyncResult> {
  const current = await syncCompanion(db, patientId, { persist: true });
  if (!current.state.unlockedAccessories.includes(accessory as AccessoryId)) {
    throw new Error('ACCESSORY_LOCKED');
  }
  await run(
    db,
    'UPDATE companion_profiles SET equipped_accessory = ?, updated_at = ? WHERE user_id = ?',
    accessory,
    nowIso(),
    patientId,
  );
  return syncCompanion(db, patientId, { persist: true });
}

export function newCompanionDefaults() {
  return { id: randomId() };
}
