/**
 * The first-visit guide's hooks: when this phone gets its side of the test,
 * and when the guide opens by itself. The rules are in
 * FirstVisitGuideRules.ts; the components in FirstVisitGuideHost.tsx.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getServiceStatus } from '@/lib/guest-api';
import { useCartStore } from '@/lib/cart-store';
import { DEMO_MODE } from '@/lib/demo-mode';
import {
  canOpenGuide, endGuide, shouldAutoShow, startGuideVisit, type GuideOutcome, type GuideState,
} from './FirstVisitGuideRules';

/** Long enough for the menu to paint and be seen first; short enough to come before a guest starts scrolling. */
const OPEN_AFTER_MS = 700;
/** Something the guest opened in that moment (the language menu, a dish) is never covered: wait for it, then give up. */
const WAIT_FOR_OPEN_MS = 10_000;
const BUSY = '[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"]';

/**
 * Gives this phone its side of the test and counts the visit, as soon as the
 * table session is confirmed. Call it before the page records menu_viewed, so
 * that event already carries the side.
 */
export function useGuideVisit(hasSession: boolean): GuideState | null {
  const [state, setState] = useState<GuideState | null>(null);
  // A layout effect runs before the page's ordinary effects, menu_viewed among them.
  React.useLayoutEffect(() => {
    if (!hasSession || state) return;
    setState(startGuideVisit(DEMO_MODE));
  }, [hasSession, state]);
  return state;
}

export interface FirstVisitGuideControl {
  /** "How to order" can be shown. */
  available: boolean;
  open: boolean;
  /** The guide has been opened at least once on this page: keep it mounted so it can animate and close. */
  mounted: boolean;
  payAtTable: boolean;
  show: () => void;
  done: (outcome: GuideOutcome) => void;
}

export function useFirstVisitGuide({
  state, seated, menuOnly, blocked,
}: { state: GuideState | null; seated: boolean; menuOnly: boolean | null; blocked: boolean }): FirstVisitGuideControl {
  const { data: service } = useQuery({
    queryKey: ['service-status'],
    queryFn: getServiceStatus,
    staleTime: 60_000,
    retry: 1,
    enabled: seated,
  });
  const alreadyOrdering = useCartStore((s) => s.items.length > 0 || s.lastOrderTime !== null);
  const [current, setCurrent] = useState<GuideState | null>(state);
  useEffect(() => { if (state && !current) setCurrent(state); }, [state, current]);

  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const autoTried = useRef(false);

  const eligible = shouldAutoShow({
    seated, menuOnly, orderingEnabled: service?.ordering_enabled, state: current, alreadyOrdering, blocked,
  });

  useEffect(() => {
    if (!eligible || autoTried.current) return;
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    const attempt = () => {
      if (document.querySelector(BUSY)) {
        if (Date.now() - started < WAIT_FOR_OPEN_MS) timer = setTimeout(attempt, 400);
        else autoTried.current = true;
        return;
      }
      autoTried.current = true;
      setMounted(true);
      setOpen(true);
    };
    timer = setTimeout(attempt, OPEN_AFTER_MS);
    return () => clearTimeout(timer);
  }, [eligible]);

  const show = useCallback(() => { setMounted(true); setOpen(true); }, []);
  const done = useCallback((outcome: GuideOutcome) => {
    setOpen(false);
    setCurrent((s) => (s ? endGuide(s, outcome) : s));
  }, []);

  return {
    available: canOpenGuide(seated, menuOnly) && service?.ordering_enabled !== false,
    open,
    mounted,
    payAtTable: service?.pay_at_table_enabled !== false,
    show,
    done,
  };
}
