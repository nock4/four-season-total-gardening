/** Plant palette (search + filters + fit badge) and the plant info card. */
import { useMemo, useState } from 'preact/hooks';
import type { Species, Vec2 } from '@fstg/schemas';
import { pointOnSurface, shapeOf } from '@fstg/engine';
import { locate, itemPoints } from '../core/edit';
import {
  EMPTY_FILTERS,
  HEIGHT_BANDS,
  isEstimate,
  LIGHT_LABEL,
  MONTHS,
  plantFit,
  searchPlants,
  SOIL_LABEL,
  spotConditions,
  WATER_LABEL,
  wildlifeBadges,
  type Fit,
  type PlantFilters,
  type SpotConditions,
} from '../core/plants';
import { fmtLen } from '../core/units';
import { usePlant } from './actions';
import { allSpecies, getState, setState, speciesById, useStore } from './store';

/** Spot used for fit badges: the selected bed / drift / plant, if any. */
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

export function Palette() {
  const st = useStore();
  const [f, setF] = useState<PlantFilters>(EMPTY_FILTERS);
  const [showFilters, setShowFilters] = useState(false);
  const [openWhy, setOpenWhy] = useState<string | null>(null);
  const spot = useFitSpot();
  const list = useMemo(() => searchPlants(allSpecies, f), [f]);
  const fits = useMemo(
    () => (spot ? new Map(list.map((s) => [s.id, plantFit(s, spot.cond)])) : null),
    [list, spot?.cond.sunHours, spot?.cond.moisture, spot?.cond.texture, spot?.cond.drainage, spot],
  );
  const ordered = useMemo(() => {
    if (!fits) return list;
    const rank = { good: 0, ok: 1, poor: 2 };
    return [...list].sort((a, b) => rank[fits.get(a.id)!.level] - rank[fits.get(b.id)!.level]);
  }, [list, fits]);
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
      <ul class="plant-list">
        {ordered.map((s) => {
          const fit = fits?.get(s.id);
          return (
            <li key={s.id} class={st.plantId === s.id ? 'active' : ''}>
              <span class="swatch" style={{ background: s.bloom.colour }} aria-hidden="true" />
              <div class="pl-names">
                <strong>{s.commonName}</strong>
                <em>{s.scientificName}</em>
                <span class="pl-meta">
                  {s.light.levels.map((l) => LIGHT_LABEL[l]).join(' / ')} ·{' '}
                  {fmtLen(s.size.height, st.units)} tall
                  {!s.nativity.regionNative && <span class="tag warn"> {s.nativity.label}</span>}
                </span>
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
                <button
                  class="ghost"
                  onClick={() => setState({ infoId: s.id })}
                  aria-label={`About ${s.commonName}`}
                >
                  Info
                </button>
                <button
                  class="primary"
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

const SRC_NAME: Record<string, string> = {
  'fstg-kit': 'FSTG plant list',
  'michigan-flora': 'Michigan Flora',
  powo: 'Plants of the World Online',
  'usda-plants': 'USDA PLANTS',
};

function Src({ s, group, field }: { s: Species; group: keyof Species; field?: string }) {
  const est = isEstimate(s, group, field);
  const g = s[group] as { src?: string };
  return est ? (
    <span class="src est" title="Our best estimate; not yet checked against a published source">
      estimate
    </span>
  ) : (
    <span class="src">{SRC_NAME[g.src ?? ''] ?? g.src}</span>
  );
}

const lvl = (v: string | null) => (v === null ? 'unknown' : v === 'medium' ? 'medium' : v);

export function InfoCard() {
  const st = useStore();
  const s = st.infoId ? speciesById.get(st.infoId) : null;
  const spot = useFitSpot();
  if (!s) return null;
  const fit = spot ? plantFit(s, spot.cond) : null;
  const u = st.units;
  const close = () => setState({ infoId: null });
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
          <div>
            <h2 id="info-title">{s.commonName}</h2>
            <p class="latin">
              <em>{s.scientificName}</em>
              {s.synonyms.length > 0 && <span class="muted"> · also {s.synonyms.join(', ')}</span>}
            </p>
            <p>
              <span class={`tag ${s.nativity.regionNative ? 'native' : 'warn'}`}>
                {s.nativity.label}
              </span>{' '}
              {s.review === 'unreviewed' && <span class="tag">Facts not yet reviewed</span>}
            </p>
          </div>
          <button class="ghost close" onClick={close} aria-label="Close plant info" autoFocus>
            ✕
          </button>
        </header>
        <BloomStrip s={s} />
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
            </ul>
          </section>
        )}
        <dl class="traits">
          <dt>Form</dt>
          <dd>
            {s.form.kind}, used as {s.form.role}
            {s.form.evergreen ? ', evergreen' : ''} <Src s={s} group="form" />
          </dd>
          <dt>Size</dt>
          <dd>
            {fmtLen(s.size.height, u)} tall ({fmtLen(s.size.maxHeight, u)} in flower),{' '}
            {fmtLen(s.size.spread, u)} wide; plant {fmtLen(s.size.spacing, u)} apart{' '}
            <Src s={s} group="size" />
            <br />
            <span class="muted">
              Year 3: about {fmtLen(s.size.heightYr3, u)} tall, {fmtLen(s.size.spreadYr3, u)}{' '}
              wide{' '}
            </span>
            {s.size.yr3Src === 'estimate' ? (
              <span class="src est">estimate</span>
            ) : (
              <span class="src">{SRC_NAME[s.size.yr3Src] ?? s.size.yr3Src}</span>
            )}
          </dd>
          <dt>Light</dt>
          <dd>
            {s.light.levels.map((l) => LIGHT_LABEL[l]).join(', ')};{' '}
            {s.light.minSunHours > 0
              ? `at least ${s.light.minSunHours} hours of sun`
              : 'no minimum sun'}{' '}
            <Src s={s} group="light" />
          </dd>
          <dt>Water</dt>
          <dd>
            {s.water.levels.map((w) => WATER_LABEL[w]).join(', ')} soil; drought tolerance{' '}
            {s.water.drought}, flood tolerance {s.water.flood}
            {s.water.wetlandIndicator ? `; wetland status ${s.water.wetlandIndicator}` : ''}{' '}
            <Src s={s} group="water" />
            {(isEstimate(s, 'water', 'drought') || isEstimate(s, 'water', 'flood')) &&
              s.water.src !== 'estimate' && (
                <span class="src est" title="Drought and flood tolerance are estimates">
                  tolerances estimated
                </span>
              )}
          </dd>
          <dt>Soil</dt>
          <dd>
            {s.soil.textures.map((t) => SOIL_LABEL[t]).join(', ')}; drainage{' '}
            {s.soil.drainage.join(', ')}; pH{' '}
            {s.soil.ph ? `${s.soil.ph[0]} to ${s.soil.ph[1]}` : 'unknown'}; salt tolerance{' '}
            {lvl(s.soil.salt)} <Src s={s} group="soil" />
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
            {s.appearance.winterInterest ?? 'No special winter interest noted'}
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
          <dd>
            {s.spreadHabit.aggressiveness === 'high'
              ? 'Spreads quickly'
              : s.spreadHabit.aggressiveness === 'medium'
                ? 'Spreads moderately'
                : 'Stays put'}{' '}
            ({s.spreadHabit.mode}) <Src s={s} group="spreadHabit" />
          </dd>
          <dt>Edible</dt>
          <dd>
            {s.edible.edible ? 'Yes' : 'No'}
            {s.edible.note ? ` (${s.edible.note})` : ''} <Src s={s} group="edible" />
          </dd>
          <dt>Toxic</dt>
          <dd>
            {s.toxic.toxic ? 'Yes, keep away from pets and children' : 'Not known to be toxic'}
            {s.toxic.note ? ` (${s.toxic.note})` : ''} <Src s={s} group="toxic" />
          </dd>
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
                    See the {SRC_NAME[e.source] ?? e.source} record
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
          {s.render.proxy && (
            <p class="muted small">
              3D model: {s.render.proxyNote ?? 'a stand-in for a similar plant'}.
            </p>
          )}
          <p class="muted small">
            “estimate” means we haven’t checked that fact against a published source yet. Wildlife
            badges are general guides, not a score.
          </p>
        </section>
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

export function BloomStrip({ s }: { s: Species }) {
  return (
    <div
      class="bloom-strip"
      role="img"
      aria-label={`Blooms in ${s.bloom.months.map((m) => MONTHS[m - 1]).join(', ') || 'no month'}`}
    >
      {MONTHS.map((m, i) => {
        const on = s.bloom.months.includes(i + 1);
        return (
          <span
            key={m}
            title={m}
            class={on ? 'on' : ''}
            style={
              on ? { background: s.bloom.colour } : { background: s.appearance.winterColour + '40' }
            }
          >
            {m[0]}
          </span>
        );
      })}
    </div>
  );
}

/** Keep `getState` referenced for callers that need a snapshot. */
export const _snapshot = getState;
