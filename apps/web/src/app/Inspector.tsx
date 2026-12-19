/**
 * Desktop Inspector (right panel), driven by the selection:
 * nothing selected -> the Garden summary; a plant, drift, matrix or scatter -> its plant
 * card (photo first) with swap, count and spacing; a bed -> its conditions, the plants
 * that fit it and what is planted there; a thing -> size and rotation fields; several
 * items -> a summary with the shared actions. Every field edit runs one typed command.
 */
import { useMemo, useState } from 'preact/hooks';
import type { PlacedObject, Species, Vec2 } from '@fstg/schemas';
import { area, objectSize, pointOnSurface, shapeOf } from '@fstg/engine';
import { locate } from '../core/edit';
import { carriedBy } from '../core/selection';
import { BloomNotes } from './Seasons';
import { freeSpotInBed, inspectorView, type PlantLayer } from '../core/inspect';
import { idsOfSpecies } from '../core/layers';
import {
  LIGHT_LABEL,
  lightLevelOf,
  plantFit,
  SOIL_LABEL,
  spotConditions,
  WATER_LABEL,
} from '../core/plants';
import { fmtArea, fmtFtIn, parseLen, toDisplay } from '../core/units';
import {
  copySelected,
  deleteSelected,
  duplicateSelected,
  rotateSelected,
  selectSameSpecies,
} from './actions';
import { CardPhoto } from './CardPhoto';
import { CareSection } from './Care';
import { DEFAULT_DEPTH, materials, volumeText } from '../core/measure';
import './ux3.css';
import { Details, Totals } from './Panels';
import { BloomStrip, FitBadge } from './Plants';
import { GoesWellWith } from './Starters';
import { startLibDrag, thumbUrl } from './libDrag';
import { showInspector } from './Shell';
import {
  allSpecies,
  allStyles,
  objectTypeById,
  run,
  setState,
  speciesById,
  toast,
  useStore,
} from './store';

/** A plant's library thumbnail (or its bloom colour when it has no photo). */
export function Thumb({ s, size = 40 }: { s: Species; size?: number }) {
  const url = thumbUrl(s.id);
  const h = Math.round((size * 3) / 4);
  return url ? (
    <img
      class="pl-thumb"
      src={url}
      alt=""
      width={size}
      height={h}
      loading="lazy"
      decoding="async"
      data-testid="pl-thumb"
    />
  ) : (
    <span
      class="pl-thumb none"
      style={{ background: s.bloom.colour, width: `${size}px`, height: `${h}px` }}
      aria-hidden="true"
    />
  );
}

export function Inspector({ month }: { month: number }) {
  const st = useStore();
  const p = st.session!.project;
  const v = inspectorView(p, st.multi);
  switch (v.kind) {
    case 'garden':
      return <GardenView month={month} />;
    case 'plant':
      return <PlantInspector id={v.id} sid={v.speciesId} layer={v.layer} />;
    case 'bed':
      return <BedInspector id={v.id} />;
    case 'object':
      return <ObjectInspector id={v.id} />;
    case 'multi':
      return <MultiInspector ids={v.ids} summary={v.summary} />;
    default:
      return (
        <div class="insp">
          <Details />
        </div>
      );
  }
}

function GardenView({ month }: { month: number }) {
  const st = useStore();
  const issues = st.session!.report.issues.filter((i) => i.severity !== 'info').length;
  return (
    <section class="insp insp-garden" aria-label="Garden summary" data-testid="insp-garden">
      <h2 class="insp-title">Garden</h2>
      <p class="muted small">
        Nothing selected. Click something on the plan to see and change it, or drag a plant from the{' '}
        <button class="link" onClick={() => setState({ panel: 'plants' })}>
          plant library
        </button>{' '}
        onto a bed.
      </p>
      <button class="checks-line" onClick={() => showInspector('checks')}>
        {issues ? `${issues} thing${issues === 1 ? '' : 's'} to check` : 'No problems found'}
        <span aria-hidden="true"> ›</span>
      </button>
      <Totals month={month} showList={false} />
      <CareSection month={month} />
    </section>
  );
}

const LAYER_NAME: Record<PlantLayer, string> = {
  drift: 'Plant patch',
  matrix: 'Ground cover planting',
  scatter: 'Dotted through',
  plant: 'Single plant',
  woody: 'Shrub or tree',
};

function NumField(props: {
  label: string;
  value: number;
  unit?: string;
  step?: number;
  min?: number;
  onCommit: (v: number) => void;
}) {
  return (
    <label class="field insp-field">
      {props.label}
      <span class="with-unit">
        <input
          type="number"
          inputMode="decimal"
          step={props.step ?? 1}
          min={props.min ?? 0}
          defaultValue={String(props.value)}
          key={`${props.label}-${props.value}`}
          onChange={(e) => {
            const v = Number((e.target as HTMLInputElement).value);
            if (Number.isFinite(v) && v >= (props.min ?? 0)) props.onCommit(v);
          }}
        />
        {props.unit && <span class="unit">{props.unit}</span>}
      </span>
    </label>
  );
}

function LenField(props: { label: string; value: number; onCommit: (m: number) => void }) {
  const st = useStore();
  return (
    <label class="field insp-field">
      {props.label}
      <span class="with-unit">
        <input
          inputMode="decimal"
          defaultValue={String(toDisplay(props.value, st.units))}
          key={`${props.label}-${props.value}-${st.units}`}
          onChange={(e) => {
            const m = parseLen((e.target as HTMLInputElement).value, st.units);
            if (m !== null && m > 0) props.onCommit(m);
          }}
        />
        <span class="unit">{st.units}</span>
      </span>
    </label>
  );
}

function ItemActions({ extra }: { extra?: preact.ComponentChildren }) {
  return (
    <div class="row insp-actions">
      {extra}
      <button class="ghost" onClick={() => duplicateSelected()} title="Duplicate  ⌘D">
        Duplicate
      </button>
      <button class="ghost" onClick={copySelected} title="Copy  ⌘C">
        Copy
      </button>
      <button class="danger ghost insp-del" onClick={deleteSelected} title="Delete  Del">
        Delete
      </button>
    </div>
  );
}

function PlantInspector({ id, sid, layer }: { id: string; sid: string; layer: PlantLayer }) {
  const st = useStore();
  const p = st.session!.project;
  const s = speciesById.get(sid);
  const loc = locate(p, id);
  if (!s || !loc || !('item' in loc)) return null;
  const it = loc.item as {
    polygon?: Vec2[];
    at?: Vec2;
    points?: Vec2[];
    count?: number;
    density?: number;
  };
  const u = st.units;
  const a = it.polygon ? area(shapeOf(it.polygon)) : 0;
  const at: Vec2 | null = it.polygon
    ? pointOnSurface(shapeOf(it.polygon))
    : (it.at ?? it.points?.[0] ?? null);
  const fit = at ? plantFit(s, spotConditions(p, at)) : null;
  const woody = s.form.unit === 'tree' || s.form.unit === 'shrub';
  const same = idsOfSpecies(p, sid).length;
  const swapTo = (to: string) =>
    run([{ type: 'swapSpecies', to, ids: [id] }], `Swap to ${speciesById.get(to)?.commonName}`);
  // drifts: spacing follows the count over its area (and sets it back)
  const driftSpacing = layer === 'drift' && it.count ? Math.sqrt(a / it.count) : null;
  const matrixSpacing =
    layer === 'matrix' ? 1 / Math.sqrt(it.density ?? 1 / (s.size.spacing * s.size.spacing)) : null;
  return (
    <section class="insp insp-plant" aria-label="Selected plant" data-testid="insp-plant">
      <p class="insp-kind">
        {LAYER_NAME[layer]}
        {layer === 'drift' && it.count ? ` · ${it.count} plants` : ''}
        {layer === 'scatter' && it.points ? ` · ${it.points.length} plants` : ''}
        {it.polygon ? ` · ${fmtArea(a, u)}` : ''}
      </p>
      <h2 class="insp-title">{s.commonName}</h2>
      <p class="latin">
        <em>{s.scientificName}</em>{' '}
        <span class={`tag ${s.nativity.regionNative ? 'native' : 'warn'}`}>{s.nativity.label}</span>
      </p>
      <CardPhoto key={s.id} s={s} eager />
      <BloomStrip s={s} />
      {fit && (
        <div class={`fitbox fit-${fit.level}`}>
          <FitBadge fit={fit} /> <span class="small">for this spot</span>
          <ul class="small">
            {fit.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
            {fit.unknown.length > 0 && <li>Not marked yet: {fit.unknown.join(', ')}.</li>}
          </ul>
        </div>
      )}
      <div class="insp-grid">
        <label class="field insp-field">
          Swap plant
          <select
            value=""
            aria-label="Swap plant"
            onChange={(e) => {
              const to = (e.target as HTMLSelectElement).value;
              if (to) swapTo(to);
            }}
          >
            <option value="">Choose a plant…</option>
            {allSpecies
              .filter(
                (x) =>
                  x.id !== s.id && (x.form.unit === 'tree' || x.form.unit === 'shrub') === woody,
              )
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {x.commonName}
                </option>
              ))}
          </select>
        </label>
        {layer === 'drift' && it.count !== undefined && (
          <NumField
            label="Count"
            value={it.count}
            min={1}
            onCommit={(n) =>
              n !== it.count &&
              run([{ type: 'updateItem', id, set: { count: Math.round(n) } }], 'Set plant count')
            }
          />
        )}
        {driftSpacing !== null && (
          <LenField
            label="Spacing"
            value={Math.round(driftSpacing * 1000) / 1000}
            onCommit={(m) => {
              const n = Math.max(1, Math.round(a / (m * m)));
              if (n !== it.count)
                run([{ type: 'updateItem', id, set: { count: n } }], 'Set plant spacing');
            }}
          />
        )}
        {matrixSpacing !== null && (
          <LenField
            label="Spacing"
            value={Math.round(matrixSpacing * 1000) / 1000}
            onCommit={(m) =>
              run(
                [
                  {
                    type: 'updateItem',
                    id,
                    set: { density: Math.round((1 / (m * m)) * 1000) / 1000 },
                  },
                ],
                'Set matrix spacing',
              )
            }
          />
        )}
      </div>
      <p class="muted small">
        Plant about {fmtFtIn(s.size.spacing, u)} apart; grows {fmtFtIn(s.size.height, u)} tall.
      </p>
      <ItemActions
        extra={
          <>
            <button class="ghost" onClick={() => setState({ infoId: s.id })}>
              Full plant info
            </button>
            {same > 1 && (
              <button class="ghost" onClick={() => selectSameSpecies()}>
                Select all {same}
              </button>
            )}
          </>
        }
      />
      <GoesWellWith s={s} />
    </section>
  );
}

function BedInspector({ id }: { id: string }) {
  const st = useStore();
  const p = st.session!.project;
  const bed = p.planting.beds.find((b) => b.id === id) ?? null;
  const poly = bed?.polygon ?? (locate(p, id) as { item?: { polygon?: Vec2[] } })?.item?.polygon;
  const [all, setAll] = useState(false);
  const cond = useMemo(
    () => (poly ? spotConditions(p, pointOnSurface(shapeOf(poly))) : null),
    [p, poly],
  );
  const ranked = useMemo(() => {
    if (!cond) return [];
    const rank = { good: 0, ok: 1, poor: 2 } as const;
    return allSpecies
      .map((s) => ({ s, fit: plantFit(s, cond) }))
      .filter((x) => x.fit.level !== 'poor')
      .sort((a, b) => rank[a.fit.level] - rank[b.fit.level]);
  }, [cond]);
  if (!poly) return null;
  const u = st.units;
  const kids = carriedBy(p, id);
  const style = p.styleId ? allStyles.find((x) => x.id === p.styleId) : undefined;
  const shown = all ? ranked : ranked.slice(0, 10);
  const good = ranked.filter((x) => x.fit.level === 'good').length;
  const inBed = new Set(
    kids.map((k) => {
      const l = locate(p, k);
      return l && 'item' in l ? (l.item.speciesId as string | undefined) : undefined;
    }),
  );
  const defaultName = bed ? `Bed ${p.planting.beds.indexOf(bed) + 1}` : 'Bed';
  const bedName = bed?.label?.trim() || defaultName;
  const addOne = (s: Species) => {
    const at = freeSpotInBed(p, poly);
    if (!at) return toast('No free spot in this bed.', 'error');
    const pid = `${id}.${s.id.split('-').slice(-1)[0]}`;
    let n = 1;
    const taken = new Set(kids);
    while (taken.has(`${pid}-${n}`) || locate(p, `${pid}-${n}`)) n++;
    if (
      run([{ type: 'placePlant', id: `${pid}-${n}`, speciesId: s.id, at }], `Add ${s.commonName}`)
    )
      toast(`Added one ${s.commonName}. Drag it where you want it.`);
  };
  return (
    <section class="insp insp-bed" aria-label="Selected bed" data-testid="insp-bed">
      <p class="insp-kind">Planting bed · {fmtArea(area(shapeOf(poly)), u)}</p>
      <p class="muted small" data-testid="bed-mulch">
        Mulch at {u === 'ft' ? '2 in' : '5 cm'}:{' '}
        {volumeText(materials(area(shapeOf(poly)), DEFAULT_DEPTH[u]), u)}
      </p>
      {bed && (
        <label class="field insp-field insp-name">
          Bed name
          <input
            defaultValue={bed.label?.trim() || defaultName}
            key={`${id}-${bed.label ?? ''}`}
            maxLength={80}
            onChange={(e) => {
              const v = (e.target as HTMLInputElement).value.trim();
              // the shown default ("Bed 4") isn't a name of its own
              const next = v === defaultName && !bed.label ? '' : v;
              if (next !== (bed.label ?? ''))
                run([{ type: 'updateItem', id, set: { label: next || null } }], 'Rename bed');
            }}
          />
        </label>
      )}
      {cond && (
        <dl class="insp-conds" data-testid="bed-conds">
          <dt>Sun</dt>
          <dd>
            {cond.sunHours !== undefined
              ? `${LIGHT_LABEL[lightLevelOf(cond.sunHours)]} (${cond.sunHours} h)`
              : 'Not marked'}
          </dd>
          <dt>Soil</dt>
          <dd>{cond.texture ? SOIL_LABEL[cond.texture] : 'Not marked'}</dd>
          <dt>Water</dt>
          <dd>{cond.moisture ? WATER_LABEL[cond.moisture] : 'Not marked'}</dd>
          <dt>Style</dt>
          <dd>
            {style?.name ?? 'None yet'} ·{' '}
            <button class="link" onClick={() => setState({ dialog: 'restyle', mode: 'plant' })}>
              {style ? 'change' : 'plant in a style'}
            </button>
          </dd>
        </dl>
      )}
      <BloomNotes project={p} ids={inBed} polygon={poly} />
      <h3 class="insp-sub" data-testid="fit-head">
        Best fits for {bedName}{' '}
        <span class="muted">
          ({good} good{ranked.length > good ? `, ${ranked.length - good} OK` : ''})
        </span>
      </h3>
      <p class="muted small">Drag one onto the bed, or press + to add one in a free spot.</p>
      <ul class="fit-list" aria-label="Plants that fit this bed">
        {shown.map(({ s, fit }) => (
          <li key={s.id} onPointerDown={(e) => startLibDrag(e, s.id)} data-sid={s.id}>
            <Thumb s={s} size={36} />
            <span class="fl-text">
              <button class="fl-name linkish" onClick={() => setState({ infoId: s.id })}>
                {s.commonName}
              </button>
              <span class="fl-size muted">
                {fmtFtIn(s.size.height, u)} tall · {fmtFtIn(s.size.spread, u)} wide
                {inBed.has(s.id) ? ' · in this bed' : ''}
              </span>
            </span>
            <FitBadge fit={fit} short />
            <button
              class="ghost icon fl-add"
              aria-label={`Add one ${s.commonName} to this bed`}
              title="Add one to this bed"
              onClick={() => addOne(s)}
            >
              +
            </button>
          </li>
        ))}
      </ul>
      {ranked.length > 10 && (
        <button class="link small" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${ranked.length}`}
        </button>
      )}
      <h3 class="insp-sub">
        In this bed <span class="muted">({kids.length})</span>
      </h3>
      {kids.length ? (
        <ul class="bed-kids" aria-label="Planted in this bed">
          {kids.map((k) => {
            const l = locate(p, k);
            const sid = l && 'item' in l ? (l.item.speciesId as string | undefined) : undefined;
            const sp = sid ? speciesById.get(sid) : undefined;
            const kind = l?.where === 'planting' ? l.collection.split('.')[1] : '';
            return (
              <li key={k}>
                <button class="linkish" onClick={() => setState({ multi: [k], panel: 'details' })}>
                  <span class="swatch" style={{ background: sp?.bloom.colour ?? '#999' }} />{' '}
                  {sp?.commonName ?? k} <span class="muted small">{kind}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p class="muted small">Nothing planted yet.</p>
      )}
      <ItemActions />
    </section>
  );
}

function ObjectInspector({ id }: { id: string }) {
  const st = useStore();
  const p = st.session!.project;
  const loc = locate(p, id);
  if (!loc || !('item' in loc)) return null;
  const o = loc.item as unknown as PlacedObject;
  const t = objectTypeById.get(o.typeId);
  const size = objectSize(o, t);
  const round = t?.footprint.shape === 'circle';
  const name = t?.name ?? 'Thing';
  const deg = Math.round(((((o.rotation * 180) / Math.PI) % 360) + 360) % 360);
  const resize = (w: number, d: number) =>
    run([{ type: 'resizeObject', id, width: w, depth: d }], `Resize ${name.toLowerCase()}`);
  const setParam = (pname: string, v: number) => {
    const param = t?.params.find((x) => x.name === pname);
    const clamped = Math.max(param?.min ?? 0.05, Math.min(param?.max ?? 100, v));
    run(
      [
        { type: 'removeItem', id },
        { type: 'placeObject', object: { ...o, params: { ...o.params, [pname]: clamped } } },
      ],
      `Resize ${name.toLowerCase()}`,
    );
  };
  const height = t?.params.find((x) => x.name === 'height' && x.kind === 'number');
  return (
    <section class="insp insp-object" aria-label="Selected thing" data-testid="insp-object">
      <p class="insp-kind">
        Thing · {fmtFtIn(size.w, st.units)} × {fmtFtIn(size.d, st.units)}
      </p>
      <h2 class="insp-title">{name}</h2>
      <p class="muted small">
        {t?.blocksPlanting ? 'Nothing is planted under it.' : 'Plants can grow around it.'}
      </p>
      <div class="insp-grid">
        {round ? (
          <LenField label="Diameter" value={size.w} onCommit={(m) => resize(m, m)} />
        ) : (
          <>
            <LenField label="Length" value={size.w} onCommit={(m) => resize(m, size.d)} />
            <LenField label="Depth" value={size.d} onCommit={(m) => resize(size.w, m)} />
          </>
        )}
        {height && (
          <LenField
            label="Height"
            value={(o.params?.height as number | undefined) ?? (height.default as number)}
            onCommit={(m) => setParam('height', m)}
          />
        )}
        <NumField
          label="Rotation"
          value={deg}
          unit="°"
          min={-360}
          onCommit={(v) => {
            const rad = (v * Math.PI) / 180;
            if (Math.abs(rad - o.rotation) > 1e-6)
              run([{ type: 'updateItem', id, set: { rotation: rad } }], 'Rotate');
          }}
        />
      </div>
      <div class="row">
        <button onClick={() => rotateSelected(15)} aria-label="Rotate left 15 degrees">
          ↺ 15°
        </button>
        <button onClick={() => rotateSelected(-15)} aria-label="Rotate right 15 degrees">
          ↻ 15°
        </button>
      </div>
      <p class="muted small">Drag it to move; drag a corner to resize, the round handle to turn.</p>
      <ItemActions />
    </section>
  );
}

function MultiInspector({ ids, summary }: { ids: string[]; summary: string }) {
  return (
    <section class="insp insp-multi" aria-label="Selected items" data-testid="insp-multi">
      <h2 class="insp-title">{ids.length} selected</h2>
      <p class="muted">{summary.replace(/^\d+ items: /, '')}</p>
      <p class="muted small">
        Drag any of them to move them all; arrow keys nudge. Shift-click adds or removes one.
      </p>
      <ItemActions />
    </section>
  );
}
