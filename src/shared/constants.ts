import type { AccessoryId, ExerciseType } from './types';

export interface AccessoryDefinition {
  id: AccessoryId;
  name: string;
  description: string;
  unlockXp: number;
}

/** Accessories unlock through positive activity only. XP is never removed. */
export const ACCESSORY_CATALOG: AccessoryDefinition[] = [
  { id: 'none', name: 'Just Pip', description: 'Pip in their natural, cozy self.', unlockXp: 0 },
  { id: 'sprout', name: 'Little Sprout', description: 'A tiny leaf for new beginnings.', unlockXp: 0 },
  { id: 'scarf', name: 'Mint Scarf', description: 'A soft scarf for cozy sessions.', unlockXp: 40 },
  { id: 'star-cap', name: 'Star Cap', description: 'A little night-sky cap with a star.', unlockXp: 120 },
  { id: 'headphones', name: 'Focus Headphones', description: 'For getting into your own zone.', unlockXp: 240 },
  { id: 'flower', name: 'Peach Blossom', description: 'A cheerful bloom tucked behind Pip’s ear.', unlockXp: 400 },
  { id: 'medal', name: 'Consistency Medal', description: 'A shiny medal for showing up for yourself.', unlockXp: 600 },
  { id: 'crown', name: 'Gentle Crown', description: 'A tiny crown for a steady journey.', unlockXp: 900 },
];

export const ACCESSORY_IDS = ACCESSORY_CATALOG.map((a) => a.id);

export function accessoryById(id: string): AccessoryDefinition | undefined {
  return ACCESSORY_CATALOG.find((a) => a.id === id);
}

/** Cumulative XP required to reach a level. Level 1 starts at 0 XP. */
export function xpForLevel(level: number): number {
  if (level <= 1) return 0;
  return (60 * (level - 1) * level) / 2;
}

export function levelFromXp(xp: number): { level: number; levelStartXp: number; nextLevelXp: number; levelPercent: number } {
  let level = 1;
  while (level < 99 && xp >= xpForLevel(level + 1)) level += 1;
  const levelStartXp = xpForLevel(level);
  const nextLevelXp = xpForLevel(level + 1);
  const span = Math.max(1, nextLevelXp - levelStartXp);
  const levelPercent = Math.min(100, Math.round(((xp - levelStartXp) / span) * 100));
  return { level, levelStartXp, nextLevelXp, levelPercent };
}

export const EXERCISE_TYPE_LABELS: Record<ExerciseType, string> = {
  repetition: 'Repetitions',
  hold: 'Hold',
  duration: 'Duration',
};

export const BODY_AREAS = [
  'Knee',
  'Shoulder',
  'Back',
  'Hip',
  'Ankle',
  'Neck',
  'Wrist & hand',
  'Elbow',
  'Full body',
  'Other',
];

export const ALLOWED_VIDEO_TYPES: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/ogg': 'ogv',
  'video/quicktime': 'mov',
};

export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
export const MAX_EXERCISES_PER_ROUTINE = 30;

export const INVITE_TTL_HOURS = 24 * 7;
