import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft, Check, CheckCircle2, ChevronRight, Clock, Dumbbell, Pause, Play, RotateCcw,
  Sparkles, Timer, Video, X,
} from 'lucide-react';
import { ACCESSORY_CATALOG } from '../../shared/constants';
import { repsPerSetTotal, totalReps } from '../../shared/calc';
import type { AccessoryId, CompanionState, PatientPlaylistDetail, PrescriptionItem, ProgressRow, WorkoutSession } from '../../shared/types';
import { api, errorMessage } from '../lib/api';
import { formatClock, formatDuration, typeLabel } from '../lib/format';
import { ErrorBanner, Field, Modal, PageLoader, ProgressBar } from '../components/ui';
import { PipCharacter, pipRefresh, pipSay, pipWorkoutMode } from '../components/Pip';

type Phase = 'idle' | 'holding' | 'holdDone' | 'resting' | 'duration' | 'durationDone' | 'pacing' | 'exerciseDone' | 'allDone';
type CountdownKind = 'hold' | 'rest' | 'duration' | 'rep';
interface Countdown { kind: CountdownKind; endsAt: number; remainingMs: number; totalMs: number; }
interface WakeLockSentinelLike { release: () => Promise<void>; addEventListener: (type: string, listener: () => void) => void; }

const DEFAULT_SECONDS_PER_REP = 6;

/** Speak a short cue with the browser voice. Silent when speech is not supported. */
function speakText(text: string) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1;
    utterance.pitch = 1;
    window.speechSynthesis.speak(utterance);
  } catch {
    // Voice cues are optional; the timer still works without them.
  }
}

function stopSpeaking() {
  try {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
  } catch {
    // Ignore browsers that block speech.
  }
}

let chimeContext: AudioContext | null = null;

/** Play a short two-note chime to mark the end of rest. */
function playChime() {
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    chimeContext = chimeContext ?? new Ctor();
    const ctx = chimeContext;
    if (ctx.state === 'suspended') void ctx.resume();
    const now = ctx.currentTime;
    [660, 880].forEach((freq, index) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const at = now + index * 0.18;
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.18, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.18);
    });
  } catch {
    // Sound is optional.
  }
}
interface CompleteResult {
  session: WorkoutSession;
  routineTitle: string;
  xpGained: number;
  newlyUnlocked: string[];
  companion: CompanionState;
  alreadyFinished: boolean;
}

function progressFor(progress: ProgressRow[], itemId: string): ProgressRow | undefined {
  return progress.find((p) => p.prescriptionExerciseId === itemId);
}

export function WorkoutPage() {
  const { prescriptionId } = useParams();
  const navigate = useNavigate();

  const [session, setSession] = useState<WorkoutSession | null>(null);
  const [playlist, setPlaylist] = useState<PatientPlaylistDetail | null>(null);
  const [items, setItems] = useState<PrescriptionItem[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [currentIndex, setCurrentIndex] = useState(0);
  const [completedSets, setCompletedSets] = useState(0);
  const [currentSet, setCurrentSet] = useState(1);
  const [side, setSide] = useState<'left' | 'right'>('left');
  const [repInSide, setRepInSide] = useState(0);
  const [exerciseRepsDone, setExerciseRepsDone] = useState(0);
  const [phase, setPhase] = useState<Phase>('idle');
  const [countdown, setCountdown] = useState<Countdown | null>(null);
  const [paused, setPaused] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [finishOpen, setFinishOpen] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [note, setNote] = useState('');
  const [result, setResult] = useState<CompleteResult | null>(null);
  const [guided, setGuided] = useState(true);
  const [secondsPerRep, setSecondsPerRep] = useState(DEFAULT_SECONDS_PER_REP);
  const [guidedRest, setGuidedRest] = useState(30);

  const countdownRef = useRef<Countdown | null>(null);
  const pausedRef = useRef(false);
  const phaseRef = useRef<Phase>('idle');
  const guidedRef = useRef(guided);
  const secondsPerRepRef = useRef(secondsPerRep);
  const guidedRestRef = useRef(guidedRest);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const handleTimerDoneRef = useRef<(kind: CountdownKind) => void>(() => undefined);
  const videoRef = useRef<HTMLVideoElement>(null);
  countdownRef.current = countdown;
  pausedRef.current = paused;
  phaseRef.current = phase;
  secondsPerRepRef.current = Math.max(1, Math.trunc(secondsPerRep) || DEFAULT_SECONDS_PER_REP);
  guidedRestRef.current = Math.max(0, Math.trunc(guidedRest) || 0);

  async function requestWakeLock() {
    try {
      const wakeLock = (navigator as unknown as { wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> } }).wakeLock;
      if (!wakeLock || wakeLockRef.current) return;
      const sentinel = await wakeLock.request('screen');
      wakeLockRef.current = sentinel;
      sentinel.addEventListener('release', () => {
        if (wakeLockRef.current === sentinel) wakeLockRef.current = null;
      });
    } catch {
      // Screen wake lock is not available on every browser. The timer still works.
    }
  }

  function releaseWakeLock() {
    const current = wakeLockRef.current;
    wakeLockRef.current = null;
    if (current) void current.release().catch(() => undefined);
  }

  useEffect(() => {
    pipWorkoutMode(true);
    return () => {
      pipWorkoutMode(false);
      stopSpeaking();
      releaseWakeLock();
    };
  }, []);

  // Re-acquire the wake lock when the patient returns to the tab during an active timer.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== 'visible' || pausedRef.current) return;
      if (phaseRef.current === 'pacing' || phaseRef.current === 'resting' || phaseRef.current === 'holding' || phaseRef.current === 'duration') {
        void requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    let active = true;
    async function start() {
      if (!prescriptionId) return;
      try {
        const [started, detail] = await Promise.all([
          api<{ session: WorkoutSession; playlist: { id: string; title: string } }>('/patient/workouts', { method: 'POST', body: { prescriptionId } }),
          api<{ playlist: PatientPlaylistDetail }>(`/patient/playlists/${prescriptionId}`),
        ]);
        if (!active) return;
        const nextItems = detail.playlist.items;
        setSession(started.session);
        setPlaylist(detail.playlist);
        setItems(nextItems);
        setElapsed(started.session.durationSeconds ?? 0);
        if (nextItems.length === 0) return;
        const firstIncomplete = nextItems.findIndex((it) => {
          const p = progressFor(started.session.progress, it.id);
          return !p || p.completedSets < it.sets;
        });
        if (firstIncomplete === -1) {
          setCurrentIndex(nextItems.length - 1);
          setCompletedSets(nextItems[nextItems.length - 1].sets);
          setCurrentSet(nextItems[nextItems.length - 1].sets);
          setPhase('allDone');
          return;
        }
        const item = nextItems[firstIncomplete];
        const saved = progressFor(started.session.progress, item.id);
        setCurrentIndex(firstIncomplete);
        setCompletedSets(saved?.completedSets ?? 0);
        setCurrentSet((saved?.completedSets ?? 0) + 1);
        setExerciseRepsDone(saved?.completedReps ?? 0);
        setSide('left');
        setRepInSide(0);
        setPhase('idle');
        pipSay('Let’s take it one step at a time!', 'encourage');
      } catch (e) {
        if (active) setLoadError(errorMessage(e));
      }
    }
    void start();
    return () => { active = false; };
  }, [prescriptionId]);

  const item = items[currentIndex];
  // Guided pace applies to repetition exercises. Hold and duration exercises keep their own timers.
  guidedRef.current = guided && item?.exerciseType === 'repetition';

  // Start the guided rest from the prescribed rest time, or 30 seconds when none was set.
  const itemId = item?.id;
  const itemRestSeconds = item?.restSeconds ?? 0;
  useEffect(() => {
    if (!itemId) return;
    setGuidedRest(itemRestSeconds > 0 ? itemRestSeconds : 30);
  }, [itemId, itemRestSeconds]);

  // Keep the demonstration video in step with the hold/duration/pace timer: play
  // while the timer runs, pause with the workout, and stop when time is up.
  const timerRunning = phase === 'holding' || phase === 'duration' || phase === 'pacing';
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (timerRunning && !paused) {
      const started = video.play();
      if (started) started.catch(() => undefined);
    } else if (!video.paused) {
      video.pause();
    }
  }, [timerRunning, paused, currentIndex]);

  // Accurate countdowns based on the wall clock.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const c = countdownRef.current;
      if (!c || pausedRef.current) return;
      const remaining = c.endsAt - Date.now();
      if (remaining <= 0) {
        setCountdown(null);
        handleTimerDoneRef.current(c.kind);
      } else {
        setCountdown((prev) => (prev && prev.kind === c.kind ? { ...prev, remainingMs: remaining } : prev));
      }
    }, 120);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!session || paused || result || finishOpen || phase === 'exerciseDone' || phase === 'allDone') return;
    const timer = window.setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [session, paused, result, finishOpen, phase]);

  handleTimerDoneRef.current = (kind: CountdownKind) => {
    if (kind === 'hold') {
      setPhase('holdDone');
    } else if (kind === 'duration') {
      setPhase('durationDone');
    } else if (kind === 'rep') {
      handleRepTimerDone();
    } else if (kind === 'rest') {
      if (guidedRef.current && item) {
        playChime();
        const upcoming = Math.min(item.sets, completedSets + 1);
        speakText(`Set ${upcoming}, begin`);
        setCurrentSet(upcoming);
        setSide('left');
        setRepInSide(0);
        beginGuidedRep('left', 1);
      } else {
        setCurrentSet((n) => n + 1);
        setSide('left');
        setRepInSide(0);
        setPhase('idle');
      }
    }
  };

  if (loadError) {
    return (
      <div className="workout-screen">
        <div className="workout-error card">
          <h1>We couldn’t open this workout</h1>
          <ErrorBanner message={loadError} />
          <Link to="/app/playlists" className="btn btn-primary">Back to my playlists</Link>
        </div>
      </div>
    );
  }
  if (!session || !playlist || !item) return <div className="workout-screen"><PageLoader /></div>;

  const isDuration = item.exerciseType === 'duration';
  const isHold = item.exerciseType === 'hold';
  const perSetTotal = repsPerSetTotal(item);
  const sideTarget = item.sides ? (side === 'left' ? (item.leftReps ?? 0) : (item.rightReps ?? 0)) : (item.repsPerSet ?? 0);
  const nextItem = items[currentIndex + 1] ?? null;
  const savedProgress = progressFor(session.progress, item.id);
  const displaySet = phase === 'resting' ? Math.min(item.sets, completedSets + 1) : currentSet;
  const exerciseDone = phase === 'exerciseDone' || phase === 'allDone';
  const totalCountdownMs = countdown?.totalMs ?? 1;
  const remainingFraction = countdown ? Math.max(0, Math.min(1, countdown.remainingMs / totalCountdownMs)) : 0;
  const completeExercisesCount = items.filter((it, idx) => idx < currentIndex || (idx === currentIndex && item && (phase === 'exerciseDone' || phase === 'allDone'))).length;
  const completionPct = items.length > 0 ? (completeExercisesCount / items.length) * 100 : 0;

  function resetExerciseState() {
    stopSpeaking();
    setCompletedSets(0);
    setCurrentSet(1);
    setSide('left');
    setRepInSide(0);
    setExerciseRepsDone(0);
    setPhase('idle');
    setCountdown(null);
    setPaused(false);
  }

  /** Speak the rep number and start the seconds-per-rep countdown for the guided pace. */
  function beginGuidedRep(sideValue: 'left' | 'right', repNumber: number) {
    if (!item) return;
    const totalMs = Math.max(1, Math.trunc(secondsPerRepRef.current) || DEFAULT_SECONDS_PER_REP) * 1000;
    setSide(sideValue);
    setCountdown({ kind: 'rep', endsAt: Date.now() + totalMs, remainingMs: totalMs, totalMs });
    setPhase('pacing');
    speakText(String(repNumber));
    void requestWakeLock();
    const video = videoRef.current;
    if (video) {
      try {
        video.currentTime = 0;
      } catch {
        /* metadata may not be ready yet */
      }
    }
  }

  function startGuidedSet() {
    if (!item || saving || paused) return;
    setSide('left');
    setRepInSide(0);
    beginGuidedRep('left', 1);
    pipSay('Guided pace on. Follow the count and move at a pace that feels comfortable.', 'encourage');
  }

  /** Called when one guided rep countdown finishes. */
  function handleRepTimerDone() {
    if (!item || pausedRef.current) return;
    const next = repInSide + 1;
    setExerciseRepsDone((v) => v + 1);
    if (next >= sideTarget) {
      if (item.sides && side === 'left' && (item.rightReps ?? 0) > 0) {
        setRepInSide(0);
        beginGuidedRep('right', 1);
        return;
      }
      setRepInSide(0);
      void finishSet(true);
    } else {
      setRepInSide(next);
      beginGuidedRep(side, next + 1);
    }
  }

  async function finishSet(guidedAuto = false) {
    if (!session || !item || saving || paused) return;
    const nextCompleted = completedSets + 1;
    const repsToSave = isDuration ? 0 : nextCompleted * perSetTotal;
    const secondsToSave = isDuration ? nextCompleted * (item.durationSeconds ?? 0) : 0;
    const guidedMode = guidedAuto && guidedRef.current && !isDuration;
    setSaving(true);
    setActionError(null);
    try {
      const res = await api<{ progress: ProgressRow }>(`/patient/workouts/${session.id}/progress`, {
        method: 'PATCH',
        body: {
          prescriptionExerciseId: item.id,
          completedSets: nextCompleted,
          completedReps: repsToSave,
          completedSeconds: secondsToSave,
          elapsedSeconds: elapsed,
        },
      });
      setSession((prev) => {
        if (!prev) return prev;
        const others = prev.progress.filter((p) => p.prescriptionExerciseId !== item.id);
        return { ...prev, progress: [...others, res.progress] };
      });
      setCompletedSets(nextCompleted);
      setExerciseRepsDone(repsToSave);
      setRepInSide(0);
      setSide('left');
      setCountdown(null);
      if (nextCompleted < item.sets) {
        const restSeconds = guidedMode ? guidedRestRef.current : item.restSeconds;
        if (restSeconds > 0) {
          const totalMs = restSeconds * 1000;
          setPhase('resting');
          setCountdown({ kind: 'rest', endsAt: Date.now() + totalMs, remainingMs: totalMs, totalMs });
          if (guidedMode) {
            setCurrentSet(nextCompleted + 1);
            speakText('Rest');
            pipSay('Nice work! Rest now. The next set starts by itself when the timer ends.', 'encourage');
          } else {
            pipSay('Nice work! Take your prescribed rest.', 'encourage');
          }
        } else if (guidedMode) {
          setCurrentSet(nextCompleted + 1);
          beginGuidedRep('left', 1);
        } else {
          setCurrentSet(nextCompleted + 1);
          setPhase('idle');
        }
      } else {
        setPhase('exerciseDone');
        if (guidedAuto) {
          stopSpeaking();
          speakText('Exercise complete. Well done.');
        }
        pipSay('One step closer! Well done!', 'cheer');
      }
    } catch (e) {
      setActionError(errorMessage(e));
      if (guidedAuto) {
        setPhase('idle');
        pipSay('That set was not saved yet. Check your connection and try again.', 'encourage');
      }
    } finally {
      setSaving(false);
    }
  }

  function confirmRep() {
    if (!item || saving || paused || (phase !== 'idle' && phase !== 'holdDone')) return;
    const next = repInSide + 1;
    setExerciseRepsDone((v) => v + 1);
    if (next >= sideTarget) {
      if (item.sides && side === 'left' && (item.rightReps ?? 0) > 0) {
        setSide('right');
        setRepInSide(0);
        setPhase('idle');
        pipSay('Lovely. Now the other side, at your own pace.', 'encourage');
        return;
      }
      setRepInSide(0);
      void finishSet();
    } else {
      setRepInSide(next);
      if (isHold) setPhase('idle');
    }
  }

  function startTimed(kind: 'hold' | 'duration') {
    if (!item || saving || paused || phase !== 'idle') return;
    const totalMs = (kind === 'hold' ? (item.holdSeconds ?? 0) : (item.durationSeconds ?? 0)) * 1000;
    if (totalMs <= 0) return;
    const video = videoRef.current;
    if (video) {
      try {
        video.currentTime = 0;
      } catch {
        /* metadata may not be ready yet; play still starts from the beginning */
      }
    }
    setCountdown({ kind, endsAt: Date.now() + totalMs, remainingMs: totalMs, totalMs });
    setPhase(kind === 'hold' ? 'holding' : 'duration');
    void requestWakeLock();
  }

  function togglePause() {
    if (result || phase === 'exerciseDone' || phase === 'allDone') return;
    if (!paused) {
      if (countdown) {
        const remainingMs = Math.max(0, countdown.endsAt - Date.now());
        setCountdown({ ...countdown, remainingMs, endsAt: Date.now() + remainingMs });
      }
      stopSpeaking();
      setPaused(true);
    } else {
      if (countdown) setCountdown({ ...countdown, endsAt: Date.now() + countdown.remainingMs });
      setPaused(false);
      if (phase === 'pacing') speakText(String(repInSide + 1));
    }
  }

  function goNext() {
    if (currentIndex + 1 >= items.length) {
      setPhase('allDone');
      pipSay('Yay! You completed today’s routine!', 'cheer');
      return;
    }
    setCurrentIndex(currentIndex + 1);
    resetExerciseState();
  }

  async function submitFinish() {
    if (!session || finishing) return;
    setFinishing(true);
    setActionError(null);
    try {
      const res = await api<CompleteResult>(`/patient/workouts/${session.id}/complete`, {
        method: 'POST',
        body: { durationSeconds: elapsed, note: note.trim(), endEarly: phase !== 'allDone' },
      });
      setResult(res);
      setFinishOpen(false);
      pipRefresh();
      if (res.session.status === 'completed') pipSay('Yay! You completed today’s routine!', 'cheer');
      else if (res.session.status === 'partial') pipSay('Progress saved. I’m glad you made a little time for yourself.', 'cheer');
      else pipSay('That’s okay. Come back whenever you’re ready.', 'encourage');
    } catch (e) {
      setActionError(errorMessage(e));
      setFinishOpen(false);
    } finally {
      setFinishing(false);
    }
  }

  if (result) {
    const completed = result.session.status === 'completed';
    const unlockedNames = result.newlyUnlocked.map((id) => ACCESSORY_CATALOG.find((a) => a.id === id)?.name).filter(Boolean);
    return (
      <div className="workout-screen workout-result-screen">
        <div className="workout-result card">
          <div className="result-pip"><PipCharacter size={170} accessory={result.companion.equippedAccessory} expression={completed ? 'cheer' : 'encourage'} className={completed ? 'pip-cheer-anim' : ''} /></div>
          <span className="eyebrow">{completed ? 'Routine complete' : result.session.status === 'partial' ? 'Progress saved' : 'Session closed'}</span>
          <h1>{completed ? 'Yay! You completed today’s routine!' : result.session.status === 'partial' ? 'Every little bit counts.' : 'Whenever you’re ready, we can start again.'}</h1>
          <p className="result-sub">
            {completed
              ? `“${result.routineTitle}” is safely recorded. Pip is doing a happy little spin for you.`
              : result.session.status === 'partial'
                ? 'What you completed has been saved. Pip is glad you made some time for yourself today.'
                : 'Nothing was recorded as completed this time. No guilt, no lost progress. Your routine will be here when you return.'}
          </p>
          <div className="result-stats">
            <div><strong>{formatDuration(result.session.durationSeconds)}</strong><small>time with exercises</small></div>
            <div><strong>{result.session.completedExercises}/{result.session.totalExercises}</strong><small>exercises completed</small></div>
            <div><strong>+{result.xpGained} XP</strong><small>Pip level {result.companion.level}</small></div>
          </div>
          {unlockedNames.length > 0 && (
            <div className="result-unlock"><Sparkles size={16} /> New for Pip: {unlockedNames.join(', ')} — equip it from your profile.</div>
          )}
          <div className="result-actions">
            <Link to="/app" className="btn btn-primary btn-lg">Back to home</Link>
            <Link to="/app/reports" className="btn btn-ghost">See my reports</Link>
            <Link to="/app/playlists" className="btn btn-ghost">My playlists</Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="workout-screen">
      <header className="workout-topbar">
        <Link to="/app/playlists" className="workout-exit" aria-label="Leave workout and return to playlists"><ArrowLeft size={18} /> <span>Exit</span></Link>
        <div className="workout-title-block">
          <span className="workout-routine-name">{playlist.title}</span>
          <span className="workout-elapsed"><Clock size={14} /> {formatClock(elapsed)}</span>
        </div>
        <div className="workout-top-actions">
          <button type="button" className={`btn btn-sm ${paused ? 'btn-primary' : 'btn-ghost'}`} onClick={togglePause} disabled={exerciseDone}>
            {paused ? <><Play size={15} fill="currentColor" /> Resume</> : <><Pause size={15} /> Pause</>}
          </button>
          <button type="button" className="btn btn-soft btn-sm" onClick={() => { if (!paused) togglePause(); setFinishOpen(true); }} disabled={saving || finishing}>
            Finish workout
          </button>
        </div>
      </header>

      <div className="workout-progress-strip">
        <div className="workout-progress-labels">
          <span>Exercise {Math.min(currentIndex + 1, items.length)} of {items.length}</span>
          <span>{Math.round(completionPct)}% complete</span>
        </div>
        <ProgressBar value={completionPct} tone="lavender" label="Workout completion" />
        <div className="workout-dots">
          {items.map((it, idx) => (
            <span key={it.id} className={`workout-dot ${idx < currentIndex || (idx === currentIndex && exerciseDone) ? 'is-done' : idx === currentIndex ? 'is-current' : ''}`} title={it.name}>
              {idx < currentIndex || (idx === currentIndex && exerciseDone) ? <Check size={12} /> : idx + 1}
            </span>
          ))}
        </div>
      </div>

      {paused && <div className="paused-banner" role="status"><Pause size={16} /> Paused — take your time. Nothing is counting down while you rest.</div>}
      <ErrorBanner message={actionError} />

      {phase === 'allDone' ? (
        <div className="workout-complete-panel card">
          <PipCharacter size={116} accessory="sprout" expression="cheer" className="pip-cheer-anim" />
          <h2>All exercises done!</h2>
          <p>You confirmed every prescribed exercise. Tap below to save your finished workout and celebrate with Pip.</p>
          <button type="button" className="btn btn-primary btn-lg" onClick={() => setFinishOpen(true)}><CheckCircle2 size={18} /> Complete routine</button>
        </div>
      ) : (
        <main className="workout-main">
          <section className="workout-media-card card">
            <div className="workout-video-wrap">
              {item.video ? (
                <video ref={videoRef} key={item.id} className="workout-video" controls playsInline loop preload="metadata" src={`/api/videos/${item.video.id}`}>
                  Your browser cannot play this video.
                </video>
              ) : (
                <div className="video-placeholder workout-placeholder">
                  <Video size={30} />
                  <span>No demonstration video</span>
                  <small>Follow the written instructions from your physiotherapist.</small>
                </div>
              )}
            </div>
            <div className="workout-media-meta">
              <span className="tag tag-lavender">{typeLabel[item.exerciseType]}</span>
              <span className="tag">Set by {playlist.physioName}</span>
              {item.video && <span className="tag"><Video size={12} /> Demonstration</span>}
            </div>
            {item.description && <p className="workout-desc">{item.description}</p>}
            <div className="instruction-box">
              <h4>Your physiotherapist’s instructions</h4>
              <p>{item.instructions}</p>
            </div>
            {item.notes && <div className="instruction-box note-box"><h4>Extra notes</h4><p>{item.notes}</p></div>}
          </section>

          <section className="workout-control-card card">
            <div className="workout-exercise-head">
              <span className="eyebrow">Current exercise</span>
              <h1>{item.name}</h1>
              <div className="workout-head-tags">
                <span><Dumbbell size={14} /> {completedSets} of {item.sets} set{item.sets === 1 ? '' : 's'} done</span>
                {item.restSeconds > 0 && <span><Timer size={14} /> Rest {item.restSeconds}s after each set</span>}
              </div>
            </div>

            {phase === 'exerciseDone' ? (
              <div className="exercise-done-box">
                <div className="done-check"><CheckCircle2 size={30} /></div>
                <h2>Exercise complete</h2>
                <p>You confirmed all {item.sets} set{item.sets === 1 ? '' : 's'} of {item.name}.</p>
                <button type="button" className="btn btn-primary btn-lg" onClick={goNext} disabled={saving}>
                  {nextItem ? <>Next exercise <ChevronRight size={18} /></> : <>See my finished routine <Sparkles size={17} /></>}
                </button>
                {nextItem && (
                  <div className="next-up">
                    <span>Next up</span>
                    <strong>{nextItem.name}</strong>
                    <small>{nextItem.sets} set{nextItem.sets === 1 ? '' : 's'} · {nextItem.restSeconds > 0 ? `rest ${nextItem.restSeconds}s` : 'no rest'}</small>
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className="current-prescription">
                  <div className="cp-cell"><small>Set</small><strong>{displaySet} <span>/ {item.sets}</span></strong></div>
                  {item.sides ? (
                    <>
                      <div className={`cp-cell ${side === 'left' ? 'is-active' : ''}`}><small>Side</small><strong>{side === 'left' ? 'Left' : 'Right'}</strong></div>
                      <div className="cp-cell"><small>{side === 'left' ? 'Left reps' : 'Right reps'}</small><strong>{repInSide} <span>/ {sideTarget}</span></strong></div>
                    </>
                  ) : isDuration ? (
                    <div className="cp-cell"><small>Duration</small><strong>{item.durationSeconds}s</strong></div>
                  ) : (
                    <div className="cp-cell"><small>Reps this set</small><strong>{repInSide} <span>/ {sideTarget}</span></strong></div>
                  )}
                  {isHold && <div className="cp-cell"><small>Hold each rep</small><strong>{item.holdSeconds}s</strong></div>}
                </div>

                {item.sides && (item.leftReps ?? 0) === 0 && side === 'left' && (
                  <p className="field-hint">No left-side reps were prescribed. Finish this set to continue.</p>
                )}

                {/* Active timer / rest / hold / duration states */}
                {(phase === 'resting' || phase === 'holding' || phase === 'duration' || phase === 'pacing') && countdown && (
                  <div className={`timer-stage timer-${countdown.kind}`}>
                    <span className="timer-label">
                      {countdown.kind === 'rest'
                        ? `Rest — before set ${Math.min(item.sets, completedSets + 1)}`
                        : countdown.kind === 'hold'
                          ? `Hold — ${side} rep ${repInSide + 1} of ${sideTarget}`
                          : countdown.kind === 'rep'
                            ? `${item.sides ? `${side === 'left' ? 'Left' : 'Right'} side · ` : ''}Rep ${repInSide + 1} of ${sideTarget} — ${secondsPerRep}s per rep`
                            : `Keep going — set ${currentSet} of ${item.sets}`}
                    </span>
                    <div className="timer-ring">
                      <svg viewBox="0 0 160 160" width="160" height="160" aria-hidden="true">
                        <circle cx="80" cy="80" r="68" fill="none" stroke="rgba(39,37,43,0.08)" strokeWidth="10" />
                        <circle cx="80" cy="80" r="68" fill="none" stroke={countdown.kind === 'rest' ? '#5d9a82' : countdown.kind === 'hold' || countdown.kind === 'rep' ? '#8c7ac9' : '#d98f64'} strokeWidth="10" strokeLinecap="round" strokeDasharray={2 * Math.PI * 68} strokeDashoffset={2 * Math.PI * 68 * (1 - remainingFraction)} transform="rotate(-90 80 80)" />
                      </svg>
                      <div className="timer-number">{formatClock(countdown.remainingMs / 1000)}</div>
                    </div>
                    <p className="timer-note">
                      {countdown.kind === 'rest'
                        ? 'Follow your rest. Pause if you need more time.'
                        : countdown.kind === 'hold'
                          ? 'Hold steady at a comfortable level. Stop if you feel pain.'
                          : countdown.kind === 'rep'
                            ? 'Move at your own comfortable pace. Pause at any time. Stop if you feel pain.'
                            : 'Keep following your physiotherapist’s instructions. Pause at any time.'}
                    </p>
                    {paused && <span className="tag tag-peach">Paused</span>}
                  </div>
                )}

                {phase === 'holdDone' && (
                  <div className="rep-prompt">
                    <div className="prompt-icon tone-mint"><Check size={24} /></div>
                    <h3>Hold complete — {side} side</h3>
                    <p>Confirm this repetition to count it. If it felt uncomfortable, pause and check your instructions.</p>
                    <button type="button" className="btn btn-primary btn-lg" onClick={confirmRep} disabled={saving || paused}>
                      <Check size={18} /> Confirm rep {repInSide + 1} of {sideTarget}
                    </button>
                  </div>
                )}

                {phase === 'durationDone' && (
                  <div className="rep-prompt">
                    <div className="prompt-icon tone-mint"><Check size={24} /></div>
                    <h3>Duration complete</h3>
                    <p>Confirm this set to save it and continue.</p>
                    <button type="button" className="btn btn-primary btn-lg" onClick={() => void finishSet()} disabled={saving || paused}>
                      <Check size={18} /> Confirm set complete
                    </button>
                  </div>
                )}

                {phase === 'idle' && (
                  <>
                    {!isDuration && !isHold && (
                      <div className="pace-panel card">
                        <label className="check-row">
                          <input type="checkbox" checked={guided} disabled={paused || saving} onChange={(e) => setGuided(e.target.checked)} />
                          <span>Guided pace — speaks each rep number, times every rep and runs the rest between sets</span>
                        </label>
                        {guided && (
                          <div className="form-grid pace-grid">
                            <Field label="Seconds per rep" hint="Time one full rep, for example 3 seconds up and 3 seconds down = 6.">
                              <input
                                className="input"
                                type="number"
                                min={1}
                                max={30}
                                value={secondsPerRep}
                                disabled={paused || saving}
                                onChange={(e) => setSecondsPerRep(Math.max(1, Math.min(30, Number(e.target.value) || 1)))}
                              />
                            </Field>
                            <Field
                              label="Rest between sets (seconds)"
                              hint={item.restSeconds > 0 ? `Your physiotherapist prescribed ${item.restSeconds}s. You can change it here.` : 'Choose how long you want to rest between sets.'}
                            >
                              <input
                                className="input"
                                type="number"
                                min={0}
                                max={600}
                                value={guidedRest}
                                disabled={paused || saving}
                                onChange={(e) => setGuidedRest(Math.max(0, Math.min(600, Number(e.target.value) || 0)))}
                              />
                            </Field>
                          </div>
                        )}
                      </div>
                    )}
                    <div className="workout-primary-action">
                      {isDuration ? (
                        <>
                          <p className="action-hint">When you are ready, start the {item.durationSeconds}-second timer for set {currentSet}.</p>
                          <button type="button" className="btn btn-primary btn-xl" onClick={() => startTimed('duration')} disabled={paused || saving}>
                            <Play size={22} fill="currentColor" /> Start {item.durationSeconds}s set
                          </button>
                        </>
                      ) : isHold ? (
                        <>
                          <p className="action-hint">
                            {item.sides ? `${side === 'left' ? 'Left' : 'Right'} side · ` : ''}Rep {repInSide + 1} of {sideTarget}: hold for {item.holdSeconds} seconds, then confirm the rep.
                          </p>
                          <button type="button" className="btn btn-primary btn-xl" onClick={() => startTimed('hold')} disabled={paused || saving}>
                            <Timer size={21} /> Start {item.holdSeconds}s hold
                          </button>
                        </>
                      ) : guided ? (
                        <>
                          <p className="action-hint">
                            {item.sides ? `${side === 'left' ? 'Left' : 'Right'} side · ` : ''}Set {currentSet} of {item.sets}. Press start and follow the spoken count: one rep takes {secondsPerRep} seconds.
                          </p>
                          <button type="button" className="btn btn-primary btn-xl rep-button" onClick={startGuidedSet} disabled={paused || saving}>
                            <Play size={22} fill="currentColor" /> Start guided pace · set {currentSet}
                          </button>
                        </>
                      ) : (
                        <>
                          <p className="action-hint">
                            {item.sides ? `${side === 'left' ? 'Left' : 'Right'} side · ` : ''}Tap after each completed repetition. You are on rep {repInSide + 1} of {sideTarget} for this {item.sides ? 'side' : 'set'}.
                          </p>
                          <button type="button" className="btn btn-primary btn-xl rep-button" onClick={confirmRep} disabled={paused || saving}>
                            <RotateCcw size={21} /> Confirm rep +1
                          </button>
                        </>
                      )}
                    </div>
                  </>
                )}

                <div className="rep-dots" aria-label={`${repInSide} of ${sideTarget} repetitions confirmed`}>
                  {Array.from({ length: Math.min(sideTarget, 40) }, (_, i) => (
                    <span key={i} className={`rep-dot ${i < repInSide ? 'is-filled' : ''}`} />
                  ))}
                  {sideTarget > 40 && <small>+{sideTarget - 40}</small>}
                </div>

                {nextItem && (
                  <div className="next-up next-up-inline">
                    <span>Next up</span>
                    <strong>{nextItem.name}</strong>
                    <small>{nextItem.sets} set{nextItem.sets === 1 ? '' : 's'} · {summaryForNext(nextItem)}</small>
                  </div>
                )}
                {!nextItem && (
                  <div className="next-up next-up-inline">
                    <span>Last exercise</span>
                    <strong>You’re on the final one</strong>
                    <small>Finish at your own pace. Your progress is saved after every set.</small>
                  </div>
                )}
              </>
            )}
          </section>

          <WorkoutPipCoach
            phase={phase}
            paused={paused}
            itemName={item.name}
            side={side}
            sideTarget={sideTarget}
            exerciseType={item.exerciseType}
            holdSeconds={item.holdSeconds ?? item.durationSeconds ?? null}
          />
        </main>
      )}

      {finishOpen && (
        <Modal
          title={phase === 'allDone' ? 'Complete today’s routine' : 'Finish workout early?'}
          onClose={() => { if (!finishing) setFinishOpen(false); }}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => { setFinishOpen(false); if (paused && phase !== 'allDone') togglePause(); }} disabled={finishing}>Keep going</button>
              <button type="button" className="btn btn-primary" onClick={() => void submitFinish()} disabled={finishing}>{finishing ? 'Saving…' : phase === 'allDone' ? 'Save completed routine' : 'Save my progress'}</button>
            </>
          }
        >
          <p className="modal-text">
            {phase === 'allDone'
              ? 'All prescribed exercises are confirmed complete. This will be saved in your reports and earn XP for Pip.'
              : 'Only the sets you already confirmed will be saved. Your workout will be marked as partial — never lost, never a failure. You can start again whenever you like.'}
          </p>
          <label className="field finish-note-field">
            <span className="field-label">Add a note for yourself <span className="optional">optional</span></span>
            <textarea className="input textarea" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="How did this feel? Anything you want to remember?" />
          </label>
          <div className="finish-summary">
            <span><Clock size={15} /> {formatClock(elapsed)} elapsed</span>
            <span><Dumbbell size={15} /> {completeExercisesCount}/{items.length} exercises confirmed</span>
          </div>
        </Modal>
      )}
    </div>
  );
}

const COACH_LINES: Record<Phase, string[]> = {
  idle: [
    'You showed up. That already counts.',
    'One calm rep at a time. I am right here.',
    'Breathe with me. Start when you feel ready.',
    'Follow your physiotherapist’s plan at your own pace.',
  ],
  holding: [
    'Hold steady. You are doing great!',
    'Slow breath in… and out.',
    'Strong and steady. I am dancing with you!',
    'Keep breathing. Stop if you feel pain.',
  ],
  holdDone: [
    'Hold complete. Lovely control!',
    'That hold looked steady. Confirm it when ready.',
    'One good rep done. Be proud of that.',
  ],
  resting: [
    'Rest is part of the plan. Take your time.',
    'Shake it out gently. I will keep you company.',
    'Nice work. Breathe and get ready for the next set.',
  ],
  pacing: [
    'Follow the count. Move at your own comfortable pace.',
    'One rep at a time. I am counting with you!',
    'Breathe with each rep. Pause any time you need.',
    'Nice and steady. Stop if you feel pain.',
  ],
  duration: [
    'Keep going at a comfortable pace.',
    'Slow, easy breaths. You are doing well.',
    'I am right here, dancing along!',
    'Pause any time you need. No rush.',
  ],
  durationDone: [
    'Timer done. Wonderful effort!',
    'You stayed with it. Confirm the set when ready.',
  ],
  exerciseDone: [
    'That is a whole exercise done. Hooray!',
    'Look at you go! Ready for the next one when you are.',
    'You are making lovely progress. One step at a time.',
  ],
  allDone: [
    'You did it! I am doing a happy dance for you!',
    'Every prescribed exercise confirmed. What a lovely effort!',
  ],
};

function WorkoutPipCoach({
  phase, paused, itemName, side, sideTarget, exerciseType, holdSeconds,
}: {
  phase: Phase;
  paused: boolean;
  itemName: string;
  side: 'left' | 'right';
  sideTarget: number;
  exerciseType: PrescriptionItem['exerciseType'];
  holdSeconds: number | null;
}) {
  const [accessory, setAccessory] = useState<AccessoryId>('sprout');
  const [tick, setTick] = useState(0);
  const [override, setOverride] = useState<string | null>(null);
  const overrideRef = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    api<CompanionState>('/companion')
      .then((c) => { if (active) setAccessory(c.equippedAccessory); })
      .catch(() => { /* companion decoration is optional */ });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    setOverride(null);
    setTick(0);
  }, [phase, paused]);

  useEffect(() => {
    if (paused) return undefined;
    const timer = window.setInterval(() => setTick((value) => value + 1), 5200);
    return () => window.clearInterval(timer);
  }, [paused, phase]);

  useEffect(() => {
    const onSay = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string }>).detail;
      if (!detail?.message) return;
      setOverride(detail.message);
      if (overrideRef.current) window.clearTimeout(overrideRef.current);
      overrideRef.current = window.setTimeout(() => setOverride(null), 4800);
    };
    window.addEventListener('pip:say', onSay);
    return () => {
      window.removeEventListener('pip:say', onSay);
      if (overrideRef.current) window.clearTimeout(overrideRef.current);
    };
  }, []);

  const lines = COACH_LINES[phase] ?? COACH_LINES.idle;
  const message = override ?? (paused ? 'Paused. Take all the time you need. I will wait right here.' : lines[tick % lines.length]);
  const celebrating = phase === 'exerciseDone' || phase === 'allDone';
  const sideHint = exerciseType !== 'duration' && sideTarget > 0
    ? `${side === 'left' ? 'Left' : 'Right'} side · rep ${Math.min(sideTarget, 1)}–${sideTarget}${exerciseType === 'hold' && holdSeconds ? ` · ${holdSeconds}s hold` : ''}`
    : null;

  return (
    <aside className={`workout-pip-rail card ${paused ? 'is-paused' : ''}`} aria-label="Pip encourages you">
      <div className="workout-pip-stage">
        <span className="pip-note pip-note-a" aria-hidden="true">♪</span>
        <span className="pip-note pip-note-b" aria-hidden="true">✧</span>
        <span className="pip-note pip-note-c" aria-hidden="true">♫</span>
        <PipCharacter
          size={104}
          accessory={accessory}
          expression={paused ? 'encourage' : celebrating ? 'cheer' : 'happy'}
          className={paused ? 'pip-dance-paused' : celebrating ? 'pip-dance pip-dance-big' : 'pip-dance'}
        />
      </div>
      <span className="eyebrow"><Sparkles size={12} /> Pip says</span>
      <p className="workout-pip-message" role="status" aria-live="polite">{message}</p>
      <span className="workout-pip-caption">
        {paused ? 'Taking a calm pause with you' : celebrating ? 'Doing a happy dance for you!' : 'Dancing along with you'}
      </span>
      {sideHint && <span className="workout-pip-side">{itemName} · {sideHint}</span>}
    </aside>
  );
}

function summaryForNext(item: PrescriptionItem): string {
  if (item.exerciseType === 'duration') return `${item.durationSeconds}s per set`;
  if (item.sides) return `${item.leftReps} left + ${item.rightReps} right${item.exerciseType === 'hold' ? ` · ${item.holdSeconds}s hold` : ''}`;
  return `${item.repsPerSet} reps${item.exerciseType === 'hold' ? ` · ${item.holdSeconds}s hold` : ''}`;
}
