import { afterEach, describe, expect, it, vi } from 'vitest';
import { MenuReadError, menuReadOptions, readMenu } from './menu-read';

afterEach(() => {
  vi.useRealTimers();
  history.replaceState(null, '', '/');
});

describe('guest menu read protection', () => {
  it('aborts and settles even if the client never responds to cancellation', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const pending = readMenu('sections', s => {
      signal = s;
      return new Promise<never>(() => {});
    }).catch(error => error);
    await vi.advanceTimersByTimeAsync(10_000);
    const failure = await pending;
    if (!(failure instanceof MenuReadError)) throw new Error('Expected a menu timeout');
    expect(signal?.aborted).toBe(true);
    expect(failure.details).toMatchObject({ result: 'TIME', elapsedMs: 10_000 });
    expect(menuReadOptions.retry(0, failure)).toBe(false);
  });

  it('clears the deadline after success and accepts an empty list', async () => {
    vi.useFakeTimers();
    await expect(readMenu('search', async () => ({ data: [], error: null, status: 200 }))).resolves.toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('discards raw errors and URL parameters', async () => {
    history.replaceState(null, '', '/menu/veraitalia/?token=private-value');
    const error = await readMenu('search', async () => ({
      data: null, status: 403, error: { message: 'private-search' },
    })).catch(e => e);
    expect(error.message).toBe('VI-Q-403');
    expect(JSON.stringify(error)).not.toContain('private');
    expect(menuReadOptions.retry(0, error)).toBe(false);
  });

  it('retries a transient failure at most once at the query layer', async () => {
    const error = await readMenu('dishes', async () => ({
      data: null, status: 500, error: {},
    })).catch(e => e);
    expect(menuReadOptions.retry(0, error)).toBe(true);
    expect(menuReadOptions.retry(1, error)).toBe(false);
  });

  it('distinguishes a missing response from an invalid payload', async () => {
    await expect(readMenu('sections', async () => { throw Error('fetch failed'); }))
      .rejects.toMatchObject({ details: { result: 'NET' } });
    await expect(readMenu('sections', async () => ({ data: null, error: null, status: 200 })))
      .rejects.toMatchObject({ details: { result: 'DATA' } });
  });
});
