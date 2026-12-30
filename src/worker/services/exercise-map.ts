import type { Exercise, VideoMeta } from '../../shared/types';

export interface ExerciseRow {
  id: string;
  physiotherapist_id: string;
  title: string;
  description: string;
  instructions: string;
  exercise_type: 'repetition' | 'hold' | 'duration';
  body_area: string;
  default_sets: number;
  default_reps_per_set: number | null;
  default_sides: number;
  default_left_reps: number | null;
  default_right_reps: number | null;
  default_hold_seconds: number | null;
  default_rest_seconds: number;
  default_duration_seconds: number | null;
  default_notes: string;
  current_video_id: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
  video_filename?: string | null;
  video_mime?: string | null;
  video_size?: number | null;
  playlist_count?: number;
  prescription_count?: number;
}

export function mapExercise(row: ExerciseRow): Exercise {
  const video: VideoMeta | null =
    row.current_video_id && row.video_filename && row.video_mime
      ? {
          id: row.current_video_id,
          filename: row.video_filename,
          mimeType: row.video_mime,
          sizeBytes: Number(row.video_size ?? 0),
        }
      : null;
  return {
    id: row.id,
    physiotherapistId: row.physiotherapist_id,
    title: row.title,
    description: row.description,
    instructions: row.instructions,
    exerciseType: row.exercise_type,
    bodyArea: row.body_area,
    sets: row.default_sets,
    repsPerSet: row.default_reps_per_set,
    sides: Boolean(row.default_sides),
    leftReps: row.default_left_reps,
    rightReps: row.default_right_reps,
    holdSeconds: row.default_hold_seconds,
    restSeconds: row.default_rest_seconds,
    durationSeconds: row.default_duration_seconds,
    notes: row.default_notes,
    archived: Boolean(row.archived_at),
    currentVideoId: row.current_video_id,
    video,
    playlistCount: row.playlist_count != null ? Number(row.playlist_count) : undefined,
    prescriptionCount: row.prescription_count != null ? Number(row.prescription_count) : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export const EXERCISE_SELECT = `SELECT e.*, ev.original_name AS video_filename, ev.mime_type AS video_mime, ev.size_bytes AS video_size,
  (SELECT COUNT(*) FROM playlist_exercises ple WHERE ple.exercise_id = e.id) AS playlist_count,
  (SELECT COUNT(DISTINCT pe.prescription_id) FROM prescription_exercises pe WHERE pe.exercise_id = e.id) AS prescription_count
  FROM exercises e LEFT JOIN exercise_videos ev ON ev.id = e.current_video_id`;

export type PlaylistRow = {
  id: string;
  physiotherapist_id: string;
  name: string;
  description: string;
  estimated_minutes: number | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};
