/**
 * Global FPS cap — a performance-testing lever for the WHOLE app.
 *
 * One target frame rate throttles both halves of the app's animation:
 *   1. JS / `requestAnimationFrame` work — framer-motion, `useCountUp`, the
 *      add-to-cart flight, count-up stats, anything driven by rAF.
 *   2. CSS transitions & keyframe animations — paused via the Web Animations
 *      API and advanced in discrete steps at the cap interval, so they visibly
 *      stutter at a low cap and stay smooth at a high one.
 *
 *   window.__fpsCap = 60;    // lock animation to ~60 fps
 *   window.__fpsCap = 120;   // ~120 fps (only meaningful on a 120Hz display)
 *   window.__fpsCap = 30;    // simulate a slow device
 *   window.__fpsCap = 0;     // uncapped — native behaviour
 *
 * It can also be set once per load with `?fps=60` in the URL, or persisted
 * across reloads via `localStorage.setItem('fpsCap', '60')`.
 *
 * The measured rate is published on `window.__fps` (updated continuously while
 * anything is animating) so you can read the live frame rate from the console.
 *
 * LIMITS — read before trusting a number:
 * - The cap governs the app's own JS and CSS animation. It does NOT, and
 *   cannot, change the browser's real compositor paint rate — no web API
 *   exposes that. For the true on-screen rate use the browser's own FPS meter
 *   (Chrome DevTools → Rendering → "Frame Rendering Stats") or the Performance
 *   panel. This tool simulates a capped rate for the app's animation work.
 * - A cap can only *lower* the perceived rate. You cannot exceed the display's
 *   refresh rate — setting 120 on a 60Hz screen still paints at 60.
 * - CSS stepping drives animations the browser reports via
 *   `document.getAnimations()`. A browser without that API still gets the JS
 *   (rAF) cap; the CSS half is simply skipped.
 */

/**
 * Hardcoded default cap — the single knob that controls the whole app. Edit
 * this to lock the app without touching the console: 60, 120, 30, … 0 means
 * uncapped (native behaviour). A `?fps=` URL param or `localStorage.fpsCap`
 * still overrides this at runtime, and so does setting `window.__fpsCap`.
 */
const HARDCODED_FPS_CAP = 5;

type FrameCallback = (time: DOMHighResTimeStamp) => void;

declare global {
  interface Window {
    /** Target frame rate for all app animation. 0 / undefined = uncapped. */
    __fpsCap?: number;
    /** Live measured frame rate (rolling average). Read-only. */
    __fps?: number;
  }
}

// Keep the real implementation; everything below drives it.
const nativeRAF = window.requestAnimationFrame.bind(window);

/** Resolve the current cap from the global, coercing junk to 0 (uncapped). */
function currentCap(): number {
  const v = Number(window.__fpsCap);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

// --- Initial cap: URL (?fps=) / localStorage override, else the hardcoded value
(function seedCap() {
  if (typeof window.__fpsCap === 'number') return;
  try {
    const fromUrl = new URLSearchParams(window.location.search).get('fps');
    const fromStore = window.localStorage?.getItem('fpsCap');
    const override = Number(fromUrl ?? fromStore);
    window.__fpsCap = Number.isFinite(override) && override > 0 ? override : HARDCODED_FPS_CAP;
  } catch {
    // URL / storage unavailable — fall back to the hardcoded default.
    window.__fpsCap = HARDCODED_FPS_CAP;
  }
})();

/* -------------------------------------------------------------------------- */
/* CSS animation stepping (Web Animations API)                                */
/* -------------------------------------------------------------------------- */
// When a cap is active, every running CSS transition / keyframe animation is
// paused and its `currentTime` advanced by exactly one cap interval on each
// capped tick. That turns continuous CSS motion into discrete frames at the
// target rate. When the cap is lifted, animations are resumed where they left
// off so motion continues smoothly.

const canStepCss = typeof document !== 'undefined' && typeof document.getAnimations === 'function';
// Per-animation stepped clock (ms). WeakMap so finished animations can be GC'd.
const steppedTime = new WeakMap<Animation, number>();
let cssActive = false; // currently holding CSS animations paused

/** Read an Animation's currentTime as a number of milliseconds. */
function readTime(anim: Animation): number {
  const t = anim.currentTime;
  return typeof t === 'number' ? t : 0;
}

/** Advance every live CSS animation by one cap interval. */
function stepCss(interval: number): boolean {
  if (!canStepCss) return false;
  let any = false;
  for (const anim of document.getAnimations()) {
    if (anim.playState === 'finished' || anim.playState === 'idle') continue;
    try {
      if (anim.playState !== 'paused') anim.pause();
      const prev = steppedTime.get(anim);
      // First sighting: hold where it is; afterwards advance by the interval.
      const next = prev === undefined ? readTime(anim) : prev + interval;
      steppedTime.set(anim, next);
      anim.currentTime = next;
      any = true;
    } catch {
      // Some animations reject manual control; leave them to the browser.
    }
  }
  cssActive = any;
  return any;
}

/** Resume any animations we had paused, from their stepped position. */
function releaseCss() {
  if (!canStepCss || !cssActive) return;
  for (const anim of document.getAnimations()) {
    if (!steppedTime.has(anim)) continue;
    try {
      anim.play();
    } catch {
      /* ignore */
    }
    steppedTime.delete(anim);
  }
  cssActive = false;
}

/* -------------------------------------------------------------------------- */
/* Unified capped loop (drives JS rAF + CSS stepping)                         */
/* -------------------------------------------------------------------------- */
// A single native-rAF loop runs whenever there is JS animation queued or a cap
// is active (to drive CSS stepping). On each native frame it only "flushes"
// once the cap interval has elapsed — that gating is what lowers the rate.
const queue = new Map<number, FrameCallback>();
let nextId = 1;
let running = false;
let lastFlush = 0;

// Rolling FPS measurement over the last ~second of flushes.
let fpsSamples: number[] = [];
let prevFlush = 0;

function measure(time: DOMHighResTimeStamp) {
  if (prevFlush > 0) {
    const dt = time - prevFlush;
    if (dt > 0) {
      fpsSamples.push(1000 / dt);
      if (fpsSamples.length > 30) fpsSamples.shift();
      window.__fps = Math.round(fpsSamples.reduce((a, b) => a + b, 0) / fpsSamples.length);
    }
  }
  prevFlush = time;
}

function flushJs(time: DOMHighResTimeStamp) {
  // Snapshot then clear, so callbacks that re-schedule land in the next frame.
  const batch = Array.from(queue.values());
  queue.clear();
  for (const cb of batch) {
    try {
      cb(time);
    } catch (err) {
      // Never let one callback kill the loop; surface the error asynchronously.
      setTimeout(() => {
        throw err;
      });
    }
  }
}

function loop(time: DOMHighResTimeStamp) {
  const cap = currentCap();
  const stepping = cap > 0 && canStepCss;
  const hasWork = queue.size > 0 || stepping || cssActive;

  if (!hasWork) {
    running = false;
    prevFlush = 0;
    fpsSamples = [];
    return;
  }

  // Cap just lifted while animations were held → resume them and carry on.
  if (cap <= 0 && cssActive) releaseCss();

  const interval = cap > 0 ? 1000 / cap : 0;
  // lastFlush === 0 → first frame after (re)start: flush immediately.
  const due = interval === 0 || lastFlush === 0 || time - lastFlush >= interval - 0.5;

  if (due) {
    lastFlush = time;
    measure(time);
    if (queue.size > 0) flushJs(time);
    if (stepping) stepCss(interval);
  }

  nativeRAF(loop);
}

function ensureLoop() {
  if (!running) {
    running = true;
    lastFlush = 0;
    nativeRAF(loop);
  }
}

window.requestAnimationFrame = function cappedRAF(callback: FrameRequestCallback): number {
  const id = nextId++;
  queue.set(id, callback);
  ensureLoop();
  return id;
};

window.cancelAnimationFrame = function cappedCAF(handle: number): void {
  queue.delete(handle);
};

// Wake the loop when a CSS transition / animation starts while capped, so even
// pure-CSS motion (hovers, route transitions) with no rAF work gets stepped.
if (canStepCss) {
  const wake = () => {
    if (currentCap() > 0) ensureLoop();
  };
  window.addEventListener('transitionrun', wake, { capture: true, passive: true });
  window.addEventListener('animationstart', wake, { capture: true, passive: true });
}

if (import.meta.env.DEV) {
  const cap = currentCap();
}

export {};
