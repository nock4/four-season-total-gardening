import { Label } from './Catalogue';
import { Poster } from './Poster';
import { BloomNotes } from './Seasons';
/**
 * The plan at a glance, before the editor: one line about it, the main plants with photos,
 * plant count and cost, how much work it is, and where to go next. Also opened from the
 * editor's menu ("Plan summary").
 */
import type { Project } from '@fstg/schemas';
import type { Level } from '@fstg/engine';
import { useState } from 'preact/hooks';
import { photoCredits } from '@fstg/region-us-mi-se';
import { photoCreditText, photoUrl } from '../core/card';
import {
  WORK_HINT,
  WORK_LABEL,
  bedsLine,
  copyFileName,
  costRange,
  showcasePlants,
  summaryLine,
} from '../core/firstrun';
import { projectForExport } from '../core/aerial';
import { exportProjectText } from '../core/projectFile';
import { lightLevelOf } from '../core/plants';
import { isDesktop } from './desktop';
import { downloadText } from './download';
import { setState, speciesById, toast, useStore } from './store';
import './firstrun.css';

const workKey = (id: string) => `fstg.work.${id}`;

/** The upkeep the gardener asked for in the first-run quiz (kept on this device). */
export function rememberWork(projectId: string, work: Level): void {
  try {
    globalThis.localStorage?.setItem(workKey(projectId), work);
  } catch {
    /* private mode */
  }
}

/** The work rating: what they asked for, else from how many kinds of plants there are. */
export function workFor(p: Project, kinds: number): Level {
  const v = globalThis.localStorage?.getItem(workKey(p.id));
  if (v === 'low' || v === 'medium' || v === 'high') return v;
  return kinds <= 4 ? 'low' : kinds <= 8 ? 'medium' : 'high';
}

/** "phone" or "computer", for "Saved on this …". */
export const deviceWord = () => (isDesktop() ? 'computer' : 'phone');

/** Download the garden as a file (no photo or location in it). */
export function saveCopy(p: Project): string {
  const name = copyFileName(p.name);
  downloadText(name, exportProjectText(projectForExport(p)));
  toast(`Saved ${name} to your downloads. Open it on another device with “Open a file”.`);
  return name;
}

export function Summary() {
  const st = useStore();
  const [copied, setCopied] = useState<string | null>(null);
  const [why, setWhy] = useState(false);
  const [poster, setPoster] = useState(false);
  if (poster) return <Poster close={() => setPoster(false)} />;
  const s = st.session!;
  const p = s.project;
  const t = s.report.totals;
  const count = t ? Object.values(t.quantities).reduce((a, b) => a + b, 0) : 0;
  const size = bedsLine(p.planting.beds);
  const sun = lightLevelOf(p.site.defaults.sunHours ?? 6);
  const line = summaryLine({ sun, styleId: p.styleId ?? '', bloom: t?.bloomMonths ?? [] });
  const kinds = t ? Object.values(t.quantities).filter((n) => n > 0).length : 0;
  const top = t ? showcasePlants(t.quantities, speciesById, kinds) : [];
  const work = workFor(p, kinds);
  const go = (patch: Parameters<typeof setState>[0]) =>
    setState({ screen: 'editor', ...(patch as object) });
  return (
    <div class="start summary" data-testid="summary">
      <div class="start-inner fr-inner packet">
        <Label title="Your plan is ready" />
        <h1 class="fr-title" data-testid="summary-line">
          {line}
        </h1>
        {size && (
          <p class="sum-size" data-testid="summary-size">
            {size}
          </p>
        )}
        <BloomNotes
          project={p}
          ids={Object.keys(t?.quantities ?? {}).filter((id) => t!.quantities[id]! > 0)}
        />
        <Label title="Plant list" count={top.length} />
        {top.length > 6 && <div class="scroll-note">Scroll for all {top.length} plants ↕</div>}
        <ul tabIndex={top.length > 6 ? 0 : undefined} class="sum-plants" aria-label="Main plants">
          {top.map(({ species: sp, count: n }) => {
            const ph = photoCredits.photos[sp.id]?.[0];
            return (
              <li class="ledger-row" key={sp.id}>
                {ph ? (
                  <img
                    src={photoUrl(ph.file)}
                    alt={sp.commonName}
                    width={ph.width}
                    height={ph.height}
                    loading="lazy"
                    sizes="auto, 110px"
                    srcset={
                      ph.thumb
                        ? `${photoUrl(ph.thumb)} 160w, ${photoUrl(ph.file)} ${ph.width}w`
                        : undefined
                    }
                    decoding="async"
                    title={photoCreditText(ph)}
                  />
                ) : (
                  <span class="sum-nophoto" aria-hidden="true" />
                )}
                <span class="sum-name">{sp.commonName}</span>
                <span class="sum-n">
                  × <span>{n}</span>
                </span>
              </li>
            );
          })}
        </ul>
        <dl class="sum-stats">
          <div>
            <dt>Plants</dt>
            <dd data-testid="summary-count">{count}</dd>
          </div>
          <div>
            <dt>Cost of plants</dt>
            <dd data-testid="summary-cost">{t ? costRange(t.cost.low, t.cost.high) : '–'}</dd>
            <dd class="sum-sub">Small plugs to larger pots</dd>
          </div>
          <div>
            <dt>Upkeep</dt>
            <dd data-testid="summary-work">{WORK_LABEL[work]}</dd>
            <dd class="sum-sub">{WORK_HINT[work]}</dd>
            {count > 0 && (
              <dd class="sum-sub">First summer: water weekly if rain falls short of 1 inch.</dd>
            )}
          </div>
        </dl>

        <div class="sum-actions">
          <button class="primary big" onClick={() => go({ view: 'plan', dialog: 'print' })}>
            Shopping list
          </button>
          <button class="big" onClick={() => go({ view: 'plan' })}>
            Edit the plan
          </button>
          <button class="big" onClick={() => go({ view: '3d', tool: 'select', draft: [] })}>
            See it in 3D
          </button>
          <button class="big" disabled={!t} onClick={() => setPoster(true)}>
            Make a poster
          </button>
        </div>
        <section class="sum-save" aria-label="Saving">
          <p class="sum-saveline">
            <span data-testid="summary-saved">Saved on this {deviceWord()}</span>
            <span aria-hidden="true">·</span>
            <button class="link" onClick={() => setCopied(saveCopy(p))} data-testid="save-copy">
              Save a copy
            </button>
            <button
              class="info-btn"
              aria-label="About saving"
              aria-expanded={why}
              onClick={() => setWhy(!why)}
            >
              i
            </button>
          </p>
          {why && (
            <p class="small" data-testid="save-why">
              Plans stay on this {deviceWord()}. To open one on another phone or computer, save a
              copy, send yourself the file (email or AirDrop), and tap “Open a file” there.
            </p>
          )}
          {copied && (
            <p class="small" role="status" data-testid="save-copy-done">
              ✓ Saved <strong>{copied}</strong> to your downloads (on iPhone: the Files app).
            </p>
          )}
        </section>
        <ul class="muted small sum-credit" aria-label="Photo credits">
          {top.map(({ species: sp }) => {
            const ph = photoCredits.photos[sp.id]?.[0];
            return ph ? (
              <li key={sp.id}>
                {sp.commonName}: {photoCreditText(ph).replace(/^Photo: /, '')}
              </li>
            ) : null;
          })}
        </ul>
      </div>
    </div>
  );
}
