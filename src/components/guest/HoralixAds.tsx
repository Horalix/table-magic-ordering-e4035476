import { useCallback, useEffect, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ArrowUpRight, X } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { useBackToClose } from '@/lib/use-dialog';
import {
  AD_RETRY_MS, HORALIX_URL, adForTurn, afterClosing, afterShowing, delayBeforeNext,
  guestBusy, readSchedule, writeSchedule,
} from '@/lib/horalix-ads';
import portrait from '@/assets/horalix/portrait.webp';
import emblem from '@/assets/horalix/emblem.webp';
import wordmark from '@/assets/horalix/wordmark.webp';

interface Ad {
  id: string;
  src: string;
  width: number;
  height: number;
  /** Behind the image: its own edge colour, so a short screen's letterboxing matches it. */
  background: string;
  /** A small logo: set on white with room around it, never wider than its pixels stay sharp. */
  logo?: boolean;
}

/** In the order they take turns. */
const ADS: readonly Ad[] = [
  { id: 'portrait', src: portrait, width: 900, height: 1125, background: '#bfc1c5' },
  { id: 'emblem', src: emblem, width: 512, height: 512, background: '#07141d' },
  { id: 'wordmark', src: wordmark, width: 441, height: 121, background: '#ffffff', logo: true },
];

const SITE = new URL(HORALIX_URL).host;

/** Resolves once the image can paint (false if it cannot load), so a pop-up never opens on an empty frame. */
function preload(src: string): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
    img.src = src;
  });
}

/**
 * Horalix's pop-up ad (the rules: src/lib/horalix-ads.ts). Mounted by App.tsx
 * on guest pages only; stays mounted from one guest page to the next, so the
 * wait carries on across navigation.
 */
const HoralixAds = () => {
  const t = useT();
  const [ad, setAd] = useState<Ad | null>(null);
  const [open, setOpen] = useState(false);
  const closeButton = useRef<HTMLButtonElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    writeSchedule(afterClosing(readSchedule(), Date.now()));
  }, []);

  // The phone's Back button closes the ad instead of leaving the page.
  useBackToClose(open, close);

  // While closed: wait for the next one, then show it. Nothing runs while one is open.
  useEffect(() => {
    if (open) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const wait = () => { timer = setTimeout(due, delayBeforeNext(readSchedule(), Date.now())); };
    const retry = () => { timer = setTimeout(due, AD_RETRY_MS); };

    async function due() {
      if (cancelled) return;
      if (guestBusy()) return retry();
      const schedule = readSchedule();
      const next = adForTurn(ADS, schedule.turn);
      const ready = await preload(next.src);
      if (cancelled) return;
      if (!ready) {
        // One that cannot load (offline) gives up its turn; the next comes after the usual wait.
        writeSchedule(afterShowing(schedule, Date.now()));
        return wait();
      }
      // Busy again while it loaded: it keeps its turn.
      if (guestBusy()) return retry();
      writeSchedule(afterShowing(schedule, Date.now()));
      setAd(next);
      setOpen(true);
    }

    wait();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [open]);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(value) => { if (!value) close(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/70 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        {ad && (
          <DialogPrimitive.Content
            data-horalix-ad={ad.id}
            // Focus lands on Close, not on the ad: Enter or Space after an
            // unexpected pop-up should dismiss it, not open another site.
            onOpenAutoFocus={(event) => { event.preventDefault(); closeButton.current?.focus({ preventScroll: true }); }}
            className="fixed left-[50%] top-[50%] z-50 w-[calc(100%-3rem)] max-w-sm max-h-[calc(100dvh-2rem)] translate-x-[-50%] translate-y-[-50%] overflow-hidden rounded-3xl bg-white font-sans text-neutral-900 shadow-2xl duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%] data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%]"
          >
            <DialogPrimitive.Title className="sr-only">{t('ad_title')}</DialogPrimitive.Title>
            <DialogPrimitive.Description className="sr-only">Horalix</DialogPrimitive.Description>
            <a
              href={HORALIX_URL}
              target="_blank"
              rel="noopener noreferrer sponsored"
              onClick={close}
              aria-label={t('ad_visit', { site: SITE })}
              className="group block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-neutral-900"
            >
              <span className="flex items-center justify-center" style={{ background: ad.background }}>
                <img
                  src={ad.src}
                  width={ad.width}
                  height={ad.height}
                  alt=""
                  decoding="async"
                  className={ad.logo
                    ? 'my-16 h-auto w-3/4 max-w-[14rem]'
                    : 'h-auto max-h-[calc(100dvh-9rem)] w-full object-contain'}
                />
              </span>
              <span className="flex items-center justify-between gap-3 border-t border-black/10 px-4 py-3">
                <span className="rounded-full border border-black/15 px-2 py-0.5 text-xs font-semibold uppercase tracking-wide rtl:tracking-normal text-neutral-500">
                  {t('ad_label')}
                </span>
                <span className="inline-flex items-center gap-1 text-sm font-semibold group-hover:underline" dir="ltr">
                  {SITE}
                  <ArrowUpRight aria-hidden className="h-4 w-4" />
                </span>
              </span>
            </a>
            <DialogPrimitive.Close
              ref={closeButton}
              className="absolute end-2 top-2 flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm transition-colors hover:bg-black/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <X aria-hidden className="h-5 w-5" />
              <span className="sr-only">{t('ad_close')}</span>
            </DialogPrimitive.Close>
          </DialogPrimitive.Content>
        )}
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
};

export default HoralixAds;
