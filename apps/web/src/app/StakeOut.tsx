/**
 * Stake-out sheet: print preview of a lettered/numbered grid every 5 ft (or 1 m) from one
 * named corner, with the drifts drawn on it and the plant counts for every square. For the
 * whole lot or one bed; letter paper, portrait or landscape. Works offline.
 */
import { useMemo, useState } from 'preact/hooks';
import { compute } from '@fstg/engine';
import type { Vec2 } from '@fstg/schemas';
import { references } from '../core/install';
import { plantKey } from '../core/key';
import {
  colLabel,
  plantLetter,
  stakeGrid,
  stakeLegend,
  groundStyle,
  type LegendEntry,
  type LegendSymbol,
} from '../core/stakegrid';
import { ctx, setState, speciesById, useStore } from './store';
import './stakeout.css';

const SYMBOL_TEXT: Record<LegendSymbol, string> = {
  drift: 'patch',
  ground: 'ground layer',
  dots: 'dots',
  single: 'one dot each',
  woody: 'shrub or tree (ringed dot)',
};

/** The plant's key on this sheet: a lower-case letter on its colour (counts are numbers). */
function Chip({ t }: { t: LegendEntry }) {
  return (
    <span class="st-key" style={{ background: t.colour }}>
      {plantLetter(t.n - 1)}
    </span>
  );
}

/** Texture inside a ground-layer patch, drawn in a box (legend swatch or pattern tile). */
function Texture({ kind, size, colour }: { kind: string; size: number; colour: string }) {
  const w = size * 0.08;
  if (kind === 'stipple')
    return (
      <>
        <circle cx={size * 0.25} cy={size * 0.25} r={size * 0.15} fill={colour} />
        <circle cx={size * 0.75} cy={size * 0.75} r={size * 0.15} fill={colour} />
      </>
    );
  if (kind === 'hatch')
    return <path d={`M0 ${size} L${size} 0`} stroke={colour} stroke-width={w} />;
  if (kind === 'cross')
    return (
      <path d={`M0 ${size} L${size} 0 M0 0 L${size} ${size}`} stroke={colour} stroke-width={w} />
    );
  return null;
}

function SymbolMark({
  s,
  colour,
  edge,
  ground = 0,
}: {
  s: LegendSymbol;
  colour: string;
  edge: string;
  ground?: number;
}) {
  const gs = groundStyle(ground);
  const pid = `stg-leg-${ground}-${edge.replace(/[^a-z0-9]/gi, '')}`;
  return (
    <svg class="st-sym" viewBox="0 0 20 14" width="26" height="18">
      {s === 'drift' && (
        <rect x="2" y="2" width="16" height="10" rx="2" fill={colour} stroke={edge} />
      )}
      {s === 'ground' && (
        <g transform="translate(-3 -2) scale(1.3)">
          <defs>
            <pattern id={pid} width="5" height="5" patternUnits="userSpaceOnUse">
              <rect width="5" height="5" fill={colour} />
              <Texture kind={gs.fill} size={5} colour={edge} />
            </pattern>
          </defs>
          <rect
            x="2"
            y="2"
            width="16"
            height="10"
            fill={`url(#${pid})`}
            stroke={edge}
            stroke-width="1.3"
            stroke-dasharray={gs.dash.join(' ')}
            data-ground={gs.fill}
          />
        </g>
      )}
      {s === 'dots' && (
        <>
          <circle cx="5" cy="9" r="2" fill={edge} />
          <circle cx="10" cy="5" r="2" fill={edge} />
          <circle cx="15" cy="9" r="2" fill={edge} />
        </>
      )}
      {s === 'single' && <circle cx="10" cy="7" r="2.4" fill={edge} />}
      {s === 'woody' && (
        <>
          <circle cx="10" cy="7" r="5" fill="none" stroke={edge} />
          <circle cx="10" cy="7" r="2.4" fill={edge} />
        </>
      )}
    </svg>
  );
}

const pts = (q: readonly Vec2[]) => q.map((v) => `${v[0]},${v[1]}`).join(' ');
const mid = (q: readonly Vec2[]): Vec2 => [
  q.reduce((s, v) => s + v[0], 0) / q.length,
  q.reduce((s, v) => s + v[1], 0) / q.length,
];

export function StakeOutSheet() {
  const st = useStore();
  const p = st.session!.project;
  const u = st.units;
  const beds = p.planting.beds;
  const [scope, setScope] = useState<string>('lot');
  const [anchorId, setAnchorId] = useState<string>('');
  const [landscape, setLandscape] = useState(false);
  const refs = useMemo(() => references(p), [p]);
  const key = useMemo(() => plantKey(p, st.session!.report.totals, speciesById), [p, st.session]);
  const g = useMemo(
    () =>
      stakeGrid(p, compute(p, ctx), key, {
        scope,
        units: u,
        ...(anchorId ? { anchorId } : {}),
      }),
    [p, key, scope, anchorId, u],
  );
  const bedName = (id: string) => {
    const i = beds.findIndex((b) => b.id === id);
    return beds[i]?.label?.trim() || `Bed ${i + 1}`;
  };
  const scopeName = scope === 'lot' ? 'Whole lot' : bedName(scope);
  const close = () => setState({ dialog: null });
  const stepText = u === 'ft' ? '5 ft' : '1 m';
  const legend = g ? stakeLegend(g, key) : [];
  const colourOf = new Map(key.map((e) => [e.id, e]));
  const groundOf = new Map(
    legend.filter((t) => t.ground !== undefined).map((t) => [t.sid, t.ground!]),
  );
  const m = g ? g.step * 0.9 : 1;
  const W = g ? g.cols * g.step : 1;
  const H = g ? g.rows * g.step : 1;

  return (
    <div class="print-sheet stake-sheet" data-testid="stake-sheet">
      <style>{`@page { size: letter ${landscape ? 'landscape' : 'portrait'}; margin: 10mm; }`}</style>
      <div class="print-bar no-print">
        <button class="ghost" onClick={close}>
          ← Back to the plan
        </button>
        <label>
          Area{' '}
          <select
            data-testid="stake-scope"
            value={scope}
            onChange={(e) => {
              setScope((e.target as HTMLSelectElement).value);
              setAnchorId('');
            }}
          >
            <option value="lot">Whole lot</option>
            {beds.map((b) => (
              <option key={b.id} value={b.id}>
                {bedName(b.id)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Start corner{' '}
          <select
            data-testid="stake-anchor"
            value={anchorId || g?.anchor.id || ''}
            onChange={(e) => setAnchorId((e.target as HTMLSelectElement).value)}
          >
            {refs.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        <div class="seg" role="radiogroup" aria-label="Paper">
          <button role="radio" aria-checked={!landscape} onClick={() => setLandscape(false)}>
            Portrait
          </button>
          <button role="radio" aria-checked={landscape} onClick={() => setLandscape(true)}>
            Landscape
          </button>
        </div>
        <button class="primary" onClick={() => window.print()}>
          Print or save as PDF
        </button>
      </div>
      {!g ? (
        <section class="sheet">
          <p>Pick a bed or the whole lot.</p>
        </section>
      ) : (
        <>
          <section class={`sheet stake-page${landscape ? ' land' : ''}`}>
            <header class="sheet-head">
              <h1>Stake-out grid: {scopeName}</h1>
              <p>
                {p.name.trim() || 'My garden'} · squares are {stepText} · north is up · {g.total}{' '}
                plants
              </p>
            </header>
            <p class="stake-start" data-testid="stake-start">
              <strong>Start here:</strong> the {g.anchor.name} (★). Run string lines every{' '}
              {stepText} from it, east–west and north–south, and mark the stakes: letters{' '}
              {colLabel(0)}–{colLabel(g.cols - 1)} west to east, numbers 1–{g.rows} north to south.
              The ★ is the top-left corner of square {g.anchorCell}.
              {!g.anchor.house && ' Find the lot corner from your survey pins.'}
            </p>
            <svg
              class="stake-svg"
              data-testid="stake-grid"
              viewBox={`${g.x0 - m} ${g.y0 - m} ${W + 2 * m} ${H + 2 * m}`}
              preserveAspectRatio="xMidYMin meet"
              role="img"
              aria-label={`Grid of ${g.cols} by ${g.rows} squares`}
            >
              <defs>
                {legend
                  .filter((t) => t.ground !== undefined)
                  .map((t) => (
                    <pattern
                      key={t.sid}
                      id={`stg-${t.ground}`}
                      width={g.step * 0.3}
                      height={g.step * 0.3}
                      patternUnits="userSpaceOnUse"
                    >
                      <rect width={g.step * 0.3} height={g.step * 0.3} fill={t.colour} />
                      <Texture
                        kind={groundStyle(t.ground!).fill}
                        size={g.step * 0.3}
                        colour={t.edge}
                      />
                    </pattern>
                  ))}
              </defs>
              <polygon class="st-area" points={pts(g.outline)} stroke-width={g.step * 0.04} />
              {p.site.house && (
                <>
                  <polygon
                    class="st-house"
                    points={pts(p.site.house.footprint)}
                    stroke-width={g.step * 0.03}
                  />
                  <text
                    class="st-house-l"
                    x={mid(p.site.house.footprint)[0]}
                    y={mid(p.site.house.footprint)[1]}
                    font-size={g.step * 0.4}
                  >
                    HOUSE
                  </text>
                </>
              )}
              {g.shapes.map((s, i) =>
                s.rings.map((r, j) => (
                  <polygon
                    key={`${i}-${j}`}
                    class={`st-shape st-${s.layer}`}
                    points={pts(r)}
                    fill={
                      s.layer === 'matrix' && groundOf.has(s.sid)
                        ? `url(#stg-${groundOf.get(s.sid)})`
                        : (colourOf.get(s.sid)?.colour ?? '#9cb')
                    }
                    stroke={colourOf.get(s.sid)?.edge ?? '#456'}
                    stroke-width={g.step * 0.025}
                    {...(s.layer === 'matrix' && groundOf.has(s.sid)
                      ? {
                          'stroke-dasharray': groundStyle(groundOf.get(s.sid)!)
                            .dash.map((d) => d * g.step * 0.06)
                            .join(' '),
                        }
                      : {})}
                  />
                )),
              )}
              {Array.from({ length: g.cols + 1 }, (_, i) => (
                <line
                  key={`v${i}`}
                  class="st-grid"
                  x1={g.x0 + i * g.step}
                  y1={g.y0}
                  x2={g.x0 + i * g.step}
                  y2={g.y0 + H}
                  stroke-width={g.step * 0.02}
                />
              ))}
              {Array.from({ length: g.rows + 1 }, (_, i) => (
                <line
                  key={`h${i}`}
                  class="st-grid"
                  x1={g.x0}
                  y1={g.y0 + i * g.step}
                  x2={g.x0 + W}
                  y2={g.y0 + i * g.step}
                  stroke-width={g.step * 0.02}
                />
              ))}
              {Array.from({ length: g.cols }, (_, i) => (
                <text
                  key={`c${i}`}
                  class="st-lbl"
                  x={g.x0 + (i + 0.5) * g.step}
                  y={g.y0 - m * 0.3}
                  font-size={g.step * 0.42}
                >
                  {colLabel(i)}
                </text>
              ))}
              {Array.from({ length: g.rows }, (_, i) => (
                <text
                  key={`r${i}`}
                  class="st-lbl"
                  x={g.x0 - m * 0.5}
                  y={g.y0 + (i + 0.65) * g.step}
                  font-size={g.step * 0.42}
                >
                  {i + 1}
                </text>
              ))}
              {g.points.map((q, i) => (
                <g key={`p${i}`} class="st-pt">
                  {colourOf.get(q.sid)?.layer === 'woody' && (
                    <circle
                      cx={q.at[0]}
                      cy={q.at[1]}
                      r={g.step * 0.17}
                      fill="none"
                      stroke={colourOf.get(q.sid)?.edge ?? '#333'}
                      stroke-width={g.step * 0.025}
                    />
                  )}
                  <circle
                    cx={q.at[0]}
                    cy={q.at[1]}
                    r={g.step * 0.08}
                    fill={colourOf.get(q.sid)?.edge ?? '#333'}
                  />
                </g>
              ))}
              {g.cells.map((c) => (
                // a white chip in the square's lower right: clear of the dots, and not
                // mistaken for a row number or a plant key number
                <g key={c.label} class="st-cnt">
                  <rect
                    class="st-chip"
                    x={g.x0 + (c.col + 0.5) * g.step}
                    y={g.y0 + (c.row + 0.6) * g.step}
                    width={g.step * 0.46}
                    height={g.step * 0.34}
                    rx={g.step * 0.08}
                    stroke-width={g.step * 0.015}
                  />
                  <text
                    class="st-count"
                    x={g.x0 + (c.col + 0.73) * g.step}
                    y={g.y0 + (c.row + 0.87) * g.step}
                    font-size={g.step * 0.27}
                  >
                    {c.counts.reduce((s, x) => s + x.count, 0)}
                  </text>
                </g>
              ))}
              <text
                class="st-star"
                x={g.anchor.at[0]}
                y={g.anchor.at[1] + g.step * 0.2}
                font-size={g.step * 0.6}
              >
                ★
              </text>
            </svg>
            <p class="small muted">
              The number in each square is how many plants go in it; the next page says which.
            </p>
            <ul class="stake-legend" aria-label="Plant key" data-testid="stake-legend">
              {legend.map((t) => (
                <li key={t.sid} data-count={t.count}>
                  <Chip t={t} /> {t.name}
                  <span class="st-syms" aria-hidden="true">
                    {t.symbols.map((s) => (
                      <SymbolMark
                        key={s}
                        s={s}
                        colour={t.colour}
                        edge={t.edge}
                        {...(t.ground !== undefined ? { ground: t.ground } : {})}
                      />
                    ))}
                  </span>
                  <span class="muted">
                    {t.symbols.map((s) => SYMBOL_TEXT[s]).join(', ')} × {t.count}
                  </span>
                </li>
              ))}
              <li class="st-total" data-testid="stake-legend-total">
                Total: {legend.reduce((s, t) => s + t.count, 0)} plants
              </li>
            </ul>
          </section>
          <section class="sheet">
            <h2>What goes in each square</h2>
            <table class="stake-cells" data-testid="stake-cells">
              <thead>
                <tr>
                  <th>Square</th>
                  <th>Plants</th>
                </tr>
              </thead>
              <tbody>
                {g.cells.map((c) => (
                  <tr key={c.label}>
                    <td class="sq">{c.label}</td>
                    <td>
                      {c.counts.map((x, i) => (
                        <span key={x.sid} class="cell-count">
                          {i > 0 && ', '}
                          {x.count} ×{' '}
                          <span
                            class="st-key"
                            style={{ background: colourOf.get(x.sid)?.colour ?? '#ccc' }}
                          >
                            {plantLetter(x.n - 1)}
                          </span>{' '}
                          {x.name}
                        </span>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p class="small muted">
              Drift counts are shared out by how much of the drift lies in each square, so plant
              them evenly across the drift. Call 811 before digging.
            </p>
          </section>
        </>
      )}
    </div>
  );
}
