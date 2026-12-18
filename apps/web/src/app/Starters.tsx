/**
 * Starter plans: the "Start from a plan" screen, the plan summary shown in Totals and on the
 * print sheet, and the "Goes well with" list on plant cards. Every change runs as a command.
 */
import { useMemo, useState } from 'preact/hooks';
import type { Project, Species, Starter, ValidationReport } from '@fstg/schemas';
import { conditionsAt, executeAll, findItem } from '@fstg/engine';
import { saveProject } from '../core/storage';
import {
  fmtArea,
  fmtFtIn,
  localizeMessage,
  parseLen,
  toDisplay,
  type UnitSystem,
} from '../core/units';
import { LIGHT_LABEL, lightLevelOf, SOIL_LABEL, WATER_LABEL } from '../core/plants';
import { itemCentre } from '../core/edit';
import {
  clampSize,
  leftOut,
  openStarter,
  plantedIds,
  seasonHighlights,
  starterRows,
  SEASONS,
} from '../core/starters';
import { addCompanionCommand, bloomSpan, companionsFor } from '../core/companions';
import {
  allSpecies,
  allStarters,
  allStyles,
  ctx,
  openProject,
  run,
  setState,
  speciesById,
  toast,
  useStore,
} from './store';

const SEASON_LABEL = { spring: 'Spring', summer: 'Summer', fall: 'Fall', winter: 'Winter' };
const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

/** "Full sun · dry or average soil · loam or sand" */
export function suitsText(st: Starter): string {
  const ord = <T extends string>(xs: readonly T[], order: readonly T[]) =>
    [...xs].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const light = ord(st.suits.light, ['full', 'part', 'shade'])
    .map((l) => LIGHT_LABEL[l].toLowerCase())
    .join(' or ');
  const water = ord(st.suits.moisture, ['dry', 'medium', 'wet'])
    .map((m) => WATER_LABEL[m].toLowerCase())
    .join(' or ');
  const soil = ord(st.suits.textures, ['sand', 'loam', 'clay'])
    .map((t) => SOIL_LABEL[t].toLowerCase())
    .join(' or ');
  return `${light.charAt(0).toUpperCase()}${light.slice(1)} · ${water} ground · ${soil} soil`;
}

const sizeText = (st: Starter, u: UnitSystem) =>
  `${fmtFtIn(st.bed.width, u)} × ${fmtFtIn(st.bed.depth, u)}`;

/** Heights offered for a plan with a height limit (metres): 18, 24, 30 and 36 in. */
const CAPS = [0.4572, 0.6096, 0.762, 0.9144];

/** Plan + report for a starter at a size and height limit (computed on the device). */
function preview(st: Starter, w: number, d: number, cap: number | undefined, carGaps = true) {
  const o = openStarter(st, ctx, { width: w, depth: d, carGaps }, { id: `preview-${st.id}` });
  const cmd = { ...o.planting[0]!, ...(cap !== undefined ? { maxHeight: cap } : {}) };
  const r = executeAll(o.site, [cmd] as typeof o.planting, ctx);
  return { o, cmd, project: r.project, report: r.report };
}

export function StarterScreen() {
  const st = useStore();
  const u = st.units;
  const [pick, setPick] = useState<string | null>(null);
  const chosen = allStarters.find((s) => s.id === pick) ?? null;
  return (
    <div class="start wizard starters">
      <div class="start-inner">
        <header class="wiz-head">
          <button
            class="ghost wiz-back"
            onClick={() => (pick ? setPick(null) : setState({ screen: 'start' }))}
          >
            ← {pick ? 'All plans' : 'Back'}
          </button>
        </header>
        {!chosen ? (
          <section aria-labelledby="starters-h">
            <h2 id="starters-h">Pick a ready-made plan</h2>
            <p class="muted small">
              Six ready-made Michigan native plans for common spots. Tap one to see what's in it and
              set your own bed size; the plan fits itself to the size you give it.
            </p>
            <div class="cards styles starter-list" role="list">
              {allStarters.map((s) => (
                <button
                  key={s.id}
                  role="listitem"
                  class="choice starter-card"
                  data-starter={s.id}
                  onClick={() => setPick(s.id)}
                >
                  <strong>{s.name}</strong>
                  <span class="small">{suitsText(s)}</span>
                  <span class="small">About {sizeText(s, u)}</span>
                  <span>{s.summary.split('. ')[0]}.</span>
                  <span class="see-plan" aria-hidden="true">
                    See the plan ›
                  </span>
                </button>
              ))}
            </div>
          </section>
        ) : (
          <StarterDetail st={chosen} u={u} />
        )}
      </div>
    </div>
  );
}

function StarterDetail({ st, u }: { st: Starter; u: UnitSystem }) {
  const [w, setW] = useState(String(toDisplay(st.bed.width, u)));
  const [d, setD] = useState(String(toDisplay(st.bed.depth, u)));
  const [cap, setCap] = useState<number | undefined>(st.maxHeight);
  const wm = parseLen(w, u) ?? st.bed.width;
  const dm = parseLen(d, u) ?? st.bed.depth;
  const size = clampSize(st, { width: wm, depth: dm });
  const [gaps, setGaps] = useState(true);
  const view = useMemo(
    () => preview(st, size.w, size.d, cap, gaps),
    [st, size.w, size.d, cap, gaps],
  );
  const open = async () => {
    const o = openStarter(st, ctx, { width: size.w, depth: size.d, carGaps: gaps });
    await saveProject(o.site);
    openProject(o.site);
    const cmd = { ...o.planting[0]!, ...(cap !== undefined ? { maxHeight: cap } : {}) };
    const ok = run([cmd] as typeof o.planting, `Start from ${st.name}`);
    setState({ mode: 'plant', panel: 'totals' });
    if (ok) toast(`Opened ${st.name}. Change anything; Undo takes the planting away.`);
  };
  return (
    <section aria-labelledby="starter-h" class="starter-detail">
      <h2 id="starter-h">{st.name}</h2>
      <p>{st.summary}</p>
      <p class="small">
        <strong>Suits:</strong> {suitsText(st)}
        {st.site.roadSalt ? ' · next to a salted road or sidewalk' : ''}
      </p>
      <div class="row">
        <label class="field">
          Bed width ({u})
          <input
            inputMode="decimal"
            value={w}
            onInput={(e) => setW((e.target as HTMLInputElement).value)}
          />
        </label>
        <label class="field">
          Bed depth ({u})
          <input
            inputMode="decimal"
            value={d}
            onInput={(e) => setD((e.target as HTMLInputElement).value)}
          />
        </label>
        {st.maxHeight !== undefined && (
          <label class="field">
            Tallest plant
            <select
              value={String(cap)}
              onChange={(e) => setCap(Number((e.target as HTMLSelectElement).value))}
            >
              {[...new Set([...CAPS, st.maxHeight])]
                .sort((a, b) => a - b)
                .map((c) => (
                  <option key={c} value={String(c)}>
                    {fmtFtIn(c, u)}
                  </option>
                ))}
            </select>
          </label>
        )}
      </div>
      {st.salt && (
        <label class="check">
          <input
            type="checkbox"
            checked={gaps}
            onChange={(e) => setGaps((e.target as HTMLInputElement).checked)}
          />
          Leave 2 ft step-out gaps along the curb (every 8 to 10 ft) for car doors
        </label>
      )}
      <StarterSummary p={view.project} st={st} report={view.report} u={u} />
      <div class="row end sticky-go">
        <button class="primary big" onClick={() => void open()}>
          Open this plan
        </button>
      </div>
    </section>
  );
}

/** What the plan is, season by season, what's in it and why, with its checks. */
export function StarterSummary(props: {
  p: Project;
  st: Starter;
  report: ValidationReport;
  u: UnitSystem;
  print?: boolean;
}) {
  const { p, st, report, u } = props;
  const t = report.totals;
  if (!t) return null;
  const rows = starterRows(p, st, t, speciesById);
  const seasons = seasonHighlights(plantedIds(p), speciesById);
  const out = leftOut(p, st, ctx, speciesById);
  const warn = report.issues.filter((i) =>
    ['W_STARTER_FEW', 'W_STARTER_TALL', 'W_SALT_LOW'].includes(i.code),
  );
  const estimated = plantedIds(p).some((id) => {
    const s = speciesById.get(id);
    return !!s && (s.review === 'unreviewed' || s.estimated.length > 0);
  });
  const units = t.units.plug + t.units.bulb + t.units.shrub + t.units.tree;
  return (
    <div class="starter-summary" data-testid="starter-summary">
      {!props.print && (
        <p class="stat-line">
          <strong>{units.toLocaleString('en-US')}</strong> plants ·{' '}
          <strong>
            {money(t.cost.low)}–{money(t.cost.high)}
          </strong>{' '}
          estimated plant cost · {fmtArea(t.areas.beds, u)} planted
        </p>
      )}
      <h3>Through the seasons</h3>
      <dl class="seasons">
        {SEASONS.map((k) => (
          <div key={k}>
            <dt>{SEASON_LABEL[k]}</dt>
            <dd>{seasons[k]}</dd>
          </div>
        ))}
      </dl>
      <h3>What's in it and why</h3>
      <ul class="starter-rows">
        {rows.map((r) => (
          <li key={r.id}>
            <strong>
              {r.count} {r.name}
            </strong>{' '}
            <span class="muted small">
              {money(r.low)}–{money(r.high)}
            </span>
            <br />
            <span class="small">{r.reason}</span>
            {r.salt && (
              <span class={`tag small${r.salt.startsWith('low') ? ' warn' : ''}`}>{r.salt}</span>
            )}
          </li>
        ))}
      </ul>
      {out.length > 0 && (
        <details class="small left-out" open={props.print}>
          <summary>
            {out.length} plant{out.length === 1 ? '' : 's'} from the plan left out here
          </summary>
          <ul>
            {out.map((x) => (
              <li key={x.name}>
                {x.name}: {x.why}
              </li>
            ))}
          </ul>
        </details>
      )}
      {warn.length > 0 && (
        <ul class="issues starter-warn" aria-label="Plan checks">
          {warn.map((i, n) => (
            <li key={n} class="issue warning">
              {localizeMessage(i.message, u)}
            </li>
          ))}
        </ul>
      )}
      {st.notes.length > 0 && (
        <>
          <h3>Good to know</h3>
          <ul class="small notes">
            {st.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </>
      )}
      <p class="muted small">
        Counts and costs come from the plan's own spacing; costs are rough nursery ranges.
        {estimated
          ? ' Some plant facts are estimates or not checked yet; their cards say which.'
          : ''}
      </p>
    </div>
  );
}

/** The summary for the open project, when it follows a starter plan (Totals panel). */
export function StarterPanel() {
  const st = useStore();
  const p = st.session?.project;
  const plan = p?.starter ? allStarters.find((s) => s.id === p.starter!.id) : undefined;
  if (!p || !plan) return null;
  return (
    <details class="starter-panel" open>
      <summary>
        Starter plan: <strong>{plan.name}</strong>
      </summary>
      <StarterSummary p={p} st={plan} report={st.session!.report} u={st.units} />
    </details>
  );
}

/** "Goes well with" on a plant card: computed companions, see a card or add one next to it. */
export function GoesWellWith({ s }: { s: Species }) {
  const st = useStore();
  const p = st.session?.project;
  const sel = p && st.selected ? findItem(p, st.selected) : null;
  const canAdd = !!sel && sel.item.speciesId === s.id;
  // the light where the selected plant grows: companions that would only just cope are
  // left out
  const sun =
    p && sel && canAdd
      ? conditionsAt(p, itemCentre(sel.item as Record<string, unknown>)).sunHours
      : undefined;
  const list = useMemo(
    () =>
      companionsFor(
        s,
        allSpecies,
        allStyles,
        allStarters,
        5,
        sun !== undefined ? { light: lightLevelOf(sun), sunHours: sun } : {},
      ),
    [s, sun],
  );
  if (!list.length) return null;
  const span = bloomSpan(s.bloom.months);
  return (
    <section class="goes-with" aria-labelledby="goes-with-h" data-testid="goes-with">
      <h3 id="goes-with-h">
        Goes well with
        <span class="gw-own">
          {span ? `${s.commonName} blooms ${span}` : `${s.commonName} is grown for its leaves`}
        </span>
      </h3>
      <ul>
        {list.map((c) => {
          const cs = speciesById.get(c.id)!;
          return (
            <li key={c.id}>
              <span class="dot" style={{ background: cs.bloom.colour }} aria-hidden="true" />
              <span class="gw-text">
                <button class="linkish" onClick={() => setState({ infoId: c.id })}>
                  {c.name}
                </button>
                <span class="muted small"> · {c.reason}</span>
              </span>
              {canAdd && (
                <button
                  class="ghost small"
                  aria-label={`Add ${c.name} next to it`}
                  onClick={() => {
                    if (!p || !sel) return;
                    const cmd = addCompanionCommand(p, sel.item.id, cs);
                    if (!cmd) return toast('No free spot in the bed next to it.', 'error');
                    if (run([cmd], `Add ${c.name} next to ${s.commonName}`)) {
                      setState({ selected: (cmd as { id: string }).id, infoId: null });
                      toast(`Added ${c.name} next to ${s.commonName}.`);
                    }
                  }}
                >
                  + Add
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <p class="gw-legend muted small">
        <span class="dot" aria-hidden="true" /> = flower colour. Worked out from the plant list: the
        same light and water, bloom times that carry the season on, and plants for the layers around
        it (grass, flowers, shrubs).
        {canAdd ? '' : ' Select a plant on the plan to add one next to it.'}
      </p>
    </section>
  );
}
