import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, BookOpen, Check, ClipboardList, Dumbbell, Film,
  ListMusic, Plus, RefreshCw, Search, Trash2, Upload, Video,
} from 'lucide-react';
import { BODY_AREAS, MAX_EXERCISES_PER_ROUTINE, MAX_VIDEO_BYTES } from '../../shared/constants';
import type {
  Exercise, ExerciseType, PhysioPlaylistDetail, PhysioPlaylistSummary,
  PhysioPrescriptionDetail, PhysioPrescriptionSummary, PhysioPatientSummary, PrescriptionItem,
} from '../../shared/types';
import { api, errorMessage, uploadWithProgress } from '../lib/api';
import { formatDuration, typeLabel } from '../lib/format';
import { ConfirmDialog, EmptyState, ErrorBanner, Field, Modal, PageLoader, ProgressBar, SuccessBanner } from '../components/ui';
import { formatDateShort, formatRelative, numOr, numOrNull, useApi } from './shared';

type ListFilter = 'active' | 'archived' | 'all';

/* -------------------------------------------------------------------------- */
/* Shared exercise helpers                                                    */
/* -------------------------------------------------------------------------- */

interface SummaryConfig {
  exerciseType: ExerciseType;
  sets: number;
  repsPerSet: number | null;
  sides: boolean | number;
  leftReps: number | null;
  rightReps: number | null;
  holdSeconds: number | null;
  restSeconds: number;
  durationSeconds: number | null;
}

function configSummary(c: SummaryConfig): string {
  const sides = Boolean(c.sides);
  if (c.exerciseType === 'duration') return `${c.sets} set${c.sets === 1 ? '' : 's'} × ${c.durationSeconds}s`;
  const reps = sides ? `${c.leftReps} left / ${c.rightReps} right reps` : `${c.repsPerSet} reps`;
  if (c.exerciseType === 'hold') return `${c.sets} × ${reps} · hold ${c.holdSeconds}s · rest ${c.restSeconds}s`;
  return `${c.sets} × ${reps} · rest ${c.restSeconds}s`;
}

function FilterTabs({ value, onChange, counts }: { value: ListFilter; onChange: (v: ListFilter) => void; counts: { active: number; archived: number } }) {
  const tabs: { id: ListFilter; label: string }[] = [
    { id: 'active', label: `Active (${counts.active})` },
    { id: 'archived', label: `Archived (${counts.archived})` },
    { id: 'all', label: 'All' },
  ];
  return (
    <div className="filter-tabs" role="tablist" aria-label="Filter list">
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={value === t.id} className={`filter-tab ${value === t.id ? 'is-active' : ''}`} onClick={() => onChange(t.id)}>{t.label}</button>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Exercise library                                                           */
/* -------------------------------------------------------------------------- */

interface ExerciseFormState {
  title: string; description: string; instructions: string; exerciseType: ExerciseType; bodyArea: string;
  sets: string; repsPerSet: string; sides: boolean; leftReps: string; rightReps: string;
  holdSeconds: string; restSeconds: string; durationSeconds: string; notes: string;
}

function emptyExerciseForm(): ExerciseFormState {
  return {
    title: '', description: '', instructions: '', exerciseType: 'repetition', bodyArea: '',
    sets: '3', repsPerSet: '10', sides: false, leftReps: '10', rightReps: '10',
    holdSeconds: '5', restSeconds: '30', durationSeconds: '30', notes: '',
  };
}

const s = (v: number | null | undefined): string => (v == null ? '' : String(v));

function formFromExercise(e: Exercise): ExerciseFormState {
  return {
    title: e.title, description: e.description, instructions: e.instructions, exerciseType: e.exerciseType,
    bodyArea: e.bodyArea, sets: String(e.sets), repsPerSet: s(e.repsPerSet), sides: e.sides,
    leftReps: s(e.leftReps), rightReps: s(e.rightReps), holdSeconds: s(e.holdSeconds),
    restSeconds: String(e.restSeconds), durationSeconds: s(e.durationSeconds), notes: e.notes,
  };
}

function exercisePayload(f: ExerciseFormState) {
  const sides = f.sides && f.exerciseType !== 'duration';
  return {
    title: f.title.trim(),
    description: f.description.trim(),
    instructions: f.instructions.trim(),
    exerciseType: f.exerciseType,
    bodyArea: f.bodyArea,
    sets: numOr(f.sets, 1),
    sides,
    repsPerSet: f.exerciseType === 'duration' || sides ? null : numOrNull(f.repsPerSet),
    leftReps: sides ? numOrNull(f.leftReps) : null,
    rightReps: sides ? numOrNull(f.rightReps) : null,
    holdSeconds: f.exerciseType === 'hold' ? numOrNull(f.holdSeconds) : null,
    restSeconds: numOr(f.restSeconds, 0),
    durationSeconds: f.exerciseType === 'duration' ? numOrNull(f.durationSeconds) : null,
    notes: f.notes.trim(),
  };
}

export function ExerciseEditor({ exercise, onClose, onSaved }: { exercise: Exercise | null; onClose: () => void; onSaved: (saved: Exercise | null) => Promise<void> | void }) {
  const [form, setForm] = useState<ExerciseFormState>(() => (exercise ? formFromExercise(exercise) : emptyExerciseForm()));
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const [savedExerciseId, setSavedExerciseId] = useState<string | null>(exercise?.id ?? null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const set = <K extends keyof ExerciseFormState>(key: K, value: ExerciseFormState[K]) => setForm((f) => ({ ...f, [key]: value }));

  function pickFile(next: File | null) {
    setFileError(null);
    if (!next) { setFile(null); return; }
    const extensionTypes: Record<string, string> = {
      mp4: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', ogg: 'video/ogg', mov: 'video/quicktime',
    };
    const extension = next.name.split('.').pop()?.toLowerCase() ?? '';
    const type = next.type || extensionTypes[extension] || '';
    const allowed = ['video/mp4', 'video/webm', 'video/ogg', 'video/quicktime'];
    if (!allowed.includes(type)) { setFileError('Use an MP4, WebM, OGG or MOV video.'); return; }
    if (next.size <= 0) { setFileError('This file is empty. Choose another video.'); return; }
    if (next.size > MAX_VIDEO_BYTES) { setFileError(`This video is ${(next.size / (1024 * 1024)).toFixed(1)} MB. Videos must be 50 MB or smaller.`); return; }
    setFile(next);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setSuccess(null); setUploadPercent(null);
    let targetId = exercise?.id ?? savedExerciseId;
    let savedExercise: Exercise | null = exercise ?? null;
    try {
      let exerciseId = targetId;
      if (targetId) {
        const res = await api<{ exercise: Exercise }>(`/physio/exercises/${targetId}`, { method: 'PATCH', body: exercisePayload(form) });
        savedExercise = res.exercise;
      } else {
        const res = await api<{ exercise: Exercise }>('/physio/exercises', { method: 'POST', body: exercisePayload(form) });
        exerciseId = res.exercise.id;
        targetId = exerciseId;
        savedExercise = res.exercise;
        setSavedExerciseId(exerciseId);
      }
      let uploaded = false;
      if (file && exerciseId) {
        const fd = new FormData();
        fd.append('video', file);
        setUploadPercent(0);
        const res = await uploadWithProgress<{ exercise: Exercise }>(`/physio/exercises/${exerciseId}/video`, fd, setUploadPercent);
        savedExercise = res.exercise;
        uploaded = true;
        setFile(null);
        if (fileRef.current) fileRef.current.value = '';
      }
      await onSaved(savedExercise);
      if (uploaded) {
        setSuccess('Video uploaded and saved.');
        setUploadPercent(null);
        if (!exercise) onClose();
      } else {
        onClose();
      }
    } catch (err) {
      const message = errorMessage(err);
      setError(targetId && file ? `The exercise details were saved, but the video upload failed: ${message}` : message);
      setUploadPercent(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={exercise ? `Edit “${exercise.title}”` : 'New exercise'}
      onClose={() => { if (!busy) onClose(); }}
      wide
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="exercise-form" className="btn btn-primary" disabled={busy}>
            {busy
              ? uploadPercent !== null ? `Uploading video… ${uploadPercent}%` : 'Saving…'
              : file ? (exercise || savedExerciseId ? 'Save and upload video' : 'Create with video') : 'Save exercise'}
          </button>
        </>
      }
    >
      <form id="exercise-form" className="form-stack" onSubmit={submit}>
        <ErrorBanner message={error} />
        <SuccessBanner message={success} />
        <div className="form-grid">
          <Field label="Title"><input className="input" value={form.title} onChange={(e) => set('title', e.target.value)} maxLength={100} required minLength={2} placeholder="e.g. Seated knee extension" /></Field>
          <Field label="Body area">
            <select className="input" value={form.bodyArea} onChange={(e) => set('bodyArea', e.target.value)}>
              <option value="">Not specified</option>
              {BODY_AREAS.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Short description" hint="One or two friendly sentences shown on the patient’s exercise card.">
          <textarea className="input textarea" rows={2} value={form.description} onChange={(e) => set('description', e.target.value)} maxLength={600} />
        </Field>
        <Field label="Instructions" hint="At least 10 characters. These exact words are copied into prescriptions as a snapshot.">
          <textarea className="input textarea" rows={4} value={form.instructions} onChange={(e) => set('instructions', e.target.value)} maxLength={2000} required minLength={10} placeholder="Explain exactly how the patient should do the exercise, in plain words." />
        </Field>

        <div className="type-choice" role="radiogroup" aria-label="Exercise type">
          {(['repetition', 'hold', 'duration'] as ExerciseType[]).map((t) => (
            <button key={t} type="button" role="radio" aria-checked={form.exerciseType === t} className={`type-option ${form.exerciseType === t ? 'is-selected' : ''}`} onClick={() => set('exerciseType', t)}>
              <strong>{typeLabel[t]}</strong>
              <small>{t === 'repetition' ? 'Count each rep' : t === 'hold' ? 'Count reps and time each hold' : 'Time each set'}</small>
            </button>
          ))}
        </div>

        <div className="form-grid form-grid-3">
          <Field label="Sets"><input className="input" type="number" min={1} max={20} value={form.sets} onChange={(e) => set('sets', e.target.value)} required /></Field>
          {form.exerciseType === 'duration' ? (
            <Field label="Seconds per set"><input className="input" type="number" min={1} max={3600} value={form.durationSeconds} onChange={(e) => set('durationSeconds', e.target.value)} required /></Field>
          ) : (
            <>
              {form.exerciseType === 'hold' && (
                <Field label="Hold seconds per rep"><input className="input" type="number" min={1} max={600} value={form.holdSeconds} onChange={(e) => set('holdSeconds', e.target.value)} required /></Field>
              )}
              {form.sides ? (
                <>
                  <Field label="Left side reps per set"><input className="input" type="number" min={1} max={100} value={form.leftReps} onChange={(e) => set('leftReps', e.target.value)} required /></Field>
                  <Field label="Right side reps per set"><input className="input" type="number" min={1} max={100} value={form.rightReps} onChange={(e) => set('rightReps', e.target.value)} required /></Field>
                </>
              ) : (
                <Field label="Reps per set"><input className="input" type="number" min={1} max={200} value={form.repsPerSet} onChange={(e) => set('repsPerSet', e.target.value)} required /></Field>
              )}
            </>
          )}
          <Field label="Rest seconds after each set"><input className="input" type="number" min={0} max={600} value={form.restSeconds} onChange={(e) => set('restSeconds', e.target.value)} required /></Field>
        </div>

        {form.exerciseType !== 'duration' && (
          <label className="check-row">
            <input type="checkbox" checked={form.sides} onChange={(e) => set('sides', e.target.checked)} />
            <span>Do each side separately (left and right reps)</span>
          </label>
        )}

        <Field label="Extra notes" hint="Optional. Shown after the instructions.">
          <textarea className="input textarea" rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} maxLength={1000} />
        </Field>

        <div className="video-upload-box">
          <div className="video-upload-head">
            <div className="compact-icon tone-lavender"><Film size={18} /></div>
            <div>
              <strong>Demonstration video</strong>
              <p className="field-hint">Private and streamed only to you and patients with this exercise in an active prescription. MP4, WebM, OGG or MOV up to 50 MB.</p>
            </div>
          </div>
          {exercise?.video && !file && (
            <p className="field-hint">Current video: <strong>{exercise.video.filename}</strong>. Choose a new file to replace it when you save.</p>
          )}
          <input ref={fileRef} type="file" accept="video/mp4,video/webm,video/ogg,video/quicktime,.mp4,.webm,.ogv,.ogg,.mov" disabled={busy} onChange={(e) => pickFile(e.target.files?.[0] ?? null)} />
          {file && <p className="field-hint"><Upload size={13} /> {file.name} · {(file.size / (1024 * 1024)).toFixed(1)} MB ready to upload</p>}
          {fileError && <p className="field-error">{fileError}</p>}
          {uploadPercent !== null && (
            <div className="upload-progress" role="status" aria-live="polite">
              <div className="upload-progress-label"><span>Uploading video…</span><strong>{uploadPercent}%</strong></div>
              <ProgressBar value={uploadPercent} tone="lavender" label="Video upload progress" />
              <p className="field-hint">Please keep this window open. Large videos can take a few minutes.</p>
            </div>
          )}
        </div>
      </form>
    </Modal>
  );
}

/** Add or replace an exercise video without leaving the routine editor. */
function InlineVideoUpload({ exercise, onUploaded }: { exercise: Exercise; onUploaded: () => Promise<void> | void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [percent, setPercent] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function upload(file: File | null) {
    setError(null);
    if (!file) return;
    const extensionTypes: Record<string, string> = {
      mp4: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', ogg: 'video/ogg', mov: 'video/quicktime',
    };
    const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
    const type = file.type || extensionTypes[extension] || '';
    const allowed = ['video/mp4', 'video/webm', 'video/ogg', 'video/quicktime'];
    if (!allowed.includes(type)) { setError('Use an MP4, WebM, OGG or MOV video.'); return; }
    if (file.size <= 0) { setError('This file is empty. Choose another video.'); return; }
    if (file.size > MAX_VIDEO_BYTES) { setError(`This video is ${(file.size / (1024 * 1024)).toFixed(1)} MB. Videos must be 50 MB or smaller.`); return; }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('video', file);
      setPercent(0);
      await uploadWithProgress<{ exercise: Exercise }>(`/physio/exercises/${exercise.id}/video`, fd, setPercent);
      await onUploaded();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
      setPercent(null);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <span className="inline-video">
      <input
        ref={inputRef}
        type="file"
        accept="video/mp4,video/webm,video/ogg,video/quicktime,.mp4,.webm,.ogv,.ogg,.mov"
        hidden
        disabled={busy}
        onChange={(e) => void upload(e.target.files?.[0] ?? null)}
      />
      <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => inputRef.current?.click()}>
        {busy ? `Uploading ${percent ?? 0}%` : exercise.video ? 'Replace video' : 'Add video'}
      </button>
      {percent !== null && <ProgressBar value={percent} tone="lavender" label="Video upload progress" />}
      {error && <span className="field-error">{error}</span>}
    </span>
  );
}

export function PhysioExercisesPage() {
  const lib = useApi<{ exercises: Exercise[] }>('/physio/exercises?archived=all');
  const [filter, setFilter] = useState<ListFilter>('active');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<{ exercise: Exercise | null } | null>(null);
  const [archiving, setArchiving] = useState<Exercise | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const all = lib.data?.exercises ?? [];
  const counts = useMemo(() => ({ active: all.filter((e) => !e.archived).length, archived: all.filter((e) => e.archived).length }), [all]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return all.filter((e) => {
      if (filter === 'active' && e.archived) return false;
      if (filter === 'archived' && !e.archived) return false;
      if (!q) return true;
      return `${e.title} ${e.description} ${e.bodyArea} ${e.instructions}`.toLowerCase().includes(q);
    });
  }, [all, filter, search]);

  async function setArchived(ex: Exercise, archived: boolean) {
    setActionError(null); setBusyId(ex.id);
    try {
      await api(`/physio/exercises/${ex.id}/archive`, { method: 'POST', body: { archived } });
      await lib.load();
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusyId(null);
      setArchiving(null);
    }
  }

  if (lib.error && !lib.data) return <div className="page"><ErrorBanner message={lib.error} onRetry={() => void lib.load()} /></div>;
  if (!lib.data) return <PageLoader />;

  return (
    <div className="page physio-page">
      <div className="page-heading with-actions">
        <div>
          <span className="eyebrow"><BookOpen size={14} /> Your private library</span>
          <h1>Exercise Library</h1>
          <p className="page-sub">Create exercises with exact instructions. Editing a library exercise never changes prescriptions that already exist — you choose when to refresh a snapshot.</p>
        </div>
        <button className="btn btn-primary" onClick={() => setEditing({ exercise: null })}><Plus size={17} /> New exercise</button>
      </div>

      <ErrorBanner message={actionError ?? lib.error} />
      {all.length > 0 && (
        <div className="toolbar">
          <FilterTabs value={filter} onChange={setFilter} counts={counts} />
          <div className="search-box">
            <Search size={16} />
            <input className="input search-input" placeholder="Search exercises" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search exercises" />
          </div>
        </div>
      )}

      {all.length === 0 ? (
        <EmptyState title="Your library is empty" text="Add your first exercise with clear instructions and, if you like, a private demonstration video." action={<button className="btn btn-primary" onClick={() => setEditing({ exercise: null })}><Plus size={16} /> New exercise</button>} />
      ) : filtered.length === 0 ? (
        <EmptyState title="No exercises match" text="Try a different filter or search word." action={<button className="btn btn-soft" onClick={() => { setFilter('all'); setSearch(''); }}>Show all</button>} />
      ) : (
        <div className="library-grid">
          {filtered.map((ex) => (
            <article key={ex.id} className={`card library-card ${ex.archived ? 'is-archived' : ''}`}>
              <div className="library-card-top">
                <div className="library-card-title">
                  <div className="compact-icon tone-lavender"><Dumbbell size={18} /></div>
                  <div>
                    <h3>{ex.title}</h3>
                    <div className="detail-tags">
                      <span className="tag tag-lavender">{typeLabel[ex.exerciseType]}</span>
                      {ex.bodyArea && <span className="tag">{ex.bodyArea}</span>}
                      {ex.video && <span className="tag tag-mint"><Video size={12} /> Video</span>}
                      {ex.archived && <span className="tag tag-peach">Archived</span>}
                    </div>
                  </div>
                </div>
              </div>
              {ex.description && <p className="library-desc">{ex.description}</p>}
              <p className="library-summary"><strong>{configSummary(ex)}</strong></p>
              <details className="ordered-instructions">
                <summary>View instructions</summary>
                <p>{ex.instructions}</p>
                {ex.notes && <p className="muted">Note: {ex.notes}</p>}
              </details>
              <div className="library-foot">
                {(ex.playlistCount != null || ex.prescriptionCount != null) && (
                  <span className="muted small">{ex.playlistCount ?? 0} playlist{(ex.playlistCount ?? 0) === 1 ? '' : 's'} · {ex.prescriptionCount ?? 0} prescription{(ex.prescriptionCount ?? 0) === 1 ? '' : 's'}</span>
                )}
                <div className="library-actions">
                  <button className="btn btn-ghost btn-sm" onClick={() => setEditing({ exercise: ex })}>Edit</button>
                  {ex.archived ? (
                    <button className="btn btn-soft btn-sm" disabled={busyId === ex.id} onClick={() => void setArchived(ex, false)}>Restore</button>
                  ) : (
                    <button className="btn btn-ghost btn-sm" disabled={busyId === ex.id} onClick={() => setArchiving(ex)}>Archive</button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {editing && (
        <ExerciseEditor
          key={editing.exercise?.id ?? 'new'}
          exercise={editing.exercise}
          onClose={() => setEditing(null)}
          onSaved={() => lib.load()}
        />
      )}
      {archiving && (
        <ConfirmDialog
          title={`Archive “${archiving.title}”?`}
          message="Archived exercises stay in existing prescriptions and playlists, but they cannot be added to new ones until restored."
          confirmLabel="Archive exercise"
          onConfirm={() => void setArchived(archiving, true)}
          onCancel={() => setArchiving(null)}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Playlists                                                                  */
/* -------------------------------------------------------------------------- */

export function PhysioPlaylistsPage() {
  const pl = useApi<{ playlists: PhysioPlaylistSummary[] }>('/physio/playlists?archived=all');
  const [filter, setFilter] = useState<ListFilter>('active');
  const [archiving, setArchiving] = useState<PhysioPlaylistSummary | null>(null);
  const [deleting, setDeleting] = useState<PhysioPlaylistSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const all = pl.data?.playlists ?? [];
  const counts = useMemo(() => ({ active: all.filter((p) => !p.archived).length, archived: all.filter((p) => p.archived).length }), [all]);
  const filtered = all.filter((p) => (filter === 'active' ? !p.archived : filter === 'archived' ? p.archived : true));

  async function setArchived(p: PhysioPlaylistSummary, archived: boolean) {
    setError(null); setBusy(true);
    try {
      await api(`/physio/playlists/${p.id}`, { method: 'PATCH', body: { archived } });
      await pl.load();
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); setArchiving(null); }
  }

  async function remove(p: PhysioPlaylistSummary) {
    setError(null); setBusy(true);
    try {
      await api(`/physio/playlists/${p.id}`, { method: 'DELETE' });
      await pl.load();
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); setDeleting(null); }
  }

  if (pl.error && !pl.data) return <div className="page"><ErrorBanner message={pl.error} onRetry={() => void pl.load()} /></div>;
  if (!pl.data) return <PageLoader />;

  return (
    <div className="page physio-page">
      <div className="page-heading with-actions">
        <div>
          <span className="eyebrow"><ListMusic size={14} /> Routine templates</span>
          <h1>Playlists</h1>
          <p className="page-sub">Group exercises into reusable routines. Use a playlist as a starting point for a prescription; prescriptions keep their own snapshot.</p>
        </div>
        <Link to="/physio/playlists/new" className="btn btn-primary"><Plus size={17} /> New playlist</Link>
      </div>

      <ErrorBanner message={error} />
      {all.length > 0 && <div className="toolbar"><FilterTabs value={filter} onChange={setFilter} counts={counts} /></div>}

      {all.length === 0 ? (
        <EmptyState title="No playlists yet" text="Build a playlist to plan a routine once and reuse it with different patients." action={<Link to="/physio/playlists/new" className="btn btn-primary"><Plus size={16} /> New playlist</Link>} />
      ) : filtered.length === 0 ? (
        <EmptyState title="Nothing here" text="Try another filter tab to see your playlists." action={<button className="btn btn-soft" onClick={() => setFilter('all')}>Show all</button>} />
      ) : (
        <div className="playlist-admin-grid">
          {filtered.map((p) => (
            <article key={p.id} className={`card playlist-admin-card ${p.archived ? 'is-archived' : ''}`}>
              <div className="library-card-title">
                <div className="compact-icon tone-mint"><ListMusic size={18} /></div>
                <div>
                  <h3>{p.name}</h3>
                  <div className="detail-tags">
                    <span className="tag tag-lavender">{p.exerciseCount} exercise{p.exerciseCount === 1 ? '' : 's'}</span>
                    {p.estimatedMinutes && <span className="tag">about {p.estimatedMinutes} min</span>}
                    {p.archived && <span className="tag tag-peach">Archived</span>}
                  </div>
                </div>
              </div>
              {p.description && <p className="library-desc">{p.description}</p>}
              {p.exercises.length > 0 ? (
                <ol className="playlist-preview">
                  {p.exercises.map((ex, i) => (
                    <li key={ex.id} className={ex.archived ? 'is-archived-text' : ''}>
                      <span>{String(i + 1).padStart(2, '0')}</span>
                      {ex.title}{ex.archived ? ' (archived)' : ''}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="muted small">No exercises added yet.</p>
              )}
              <div className="library-foot">
                <span className="muted small">Updated {formatRelative(p.updatedAt)}</span>
                <div className="library-actions">
                  <Link to={`/physio/playlists/${p.id}`} className="btn btn-soft btn-sm">Edit</Link>
                  {p.archived ? (
                    <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void setArchived(p, false)}>Restore</button>
                  ) : (
                    <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setArchiving(p)}>Archive</button>
                  )}
                  <button className="icon-btn" aria-label={`Delete ${p.name}`} title="Delete playlist" disabled={busy} onClick={() => setDeleting(p)}><Trash2 size={15} /></button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {archiving && (
        <ConfirmDialog title={`Archive “${archiving.name}”?`} message="Existing prescriptions that used this playlist are not changed. You can restore the playlist later." confirmLabel="Archive playlist" busy={busy} onConfirm={() => void setArchived(archiving, true)} onCancel={() => setArchiving(null)} />
      )}
      {deleting && (
        <ConfirmDialog title={`Delete “${deleting.name}”?`} message="This removes the playlist template. Prescriptions created from it keep their own snapshot. Playlists used by a prescription must be archived instead." confirmLabel="Delete playlist" danger busy={busy} onConfirm={() => void remove(deleting)} onCancel={() => setDeleting(null)} />
      )}
    </div>
  );
}

export function PhysioPlaylistEditorPage() {
  const { id } = useParams();
  const isNew = !id;
  const navigate = useNavigate();
  const lib = useApi<{ exercises: Exercise[] }>('/physio/exercises?archived=false');
  const detail = useApi<{ playlist: PhysioPlaylistDetail }>(id ? `/physio/playlists/${id}` : null);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [minutes, setMinutes] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [archived, setArchived] = useState(false);
  const [initialized, setInitialized] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [picker, setPicker] = useState('');
  const [creatingExercise, setCreatingExercise] = useState(false);

  useEffect(() => {
    if (isNew) { setInitialized(true); return; }
    const p = detail.data?.playlist;
    if (p && !initialized) {
      setName(p.name);
      setDescription(p.description);
      setMinutes(p.estimatedMinutes == null ? '' : String(p.estimatedMinutes));
      setSelected(p.items.map((e) => e.id));
      setArchived(p.archived);
      setInitialized(true);
    }
  }, [detail.data, initialized, isNew]);

  const allExercises = lib.data?.exercises ?? [];
  const exerciseMap = useMemo(() => new Map(allExercises.map((e) => [e.id, e])), [allExercises]);
  const available = allExercises.filter((e) => !selected.includes(e.id));

  function addExercise() {
    if (!picker) return;
    if (selected.length >= MAX_EXERCISES_PER_ROUTINE) { setError(`A playlist can hold up to ${MAX_EXERCISES_PER_ROUTINE} exercises.`); return; }
    setSelected((prev) => [...prev, picker]);
    setPicker('');
    setError(null);
  }
  function removeExercise(exId: string) { setSelected((prev) => prev.filter((x) => x !== exId)); }
  function move(exId: string, dir: -1 | 1) {
    setSelected((prev) => {
      const i = prev.indexOf(exId);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setSuccess(null);
    try {
      const body = { name: name.trim(), description: description.trim(), estimatedMinutes: numOrNull(minutes), exerciseIds: selected };
      if (isNew) {
        const res = await api<{ playlist: PhysioPlaylistDetail }>('/physio/playlists', { method: 'POST', body });
        navigate(`/physio/playlists/${res.playlist.id}`, { replace: true });
      } else {
        const res = await api<{ playlist: PhysioPlaylistDetail }>(`/physio/playlists/${id}`, { method: 'PATCH', body });
        await detail.load();
        setName(res.playlist.name); setDescription(res.playlist.description);
        setMinutes(res.playlist.estimatedMinutes == null ? '' : String(res.playlist.estimatedMinutes));
        setSelected(res.playlist.items.map((x) => x.id)); setArchived(res.playlist.archived);
        setSuccess('Playlist saved. Existing prescriptions are not changed.');
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function archiveToggle(nextArchived: boolean) {
    if (isNew) return;
    setBusy(true); setError(null); setSuccess(null);
    try {
      await api(`/physio/playlists/${id}`, { method: 'PATCH', body: { archived: nextArchived } });
      setArchived(nextArchived);
      await detail.load();
      setSuccess(nextArchived ? 'Playlist archived.' : 'Playlist restored.');
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  }

  async function removePlaylist() {
    if (isNew) return;
    setBusy(true); setError(null);
    try {
      await api(`/physio/playlists/${id}`, { method: 'DELETE' });
      navigate('/physio/playlists', { replace: true });
    } catch (err) { setError(errorMessage(err)); setBusy(false); setConfirmDelete(false); }
  }

  if (!isNew && detail.error && !detail.data) return <div className="page"><ErrorBanner message={detail.error} onRetry={() => void detail.load()} /><Link to="/physio/playlists" className="text-link">Back to playlists</Link></div>;
  if ((!isNew && !detail.data) || !lib.data || !initialized) return <PageLoader />;

  // Show archived exercises that are already in this playlist so they can be removed.
  const selectedItems = selected.map((exId) => exerciseMap.get(exId) ?? detail.data?.playlist.items.find((x) => x.id === exId)).filter(Boolean) as Exercise[];

  return (
    <div className="page physio-page">
      <Link to="/physio/playlists" className="back-link"><ArrowLeft size={16} /> All playlists</Link>
      <div className="page-heading with-actions">
        <div>
          <span className="eyebrow"><ListMusic size={14} /> {isNew ? 'New template' : 'Playlist editor'}</span>
          <h1>{isNew ? 'Build a playlist' : name || 'Playlist'}</h1>
          <p className="page-sub">Order exercises exactly as the patient will follow them. Saving a playlist does not change prescriptions already assigned.</p>
        </div>
        {!isNew && (
          <div className="heading-actions">
            {archived ? (
              <button className="btn btn-soft btn-sm" disabled={busy} onClick={() => void archiveToggle(false)}>Restore</button>
            ) : (
              <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void archiveToggle(true)}>Archive</button>
            )}
            <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setConfirmDelete(true)}><Trash2 size={15} /> Delete</button>
          </div>
        )}
      </div>

      <ErrorBanner message={error} />
      <SuccessBanner message={success} />
      {archived && <div className="banner banner-info">This playlist is archived. You can still view it, or restore it to use it in new prescriptions.</div>}

      <form className="playlist-editor" onSubmit={save}>
        <section className="card profile-card">
          <div className="card-head"><div><h3>Playlist details</h3><p>Shown to the patient as the routine title and intro.</p></div></div>
          <div className="form-stack">
            <div className="form-grid">
              <Field label="Playlist name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required minLength={2} placeholder="e.g. Morning knee routine" /></Field>
              <Field label="Estimated minutes" hint="Optional. Leave empty to estimate from exercises."><input className="input" type="number" min={1} max={600} value={minutes} onChange={(e) => setMinutes(e.target.value)} /></Field>
            </div>
            <Field label="Description for the patient"><textarea className="input textarea" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={600} /></Field>
          </div>
        </section>

        <section className="card profile-card">
          <div className="card-head">
            <div><h3>Exercises in order</h3><p>{selected.length} of {MAX_EXERCISES_PER_ROUTINE} added</p></div>
          </div>
          <div className="add-row">
            <select className="input" value={picker} onChange={(e) => setPicker(e.target.value)} aria-label="Choose an exercise to add">
              <option value="">Choose an exercise from your library…</option>
              {available.map((ex) => (
                <option key={ex.id} value={ex.id}>{ex.title} · {typeLabel[ex.exerciseType]} · {configSummary(ex)} · {ex.video ? 'with video' : 'no video'}</option>
              ))}
            </select>
            <button type="button" className="btn btn-soft" onClick={addExercise} disabled={!picker}><Plus size={16} /> Add</button>
            <button type="button" className="btn btn-ghost" onClick={() => setCreatingExercise(true)} disabled={selected.length >= MAX_EXERCISES_PER_ROUTINE}>
              <Plus size={16} /> New exercise
            </button>
          </div>
          <p className="field-hint">Create a new exercise here, with its video. It is saved to your library and added to this playlist.</p>
          {available.length === 0 && allExercises.length === 0 && (
            <p className="field-hint">Your library is empty. Use “New exercise” above, or <Link to="/physio/exercises" className="text-link">open the exercise library</Link>.</p>
          )}
          {selectedItems.length === 0 ? (
            <EmptyState title="No exercises yet" text="Add exercises from your library above and arrange them in the order the patient should follow." />
          ) : (
            <ol className="playlist-order-list">
              {selectedItems.map((ex, index) => (
                <li key={ex.id} className={`playlist-order-item ${ex.archived ? 'is-archived' : ''}`}>
                  <span className="ordered-num">{String(index + 1).padStart(2, '0')}</span>
                  <div className="ordered-main">
                    <div className="ordered-title-row">
                      <h4>{ex.title}</h4>
                      <span className="tag tag-lavender">{typeLabel[ex.exerciseType]}</span>
                      {ex.video && <span className="tag"><Video size={12} /> Video</span>}
                      {ex.archived && <span className="tag tag-peach">Archived</span>}
                    </div>
                    <div className="ordered-meta">
                      <strong>{configSummary(ex)}</strong>
                      {!ex.archived && <InlineVideoUpload exercise={ex} onUploaded={() => lib.load()} />}
                    </div>
                  </div>
                  <div className="order-actions">
                    <button type="button" className="icon-btn" aria-label={`Move ${ex.title} up`} disabled={index === 0} onClick={() => move(ex.id, -1)}><ArrowUp size={15} /></button>
                    <button type="button" className="icon-btn" aria-label={`Move ${ex.title} down`} disabled={index === selectedItems.length - 1} onClick={() => move(ex.id, 1)}><ArrowDown size={15} /></button>
                    <button type="button" className="icon-btn" aria-label={`Remove ${ex.title}`} onClick={() => removeExercise(ex.id)}><Trash2 size={15} /></button>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>

        <div className="sticky-actions">
          <button type="button" className="btn btn-ghost" onClick={() => navigate('/physio/playlists')} disabled={busy}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : isNew ? 'Create playlist' : 'Save playlist'}</button>
        </div>
      </form>

      {confirmDelete && (
        <ConfirmDialog title="Delete this playlist?" message="This removes the template permanently. Prescriptions created from it are not changed." confirmLabel="Delete playlist" danger busy={busy} onConfirm={() => void removePlaylist()} onCancel={() => setConfirmDelete(false)} />
      )}
      {creatingExercise && (
        <ExerciseEditor
          exercise={null}
          onClose={() => setCreatingExercise(false)}
          onSaved={async (saved) => {
            await lib.load();
            if (saved) setSelected((prev) => (prev.includes(saved.id) ? prev : [...prev, saved.id]));
            setCreatingExercise(false);
          }}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Prescriptions                                                              */
/* -------------------------------------------------------------------------- */

export function PhysioPrescriptionsPage() {
  const [filter, setFilter] = useState<ListFilter>('active');
  const rx = useApi<{ prescriptions: PhysioPrescriptionSummary[] }>(`/physio/prescriptions${filter === 'all' ? '' : `?status=${filter}`}`);
  const [archiving, setArchiving] = useState<PhysioPrescriptionSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function setArchived(p: PhysioPrescriptionSummary, archived: boolean) {
    setError(null); setBusy(true);
    try {
      await api(`/physio/prescriptions/${p.id}/archive`, { method: 'POST', body: { archived } });
      await rx.load();
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); setArchiving(null); }
  }

  const list = rx.data?.prescriptions ?? [];

  return (
    <div className="page physio-page">
      <div className="page-heading with-actions">
        <div>
          <span className="eyebrow"><ClipboardList size={14} /> Assigned routines</span>
          <h1>Prescriptions</h1>
          <p className="page-sub">Each prescription is a snapshot of the exercises, wording and video at the time you assigned it. Editing the library later does not change it unless you choose to update the snapshot.</p>
        </div>
        <Link to="/physio/prescriptions/new" className="btn btn-primary"><Plus size={17} /> New prescription</Link>
      </div>

      <ErrorBanner message={error ?? rx.error} />
      <div className="toolbar">
        <FilterTabs value={filter} onChange={setFilter} counts={{ active: 0, archived: 0 }} />
      </div>

      {rx.error && !rx.data ? (
        <ErrorBanner message={rx.error} onRetry={() => void rx.load()} />
      ) : rx.loading && !rx.data ? (
        <PageLoader />
      ) : list.length === 0 ? (
        <EmptyState title={filter === 'archived' ? 'No archived prescriptions' : 'No prescriptions yet'} text="Assign exercises to a connected patient with exact sets, reps, holds, rest times and instructions." action={<Link to="/physio/prescriptions/new" className="btn btn-primary"><Plus size={16} /> New prescription</Link>} />
      ) : (
        <div className="playlist-admin-grid">
          {list.map((p) => (
            <article key={p.id} className={`card playlist-admin-card ${p.status === 'archived' ? 'is-archived' : ''}`}>
              <div className="library-card-title">
                <div className="compact-icon tone-peach"><ClipboardList size={18} /></div>
                <div>
                  <h3>{p.title}</h3>
                  <div className="detail-tags">
                    <span className="tag tag-lavender">For {p.patientName}</span>
                    <span className="tag">{p.exerciseCount} exercise{p.exerciseCount === 1 ? '' : 's'}</span>
                    <span className="tag">about {p.estimatedMinutes} min</span>
                    {p.status === 'archived' && <span className="tag tag-peach">Archived</span>}
                  </div>
                </div>
              </div>
              {p.notes && <p className="library-desc">{p.notes}</p>}
              <div className="mini-stats">
                <span><strong>{p.finishedSessions}</strong> completed session{p.finishedSessions === 1 ? '' : 's'}</span>
                <span>Last session: <strong>{formatRelative(p.lastCompletedAt)}</strong></span>
                <span>Assigned <strong>{formatDateShort(p.assignedAt)}</strong></span>
              </div>
              <div className="library-foot">
                <Link to={`/physio/patients/${p.patientId}`} className="text-link small">Open patient</Link>
                <div className="library-actions">
                  <Link to={`/physio/prescriptions/${p.id}`} className="btn btn-soft btn-sm">Open</Link>
                  {p.status === 'archived' ? (
                    <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void setArchived(p, false)}>Restore</button>
                  ) : (
                    <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setArchiving(p)}>Archive</button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {archiving && (
        <ConfirmDialog title={`Archive “${archiving.title}”?`} message={`${archiving.patientName} will no longer see this routine in My Playlist. Past sessions stay in their reports.`} confirmLabel="Archive prescription" busy={busy} onConfirm={() => void setArchived(archiving, true)} onCancel={() => setArchiving(null)} />
      )}
    </div>
  );
}

/* ----------------------------- Prescription items -------------------------- */

interface DraftItem {
  key: string;
  id?: string;
  exerciseId: string;
  exerciseType: ExerciseType;
  sets: string;
  repsPerSet: string;
  sides: boolean;
  leftReps: string;
  rightReps: string;
  holdSeconds: string;
  restSeconds: string;
  durationSeconds: string;
  notes: string;
  refreshFromLibrary?: boolean;
  original?: PrescriptionItem;
}

let draftSeq = 0;
const nextDraftKey = () => `draft-${++draftSeq}`;

function draftFromExercise(e: Exercise): DraftItem {
  return {
    key: nextDraftKey(), exerciseId: e.id, exerciseType: e.exerciseType, sets: String(e.sets),
    repsPerSet: s(e.repsPerSet), sides: e.sides, leftReps: s(e.leftReps), rightReps: s(e.rightReps),
    holdSeconds: s(e.holdSeconds), restSeconds: String(e.restSeconds), durationSeconds: s(e.durationSeconds),
    notes: e.notes,
  };
}

function draftFromPrescriptionItem(it: PrescriptionItem): DraftItem {
  return {
    key: nextDraftKey(), id: it.id, exerciseId: it.exerciseId, exerciseType: it.exerciseType, sets: String(it.sets),
    repsPerSet: s(it.repsPerSet), sides: it.sides, leftReps: s(it.leftReps), rightReps: s(it.rightReps),
    holdSeconds: s(it.holdSeconds), restSeconds: String(it.restSeconds), durationSeconds: s(it.durationSeconds),
    notes: it.notes, original: it,
  };
}

function payloadItem(d: DraftItem) {
  const sides = d.sides && d.exerciseType !== 'duration';
  return {
    ...(d.id ? { id: d.id } : {}),
    exerciseId: d.exerciseId,
    sets: numOr(d.sets, 1),
    repsPerSet: d.exerciseType === 'duration' || sides ? null : numOrNull(d.repsPerSet),
    sides,
    leftReps: sides ? numOrNull(d.leftReps) : null,
    rightReps: sides ? numOrNull(d.rightReps) : null,
    holdSeconds: d.exerciseType === 'hold' ? numOrNull(d.holdSeconds) : null,
    restSeconds: numOr(d.restSeconds, 0),
    durationSeconds: d.exerciseType === 'duration' ? numOrNull(d.durationSeconds) : null,
    notes: d.notes.trim(),
    ...(d.refreshFromLibrary ? { refreshFromLibrary: true } : {}),
  };
}

function DraftItemEditor({
  draft, index, exercises, onChange, onRemove, onToggleRefresh, disabled, onVideoChanged,
}: {
  draft: DraftItem;
  index: number;
  exercises: Exercise[];
  onChange: (next: DraftItem) => void;
  onRemove: () => void;
  onToggleRefresh: (on: boolean) => void;
  disabled: boolean;
  onVideoChanged?: () => Promise<void> | void;
}) {
  const live = exercises.find((e) => e.id === draft.exerciseId);
  const original = draft.original;
  const libraryDiffers = original && live && (
    live.title !== original.name || live.exerciseType !== original.exerciseType || live.instructions !== original.instructions ||
    live.description !== original.description || live.currentVideoId !== original.videoId
  );
  const name = draft.refreshFromLibrary && live ? live.title : original?.name ?? live?.title ?? 'Exercise';
  const set = <K extends keyof DraftItem>(key: K, value: DraftItem[K]) => onChange({ ...draft, [key]: value });

  return (
    <li className="draft-item">
      <div className="draft-item-head">
        <div className="ordered-title-row">
          <span className="ordered-num">{String(index + 1).padStart(2, '0')}</span>
          <h4>{name}</h4>
          <span className="tag tag-lavender">{typeLabel[draft.exerciseType]}</span>
          {draft.refreshFromLibrary && <span className="tag tag-mint"><RefreshCw size={12} /> Refreshing from library</span>}
          {original && !draft.refreshFromLibrary && <span className="tag">Saved snapshot</span>}
        </div>
        <div className="order-actions">
          {original && !disabled && (
            <label className="check-inline" title="Copy the current library title, description, instructions, video and type into this prescription item">
              <input type="checkbox" checked={Boolean(draft.refreshFromLibrary)} onChange={(e) => onToggleRefresh(e.target.checked)} />
              <span>Use current library version</span>
            </label>
          )}
          {!disabled && <button type="button" className="icon-btn" aria-label={`Remove ${name}`} title="Remove from prescription" onClick={onRemove}><Trash2 size={15} /></button>}
        </div>
      </div>
      {libraryDiffers && !draft.refreshFromLibrary && (
        <p className="snapshot-hint"><RefreshCw size={13} /> The library version of this exercise has changed. This prescription keeps the saved wording and video unless you tick “Use current library version”.</p>
      )}
      {draft.refreshFromLibrary && live && (
        <p className="snapshot-hint"><RefreshCw size={13} /> Title, description, instructions, video and type will refresh when you save. Check the values below and adjust if needed.</p>
      )}
      {live && !disabled && (
        <div className="draft-video-row">
          <span className="muted small">
            {live.video ? <>Demonstration video: <strong>{live.video.filename}</strong></> : 'This exercise has no demonstration video yet.'}
          </span>
          <InlineVideoUpload exercise={live} onUploaded={() => onVideoChanged?.()} />
        </div>
      )}
      <div className="draft-grid">
        <Field label="Sets"><input className="input" type="number" min={1} max={20} value={draft.sets} onChange={(e) => set('sets', e.target.value)} disabled={disabled} required /></Field>
        {draft.exerciseType === 'duration' ? (
          <Field label="Seconds per set"><input className="input" type="number" min={1} max={3600} value={draft.durationSeconds} onChange={(e) => set('durationSeconds', e.target.value)} disabled={disabled} required /></Field>
        ) : (
          <>
            {draft.exerciseType === 'hold' && (
              <Field label="Hold seconds"><input className="input" type="number" min={1} max={600} value={draft.holdSeconds} onChange={(e) => set('holdSeconds', e.target.value)} disabled={disabled} required /></Field>
            )}
            {draft.sides ? (
              <>
                <Field label="Left reps / set"><input className="input" type="number" min={1} max={100} value={draft.leftReps} onChange={(e) => set('leftReps', e.target.value)} disabled={disabled} required /></Field>
                <Field label="Right reps / set"><input className="input" type="number" min={1} max={100} value={draft.rightReps} onChange={(e) => set('rightReps', e.target.value)} disabled={disabled} required /></Field>
              </>
            ) : (
              <Field label="Reps per set"><input className="input" type="number" min={1} max={200} value={draft.repsPerSet} onChange={(e) => set('repsPerSet', e.target.value)} disabled={disabled} required /></Field>
            )}
          </>
        )}
        <Field label="Rest seconds"><input className="input" type="number" min={0} max={600} value={draft.restSeconds} onChange={(e) => set('restSeconds', e.target.value)} disabled={disabled} required /></Field>
      </div>
      {draft.exerciseType !== 'duration' && (
        <label className="check-row">
          <input type="checkbox" checked={draft.sides} disabled={disabled} onChange={(e) => set('sides', e.target.checked)} />
          <span>Do each side separately</span>
        </label>
      )}
      <Field label="Prescription note for this exercise" hint="Optional. Extra guidance just for this patient; does not change the library.">
        <input className="input" value={draft.notes} onChange={(e) => set('notes', e.target.value)} maxLength={1000} disabled={disabled} placeholder="e.g. Use a pillow under the knee" />
      </Field>
    </li>
  );
}

function PrescriptionItemsCard({
  items, setItems, exercises, allowRefresh, disabled, onError, onExercisesChanged,
}: {
  items: DraftItem[];
  setItems: (next: DraftItem[]) => void;
  exercises: Exercise[];
  allowRefresh: boolean;
  disabled: boolean;
  onError: (msg: string | null) => void;
  onExercisesChanged?: () => Promise<void> | void;
}) {
  const [picker, setPicker] = useState('');
  const [creatingExercise, setCreatingExercise] = useState(false);
  const used = new Set(items.map((i) => i.exerciseId));
  const available = exercises.filter((e) => !used.has(e.id) && !e.archived);

  function add() {
    const ex = exercises.find((e) => e.id === picker);
    if (!ex) return;
    if (items.length >= MAX_EXERCISES_PER_ROUTINE) { onError(`A prescription can hold up to ${MAX_EXERCISES_PER_ROUTINE} exercises.`); return; }
    setItems([...items, draftFromExercise(ex)]);
    setPicker('');
    onError(null);
  }

  function update(key: string, next: DraftItem) {
    setItems(items.map((d) => (d.key === key ? next : d)));
  }

  function toggleRefresh(draft: DraftItem, on: boolean) {
    if (!allowRefresh) return;
    if (on) {
      const ex = exercises.find((e) => e.id === draft.exerciseId);
      if (!ex) { onError('This exercise is no longer in your library.'); return; }
      const fresh = draftFromExercise(ex);
      setItems(items.map((d) => (d.key === draft.key ? { ...fresh, key: d.key, id: d.id, original: d.original, refreshFromLibrary: true } : d)));
    } else if (draft.original) {
      const restored = draftFromPrescriptionItem(draft.original);
      setItems(items.map((d) => (d.key === draft.key ? { ...restored, key: d.key } : d)));
    } else {
      setItems(items.map((d) => (d.key === draft.key ? { ...d, refreshFromLibrary: false } : d)));
    }
  }

  function move(key: string, dir: -1 | 1) {
    const i = items.findIndex((d) => d.key === key);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= items.length) return;
    const next = [...items];
    [next[i], next[j]] = [next[j], next[i]];
    setItems(next);
  }

  return (
    <section className="card profile-card">
      <div className="card-head">
        <div><h3>Exercises &amp; exact values</h3><p>{items.length} of {MAX_EXERCISES_PER_ROUTINE} added. Values come from you or from the library defaults — PhysioPal never invents them.</p></div>
      </div>
      {!disabled && (
        <div className="add-row">
          <select className="input" value={picker} onChange={(e) => setPicker(e.target.value)} aria-label="Choose an exercise to add">
            <option value="">Choose an exercise from your library…</option>
            {available.map((ex) => (
              <option key={ex.id} value={ex.id}>{ex.title} · {typeLabel[ex.exerciseType]} · {configSummary(ex)} · {ex.video ? 'with video' : 'no video'}</option>
            ))}
          </select>
          <button type="button" className="btn btn-soft" onClick={add} disabled={!picker}><Plus size={16} /> Add exercise</button>
          <button type="button" className="btn btn-ghost" onClick={() => setCreatingExercise(true)} disabled={items.length >= MAX_EXERCISES_PER_ROUTINE}>
            <Plus size={16} /> New exercise
          </button>
        </div>
      )}
      {!disabled && (
        <p className="field-hint">Create a new exercise here, with its video. It is saved to your library and added to this routine.</p>
      )}
      {available.length === 0 && exercises.length === 0 && (
        <p className="field-hint">Your library is empty. Use “New exercise” above, or <Link to="/physio/exercises" className="text-link">open the exercise library</Link>.</p>
      )}
      {items.length === 0 ? (
        <EmptyState title="No exercises added" text="Choose exercises from your library. Each one starts with your saved default sets, reps, holds and rest times, which you can adjust for this patient." />
      ) : (
        <ol className="draft-list">
          {items.map((draft, index) => (
            <DraftItemEditor
              key={draft.key}
              draft={draft}
              index={index}
              exercises={exercises}
              disabled={disabled}
              onChange={(next) => update(draft.key, next)}
              onRemove={() => setItems(items.filter((d) => d.key !== draft.key))}
              onToggleRefresh={(on) => toggleRefresh(draft, on)}
              onVideoChanged={onExercisesChanged}
            />
          ))}
        </ol>
      )}
      {items.length > 1 && !disabled && (
        <p className="field-hint">Order controls: use the small buttons to rearrange items.
          <span className="order-inline">
            {items.map((d, i) => (
              <span key={d.key} className="order-inline-item">
                <button type="button" className="icon-btn" aria-label="Move up" disabled={i === 0} onClick={() => move(d.key, -1)}><ArrowUp size={13} /></button>
                <button type="button" className="icon-btn" aria-label="Move down" disabled={i === items.length - 1} onClick={() => move(d.key, 1)}><ArrowDown size={13} /></button>
              </span>
            ))}
          </span>
        </p>
      )}
      {creatingExercise && !disabled && (
        <ExerciseEditor
          exercise={null}
          onClose={() => setCreatingExercise(false)}
          onSaved={async (saved) => {
            await onExercisesChanged?.();
            if (saved) setItems([...items, draftFromExercise(saved)]);
            setCreatingExercise(false);
            onError(null);
          }}
        />
      )}
    </section>
  );
}

/* ----------------------------- New prescription ---------------------------- */

export function PhysioPrescriptionEditorPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const patients = useApi<{ patients: PhysioPatientSummary[] }>('/physio/patients');
  const lib = useApi<{ exercises: Exercise[] }>('/physio/exercises?archived=false');
  const initialPatient = params.get('patientId') ?? '';
  const initialPlaylist = params.get('playlistId') ?? '';
  const template = useApi<{ playlist: PhysioPlaylistDetail }>(initialPlaylist ? `/physio/playlists/${initialPlaylist}` : null);

  const [patientId, setPatientId] = useState(initialPatient);
  const [playlistId, setPlaylistId] = useState(initialPlaylist);
  const [playlistName, setPlaylistName] = useState('');
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<DraftItem[]>([]);
  const [appliedTemplate, setAppliedTemplate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const p = template.data?.playlist;
    if (p && !appliedTemplate) {
      setTitle(p.name);
      setNotes(p.description);
      setPlaylistName(p.name);
      setItems(p.items.filter((e) => !e.archived).map(draftFromExercise));
      setAppliedTemplate(true);
    }
  }, [template.data, appliedTemplate]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!patientId) { setError('Choose the patient who will receive this routine.'); return; }
    if (items.length === 0) { setError('Add at least one exercise.'); return; }
    setBusy(true);
    try {
      const res = await api<{ prescription: PhysioPrescriptionDetail }>('/physio/prescriptions', {
        method: 'POST',
        body: {
          patientId,
          playlistId: playlistId || null,
          title: title.trim(),
          notes: notes.trim(),
          items: items.map(payloadItem),
        },
      });
      navigate(`/physio/prescriptions/${res.prescription.id}`, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (patients.error && !patients.data) return <div className="page"><ErrorBanner message={patients.error} onRetry={() => void patients.load()} /></div>;
  if (!patients.data || !lib.data) return <PageLoader />;
  if (initialPlaylist && !template.data && template.loading) return <PageLoader />;

  return (
    <div className="page physio-page">
      <Link to="/physio/prescriptions" className="back-link"><ArrowLeft size={16} /> All prescriptions</Link>
      <div className="page-heading">
        <span className="eyebrow"><ClipboardList size={14} /> New prescription</span>
        <h1>Assign a routine</h1>
        <p className="page-sub">This creates a private snapshot for one patient. Later edits to your library will not change it unless you update the prescription.</p>
      </div>

      <ErrorBanner message={error} />
      {playlistName && <div className="banner banner-info"><Check size={15} /> Started from the playlist “{playlistName}”. Adjust any value below for this patient.</div>}

      <form className="playlist-editor" onSubmit={submit}>
        <section className="card profile-card">
          <div className="card-head"><div><h3>Who and what</h3><p>The patient sees this title and note in My Playlist.</p></div></div>
          <div className="form-stack">
            <div className="form-grid">
              <Field label="Patient">
                <select className="input" value={patientId} onChange={(e) => { setPatientId(e.target.value); setPlaylistId(''); setPlaylistName(''); }} required>
                  <option value="">Choose a connected patient…</option>
                  {patients.data.patients.map((p) => <option key={p.id} value={p.id}>{p.name}{p.email ? ` · ${p.email}` : ''}</option>)}
                </select>
              </Field>
              <Field label="Routine title"><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} minLength={2} required placeholder="e.g. Week 1 knee routine" /></Field>
            </div>
            {patients.data.patients.length === 0 && (
              <p className="field-hint">You have no connected patients yet. <Link to="/physio/patients" className="text-link">Invite a patient first</Link>.</p>
            )}
            <Field label="Note for the patient" hint="Optional. Reassuring context, not medical instructions that replace the exercise wording.">
              <textarea className="input textarea" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
            </Field>
          </div>
        </section>

        <PrescriptionItemsCard items={items} setItems={setItems} exercises={lib.data.exercises} allowRefresh={false} disabled={false} onError={setError} onExercisesChanged={() => lib.load()} />

        <div className="sticky-actions">
          <button type="button" className="btn btn-ghost" onClick={() => navigate('/physio/prescriptions')} disabled={busy}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Assigning…' : 'Assign prescription'}</button>
        </div>
      </form>
    </div>
  );
}

/* -------------------------- Existing prescription -------------------------- */

export function PhysioPrescriptionDetailPage() {
  const { id } = useParams();
  const rx = useApi<{ prescription: PhysioPrescriptionDetail }>(id ? `/physio/prescriptions/${id}` : null);
  const lib = useApi<{ exercises: Exercise[] }>('/physio/exercises?archived=all');

  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<DraftItem[]>([]);
  const [initialized, setInitialized] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const initForRef = useRef<string | null>(null);

  const detail = rx.data?.prescription;

  useEffect(() => {
    if (!detail) return;
    if (initForRef.current !== detail.id) {
      initForRef.current = detail.id;
      setTitle(detail.title);
      setNotes(detail.notes);
      setItems(detail.items.map(draftFromPrescriptionItem));
      setDirty(false);
      setInitialized(true);
    }
  }, [detail]);

  const archived = detail?.status === 'archived';

  function changeItems(next: DraftItem[]) { setItems(next); setDirty(true); if (success) setSuccess(null); }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!id) return;
    setBusy(true); setError(null); setSuccess(null);
    if (items.length === 0) { setError('Add at least one exercise before saving.'); setBusy(false); return; }
    try {
      const res = await api<{ prescription: PhysioPrescriptionDetail }>(`/physio/prescriptions/${id}`, {
        method: 'PATCH',
        body: { title: title.trim(), notes: notes.trim(), items: items.map(payloadItem) },
      });
      rx.setData({ prescription: res.prescription });
      initForRef.current = res.prescription.id;
      setTitle(res.prescription.title);
      setNotes(res.prescription.notes);
      setItems(res.prescription.items.map(draftFromPrescriptionItem));
      setDirty(false);
      setSuccess('Prescription saved. The patient sees the updated routine right away.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function setArchived(nextArchived: boolean) {
    if (!id) return;
    setBusy(true); setError(null); setSuccess(null);
    try {
      const res = await api<{ prescription: PhysioPrescriptionDetail }>(`/physio/prescriptions/${id}/archive`, { method: 'POST', body: { archived: nextArchived } });
      rx.setData({ prescription: res.prescription });
      initForRef.current = res.prescription.id;
      setTitle(res.prescription.title); setNotes(res.prescription.notes);
      setItems(res.prescription.items.map(draftFromPrescriptionItem));
      setDirty(false);
      setSuccess(nextArchived ? 'Prescription archived.' : 'Prescription restored. The patient can see it again.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false); setConfirmArchive(false);
    }
  }

  if (rx.error && !rx.data) return <div className="page"><ErrorBanner message={rx.error} onRetry={() => void rx.load()} /><Link to="/physio/prescriptions" className="text-link">Back to prescriptions</Link></div>;
  if (!detail || !lib.data || !initialized) return <PageLoader />;
  const p = detail;

  return (
    <div className="page physio-page">
      <Link to="/physio/prescriptions" className="back-link"><ArrowLeft size={16} /> All prescriptions</Link>
      <div className="page-heading with-actions">
        <div>
          <span className="eyebrow"><ClipboardList size={14} /> Prescription snapshot</span>
          <h1>{p.title}</h1>
          <p className="page-sub">
            For <Link to={`/physio/patients/${p.patientId}`} className="text-link">{p.patientName}</Link>
            {p.patientEmail ? ` · ${p.patientEmail}` : ''} · assigned {formatDateShort(p.assignedAt)}
            {p.playlistName ? ` · started from “${p.playlistName}”` : ''}
          </p>
        </div>
        <div className="heading-actions">
          {archived ? (
            <button className="btn btn-soft btn-sm" disabled={busy} onClick={() => void setArchived(false)}>Restore prescription</button>
          ) : (
            <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setConfirmArchive(true)}>Archive</button>
          )}
        </div>
      </div>

      <ErrorBanner message={error ?? rx.error} />
      <SuccessBanner message={success} />
      {archived && <div className="banner banner-info">This prescription is archived and hidden from the patient’s playlists. Restore it to edit or reassign.</div>}

      <div className="report-tiles">
        <div className="stat-tile card"><div className="stat-icon tone-lavender"><Check size={19} /></div><span>Completed sessions</span><strong>{p.stats.completedSessions}</strong><small>{p.stats.partialSessions} partial session{p.stats.partialSessions === 1 ? '' : 's'}</small></div>
        <div className="stat-tile card"><div className="stat-icon tone-mint"><Dumbbell size={19} /></div><span>Exercises</span><strong>{p.items.length}</strong><small>about {p.estimatedMinutes} min per routine</small></div>
        <div className="stat-tile card"><div className="stat-icon tone-peach"><ClipboardList size={19} /></div><span>Time with exercises</span><strong>{formatDuration(p.stats.totalDurationSeconds)}</strong><small>Across finished sessions</small></div>
        <div className="stat-tile card"><div className="stat-icon tone-lavender"><ArrowRight size={19} /></div><span>Last session</span><strong className="stat-text">{formatRelative(p.stats.lastCompletedAt)}</strong><small>Patient participation only</small></div>
      </div>

      <form className="playlist-editor" onSubmit={save}>
        <section className="card profile-card">
          <div className="card-head">
            <div><h3>Routine details</h3><p>Changing text or items notifies the patient and updates their playlist.</p></div>
            {dirty && <span className="tag tag-peach">Unsaved changes</span>}
          </div>
          <div className="form-stack">
            <div className="form-grid">
              <Field label="Routine title"><input className="input" value={title} onChange={(e) => { setTitle(e.target.value); setDirty(true); }} maxLength={100} minLength={2} required disabled={archived} /></Field>
              <div className="field"><span className="field-label">Patient</span><div className="readonly-value">{p.patientName}</div></div>
            </div>
            <Field label="Note for the patient"><textarea className="input textarea" rows={2} value={notes} onChange={(e) => { setNotes(e.target.value); setDirty(true); }} maxLength={2000} disabled={archived} /></Field>
          </div>
        </section>

        <PrescriptionItemsCard
          items={items}
          setItems={changeItems}
          exercises={lib.data.exercises}
          allowRefresh={!archived}
          disabled={archived}
          onError={setError}
          onExercisesChanged={() => lib.load()}
        />

        {!archived && (
          <div className="sticky-actions">
            <span className="muted small sticky-note">Library edits never change this prescription unless you tick “Use current library version” and save.</span>
            <button type="button" className="btn btn-ghost" disabled={busy || !dirty} onClick={() => {
              setTitle(p.title); setNotes(p.notes); setItems(p.items.map(draftFromPrescriptionItem)); setDirty(false); setError(null);
            }}>Discard changes</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : dirty ? 'Save prescription' : 'Saved'}</button>
          </div>
        )}
      </form>

      <section className="card report-card">
        <div className="card-head"><div><h3>Recent sessions for this routine</h3><p>Participation record — not a medical assessment</p></div></div>
        {p.recentSessions.length === 0 ? (
          <EmptyState title="No finished sessions yet" text="When the patient finishes a workout from this routine, it is listed here." />
        ) : (
          <div className="simple-list">
            {p.recentSessions.map((sess) => (
              <div key={sess.id} className="simple-row static-row">
                <span className="simple-row-main">
                  <strong>{sess.completedAt ? formatDateShort(sess.completedAt) : 'In progress'} · {formatDuration(sess.durationSeconds)}</strong>
                  <small>{sess.completedExercises}/{sess.totalExercises} exercises completed{sess.note ? ` · “${sess.note}”` : ''}</small>
                </span>
                <span className={`tag ${sess.status === 'completed' ? 'tag-mint' : sess.status === 'partial' ? 'tag-peach' : ''}`}>{sess.status}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      {confirmArchive && (
        <ConfirmDialog
          title={`Archive “${p.title}”?`}
          message={`${p.patientName} will no longer see this routine in My Playlist. Past sessions stay in their reports, and you can restore it later.`}
          confirmLabel="Archive prescription"
          busy={busy}
          onConfirm={() => void setArchived(true)}
          onCancel={() => setConfirmArchive(false)}
        />
      )}
    </div>
  );
}
