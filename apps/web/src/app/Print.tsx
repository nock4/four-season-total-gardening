import { Label } from './Catalogue';
import { BuyLink, WhereToBuy } from './Buy';
/**
 * Printable plan sheet: a full-page plan drawing (5 ft stake-out grid, scale bar, numbered
 * key), the plant list with height, bloom, spacing and cost, a bloom chart, and the install
 * sheet bed by bed (stake-out rows, ground layer and dotted plants).
 */
import type { Vec2 } from '@fstg/schemas';
import { compute, contains, minRotatedRect, pointOnSurface, shapeOf } from '@fstg/engine';
import { bounds } from '../core/geo';
import {
  installPlan,
  offsetText,
  plantList,
  printScale,
  references,
  sizeText,
  type ListRow,
} from '../core/install';
import { matrixSpacingText, plantKey, type KeyEntry } from '../core/key';
import { MONTHS } from '../core/plants';
import { crownPath, polyPath, sketchPath } from '../core/sketch';
import { fmtArea, fmtFtIn } from '../core/units';
import { ObjectShape } from './PlanCanvas';
import {
  allStarters,
  allStyles,
  ctx,
  objectTypeById,
  setState,
  speciesById,
  useStore,
} from './store';
import { StarterSummary } from './Starters';

/** Printed when the site is near a salted road (the hellstrip plan carries its own). */
export const SALT_NOTES = [
  'This garden is next to a salted road or sidewalk. Plants marked "salt tolerance not checked yet" may struggle where plow spray lands; flush the bed with a deep watering in early spring.',
  'Never pile salty snow from the walk or drive onto the beds, and use sand or calcium magnesium acetate on paths next to plants where you can.',
];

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

const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

/** "Jul–Sep", "May", "" */
export function monthSpan(months: readonly number[]): string {
  if (!months.length) return '';
  const s = [...months].sort((a, b) => a - b);
  const a = MONTHS[s[0]! - 1]!;
  const b = MONTHS[s[s.length - 1]! - 1]!;
  return a === b ? a : `${a}–${b}`;
}

/** A generated or placeholder name reads badly as a title; use a plain one instead. */
export function sheetTitle(name: string, styleName?: string): string {
  const n = name.trim();
  if (
    !n ||
    /^(my garden|untitled|synthetic\b|demo\b|project\b)/i.test(n) ||
    /^[a-z0-9-]{16,}$/.test(n)
  )
    return styleName ? `Garden plan: ${styleName}` : 'Garden plan';
  return n;
}

const LAYER: Record<ListRow['layer'], string> = {
  matrix: 'ground layer',
  drift: 'drifts',
  scatter: 'sprinkled through',
  single: 'single',
  woody: 'shrub / tree',
};

export function PrintSheet() {
  const st = useStore();
  const p = st.session!.project;
  const t = st.session!.report.totals;
  const u = st.units;
  const c = compute(p, ctx);
  const key = plantKey(p, t, speciesById);
  const rows = t ? plantList(p, t, c, speciesById, key) : [];
  const style = allStyles.find((s) => s.id === p.styleId);
  const plan = p.starter ? allStarters.find((x) => x.id === p.starter!.id) : undefined;
  const beds = installPlan(p, c, key, u, (tid) => objectTypeById.get(tid)?.name ?? tid);
  const lot = bounds(p.site.lot);
  const close = () => setState({ dialog: null });
  const refs = references(p);
  const usedRefs = refs.filter((r) => beds.some((b) => b.stakes.some((s) => s.ref === r.name)));
  return (
    <div class="print-sheet">
      <div class="print-bar no-print">
        <button class="ghost" onClick={close}>
          ← Back to the plan
        </button>
        <button class="primary" onClick={() => window.print()}>
          Print or save as PDF
        </button>
        <button onClick={() => setState({ dialog: 'stakeout' })}>Stake-out grid…</button>
        <BuyLink />
        <p class="muted small">
          In the print window, choose “Save as PDF” as the printer to keep a copy.
        </p>
      </div>
      <section class="sheet plan-page">
        <header class="sheet-head">
          <Label title="Planting plate" />
          <h1>{sheetTitle(p.name, style?.name)}</h1>
          <p>
            {style ? `${style.name} · ` : ''}
            Lot {fmtFtIn(lot.w, u)} × {fmtFtIn(lot.h, u)}
            {t ? ` · ${fmtArea(t.areas.beds, u)} planted` : ''}
            {t && t.areas.lawn > 0 ? ` · ${fmtArea(t.areas.lawn, u)} lawn` : ''} · Michigan native
            plants ·{' '}
            {new Date().toLocaleDateString('en-US', {
              year: 'numeric',
              month: 'long',
              day: 'numeric',
            })}
          </p>
        </header>
        <PlanDrawing entries={key} />
      </section>
      <section class="sheet">
        <h2>Plan key</h2>
        <ul class="print-key" aria-label="Plan key">
          {key.map((e) => (
            <li key={e.id}>
              <KeyChip e={e} />
              {e.name}
              {e.layer === 'matrix'
                ? ' (ground layer)'
                : e.layer === 'scatter'
                  ? e.bulb
                    ? ` (${e.count} groups of 3: ${e.buy} plants)`
                    : ' (sprinkled)'
                  : ''}
            </li>
          ))}
        </ul>
        <h2>Plant list</h2>
        <PlantTable rows={rows} u={u} />
        <ul class="small notes">
          {rows.some((r) => r.bulb) && (
            <li>
              Bulbs are planted in clusters of 3: each dot cluster on the plan is one spot and needs
              3 bulbs. “How many” counts bulbs.
            </li>
          )}
          {rows.some((r) => r.layer === 'matrix') && (
            <li>
              The ground layer (matrix) is planted as plugs {matrixSpacingText(p, speciesById)}, so
              it closes over in the second or third year. Drifts use each plant's own spacing.
            </li>
          )}
          <li>
            Getting the ground ready: where a bed replaces lawn, smother the grass first (cardboard
            with 3 in of shredded leaf or wood mulch over it, left 2 to 3 months), or strip the sod
            with a spade or sod cutter. Don't till. Plant straight through the mulch, keep the mulch
            away from stems, and water each plant in well, then about 1 in a week through the first
            summer when it doesn't rain.
          </li>
          <li>
            When to plant in Michigan: plugs and potted plants in spring after the last frost (mid
            to late May in the south, early June up north), or in early fall (late August to
            September) so roots settle before winter. Bulbs go in during fall.
          </li>
          {style?.watchOut && <li>Winter: {style.watchOut}</li>}
          {rows.some((r) => r.estimate) && (
            <li>Sizes or bloom times marked “est.” are estimates still being checked.</li>
          )}
        </ul>
      </section>
      <section class="sheet">
        <WhereToBuy />
      </section>
      {plan && (
        <section class="sheet" data-testid="print-starter">
          <h2>About this plan: {plan.name}</h2>
          <p class="small">{plan.summary}</p>
          <StarterSummary p={p} st={plan} report={st.session!.report} u={u} print />
        </section>
      )}
      {p.site.defaults.roadSalt && !plan?.salt && (
        <section class="sheet">
          <h2>Winter road salt and snow</h2>
          <ul class="small notes">
            {SALT_NOTES.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </section>
      )}
      <section class="sheet">
        <h2>What blooms when</h2>
        <BloomChart rows={rows} />
      </section>
      <section class="sheet">
        <h2>Install sheet: stake it out</h2>
        <p class="small">
          Each bed is measured from one corner. From that corner measure along the east–west line
          first, then north–south, and push in a stake. The grid on the plan is drawn every{' '}
          {u === 'm' ? '2 m' : '5 ft'} from the NW lot corner so you can check by eye. North is up.
        </p>
        <ul class="small refs">
          {usedRefs.map((r) => (
            <li key={r.id}>
              {r.name}: {fmtFtIn(r.at[0] - lot.x, u)} from the west lot line,{' '}
              {fmtFtIn(r.at[1] - lot.y, u)} from the north lot line
              {r.house ? '' : ' (find your survey pins)'}
            </li>
          ))}
        </ul>
        {beds.map((b) => (
          <div class="bed-install" key={b.id || 'loose'}>
            <h3>
              {b.name}
              {b.ref ? <span class="muted"> · measured from the {b.ref.name}</span> : null}
            </h3>
            <table class="stake">
              <thead>
                <tr>
                  <th>#</th>
                  <th>What</th>
                  <th>Point</th>
                  <th class="n">Plants in this drift</th>
                  <th class="n">Drift size (about)</th>
                  <th>From {b.ref ? `the ${b.ref.name}` : 'the corner named'}</th>
                </tr>
              </thead>
              <tbody>
                {b.stakes.map((r, i) => (
                  <tr key={i}>
                    <td>{r.n ?? ''}</td>
                    <td>{r.item}</td>
                    <td>{r.point}</td>
                    <td class="n">{r.plants ?? ''}</td>
                    <td class="n">{sizeText(r.size, u)}</td>
                    <td>
                      {offsetText(r, u)}
                      {b.ref ? '' : ` from the ${r.ref}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {b.steps.length > 0 && (
              <ol class="small steps">
                {b.steps.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ol>
            )}
          </div>
        ))}
        <p class="small muted">
          Call 811 before digging. Height limits near wires and corners follow common rules; check
          your city. Plant facts marked as estimates in the app are still being checked.
        </p>
      </section>
    </div>
  );
}

function KeyChip({ e }: { e: Pick<KeyEntry, 'n' | 'colour' | 'edge'> }) {
  return (
    <span class="keyno" style={{ background: e.colour, borderColor: e.edge, color: '#3a3530' }}>
      {e.n}
    </span>
  );
}

function PlantTable({ rows, u }: { rows: ListRow[]; u: 'ft' | 'm' }) {
  const lo = rows.reduce((a, r) => a + r.low, 0);
  const hi = rows.reduce((a, r) => a + r.high, 0);
  return (
    <table class="plist">
      <thead>
        <tr>
          <th>#</th>
          <th>Plant</th>
          <th>Use</th>
          <th class="n">Height</th>
          <th>Bloom</th>
          <th class="n">Spacing</th>
          <th class="n">How many</th>
          <th class="n">Cost</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id}>
            <td>
              <KeyChip e={{ n: r.key, colour: r.colour, edge: r.edge }} />
            </td>
            <td>
              <strong>{r.name}</strong> <em>{r.latin}</em>
            </td>
            <td>{LAYER[r.layer]}</td>
            <td class="n">
              {fmtFtIn(r.height, u)}
              {r.estimate ? ' est.' : ''}
            </td>
            <td>
              {r.months.length ? (
                <>
                  <span class="bloom-dot" style={{ background: r.bloomColour }} />{' '}
                  {monthSpan(r.months)}
                </>
              ) : (
                'foliage'
              )}
            </td>
            <td class="n">{r.bulb ? `${fmtFtIn(0.1, u)} in a cluster` : fmtFtIn(r.spacing, u)}</td>
            <td class="n">
              {r.bulb ? `${r.count} groups (${r.buy} plants)` : r.buy.toLocaleString('en-US')}
              {r.per === 'each' || r.per === 'plug' ? '' : ` ${r.per}${r.buy === 1 ? '' : 's'}`}
            </td>
            <td class="n">
              {money(r.low)}–{money(r.high)}
            </td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <td />
          <td colSpan={5}>Total to buy</td>
          <td class="n">{rows.reduce((a, r) => a + r.buy, 0).toLocaleString('en-US')}</td>
          <td class="n">
            {money(lo)}–{money(hi)}
          </td>
        </tr>
      </tfoot>
    </table>
  );
}

function BloomChart({ rows }: { rows: ListRow[] }) {
  return (
    <table class="bloomchart">
      <thead>
        <tr>
          <th>Plant</th>
          {MONTHS.map((m, i) => (
            <th key={m} abbr={FULL_MONTHS[i]}>
              {m[0]}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id}>
            <td>
              {r.key}. {r.name}
            </td>
            {MONTHS.map((m, i) => {
              const on = r.months.includes(i + 1);
              return (
                <td
                  key={m}
                  class={on ? 'on' : ''}
                  style={on ? { background: r.bloomColour } : undefined}
                  aria-label={on ? `${r.name} blooms in ${FULL_MONTHS[i]}` : undefined}
                />
              );
            })}
          </tr>
        ))}
        <tr class="sum">
          <td>Kinds in bloom</td>
          {MONTHS.map((m, i) => (
            <td key={m}>{rows.filter((r) => r.months.includes(i + 1)).length || ''}</td>
          ))}
        </tr>
      </tbody>
    </table>
  );
}

function PlanDrawing({ entries }: { entries: KeyEntry[] }) {
  const st = useStore();
  const p = st.session!.project;
  const c = compute(p, ctx);
  const keyOf = new Map(entries.map((e) => [e.id, e]));
  const lot = bounds(p.site.lot);
  const pad = 2.2;
  const vb = [lot.x - pad, lot.y - pad, lot.w + pad * 2, lot.h + pad * 2 + 1.6];
  // nominal px per metre at print size; keeps strokes and text readable
  const k = 700 / Math.max(vb[2]!, vb[3]! * 0.75);
  const px = (n: number) => n / k;
  const ft = st.units !== 'm';
  // printed at a fixed, stated scale on a Letter page
  const sc = printScale(vb[2]!, vb[3]!, st.units);
  const step = ft ? 1.524 : 2; // 5 ft or 2 m squares
  const gx: number[] = [];
  for (let x = lot.x; x <= lot.x + lot.w + 1e-6; x += step) gx.push(x);
  const gy: number[] = [];
  for (let y = lot.y; y <= lot.y + lot.h + 1e-6; y += step) gy.push(y);
  const every = ft ? 2 : 5; // labels every 10 ft / 10 m
  const num = (at: Vec2, e: KeyEntry | undefined, id: string, dashed = false) =>
    e ? (
      <g key={`n-${id}`}>
        <circle
          cx={at[0]}
          cy={at[1]}
          r={px(7)}
          class="pkey"
          stroke={e.edge}
          stroke-width={px(1.2)}
          stroke-dasharray={dashed ? `${px(2)} ${px(2)}` : undefined}
        />
        <text x={at[0]} y={at[1] + px(3.3)} font-size={px(9)} class="pkey-t">
          {e.n}
        </text>
      </g>
    ) : null;
  // number badges never sit on each other: each takes the first free candidate spot
  const taken: Vec2[] = [];
  // ...nor on a bed's name (centred at the top of each bed)
  for (const b of p.planting.beds) {
    const bb = bounds(b.polygon);
    const half = ((b.label ?? b.id).length * px(8.5) * 0.66) / 2;
    for (let x = -half; x <= half + 1e-9; x += px(6))
      taken.push([bb.x + bb.w / 2 + x, bb.y + px(7)]);
  }
  const spot = (cands: Vec2[], sh?: ReturnType<typeof shapeOf>): Vec2 => {
    const free = (q: Vec2) => taken.every((t) => Math.hypot(t[0] - q[0], t[1] - q[1]) >= px(16));
    const q = cands.find((x) => (!sh || contains(sh, x)) && free(x)) ?? cands[0]!;
    taken.push(q);
    return q;
  };
  /** Candidate badge spots inside an outline: its inner point, then towards each corner. */
  const inside = (poly: Vec2[], sh: ReturnType<typeof shapeOf>): Vec2[] => {
    const c0 = pointOnSurface(sh);
    const out: Vec2[] = [c0];
    const n = poly.length;
    for (const f of [0.35, 0.6])
      for (let i = 0; i < 8; i++) {
        const v = poly[Math.floor((i * n) / 8)]!;
        out.push([c0[0] + (v[0] - c0[0]) * f, c0[1] + (v[1] - c0[1]) * f]);
      }
    return out;
  };
  // scale bar: 20 ft or 5 m
  const barLen = ft ? 6.096 : 5;
  const by = lot.y + lot.h + pad * 0.75;
  const HARD: Record<string, string> = {
    street: 'STREET',
    drive: 'DRIVEWAY',
    walk: 'WALK',
    patio: 'PATIO',
    stoop: 'STOOP',
    gravel: 'GRAVEL',
    deck: 'DECK',
    other: 'PAVING',
  };
  return (
    <>
      <p class="plan-scale small">
        Scale {sc.label} when printed on Letter paper at 100% (no “fit to page”). Grid squares are{' '}
        {ft ? '5 ft' : '2 m'}, measured from the NW lot corner. North is up.
      </p>
      <svg
        class="plan-print"
        style={{ '--pw': `${sc.w}in`, '--ph': `${sc.h}in` }}
        viewBox={vb.join(' ')}
        role="img"
        aria-label={`Plan drawing of ${p.name}, north up, numbers match the plant list`}
      >
        <defs>
          <pattern
            id="phatch"
            width={px(5)}
            height={px(5)}
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <line x1="0" y1="0" x2="0" y2={px(5)} stroke="#2a2a2a" stroke-width={px(0.6)} />
          </pattern>
        </defs>
        <path class="lot" d={polyPath(p.site.lot)} stroke="none" />
        {p.planting.lawn.map((l) => (
          <path key={l.id} d={polyPath(l.polygon)} class="lawn" />
        ))}
        {p.site.hardscape.map((h) => (
          <path
            key={h.id}
            class={`hard hard-${h.kind}`}
            d={polyPath(h.polygon)}
            stroke-width={px(1)}
          />
        ))}
        {p.site.house && (
          <g>
            <path class="house" d={polyPath(p.site.house.footprint)} stroke-width={px(1.4)} />
            <text
              x={pointOnSurface(shapeOf(p.site.house.footprint))[0]}
              y={pointOnSurface(shapeOf(p.site.house.footprint))[1]}
              font-size={px(11)}
              class="plbl"
            >
              HOUSE
            </text>
          </g>
        )}
        {p.planting.beds.map((b) => (
          <path
            key={b.id}
            class="bed"
            d={sketchPath(b.polygon, b.id, 0.04)}
            stroke-width={px(1.3)}
          />
        ))}
        {c.matrix.map((m) => {
          const it = p.planting.matrix.find((x) => x.id === m.id)!;
          return (
            <path
              key={m.id}
              d={polyPath(it.polygon)}
              fill={keyOf.get(m.speciesId)?.colour ?? '#e4e8d0'}
            />
          );
        })}
        {p.planting.drifts.map((d) => {
          const e = keyOf.get(d.speciesId);
          return (
            <g key={d.id}>
              <path
                d={polyPath(d.polygon)}
                fill={e?.colour ?? '#999'}
                fill-opacity="0.85"
                stroke={e?.edge ?? '#333'}
                stroke-width={px(1)}
              />
              <path d={polyPath(d.polygon)} fill="url(#phatch)" opacity="0.3" />
            </g>
          );
        })}
        {p.planting.scatter.map((s) => {
          const e = keyOf.get(s.speciesId);
          const r = px(2.2);
          return s.points.map((q, i) =>
            e?.bulb ? (
              <g key={`${s.id}${i}`} fill={e.colour} stroke={e.edge} stroke-width={px(0.6)}>
                <circle cx={q[0]} cy={q[1] - r * 1.1} r={r} />
                <circle cx={q[0] - r * 1.05} cy={q[1] + r * 0.65} r={r} />
                <circle cx={q[0] + r * 1.05} cy={q[1] + r * 0.65} r={r} />
              </g>
            ) : (
              <path
                key={`${s.id}${i}`}
                d={`M${q[0] - r * 1.5} ${q[1] - r * 1.5}L${q[0] + r * 1.5} ${q[1] + r * 1.5}M${q[0] - r * 1.5} ${q[1] + r * 1.5}L${q[0] + r * 1.5} ${q[1] - r * 1.5}`}
                stroke={e?.edge ?? '#333'}
                stroke-width={px(1.6)}
              />
            ),
          );
        })}
        {p.site.existingTrees.map((t) => (
          <path
            key={t.id}
            class="crown existing"
            d={crownPath(t.at, t.crownDiameter / 2, t.id)}
            stroke-width={px(1)}
          />
        ))}
        {p.planting.woody.map((w) => (
          <path
            key={w.id}
            class="crown"
            d={crownPath(
              w.at,
              (w.crownDiameter ?? speciesById.get(w.speciesId)?.size.spread ?? 2) / 2,
              w.id,
            )}
            fill={keyOf.get(w.speciesId)?.colour ?? '#6f8f4e'}
            stroke-width={px(1)}
          />
        ))}
        {p.objects.map((o) => (
          <ObjectShape key={o.id} o={o} k={k} />
        ))}
        {/* stake-out grid from the NW lot corner, over the planting so it can be read */}
        <g class="pgrid">
          {gx.map((x, i) => (
            <g key={`x${i}`}>
              <line
                x1={x}
                y1={lot.y}
                x2={x}
                y2={lot.y + lot.h}
                stroke-width={px(i % every ? 0.55 : 1.05)}
              />
              {i % every === 0 && (
                <text x={x} y={lot.y - px(5)} font-size={px(8)} class="gl">
                  {fmtFtIn(x - lot.x, st.units)}
                </text>
              )}
            </g>
          ))}
          {gy.map((y, i) => (
            <g key={`y${i}`}>
              <line
                x1={lot.x}
                y1={y}
                x2={lot.x + lot.w}
                y2={y}
                stroke-width={px(i % every ? 0.55 : 1.05)}
              />
              {i % every === 0 && (
                <text x={lot.x - px(4)} y={y + px(3)} font-size={px(8)} class="gl end">
                  {fmtFtIn(y - lot.y, st.units)}
                </text>
              )}
            </g>
          ))}
        </g>
        <path
          d={sketchPath(p.site.lot, 'lot', 0.03)}
          stroke="#3a3530"
          stroke-width={px(1.6)}
          fill="none"
        />
        {/* paving names */}
        {p.site.hardscape.map((h) => {
          const [long, short] = minRotatedRect(shapeOf(h.polygon));
          const label =
            h.id === 'street'
              ? 'STREET'
              : h.id === 'sidewalk'
                ? 'SIDEWALK'
                : (HARD[h.kind] ?? 'PAVING');
          if (short < px(9) || long < px(label.length * 6)) return null;
          const at = pointOnSurface(shapeOf(h.polygon));
          const bb = bounds(h.polygon);
          const vertical = bb.h > bb.w * 1.6 && bb.w < px(label.length * 6);
          return (
            <text
              key={`hl-${h.id}`}
              x={at[0]}
              y={at[1] + px(3)}
              font-size={px(7.5)}
              class="plbl hardname"
              transform={vertical ? `rotate(-90 ${at[0]} ${at[1]})` : undefined}
            >
              {label}
            </text>
          );
        })}
        {/* bed names, inside each bed */}
        {p.planting.beds.map((b) => {
          const bb = bounds(b.polygon);
          return (
            <text
              key={`bl-${b.id}`}
              x={bb.x + bb.w / 2}
              y={bb.y + px(10)}
              font-size={px(8.5)}
              class="plbl bedname"
            >
              {(b.label ?? b.id).toUpperCase()}
            </text>
          );
        })}
        {/* plant key numbers */}
        {p.planting.woody.map((w) => num(spot([w.at]), keyOf.get(w.speciesId), w.id))}
        {p.planting.drifts.map((d) => {
          const sh = shapeOf(d.polygon);
          return num(spot(inside(d.polygon, sh), sh), keyOf.get(d.speciesId), d.id);
        })}
        {c.matrix.map((m) => {
          const it = p.planting.matrix.find((x) => x.id === m.id);
          return m.shape.length && it
            ? num(spot(inside(it.polygon, m.shape), m.shape), keyOf.get(m.speciesId), m.id, true)
            : null;
        })}
        {p.planting.scatter.map((s) => {
          const pts = s.points.length
            ? [...s.points.slice(Math.floor(s.points.length / 2)), ...s.points]
            : [];
          return pts.length
            ? num(spot(pts.map((q) => [q[0] + px(12), q[1]] as Vec2)), keyOf.get(s.speciesId), s.id)
            : null;
        })}
        {/* north arrow and scale bar */}
        <g transform={`translate(${lot.x + lot.w + pad * 0.5} ${lot.y - pad * 0.45})`}>
          <path
            d={`M0 ${px(-9)}L${px(4)} ${px(5)}L0 ${px(2)}L${px(-4)} ${px(5)}Z`}
            fill="#3a3530"
          />
          <text y={px(-11)} font-size={px(8)} class="plbl">
            N
          </text>
        </g>
        <g class="pscale" transform={`translate(${lot.x} ${by})`}>
          {[0, 1, 2, 3].map((i) => (
            <rect
              key={i}
              x={(barLen / 4) * i}
              y={0}
              width={barLen / 4}
              height={px(5)}
              fill={i % 2 ? '#fff' : '#3a3530'}
              stroke="#3a3530"
              stroke-width={px(0.6)}
            />
          ))}
          <text x={0} y={px(14)} font-size={px(8)} class="gl">
            0
          </text>
          <text x={barLen / 2} y={px(14)} font-size={px(8)} class="gl">
            {ft ? '10' : '2.5'}
          </text>
          <text x={barLen} y={px(14)} font-size={px(8)} class="gl">
            {ft ? '20 ft' : '5 m'}
          </text>
          <text x={barLen + px(30)} y={px(5)} font-size={px(8)} class="gl start">
            grid squares {ft ? '5 ft' : '2 m'} · scale {sc.label}
          </text>
        </g>
      </svg>
    </>
  );
}
