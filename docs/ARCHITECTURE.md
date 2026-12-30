# PhysioPal — Architecture

## Product shape

PhysioPal is a multi-tenant physiotherapy exercise platform with one shared codebase and isolated workspaces for each physiotherapist. There are three server-authorized roles:

| Role | Entry point | Workspace |
| --- | --- | --- |
| Patient | `/app` | Their own prescriptions, playlists, workouts, reports, reminders and Pip companion |
| Physiotherapist | `/physio` | Only their own verified profile, invited patients, exercises, videos, playlists, prescriptions and reports |
| Platform administrator | `/admin` | Physiotherapist verification, platform user overview and audit logs |

The first account created on an empty platform becomes the administrator. Every later account chooses Patient or Physiotherapist during onboarding. An optional `ADMIN_EMAILS` allowlist can grant administrator access to named accounts.

## Page structure

### Public

- `/` — landing page: promise, how it works, audience split, Pip introduction, sign-in entry point.
- `/login` — email and password sign-in.
- `/register` — create an account with name, email and password.
- `/onboarding` — role selection and profile details after first sign-in.
- Physiotherapists awaiting administrator approval see a calm verification page inside `/physio`.

### Patient workspace (`/app`)

- `/app` — Home: greeting, Pip, today's routine, counts, primary start action, weekly summary and next reminder.
- `/app/exercises` — Exercises: prescription-snapshot exercise cards.
- `/app/playlists` and `/app/playlists/:id` — My Playlist: assigned routines, prescribed order and start workout.
- `/app/workout/:prescriptionId` — Workout: video, instructions, set/rep/side tracking, elapsed hold and rest timers, pause/resume, manual rep confirmation, saved progress. Pip is docked in a side rail and never covers controls.
- `/app/reports` — Reports and Analytics: weekly/monthly activity, completed sessions, duration history, history list and calendar.
- `/app/profile` — Profile and Settings: profile, assigned physiotherapist, reminders, companion customization and logout.

### Physiotherapist workspace (`/physio`)

- `/physio` — Home: active patients, pending assignments, recent activity and quick actions.
- `/physio/patients` and `/physio/patients/:id` — My Patients: invite/link patients, view progress, revoke links.
- `/physio/exercises` — Exercise Library: create/edit/archive exercises and upload private demonstration videos with progress feedback.
- `/physio/playlists`, `/physio/playlists/new`, `/physio/playlists/:id` — Playlists.
- `/physio/prescriptions`, `/physio/prescriptions/new`, `/physio/prescriptions/:id` — Prescriptions with explicit snapshot refresh.
- `/physio/reports` — Reports: authorized-patient completion and activity summaries.
- `/physio/profile` — Clinic profile and verification details.

### Administrator workspace (`/admin`)

- `/admin` — verification queue, platform counts and tabs for physiotherapists, users and audit logs.

## Stack

| Concern | Service |
| --- | --- |
| Hosting and runtime | Render Web Service (Node 24) |
| Front end | React 19 + Vite + TypeScript + React Router |
| API | Hono on Node, same origin under `/api/*` |
| Authentication | Email + password with scrypt hashes and HttpOnly session cookies |
| Relational data | SQLite (`node:sqlite`) stored on the Render persistent disk |
| Private files | Video files in the persistent disk uploads folder |
| Persistent storage | Render disk mounted at `/var/data` |

## Database architecture (SQLite)

All ids are application-generated UUIDs. Timestamps are ISO UTC strings. Foreign keys are enabled and ownership paths are explicit.

| Table | Purpose / key columns |
| --- | --- |
| `auth_identities` | `id`, unique `email`, `name`, scrypt `password_hash`, `email_verified`, timestamps |
| `auth_sessions` | `id` (hash of session token), `identity_id`, `expires_at`, `created_at` |
| `users` | `id`, unique `auth_sub` (identity id), `email`, `name`, `role` (`patient`/`physiotherapist`/`admin`), timestamps, `last_seen_at` |
| `physiotherapist_profiles` | `user_id` PK/FK, clinic, specialty, bio, licence number, `verification_status`, `verified_at`, `verified_by` |
| `patient_profiles` | `user_id` PK/FK, date of birth (optional), reminder settings, timezone |
| `doctor_patient_links` | `id`, `physiotherapist_id`, `patient_id`, `status` (`active`/`revoked`), inviter, timestamps; at most one active link per patient |
| `patient_invitations` | `id`, `physiotherapist_id`, `email`, unique `code_hash`, `expires_at`, `accepted_at`, `accepted_by`; one-time, expiring invite codes |
| `exercises` | `id`, owner `physiotherapist_id`, name, description, instructions, type, defaults, notes, body area, `current_video_id`, `archived_at`, timestamps |
| `exercise_videos` | `id`, `exercise_id`, owner `physiotherapist_id`, private `object_key` relative to the uploads folder, original filename, MIME, bytes, timestamps |
| `playlists` | `id`, owner `physiotherapist_id`, name, description, `estimated_minutes`, `archived_at`, timestamps |
| `playlist_exercises` | `id`, `playlist_id`, `exercise_id`, unique position |
| `prescriptions` | `id`, owner `physiotherapist_id`, `patient_id`, optional `playlist_id`, title, notes, `status` (`active`/`archived`), timestamps |
| `prescription_exercises` | `id`, `prescription_id`, source `exercise_id`, `position`, and an immutable-by-default **snapshot**: name, description, instructions, type, video id, sets, reps, left/right reps, hold, rest, duration, notes |
| `workout_sessions` | `id`, `patient_id`, `prescription_id`, `status`, started/completed timestamps, `duration_seconds`, counts, optional note |
| `exercise_progress` | `id`, `session_id`, `patient_id`, `prescription_exercise_id`, exercise name/position, `status`, completed sets/reps/seconds, timestamps |
| `companion_profiles` | `user_id` PK/FK, companion name, equipped accessory, unlocked accessories JSON, timestamps |
| `notifications` | `id`, `user_id`, type, title, body, optional link, `dedupe_key`, `read_at`, `created_at` |
| `audit_logs` | `id`, `actor_user_id`, action, entity type/id, metadata JSON, `created_at` |

### Prescription snapshot rule

Creating a prescription copies every prescribed value and instruction into `prescription_exercises`. Editing or archiving a library exercise changes only the library row. A physiotherapist may explicitly update one prescription item from the current library values (or edit prescribed values directly); both actions are audited. Patients have no write path to prescription values.

### Companion rules

- XP, level and unlocks come from positive activity only. Missing days never subtract XP or unlocks.
- Achievements are positive milestones.
- Reminders are in-app and opt-in; no prescription is changed automatically.

## API surface (all under `/api`, same origin)

- Auth: `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`.
- `GET /api/me` — return the signed-in identity, app role and onboarding state.
- `POST /api/onboarding` — role selection and profile creation.
- `PATCH /api/profile`, `PATCH /api/patient/reminders`, `PATCH /api/companion` — own profile/preferences only.
- Patient: home, exercises, playlists, reports, invitation acceptance and workout endpoints.
- Private video: `GET /api/videos/:id` (and `HEAD`) with byte-range support, authorized by ownership or active prescription snapshot. `POST /api/physio/exercises/:id/video` uploads a video after MIME, magic-byte and 50 MB size checks.
- Notifications: list, mark one read, mark all read.
- Physiotherapist (verified for clinical resources): invitations/links, exercises CRUD + video upload, playlists CRUD, prescriptions CRUD + explicit refresh, reports.
- Admin: verification decisions, user listing, audit log listing.

## Security design

1. **Identity** — every request reads the HttpOnly `physiopal_session` cookie, hashes the token with SHA-256 and looks up an unexpired `auth_sessions` row. The server never trusts roles or ids from request bodies, headers or query strings.
2. **Passwords** — scrypt with a random salt per account; constant-time comparison. Login attempts are rate limited per IP and email. Session tokens are stored only as SHA-256 hashes.
3. **Role gates** — Hono middleware enforces roles; physiotherapist clinical routes additionally require `verification_status = 'verified'`.
4. **Tenant ownership** — every physiotherapist query filters by `physiotherapist_id`; every patient query filters by `patient_id`. Child resources are reached through the owned parent.
5. **Invitations** — random code, only its SHA-256 hash is stored, 7-day expiry, one-time use, bound to the invited email.
6. **Private video storage** — uploads are not served as static files. The stream route checks ownership or active prescription snapshot access. Responses are `Cache-Control: private, no-store`. Uploads check declared type, file signature and size, and use server-generated keys.
7. **Validation** — Zod validates bodies and query parameters. The server never invents clinical values.
8. **CSRF / origin** — session-cookie mutations require a same-origin `Origin` header when one is present; cookies are `SameSite=Lax`, `HttpOnly`, and `Secure` on HTTPS.
9. **Headers** — static responses include Content-Security-Policy, nosniff, frame denial and referrer policy.
10. **Secrets** — no credentials in source. Deployment settings come from Render environment variables.
