import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import HoralixAds from '@/components/guest/HoralixAds';
import { AD_EVERY_MS, AD_RETRY_MS, FIRST_AD_AFTER_MS, resetSchedule } from '@/lib/horalix-ads';

/** jsdom never loads images; this one "loads" (or fails) as soon as it is asked. */
let imagesFail = false;
class InstantImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(_value: string) {
    queueMicrotask(() => (imagesFail ? this.onerror?.() : this.onload?.()));
  }
}

const shownAd = () => document.querySelector('[data-horalix-ad]')?.getAttribute('data-horalix-ad') ?? null;
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe('Horalix pop-up ads', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('Image', InstantImage);
    imagesFail = false;
    resetSchedule();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('shows nothing at first, then the first ad a few seconds in', async () => {
    render(<HoralixAds />);
    await pass(FIRST_AD_AFTER_MS - 100);
    expect(shownAd()).toBeNull();
    await pass(100);
    expect(shownAd()).toBe('portrait');
  });

  it('opens horalix.com in a new tab, and is labelled as an ad', async () => {
    render(<HoralixAds />);
    await pass(FIRST_AD_AFTER_MS);
    const link = screen.getByRole('link', { name: 'Visit horalix.com' });
    expect(link).toHaveAttribute('href', 'https://horalix.com');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(screen.getByRole('dialog', { name: 'Advertisement' })).toBeInTheDocument();
    expect(screen.getByText('Ad')).toBeInTheDocument();

    fireEvent.click(link);
    await pass(0);
    expect(shownAd()).toBeNull();
  });

  it('puts focus on Close, so a stray Enter dismisses rather than leaves', async () => {
    render(<HoralixAds />);
    await pass(FIRST_AD_AFTER_MS);
    expect(screen.getByRole('button', { name: 'Close ad' })).toHaveFocus();
  });

  it('brings the next image a minute after the last was closed, in turn', async () => {
    render(<HoralixAds />);
    const seen: (string | null)[] = [];
    await pass(FIRST_AD_AFTER_MS);
    for (let i = 0; i < 4; i++) {
      seen.push(shownAd());
      fireEvent.click(screen.getByRole('button', { name: 'Close ad' }));
      await pass(AD_EVERY_MS - 1_000);
      expect(shownAd()).toBeNull();
      await pass(1_000);
    }
    expect(seen).toEqual(['portrait', 'emblem', 'wordmark', 'portrait']);
  });

  it('closes on Escape', async () => {
    render(<HoralixAds />);
    await pass(FIRST_AD_AFTER_MS);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await pass(0);
    expect(shownAd()).toBeNull();
  });

  it('waits while another sheet is open, then shows its turn', async () => {
    const sheet = document.createElement('div');
    sheet.setAttribute('role', 'dialog');
    document.body.appendChild(sheet);
    render(<HoralixAds />);
    await pass(FIRST_AD_AFTER_MS + 3 * AD_RETRY_MS);
    expect(shownAd()).toBeNull();

    sheet.remove();
    await pass(AD_RETRY_MS);
    expect(shownAd()).toBe('portrait');
  });

  it('skips an image that cannot load instead of opening an empty pop-up', async () => {
    imagesFail = true;
    render(<HoralixAds />);
    await pass(FIRST_AD_AFTER_MS);
    expect(shownAd()).toBeNull();

    imagesFail = false;
    await pass(AD_EVERY_MS);
    expect(shownAd()).toBe('emblem');
  });
});
