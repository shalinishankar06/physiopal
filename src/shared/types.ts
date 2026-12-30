export type Role = 'patient' | 'physiotherapist' | 'admin';
export type ExerciseType = 'repetition' | 'hold' | 'duration';
export type VerificationStatus = 'pending' | 'verified' | 'rejected';
export type SessionStatus = 'in_progress' | 'completed' | 'partial' | 'abandoned';
export type ProgressStatus = 'pending' | 'partial' | 'completed';
export type AccessoryId =
  | 'none'
  | 'sprout'
  | 'scarf'
  | 'star-cap'
  | 'headphones'
  | 'flower'
  | 'medal'
  | 'crown';

export interface AppUser {
  id: string;
  email: string | null;
  name: string;
  role: Role;
  createdAt: string;
  picture?: string | null;
}

export interface PhysioProfile {
  userId: string;
  clinicName: string;
  specialty: string;
  bio: string;
  licenseNumber: string;
  verificationStatus: VerificationStatus;
  verifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PatientProfile {
  userId: string;
  dateOfBirth: string | null;
  reminderEnabled: boolean;
  reminderTime: string;
  reminderDays: number[];
  timezone: string;
  createdAt: string;
  updatedAt: string;
}

export interface MeResponse {
  authenticated: boolean;
  user: AppUser | null;
  needsOnboarding: boolean;
  isFirstUser: boolean;
  canBeAdmin: boolean;
  identity?: { name: string | null; email: string | null };
  physioProfile?: PhysioProfile | null;
  unreadNotifications: number;
}

export interface VideoMeta {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

export interface Exercise {
  id: string;
  physiotherapistId: string;
  title: string;
  description: string;
  instructions: string;
  exerciseType: ExerciseType;
  bodyArea: string;
  sets: number;
  repsPerSet: number | null;
  sides: boolean;
  leftReps: number | null;
  rightReps: number | null;
  holdSeconds: number | null;
  restSeconds: number;
  durationSeconds: number | null;
  notes: string;
  archived: boolean;
  currentVideoId: string | null;
  video: VideoMeta | null;
  playlistCount?: number;
  prescriptionCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface PrescriptionItem {
  id: string;
  exerciseId: string;
  position: number;
  name: string;
  description: string;
  instructions: string;
  exerciseType: ExerciseType;
  videoId: string | null;
  video: VideoMeta | null;
  sets: number;
  repsPerSet: number | null;
  sides: boolean;
  leftReps: number | null;
  rightReps: number | null;
  holdSeconds: number | null;
  restSeconds: number;
  durationSeconds: number | null;
  notes: string;
}

export interface ProgressRow {
  id: string;
  sessionId: string;
  prescriptionExerciseId: string;
  exerciseName: string;
  position: number;
  status: ProgressStatus;
  completedSets: number;
  totalSets: number;
  completedReps: number;
  prescribedReps: number;
  completedSeconds: number;
  updatedAt: string;
}

export interface WorkoutSession {
  id: string;
  patientId: string;
  prescriptionId: string;
  status: SessionStatus;
  startedAt: string;
  completedAt: string | null;
  durationSeconds: number;
  completedExercises: number;
  totalExercises: number;
  note: string;
  progress: ProgressRow[];
}

export interface PhysiotherapistSummary {
  id: string;
  name: string;
  clinicName: string;
  specialty: string;
}

export interface CompanionState {
  name: string;
  equippedAccessory: AccessoryId;
  unlockedAccessories: AccessoryId[];
  xp: number;
  level: number;
  levelStartXp: number;
  nextLevelXp: number;
  levelPercent: number;
  stats: {
    finishedSessions: number;
    completedSessions: number;
    completedExercises: number;
    completedSets: number;
    activeDays: number;
  };
  achievements: {
    id: string;
    title: string;
    description: string;
    unlocked: boolean;
  }[];
  today: {
    assigned: number;
    completed: number;
  };
  hasPhysiotherapist: boolean;
  inactiveDays: number;
}

export interface ReminderInfo {
  enabled: boolean;
  time: string;
  days: number[];
  timezone: string;
  nextAt: string | null;
}

export interface InvitationInfo {
  id: string;
  email: string;
  code?: string;
  expiresAt: string;
  createdAt?: string;
  acceptedAt?: string | null;
  link?: string;
}

export interface PatientPlaylistSummary {
  id: string;
  title: string;
  notes: string;
  physioName: string;
  exerciseCount: number;
  estimatedMinutes: number;
  completedToday: number;
  status: 'not_started' | 'in_progress' | 'completed_today';
  lastCompletedAt: string | null;
  coverTone: number;
}

export interface PatientPlaylistDetail {
  id: string;
  title: string;
  notes: string;
  physioName: string;
  estimatedMinutes: number;
  items: PrescriptionItem[];
  completedToday: number;
  inProgressSessionId: string | null;
  lastCompletedAt: string | null;
}

export interface PatientExerciseEntry {
  item: PrescriptionItem;
  prescriptionId: string;
  prescriptionTitle: string;
  physioName: string;
  completedToday: boolean;
}

export interface PatientHomeResponse {
  today: {
    date: string;
    assignedExercises: number;
    completedExercises: number;
    routines: {
      id: string;
      title: string;
      total: number;
      completed: number;
    }[];
  };
  week: {
    days: { date: string; label: string; shortLabel: string; sessions: number; completedExercises: number; isToday: boolean; isFuture: boolean }[];
    activeDays: number;
    finishedSessions: number;
  };
  nextReminder: ReminderInfo | null;
  physiotherapist: PhysiotherapistSummary | null;
  hasInviteOnboarding: boolean;
}

export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface SessionHistoryEntry {
  id: string;
  prescriptionId: string;
  title: string;
  status: 'completed' | 'partial';
  startedAt: string;
  completedAt: string;
  durationSeconds: number;
  completedExercises: number;
  totalExercises: number;
  note: string;
  exercises: {
    name: string;
    status: ProgressStatus;
    completedSets: number;
    totalSets: number;
    completedReps: number;
    prescribedReps: number;
  }[];
}

export interface PeriodSummary {
  finishedSessions: number;
  completedSessions: number;
  partialSessions: number;
  completedExercises: number;
  assignedExercises: number;
  completionRate: number;
  durationSeconds: number;
}

export interface PatientReport {
  totals: PeriodSummary & {
    completedSets: number;
    activeDays: number;
  };
  currentWeek: PeriodSummary;
  currentMonth: PeriodSummary;
  weekly: {
    weekStart: string;
    label: string;
    finishedSessions: number;
    completedSessions: number;
    completionRate: number;
    durationMinutes: number;
    activeDays: number;
  }[];
  monthly: {
    month: string;
    label: string;
    finishedSessions: number;
    completedSessions: number;
    completionRate: number;
    durationMinutes: number;
  }[];
  daily: {
    date: string;
    sessions: number;
    completedExercises: number;
    durationSeconds: number;
  }[];
  history: SessionHistoryEntry[];
  historyTotal: number;
  calendarMonth: string;
}

export interface PhysioPatientSummary {
  id: string;
  name: string;
  email: string | null;
  joinedAt: string;
  dateOfBirth: string | null;
  lastActiveAt: string | null;
  activePrescriptions: number;
  activeExercises: number;
  currentWeek: PeriodSummary;
  currentMonth: PeriodSummary;
  totals: PeriodSummary;
}

export interface PhysioHomeResponse {
  physioProfile: PhysioProfile;
  stats: {
    activePatients: number;
    pendingInvitations: number;
    activePrescriptions: number;
    exercises: number;
    playlists: number;
    recentCompletions: number;
  };
  pendingAssignments: {
    prescriptionId: string;
    patientId: string;
    patientName: string;
    title: string;
    assignedAt: string;
    exerciseCount: number;
  }[];
  recentPatients: {
    id: string;
    name: string;
    lastActiveAt: string | null;
    currentWeekRate: number;
  }[];
}

export interface PhysioPlaylistSummary {
  id: string;
  name: string;
  description: string;
  estimatedMinutes: number | null;
  archived: boolean;
  exerciseCount: number;
  exercises: { id: string; title: string; archived: boolean }[];
  createdAt: string;
  updatedAt: string;
}

export interface PhysioPlaylistDetail extends PhysioPlaylistSummary {
  items: Exercise[];
}

export interface PhysioPrescriptionSummary {
  id: string;
  patientId: string;
  patientName: string;
  title: string;
  notes: string;
  status: 'active' | 'archived';
  exerciseCount: number;
  estimatedMinutes: number;
  assignedAt: string;
  updatedAt: string;
  finishedSessions: number;
  lastCompletedAt: string | null;
}

export interface PhysioPrescriptionDetail {
  id: string;
  patientId: string;
  patientName: string;
  patientEmail: string | null;
  title: string;
  notes: string;
  status: 'active' | 'archived';
  playlistId: string | null;
  playlistName: string | null;
  assignedAt: string;
  updatedAt: string;
  items: PrescriptionItem[];
  estimatedMinutes: number;
  stats: {
    completedSessions: number;
    partialSessions: number;
    totalDurationSeconds: number;
    lastCompletedAt: string | null;
  };
  recentSessions: {
    id: string;
    status: SessionStatus;
    completedAt: string | null;
    durationSeconds: number;
    completedExercises: number;
    totalExercises: number;
    note: string;
  }[];
}

export interface PhysioPatientDetail {
  patient: {
    id: string;
    name: string;
    email: string | null;
    joinedAt: string;
    dateOfBirth: string | null;
    linkedAt: string;
  };
  stats: PhysioPatientSummary;
  prescriptions: {
    id: string;
    title: string;
    status: 'active' | 'archived';
    assignedAt: string;
    exerciseCount: number;
    completedSessions: number;
    lastCompletedAt: string | null;
  }[];
  report: PatientReport;
}

export interface PhysioReportRow {
  patient: {
    id: string;
    name: string;
    email: string | null;
  };
  lastActiveAt: string | null;
  currentWeek: PeriodSummary;
  currentMonth: PeriodSummary;
  totals: PeriodSummary;
  activePrescriptions: number;
}

export interface PhysioReportsResponse {
  patients: PhysioReportRow[];
  totals: {
    activePatients: number;
    finishedSessions: number;
    completedSessions: number;
    completionRate: number;
    durationSeconds: number;
  };
  generatedAt: string;
}

export interface AdminUserRow {
  id: string;
  name: string;
  email: string | null;
  role: Role;
  createdAt: string;
  lastSeenAt: string | null;
  verificationStatus: VerificationStatus | null;
  clinicName: string | null;
  licenseNumber: string | null;
  patients: number | null;
}

export interface AuditLogRow {
  id: string;
  actorUserId: string | null;
  actorName: string | null;
  actorRole: Role | null;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}
