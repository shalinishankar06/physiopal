import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Sparkles, X } from 'lucide-react';
import { ACCESSORY_CATALOG, accessoryById } from '../../shared/constants';
import type { AccessoryId, CompanionState } from '../../shared/types';
import { api } from '../lib/api';
import { ProgressBar } from './ui';

export type PipExpression = 'idle' | 'happy' | 'wave' | 'cheer' | 'encourage' | 'sleepy';

export function pipSay(message: string, expression: PipExpression = 'happy') {
  window.dispatchEvent(new CustomEvent('pip:say', { detail: { message, expression } }));
}
export function pipRefresh() {
  window.dispatchEvent(new Event('pip:refresh'));
}
export function pipWorkoutMode(on: boolean) {
  window.dispatchEvent(new CustomEvent('pip:workout', { detail: { on } }));
}

/** An original little companion: Pip, a soft lavender blob with a cream tummy. */
export function PipCharacter({ size = 64, accessory = 'sprout', expression = 'idle', className = '' }: {
  size?: number; accessory?: AccessoryId; expression?: PipExpression; className?: string;
}) {
  const happyEyes = expression === 'happy' || expression === 'cheer' || expression === 'encourage';
  return (
    <svg
      className={`pip-svg pip-expr-${expression} ${className}`}
      width={size}
      height={size * 1.08}
      viewBox="0 0 200 216"
      role="img"
      aria-label={`Pip the companion, feeling ${expression}`}
    >
      <ellipse cx="100" cy="201" rx="46" ry="7" fill="rgba(39,37,43,0.10)" />
      {/* feet */}
      <ellipse cx="76" cy="192" rx="17" ry="9" fill="#e8a880" />
      <ellipse cx="124" cy="192" rx="17" ry="9" fill="#e8a880" />
      {/* body */}
      <path d="M100 20C144 20 170 58 170 108c0 49-29 82-70 82s-70-33-70-82C30 58 56 20 100 20Z" fill="#cbbef0" />
      <path d="M100 24c40 0 66 35 66 84 0 21-5 40-14 54-14 12-32 22-52 22s-38-10-52-22c-9-14-14-33-14-54 0-49 26-84 66-84Z" fill="#d7ccf5" opacity="0.55" />
      {/* tummy */}
      <ellipse cx="100" cy="138" rx="42" ry="45" fill="#fbf3e6" />
      {/* cheeks */}
      <ellipse cx="63" cy="127" rx="11" ry="6.5" fill="#f6c7b3" opacity="0.8" />
      <ellipse cx="137" cy="127" rx="11" ry="6.5" fill="#f6c7b3" opacity="0.8" />
      {/* eyes */}
      <g className="pip-eyes">
        {happyEyes ? (
          <>
            <path d="M67 104q11-14 22 0" stroke="#27252b" strokeWidth="5.5" fill="none" strokeLinecap="round" />
            <path d="M111 104q11-14 22 0" stroke="#27252b" strokeWidth="5.5" fill="none" strokeLinecap="round" />
          </>
        ) : expression === 'sleepy' ? (
          <>
            <path d="M68 105q10 8 20 0" stroke="#27252b" strokeWidth="4.5" fill="none" strokeLinecap="round" />
            <path d="M112 105q10 8 20 0" stroke="#27252b" strokeWidth="4.5" fill="none" strokeLinecap="round" />
          </>
        ) : (
          <>
            <ellipse cx="78" cy="103" rx="9" ry="11" fill="#27252b" />
            <ellipse cx="122" cy="103" rx="9" ry="11" fill="#27252b" />
            <circle cx="81" cy="99" r="3.2" fill="#fffdf9" />
            <circle cx="125" cy="99" r="3.2" fill="#fffdf9" />
            <circle cx="75" cy="108" r="1.6" fill="#fffdf9" opacity="0.7" />
            <circle cx="119" cy="108" r="1.6" fill="#fffdf9" opacity="0.7" />
          </>
        )}
      </g>
      {/* mouth */}
      {expression === 'cheer' ? (
        <path d="M88 124q12 16 24 0Z" fill="#e07f76" stroke="#27252b" strokeWidth="2.5" strokeLinejoin="round" />
      ) : expression === 'encourage' ? (
        <ellipse cx="100" cy="128" rx="6" ry="7" fill="#e07f76" stroke="#27252b" strokeWidth="2.5" />
      ) : expression === 'sleepy' ? (
        <ellipse cx="100" cy="128" rx="4" ry="5" fill="#e07f76" opacity="0.8" />
      ) : (
        <path d="M89 124q11 10 22 0" stroke="#27252b" strokeWidth="3" fill="none" strokeLinecap="round" />
      )}
      {/* arms */}
      <g className={expression === 'wave' ? 'pip-arm pip-arm-wave' : 'pip-arm'}>
        <path d="M36 128c-12 4-16 18-8 28 4 4 10 3 14-2 5-7 6-18 3-26Z" fill="#cbbef0" />
      </g>
      <path d="M164 128c12 4 16 18 8 28-4 4-10 3-14-2-5-7-6-18-3-26Z" fill="#cbbef0" />
      {/* accessories */}
      {accessory === 'sprout' && (
        <g>
          <path d="M100 22c0-9 2-16 8-21" stroke="#5d9a82" strokeWidth="4" fill="none" strokeLinecap="round" />
          <path d="M108 8c8-7 17-6 20-4-2 8-9 13-20 4Z" fill="#8fc7ae" />
          <path d="M106 14c-7-5-14-4-17-2 2 6 8 10 17 2Z" fill="#5d9a82" />
        </g>
      )}
      {accessory === 'scarf' && (
        <g>
          <path d="M56 142q44 22 88 0v14q-44 24-88 0Z" fill="#9cc9b5" />
          <path d="M126 154q10 2 14 18l-14 4q-4-12-6-20Z" fill="#84b8a1" />
          <path d="M60 147q40 18 80 0" stroke="#d9ede3" strokeWidth="2" fill="none" opacity="0.7" />
        </g>
      )}
      {accessory === 'star-cap' && (
        <g>
          <path d="M52 58q48-52 98 0-48-20-98 0Z" fill="#6f7bb8" />
          <path d="M48 58q52 20 106 0l-4 12q-50 16-98 0Z" fill="#f7e5c2" />
          <path d="M100 42l4.5 9.5 10.5 1.5-7.6 7.4 1.8 10.4-9.2-4.8-9.2 4.8 1.8-10.4-7.6-7.4 10.5-1.5Z" fill="#f4cf7a" />
        </g>
      )}
      {accessory === 'headphones' && (
        <g>
          <path d="M42 102c0-58 116-58 116 0" stroke="#7a76a8" strokeWidth="9" fill="none" strokeLinecap="round" />
          <rect x="30" y="94" width="22" height="42" rx="10" fill="#8c7ac9" />
          <rect x="148" y="94" width="22" height="42" rx="10" fill="#8c7ac9" />
          <rect x="36" y="102" width="8" height="26" rx="4" fill="#d7ccf5" />
          <rect x="156" y="102" width="8" height="26" rx="4" fill="#d7ccf5" />
        </g>
      )}
      {accessory === 'flower' && (
        <g transform="translate(146 58)">
          {[0, 60, 120, 180, 240, 300].map((deg) => (
            <ellipse key={deg} cx="0" cy="-10" rx="6" ry="9" fill="#f7c9b3" transform={`rotate(${deg})`} />
          ))}
          <circle r="6" fill="#f4cf7a" />
        </g>
      )}
      {accessory === 'medal' && (
        <g>
          <path d="M82 142l10 36 12-10 12 10 10-36" fill="#6f7bb8" opacity="0.85" />
          <circle cx="100" cy="180" r="13" fill="#f4cf7a" stroke="#d9b25e" strokeWidth="3" />
          <path d="M100 173l2.4 5 5.6.7-4.1 4 1 5.5-4.9-2.7-4.9 2.7 1-5.5-4.1-4 5.6-.7Z" fill="#fff8e7" />
        </g>
      )}
      {accessory === 'crown' && (
        <g>
          <path d="M66 52l-6-28 22 14 18-22 18 22 22-14-6 28Z" fill="#f4cf7a" stroke="#d9b25e" strokeWidth="3" strokeLinejoin="round" />
          <circle cx="100" cy="44" r="5" fill="#fbf3e6" />
          <circle cx="76" cy="42" r="4" fill="#fbf3e6" />
          <circle cx="124" cy="42" r="4" fill="#fbf3e6" />
        </g>
      )}
    </svg>
  );
}

const ENCOURAGEMENTS = [
  'Take your time. I am right here with you.',
  'Little steps count. You showed up today.',
  'Follow your physiotherapist’s instructions at your own pace.',
  'You do not have to be perfect. Just comfortable and steady.',
  'If something hurts, pause and check with your physiotherapist.',
  'I am proud of you for making a little space for yourself.',
];

function messageForPath(pathname: string, state: CompanionState | null): { message: string; expression: PipExpression } {
  if (state && !state.hasPhysiotherapist) return { message: 'When your physiotherapist connects, your routines will appear here. I will keep you company until then.', expression: 'encourage' };
  const noSessions = state && state.stats.finishedSessions === 0;
  if (pathname === '/app' || pathname === '/app/') {
    if (state && state.today.assigned > 0 && state.today.completed >= state.today.assigned) return { message: 'You already made time for yourself today. Lovely work!', expression: 'cheer' };
    return { message: 'Hey! Good to see you again!', expression: 'wave' };
  }
  if (pathname.startsWith('/app/exercises')) return { message: 'Here is everything your physiotherapist assigned. One step at a time!', expression: 'happy' };
  if (pathname === '/app/playlists' || pathname.startsWith('/app/playlists/')) {
    if (state && state.inactiveDays >= 2) return { message: 'Whenever you’re ready, we can start again. No rush at all.', expression: 'encourage' };
    if (noSessions) return { message: 'Pick a routine whenever you feel ready. I’ll be beside you!', expression: 'happy' };
    return { message: 'Ready for a little progress today?', expression: 'wave' };
  }
  if (pathname.startsWith('/app/reports')) return { message: 'Look how much you’ve been keeping track of!', expression: 'happy' };
  if (pathname.startsWith('/app/profile')) return { message: 'You can dress me up with the little things we earned together.', expression: 'happy' };
  return { message: 'I’m glad you’re here.', expression: 'idle' };
}

export function PipDock() {
  const location = useLocation();
  const [state, setState] = useState<CompanionState | null>(null);
  const [bubble, setBubble] = useState<string | null>(null);
  const [expression, setExpression] = useState<PipExpression>('idle');
  const [popupOpen, setPopupOpen] = useState(false);
  const [workoutMode, setWorkoutMode] = useState(false);
  const [encouragement, setEncouragement] = useState(0);
  const [boosted, setBoosted] = useState(false);
  const timerRef = useRef<number | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const lastMessageRef = useRef<string>('');
  const isWorkout = location.pathname.startsWith('/app/workout');

  const refresh = useCallback(async () => {
    try {
      const data = await api<CompanionState>('/companion');
      setState(data);
    } catch { /* companion is optional decoration; other pages report errors */ }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const showBubble = useCallback((message: string, expr: PipExpression, duration = 6500) => {
    if (message === lastMessageRef.current) return;
    lastMessageRef.current = message;
    setBubble(message);
    setExpression(expr);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      setBubble(null);
      setExpression('idle');
    }, duration);
  }, []);

  // React to route changes with one calm, contextual line.
  useEffect(() => {
    if (isWorkout) {
      setBubble(null);
      setExpression('idle');
      return;
    }
    if (timerRef.current) window.clearTimeout(timerRef.current);
    lastMessageRef.current = '';
    timerRef.current = window.setTimeout(() => {
      const { message, expression: expr } = messageForPath(location.pathname, state);
      showBubble(message, expr);
    }, 900);
    return () => { if (timerRef.current) window.clearTimeout(timerRef.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname, state?.hasPhysiotherapist, isWorkout]);

  useEffect(() => {
    const onSay = (event: Event) => {
      const detail = (event as CustomEvent<{ message: string; expression?: PipExpression }>).detail;
      if (!detail?.message) return;
      lastMessageRef.current = '';
      showBubble(detail.message, detail.expression ?? 'happy', 5000);
    };
    const onRefresh = () => { void refresh(); };
    const onWorkout = (event: Event) => {
      const on = Boolean((event as CustomEvent<{ on: boolean }>).detail?.on);
      setWorkoutMode(on);
      if (!on) setExpression('idle');
    };
    window.addEventListener('pip:say', onSay);
    window.addEventListener('pip:refresh', onRefresh);
    window.addEventListener('pip:workout', onWorkout);
    return () => {
      window.removeEventListener('pip:say', onSay);
      window.removeEventListener('pip:refresh', onRefresh);
      window.removeEventListener('pip:workout', onWorkout);
    };
  }, [refresh, showBubble]);

  useEffect(() => () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
  }, []);

  const companionName = state?.name || 'Pip';
  const accessory = state?.equippedAccessory ?? 'sprout';
  const accessoryDef = accessoryById(accessory);
  const progress = state && state.today.assigned > 0 ? Math.min(100, (state.today.completed / state.today.assigned) * 100) : 0;
  const compact = isWorkout && workoutMode !== false;
  const currentMessage = bubble ?? (state ? messageForPath(location.pathname, state).message : 'Hi! I’m Pip.');

  useEffect(() => {
    if (compact && !isWorkout) setWorkoutMode(false);
  }, [compact, isWorkout]);

  function cycleEncouragement() {
    setEncouragement((i) => (i + 1) % ENCOURAGEMENTS.length);
    setBoosted(true);
    setExpression('wave');
    window.setTimeout(() => setExpression('idle'), 2600);
  }

  // During a guided workout, the page renders Pip inline in its top bar so the
  // companion can never cover workout controls.
  if (isWorkout) return null;

  if (!state && !bubble) {
    // Keep a tiny placeholder so the companion never jumps around while loading.
    return (
      <div className={`pip-dock ${compact ? 'pip-dock-compact' : ''}`} aria-hidden="true">
        <div className="pip-bubble pip-bubble-ghost" />
        <div className="pip-avatar pip-avatar-ghost" />
      </div>
    );
  }

  return (
    <div className={`pip-dock ${compact ? 'pip-dock-compact' : ''} ${popupOpen ? 'is-open' : ''}`}>
      {bubble && !popupOpen && (
        <div className="pip-bubble" role="status">
          <button type="button" className="pip-bubble-close" aria-label="Hide message" onClick={() => { setBubble(null); if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current); }}>
            <X size={13} />
          </button>
          <p>{bubble}</p>
        </div>
      )}
      {popupOpen && (
        <div className="pip-popup" role="dialog" aria-label={`${companionName} companion`}>
          <div className="pip-popup-head">
            <div>
              <strong>{companionName}</strong>
              <span className="pip-level">Level {state?.level ?? 1} · {accessoryDef?.name ?? 'Cozy'}</span>
            </div>
            <button type="button" className="icon-btn btn-xs" aria-label="Close companion" onClick={() => setPopupOpen(false)}><X size={15} /></button>
          </div>
          <p className="pip-popup-msg">{boosted ? ENCOURAGEMENTS[encouragement] : currentMessage}</p>
          {state && (
            <>
              <div className="pip-today">
                <span>Today</span>
                <strong>{state.today.completed} of {state.today.assigned} exercises</strong>
              </div>
              <ProgressBar value={progress} tone="lavender" label="Today's exercise progress" />
              <p className="pip-tiny">
                {state.today.assigned === 0
                  ? 'No exercises are assigned for today yet.'
                  : state.today.completed >= state.today.assigned
                    ? 'Today’s routine is complete. Be proud of that.'
                    : 'No pressure. Any small bit of movement counts.'}
              </p>
            </>
          )}
          <button type="button" className="btn btn-soft btn-sm pip-boost" onClick={cycleEncouragement}>
            <Sparkles size={15} /> {boosted ? 'Another little boost' : 'Give me a boost'}
          </button>
        </div>
      )}
      <button
        type="button"
        className={`pip-avatar ${expression === 'cheer' ? 'is-cheering' : ''} ${popupOpen ? 'is-active' : ''}`}
        onClick={() => { setPopupOpen((v) => !v); setBoosted(false); setBubble(null); }}
        aria-label={`Open ${companionName} companion`}
        aria-expanded={popupOpen}
      >
        <PipCharacter size={compact ? 58 : 74} accessory={accessory} expression={expression} />
      </button>
    </div>
  );
}

export function CompanionPicker({ state, onEquip, busy }: { state: CompanionState; onEquip: (id: AccessoryId) => void; busy: boolean }) {
  return (
    <div className="companion-picker">
      {ACCESSORY_CATALOG.map((item) => {
        const unlocked = state.unlockedAccessories.includes(item.id);
        const equipped = state.equippedAccessory === item.id;
        return (
          <button
            key={item.id}
            type="button"
            className={`accessory-card ${equipped ? 'is-equipped' : ''} ${unlocked ? '' : 'is-locked'}`}
            disabled={!unlocked || busy}
            onClick={() => onEquip(item.id)}
            title={unlocked ? item.description : `Unlocks at ${item.unlockXp} XP`}
          >
            <PipCharacter size={58} accessory={item.id} expression={equipped ? 'happy' : 'idle'} />
            <span className="accessory-name">{item.name}</span>
            <span className="accessory-sub">{unlocked ? (equipped ? 'Wearing' : item.description) : `Unlocks at ${item.unlockXp} XP`}</span>
          </button>
        );
      })}
    </div>
  );
}
