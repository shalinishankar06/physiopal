PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- Sign-in identities and sessions (email + password)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS auth_identities (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  email_verified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  id TEXT PRIMARY KEY,
  identity_id TEXT NOT NULL REFERENCES auth_identities(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_identity ON auth_sessions(identity_id);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires ON auth_sessions(expires_at);

-- ---------------------------------------------------------------------------
-- Identity and roles
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  auth_sub TEXT NOT NULL UNIQUE,
  email TEXT,
  email_verified INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('patient', 'physiotherapist', 'admin')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_seen_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

CREATE TABLE IF NOT EXISTS physiotherapist_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  clinic_name TEXT NOT NULL DEFAULT '',
  specialty TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',
  license_number TEXT NOT NULL DEFAULT '',
  verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending', 'verified', 'rejected')),
  verified_at TEXT,
  verified_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_physio_verification ON physiotherapist_profiles(verification_status);

CREATE TABLE IF NOT EXISTS patient_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  date_of_birth TEXT,
  reminder_enabled INTEGER NOT NULL DEFAULT 0,
  reminder_time TEXT NOT NULL DEFAULT '09:00',
  reminder_days TEXT NOT NULL DEFAULT '1,2,3,4,5,6,0',
  timezone TEXT NOT NULL DEFAULT 'UTC',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- ---------------------------------------------------------------------------
-- Care relationships
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS doctor_patient_links (
  id TEXT PRIMARY KEY,
  physiotherapist_id TEXT NOT NULL REFERENCES users(id),
  patient_id TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  invited_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  revoked_by TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_link_per_patient ON doctor_patient_links(patient_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_links_physio_status ON doctor_patient_links(physiotherapist_id, status);
CREATE INDEX IF NOT EXISTS idx_links_patient_status ON doctor_patient_links(patient_id, status);

CREATE TABLE IF NOT EXISTS patient_invitations (
  id TEXT PRIMARY KEY,
  physiotherapist_id TEXT NOT NULL REFERENCES users(id),
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  accepted_at TEXT,
  accepted_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invites_physio ON patient_invitations(physiotherapist_id, accepted_at);

-- ---------------------------------------------------------------------------
-- Exercise library (owned by one physiotherapist)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS exercises (
  id TEXT PRIMARY KEY,
  physiotherapist_id TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL,
  exercise_type TEXT NOT NULL CHECK (exercise_type IN ('repetition', 'hold', 'duration')),
  body_area TEXT NOT NULL DEFAULT '',
  default_sets INTEGER NOT NULL CHECK (default_sets BETWEEN 1 AND 20),
  default_reps_per_set INTEGER,
  default_sides INTEGER NOT NULL DEFAULT 0,
  default_left_reps INTEGER,
  default_right_reps INTEGER,
  default_hold_seconds INTEGER,
  default_rest_seconds INTEGER NOT NULL DEFAULT 0,
  default_duration_seconds INTEGER,
  default_notes TEXT NOT NULL DEFAULT '',
  current_video_id TEXT,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_exercises_physio ON exercises(physiotherapist_id, archived_at);

CREATE TABLE IF NOT EXISTS exercise_videos (
  id TEXT PRIMARY KEY,
  exercise_id TEXT NOT NULL REFERENCES exercises(id),
  physiotherapist_id TEXT NOT NULL REFERENCES users(id),
  object_key TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_videos_exercise ON exercise_videos(exercise_id);

-- ---------------------------------------------------------------------------
-- Playlists (templates owned by one physiotherapist)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS playlists (
  id TEXT PRIMARY KEY,
  physiotherapist_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  estimated_minutes INTEGER,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_playlists_physio ON playlists(physiotherapist_id, archived_at);

CREATE TABLE IF NOT EXISTS playlist_exercises (
  id TEXT PRIMARY KEY,
  playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  exercise_id TEXT NOT NULL REFERENCES exercises(id),
  position INTEGER NOT NULL,
  UNIQUE (playlist_id, position),
  UNIQUE (playlist_id, exercise_id)
);
CREATE INDEX IF NOT EXISTS idx_playlist_exercises_playlist ON playlist_exercises(playlist_id, position);

-- ---------------------------------------------------------------------------
-- Prescriptions (snapshot assigned to one patient)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS prescriptions (
  id TEXT PRIMARY KEY,
  physiotherapist_id TEXT NOT NULL REFERENCES users(id),
  patient_id TEXT NOT NULL REFERENCES users(id),
  playlist_id TEXT REFERENCES playlists(id),
  title TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_prescriptions_physio ON prescriptions(physiotherapist_id, status);
CREATE INDEX IF NOT EXISTS idx_prescriptions_patient ON prescriptions(patient_id, status);

CREATE TABLE IF NOT EXISTS prescription_exercises (
  id TEXT PRIMARY KEY,
  prescription_id TEXT NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
  exercise_id TEXT NOT NULL REFERENCES exercises(id),
  position INTEGER NOT NULL,
  exercise_name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL,
  exercise_type TEXT NOT NULL CHECK (exercise_type IN ('repetition', 'hold', 'duration')),
  video_id TEXT REFERENCES exercise_videos(id) ON DELETE SET NULL,
  sets INTEGER NOT NULL CHECK (sets BETWEEN 1 AND 20),
  reps_per_set INTEGER,
  sides INTEGER NOT NULL DEFAULT 0,
  left_reps INTEGER,
  right_reps INTEGER,
  hold_seconds INTEGER,
  rest_seconds INTEGER NOT NULL DEFAULT 0,
  duration_seconds INTEGER,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (prescription_id, position),
  UNIQUE (prescription_id, exercise_id)
);
CREATE INDEX IF NOT EXISTS idx_prescription_exercises_prescription ON prescription_exercises(prescription_id, position);
CREATE INDEX IF NOT EXISTS idx_prescription_exercises_video ON prescription_exercises(video_id);

-- ---------------------------------------------------------------------------
-- Guided workouts and progress
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS workout_sessions (
  id TEXT PRIMARY KEY,
  patient_id TEXT NOT NULL REFERENCES users(id),
  prescription_id TEXT NOT NULL REFERENCES prescriptions(id),
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed', 'partial', 'abandoned')),
  started_at TEXT NOT NULL,
  completed_at TEXT,
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  completed_exercises INTEGER NOT NULL DEFAULT 0,
  total_exercises INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_patient ON workout_sessions(patient_id, started_at);
CREATE INDEX IF NOT EXISTS idx_sessions_prescription ON workout_sessions(prescription_id, status);

CREATE TABLE IF NOT EXISTS exercise_progress (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES workout_sessions(id) ON DELETE CASCADE,
  patient_id TEXT NOT NULL REFERENCES users(id),
  prescription_exercise_id TEXT REFERENCES prescription_exercises(id) ON DELETE SET NULL,
  exercise_name TEXT NOT NULL,
  position INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'partial', 'completed')),
  completed_sets INTEGER NOT NULL DEFAULT 0,
  total_sets INTEGER NOT NULL,
  completed_reps INTEGER NOT NULL DEFAULT 0,
  prescribed_reps INTEGER NOT NULL DEFAULT 0,
  completed_seconds INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (session_id, prescription_exercise_id)
);
CREATE INDEX IF NOT EXISTS idx_progress_session ON exercise_progress(session_id);
CREATE INDEX IF NOT EXISTS idx_progress_patient ON exercise_progress(patient_id);

-- ---------------------------------------------------------------------------
-- Companion, notifications, audit
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS companion_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  companion_name TEXT NOT NULL DEFAULT 'Pip',
  equipped_accessory TEXT NOT NULL DEFAULT 'sprout',
  unlocked_accessories TEXT NOT NULL DEFAULT '["none","sprout"]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  link TEXT,
  dedupe_key TEXT,
  read_at TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_dedupe ON notifications(user_id, dedupe_key);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT REFERENCES users(id),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_logs(actor_user_id, created_at);
