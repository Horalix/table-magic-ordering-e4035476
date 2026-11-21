/**
 * When the first-visit guide ("you can order from your phone") opens by
 * itself, and how its 50/50 test is recorded.
 *
 * Why it exists (live figures, 2026-11-21): 10.4% of the guests who open the
 * menu order from it, and 81% of carts become orders, so the drop is before
 * anything is added: many seated guests look at the menu and then order
 * through the waiter. The guide says, once, that they can order themselves.
 *
 * The test: each phone is put on one side the first time it sits at a table,
 * `show` (the guide opens by itself) or `hold` (it does not; "How to order"
 * is there for everyone). The side, the visit number and how the guide ended
 * are carried on every analytics event the phone records
 * (src/lib/analytics.ts, setAnalyticsContext), so menu_viewed, item_added and
 * order_placed can be compared between the sides without any new event name.
 * See docs in the report: compare first visits (`guide_visit` = 1) by arm.
 *
 * Nothing here is about a person: a random side per phone, a visit count, and
 * whether the guide was finished or skipped.
 */
import { setAnalyticsContext } from '@/lib/analytics';

export type GuideArm = 'show' | 'hold';
export type GuideOutcome = 'finished' | 'skipped';

export interface GuideState {
  v: 1;
  arm: GuideArm;
  /** How many visits (browser sessions at a table) this phone has made since it was given a side. */
  visits: number;
  outcome?: GuideOutcome;
}

/**
 * The share of new phones that see the guide by itself. 0.5 for the first
 * two weeks (the test); afterwards set it to 1 if the guide helped, and every
 * new phone sees it.
 */
export const GUIDE_SHOW_SHARE = 0.5;

export const GUIDE_STORAGE_KEY = 'lasoul-guide';
const VISIT_FLAG = 'lasoul-guide-visit';

export function readGuideState(storage: Pick<Storage, 'getItem'> | null = safeLocal()): GuideState | null {
  try {
    const raw = storage?.getItem(GUIDE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GuideState>;
    if (parsed?.v !== 1 || (parsed.arm !== 'show' && parsed.arm !== 'hold')) return null;
    return {
      v: 1,
      arm: parsed.arm,
      visits: typeof parsed.visits === 'number' && parsed.visits > 0 ? Math.floor(parsed.visits) : 1,
      ...(parsed.outcome === 'finished' || parsed.outcome === 'skipped' ? { outcome: parsed.outcome } : {}),
    };
  } catch {
    return null;
  }
}

export function writeGuideState(state: GuideState, storage: Pick<Storage, 'setItem'> | null = safeLocal()): void {
  try { storage?.setItem(GUIDE_STORAGE_KEY, JSON.stringify(state)); } catch { /* storage blocked: the guide simply may show again */ }
}

/** A side for a phone that has none yet. The offline demo always shows the guide. */
export function assignArm(random: () => number = Math.random, alwaysShow = false): GuideArm {
  if (alwaysShow) return 'show';
  return random() < GUIDE_SHOW_SHARE ? 'show' : 'hold';
}

/**
 * The state for this visit: an existing phone's side with this visit counted
 * once per browser session, or a new side for a new phone.
 */
export function enterVisit(
  existing: GuideState | null,
  { newSession, random = Math.random, alwaysShow = false }: { newSession: boolean; random?: () => number; alwaysShow?: boolean },
): GuideState {
  if (!existing) return { v: 1, arm: assignArm(random, alwaysShow), visits: 1 };
  return newSession ? { ...existing, visits: existing.visits + 1 } : existing;
}

export interface AutoShowInput {
  /** At a table, with a live session the server has confirmed. */
  seated: boolean;
  /** Admin → Service "Menu only"; null while it is not known yet. */
  menuOnly: boolean | null;
  /** The restaurant takes orders right now; undefined while it is not known yet. */
  orderingEnabled: boolean | undefined;
  state: GuideState | null;
  /** This phone already has something in the cart or has ordered at this table: it knows how. */
  alreadyOrdering: boolean;
  /** Something else is open on top of the menu (a dish sheet, a dialog). */
  blocked: boolean;
}

/**
 * Opens by itself only when every one of these holds: a seated guest, the
 * restaurant taking orders (not Menu only, not paused), this phone on the
 * `show` side and never having finished or skipped it, nothing in the cart
 * or ordered yet, and nothing else open. Never on the public menu without a
 * table.
 */
export function shouldAutoShow(input: AutoShowInput): boolean {
  const { seated, menuOnly, orderingEnabled, state, alreadyOrdering, blocked } = input;
  if (!seated || menuOnly !== false || orderingEnabled !== true) return false;
  if (!state || state.arm !== 'show' || state.outcome) return false;
  return !alreadyOrdering && !blocked;
}

/** "How to order" stays available to every seated guest where ordering is possible. */
export function canOpenGuide(seated: boolean, menuOnly: boolean | null): boolean {
  return seated && menuOnly === false;
}

/** The analytics context for this phone: its side, this visit's number, and how the guide ended. */
export function guideContext(state: GuideState) {
  return { guide_arm: state.arm, guide_visit: state.visits, guide_outcome: state.outcome ?? null };
}

/**
 * Called once when a seated guest lands on the menu: gives the phone a side if
 * it has none, counts the visit, and puts both on every later event.
 */
export function startGuideVisit(alwaysShow = false): GuideState {
  let newSession = true;
  try {
    newSession = sessionStorage.getItem(VISIT_FLAG) !== '1';
    sessionStorage.setItem(VISIT_FLAG, '1');
  } catch { /* storage blocked: count it as a new visit */ }
  const state = enterVisit(readGuideState(), { newSession, alwaysShow });
  writeGuideState(state);
  setAnalyticsContext(guideContext(state));
  return state;
}

/** The guide was finished or skipped: remembered, and on every later event. */
export function endGuide(state: GuideState, outcome: GuideOutcome): GuideState {
  // A later manual reopen that is finished does not undo an earlier skip's record, and vice versa: the first answer counts.
  const next: GuideState = { ...state, outcome: state.outcome ?? outcome };
  writeGuideState(next);
  setAnalyticsContext(guideContext(next));
  return next;
}

function safeLocal(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}
