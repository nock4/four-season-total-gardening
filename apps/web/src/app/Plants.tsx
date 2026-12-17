/** Plant palette (search + filters + fit badge) and the plant info card. */
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { Project, Species, Vec2 } from '@fstg/schemas';
import { useDesktop } from './desktop';
import { onPlanHover } from './planBus';
import { startLibDrag } from './libDrag';
import { Thumb } from './Inspector';
import { pointOnSurface, shapeOf } from '@fstg/engine';
import { locate, itemPoints } from '../core/edit';
import { addSuggestion, resolveName, type Resolution } from '../core/names';
import {
  EMPTY_FILTERS,
  HEIGHT_BANDS,
  isEstimate,
  LIGHT_LABEL,
  MONTHS,
  plantFit,
  searchPlants,
  SOIL_LABEL,
  safetyNote,
  spotConditions,
  edibleText,
  toxicText,
  wildlifeBadges,
  type Fit,
  type PlantFilters,
  type SpotConditions,
} from '../core/plants';
import { fmtLen } from '../core/units';
import {
  AFFINITY,
  availabilityText,
  distributionText,
  firstUrl,
  lifespanText,
  partlyEstimated,
  shadeText,
  sortedCautions,
  sourceName,
  spreadText,
  synonymSummary,
  tallerText,
  textOn,
  vinePlaceholderNote,
  yearThreeText,
} from '../core/card';
import { usePlant } from './actions';
import { CardPhoto } from './CardPhoto';
import { GoesWellWith } from './Starters';
import { allSpecies, getState, setState, speciesById, useStore } from './store';

/** Spot used for fit badges: the selected bed / drift / plant, if any. */
/** The first look-alike caution (e.g. "often confused with poison ivy"), shown in the list. */
function lookAlike(s: Species): string | null {
  const c = (s.cautions ?? []).find((x) => /look-?alike|invasive/i.test(x.kind));
  return c ? c.text.split(/(?<=\.)\s/)[0]! : null;
}

export function useFitSpot(): { name: string; cond: SpotConditions } | null {
  const st = useStore();
  const p = st.session?.project;
  if (!p || !st.selected) return null;
  const loc = locate(p, st.selected);
  if (!loc || loc.where !== 'planting') return null;
  const item = loc.item as { polygon?: Vec2[]; at?: Vec2; label?: string; points?: Vec2[] };
  let at: Vec2 | null = null;
  if (item.polygon) at = pointOnSurface(shapeOf(item.polygon));
  else if (item.at) at = item.at;
  else {
    const pts = itemPoints(item);
    if (pts.length) at = pts[0]!;
  }
  if (!at) return null;
  const kind = loc.collection.split('.')[1]!;
  const name = item.label ?? (kind === 'beds' ? 'this bed' : 'this spot');
  return { name, cond: spotConditions(p, at) };
}

const FIT_TEXT = { good: 'Good fit', ok: 'OK fit', poor: 'Poor fit' } as const;

export function FitBadge({ fit }: { fit: Fit }) {
  const why = [
    ...fit.reasons,
    ...(fit.unknown.length ? [`Not marked yet: ${fit.unknown.join(', ')}.`] : []),
  ].join(' ');
  return (
    <span class={`fit fit-${fit.level}`} title={why}>
      {FIT_TEXT[fit.level]}
    </span>
  );
}

function NameHelp(props: { query: string; res: Resolution; onPick: (name: string) => void }) {
  const [note, setNote] = useState('');
  const [sent, setSent] = useState(false);
  const { res } = props;
  if (res.status === 'found' || res.status === 'ambiguous') {
    const opts = res.status === 'found' ? [res.match] : res.options;
    return (
      <div class="name-help" role="status" data-testid="name-help">
        <p>
          {res.status === 'found' ? 'Did you mean' : 'Which one did you mean?'}{' '}
          {opts.map((m, i) => (
            <span key={m.species.id}>
              {i > 0 && ' or '}
              <button class="link" onClick={() => props.onPick(m.species.commonName)}>
                {m.species.commonName}
              </button>
              {m.kind !== 'common' && <span class="muted"> ({m.matched})</span>}
            </span>
          ))}
          ?
        </p>
      </div>
    );
  }
  return (
    <div class="name-help" role="status" data-testid="name-help">
      <p>
        <strong>“{props.query.trim()}” isn’t in the Michigan list yet.</strong> The list is Michigan
        natives (plus a few labelled exceptions); suggestions are checked for nativity and
        invasiveness before anything is added.
        {res.options.length > 0 && (
          <>
            {' '}
            Close names:{' '}
            {res.options.map((m, i) => (
              <span key={m.species.id}>
                {i > 0 && ', '}
                <button class="link" onClick={() => props.onPick(m.species.commonName)}>
                  {m.species.commonName}
                </button>
              </span>
            ))}
            .
          </>
        )}
      </p>
      {sent ? (
        <p class="ok small">
          Saved on this device. Export it from the menu (Export… › Plant suggestions) to send it to
          the project.
        </p>
      ) : (
        <>
          <label class="small">
            Why should we add it? (optional)
            <input
              value={note}
              maxLength={500}
              onInput={(e) => setNote((e.target as HTMLInputElement).value)}
              placeholder="e.g. native to my county, sold at my local nursery"
            />
          </label>
          <button
            onClick={() => {
              addSuggestion(props.query, note, 'us-mi-se');
              setSent(true);
            }}
          >
            Suggest it
          </button>
        </>
      )}
    </div>
  );
}

/** Desktop: the bed under the pointer on the plan (its fit shows in the library rows). */
function useHoverBed(): string | null {
  const [id, setId] = useState<string | null>(null);
  useEffect(
    () =>
      onPlanHover((h) => {
        const p = getState().session?.project;
        const bed = h.id && p?.planting.beds.some((b) => b.id === h.id) ? h.id : null;
        setId((cur) => (cur === bed ? cur : bed));
      }),
    [],
  );
  return id;
}

/** The bed a fit is shown for: one being dropped on, else hovered on the plan. */
function bedSpot(p: Project | undefined, id: string | null) {
  const bed = id ? p?.planting.beds.find((b) => b.id === id) : undefined;
  if (!p || !bed) return null;
  return {
    name: bed.label ?? 'this bed',
    cond: spotConditions(p, pointOnSurface(shapeOf(bed.polygon))),
  };
}

export function Palette() {
  const st = useStore();
  const desk = useDesktop();
  const [f, setF] = useState<PlantFilters>(EMPTY_FILTERS);
  const [showFilters, setShowFilters] = useState(false);
  const [openWhy, setOpenWhy] = useState<string | null>(null);
  const selSpot = useFitSpot();
  const hoverBed = useHoverBed();
  // order by the selected spot; badges follow a bed being dropped on or hovered
  const live = desk ? bedSpot(st.session?.project, st.dropBed ?? hoverBed) : null;
  const spot = live ?? selSpot;
  const list = useMemo(() => searchPlants(allSpecies, f), [f]);
  // "Name a plant": typos, plurals and other names when the plain search finds nothing
  const named = useMemo(
    () =>
      f.query.trim().length >= 3 && list.length === 0 ? resolveName(allSpecies, f.query) : null,
    [f.query, list.length],
  );
  const fits = useMemo(
    () => (spot ? new Map(list.map((s) => [s.id, plantFit(s, spot.cond)])) : null),
    [list, spot?.cond.sunHours, spot?.cond.moisture, spot?.cond.texture, spot?.cond.drainage, spot],
  );
  const ordered = useMemo(() => {
    if (!selSpot) return list;
    const rank = { good: 0, ok: 1, poor: 2 };
    const lv = new Map(list.map((s) => [s.id, rank[plantFit(s, selSpot.cond).level]]));
    return [...list].sort((a, b) => lv.get(a.id)! - lv.get(b.id)!);
  }, [list, selSpot?.cond.sunHours, selSpot?.cond.moisture, selSpot?.cond.texture, selSpot]);
  const active =
    (f.light !== 'any' ? 1 : 0) +
    (f.water !== 'any' ? 1 : 0) +
    (f.soil !== 'any' ? 1 : 0) +
    (f.height !== 'any' ? 1 : 0) +
    (f.bloomMonth ? 1 : 0) +
    (f.nativeOnly ? 1 : 0) +
    Object.values(f.wildlife).filter(Boolean).length;
  const set = (patch: Partial<PlantFilters>) => setF({ ...f, ...patch });

  return (
    <section class="palette" aria-label="Plants">
      <div class="search-row">
        <input
          type="search"
          placeholder="Search plants"
          aria-label="Search plants"
          value={f.query}
          onInput={(e) => set({ query: (e.target as HTMLInputElement).value })}
        />
        <button
          class={`chip${showFilters ? ' on' : ''}`}
          aria-expanded={showFilters}
          onClick={() => setShowFilters(!showFilters)}
        >
          Filters{active ? ` (${active})` : ''}
        </button>
      </div>
      {showFilters && (
        <div class="filters">
          <label>
            Light
            <select
              value={f.light}
              onChange={(e) =>
                set({ light: (e.target as HTMLSelectElement).value as PlantFilters['light'] })
              }
            >
              <option value="any">Any</option>
              <option value="full">Full sun</option>
              <option value="part">Part sun</option>
              <option value="shade">Shade</option>
            </select>
          </label>
          <label>
            Water
            <select
              value={f.water}
              onChange={(e) =>
                set({ water: (e.target as HTMLSelectElement).value as PlantFilters['water'] })
              }
            >
              <option value="any">Any</option>
              <option value="dry">Dry</option>
              <option value="medium">Average</option>
              <option value="wet">Wet</option>
            </select>
          </label>
          <label>
            Soil
            <select
              value={f.soil}
              onChange={(e) =>
                set({ soil: (e.target as HTMLSelectElement).value as PlantFilters['soil'] })
              }
            >
              <option value="any">Any</option>
              <option value="sand">Sandy</option>
              <option value="loam">Loam</option>
              <option value="clay">Clay</option>
            </select>
          </label>
          <label>
            Height
            <select
              value={f.height}
              onChange={(e) =>
                set({ height: (e.target as HTMLSelectElement).value as PlantFilters['height'] })
              }
            >
              <option value="any">Any</option>
              {Object.entries(HEIGHT_BANDS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v[2]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Blooms in
            <select
              value={f.bloomMonth}
              onChange={(e) => set({ bloomMonth: Number((e.target as HTMLSelectElement).value) })}
            >
              <option value={0}>Any month</option>
              {MONTHS.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </select>
          </label>
          <fieldset>
            <legend>Wildlife</legend>
            {(
              [
                ['host', 'Caterpillar host'],
                ['pollinators', 'Pollinators'],
                ['birds', 'Bird food'],
              ] as const
            ).map(([k, label]) => (
              <label key={k} class="check">
                <input
                  type="checkbox"
                  checked={f.wildlife[k]}
                  onChange={(e) =>
                    set({
                      wildlife: { ...f.wildlife, [k]: (e.target as HTMLInputElement).checked },
                    })
                  }
                />
                {label}
              </label>
            ))}
          </fieldset>
          <label class="check">
            <input
              type="checkbox"
              checked={f.nativeOnly}
              onChange={(e) => set({ nativeOnly: (e.target as HTMLInputElement).checked })}
            />
            Michigan natives only
          </label>
          <button class="link" onClick={() => setF({ ...EMPTY_FILTERS, query: f.query })}>
            Clear filters
          </button>
        </div>
      )}
      <p class="muted small" aria-live="polite">
        {ordered.length} plant{ordered.length === 1 ? '' : 's'}
        {spot ? `, best fits for ${spot.name} first` : ''}.
        {!spot && ' Select a bed to see how well each plant fits it.'}
      </p>
      {named && <NameHelp query={f.query} res={named} onPick={(name) => set({ query: name })} />}
      <ul class="plant-list">
        {ordered.map((s) => {
          const fit = fits?.get(s.id);
          return (
            <li
              key={s.id}
              class={`${st.plantId === s.id ? 'active' : ''}${desk ? ' draggable' : ''}`}
              data-sid={s.id}
              onPointerDown={desk ? (e) => startLibDrag(e, s.id) : undefined}
              title={desk ? `Drag ${s.commonName} onto a bed or drift` : undefined}
            >
              {desk ? (
                <Thumb s={s} />
              ) : (
                <span class="swatch" style={{ background: s.bloom.colour }} aria-hidden="true" />
              )}
              <div class="pl-names">
                <strong>{s.commonName}</strong>
                <em>{s.scientificName}</em>
                {desk ? (
                  <span class="pl-chips">
                    {s.light.levels.map((l) => (
                      <span key={l} class={`chip-s sun-${l}`}>
                        {LIGHT_LABEL[l]}
                      </span>
                    ))}
                    <span class="chip-s">{fmtLen(s.size.height, st.units)}</span>
                    {!s.nativity.regionNative && <span class="tag warn">{s.nativity.label}</span>}
                  </span>
                ) : (
                  <span class="pl-meta">
                    {s.light.levels.map((l) => LIGHT_LABEL[l]).join(' / ')} ·{' '}
                    {fmtLen(s.size.height, st.units)} tall
                    {!s.nativity.regionNative && <span class="tag warn"> {s.nativity.label}</span>}
                  </span>
                )}
                {lookAlike(s) && (
                  <span class="pl-lookalike small" data-testid="lookalike">
                    <span aria-hidden="true">⚠</span> {lookAlike(s)}
                  </span>
                )}
                {fit && (
                  <span class="fit-row">
                    <button
                      class="fit-btn"
                      aria-expanded={openWhy === s.id}
                      onClick={() => setOpenWhy(openWhy === s.id ? null : s.id)}
                    >
                      <FitBadge fit={fit} /> <span class="small why-link">why?</span>
                    </button>
                  </span>
                )}
                {fit && openWhy === s.id && (
                  <ul class="why small">
                    {fit.reasons.map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                    {fit.unknown.length > 0 && (
                      <li>Not marked yet: {fit.unknown.join(', ')}. Mark zones in Site mode.</li>
                    )}
                  </ul>
                )}
              </div>
              <div class="pl-actions">
                <button class="ghost" onClick={() => setState({ infoId: s.id })}>
                  Info<span class="sr-only"> about {s.commonName}</span>
                </button>
                <button
                  class={desk ? 'ghost use-quiet' : 'primary'}
                  onClick={() => usePlant(s.id)}
                  aria-label={`Use ${s.commonName}`}
                  aria-pressed={st.plantId === s.id}
                >
                  {st.plantId === s.id ? 'In use' : 'Use'}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** "not checked" chip for a safety value nobody has checked (never "estimate"). */
function NotChecked() {
  return (
    <span class="src nc" title="Nobody has checked this against a source yet">
      not checked
    </span>
  );
}

/** Source chip: only shown when it differs from the default plant list, or is an estimate. */
function Src({ s, group, field }: { s: Species; group: keyof Species; field?: string }) {
  const est = isEstimate(s, group, field);
  const g = s[group] as { src?: string };
  if (est)
    return (
      <span class="src est" title="Our best estimate; not yet checked against a published source">
        estimate
      </span>
    );
  const partly = !field && partlyEstimated(s, String(group));
  const name = g.src && g.src !== 'fstg-kit' ? sourceName(g.src) : null;
  return (
    <>
      {name && <span class="src">{name}</span>}
      {partly && (
        <span
          class="src est partly"
          title={`Some values here are estimates: ${s.estimated
            .filter((x) => x.startsWith(`${String(group)}.`))
            .map((x) => x.split('.').slice(1).join('.'))
            .join(', ')}`}
        >
          partly estimated
        </span>
      )}
    </>
  );
}

/** Estimate chip for one value inside a group (e.g. soil pH), when that value is flagged. */
function Est({ s, path }: { s: Species; path: string }) {
  return s.estimated.includes(path) ? (
    <span class="src est" title="Our best estimate; not yet checked">
      estimate
    </span>
  ) : null;
}

const WETLAND: Record<string, string> = {
  UPL: 'upland (rarely wet)',
  FACU: 'facultative upland (usually dry)',
  FAC: 'facultative (wet or dry)',
  FACW: 'facultative wetland (usually wet)',
  OBL: 'wetland (almost always wet)',
};
const KIND_PLAIN: Record<string, string> = {
  flower: 'perennial',
  forb: 'perennial',
  grass: 'grass',
  sedge: 'sedge',
  rush: 'rush',
  fern: 'fern',
  shrub: 'shrub',
  tree: 'tree',
  bulb: 'bulb',
  vine: 'vine',
  groundcover: 'perennial',
  berry: 'fruiting shrub',
};
const ROLE_PLAIN: Record<string, string> = { climber: 'climbs a fence or trellis' };
const CAUTION_ICON: Record<string, string> = {
  toxicity: '⚠',
  'look-alike': '👁',
  spread: '↔',
  dioecious: '⚥',
  other: '•',
};
const DRAIN: Record<string, string> = { well: 'well', moderate: 'moderately', poor: 'poorly' };
const listJoin = (xs: string[]) =>
  xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} to ${xs[xs.length - 1]}`;
const reliesOnEstimates = (s: Species) =>
  ['light', 'water', 'soil'].some((g) => isEstimate(s, g as keyof Species));

export function InfoCard() {
  const st = useStore();
  const s = st.infoId ? speciesById.get(st.infoId) : null;
  const spot = useFitSpot();
  const [allNames, setAllNames] = useState(false);
  if (!s) return null;
  const fit = spot ? plantFit(s, spot.cond) : null;
  const u = st.units;
  const fmt = (m: number) => fmtLen(m, u);
  const close = () => {
    setAllNames(false);
    setState({ infoId: null });
  };
  const syn = synonymSummary(s.synonyms);
  const yr3 = yearThreeText(s, fmt);
  const dist = distributionText(s);
  const avail = availabilityText(s);
  const availUrl = firstUrl(s.availability?.note);
  const cautions = sortedCautions(s);
  const vineNote = vinePlaceholderNote(s, st.weeds3d);
  const shade = shadeText(s);
  const cites = Object.entries(s.fieldCitations ?? {});
  return (
    <div class="modal-back" onClick={(e) => e.target === e.currentTarget && close()}>
      <article
        class="infocard"
        role="dialog"
        aria-modal="true"
        aria-labelledby="info-title"
        onKeyDown={(e) => e.key === 'Escape' && close()}
      >
        <header style={{ borderColor: s.bloom.colour }}>
          <div class="title-row">
            <h2 id="info-title">{s.commonName}</h2>
            <button class="ghost close" onClick={close} aria-label="Close plant info" autoFocus>
              ✕
            </button>
          </div>
          <p class="latin">
            <em>{s.scientificName}</em>
            {syn.shown.length > 0 && (
              <span class="muted">
                {' '}
                · also {(allNames ? s.synonyms : syn.shown).join(', ')}
                {!allNames && syn.more > 0 && (
                  <>
                    {' '}
                    <button
                      class="linkish"
                      onClick={() => setAllNames(true)}
                      title={s.synonyms.slice(syn.shown.length).join(', ')}
                    >
                      +{syn.more} other {syn.more === 1 ? 'name' : 'names'}
                    </button>
                  </>
                )}
              </span>
            )}
          </p>
          <p>
            <span class={`tag ${s.nativity.regionNative ? 'native' : 'warn'}`}>
              {s.nativity.label}
            </span>{' '}
            {s.review === 'unreviewed' && <span class="tag">Facts not yet reviewed</span>}
          </p>
        </header>
        <CardPhoto key={s.id} s={s} />
        <BloomStrip s={s} />
        {cautions.length > 0 && (
          <section class="cautions" aria-label="Cautions">
            <ul>
              {cautions.map((c, i) => (
                <li key={i} class={`caution c-${c.kind}`}>
                  <span class="ci" aria-hidden="true">
                    {CAUTION_ICON[c.kind] ?? '•'}
                  </span>{' '}
                  {c.text}{' '}
                  {c.src === 'estimate' ? (
                    <span class="src est">estimate</span>
                  ) : c.src !== 'fstg-kit' ? (
                    <span class="src">{sourceName(c.src)}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        )}
        {fit && spot && (
          <section class={`fitbox fit-${fit.level}`}>
            <h3>
              <FitBadge fit={fit} /> for {spot.name}
            </h3>
            <ul>
              {fit.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
              {fit.unknown.length > 0 && <li>Not marked yet: {fit.unknown.join(', ')}.</li>}
              {reliesOnEstimates(s) && (
                <li class="muted">Partly based on estimated light, water or soil facts.</li>
              )}
            </ul>
          </section>
        )}
        <p class="muted small src-note">
          Source: our plant list unless a fact is marked otherwise or as an estimate.
        </p>
        <dl class="traits">
          <dt>Form</dt>
          <dd>
            {ROLE_PLAIN[s.form.role] ?? s.form.role} ({KIND_PLAIN[s.form.kind] ?? s.form.kind})
            {s.form.evergreen ? ', evergreen' : ''} <Src s={s} group="form" />
            {vineNote && (
              <>
                <br />
                <span class="muted" data-testid="vine-note">
                  {vineNote}
                </span>
              </>
            )}
          </dd>
          <dt>Lives</dt>
          <dd data-testid="lifespan">{lifespanText(s)}</dd>
          <dt>Size</dt>
          <dd data-testid="size-row">
            {fmt(s.size.height)} tall{tallerText(s, fmt)}, {fmt(s.size.spread)} wide; plant about{' '}
            {fmt(s.size.spacing)} apart <Src s={s} group="size" />
            {yr3 && (
              <>
                <br />
                <span class="muted">{yr3} </span>
                {s.size.yr3Src === 'estimate' ? (
                  <span class="src est">estimate</span>
                ) : s.size.yr3Src !== 'fstg-kit' ? (
                  <span class="src">{sourceName(s.size.yr3Src)}</span>
                ) : null}
                {s.size.yr3Note && !/planting size/i.test(s.size.yr3Note) && (
                  <>
                    <br />
                    <span class="muted small">{s.size.yr3Note}</span>
                  </>
                )}
              </>
            )}
          </dd>
          <dt>Light</dt>
          <dd data-testid="light-row">
            {s.light.levels.map((l) => LIGHT_LABEL[l]).join(', ')};{' '}
            {s.light.minSunHours > 0
              ? `at least ${s.light.minSunHours} hours of sun`
              : 'no minimum sun'}{' '}
            <Src s={s} group="light" />
            {shade && (
              <>
                <br />
                {shade}
              </>
            )}
          </dd>
          <dt>Water</dt>
          <dd>
            {listJoin(s.water.levels.map((w) => (w === 'medium' ? 'average' : w)))} moisture{' '}
            <Src s={s} group="water" />
            <br />
            Drought tolerance {s.water.drought} <Est s={s} path="water.drought" />, flood tolerance{' '}
            {s.water.flood} <Est s={s} path="water.flood" />
            {s.water.wetlandIndicator && (
              <>
                <br />
                Wetland status: {WETLAND[s.water.wetlandIndicator] ?? s.water.wetlandIndicator} (
                {s.water.wetlandIndicator})
              </>
            )}
          </dd>
          <dt>Soil</dt>
          <dd>
            {s.soil.textures.map((t) => SOIL_LABEL[t].toLowerCase()).join(', ')};{' '}
            {listJoin(s.soil.drainage.map((d) => DRAIN[d] ?? d))} drained <Src s={s} group="soil" />
            <br />
            pH {s.soil.ph ? `${s.soil.ph[0]} to ${s.soil.ph[1]}` : 'not checked yet'}{' '}
            {s.soil.ph && <Est s={s} path="soil.ph" />}
            {s.soil.affinity && ` (${AFFINITY[s.soil.affinity] ?? s.soil.affinity})`}; salt
            tolerance {s.soil.salt === null ? 'not checked yet' : s.soil.salt}{' '}
            {s.soil.salt !== null && <Est s={s} path="soil.salt" />}
          </dd>
          <dt>Bloom</dt>
          <dd>
            {s.bloom.months.length
              ? s.bloom.months.map((m) => MONTHS[m - 1]).join(', ')
              : 'Not grown for flowers'}
            {s.bloom.colourName ? ` (${s.bloom.colourName})` : ''} <Src s={s} group="bloom" />
          </dd>
          <dt>Winter</dt>
          <dd>
            {s.appearance.winterInterest && !/^not checked/i.test(s.appearance.winterInterest)
              ? s.appearance.winterInterest
              : s.appearance.winterInterest
                ? 'Not checked yet'
                : 'No special winter interest noted'}
            {s.appearance.fruit ? `; fruit: ${s.appearance.fruit.name}` : ''}{' '}
            <Src s={s} group="appearance" />
          </dd>
          <dt>Wildlife</dt>
          <dd>
            <span class="badges">
              {wildlifeBadges(s).map((b) => (
                <span key={b.key} class={`badge b-${b.key}`}>
                  {b.label}
                </span>
              ))}
              {!wildlifeBadges(s).length && 'No wildlife notes yet'}
            </span>{' '}
            <Src s={s} group="wildlife" />
          </dd>
          <dt>Deer</dt>
          <dd>
            Resistance {s.deer.resistance} <Src s={s} group="deer" />
          </dd>
          <dt>Spread</dt>
          <dd data-testid="spread-row">
            {spreadText(s)} <Src s={s} group="spreadHabit" />
          </dd>
          <dt>Edible</dt>
          <dd data-testid="edible-row">
            {edibleText(s.edible.edible)}
            {safetyNote(s.edible.note)}{' '}
            {s.edible.edible === null ? <NotChecked /> : <Src s={s} group="edible" />}
          </dd>
          <dt>Toxic</dt>
          <dd data-testid="toxic-row">
            {toxicText(s.toxic.toxic)}
            {safetyNote(s.toxic.note)}{' '}
            {s.toxic.toxic === null ? <NotChecked /> : <Src s={s} group="toxic" />}
          </dd>
          {dist && (
            <>
              <dt>Where</dt>
              <dd data-testid="where-row">
                <span title={s.distribution?.note}>{dist.text}</span>{' '}
                {dist.chips.map((c) => (
                  <span key={c} class="badge b-place">
                    {c}
                  </span>
                ))}{' '}
                <span class="src">{sourceName(s.distribution!.src)}</span>
              </dd>
            </>
          )}
          {avail && (
            <>
              <dt>Buying</dt>
              <dd data-testid="buy-row">
                {avail}
                {availUrl && (
                  <>
                    {' '}
                    (
                    <a href={availUrl} target="_blank" rel="noopener noreferrer">
                      see the list
                    </a>
                    ; check stock before buying)
                  </>
                )}
              </dd>
            </>
          )}
          <dt>Cost</dt>
          <dd>
            ${s.cost.low} to ${s.cost.high} per {s.cost.per} <Src s={s} group="cost" />
          </dd>
        </dl>
        <section class="evidence">
          <h3>Is it native here?</h3>
          <ul>
            {s.nativity.evidence.map((e, i) => (
              <li key={i}>
                {e.claim}{' '}
                {e.url && (
                  <a href={e.url} target="_blank" rel="noopener noreferrer">
                    See the {sourceName(e.source)} record
                  </a>
                )}
              </li>
            ))}
            {s.ids.powoUrl && (
              <li>
                Name checked at{' '}
                <a href={s.ids.powoUrl} target="_blank" rel="noopener noreferrer">
                  Plants of the World Online
                </a>
                .
              </li>
            )}
          </ul>
          {cites.length > 0 && (
            <details class="research">
              <summary>Research behind {cites.length} values</summary>
              <ul>
                {cites.map(([path, c]) => (
                  <li key={path}>
                    <strong>{path}</strong>: {c.text}{' '}
                    <span class={`src${c.confidence === 'medium' ? ' est' : ''}`}>
                      {c.confidence === 'high' ? 'research' : 'research, estimate'}
                    </span>{' '}
                    {c.citations.map((ci, i) => (
                      <a key={i} href={ci.url} target="_blank" rel="noopener noreferrer">
                        [{i + 1}]
                      </a>
                    ))}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {s.render.proxy && !vineNote && (
            <p class="muted small">
              3D model: {s.render.proxyNote ?? 'a stand-in for a similar plant'}.
            </p>
          )}
          <p class="muted small">
            “estimate” means we haven’t checked that fact against a published source yet. Wildlife
            badges are general guides, not a score.
          </p>
        </section>
        <GoesWellWith s={s} />
        <footer>
          <button
            class="primary"
            onClick={() => {
              close();
              usePlant(s.id);
            }}
          >
            Use this plant
          </button>
        </footer>
      </article>
    </div>
  );
}

const FULL_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function BloomStrip({ s }: { s: Species }) {
  const names = s.bloom.months.map((m) => FULL_MONTHS[m - 1]).join(', ');
  return (
    <div class="bloom-wrap">
      <span class="bloom-label">Blooms</span>
      <div class="bloom-strip" role="img" aria-label={`Blooms in ${names || 'no month'}`}>
        {MONTHS.map((m, i) => {
          const on = s.bloom.months.includes(i + 1);
          return (
            <span
              key={m}
              title={`${FULL_MONTHS[i]}${on ? ': in bloom' : ''}`}
              class={on ? 'on' : ''}
              style={
                on
                  ? { background: s.bloom.colour, color: textOn(s.bloom.colour) }
                  : { background: s.appearance.winterColour + '40' }
              }
            >
              <span aria-hidden="true">{m[0]}</span>
              <span class="sr-only">
                {FULL_MONTHS[i]}
                {on ? ', in bloom' : ''}
              </span>
            </span>
          );
        })}
      </div>
    </div>
  );
}

/** Keep `getState` referenced for callers that need a snapshot. */
export const _snapshot = getState;
