import { z } from 'zod';
import { ACCESSORY_IDS, MAX_EXERCISES_PER_ROUTINE } from '../shared/constants';

export const EXERCISE_TYPES = ['repetition', 'hold', 'duration'] as const;

const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max);
const optionalText = (max: number) => z.string().trim().max(max).optional().default('');
const nullableInt = (min: number, max: number) => z.number().int().min(min).max(max).nullable().optional();
const uuid = z.string().uuid();

export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function isValidDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return false;
  if (d.toISOString().slice(0, 10) !== value) return false;
  const year = d.getUTCFullYear();
  return year >= 1900 && d.getTime() <= Date.now();
}

export const registerSchema = z.object({
  name: trimmed(1, 80),
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(254),
  password: z.string().min(8, 'Use at least 8 characters').max(200),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(254),
  password: z.string().min(1, 'Enter your password').max(200),
});

export const onboardingSchema = z.object({
  role: z.enum(['patient', 'physiotherapist', 'admin']),
  name: trimmed(1, 80).optional(),
  clinicName: optionalText(100),
  specialty: optionalText(100),
  licenseNumber: optionalText(80),
  bio: optionalText(600),
  timezone: z.string().trim().max(80).optional(),
  returnTo: z.string().max(300).optional(),
});

export const profileUpdateSchema = z.object({
  name: trimmed(1, 80).optional(),
  dateOfBirth: z
    .string()
    .trim()
    .refine((value) => value === '' || isValidDateOnly(value), 'Enter a valid date of birth')
    .nullable()
    .optional(),
  clinicName: optionalText(100).optional(),
  specialty: optionalText(100).optional(),
  licenseNumber: optionalText(80).optional(),
  bio: optionalText(600).optional(),
});

export const reminderSchema = z
  .object({
    enabled: z.boolean(),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24-hour) time'),
    days: z.array(z.number().int().min(0).max(6)).max(7),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .refine(isValidTimezone, 'Unknown timezone'),
  })
  .superRefine((value, ctx) => {
    if (new Set(value.days).size !== value.days.length) {
      ctx.addIssue({ code: 'custom', path: ['days'], message: 'Days must be unique' });
    }
    if (value.enabled && value.days.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['days'], message: 'Pick at least one reminder day' });
    }
  });

export const companionUpdateSchema = z.object({
  equippedAccessory: z.enum(ACCESSORY_IDS as [string, ...string[]]),
});

export const acceptInviteSchema = z.object({
  code: z.string().trim().min(10).max(100),
});

export const inviteCreateSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(254),
});

export const exerciseInputSchema = z
  .object({
    title: trimmed(2, 100),
    description: optionalText(600),
    instructions: trimmed(10, 2000),
    exerciseType: z.enum(EXERCISE_TYPES),
    bodyArea: optionalText(40),
    sets: z.number().int().min(1).max(20),
    repsPerSet: nullableInt(1, 200),
    sides: z.boolean().default(false),
    leftReps: nullableInt(1, 100),
    rightReps: nullableInt(1, 100),
    holdSeconds: nullableInt(1, 600),
    restSeconds: z.number().int().min(0).max(600).optional().default(0),
    durationSeconds: nullableInt(1, 3600),
    notes: optionalText(1000),
  })
  .superRefine((value, ctx) => {
    validatePrescriptionConfig(value, ctx);
  });

export const archiveSchema = z.object({ archived: z.boolean() });

export const playlistInputSchema = z.object({
  name: trimmed(2, 100),
  description: optionalText(600),
  estimatedMinutes: nullableInt(1, 600),
  exerciseIds: z.array(uuid).max(MAX_EXERCISES_PER_ROUTINE).default([]),
});

export const playlistPatchSchema = playlistInputSchema.partial().extend({
  archived: z.boolean().optional(),
});

export const prescriptionItemSchema = z.object({
  id: uuid.optional(),
  exerciseId: uuid,
  sets: z.number().int().min(1).max(20),
  repsPerSet: nullableInt(1, 200),
  sides: z.boolean().default(false),
  leftReps: nullableInt(1, 100),
  rightReps: nullableInt(1, 100),
  holdSeconds: nullableInt(1, 600),
  restSeconds: z.number().int().min(0).max(600),
  durationSeconds: nullableInt(1, 3600),
  notes: optionalText(1000),
  instructions: z.string().trim().min(10).max(2000).optional(),
  refreshFromLibrary: z.boolean().optional().default(false),
});

/** Validates prescribed values against the exercise type resolved from the library/existing snapshot. */
export const prescriptionConfigSchema = z
  .object({
    exerciseType: z.enum(EXERCISE_TYPES),
    sets: z.number().int().min(1).max(20),
    repsPerSet: nullableInt(1, 200),
    sides: z.boolean(),
    leftReps: nullableInt(1, 100),
    rightReps: nullableInt(1, 100),
    holdSeconds: nullableInt(1, 600),
    restSeconds: z.number().int().min(0).max(600),
    durationSeconds: nullableInt(1, 3600),
  })
  .superRefine((value, ctx) => {
    validatePrescriptionConfig(value, ctx, false);
  });

export const prescriptionCreateSchema = z.object({
  patientId: uuid,
  playlistId: uuid.nullable().optional(),
  title: trimmed(2, 100),
  notes: optionalText(2000),
  items: z.array(prescriptionItemSchema).min(1, 'Add at least one exercise').max(MAX_EXERCISES_PER_ROUTINE),
});

export const prescriptionUpdateSchema = z.object({
  title: trimmed(2, 100).optional(),
  notes: optionalText(2000).optional(),
  items: z.array(prescriptionItemSchema).min(1).max(MAX_EXERCISES_PER_ROUTINE).optional(),
});

export const workoutStartSchema = z.object({ prescriptionId: uuid });

export const workoutProgressSchema = z.object({
  prescriptionExerciseId: uuid,
  completedSets: z.number().int().min(0).max(20),
  completedReps: z.number().int().min(0).max(10000).optional().default(0),
  completedSeconds: z.number().int().min(0).max(86400).optional().default(0),
  elapsedSeconds: z.number().int().min(0).max(86400).optional(),
});

export const workoutCompleteSchema = z.object({
  durationSeconds: z.number().int().min(0).max(21600),
  note: optionalText(1000),
  endEarly: z.boolean().optional().default(false),
});

export const adminVerifySchema = z.object({
  decision: z.enum(['verified', 'rejected']),
  note: optionalText(300),
});

export const notificationListSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional().default(30),
});

export const tzQuerySchema = z.object({
  tz: z
    .string()
    .trim()
    .max(80)
    .refine(isValidTimezone, 'Unknown timezone')
    .optional(),
});

export interface PrescriptionConfigInput {
  exerciseType: 'repetition' | 'hold' | 'duration';
  sets: number;
  repsPerSet?: number | null;
  sides: boolean;
  leftReps?: number | null;
  rightReps?: number | null;
  holdSeconds?: number | null;
  restSeconds: number;
  durationSeconds?: number | null;
}

/**
 * Enforces type-specific prescription rules. The server never supplies clinical
 * values: every number must come from the physiotherapist's request or a library
 * exercise the physiotherapist previously saved.
 */
export function validatePrescriptionConfig(
  value: PrescriptionConfigInput,
  ctx: z.RefinementCtx,
  strictSides = true,
): void {
  const requireValue = (field: string, fieldValue: number | null | undefined) => {
    if (fieldValue == null) {
      ctx.addIssue({ code: 'custom', path: [field], message: 'This value is required for the selected exercise type' });
      return false;
    }
    return true;
  };
  const requireEmpty = (field: string, fieldValue: number | null | undefined) => {
    if (fieldValue != null) {
      ctx.addIssue({ code: 'custom', path: [field], message: 'This value is not used for the selected exercise type' });
    }
  };
  const validateReps = () => {
    if (value.sides) {
      if (strictSides) requireEmpty('repsPerSet', value.repsPerSet);
      requireValue('leftReps', value.leftReps);
      requireValue('rightReps', value.rightReps);
    } else {
      requireValue('repsPerSet', value.repsPerSet);
      if (strictSides) {
        requireEmpty('leftReps', value.leftReps);
        requireEmpty('rightReps', value.rightReps);
      } else {
        if (value.leftReps != null || value.rightReps != null) {
          ctx.addIssue({ code: 'custom', path: ['sides'], message: 'Left/right repetitions require sides to be enabled' });
        }
      }
    }
  };

  if (value.exerciseType === 'repetition') {
    validateReps();
    requireEmpty('holdSeconds', value.holdSeconds);
    requireEmpty('durationSeconds', value.durationSeconds);
  } else if (value.exerciseType === 'hold') {
    validateReps();
    requireValue('holdSeconds', value.holdSeconds);
    requireEmpty('durationSeconds', value.durationSeconds);
  } else {
    if (value.sides) ctx.addIssue({ code: 'custom', path: ['sides'], message: 'Duration exercises cannot be split by side' });
    requireEmpty('repsPerSet', value.repsPerSet);
    requireEmpty('leftReps', value.leftReps);
    requireEmpty('rightReps', value.rightReps);
    requireEmpty('holdSeconds', value.holdSeconds);
    requireValue('durationSeconds', value.durationSeconds);
  }
}
