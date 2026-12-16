/** Printable plan sheet: plan drawing, legend + plant list with costs, bloom chart, install sheet. */
import type { Vec2 } from '@fstg/schemas';
import { compute, pointOnSurface, shapeOf } from '@fstg/engine';
import { bounds } from '../core/geo';
import { offsetText, plantList, references, stakeOut, type ListRow } from '../core/install';
import { MONTHS } from '../core/plants';
import { blobPath, crownPath, polyPath, sketchPath } from '../core/sketch';
import { fmtArea, fmtLen } from '../core/units';
import { driftColour, ObjectShape } from './PlanCanvas';
import { allStyles, ctx, objectTypeById, setState, speciesById, useStore } from './store';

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

export function PrintSheet() {
  const st = useStore();
  const p = st.session!.project;
  const t = st.session!.report.totals;
  const u = st.units;
  const rows = t ? plantList(t, speciesById, p.options.bulbTrios) : [];
  const keyOf = new Map(rows.map((r) => [r.id, r.key]));
  const style = allStyles.find((s) => s.id === p.styleId);
  const name = (sid: string) => speciesById.get(sid)?.commonName ?? sid;
  const stakes = stakeOut(p, name, (tid) => objectTypeById.get(tid)?.name ?? tid);
  const lot = bounds(p.site.lot);
  const close = () => setState({ dialog: null });
  return (
    <div class="print-sheet">
      <div class="print-bar no-print">
        <button class="ghost" onClick={close}>
          ← Back to the plan
        </button>
        <button class="primary" onClick={() => window.print()}>
          Print or save as PDF
        </button>
        <p class="muted small">
          In the print window, choose “Save as PDF” as the printer to keep a copy.
        </p>
      </div>
      <section class="sheet">
        <header class="sheet-head">
          <h1>{p.name}</h1>
          <p>
            {style ? `${style.name} style · ` : ''}
            Lot {fmtLen(lot.w, u)} × {fmtLen(lot.h, u)}
            {t ? ` · ${fmtArea(t.areas.beds, u)} planted` : ''} · Michigan native plants ·{' '}
            {new Date().toLocaleDateString('en-US', {
              year: 'numeric',
              month: 'long',
              day: 'numeric',
            })}
          </p>
        </header>
        <PlanDrawing keyOf={keyOf} />
        <h2>Legend and plant list</h2>
        <PlantTable rows={rows} />
        {p.options.bulbTrios && rows.some((r) => r.buy !== r.count) && (
          <p class="small muted">
            Bulbs are planted in threes, so each bulb spot on the plan needs 3.
          </p>
        )}
      </section>
      <section class="sheet">
        <h2>What blooms when</h2>
        <BloomChart rows={rows} />
      </section>
      <section class="sheet">
        <h2>Install sheet: stake it out</h2>
        <p class="small">
          Measure from the corner named in each row: first along the east–west line, then
          north–south, and push in a stake. The grid on the plan is drawn from the lot lines (
          {u === 'm' ? '2 m' : '5 ft'} squares) so you can check by eye. North is up.
        </p>
        <ul class="small refs">
          {references(p).map((r) => (
            <li key={r.id}>
              {r.name}: {fmtLen(r.at[0] - lot.x, u)} from the west lot line,{' '}
              {fmtLen(r.at[1] - lot.y, u)} from the north lot line
            </li>
          ))}
        </ul>
        <table class="stake">
          <thead>
            <tr>
              <th>What</th>
              <th>Point</th>
              <th>From</th>
              <th>Measure</th>
            </tr>
          </thead>
          <tbody>
            {stakes.map((r, i) => (
              <tr key={i}>
                <td>{r.item}</td>
                <td>{r.point}</td>
                <td>{r.ref}</td>
                <td>{offsetText(r, u)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p class="small muted">
          Call 811 before digging. Height limits near wires and corners follow common rules; check
          your city. Plant facts marked as estimates in the app are still being checked.
        </p>
      </section>
    </div>
  );
}

function PlantTable({ rows }: { rows: ListRow[] }) {
  const lo = rows.reduce((a, r) => a + r.low, 0);
  const hi = rows.reduce((a, r) => a + r.high, 0);
  return (
    <table class="plist">
      <thead>
        <tr>
          <th>#</th>
          <th>Plant</th>
          <th class="n">How many</th>
          <th class="n">Cost</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id}>
            <td>
              <span class="keyno" style={{ background: driftColour(r.id) }}>
                {r.key}
              </span>
            </td>
            <td>
              <strong>{r.name}</strong> <em>{r.latin}</em>
            </td>
            <td class="n">
              {r.buy} {r.per === 'each' ? '' : r.per}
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
          <td>Total</td>
          <td class="n">{rows.reduce((a, r) => a + r.buy, 0)}</td>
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
                  style={on ? { background: r.colour } : undefined}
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

function PlanDrawing({ keyOf }: { keyOf: Map<string, number> }) {
  const st = useStore();
  const p = st.session!.project;
  const c = compute(p, ctx);
  const lot = bounds(p.site.lot);
  const pad = 1.6;
  const vb = [lot.x - pad, lot.y - pad, lot.w + pad * 2, lot.h + pad * 2];
  // nominal px per metre at print size; keeps strokes and text readable
  const k = 640 / vb[2]!;
  const px = (n: number) => n / k;
  const step = st.units === 'm' ? 2 : 1.524;
  const gx: number[] = [];
  for (let x = lot.x; x <= lot.x + lot.w + 1e-6; x += step) gx.push(x);
  const gy: number[] = [];
  for (let y = lot.y; y <= lot.y + lot.h + 1e-6; y += step) gy.push(y);
  const every = Math.max(1, Math.round((st.units === 'm' ? 10 : 3.048 * 5) / step / 2));
  const num = (at: Vec2, n: number | undefined, key: string) =>
    n === undefined ? null : (
      <g key={key}>
        <circle cx={at[0]} cy={at[1]} r={px(7.5)} class="pkey" />
        <text x={at[0]} y={at[1] + px(3.4)} font-size={px(9.5)} class="pkey-t">
          {n}
        </text>
      </g>
    );
  return (
    <svg
      class="plan-print"
      viewBox={vb.join(' ')}
      role="img"
      aria-label={`Plan drawing of ${p.name}, north up, numbers match the plant list`}
    >
      {/* stake-out grid from the lot lines */}
      <g class="pgrid">
        {gx.map((x, i) => (
          <g key={`x${i}`}>
            <line
              x1={x}
              y1={lot.y}
              x2={x}
              y2={lot.y + lot.h}
              stroke-width={px(i % every ? 0.4 : 0.8)}
            />
            {i % every === 0 && (
              <text x={x} y={lot.y - px(5)} font-size={px(8)} class="gl">
                {fmtLen(x - lot.x, st.units)}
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
              stroke-width={px(i % every ? 0.4 : 0.8)}
            />
            {i % every === 0 && (
              <text x={lot.x - px(4)} y={y + px(3)} font-size={px(8)} class="gl end">
                {fmtLen(y - lot.y, st.units)}
              </text>
            )}
          </g>
        ))}
      </g>
      <path
        class="lot"
        d={sketchPath(p.site.lot, 'lot', 0.03)}
        stroke-width={px(1.6)}
        fill="none"
      />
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
        <path key={b.id} class="bed" d={sketchPath(b.polygon, b.id, 0.04)} stroke-width={px(1.3)} />
      ))}
      {c.matrix.map((m) => {
        const it = p.planting.matrix.find((x) => x.id === m.id)!;
        return (
          <path
            key={m.id}
            d={polyPath(it.polygon)}
            fill={speciesById.get(m.speciesId)?.render.summerColour ?? '#8aa070'}
            opacity="0.28"
          />
        );
      })}
      {p.planting.drifts.map((d) => (
        <path
          key={d.id}
          d={blobPath(d.polygon, 0.22)}
          fill={driftColour(d.speciesId)}
          fill-opacity="0.6"
          stroke={driftColour(d.speciesId)}
          stroke-width={px(1)}
        />
      ))}
      {p.planting.scatter.map((s) =>
        s.points.map((q, i) => (
          <circle
            key={`${s.id}${i}`}
            cx={q[0]}
            cy={q[1]}
            r={px(2.4)}
            fill={driftColour(s.speciesId)}
            stroke="#333"
            stroke-width={px(0.5)}
          />
        )),
      )}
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
          fill={speciesById.get(w.speciesId)?.render.summerColour ?? '#6f8f4e'}
          stroke-width={px(1)}
        />
      ))}
      {p.objects.map((o) => (
        <ObjectShape key={o.id} o={o} k={k} />
      ))}
      {/* plant key numbers */}
      {p.planting.drifts.map((d) =>
        num(pointOnSurface(shapeOf(d.polygon)), keyOf.get(d.speciesId), d.id),
      )}
      {p.planting.woody.map((w) => num(w.at, keyOf.get(w.speciesId), w.id))}
      {c.matrix.map((m) => {
        const it = p.planting.matrix.find((x) => x.id === m.id)!;
        const b = bounds(it.polygon);
        return num([b.x + px(10), b.y + b.h - px(10)], keyOf.get(m.speciesId), m.id);
      })}
      <g transform={`translate(${lot.x + lot.w + pad * 0.5} ${lot.y - pad * 0.45})`}>
        <path d={`M0 ${px(-9)}L${px(4)} ${px(5)}L0 ${px(2)}L${px(-4)} ${px(5)}Z`} fill="#333" />
        <text y={px(-11)} font-size={px(8)} class="plbl">
          N
        </text>
      </g>
    </svg>
  );
}
