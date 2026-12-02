/**
 * "You can order from your phone": three steps, shown once to a guest at a
 * table the first time this phone opens the menu (FirstVisitGuideRules.ts says
 * when). Loaded only when it is about to open, so the menu never waits for it.
 *
 * Each step leads with a small, moving picture drawn from the app's own pieces
 * (a dish with its Add button, the order bar, the bill button), so a guest
 * recognises them on the menu a second later. The words name the buttons with
 * the app's own labels. The language switch is on top: many guests read
 * Arabic, and they should not have to find it behind the guide first.
 *
 * Dialog semantics from Radix: focus stays inside, Escape is Skip, focus goes
 * back where it was. Swipe, the arrow keys, the dots or the buttons move
 * between steps. With reduced motion, every picture is its last frame, still.
 */
import React, { useContext, useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { AnimatePresence, motion, useReducedMotion, type PanInfo } from 'framer-motion';
import {
  Banknote, ChefHat, CreditCard, Hand, HandPlatter, Plus, ReceiptText, ShoppingBag, UtensilsCrossed, Check,
} from 'lucide-react';
import { useLanguageStore, useT, type Locale, localeLabels } from '@/lib/i18n';
import { easeEnter, springSheet } from '@/lib/motion';
import type { GuideOutcome } from './FirstVisitGuideRules';

const LOCALES: Locale[] = ['en', 'bs', 'ar'];
const SHORT: Record<Locale, string> = { en: 'EN', bs: 'BS', ar: 'عربي' };
const STEPS = 3;

export interface FirstVisitGuideProps {
  open: boolean;
  /** Pay at the table (cash or the waiter's terminal) is on; otherwise guests pay by card when they order. */
  payAtTable: boolean;
  onDone: (outcome: GuideOutcome) => void;
}

const FirstVisitGuide = ({ open, payAtTable, onDone }: FirstVisitGuideProps) => {
  const t = useT();
  const { locale, setLocale } = useLanguageStore();
  const rtl = locale === 'ar';
  const reduce = useReducedMotion() ?? false;
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState(1);
  const primaryRef = useRef<HTMLButtonElement>(null);
  // Radix gives focus back only to a Dialog.Trigger, and the guide has none (it
  // opens by itself, or from "How to order"): it is given back here instead.
  const returnTo = useRef<HTMLElement | null>(null);
  const clock = useClock(reduce, step);

  useEffect(() => { if (open) setStep(0); }, [open]);

  const go = (next: number) => {
    if (next < 0 || next >= STEPS) return;
    setDir(next > step ? 1 : -1);
    setStep(next);
  };
  const forward = () => (step === STEPS - 1 ? onDone('finished') : go(step + 1));

  const onDragEnd = (_: unknown, info: PanInfo) => {
    const dx = rtl ? -info.offset.x : info.offset.x;
    if (dx < -48) go(step + 1);
    else if (dx > 48) go(step - 1);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    // Only when the focus is not in the language switch, whose own arrows mean "next language".
    if ((e.target as HTMLElement).closest('[data-guide-lang]')) return;
    const ahead = (e.key === 'ArrowRight') !== rtl;
    e.preventDefault();
    go(step + (ahead ? 1 : -1));
  };

  const add = t('add');
  const send = t('send_order');
  const bill = t('request_bill');
  const call = t('call_waiter');
  const copy = [
    { title: t('guide_step1_title'), body: t('guide_step1_body', { add }) },
    { title: t('guide_step2_title'), body: t('guide_step2_body', { send }) },
    payAtTable
      ? { title: t('guide_step3_title'), body: t('guide_step3_body', { bill }) }
      : { title: t('guide_step3_card_title'), body: t('guide_step3_card_body') },
  ];

  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!next) onDone('skipped'); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0 motion-reduce:animate-none" />
        <Dialog.Content
          dir={rtl ? 'rtl' : 'ltr'}
          lang={locale}
          onKeyDown={onKeyDown}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            const was = document.activeElement;
            returnTo.current = was instanceof HTMLElement && was !== document.body ? was : null;
            primaryRef.current?.focus();
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            if (returnTo.current?.isConnected) returnTo.current.focus();
          }}
          // A stray tap on the dimmed menu does nothing; Skip is one tap away.
          onPointerDownOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
          aria-describedby="guide-step-text"
          data-testid="first-visit-guide"
          className="fixed inset-x-0 bottom-0 z-50 mx-auto w-full max-w-md outline-none sm:bottom-auto sm:top-1/2 sm:-translate-y-1/2 sm:px-4"
        >
          <motion.div
            initial={reduce ? false : { y: 48, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={springSheet}
            className="rounded-t-[28px] bg-background px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-[28px] sm:pb-5"
          >
            {/* The handle says "this is a sheet"; it is not a control. */}
            <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-border sm:hidden" aria-hidden />
            <Dialog.Title className="sr-only">{t('guide_dialog_label')}</Dialog.Title>

            <div className="flex items-center justify-between gap-3">
              <div data-guide-lang role="group" aria-label={t('change_language')} className="flex rounded-full bg-muted p-0.5">
                {LOCALES.map((l) => (
                  <button
                    key={l}
                    type="button"
                    lang={l}
                    aria-pressed={locale === l}
                    aria-label={localeLabels[l]}
                    onClick={() => setLocale(l)}
                    className={`min-h-[44px] min-w-[44px] rounded-full px-3 font-sans text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      locale === l ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {SHORT[l]}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => onDone('skipped')}
                className="min-h-[44px] rounded-full px-3 font-sans text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {t('guide_skip')}
              </button>
            </div>

            <motion.div
              drag={reduce ? false : 'x'}
              dragConstraints={{ left: 0, right: 0 }}
              dragElastic={0.18}
              onDragEnd={onDragEnd}
              className="mt-3 touch-pan-y select-none"
            >
              <div className="relative h-[176px] overflow-hidden rounded-3xl bg-[radial-gradient(120%_90%_at_50%_0%,hsl(var(--primary)/0.16),hsl(var(--primary)/0.05))]">
                <AnimatePresence mode="wait" custom={dir}>
                  <motion.div
                    key={step}
                    custom={dir}
                    initial={reduce ? false : { opacity: 0, x: (rtl ? -1 : 1) * dir * 28 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={reduce ? { opacity: 0 } : { opacity: 0, x: (rtl ? 1 : -1) * dir * 28 }}
                    transition={{ duration: 0.24, ease: easeEnter }}
                    className="absolute inset-0 flex items-center justify-center"
                    aria-hidden
                  >
                    <ClockContext.Provider value={clock}>
                    {step === 0 && <AddScene add={add} viewOrder={t('view_order')} still={reduce} />}
                    {step === 1 && <SendScene send={send} kitchen={t('guide_kitchen')} still={reduce} />}
                    {step === 2 && (payAtTable
                      ? <BillScene bill={bill} card={t('guide_card')} cash={t('guide_cash')} still={reduce} />
                      : <CardScene still={reduce} />)}
                    </ClockContext.Provider>
                  </motion.div>
                </AnimatePresence>
              </div>

              <div id="guide-step-text" aria-live="polite" className="mt-5 min-h-[104px]">
                <p className="sr-only">{t('guide_step_of', { n: step + 1, total: STEPS })}</p>
                <h3 className="font-serif text-[26px] font-semibold leading-tight text-foreground">{copy[step].title}</h3>
                <p className="mt-2 font-sans text-[15px] leading-relaxed text-muted-foreground">{copy[step].body}</p>
                {step === STEPS - 1 && (
                  <p className="mt-3 flex items-center gap-2 font-sans text-[13px] text-muted-foreground">
                    <Hand className="h-4 w-4 shrink-0 text-primary" aria-hidden />
                    {t('guide_waiter_note', { call })}
                  </p>
                )}
              </div>
            </motion.div>

            <div className="mt-3 flex items-center justify-center gap-1" role="group" aria-label={t('guide_dialog_label')}>
              {Array.from({ length: STEPS }, (_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => go(i)}
                  aria-label={t('guide_step_of', { n: i + 1, total: STEPS })}
                  aria-current={i === step ? 'step' : undefined}
                  className="flex h-11 min-w-[44px] items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-full"
                >
                  <span className={`block h-1.5 rounded-full transition-all duration-300 motion-reduce:transition-none ${i === step ? 'w-6 bg-primary' : 'w-1.5 bg-border'}`} />
                </button>
              ))}
            </div>

            <div className="mt-3 flex gap-2">
              {step > 0 && (
                <button
                  type="button"
                  onClick={() => go(step - 1)}
                  className="min-h-[52px] rounded-2xl px-4 font-sans text-[15px] font-semibold text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {t('guide_back')}
                </button>
              )}
              <button
                ref={primaryRef}
                type="button"
                onClick={forward}
                className="min-h-[52px] flex-1 rounded-2xl bg-sage-dark px-5 font-sans text-base font-semibold text-white shadow-lg shadow-primary/25 transition-transform active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                {step === STEPS - 1 ? t('guide_start') : t('guide_next')}
              </button>
            </div>
          </motion.div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

export default FirstVisitGuide;

/* ---- The pictures --------------------------------------------------------
 * Each loops gently while the step is open: something is tapped, and what it
 * leads to appears. `still` (reduced motion) shows the last frame and nothing
 * moves. Shapes and colours are the menu's own: cards, the sage order bar,
 * the round buttons.
 */

/** One beat of every picture: tap, then what it leads to, then a pause. */
const PERIOD_MS = 3000;
const LOOP = { repeat: Infinity, repeatDelay: 1.4 } as const;

/** Milliseconds into the current beat; restarts with each step. Still (reduced motion): the end of the beat. */
const ClockContext = React.createContext(PERIOD_MS);
function useClock(still: boolean, restartKey: number): number {
  const [ms, setMs] = useState(still ? PERIOD_MS : 0);
  useEffect(() => {
    if (still) { setMs(PERIOD_MS); return undefined; }
    const start = Date.now();
    setMs(0);
    const id = setInterval(() => setMs((Date.now() - start) % PERIOD_MS), 100);
    return () => clearInterval(id);
  }, [still, restartKey]);
  return ms;
}

/** A finger's tap: a ring that grows and fades where the button is. */
const Tap = ({ delay, still, className = '' }: { delay: number; still: boolean; className?: string }) =>
  still ? null : (
    <motion.span
      className={`pointer-events-none absolute rounded-full border-2 border-primary/70 ${className}`}
      initial={{ scale: 0.4, opacity: 0 }}
      animate={{ scale: [0.4, 1.25, 1.5], opacity: [0, 0.9, 0] }}
      transition={{ duration: 0.7, delay, ease: 'easeOut', ...LOOP, repeatDelay: 2.3 }}
      aria-hidden
    />
  );

/** What a tap leads to: rises in `delay` seconds into each beat and stays until just before the next. */
const Later = ({ delay, still, children, className = '' }: { delay: number; still: boolean; children: React.ReactNode; className?: string }) => {
  const ms = useContext(ClockContext);
  if (still) return <div className={className}>{children}</div>;
  const on = ms >= delay * 1000 && ms < PERIOD_MS - 250;
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 10 }}
      animate={on ? { opacity: 1, y: 0 } : { opacity: 0, y: 10 }}
      transition={{ duration: on ? 0.35 : 0.2, ease: easeEnter }}
    >
      {children}
    </motion.div>
  );
};

const Bar = ({ w, tone = 'strong' }: { w: string; tone?: 'strong' | 'soft' }) => (
  <span className={`block h-2.5 rounded-full ${w} ${tone === 'strong' ? 'bg-foreground/75' : 'bg-muted-foreground/25'}`} />
);

function AddScene({ add, viewOrder, still }: { add: string; viewOrder: string; still: boolean }) {
  return (
    <div className="relative flex w-[244px] flex-col gap-3">
      <div className="flex items-center gap-3 rounded-2xl bg-card p-2.5 shadow-sm ring-1 ring-border/60">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[linear-gradient(135deg,hsl(var(--primary)/0.35),hsl(var(--accent)/0.25))]">
          <UtensilsCrossed className="h-5 w-5 text-white" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1.5"><Bar w="w-20" /><Bar w="w-12" tone="soft" /></span>
        <span className="relative">
          <motion.span
            className="flex h-8 items-center gap-1 rounded-full bg-primary px-3 font-sans text-xs font-semibold text-primary-foreground"
            animate={still ? undefined : { scale: [1, 1, 0.9, 1] }}
            transition={{ duration: 0.7, times: [0, 0.55, 0.75, 1], ...LOOP, repeatDelay: 2.3 }}
          >
            <Plus className="h-3.5 w-3.5" /> <span className="max-w-[72px] truncate">{add}</span>
          </motion.span>
          <Tap delay={0.2} still={still} className="-inset-2" />
        </span>
      </div>
      <Later delay={0.75} still={still}>
        <div className="flex h-11 items-center gap-2.5 rounded-2xl bg-sage-dark px-3.5 text-white shadow-lg shadow-primary/25">
          <span className="relative">
            <ShoppingBag className="h-[18px] w-[18px]" />
            <span className="absolute -end-2 -top-2 grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[10px] font-bold text-accent-foreground">1</span>
          </span>
          <span className="min-w-0 truncate font-sans text-[13px] font-semibold">{viewOrder}</span>
        </div>
      </Later>
    </div>
  );
}

function SendScene({ send, kitchen, still }: { send: string; kitchen: string; still: boolean }) {
  return (
    <div className="relative flex w-[264px] items-center justify-between">
      <div className="relative flex w-[132px] flex-col gap-2 rounded-2xl bg-card p-2.5 shadow-sm ring-1 ring-border/60">
        <span className="flex items-center gap-2"><Bar w="w-6" /><Bar w="w-14" tone="soft" /></span>
        <span className="flex items-center gap-2"><Bar w="w-6" /><Bar w="w-10" tone="soft" /></span>
        <span className="relative mt-1 block">
          <motion.span
            className="flex h-8 items-center justify-center rounded-xl bg-sage-dark px-2 font-sans text-[11px] font-semibold text-white"
            animate={still ? undefined : { scale: [1, 1, 0.92, 1] }}
            transition={{ duration: 0.7, times: [0, 0.55, 0.75, 1], ...LOOP, repeatDelay: 2.3 }}
          >
            <span className="truncate">{send}</span>
          </motion.span>
          <Tap delay={0.2} still={still} className="-inset-1.5" />
        </span>
      </div>
      {/* The ticket on its way. */}
      {!still && (
        <motion.span
          className="absolute start-[118px] top-[34%] h-7 w-6 rounded-md bg-card shadow ring-1 ring-border/70"
          initial={{ opacity: 0, x: 0 }}
          animate={{ opacity: [0, 1, 1, 0], x: [0, 30, 62, 74] }}
          transition={{ duration: 1.1, delay: 0.75, times: [0, 0.2, 0.8, 1], ease: 'easeInOut', ...LOOP, repeatDelay: 1.9 }}
          style={{ originX: 0 }}
          aria-hidden
        >
          <span className="mx-auto mt-1.5 block h-0.5 w-3 rounded bg-muted-foreground/40" />
          <span className="mx-auto mt-1 block h-0.5 w-3 rounded bg-muted-foreground/40" />
        </motion.span>
      )}
      <div className="flex w-[96px] flex-col items-center gap-1.5">
        <span className="grid h-14 w-14 place-items-center rounded-full bg-card shadow-sm ring-1 ring-border/60">
          <ChefHat className="h-6 w-6 text-primary" />
        </span>
        <span className="font-sans text-[11px] font-semibold text-foreground">{kitchen}</span>
        <Later delay={1.7} still={still}>
          <span className="flex items-center gap-1 rounded-full bg-primary/15 px-2 py-1 text-primary">
            <HandPlatter className="h-4 w-4" /><Check className="h-3.5 w-3.5" />
          </span>
        </Later>
      </div>
    </div>
  );
}

function BillScene({ bill, card, cash, still }: { bill: string; card: string; cash: string; still: boolean }) {
  return (
    <div className="relative flex w-[252px] flex-col items-center gap-3">
      <span className="relative">
        <motion.span
          className="flex h-10 items-center gap-2 rounded-full bg-card px-4 font-sans text-[13px] font-semibold text-foreground shadow-sm ring-1 ring-border/60"
          animate={still ? undefined : { scale: [1, 1, 0.93, 1] }}
          transition={{ duration: 0.7, times: [0, 0.55, 0.75, 1], ...LOOP, repeatDelay: 2.3 }}
        >
          <ReceiptText className="h-4 w-4 text-primary" /> <span className="max-w-[150px] truncate">{bill}</span>
        </motion.span>
        <Tap delay={0.2} still={still} className="-inset-1.5" />
      </span>
      <Later delay={0.8} still={still} className="flex items-center gap-2">
        <span className="grid h-11 w-11 place-items-center rounded-full bg-primary text-primary-foreground shadow-sm">
          <HandPlatter className="h-5 w-5" />
        </span>
        <span className="flex h-9 items-center gap-1.5 rounded-full bg-card px-3 font-sans text-xs font-semibold text-foreground ring-1 ring-border/60">
          <CreditCard className="h-4 w-4 text-primary" /> {card}
        </span>
        <span className="flex h-9 items-center gap-1.5 rounded-full bg-card px-3 font-sans text-xs font-semibold text-foreground ring-1 ring-border/60">
          <Banknote className="h-4 w-4 text-primary" /> {cash}
        </span>
      </Later>
    </div>
  );
}

function CardScene({ still }: { still: boolean }) {
  return (
    <div className="relative flex items-center gap-3">
      <span className="grid h-14 w-14 place-items-center rounded-2xl bg-card shadow-sm ring-1 ring-border/60">
        <CreditCard className="h-6 w-6 text-primary" />
      </span>
      <Later delay={0.6} still={still}>
        <span className="grid h-11 w-11 place-items-center rounded-full bg-primary text-primary-foreground"><Check className="h-5 w-5" /></span>
      </Later>
    </div>
  );
}
