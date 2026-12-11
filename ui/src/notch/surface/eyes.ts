/**
 * The eyes: two bars with a small library of looks and gestures. A look is a
 * value of `data-mood` on the notch, drawn by the stylesheet; a gesture is a
 * class that plays once. Names and timings are the prototype's.
 */
import type { NotchGesture, NotchMood } from '../../../../src/notch/protocol.ts';
import type { Frames, Timers } from './dom.ts';
import type { Shape } from './shape.ts';

/**
 * The gecko's blink: one eye closes and opens, and then the other. A gecko
 * takes its time over it, so it is slower than a blink. The stylesheet has
 * the two halves (`.eyes.gecko`); this is how long both take together.
 */
export const NOTCH_GECKO_MS = 1500;
/**
 * How often the resting notch blinks that way by itself: one time in this
 * many of the moments in which it would blink. It has such a moment every
 * four seconds or so, which makes it about once a minute.
 */
export const NOTCH_GECKO_ONE_IN = 14;

/**
 * How quickly the eyes come round to where they look: in this many ms they
 * have come most (63%) of the way. The desktop app says where the pointer is
 * about 30 times a second; the eyes head for each place as it comes and glide
 * there frame by frame, so they move fluidly at any frame rate.
 * (They used to jump at most every 140 ms, which looked jerky: owner, 11 Dec 2026.)
 */
export const NOTCH_GAZE_TAU_MS = 60;
/** Nearer than this, in px (too little to see), the eyes are where they look, and their frames stop (review5 E2). */
const GAZE_SETTLED_PX = 0.05;

/**
 * One frame of the way from `cur` to `target`, `dtMs` after the last: the
 * same part of the way for the same time whatever the frame rate, never past
 * the target, and exactly on it once it is nearer than GAZE_SETTLED_PX.
 */
export function gazeStep(cur: number, target: number, dtMs: number, tauMs = NOTCH_GAZE_TAU_MS): number {
  if (!(dtMs > 0)) return cur;
  const next = cur + (target - cur) * (1 - Math.exp(-dtMs / tauMs));
  return Math.abs(target - next) < GAZE_SETTLED_PX ? target : next;
}

/** The looks in which the eyes follow the pointer. */
const FOLLOW: ReadonlySet<string> = new Set(['idle', 'look', 'listen', 'urgent', 'curious', 'careful', 'surprised']);

export interface EyesDeps {
  nin: HTMLElement;
  eyes: HTMLElement;
  shape: Shape;
  timers: Timers;
  /** The page's one frame loop: the eyes glide on it while they are on their way, and leave it when there. */
  frames: Frames;
  reduce: boolean;
  /** True while something is on the notch: waking up then looks at it. */
  busy(): boolean;
  /** The face the notch has at rest, as the brain keeps it. What a wake ends on. */
  rest?(): NotchMood;
}

export interface Eyes {
  setMood(m: NotchMood): void;
  mood(): NotchMood;
  gaze(x: number, y: number): void;
  /** Turns the eyes to one side by hand, for something coming along the edge. */
  glance(left: boolean): void;
  gesture(g: NotchGesture, ms?: number): void;
  /** The pointer moved: the eyes follow it, gliding, and settle when it rests. */
  pointer(x: number, y: number): void;
}

export function createEyes(deps: EyesDeps): Eyes {
  const { nin, eyes, shape, timers, frames, reduce } = deps;
  // Where the eyes look (the target) and where they are on the way there.
  let tx = 0, ty = 0, cx = 0, cy = 0, last = -1, gliding = false;
  const draw = (): void => {
    eyes.style.setProperty('--px', cx.toFixed(2) + 'px');
    eyes.style.setProperty('--py', cy.toFixed(2) + 'px');
  };
  const glide = (ts: number): boolean => {
    // The first frame of a glide has no frame before it to measure from: it only takes the time.
    const dt = last < 0 ? 0 : ts - last;
    last = ts;
    cx = gazeStep(cx, tx, dt); cy = gazeStep(cy, ty, dt);
    draw();
    if (cx === tx && cy === ty) { gliding = false; return false; }
    return true;
  };
  /** Turns the eyes to look `x`, `y` px off centre: gliding there, or at once with reduced motion. */
  const lookTo = (x: number, y: number): void => {
    tx = x; ty = y;
    if (reduce) { cx = x; cy = y; draw(); return; }
    if (gliding || (cx === tx && cy === ty)) return;
    gliding = true; last = -1;
    frames.run(glide);
  };
  const centre = (): void => lookTo(0, 0);
  const mood = (): NotchMood => (nin.dataset.mood ?? 'idle') as NotchMood;

  function setMood(m: NotchMood): void {
    shape.shapeFor(m);
    if (nin.dataset.mood !== m && !reduce) {
      eyes.classList.add('sq');
      timers.after(80, () => eyes.classList.remove('sq'));
    }
    nin.dataset.mood = m;
    if (!FOLLOW.has(m) && m !== 'track') centre();
  }

  function gaze(x: number, y: number): void {
    const r = eyes.getBoundingClientRect();
    const dx = x - (r.left + r.width / 2), dy = y - (r.top + r.height / 2);
    const d = Math.hypot(dx, dy) || 1, k = Math.min(1, d / 240);
    lookTo(Number((dx / d * 2.3 * k).toFixed(2)), Number((dy / d * 1.8 * k).toFixed(2)));
  }

  function gesture(g: NotchGesture, ms = 520): void {
    if (reduce) return;
    shape.shapeGesture(g);
    if (g === 'wake') {
      setMood('sleepy');
      timers.after(800, () => {
        // It wakes into the face it rests with: closed while it sees nothing, turned away where it looks away.
        // (It woke into open eyes always, and went on resting with them, following the pointer, while the
        // brain believed it showed "closed" or "away".)
        setMood(deps.busy() ? (mood() === 'sleepy' ? 'look' : mood()) : deps.rest?.() ?? 'idle');
        gesture('blink', 120);
        timers.after(260, () => gesture('blink', 120));
        timers.after(700, () => gesture('peek-l', 420));
        timers.after(1200, () => gesture('peek-r', 420));
      });
      return;
    }
    if (g === 'doze') {
      setMood('sleepy');
      timers.after(1100, () => setMood('closed'));
      return;
    }
    // The shrug is the shoulders' alone.
    if (g === 'shrug') return;
    // Both halves of it are to be seen, whatever time was given.
    if (g === 'gecko') ms = NOTCH_GECKO_MS;
    eyes.classList.remove(g);
    void eyes.offsetWidth;
    eyes.classList.add(g);
    timers.after(ms, () => eyes.classList.remove(g));
  }

  let lastMove = 0, calmTimer = 0;
  function pointer(x: number, y: number): void {
    if (reduce) return;
    lastMove = performance.now();
    // Every place counts: the eyes head for the newest one, and the glide makes it fluid.
    if (FOLLOW.has(mood())) gaze(x, y);
    timers.cancel(calmTimer);
    calmTimer = timers.after(2400, () => { if (mood() !== 'track') centre(); });
  }

  // A little life of its own: it blinks, and now and then looks to a side.
  (function life(): void {
    timers.after(2600 + Math.random() * 3600, () => {
      const m = mood();
      if (!reduce && (m === 'idle' || m === 'look' || m === 'listen' || m === 'careful' || m === 'curious')) {
        const r = Math.random();
        // Now and then, at rest, one eye and then the other.
        if (m === 'idle' && Math.random() < 1 / NOTCH_GECKO_ONE_IN) gesture('gecko');
        else if (r < .6) gesture('blink', 120);
        else if (r < .8) { gesture('blink', 120); timers.after(250, () => gesture('blink', 120)); }
        else if (m === 'idle' && performance.now() - lastMove > 1500) gesture(r < .9 ? 'peek-l' : 'peek-r', 640);
        else gesture('blink', 120);
      }
      life();
    });
  })();

  return {
    setMood, mood, gaze, gesture, pointer,
    glance(left) { lookTo(left ? -2.4 : 2.4, -.6); },
  };
}
