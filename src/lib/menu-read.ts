import { currentVenueSlug } from './current-venue';

type Part = 'categories' | 'sections' | 'dishes' | 'search';
const partCodes = { categories: 'C', sections: 'S', dishes: 'D', search: 'Q' };
const READ_TIMEOUT_MS = 10_000;

// Only fixed labels and response metadata. A search key, exception or URL
// can contain a guest's text or a table token.
export class MenuReadError extends Error {
  constructor(readonly details: {
    venue: 'LS' | 'VI' | 'MENU';
    part: Part;
    result: number | 'TIME' | 'NET' | 'DATA';
    elapsedMs: number;
    at: string;
  }) {
    super(`${details.venue}-${partCodes[details.part]}-${details.result}`);
  }
}

type Reply<T> = { data: T | null; error: unknown; status: number };

/** Only for idempotent guest menu reads. Never wrap an order or payment. */
export async function readMenu<T>(
  part: Part,
  request: (signal: AbortSignal) => PromiseLike<Reply<T>>,
): Promise<T> {
  const slug = currentVenueSlug();
  const start = Date.now();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const failure = (result: MenuReadError['details']['result']) => new MenuReadError({
    venue: slug === 'veraitalia' ? 'VI' : slug === 'lasoul' ? 'LS' : 'MENU',
    part, result, elapsedMs: Date.now() - start, at: new Date().toISOString(),
  });
  // Race the whole operation, including a client waiting to start fetch.
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(failure('TIME'));
      controller.abort();
    }, READ_TIMEOUT_MS);
  });
  try {
    const { data, error, status } = await Promise.race([request(controller.signal), deadline]);
    if (error) throw failure(status || 'NET');
    if (!Array.isArray(data)) throw failure('DATA');
    return data;
  } catch (error) {
    throw error instanceof MenuReadError ? error : failure('NET');
  } finally {
    clearTimeout(timer!);
  }
}

// Browser offline hints can be stale. Let the request reach the service
// worker even when the OS thinks it is offline. A timed out read has already
// used its budget. Leave further attempts to the guest.
export const menuReadOptions = {
  networkMode: 'always',
  refetchOnReconnect: true,
  retry: (count: number, error: Error) => {
    if (count > 0 || !(error instanceof MenuReadError)) return false;
    const { result } = error.details;
    return result === 'NET' || (typeof result === 'number' && (result >= 500 || result === 408));
  },
} as const;
