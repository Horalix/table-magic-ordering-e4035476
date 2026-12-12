import { useEffect } from 'react';
import { useT } from '@/lib/i18n';
import { MenuReadError } from '@/lib/menu-read';

/** Record only a failure the guest actually sees, never background prefetches. */
export function MenuReadNotice({ error, cached = false }: { error: unknown; cached?: boolean }) {
  const t = useT();
  const failure = error instanceof MenuReadError ? error : null;
  useEffect(() => {
    if (!failure) return;
    try {
      sessionStorage.setItem('menu-last-failure', JSON.stringify({ ...failure.details, cached }));
    } catch { /* Private browsing can block storage. The code still works. */ }
  }, [failure, cached]);

  return (
    <p>
      {t(cached ? 'menu_refresh_failed' : 'load_failed')}
      {failure && <bdi dir="ltr" className="block mt-1 font-sans text-xs font-normal tracking-wide text-muted-foreground">{failure.message}</bdi>}
    </p>
  );
}
