import { afterEach, describe, expect, it } from 'vitest';
import {
  AD_EVERY_MS, FIRST_AD_AFTER_MS, adForTurn, adsShownOn, afterClosing, afterShowing,
  delayBeforeNext, firstSchedule, guestBusy, inFrame, readSchedule, resetSchedule, writeSchedule,
} from './horalix-ads';

describe('where the Horalix ads appear', () => {
  it.each([
    '/', '/bs', '/ar', '/veraitalia',
    '/menu/lasoul', '/menu/lasoul/', '/menu/lasoul/drinks', '/menu/veraitalia/dish/margherita',
    '/bs/menu/lasoul', '/ar/menu/lasoul/food',
    '/cart', '/tab', '/table/5', '/start', '/privacy', '/bs/privacy',
    '/reserve', '/ar/reserve', '/reservation/abc',
  ])('on the guest page %s', (path) => {
    expect(adsShownOn(path, false)).toBe(true);
  });

  it.each([
    '/admin', '/admin/', '/admin/login', '/admin/menu', '/admin/orders',
    '/kitchen', '/waiter', '/waiter/login', '/waiter/monitor',
    '/tv', '/tv/',
    '/demo', '/demo/stage',
  ])('never on %s', (path) => {
    expect(adsShownOn(path, false)).toBe(false);
  });

  it('not on the demo build\'s list of screens at "/", but on its guest pages', () => {
    expect(adsShownOn('/', true)).toBe(false);
    expect(adsShownOn('/menu/casademo', true)).toBe(true);
  });

  it('not inside a frame (the demo stage\'s phones)', () => {
    const top = {} as Window;
    expect(inFrame({ self: top, top } as unknown as Window)).toBe(false);
    expect(inFrame({ self: {} as Window, top } as unknown as Window)).toBe(true);
  });
});

describe('when the next ad comes, and which', () => {
  afterEach(() => resetSchedule());

  it('shows the first a few seconds after arrival', () => {
    expect(delayBeforeNext(firstSchedule(1_000), 1_000)).toBe(FIRST_AD_AFTER_MS);
  });

  it('waits the interval after one is closed, not after it opened', () => {
    const shown = afterShowing(firstSchedule(0), 20_000);
    const closed = afterClosing(shown, 80_000);
    expect(closed.next).toBe(80_000 + AD_EVERY_MS);
    expect(delayBeforeNext(closed, 80_000)).toBe(AD_EVERY_MS);
  });

  it('takes the ads in turn, round and round', () => {
    const ads = ['portrait', 'emblem', 'wordmark'];
    let s = firstSchedule(0);
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      seen.push(adForTurn(ads, s.turn));
      s = afterShowing(s, 0);
    }
    expect(seen).toEqual(['portrait', 'emblem', 'wordmark', 'portrait']);
  });

  it('gives an overdue ad time for the new page to paint, and a clock moved back does not silence them', () => {
    expect(delayBeforeNext({ next: 0, turn: 1 }, 10 * AD_EVERY_MS)).toBe(FIRST_AD_AFTER_MS);
    expect(delayBeforeNext({ next: 100 * AD_EVERY_MS, turn: 1 }, 0)).toBe(AD_EVERY_MS);
  });

  it('carries over a full page load in the same tab', () => {
    writeSchedule({ next: 123_456, turn: 2 });
    expect(readSchedule(0)).toEqual({ next: 123_456, turn: 2 });
  });

  it('starts over from anything unreadable', () => {
    sessionStorage.setItem('horalix-ad', '{"next":"soon","turn":-1}');
    expect(readSchedule(5_000)).toEqual(firstSchedule(5_000));
    sessionStorage.setItem('horalix-ad', 'not json');
    expect(readSchedule(5_000).turn).toBe(0);
  });
});

describe('an ad waits while the guest is busy', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('is free on a quiet page', () => {
    expect(guestBusy()).toBe(false);
  });

  it('waits while a sheet or dialog is open', () => {
    document.body.innerHTML = '<div role="dialog" aria-modal="true">Dish</div>';
    expect(guestBusy()).toBe(true);
  });

  it('waits while the guest is typing', () => {
    document.body.innerHTML = '<input id="search" />';
    (document.getElementById('search') as HTMLInputElement).focus();
    expect(guestBusy()).toBe(true);
  });

  it('waits while the tab is in the background', () => {
    // An own property shadows the prototype's getter; deleting it restores the page.
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      expect(guestBusy()).toBe(true);
    } finally {
      delete (document as { visibilityState?: unknown }).visibilityState;
    }
    expect(guestBusy()).toBe(false);
  });
});
