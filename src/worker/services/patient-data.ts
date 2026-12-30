import type { PrescriptionItem } from '../../shared/types';
import { all, first } from '../db';

export interface PrescriptionRow {
  id: string;
  physiotherapist_id: string;
  patient_id: string;
  playlist_id: string | null;
  title: string;
  notes: string;
  status: 'active' | 'archived';
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

export interface PrescriptionItemRow {
  id: string;
  prescription_id: string;
  exercise_id: string;
  position: number;
  exercise_name: string;
  description: string;
  instructions: string;
  exercise_type: 'repetition' | 'hold' | 'duration';
  video_id: string | null;
  sets: number;
  reps_per_set: number | null;
  sides: number;
  left_reps: number | null;
  right_reps: number | null;
  hold_seconds: number | null;
  rest_seconds: number;
  duration_seconds: number | null;
  notes: string;
  created_at: string;
  updated_at: string;
  video_filename?: string | null;
  video_mime?: string | null;
  video_size?: number | null;
}

export function mapPrescriptionItem(row: PrescriptionItemRow): PrescriptionItem {
  return {
    id: row.id,
    exerciseId: row.exercise_id,
    position: row.position,
    name: row.exercise_name,
    description: row.description,
    instructions: row.instructions,
    exerciseType: row.exercise_type,
    videoId: row.video_id,
    video:
      row.video_id && row.video_filename
        ? {
            id: row.video_id,
            filename: row.video_filename,
            mimeType: row.video_mime ?? 'video/mp4',
            sizeBytes: Number(row.video_size ?? 0),
          }
        : null,
    sets: row.sets,
    repsPerSet: row.reps_per_set,
    sides: Boolean(row.sides),
    leftReps: row.left_reps,
    rightReps: row.right_reps,
    holdSeconds: row.hold_seconds,
    restSeconds: row.rest_seconds,
    durationSeconds: row.duration_seconds,
    notes: row.notes,
  };
}

const ITEM_SELECT = `SELECT pe.*, ev.original_name AS video_filename, ev.mime_type AS video_mime, ev.size_bytes AS video_size
  FROM prescription_exercises pe
  LEFT JOIN exercise_videos ev ON ev.id = pe.video_id`;

export async function getPrescriptionItems(db: D1Database, prescriptionId: string): Promise<PrescriptionItem[]> {
  const rows = await all<PrescriptionItemRow>(
    db,
    `${ITEM_SELECT} WHERE pe.prescription_id = ? ORDER BY pe.position ASC`,
    prescriptionId,
  );
  return rows.map(mapPrescriptionItem);
}

export interface PatientPrescriptionAccess {
  prescription: PrescriptionRow;
  items: PrescriptionItem[];
  physioName: string;
  linkId: string;
}

/**
 * The single authorization gate for patient prescription reads. It requires
 * both ownership by the patient and an active link to the prescribing
 * physiotherapist. Revoking a link removes access immediately.
 */
export async function getPatientPrescriptionAccess(
  db: D1Database,
  patientId: string,
  prescriptionId: string,
): Promise<PatientPrescriptionAccess | null> {
  const row = await first<PrescriptionRow & { physio_name: string; link_id: string }>(
    db,
    `SELECT p.*, u.name AS physio_name, l.id AS link_id
     FROM prescriptions p
     JOIN doctor_patient_links l ON l.physiotherapist_id = p.physiotherapist_id AND l.patient_id = p.patient_id AND l.status = 'active'
     JOIN users u ON u.id = p.physiotherapist_id
     WHERE p.id = ? AND p.patient_id = ? AND p.status = 'active'
     LIMIT 1`,
    prescriptionId,
    patientId,
  );
  if (!row) return null;
  const items = await getPrescriptionItems(db, prescriptionId);
  return { prescription: row, items, physioName: row.physio_name, linkId: row.link_id };
}

export async function getOwnedPrescription(db: D1Database, physioId: string, prescriptionId: string): Promise<PrescriptionRow | null> {
  return first<PrescriptionRow>(
    db,
    'SELECT * FROM prescriptions WHERE id = ? AND physiotherapist_id = ?',
    prescriptionId,
    physioId,
  );
}

export async function getOwnedPlaylist(
  db: D1Database,
  physioId: string,
  playlistId: string,
): Promise<{ id: string; physiotherapist_id: string; name: string; description: string; estimated_minutes: number | null; archived_at: string | null; created_at: string; updated_at: string } | null> {
  return first(
    db,
    'SELECT * FROM playlists WHERE id = ? AND physiotherapist_id = ?',
    playlistId,
    physioId,
  );
}

export async function getActiveLinkForPair(
  db: D1Database,
  physioId: string,
  patientId: string,
): Promise<{ id: string } | null> {
  return first<{ id: string }>(
    db,
    "SELECT id FROM doctor_patient_links WHERE physiotherapist_id = ? AND patient_id = ? AND status = 'active' LIMIT 1",
    physioId,
    patientId,
  );
}
