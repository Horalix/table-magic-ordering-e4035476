import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  GUIDE_STORAGE_KEY, assignArm, canOpenGuide, endGuide, enterVisit, readGuideState, shouldAutoShow, startGuideVisit,
  type AutoShowInput, type GuideState,
} from './FirstVisitGuideRules';
import { __resetAnalyticsForTests } from '@/lib/analytics';

const show: GuideState = { v: 1, arm: 'show', visits: 1 };
const base: AutoShowInput = { seated: true, menuOnly: false, orderingEnabled: true, state: show, alreadyOrdering: false, blocked: false };

describe('the first-visit guide opens by itself', () => {
  it('for a seated guest on the show side, the first time, where the restaurant takes orders', () => {
    expect(shouldAutoShow(base)).toBe(true);
  });

  it('never without a table: the public menu has nothing to order', () => {
    expect(shouldAutoShow({ ...base, seated: false })).toBe(false);
  });

  it('never in Menu only, and not before Menu only is known', () => {
    expect(shouldAutoShow({ ...base, menuOnly: true })).toBe(false);
    expect(shouldAutoShow({ ...base, menuOnly: null })).toBe(false);
  });

  it('never while ordering is paused, and not before that is known', () => {
    expect(shouldAutoShow({ ...base, orderingEnabled: false })).toBe(false);
    expect(shouldAutoShow({ ...base, orderingEnabled: undefined })).toBe(false);
  });

  it('never on the hold side of the test', () => {
    expect(shouldAutoShow({ ...base, state: { ...show, arm: 'hold' } })).toBe(false);
  });

  it('never again once finished or skipped', () => {
    expect(shouldAutoShow({ ...base, state: { ...show, outcome: 'finished' } })).toBe(false);
    expect(shouldAutoShow({ ...base, state: { ...show, outcome: 'skipped' } })).toBe(false);
  });

  it('not for a phone that is already ordering, nor on top of something else', () => {
    expect(shouldAutoShow({ ...base, alreadyOrdering: true })).toBe(false);
    expect(shouldAutoShow({ ...base, blocked: true })).toBe(false);
  });

  it('"How to order" is there for every seated guest where ordering exists, on either side', () => {
    expect(canOpenGuide(true, false)).toBe(true);
    expect(canOpenGuide(true, true)).toBe(false);
    expect(canOpenGuide(false, false)).toBe(false);
  });
});

describe('the 50/50 test', () => {
  it('puts about half of new phones on each side, and the demo always on show', () => {
    expect(assignArm(() => 0.1)).toBe('show');
    expect(assignArm(() => 0.9)).toBe('hold');
    expect(assignArm(() => 0.9, true)).toBe('show');
    let shown = 0;
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 2000; i += 1) if (assignArm(rand) === 'show') shown += 1;
    expect(shown).toBeGreaterThan(900);
    expect(shown).toBeLessThan(1100);
  });

  it('keeps a phone on its side and counts each visit once', () => {
    const first = enterVisit(null, { newSession: true, random: () => 0.9 });
    expect(first).toEqual({ v: 1, arm: 'hold', visits: 1 });
    expect(enterVisit(first, { newSession: false })).toEqual(first);
    expect(enterVisit(first, { newSession: true, random: () => 0.1 })).toEqual({ v: 1, arm: 'hold', visits: 2 });
  });

  describe('in storage and on every event', () => {
    beforeEach(() => { localStorage.clear(); sessionStorage.clear(); __resetAnalyticsForTests(); });
    afterEach(() => { localStorage.clear(); sessionStorage.clear(); __resetAnalyticsForTests(); });

    it('remembers the side, the visit and the first answer, and puts them on the analytics context', () => {
      const state = startGuideVisit(true);
      expect(state).toEqual({ v: 1, arm: 'show', visits: 1 });
      expect(startGuideVisit(true)).toEqual(state); // the same browser session: not a new visit
      const skipped = endGuide(state, 'skipped');
      expect(endGuide(skipped, 'finished').outcome).toBe('skipped');
      expect(readGuideState()).toEqual({ v: 1, arm: 'show', visits: 1, outcome: 'skipped' });
      expect(JSON.parse(localStorage.getItem('lasoul-analytics-context') ?? '{}')).toEqual({ guide_arm: 'show', guide_visit: 1, guide_outcome: 'skipped' });
    });

    it('treats anything unreadable as a new phone', () => {
      localStorage.setItem(GUIDE_STORAGE_KEY, '{"v":2,"arm":"maybe"}');
      expect(readGuideState()).toBeNull();
      localStorage.setItem(GUIDE_STORAGE_KEY, 'not json');
      expect(readGuideState()).toBeNull();
    });
  });
});
