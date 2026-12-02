/**
 * Where the menu meets the first-visit guide: when it opens by itself, the
 * "How to order" button that opens it again, and the guide itself, loaded only
 * when it is about to open (React.lazy), so the menu never waits for it.
 *
 * The rules are in FirstVisitGuideRules.ts; this file only wires them to the
 * page; the hooks that decide are in FirstVisitGuideHooks.ts.
 */
import React, { Suspense } from 'react';
import { CircleHelp } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { FirstVisitGuideControl } from './FirstVisitGuideHooks';

const FirstVisitGuide = React.lazy(() => import('./FirstVisitGuide'));

/** The guide itself, once it has been asked for. */
export const FirstVisitGuideHost = ({ guide }: { guide: FirstVisitGuideControl }) =>
  guide.mounted ? (
    <Suspense fallback={null}>
      <FirstVisitGuide open={guide.open} payAtTable={guide.payAtTable} onDone={guide.done} />
    </Suspense>
  ) : null;

/**
 * "How to order": opens the guide again. Discreet: a round button beside Call
 * waiter on La Soul's band; a quiet link on a light page (Vera Italia).
 */
export const HowToOrderButton = ({ guide, variant = 'hero' }: { guide: FirstVisitGuideControl; variant?: 'hero' | 'light' }) => {
  const t = useT();
  if (!guide.available) return null;
  if (variant === 'light') {
    return (
      <button
        type="button"
        onClick={guide.show}
        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-1 font-sans text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <CircleHelp className="h-4 w-4 text-primary" aria-hidden /> {t('guide_how_to_order')}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={guide.show}
      aria-label={t('guide_how_to_order')}
      title={t('guide_how_to_order')}
      className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-white/20 bg-black/20 text-white transition-colors hover:bg-black/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
    >
      <CircleHelp className="h-[18px] w-[18px]" aria-hidden />
    </button>
  );
};
