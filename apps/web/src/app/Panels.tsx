import { Label } from './Catalogue';
/** Details (selected item) and Totals & checks panels. */
import type { LightLevel, PlacedObject, Vec2 } from '@fstg/schemas';
import { area, objectSize, shapeOf } from '@fstg/engine';
import { locate, HOUSE_ID } from '../core/edit';
import {
  LIGHT_DEFAULT_HOURS,
  LIGHT_LABEL,
  lightLevelOf,
  MONTHS,
  plantFit,
  SOIL_LABEL,
  spotConditions,
  WATER_LABEL,
} from '../core/plants';
import {
  countList,
  fmtArea,
  fmtFtIn,
  fmtLen,
  localizeMessage,
  parseLen,
  plural,
  toDisplay,
  costRange,
} from '../core/units';
import { matrixSpacingText, plantKey } from '../core/key';
import { deleteSelected, moveSelected, rotateSelected, updateSelectedSite } from './actions';
import { allSpecies, objectTypeById, run, setState, speciesById, useStore } from './store';
import { FitBadge, BloomStrip } from './Plants';
import { StarterPanel } from './Starters';

const KIND_NAME: Record<string, string> = {
  'planting.beds': 'Planting bed',
  'planting.drifts': 'Plant patch',
  'planting.matrix': 'Ground cover planting',
  'planting.scatter': 'Sprinkled plants',
  'planting.plants': 'Single plant',
  'planting.woody': 'Shrub or tree',
  objects: 'Object',
  hardscape: 'Paving',
  existingTrees: 'Existing tree',
  utilities: 'Overhead wire',
  sun: 'Sun zone',
  soil: 'Soil zone',
  moisture: 'Wet / dry spot',
};

function LenInput(props: {
  label: string;
  value: number | undefined;
  onCommit: (m: number) => void;
}) {
  const st = useStore();
  return (
    <label class="field">
      {props.label}
      <span class="with-unit">
        <input
          inputMode="decimal"
          defaultValue={props.value === undefined ? '' : String(toDisplay(props.value, st.units))}
          key={`${props.value}-${st.units}`}
          onChange={(e) => {
            const m = parseLen((e.target as HTMLInputElement).value, st.units);
            if (m !== null && m >= 0) props.onCommit(m);
          }}
        />
        <span class="unit">{st.units}</span>
      </span>
    </label>
  );
}

export function Details() {
  const st = useStore();
  const p = st.session!.project;
  const id = st.selected;
  if (!id)
    return (
      <section class="details empty">
        <h2>Nothing selected</h2>
        <p class="muted">
          Use the Select tool and tap something on the plan to see and change its details.
        </p>
        <LotSummary />
      </section>
    );
  const loc = locate(p, id);
  if (!loc) return null;
  const u = st.units;
  let title = '';
  let body: preact.ComponentChildren = null;
  const species = (sid: string) => speciesById.get(sid);
  if (loc.where === 'house') {
    const h = p.site.house!;
    title = 'House';
    body = (
      <>
        <p>
          Footprint {fmtArea(area(shapeOf(h.footprint)), u)}, {h.doors.length} door
          {h.doors.length === 1 ? '' : 's'}, {h.windows.length} window
          {h.windows.length === 1 ? '' : 's'}.
        </p>
        <LenInput
          label="Height"
          value={h.height}
          onCommit={(m) => updateSelectedSite({ height: m }, 'Set house height')}
        />
        <p class="muted small">Add doors and windows with the Door and Window tools.</p>
      </>
    );
  } else if (loc.where === 'opening') {
    title = loc.kind === 'doors' ? 'Door' : 'Window';
    body = <p class="muted">Drag it along the wall, or delete it.</p>;
  } else if (loc.where === 'site') {
    const it = loc.item as Record<string, unknown>;
    title = KIND_NAME[loc.list] ?? 'Site item';
    if (loc.list === 'sun') {
      const hours = it.sunHours as number;
      body = (
        <>
          <div class="seg" role="radiogroup" aria-label="Sun">
            {(['full', 'part', 'shade'] as LightLevel[]).map((l) => (
              <button
                key={l}
                role="radio"
                aria-checked={lightLevelOf(hours) === l}
                onClick={() =>
                  updateSelectedSite(
                    { sunHours: LIGHT_DEFAULT_HOURS[l] },
                    `Mark ${LIGHT_LABEL[l].toLowerCase()}`,
                  )
                }
              >
                {LIGHT_LABEL[l]}
              </button>
            ))}
          </div>
          <label class="field">
            Hours of direct sun you've seen (summer)
            <input
              type="number"
              min={0}
              max={16}
              step={0.5}
              value={hours}
              onChange={(e) =>
                updateSelectedSite(
                  {
                    sunHours: Math.max(
                      0,
                      Math.min(16, Number((e.target as HTMLInputElement).value)),
                    ),
                  },
                  'Set sun hours',
                )
              }
            />
          </label>
          <p class="muted small">6+ hours is full sun, 3 to 6 is part sun, under 3 is shade.</p>
        </>
      );
    } else if (loc.list === 'soil') {
      body = (
        <>
          <label class="field">
            Soil type
            <select
              value={it.texture as string}
              onChange={(e) =>
                updateSelectedSite(
                  { texture: (e.target as HTMLSelectElement).value },
                  'Set soil type',
                )
              }
            >
              {Object.entries(SOIL_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label class="field">
            Drainage
            <select
              value={(it.drainage as string) ?? ''}
              onChange={(e) =>
                updateSelectedSite(
                  { drainage: (e.target as HTMLSelectElement).value || undefined },
                  'Set drainage',
                )
              }
            >
              <option value="">Not sure</option>
              <option value="well">Drains fast</option>
              <option value="moderate">Drains in a few hours</option>
              <option value="poor">Puddles for a day or more</option>
            </select>
          </label>
        </>
      );
    } else if (loc.list === 'moisture') {
      body = (
        <div class="seg" role="radiogroup" aria-label="Moisture">
          {(['dry', 'medium', 'wet'] as const).map((m) => (
            <button
              key={m}
              role="radio"
              aria-checked={it.moisture === m}
              onClick={() => updateSelectedSite({ moisture: m }, 'Set moisture')}
            >
              {WATER_LABEL[m]}
            </button>
          ))}
        </div>
      );
    } else if (loc.list === 'existingTrees') {
      body = (
        <>
          <label class="field">
            What tree is it?
            <select
              value={(it.speciesId as string) ?? ''}
              onChange={(e) =>
                updateSelectedSite(
                  { speciesId: (e.target as HTMLSelectElement).value || undefined },
                  'Set tree species',
                )
              }
            >
              <option value="">Not sure</option>
              {allSpecies
                .filter((s) => s.form.unit === 'tree' || s.form.unit === 'shrub')
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.commonName}
                  </option>
                ))}
            </select>
          </label>
          <LenInput
            label="Crown width"
            value={it.crownDiameter as number}
            onCommit={(m) => updateSelectedSite({ crownDiameter: m }, 'Set crown width')}
          />
          <LenInput
            label="Height"
            value={it.height as number | undefined}
            onCommit={(m) => updateSelectedSite({ height: m }, 'Set tree height')}
          />
          <label class="check">
            <input
              type="checkbox"
              checked={Boolean(it.remove)}
              onChange={(e) =>
                updateSelectedSite(
                  { remove: (e.target as HTMLInputElement).checked || undefined },
                  'Mark tree for removal',
                )
              }
            />
            Planned for removal
          </label>
        </>
      );
    } else if (loc.list === 'utilities') {
      body = (
        <>
          <LenInput
            label="Wire height"
            value={it.height as number | undefined}
            onCommit={(m) => updateSelectedSite({ height: m }, 'Set wire height')}
          />
          <p class="muted small">
            Trees under wires are checked against the utility's height limits.
          </p>
        </>
      );
    } else if (loc.list === 'hardscape') {
      body = (
        <>
          <label class="field">
            Kind
            <select
              value={it.kind as string}
              onChange={(e) =>
                updateSelectedSite(
                  { kind: (e.target as HTMLSelectElement).value },
                  'Change paving kind',
                )
              }
            >
              {['drive', 'walk', 'patio', 'stoop', 'gravel', 'deck', 'other'].map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </label>
          <p>Area {fmtArea(area(shapeOf(it.polygon as Vec2[])), u)}</p>
        </>
      );
    }
  } else if (loc.where === 'planting' && loc.collection === 'objects') {
    const o = loc.item as unknown as PlacedObject;
    const t = objectTypeById.get(o.typeId);
    const size = objectSize(o, t);
    title = t?.name ?? 'Object';
    const setParam = (name: string, v: number) => {
      const param = t?.params.find((x) => x.name === name);
      const clamped = Math.max(param?.min ?? 0.05, Math.min(param?.max ?? 100, v));
      run(
        [
          { type: 'removeItem', id: o.id },
          { type: 'placeObject', object: { ...o, params: { ...o.params, [name]: clamped } } },
        ],
        `Resize ${title.toLowerCase()}`,
      );
    };
    body = (
      <>
        <p>
          {fmtFtIn(size.w, u)} × {fmtFtIn(size.d, u)}
          {t?.blocksPlanting ? ' · nothing is planted under it' : ' · plants can grow around it'}
        </p>
        {t?.params
          .filter((x) => x.kind === 'number')
          .map((x) => (
            <LenInput
              key={x.name}
              label={
                x.name === 'length'
                  ? 'Length'
                  : x.name === 'width'
                    ? 'Width'
                    : x.name === 'depth'
                      ? 'Depth'
                      : 'Height'
              }
              value={(o.params?.[x.name] as number | undefined) ?? (x.default as number)}
              onCommit={(m) => setParam(x.name, m)}
            />
          ))}
        <p class="muted small">
          Drag it to move. Rotate with the buttons below or the [ and ] keys.
        </p>
      </>
    );
  } else if (loc.where === 'planting') {
    const it = loc.item as Record<string, unknown> & {
      speciesId?: string;
      polygon?: Vec2[];
      at?: Vec2;
    };
    title = KIND_NAME[loc.collection] ?? 'Item';
    const s = it.speciesId ? species(it.speciesId) : undefined;
    const at: Vec2 | undefined = it.polygon ? (it.polygon[0] as Vec2) : it.at;
    const cond = at ? spotConditions(p, it.polygon ? centreOf(it.polygon) : at) : null;
    const fit = s && cond ? plantFit(s, cond) : null;
    body = (
      <>
        {it.polygon && <p>Area {fmtArea(area(shapeOf(it.polygon)), u)}</p>}
        {loc.collection === 'planting.drifts' && <p>{it.count as number} plants</p>}
        {loc.collection === 'planting.scatter' && <p>{(it.points as Vec2[]).length} plants</p>}
        {loc.collection === 'planting.matrix' && (
          <p>{p && st.session!.report.totals ? `${s?.commonName} matrix` : ''}</p>
        )}
        {s && (
          <>
            <p class="sp-line">
              <span class="swatch" style={{ background: s.bloom.colour }} />{' '}
              <strong>{s.commonName}</strong> <em>{s.scientificName}</em>
            </p>
            <BloomStrip s={s} />
            {fit && (
              <div class={`fitbox fit-${fit.level}`}>
                <FitBadge fit={fit} />
                <ul class="small">
                  {fit.reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                  {fit.unknown.length > 0 && <li>Not marked yet: {fit.unknown.join(', ')}.</li>}
                </ul>
              </div>
            )}
            <div class="row">
              <button class="ghost" onClick={() => setState({ infoId: s.id })}>
                Plant info
              </button>
              <label class="field inline">
                Swap for
                <select
                  value=""
                  onChange={(e) => {
                    const to = (e.target as HTMLSelectElement).value;
                    if (to)
                      run(
                        [{ type: 'swapSpecies', to, ids: [id] }],
                        `Swap to ${species(to)?.commonName}`,
                      );
                  }}
                >
                  <option value="">Choose a plant…</option>
                  {allSpecies
                    .filter(
                      (x) =>
                        x.id !== s.id &&
                        (x.form.unit === 'tree' || x.form.unit === 'shrub') ===
                          (s.form.unit === 'tree' || s.form.unit === 'shrub'),
                    )
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.commonName}
                      </option>
                    ))}
                </select>
              </label>
            </div>
          </>
        )}
        {loc.collection === 'planting.beds' && cond && (
          <div class="conds">
            <h3>Conditions here</h3>
            <p>
              {cond.sunHours !== undefined
                ? `${LIGHT_LABEL[lightLevelOf(cond.sunHours)]} (${cond.sunHours} h)`
                : 'Sun not marked'}{' '}
              · {cond.moisture ? WATER_LABEL[cond.moisture] : 'moisture not marked'} ·{' '}
              {cond.texture ? SOIL_LABEL[cond.texture] : 'soil not marked'}
            </p>
            <button class="primary" onClick={() => setState({ panel: 'plants' })}>
              Find plants that fit this bed
            </button>
          </div>
        )}
      </>
    );
  }
  return (
    <section class="details" aria-label="Selected item">
      <h2>{title}</h2>
      {body}
      <div class="row actions">
        <button
          onClick={() => rotateSelected(15)}
          aria-label="Rotate left 15 degrees"
          disabled={loc.where === 'opening'}
        >
          ↺ 15°
        </button>
        <button
          onClick={() => rotateSelected(-15)}
          aria-label="Rotate right 15 degrees"
          disabled={loc.where === 'opening'}
        >
          ↻ 15°
        </button>
        <button class="danger" onClick={deleteSelected}>
          Delete
        </button>
      </div>
      <div class="nudge" aria-label="Nudge">
        {(
          [
            ['←', [-1, 0], 'left'],
            ['↑', [0, -1], 'up'],
            ['↓', [0, 1], 'down'],
            ['→', [1, 0], 'right'],
          ] as const
        ).map(([g, d, name]) => {
          const step = st.units === 'm' ? 0.25 : 0.3048;
          return (
            <button
              key={name}
              aria-label={`Nudge ${name} ${fmtLen(step, u)}`}
              onClick={() => moveSelected([d[0] * step, d[1] * step], 'Nudge')}
            >
              {g}
            </button>
          );
        })}
        <span class="muted small">Arrow keys nudge too.</span>
      </div>
      {id === HOUSE_ID && null}
    </section>
  );
}

function centreOf(poly: Vec2[]): Vec2 {
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

function LotSummary() {
  const st = useStore();
  const p = st.session!.project;
  return (
    <div class="lotsum">
      <h3>Your lot</h3>
      <p>
        {fmtArea(area(shapeOf(p.site.lot)), st.units)} · {p.planting.beds.length} bed
        {p.planting.beds.length === 1 ? '' : 's'}
      </p>
      <p class="muted small">
        Redraw it with the Lot tool in Site mode (tap corners or type the size).
      </p>
    </div>
  );
}

export function Totals({ showList = true, month }: { showList?: boolean; month: number }) {
  const st = useStore();
  const r = st.session!.report;
  const t = r.totals;
  const u = st.units;
  const p = st.session!.project;
  const key = plantKey(p, t, speciesById).filter((e) => e.count > 0);
  const buyTotal = key.reduce((a, e) => a + e.buy, 0);
  const maxBloom = t ? Math.max(1, ...t.bloomMonths) : 1;
  const keptTrees = p.site.existingTrees.filter((x) => !x.remove).length;
  return (
    <section class="totals" aria-label="Totals">
      <StarterPanel />
      {(!t || t.units.plug + t.units.bulb + t.units.shrub + t.units.tree === 0) && (
        <p class="muted empty-note" data-testid="totals-empty">
          No plants yet. Plant counts, the cost range and bloom through the year show up here as you
          plant.
        </p>
      )}
      {t && (
        <>
          <div class="stat-grid">
            <div>
              <span class="stat">
                {(t.units.plug + t.units.bulb + t.units.shrub + t.units.tree).toLocaleString(
                  'en-US',
                )}
              </span>
              <span class="stat-l">plants</span>
            </div>
            <div>
              <span class="stat stat-cost">{costRange(t.cost.low, t.cost.high)}</span>
              <span class="stat-l">plant cost</span>
            </div>
            <div>
              <span class="stat">{fmtArea(t.areas.beds, u)}</span>
              <span class="stat-l">planted</span>
            </div>
            <div>
              <span class="stat">{fmtArea(t.areas.lawn, u)}</span>
              <span class="stat-l">lawn</span>
            </div>
          </div>
          {t.areas.remainder > 1 && (
            <p class="muted small">
              {fmtArea(t.areas.remainder, u)} of the yard is not planned yet (not bed, lawn or
              paving).
            </p>
          )}
          <p class="muted small">
            {countList([
              [t.units.plug, 'plug'],
              [t.units.bulb, 'bulb'],
              [t.units.shrub, 'shrub'],
              [t.units.tree, 'new tree'],
            ]) || 'No plants to buy yet'}
            .
            {keptTrees > 0 &&
              ` Plus ${plural(keptTrees, 'existing tree')} you're keeping (not bought, so not counted).`}
          </p>
          <h3>
            <Label title="Bloom through the year" />
          </h3>
          <div
            class="bloom-bars"
            role="img"
            aria-label={`Kinds of plants in bloom each month: ${t.bloomMonths.map((n, i) => `${MONTHS[i]} ${n}`).join(', ')}`}
          >
            {t.bloomMonths.map((n, i) => (
              <div key={i} class="bb" aria-current={month === i + 1 ? 'true' : undefined}>
                <span style={{ height: `${(n / maxBloom) * 100}%` }} class={n ? '' : 'none'} />
                <em>{MONTHS[i]![0]}</em>
              </div>
            ))}
          </div>
          {showList && key.length > 0 && (
            <>
              <h3>
                <Label title="Plant list" count={key.length} />
              </h3>
              {key.length > 6 && (
                <div class="scroll-note">Scroll for all {key.length} plants ↕</div>
              )}
              <ul class="qty" tabIndex={key.length > 6 ? 0 : undefined}>
                {key.map((e) => (
                  <li key={e.id}>
                    <span
                      class="keyno"
                      style={{ background: e.colour, borderColor: e.edge, color: e.edge }}
                    >
                      {e.n}
                    </span>
                    <button class="link" onClick={() => setState({ infoId: e.id })}>
                      {e.name}
                    </button>
                    <span class="n">
                      {e.bulb
                        ? `${e.count} groups (${e.buy} plants)`
                        : e.buy.toLocaleString('en-US')}
                    </span>
                  </li>
                ))}
                <li class="qty-total">
                  <span />
                  <strong>Total to buy</strong>
                  <strong class="n">{buyTotal.toLocaleString('en-US')}</strong>
                </li>
              </ul>
              {key.some((e) => e.layer === 'matrix') && (
                <p class="muted small">
                  The ground layer (matrix) goes in as plugs {matrixSpacingText(p, speciesById)};
                  drifts use each plant's own spacing.
                </p>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}

export function Checks() {
  const st = useStore();
  const r = st.session!.report;
  const u = st.units;
  const p = st.session!.project;
  const bedLabel = (id: string) => p.planting.beds.find((b) => b.id === id)?.label;
  const errors = r.issues.filter((i) => i.severity === 'error');
  const warns = r.issues.filter((i) => i.severity === 'warning');
  const infos = r.issues.filter((i) => i.severity === 'info');
  return (
    <section class="totals" aria-label="Checks">
      <h3>Checks</h3>
      {!r.issues.length && <p class="ok">No problems found.</p>}
      {(
        [
          ['error', 'Problems to fix', errors],
          ['warning', 'Worth checking', warns],
          ['info', 'Notes', infos],
        ] as const
      ).map(([sev, heading, list]) =>
        list.length ? (
          <section key={sev} class={`issue-group ${sev}`} aria-label={heading}>
            <h4>
              {heading} <span class="n">{list.length}</span>
            </h4>
            <ul class="issues">
              {groupByCode(list).map(([code, items]) =>
                items.length === 1 ? (
                  <IssueItem key={code} i={items[0]!} u={u} bedLabel={bedLabel} />
                ) : (
                  <li key={code} class={`issue ${sev}`}>
                    <details>
                      <summary>
                        {CODE_TITLE[code] ?? code} <span class="n">{items.length}</span>
                      </summary>
                      <ul>
                        {items.map((i, n) => (
                          <IssueItem key={n} i={i} u={u} bedLabel={bedLabel} />
                        ))}
                      </ul>
                    </details>
                  </li>
                ),
              )}
            </ul>
          </section>
        ) : null,
      )}
      <p class="muted small">
        Height limits near wires and corners follow common utility and city rules. Check your city's
        rules before planting.
      </p>
    </section>
  );
}

type IssueT = NonNullable<ReturnType<typeof useStore>['session']>['report']['issues'][number];

const CODE_TITLE: Record<string, string> = {
  E_OVERLAP: 'Plant patches overlap',
  E_HARDSCAPE: 'Plants on paving',
  E_OUTSIDE: 'Outside the lot',
  E_COUNT: 'Plant count looks wrong',
  E_DRIFTSIZE: 'Plant patch too small or too big',
  E_SIGHT: 'Too tall for a sight line',
  E_WIRE_HEIGHT: 'Too tall under wires',
  E_WALL: 'Tree too close to the house',
  E_WIDTH: 'Plant patch too narrow',
  E_BASIN: 'Dry-ground plant in a rain garden',
  W_SALT_LOW: 'Low salt tolerance near a salted road',
  I_SALT_UNKNOWN: 'Salt tolerance not checked yet',
  W_STARTER_FEW: 'Too few plants in the list for this plan',
  W_STARTER_TALL: 'Taller than the plan allows',
  W_SOIL: 'Soil type is not ideal',
  W_LIGHT: 'Light is not ideal',
  W_WATER: 'Moisture is not ideal',
  W_PILL: 'Plant patches standing on their own',
  W_BLOB: 'Round drifts (long sweeps read better)',
  W_THIN: 'Partly narrow drifts',
  W_SHRUB: 'Plant patches under shrubs',
  W_SHADE: 'Sun plants under trees',
  W_PATH: 'Plant patches under a path',
  W_OBJECT: 'Plant patches under an object',
  W_ROWEDGE: 'Tall plants by the road',
  W_NOT_NATIVE: 'Not native here',
  I_NOT_REGION_NATIVE: 'Not native to Michigan',
  I_WIRE: 'Distance to wires',
  I_FEW_KINDS: 'Few plants in the list suit this spot yet',
};

function groupByCode(list: readonly IssueT[]): [string, IssueT[]][] {
  const m = new Map<string, IssueT[]>();
  for (const i of list) m.set(i.code, [...(m.get(i.code) ?? []), i]);
  return [...m.entries()];
}

function IssueItem({
  i,
  u,
  bedLabel,
}: {
  i: IssueT;
  u: 'ft' | 'm';
  bedLabel: (id: string) => string | undefined;
}) {
  const msg = localizeMessage(i.message, u, bedLabel);
  return (
    <li class={`issue ${i.severity}`}>
      {i.itemId ? (
        <button
          class="link"
          onClick={() =>
            setState({ selected: i.itemId!, panel: 'details', mode: modeFor(i.itemId!) })
          }
        >
          {msg}
        </button>
      ) : (
        <span>{msg}</span>
      )}
    </li>
  );
}

function modeFor(id: string): 'site' | 'plant' {
  return /^(sun|soil|wet|tree|wire|drive|walk|patio|stoop|gravel|deck|other|door|window|house)/.test(
    id,
  )
    ? 'site'
    : 'plant';
}
