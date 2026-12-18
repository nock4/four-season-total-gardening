/**
 * First-run welcome, the short "How to" sheet and the About / credits sheet.
 * Plain words for a first-time gardener on a phone; no network, no tracking.
 */
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { photoCredits } from '@fstg/region-us-mi-se';
import { openDemo } from './files';
import { photoCreditText } from '../core/card';
import { speciesById } from './store';
import { setState } from './store';

export const WELCOME_KEY = 'fstg.welcomed';
export const REPO_URL = 'https://github.com/nock4/four-seasons-total-gardening';

export function welcomeSeen(): boolean {
  try {
    return globalThis.localStorage?.getItem(WELCOME_KEY) === '1';
  } catch {
    return true;
  }
}
export function markWelcomed(): void {
  try {
    localStorage.setItem(WELCOME_KEY, '1');
  } catch {
    /* private mode: show it again next time, that's fine */
  }
}

/** A bottom sheet on phones, a centred card on desktop. Escape or the ✕ closes it. */
function Sheet(props: {
  id: string;
  title: string;
  onClose: () => void;
  children: ComponentChildren;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // layout effect: the Escape handler is live as soon as the sheet is on screen
  useLayoutEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, []);
  return (
    <div class="modal-back" onClick={(e) => e.target === e.currentTarget && props.onClose()}>
      <div
        ref={ref}
        class={`dialog sheet-dialog${props.wide ? ' wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${props.id}-title`}
        tabIndex={-1}
      >
        <div class="sheet-head">
          <h2 id={`${props.id}-title`}>{props.title}</h2>
          <button class="ghost" aria-label="Close" onClick={props.onClose}>
            ✕
          </button>
        </div>
        {props.children}
      </div>
    </div>
  );
}

/** Shown once, on the first visit. */
export function WelcomeSheet({ onClose }: { onClose: () => void }) {
  const done = () => {
    markWelcomed();
    onClose();
  };
  return (
    <Sheet id="welcome" title="Welcome" onClose={done}>
      <p class="lede-s">
        Plan a garden for your own yard with plants that are <strong>native to Michigan</strong>:
        draw the lot, mark sun and soil, and the app suggests plants that suit each spot, with
        counts and a cost range.
      </p>
      <ul class="welcome-points">
        <li>
          <span aria-hidden="true">✓</span> Free, no account. Works in your browser, even without
          signal once it has loaded.
        </li>
        <li>
          <span aria-hidden="true">✓</span> Your plans stay on this device unless you save a file.
          No ads, no tracking.
        </li>
        <li>
          <span aria-hidden="true">✓</span> AI is optional. You can ask ChatGPT, Claude or Gemini
          for ideas by copy and paste, or never use it.
        </li>
      </ul>
      <div class="welcome-actions">
        <button
          class="primary"
          onClick={() => {
            done();
            setState({ screen: 'wizard' });
          }}
        >
          Start my yard
        </button>
        <button
          onClick={() => {
            done();
            void openDemo();
          }}
        >
          Try the demo yard
        </button>
      </div>
      <p class="muted small">
        Plant facts marked “estimate” are still being checked.{' '}
        <button
          class="link"
          onClick={() => {
            markWelcomed();
            setState({ dialog: 'help' });
            onClose();
          }}
        >
          How it works
        </button>
      </p>
    </Sheet>
  );
}

/** The short how-to. */
export function HelpSheet() {
  const close = () => setState({ dialog: null });
  return (
    <Sheet id="help" title="How to use it" onClose={close}>
      <ol class="help-steps">
        <li>
          <strong>Start.</strong> Answer 6 quick questions for a ready-made plan, or start a blank
          lot. The demo yard is an invented example to play with.
        </li>
        <li>
          <strong>Draw your yard</strong> (Site): the lot, house, paving and trees, then where it’s
          sunny, shady, wet or clay. Tap corners, or type sizes.
        </li>
        <li>
          <strong>Plant</strong> (Plant): draw a bed, pick a plant in the Plants tab, then tap or
          draw in the bed. Plants that suit the spot come first.
        </li>
        <li>
          <strong>Check</strong> the Checks and Totals tabs: spacing, sun and soil fit, plant
          counts, cost and bloom through the year.
        </li>
        <li>
          <strong>See it in 3D</strong>: Plan → 3D. Walk around, tap a plant to read about it.
        </li>
        <li>
          <strong>Ask an AI</strong> (optional): copy your request, paste it into ChatGPT, Claude or
          Gemini, paste the reply back. You see every change before it happens.
        </li>
        <li>
          <strong>Print</strong>: ⋯ menu → plan sheet, plant list and install sheet.
        </li>
      </ol>
      <p class="muted small">
        Undo is always one tap away (↶). Everything saves on this device as you go.
      </p>
      <div class="row end">
        <button class="primary" onClick={close}>
          Got it
        </button>
      </div>
    </Sheet>
  );
}

const DATA_SOURCES: [string, string, string][] = [
  ['USDA PLANTS Database', 'https://plants.usda.gov', 'public domain'],
  [
    'National Wetland Plant List (US Army Corps of Engineers)',
    'https://wetland-plants.sec.usace.army.mil',
    'public domain',
  ],
  [
    'Silvics of North America (US Forest Service)',
    'https://www.srs.fs.usda.gov/pubs/misc/ag_654/table_of_contents.htm',
    'public domain',
  ],
  ['SSURGO soils (USDA NRCS)', 'https://sdmdataaccess.nrcs.usda.gov', 'public domain'],
  ['World Checklist of Vascular Plants (Kew)', 'https://powo.science.kew.org', 'CC BY 4.0'],
  ['NatureServe Explorer', 'https://explorer.natureserve.org', 'CC BY 4.0'],
  ['USA National Phenology Network', 'https://www.usanpn.org', 'CC BY 4.0'],
  [
    'Herbarium records via GBIF (CMU, Harvard, NYBG, Prairie Fen)',
    'https://www.gbif.org',
    'CC BY 4.0 / CC0',
  ],
  ['Lepidoptera genus totals (Dryad)', 'https://datadryad.org', 'CC0'],
  ['Michigan Flora', 'https://michiganflora.net', 'cited by record, nothing copied'],
];

/** Every plant photo with its author, licence and source page (from photos/credits.json). */
function PhotoCreditsList() {
  const rows = Object.entries(photoCredits.photos).flatMap(([id, list]) =>
    list.map((p, i) => ({ id, i, p, name: speciesById.get(id)?.commonName ?? id })),
  );
  if (rows.length === 0) return null;
  rows.sort((a, b) => a.name.localeCompare(b.name) || a.i - b.i);
  return (
    <>
      <h3>Plant photos</h3>
      <p class="small">
        Plant photos are by iNaturalist and Wikimedia Commons contributors, used under CC0, CC BY or
        public domain terms. Each card links to the original.
      </p>
      <details class="small photo-credits" data-testid="photo-credits">
        <summary>All {rows.length} photo credits</summary>
        <ul>
          {rows.map(({ id, i, p, name }) => (
            <li key={`${id}-${i}`}>
              {name}
              {i > 0 ? ' (2)' : ''}:{' '}
              <a href={p.sourceUrl} target="_blank" rel="noopener noreferrer">
                {photoCreditText(p)}
              </a>{' '}
              <span class="muted">
                (
                <a href={p.licenseUrl} target="_blank" rel="noopener noreferrer">
                  licence
                </a>
                )
              </span>
            </li>
          ))}
        </ul>
      </details>
    </>
  );
}

/** Credits, data sources, licences and the privacy promise. */
export function AboutSheet() {
  const close = () => setState({ dialog: null });
  return (
    <Sheet id="about" title="About" onClose={close} wide>
      <p>
        Four Seasons Total Gardening is free and open source (MIT).{' '}
        <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
          Source code on GitHub
        </a>
        .
      </p>
      <h3>Your privacy</h3>
      <p class="small">
        No accounts, no ads, no analytics, no tracking. Your gardens are kept in this browser and
        only leave it when you save a file or copy text yourself. The app makes no network requests
        of its own, with two exceptions, each only when you press its button: the expert “use my own
        API key” option, and the aerial photo (Site → Aerial photo).
      </p>
      <p class="small" data-testid="aerial-privacy">
        Your address never leaves your device except to look it up. It isn't saved anywhere. The
        aerial photo and where it was taken are kept only in this browser, and they stay out of
        project files, pictures and Ask AI unless you tick “include aerial photo and location” when
        you export.
      </p>
      <h3>Aerial photos and address search</h3>
      <p class="small">
        Imagery: USDA NAIP imagery via USGS The National Map (public domain), with USGS The National
        Map Imagery Only as a fallback (public domain). Address search:{' '}
        <a href="https://nominatim.openstreetmap.org/" target="_blank" rel="noopener noreferrer">
          OpenStreetMap Nominatim
        </a>
        ; data ©{' '}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
          OpenStreetMap contributors
        </a>
        , ODbL.
      </p>
      <h3>Plant facts</h3>
      <p class="small">
        Plant facts marked “estimate” are still being checked. Toxicity and edibility show “Not
        checked yet” until a source confirms them. Always check before eating or planting near pets
        and children.
      </p>
      <h3>3D plants</h3>
      <p class="small">
        <a
          href="https://github.com/SamG-Coder/ProcThreeTree"
          target="_blank"
          rel="noopener noreferrer"
        >
          TreeGen
        </a>{' '}
        by SamG-Coder (MIT);{' '}
        <a href="https://github.com/maxliebscher/WeedsJS" target="_blank" rel="noopener noreferrer">
          WeedsJS
        </a>{' '}
        by Max Liebscher (MIT, optional trial);{' '}
        <a href="https://threejs.org" target="_blank" rel="noopener noreferrer">
          three.js
        </a>{' '}
        (MIT).
      </p>
      <h3>Plant data sources</h3>
      <ul class="small about-sources">
        {DATA_SOURCES.map(([name, url, lic]) => (
          <li key={name}>
            <a href={url} target="_blank" rel="noopener noreferrer">
              {name}
            </a>{' '}
            <span class="muted">({lic})</span>
          </li>
        ))}
      </ul>
      <PhotoCreditsList />
      <p class="muted small">
        Full list with versions and licence texts: THIRD_PARTY.md in the source code.
      </p>
      <div class="row end">
        <button class="primary" onClick={close}>
          Close
        </button>
      </div>
    </Sheet>
  );
}
