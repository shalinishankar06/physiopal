import type { ExerciseType } from './types';

export interface PrescriptionLike {
  exerciseType: ExerciseType;
  sets: number;
  repsPerSet: number | null;
  sides: boolean;
  leftReps: number | null;
  rightReps: number | null;
  holdSeconds: number | null;
  restSeconds: number;
  durationSeconds: number | null;
}

/** Total repetition units in one set. With sides enabled, left + right are both prescribed. */
export function repsPerSetTotal(item: PrescriptionLike): number {
  if (item.sides) return (item.leftReps ?? 0) + (item.rightReps ?? 0);
  return item.repsPerSet ?? 0;
}

/** Total repetition units across the whole exercise. Duration exercises have no rep units. */
export function totalReps(item: PrescriptionLike): number {
  if (item.exerciseType === 'duration') return 0;
  return item.sets * repsPerSetTotal(item);
}

/** A clearly-labelled estimate used only for planning. It never changes prescribed values. */
export function estimateItemSeconds(item: PrescriptionLike): number {
  const rest = item.sets * item.restSeconds;
  if (item.exerciseType === 'duration') {
    return rest + item.sets * (item.durationSeconds ?? 0);
  }
  const reps = repsPerSetTotal(item);
  if (item.exerciseType === 'hold') {
    return rest + item.sets * reps * ((item.holdSeconds ?? 0) + 3);
  }
  return rest + item.sets * reps * 3;
}

export function estimateTotalMinutes(items: PrescriptionLike[]): number {
  const totalSeconds = items.reduce((sum, item) => sum + estimateItemSeconds(item), 0);
  return Math.max(1, Math.round(totalSeconds / 60));
}

export function summaryLine(item: PrescriptionLike): string {
  const sets = `${item.sets} ${item.sets === 1 ? 'set' : 'sets'}`;
  if (item.exerciseType === 'duration') {
    return `${sets} × ${item.durationSeconds ?? 0}s hold`;
  }
  if (item.sides) {
    return `${sets} × ${item.leftReps ?? 0} left + ${item.rightReps ?? 0} right`;
  }
  const unit = item.exerciseType === 'hold' ? `${item.holdSeconds ?? 0}s holds` : 'reps';
  return `${sets} × ${item.repsPerSet ?? 0} ${unit}`;
}

export function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
