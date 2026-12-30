import type { Hono } from 'hono';
import { z } from 'zod';
import { all, first } from '../db';
import type { AppEnv } from '../env';
import { HttpError, forbidden, notFound, parseBody } from '../http';
import { requireAppUser, requireRole } from '../middleware';
import { requireAppUser as _unused } from '../middleware';
import { reminderSchema } from '../schema';
import { syncCompanion } from '../services/companion';
import { audit } from '../services/notifications';
import { getActivePatientLink, getPatientProfileRow, getTodayOverview, reminderInfoFromProfile } from '../services/patient-state';
import { localDateKey, weekdayFromDateKey } from '../time';

const inviteImportSchema = z.object({ code: z.string().trim().min(10).max(100) });

/**
 * Reminders are in-app only. This route returns any friendly reminder that is
 * due today so the client can show it once after the patient opens the app.
 * It never changes prescriptions and never uses guilt-based wording.
 */
export function registerReminderRoutes(app: Hono<AppEnv>): void {
  app.get('/api/patient/reminder-due', requireAppUser, async (c) => {
    const user = c.get('user');
    if (user.role !== 'patient') throw forbidden('Patient access required');
    const profile = await getPatientProfileRow(c.env.DB, user.id);
    const now = new Date();
    const todayKey = localDateKey(now, profile.timezone);
    const days = profile.reminder_days.split(',').map(Number);
    const enabled = Boolean(profile.reminder_enabled);
    const today = await getTodayOverview(c.env.DB, user.id, profile.timezone, now);
    const due = enabled && days.includes(weekdayFromDateKey(todayKey));
    return c.json({
      due,
      reminder: reminderInfoFromProfile(profile, now),
      today,
      message: due && today.assignedExercises > 0 && today.completedExercises < today.assignedExercises
        ? 'Whenever you are ready, your routine is here for you.'
        : null,
    });
  });
}
