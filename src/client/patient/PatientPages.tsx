import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft, ArrowRight, BarChart3, CalendarDays, Check, CheckCircle2, Clock, Copy, Dumbbell,
  Flame, HeartPulse, Play, PlayCircle, Sparkles, Stethoscope, Timer, Video, X, Lock,
} from 'lucide-react';
import { ACCESSORY_CATALOG } from '../../shared/constants';
import { estimateTotalMinutes, summaryLine } from '../../shared/calc';
import type {
  CompanionState, PatientExerciseEntry, PatientHomeResponse, PatientPlaylistDetail,
  PatientPlaylistSummary, PatientReport, PrescriptionItem, ReminderInfo,
} from '../../shared/types';
import { api, errorMessage } from '../lib/api';
import { browserTimezone, capitalize, DAY_LABELS, formatClock, formatDate, formatDateTime, formatDuration, greeting, relativeDay, typeLabel } from '../lib/format';
import { EmptyState, ErrorBanner, Field, Modal, PageLoader, ProgressBar, Ring, SuccessBanner } from '../components/ui';
import { CompanionPicker, PipCharacter } from '../components/Pip';
import { useAuth } from '../auth';

/* -------------------------------------------------------------------------- */
/* Home                                                                       */
/* -------------------------------------------------------------------------- */

export function PatientHomePage() {
  const { me, refresh: refreshAuth } = useAuth();
  const [data, setData] = useState<PatientHomeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviteSuccess, setInviteSuccess] = useState<string | null>(null);
  const [inviteBusy, setInviteBusy] = useState(false);

  async function load() {
    setError(null);
    try {
      const home = await api<PatientHomeResponse>(`/patient/home?tz=${encodeURIComponent(browserTimezone())}`);
      setData(home);
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  useEffect(() => { void load(); }, []);

  async function acceptInvite(e: FormEvent) {
    e.preventDefault();
    setInviteError(null);
    setInviteSuccess(null);
    setInviteBusy(true);
    try {
      const res = await api<{ physiotherapist: { name: string } }>('/patient/invitations/accept', { method: 'POST', body: { code: code.trim() } });
      setInviteSuccess(`You are now connected with ${res.physiotherapist.name}.`);
      setCode('');
      await load();
    } catch (err) {
      setInviteError(errorMessage(err));
    } finally {
      setInviteBusy(false);
    }
  }

  if (error && !data) return <div className="page"><ErrorBanner message={error} onRetry={() => void load()} /></div>;
  if (!data) return <PageLoader />;

  const assigned = data.today.assignedExercises;
  const completed = data.today.completedExercises;
  const pct = assigned > 0 ? (completed / assigned) * 100 : 0;
  const allDone = assigned > 0 && completed >= assigned;
  const nextRoutine = data.today.routines.find((r) => r.completed < r.total) ?? data.today.routines[0];
  const dateLabel = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date());
  const firstName = (me?.user?.name || 'there').split(' ')[0];

  return (
    <div className="page patient-page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">{dateLabel}</span>
          <h1>{greeting()}, {firstName}.</h1>
          <p className="page-sub">{allDone ? 'You made a little time for yourself today. That counts.' : 'Here is your gentle plan for today.'}</p>
        </div>
      </div>

      {!data.physiotherapist && (
        <section className="card invite-card">
          <div className="invite-copy">
            <span className="eyebrow"><Stethoscope size={14} /> Connect your physiotherapist</span>
            <h2>Have an invitation code?</h2>
            <p>When your physiotherapist invites you, paste the code here. Your routines and playlists will appear right after you connect.</p>
          </div>
          <form className="invite-form" onSubmit={acceptInvite}>
            <label className="field">
              <span className="field-label">Invitation code</span>
              <div className="input-row">
                <input className="input" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Paste your code" autoComplete="off" required minLength={10} />
                <button className="btn btn-primary" disabled={inviteBusy}>{inviteBusy ? 'Joining…' : 'Connect'}</button>
              </div>
            </label>
            {inviteError && <p className="field-error">{inviteError}</p>}
            {inviteSuccess && <SuccessBanner message={inviteSuccess} />}
          </form>
        </section>
      )}

      <section className="card home-hero">
        <div className="home-hero-copy">
          <span className="eyebrow"><Sparkles size={14} /> Today’s routine</span>
          <h2>{assigned === 0 ? 'A quiet day — nothing is assigned yet.' : allDone ? 'Today’s exercises are complete.' : `${assigned - completed} exercise${assigned - completed === 1 ? '' : 's'} left for today.`}</h2>
          {data.physiotherapist && (
            <p className="home-physio-line">Set by {data.physiotherapist.name}{data.physiotherapist.clinicName ? ` · ${data.physiotherapist.clinicName}` : ''}</p>
          )}
          {data.today.routines.length > 0 && (
            <div className="routine-pills">
              {data.today.routines.map((r) => (
                <Link key={r.id} to={`/app/playlists/${r.id}`} className={`routine-pill ${r.completed >= r.total && r.total > 0 ? 'is-done' : ''}`}>
                  <span className="routine-dot" />
                  <span>{r.title}</span>
                  <small>{r.completed}/{r.total}</small>
                </Link>
              ))}
            </div>
          )}
          <div className="home-hero-actions">
            {assigned > 0 && (
              <Link to={nextRoutine ? `/app/playlists/${nextRoutine.id}` : '/app/playlists'} className="btn btn-primary btn-lg">
                {allDone ? 'Open my playlists' : completed > 0 ? 'Continue today’s exercises' : 'Start today’s exercises'} <ArrowRight size={18} />
              </Link>
            )}
            <Link to="/app/playlists" className="btn btn-ghost">View playlists</Link>
          </div>
        </div>
        <div className="home-hero-ring">
          <Ring value={pct} size={148} stroke={11} tone={allDone ? 'mint' : 'lavender'}>
            <strong className="ring-big">{completed}<span>/{assigned || 0}</span></strong>
            <small>exercises</small>
          </Ring>
          <div className="hero-counts">
            <div><span>{assigned}</span><small>assigned</small></div>
            <div><span>{completed}</span><small>completed today</small></div>
          </div>
        </div>
      </section>

      <div className="home-grid">
        <section className="card week-card">
          <div className="card-head">
            <div>
              <h3>This week</h3>
              <p>Small steps, one day at a time</p>
            </div>
            <span className="tag tag-lavender">{data.week.activeDays} active day{data.week.activeDays === 1 ? '' : 's'}</span>
          </div>
          <div className="week-days">
            {data.week.days.map((day) => (
              <div key={day.date} className={`week-day ${day.isToday ? 'is-today' : ''} ${day.sessions > 0 ? 'has-activity' : ''} ${day.isFuture ? 'is-future' : ''}`} title={day.label}>
                <span className="week-day-label">{day.shortLabel.slice(0, 1)}</span>
                <span className="week-day-dot">
                  {day.sessions > 0 ? <Check size={14} /> : <span className="week-day-empty" />}
                </span>
                <small>{day.sessions > 0 ? `${day.sessions} session${day.sessions === 1 ? '' : 's'}` : day.isToday ? 'Today' : '—'}</small>
              </div>
            ))}
          </div>
          <p className="week-note">{data.week.finishedSessions > 0 ? `${data.week.finishedSessions} session${data.week.finishedSessions === 1 ? '' : 's'} finished in the last 7 days.` : 'No finished sessions yet in the last 7 days. Whenever you start, it will show up here.'}</p>
        </section>

        <div className="home-side">
          <section className="card compact-card">
            <div className="compact-icon tone-lavender"><Clock size={18} /></div>
            <div>
              <h3>Next reminder</h3>
              {data.nextReminder?.enabled && data.nextReminder.nextAt ? (
                <p>{formatDateTime(data.nextReminder.nextAt)} <span className="muted">· in-app</span></p>
              ) : (
                <p>No reminder set. You can choose one in your profile.</p>
              )}
              <Link to="/app/profile" className="text-link small">Reminder settings <ArrowRight size={13} /></Link>
            </div>
          </section>
          <section className="card compact-card">
            <div className="compact-icon tone-mint"><Stethoscope size={18} /></div>
            <div>
              <h3>Your physiotherapist</h3>
              {data.physiotherapist ? (
                <>
                  <p><strong>{data.physiotherapist.name}</strong>{data.physiotherapist.specialty ? ` · ${data.physiotherapist.specialty}` : ''}</p>
                  {data.physiotherapist.clinicName && <p className="muted">{data.physiotherapist.clinicName}</p>}
                </>
              ) : (
                <p>Not connected yet. Use your invitation code above.</p>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Exercises                                                                  */
/* -------------------------------------------------------------------------- */

const tones = ['tone-lavender', 'tone-mint', 'tone-peach', 'tone-sand'];

export function PatientExercisesPage() {
  const [exercises, setExercises] = useState<PatientExerciseEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<PatientExerciseEntry | null>(null);
  const [search, setSearch] = useState('');

  async function load() {
    setError(null);
    try {
      const res = await api<{ exercises: PatientExerciseEntry[] }>(`/patient/exercises?tz=${encodeURIComponent(browserTimezone())}`);
      setExercises(res.exercises);
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  useEffect(() => { void load(); }, []);

  const filtered = useMemo(() => {
    if (!exercises) return [];
    const q = search.trim().toLowerCase();
    if (!q) return exercises;
    return exercises.filter((e) => `${e.item.name} ${e.item.description} ${e.prescriptionTitle}`.toLowerCase().includes(q));
  }, [exercises, search]);

  if (error && !exercises) return <div className="page"><ErrorBanner message={error} onRetry={() => void load()} /></div>;
  if (!exercises) return <PageLoader />;

  return (
    <div className="page patient-page">
      <div className="page-heading with-actions">
        <div>
          <span className="eyebrow">Your library</span>
          <h1>Exercises</h1>
          <p className="page-sub">Everything your physiotherapist assigned, with their exact instructions.</p>
        </div>
        {exercises.length > 0 && (
          <input className="input search-input" placeholder="Search exercises" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search exercises" />
        )}
      </div>

      {exercises.length === 0 ? (
        <EmptyState title="No exercises yet" text="When your physiotherapist assigns a routine, each exercise will appear here with its demonstration and instructions." action={<Link to="/app" className="btn btn-soft">Back to home</Link>} />
      ) : filtered.length === 0 ? (
        <EmptyState title="No matches" text="Try a different word, or clear the search." action={<button className="btn btn-soft" onClick={() => setSearch('')}>Clear search</button>} />
      ) : (
        <>
          <p className="result-count">{filtered.length} exercise{filtered.length === 1 ? '' : 's'} assigned</p>
          <div className="exercise-grid">
            {filtered.map((entry, index) => {
              const it = entry.item;
              const tone = tones[index % tones.length];
              return (
                <button key={it.id} type="button" className="exercise-card card" onClick={() => setSelected(entry)}>
                  <div className={`exercise-thumb ${tone}`}>
                    {it.video ? <PlayCircle size={30} /> : <Dumbbell size={26} />}
                    <span className="thumb-tag">{typeLabel[it.exerciseType]}</span>
                    {entry.completedToday && <span className="thumb-done"><Check size={13} /> Done today</span>}
                  </div>
                  <div className="exercise-card-body">
                    <span className="exercise-routine">{entry.prescriptionTitle}</span>
                    <h3>{it.name}</h3>
                    {it.description && <p>{it.description}</p>}
                    <div className="exercise-meta">
                      <span>{summaryLine(it)}</span>
                      {it.restSeconds > 0 && <span>Rest {it.restSeconds}s</span>}
                    </div>
                    <span className="card-open">View details <ArrowRight size={15} /></span>
                  </div>
                </button>
              );
            })}
          </div>
        </>
      )}
      {selected && <ExerciseDetailModal entry={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}

function ExerciseDetailModal({ entry, onClose }: { entry: PatientExerciseEntry; onClose: () => void }) {
  const it = entry.item;
  return (
    <Modal title={it.name} onClose={onClose} wide>
      <div className="exercise-detail">
        <div className="exercise-media">
          {it.video ? (
            <video key={it.video.id} controls playsInline preload="metadata" src={`/api/videos/${it.video.id}`} className="video-player">
              Your browser cannot play this video.
            </video>
          ) : (
            <div className="video-placeholder">
              <Video size={28} />
              <span>No demonstration video yet</span>
              <small>Your physiotherapist can add one to this exercise.</small>
            </div>
          )}
        </div>
        <div className="exercise-detail-info">
          <div className="detail-tags">
            <span className="tag tag-lavender">{typeLabel[it.exerciseType]}</span>
            <span className="tag">{entry.prescriptionTitle}</span>
            {entry.completedToday && <span className="tag tag-mint"><Check size={13} /> Completed today</span>}
          </div>
          {it.description && <p className="detail-desc">{it.description}</p>}
          <div className="prescribed-grid">
            <div><small>Sets</small><strong>{it.sets}</strong></div>
            {it.sides ? (
              <>
                <div><small>Left side</small><strong>{it.leftReps} reps</strong></div>
                <div><small>Right side</small><strong>{it.rightReps} reps</strong></div>
              </>
            ) : it.exerciseType === 'duration' ? (
              <div><small>Duration per set</small><strong>{it.durationSeconds}s</strong></div>
            ) : (
              <>
                <div><small>Reps per set</small><strong>{it.repsPerSet}</strong></div>
                {it.exerciseType === 'hold' && <div><small>Hold each rep</small><strong>{it.holdSeconds}s</strong></div>}
              </>
            )}
            <div><small>Rest after set</small><strong>{it.restSeconds}s</strong></div>
          </div>
          <div className="instruction-box">
            <h4>Your physiotherapist’s instructions</h4>
            <p>{it.instructions}</p>
          </div>
          {it.notes && (
            <div className="instruction-box note-box">
              <h4>Extra notes</h4>
              <p>{it.notes}</p>
            </div>
          )}
          <p className="locked-note"><Lock size={13} /> Prescribed values are set by {entry.physioName} and cannot be changed here.</p>
        </div>
      </div>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* Playlists                                                                  */
/* -------------------------------------------------------------------------- */

export function PatientPlaylistsPage() {
  const [playlists, setPlaylists] = useState<PatientPlaylistSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setError(null);
    try {
      const res = await api<{ playlists: PatientPlaylistSummary[] }>(`/patient/playlists?tz=${encodeURIComponent(browserTimezone())}`);
      setPlaylists(res.playlists);
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  useEffect(() => { void load(); }, []);

  if (error && !playlists) return <div className="page"><ErrorBanner message={error} onRetry={() => void load()} /></div>;
  if (!playlists) return <PageLoader />;

  return (
    <div className="page patient-page">
      <div className="page-heading">
        <span className="eyebrow">Assigned by your physiotherapist</span>
        <h1>My Playlist</h1>
        <p className="page-sub">Your routines in the order your physiotherapist planned. Open one to begin when you feel ready.</p>
      </div>

      {playlists.length === 0 ? (
        <EmptyState title="Your playlists will appear here" text="Once your physiotherapist assigns a routine, it will show up with a Start workout button." action={<Link to="/app/exercises" className="btn btn-soft">Browse exercises</Link>} />
      ) : (
        <div className="playlist-grid">
          {playlists.map((p, index) => {
            const pct = p.exerciseCount > 0 ? (p.completedToday / p.exerciseCount) * 100 : 0;
            const tone = tones[(p.coverTone + index) % tones.length];
            return (
              <article key={p.id} className="playlist-card card">
                <div className={`playlist-cover ${tone}`}>
                  <span className="playlist-cover-index">{String(index + 1).padStart(2, '0')}</span>
                  <div className="playlist-cover-art" aria-hidden="true">
                    <PipCharacter size={72} accessory={index % 2 === 0 ? 'scarf' : 'sprout'} expression={p.status === 'completed_today' ? 'cheer' : 'happy'} />
                  </div>
                  <span className={`status-pill status-${p.status}`}>
                    {p.status === 'completed_today' ? 'Completed today' : p.status === 'in_progress' ? 'In progress' : 'Not started'}
                  </span>
                </div>
                <div className="playlist-body">
                  <span className="playlist-physio">Set by {p.physioName}</span>
                  <h3>{p.title}</h3>
                  {p.notes && <p className="playlist-notes">{p.notes}</p>}
                  <div className="playlist-stats">
                    <span><Dumbbell size={15} /> {p.exerciseCount} exercise{p.exerciseCount === 1 ? '' : 's'}</span>
                    <span><Timer size={15} /> about {p.estimatedMinutes} min</span>
                  </div>
                  <div className="playlist-progress">
                    <div className="playlist-progress-label"><span>Today’s progress</span><strong>{p.completedToday}/{p.exerciseCount}</strong></div>
                    <ProgressBar value={pct} tone={p.status === 'completed_today' ? 'mint' : 'lavender'} />
                  </div>
                  <div className="playlist-actions">
                    <Link to={`/app/playlists/${p.id}`} className="btn btn-ghost">Open playlist</Link>
                    <Link to={`/app/workout/${p.id}`} className="btn btn-primary">
                      <Play size={16} fill="currentColor" /> {p.status === 'in_progress' ? 'Continue workout' : p.status === 'completed_today' ? 'Do it again' : 'Start workout'}
                    </Link>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function PatientPlaylistDetailPage() {
  const { id } = useParams();
  const [playlist, setPlaylist] = useState<PatientPlaylistDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setError(null);
    try {
      const res = await api<{ playlist: PatientPlaylistDetail }>(`/patient/playlists/${id}?tz=${encodeURIComponent(browserTimezone())}`);
      setPlaylist(res.playlist);
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  useEffect(() => { void load(); /* eslint-disable-next-line */ }, [id]);

  if (error && !playlist) return <div className="page"><ErrorBanner message={error} onRetry={() => void load()} /><Link to="/app/playlists" className="text-link">Back to playlists</Link></div>;
  if (!playlist) return <PageLoader />;

  const pct = playlist.items.length > 0 ? (playlist.completedToday / playlist.items.length) * 100 : 0;
  return (
    <div className="page patient-page playlist-detail-page">
      <Link to="/app/playlists" className="back-link"><ArrowLeft size={16} /> All playlists</Link>
      <section className="card playlist-detail-head">
        <div>
          <span className="eyebrow">Playlist · set by {playlist.physioName}</span>
          <h1>{playlist.title}</h1>
          {playlist.notes && <p className="page-sub">{playlist.notes}</p>}
          <div className="playlist-stats">
            <span><Dumbbell size={15} /> {playlist.items.length} exercise{playlist.items.length === 1 ? '' : 's'}</span>
            <span><Timer size={15} /> about {playlist.estimatedMinutes} min</span>
            <span><CalendarDays size={15} /> Last completed: {playlist.lastCompletedAt ? relativeDay(playlist.lastCompletedAt) : 'not yet'}</span>
          </div>
        </div>
        <div className="playlist-detail-cta">
          <Ring value={pct} size={92} stroke={8} tone={playlist.completedToday >= playlist.items.length && playlist.items.length > 0 ? 'mint' : 'lavender'}>
            <strong>{playlist.completedToday}/{playlist.items.length}</strong>
          </Ring>
          <Link to={`/app/workout/${playlist.id}`} className="btn btn-primary btn-lg">
            <Play size={17} fill="currentColor" /> {playlist.inProgressSessionId ? 'Resume workout' : playlist.completedToday >= playlist.items.length && playlist.items.length > 0 ? 'Do it again' : 'Start workout'}
          </Link>
        </div>
      </section>

      <div className="ordered-list card">
        <div className="card-head">
          <div><h3>In your physiotherapist’s order</h3><p>Follow each exercise one at a time in the guided workout.</p></div>
        </div>
        {playlist.items.length === 0 ? <EmptyState title="No exercises in this playlist" text="Your physiotherapist is still preparing it." /> : (
          <ol className="ordered-items">
            {playlist.items.map((item, index) => (
              <li key={item.id} className={`ordered-item ${playlist.completedToday > index ? 'is-done' : ''}`}>
                <span className="ordered-num">{String(index + 1).padStart(2, '0')}</span>
                <div className="ordered-main">
                  <div className="ordered-title-row">
                    <h4>{item.name}</h4>
                    <span className="tag tag-lavender">{typeLabel[item.exerciseType]}</span>
                    {item.video && <span className="tag"><Video size={12} /> Video</span>}
                  </div>
                  {item.description && <p>{item.description}</p>}
                  <div className="ordered-meta"><strong>{summaryLine(item)}</strong><span>Rest {item.restSeconds}s</span></div>
                  <details className="ordered-instructions">
                    <summary>View instructions</summary>
                    <p>{item.instructions}</p>
                    {item.notes && <p className="muted">Note: {item.notes}</p>}
                  </details>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Reports                                                                    */
/* -------------------------------------------------------------------------- */

export function PatientReportsPage() {
  const [report, setReport] = useState<PatientReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setError(null);
    try {
      setReport(await api<PatientReport>(`/patient/reports?tz=${encodeURIComponent(browserTimezone())}`));
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  useEffect(() => { void load(); }, []);

  if (error && !report) return <div className="page"><ErrorBanner message={error} onRetry={() => void load()} /></div>;
  if (!report) return <PageLoader />;

  const maxWeekly = Math.max(1, ...report.weekly.map((w) => w.finishedSessions));
  const totalEx = report.totals.completedExercises + Math.max(0, report.totals.assignedExercises - report.totals.completedExercises);
  const incomplete = Math.max(0, report.totals.assignedExercises - report.totals.completedExercises);
  const dailyMap = new Map(report.daily.map((d) => [d.date, d]));
  const [cy, cm] = report.calendarMonth.split('-').map(Number);
  const firstWeekday = (new Date(Date.UTC(cy, cm - 1, 1)).getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(cy, cm, 0)).getUTCDate();
  const monthLabelText = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(cy, cm - 1, 1)));
  const activeThisMonth = Array.from({ length: daysInMonth }, (_, i) => dailyMap.get(`${report.calendarMonth}-${String(i + 1).padStart(2, '0')}`)).filter((d) => d && d.sessions > 0).length;

  return (
    <div className="page patient-page reports-page">
      <div className="page-heading">
        <span className="eyebrow">Keeping track, gently</span>
        <h1>Reports &amp; activity</h1>
        <p className="page-sub">A simple record of the time you have made for your exercises. It shows participation and consistency — not medical recovery.</p>
      </div>

      <div className="report-tiles">
        <div className="stat-tile card"><div className="stat-icon tone-lavender"><CheckCircle2 size={19} /></div><span>Workouts completed</span><strong>{report.totals.finishedSessions}</strong><small>{report.totals.completedSessions} full routine{report.totals.completedSessions === 1 ? '' : 's'} · {report.totals.partialSessions} partial</small></div>
        <div className="stat-tile card"><div className="stat-icon tone-mint"><Flame size={19} /></div><span>Active days</span><strong>{report.totals.activeDays}</strong><small>{report.currentWeek.finishedSessions} session{report.currentWeek.finishedSessions === 1 ? '' : 's'} this week</small></div>
        <div className="stat-tile card"><div className="stat-icon tone-peach"><Dumbbell size={19} /></div><span>Exercise completion</span><strong>{report.totals.completionRate}%</strong><small>{report.totals.completedExercises} completed of {report.totals.assignedExercises} in finished sessions</small></div>
        <div className="stat-tile card"><div className="stat-icon tone-lavender"><Timer size={19} /></div><span>Time with exercises</span><strong>{formatDuration(report.totals.durationSeconds)}</strong><small>{report.currentMonth.finishedSessions} session{report.currentMonth.finishedSessions === 1 ? '' : 's'} this month</small></div>
      </div>

      <div className="report-grid">
        <section className="card report-card">
          <div className="card-head">
            <div><h3>Weekly consistency</h3><p>Finished sessions per week, last 8 weeks</p></div>
            <span className="tag tag-lavender">This week: {report.currentWeek.finishedSessions}</span>
          </div>
          <div className="bar-chart" role="img" aria-label="Finished sessions by week">
            {report.weekly.map((w, i) => (
              <div key={w.weekStart} className={`bar-col ${i === report.weekly.length - 1 ? 'is-current' : ''}`}>
                <div className="bar-value">{w.finishedSessions > 0 ? w.finishedSessions : ''}</div>
                <div className="bar-track"><div className="bar-fill" style={{ height: `${Math.max(4, (w.finishedSessions / maxWeekly) * 100)}%` }} /></div>
                <span className="bar-label">{w.label}</span>
              </div>
            ))}
          </div>
          <div className="chart-foot">
            <span>Completion rate this week: <strong>{report.currentWeek.completionRate}%</strong></span>
            <span>This month: <strong>{report.currentMonth.completionRate}%</strong></span>
          </div>
        </section>

        <section className="card report-card">
          <div className="card-head">
            <div><h3>Completed vs incomplete</h3><p>Exercises inside finished sessions</p></div>
          </div>
          <div className="completion-numbers">
            <div><strong>{report.totals.completedExercises}</strong><span><i className="legend-dot dot-mint" /> Completed</span></div>
            <div><strong>{incomplete}</strong><span><i className="legend-dot dot-lavender-soft" /> Not completed</span></div>
          </div>
          <div className="segmented-bar" aria-label={`${report.totals.completionRate}% of exercises completed`}>
            <span className="seg-mint" style={{ width: `${totalEx > 0 ? (report.totals.completedExercises / totalEx) * 100 : 0}%` }} />
            <span className="seg-soft" style={{ width: `${totalEx > 0 ? (incomplete / totalEx) * 100 : 0}%` }} />
          </div>
          <p className="chart-note">A partial routine still counts as showing up. Nothing here lowers Pip’s mood or changes your prescription.</p>
          <div className="mini-monthly">
            {report.monthly.map((m) => (
              <div key={m.month} className="mini-month-row">
                <span>{m.label}</span>
                <ProgressBar value={m.completionRate} tone="mint" />
                <strong>{m.finishedSessions} session{m.finishedSessions === 1 ? '' : 's'}</strong>
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="report-grid">
        <section className="card report-card">
          <div className="card-head">
            <div><h3>{monthLabelText}</h3><p>{activeThisMonth} active day{activeThisMonth === 1 ? '' : 's'} this month</p></div>
            <span className="tag"><CalendarDays size={13} /> Calendar</span>
          </div>
          <div className="calendar" role="grid" aria-label="Activity calendar">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <span key={d} className="cal-head">{d}</span>)}
            {Array.from({ length: firstWeekday }).map((_, i) => <span key={`empty-${i}`} className="cal-cell is-empty" />)}
            {Array.from({ length: daysInMonth }, (_, i) => {
              const date = `${report.calendarMonth}-${String(i + 1).padStart(2, '0')}`;
              const entry = dailyMap.get(date);
              const level = !entry || entry.sessions === 0 ? 0 : entry.sessions >= 2 ? 3 : entry.completedExercises >= 3 ? 2 : 1;
              return (
                <span key={date} className={`cal-cell cal-level-${level}`} title={entry && entry.sessions > 0 ? `${formatDate(`${date}T12:00:00Z`)} · ${entry.sessions} session${entry.sessions === 1 ? '' : 's'} · ${formatDuration(entry.durationSeconds)}` : formatDate(`${date}T12:00:00Z`)}>
                  {i + 1}
                </span>
              );
            })}
          </div>
          <div className="cal-legend"><span>Less</span><i className="cal-swatch cal-level-0" /><i className="cal-swatch cal-level-1" /><i className="cal-swatch cal-level-2" /><i className="cal-swatch cal-level-3" /><span>More</span></div>
        </section>

        <section className="card report-card">
          <div className="card-head">
            <div><h3>Workout duration history</h3><p>Time spent in your last finished sessions</p></div>
          </div>
          {report.history.length === 0 ? (
            <EmptyState title="No finished workouts yet" text="When you finish your first workout, its duration and exercise details will appear here." />
          ) : (
            <div className="duration-list">
              {[...report.history].slice(0, 8).reverse().map((h) => {
                const max = Math.max(1, ...report.history.map((x) => x.durationSeconds));
                return (
                  <div key={h.id} className="duration-row">
                    <span className="duration-date">{formatDate(h.completedAt, { month: 'short', day: 'numeric' })}</span>
                    <div className="duration-track"><div className="duration-fill" style={{ width: `${Math.max(5, (h.durationSeconds / max) * 100)}%` }} /></div>
                    <strong>{formatDuration(h.durationSeconds)}</strong>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <section className="card report-card">
        <div className="card-head">
          <div><h3>Exercise history</h3><p>{report.historyTotal} finished workout{report.historyTotal === 1 ? '' : 's'} recorded</p></div>
        </div>
        {report.history.length === 0 ? (
          <EmptyState title="Your history starts with your first routine" text="Finish a workout and it will be listed here with what you completed." action={<Link to="/app/playlists" className="btn btn-soft">Go to my playlists</Link>} />
        ) : (
          <div className="history-list">
            {report.history.map((h) => (
              <details key={h.id} className="history-item">
                <summary>
                  <span className="history-status-icon">{h.status === 'completed' ? <CheckCircle2 size={18} /> : <PlayCircle size={18} />}</span>
                  <span className="history-main">
                    <strong>{h.title}</strong>
                    <small>{formatDateTime(h.completedAt)} · {formatDuration(h.durationSeconds)}</small>
                  </span>
                  <span className="history-count">{h.completedExercises}/{h.totalExercises} exercises</span>
                  <span className={`tag ${h.status === 'completed' ? 'tag-mint' : 'tag-peach'}`}>{h.status === 'completed' ? 'Completed' : 'Partial'}</span>
                </summary>
                <div className="history-detail">
                  {h.exercises.length === 0 && <p className="muted">No exercise details were recorded for this session.</p>}
                  {h.exercises.map((ex, i) => (
                    <div key={`${h.id}-${i}`} className="history-ex-row">
                      <span>{ex.name}</span>
                      <span className="muted">{ex.completedSets}/{ex.totalSets} sets{ex.prescribedReps > 0 ? ` · ${ex.completedReps}/${ex.prescribedReps} reps` : ''}</span>
                      <span className={`tag ${ex.status === 'completed' ? 'tag-mint' : 'tag-peach'}`}>{capitalize(ex.status)}</span>
                    </div>
                  ))}
                  {h.note && <p className="history-note"><strong>Your note:</strong> {h.note}</p>}
                </div>
              </details>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Profile & settings                                                         */
/* -------------------------------------------------------------------------- */

interface PatientProfileResponse {
  user: { id: string; name: string; email: string | null; role: string; createdAt: string };
  profile: { userId: string; dateOfBirth: string | null; reminder: ReminderInfo; timezone: string };
  physiotherapist: { name: string; email: string | null; clinicName: string; specialty: string; linkedSince: string } | null;
  companion: CompanionState;
}

export function PatientProfilePage() {
  const { refresh: refreshAuth } = useAuth();
  const [data, setData] = useState<PatientProfileResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [dob, setDob] = useState('');
  const [reminder, setReminder] = useState<ReminderInfo | null>(null);
  const [companion, setCompanion] = useState<CompanionState | null>(null);

  async function load() {
    setError(null);
    try {
      const res = await api<PatientProfileResponse>('/patient/profile');
      setData(res);
      setName(res.user.name);
      setDob(res.profile.dateOfBirth ?? '');
      setReminder(res.profile.reminder);
      setCompanion(res.companion);
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  useEffect(() => { void load(); }, []);

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    setBusy('profile'); setError(null); setSuccess(null);
    try {
      await api('/profile', { method: 'PATCH', body: { name: name.trim(), dateOfBirth: dob || null } });
      setSuccess('Profile saved.');
      await refreshAuth();
      await load();
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(null); }
  }

  async function saveReminder(e: FormEvent) {
    e.preventDefault();
    if (!reminder) return;
    setBusy('reminder'); setError(null); setSuccess(null);
    try {
      const res = await api<{ reminder: ReminderInfo }>('/patient/reminders', { method: 'PATCH', body: { enabled: reminder.enabled, time: reminder.time, days: reminder.days, timezone: browserTimezone() } });
      setReminder(res.reminder);
      setSuccess(res.reminder.enabled ? 'Reminder preference saved.' : 'Reminders are off. You can turn them on any time.');
      await load();
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(null); }
  }

  async function equip(accessoryId: string) {
    setBusy('companion'); setError(null); setSuccess(null);
    try {
      const next = await api<CompanionState>('/companion', { method: 'PATCH', body: { equippedAccessory: accessoryId } });
      setCompanion(next);
      setData((prev) => prev ? { ...prev, companion: next } : prev);
      window.dispatchEvent(new Event('pip:refresh'));
      setSuccess('Pip tried on the new accessory.');
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(null); }
  }

  function toggleDay(day: number) {
    if (!reminder) return;
    setReminder({ ...reminder, days: reminder.days.includes(day) ? reminder.days.filter((d) => d !== day) : [...reminder.days, day].sort((a, b) => a - b) });
  }

  if (error && !data) return <div className="page"><ErrorBanner message={error} onRetry={() => void load()} /></div>;
  if (!data || !reminder || !companion) return <PageLoader />;

  return (
    <div className="page patient-page profile-page">
      <div className="page-heading">
        <span className="eyebrow">Your space</span>
        <h1>Profile &amp; settings</h1>
        <p className="page-sub">Your details, reminders, and the little things that make Pip yours.</p>
      </div>
      <ErrorBanner message={error} />
      <SuccessBanner message={success} />

      <div className="profile-grid">
        <section className="card profile-card">
          <div className="card-head"><div><h3>About you</h3><p>Shown only to you and your connected physiotherapist.</p></div></div>
          <form className="form-stack" onSubmit={saveProfile}>
            <Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required /></Field>
            <Field label="Date of birth" hint="Optional. Helps your physiotherapist recognise you."><input className="input" type="date" value={dob} onChange={(e) => setDob(e.target.value)} max={new Date().toISOString().slice(0, 10)} /></Field>
            <div className="field"><span className="field-label">Email</span><div className="readonly-value">{data.user.email ?? 'Not provided'}</div></div>
            <button className="btn btn-primary" disabled={busy === 'profile'}>{busy === 'profile' ? 'Saving…' : 'Save profile'}</button>
          </form>
        </section>

        <section className="card profile-card">
          <div className="card-head"><div><h3>Your physiotherapist</h3><p>Your care connection.</p></div></div>
          {data.physiotherapist ? (
            <div className="physio-contact">
              <div className="physio-avatar">{data.physiotherapist.name.slice(0, 1)}</div>
              <div>
                <strong>{data.physiotherapist.name}</strong>
                {data.physiotherapist.specialty && <p>{data.physiotherapist.specialty}</p>}
                {data.physiotherapist.clinicName && <p>{data.physiotherapist.clinicName}</p>}
                {data.physiotherapist.email && <p className="muted">{data.physiotherapist.email}</p>}
                <small>Connected since {formatDate(data.physiotherapist.linkedSince)}</small>
              </div>
            </div>
          ) : (
            <p className="muted">No physiotherapist is connected yet. Ask your physiotherapist for an invitation code and enter it on your Home page.</p>
          )}
        </section>
      </div>

      <section className="card profile-card reminder-card">
        <div className="card-head">
          <div><h3>Reminder preferences</h3><p>Gentle, friendly in-app reminders. You are always in control.</p></div>
          <label className="switch">
            <input type="checkbox" checked={reminder.enabled} onChange={(e) => setReminder({ ...reminder, enabled: e.target.checked })} />
            <span className="switch-track" />
            <span className="switch-label">{reminder.enabled ? 'On' : 'Off'}</span>
          </label>
        </div>
        <form className="form-stack" onSubmit={saveReminder}>
          <div className="reminder-row">
            <Field label="Reminder time">
              <input className="input" type="time" value={reminder.time} onChange={(e) => setReminder({ ...reminder, time: e.target.value })} required />
            </Field>
            <div className="field">
              <span className="field-label">Days</span>
              <div className="day-picker">
                {DAY_LABELS.map((label, index) => (
                  <button key={label} type="button" className={`day-chip ${reminder.days.includes(index) ? 'is-selected' : ''}`} onClick={() => toggleDay(index)} aria-pressed={reminder.days.includes(index)}>{label}</button>
                ))}
              </div>
            </div>
          </div>
          <p className="field-hint">Time zone: {browserTimezone()} (uses your device time zone). Reminders appear in the little notes bell in the header, and Pip may say hello when you open PhysioPal.</p>
          <div className="inline-actions">
            <button className="btn btn-primary" disabled={busy === 'reminder'}>{busy === 'reminder' ? 'Saving…' : 'Save reminder'}</button>
            <span className="muted small">No guilt, no streak pressure. Missing a day never changes Pip or your exercises.</span>
          </div>
        </form>
      </section>

      <section className="card profile-card companion-card">
        <div className="companion-head">
          <div className="companion-showcase">
            <PipCharacter size={132} accessory={companion.equippedAccessory} expression="happy" />
            <div>
              <span className="eyebrow">Your companion</span>
              <h3>{companion.name} · Level {companion.level}</h3>
              <p>Earned only from positive activity you have saved. Pip’s mood never goes down if you miss a day.</p>
            </div>
          </div>
          <div className="xp-box">
            <div className="xp-row"><span>{companion.xp} XP</span><span>{companion.nextLevelXp} XP to level {companion.level + 1}</span></div>
            <ProgressBar value={companion.levelPercent} tone="lavender" label="Companion level progress" />
            <div className="companion-stats">
              <span><strong>{companion.stats.finishedSessions}</strong> sessions</span>
              <span><strong>{companion.stats.completedExercises}</strong> exercises</span>
              <span><strong>{companion.stats.completedSets}</strong> sets</span>
              <span><strong>{companion.stats.activeDays}</strong> active days</span>
            </div>
          </div>
        </div>
        <div className="card-head sub-head"><div><h3>Dress-up corner</h3><p>Unlocked with XP from your sessions. Choose what Pip wears.</p></div></div>
        <CompanionPicker state={companion} onEquip={(id) => void equip(id)} busy={busy === 'companion'} />
        <div className="achievements-box">
          <h4>Little achievements</h4>
          <div className="achievement-grid">
            {companion.achievements.map((a) => (
              <div key={a.id} className={`achievement ${a.unlocked ? 'is-unlocked' : ''}`}>
                <span className="achievement-icon">{a.unlocked ? <Sparkles size={16} /> : <Lock size={14} />}</span>
                <div><strong>{a.title}</strong><small>{a.description}</small></div>
              </div>
            ))}
          </div>
        </div>
        <p className="catalog-note">{ACCESSORY_CATALOG.filter((a) => !companion.unlockedAccessories.includes(a.id)).length > 0 ? `Next accessory: ${ACCESSORY_CATALOG.find((a) => !companion.unlockedAccessories.includes(a.id))?.name} at ${ACCESSORY_CATALOG.find((a) => !companion.unlockedAccessories.includes(a.id))?.unlockXp} XP.` : 'You have unlocked every little accessory. Pip is delighted.'}</p>
      </section>

      <section className="card profile-card account-card">
        <div className="card-head"><div><h3>Account</h3><p>Your account uses your email address and password. Passwords are stored only as a one-way hash.</p></div></div>
        <div className="account-row"><span>Role</span><strong>Patient</strong></div>
        <div className="account-row"><span>Member since</span><strong>{formatDate(data.user.createdAt, { month: 'long', day: 'numeric', year: 'numeric' })}</strong></div>
        <div className="account-row"><span>Sign-in method</span><span className="tag">Email and password</span></div>
        <div className="account-actions">
          <SignOutInline />
        </div>
      </section>
    </div>
  );
}

import { SignOutButton } from '../auth';
function SignOutInline() { return <SignOutButton className="btn btn-ghost" />; }
