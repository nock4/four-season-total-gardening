/**
 * The 3-step tour the first time the calmer editor opens: tap a plant (its card opens),
 * drag it, undo. Each step moves on when the gardener does it; "Skip" ends it. Shown once
 * per device.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { TOUR_KEY } from '../core/firstrun';
import { isDesktop } from './desktop';
import { setState, useStore } from './store';

const STEPS = [
  { title: 'Tap a plant', text: 'Tap a plant in your bed to see what it is.' },
  { title: 'Drag it', text: 'Press on a plant patch and drag it to move it.' },
  { title: 'Undo', text: 'Changed your mind? Tap ↶ at the top to take it back.' },
] as const;

const tourDone = () => {
  try {
    return globalThis.localStorage?.getItem(TOUR_KEY) === '1';
  } catch {
    return true;
  }
};
const markDone = () => {
  try {
    globalThis.localStorage?.setItem(TOUR_KEY, '1');
  } catch {
    /* private mode */
  }
};

export function Tour() {
  const st = useStore();
  const [step, setStep] = useState<number | null>(() => (tourDone() ? null : 0));
  const base = useRef<{ past: number; future: number } | null>(null);
  const s = st.session;
  const past = s?.past.length ?? 0;
  const future = s?.future.length ?? 0;
  useEffect(() => {
    if (step === null) return;
    if (step === 0 && (st.selected || st.infoId)) {
      base.current = { past, future };
      setStep(1);
    } else if (step === 1 && base.current && past > base.current.past) {
      base.current = { past, future };
      setStep(2);
    } else if (step === 2 && base.current && future > base.current.future) {
      finish();
    }
  }, [step, st.selected, st.infoId, past, future]);
  useEffect(() => {
    document.body.classList.toggle('tour-undo', step === 2);
    // step 1 spotlights one plant's number on the plan (see .spot-ring)
    document.body.classList.toggle('tour-spot', step === 0 && st.view === 'plan');
    return () => document.body.classList.remove('tour-undo', 'tour-spot');
  }, [step, st.view]);
  const finish = () => {
    markDone();
    setStep(null);
  };
  if (step === null || !st.beginner || st.view !== 'plan') return null;
  const t =
    step === 0
      ? {
          ...STEPS[0],
          ...(isDesktop()
            ? { title: 'Click a plant', text: 'Click a plant in your bed to see what it is.' }
            : { text: 'Tap the ringed number to see which plant grows there.' }),
        }
      : STEPS[step]!;
  return (
    <div class="tour" role="dialog" aria-label="Quick tour" data-testid="tour">
      <p class="tour-step muted small">
        {step + 1} of {STEPS.length}
      </p>
      <p class="tour-title">{t.title}</p>
      <p class="tour-text">{t.text}</p>
      <div class="tour-actions">
        <button class="ghost" onClick={finish}>
          End tour
        </button>
        {step < 2 && (
          <button
            class="ghost"
            onClick={() => {
              base.current = { past, future };
              if (step === 0) setState({ selected: null });
              setStep(step + 1);
            }}
          >
            Skip this step
          </button>
        )}
      </div>
    </div>
  );
}
