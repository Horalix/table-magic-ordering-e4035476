/**
 * Horalix's pop-up ads on the guest pages.
 *
 * Three images (src/assets/horalix/), one at a time, in turn: the first a few
 * seconds after a guest arrives, then the next every minute, timed from
 * when the last one was closed. Tapping one opens horalix.com in a new tab.
 * The pop-up itself is src/components/guest/HoralixAds.tsx.
 *
 * Guest pages only: the menus, cart, tab, reservations and the restaurants'
 * websites. Never the staff screens (admin, kitchen, waiter), where a pop-up
 * would cover live orders, nor the TV board at the entrance, where nobody is
 * there to close it, nor a page shown inside a frame (the demo stage's phones).
 *
 * Nothing is tracked. The images come from this site, and a tap is an
 * ordinary link: the privacy page (src/lib/privacy.ts) promises no guest data
 * is used for advertising.
 *
 * This module is in the first download of every page (App.tsx asks it whether
 * to load the pop-up at all), so it imports nothing heavy and no images.
 *
 * Switched off with VITE_HORALIX_ADS=false (the end-to-end build, .env.e2e,
 * whose long guest flows a pop-up would interrupt).
 */
import { isStaffPath } from '@/lib/i18n';
import { DEMO_BUILD } from '@/lib/home-venue';

export const HORALIX_URL = 'https://horalix.com';

/** The first ad, this long after a guest arrives: the page has painted and they have started reading. */
export const FIRST_AD_AFTER_MS = 10_000;
/** The next ad, this long after the last one was closed. */
export const AD_EVERY_MS = 60_000;
/** How soon to look again when an ad is due but the guest is busy (see guestBusy). */
export const AD_RETRY_MS = 5_000;

export const adsEnabledInBuild = import.meta.env.VITE_HORALIX_ADS !== 'false';

/** The TV board, and the demo's hub and stage. */
const NOT_GUEST = /^\/(tv|demo)(\/|$)/;

/** Whether this address is a guest page the ads appear on. */
export function adsShownOn(pathname: string, demo = DEMO_BUILD): boolean {
  if (isStaffPath(pathname) || NOT_GUEST.test(pathname)) return false;
  // The demo's "/" is the list of screens to open, not a guest page.
  if (demo && pathname === '/') return false;
  return true;
}

/** A page inside another (the demo stage's device frames) is someone's preview, not a guest's visit. */
export function inFrame(win: Window = window): boolean {
  try {
    return win.self !== win.top;
  } catch {
    return true;
  }
}

/* ---- When the next one comes, and which ---------------------------------
 *
 * Kept for the browser tab (sessionStorage), so a full page load (the
 * restaurant's website to its menu, a refresh) neither starts the wait over
 * nor shows the same image again.
 */

export interface AdSchedule {
  /** When the next ad is due (epoch ms). */
  next: number;
  /** Which ad comes next: counts up, taken modulo the number of ads. */
  turn: number;
}

const STORAGE_KEY = 'horalix-ad';
/** Where the schedule lives when storage is blocked (private mode, embedded browsers). */
let inMemory: AdSchedule | null = null;

export const firstSchedule = (now: number): AdSchedule => ({ next: now + FIRST_AD_AFTER_MS, turn: 0 });

/** An ad is on screen: the one after it is next, and nothing more comes while it is open. */
export const afterShowing = (s: AdSchedule, now: number): AdSchedule => ({ next: now + AD_EVERY_MS, turn: s.turn + 1 });

/** The guest closed it: the wait starts now, so a pop-up left open for a while is not followed at once by another. */
export const afterClosing = (s: AdSchedule, now: number): AdSchedule => ({ ...s, next: now + AD_EVERY_MS });

/**
 * How long to wait before the next ad. Never sooner than the first one would
 * be (one overdue from the last page waits until this one has painted), never
 * longer than the interval (a clock moved backwards does not silence them).
 */
export const delayBeforeNext = (s: AdSchedule, now: number): number =>
  Math.min(Math.max(s.next - now, FIRST_AD_AFTER_MS), AD_EVERY_MS);

/** The ad for a turn: each in order, round and round. */
export const adForTurn = <T>(ads: readonly T[], turn: number): T => ads[((turn % ads.length) + ads.length) % ads.length];

const isSchedule = (v: unknown): v is AdSchedule =>
  !!v && typeof v === 'object'
  && Number.isFinite((v as AdSchedule).next)
  && Number.isInteger((v as AdSchedule).turn) && (v as AdSchedule).turn >= 0;

export function readSchedule(now = Date.now()): AdSchedule {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (isSchedule(parsed)) return parsed;
  } catch { /* blocked or unreadable: the copy in memory, or a fresh start */ }
  if (inMemory) return inMemory;
  const fresh = firstSchedule(now);
  writeSchedule(fresh);
  return fresh;
}

export function writeSchedule(s: AdSchedule): void {
  inMemory = s;
  try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(s)); } catch { /* kept in memory for this page */ }
}

/** For tests: forget the schedule. */
export function resetSchedule(): void {
  inMemory = null;
  try { sessionStorage.removeItem(STORAGE_KEY); } catch { /* nothing to forget */ }
}

/**
 * Not now: the tab is in the background, a sheet or dialog is already open
 * (the dish sheet, the cart, a table join request, the card form), or the
 * guest is typing (a search, a note to the kitchen). The ad waits and looks
 * again in AD_RETRY_MS.
 */
export function guestBusy(doc: Document = document): boolean {
  if (doc.visibilityState === 'hidden') return true;
  if (doc.querySelector('[role="dialog"], [role="alertdialog"], [aria-modal="true"]')) return true;
  const active = doc.activeElement as HTMLElement | null;
  if (!active) return false;
  return active.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName);
}
