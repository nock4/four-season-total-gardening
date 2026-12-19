import type { Project, Species, Totals, Vec2 } from '@fstg/schemas';
import { contains, distanceToLine, pointOnSurface, shapeOf } from '@fstg/engine';
import { plantKey } from './key';
import { bedsLine, costRange, summaryLine } from './firstrun';
import { lightLevelOf } from './plants';
import { polyPath, driftPath } from './sketch';

// Legacy map inks double as summer foliage colours. Only replace those exact
// inks on the calendar; a new pack colour or explicit name takes precedence.
const petals = new Map([
  ['wild-strawberry:#8fbf6a', '#ffffff'],
  ['rattlesnake-master:#8fb5ad', '#ffffff'],
  ['ninebark:#70936a', '#ffffff'],
  ['pagoda-dogwood:#e6dca8', '#ffffff'],
  ['culvers-root:#cfc8e8', '#ffffff'],
  ['wild-ginger:#5f7d4c', '#793d39'],
]);
function flowerInk(s: Species) {
  const { colour, colourName, src } = s.bloom;
  if (colourName) return colourName.toLowerCase() === 'white' ? '#ffffff' : colour;
  return src === 'fstg-kit' ? (petals.get(`${s.id}:${colour}`) ?? colour) : colour;
}

// A positive list, not a screenshot or a project serialization. Even names and bed
// labels can be addresses. Use the generated summary and pack names only.
export function posterModel(p: Project, t: Totals, pack: Map<string, Species>) {
  const pl = p.planting;
  const plants = plantKey(p, t, pack).map((row) => {
    const s = pack.get(row.id);
    return {
      id: row.id,
      name: s?.commonName ?? 'Unknown plant',
      count: row.count,
      colour: s?.bloom.colour ?? row.colour,
      flower: s ? flowerInk(s) : row.colour,
      months: s?.bloom.months ?? [],
      hazard: s?.toxic.toxic || s?.cautions?.some((c) => c.kind === 'toxicity'),
      unchecked: s?.toxic.toxic == null,
    };
  });
  const beds = pl.beds.map((b) => b.polygon);
  const patches = [...pl.matrix, ...pl.drifts].map((d) => ({
    points: d.polygon,
    id: d.speciesId,
    ground: !('count' in d),
  }));
  const dots = [
    ...pl.scatter.flatMap((s) => s.points.map((at) => ({ at, id: s.speciesId }))),
    ...[...pl.woody, ...pl.plants].map((s) => ({ at: s.at, id: s.speciesId })),
  ];
  return {
    title: summaryLine({
      sun: lightLevelOf(p.site.defaults.sunHours ?? 6),
      styleId: p.styleId ?? '',
      bloom: t.bloomMonths,
    }),
    size: bedsLine(pl.beds) ?? 'No beds',
    cost: costRange(t.cost.low, t.cost.high),
    plants,
    beds,
    house: p.site.house?.footprint,
    paving: p.site.hardscape.map((h) => h.polygon),
    patches,
    dots,
  };
}
type Model = ReturnType<typeof posterModel>;
const ink = '#3a3530',
  paper = '#f8f3e7',
  green = '#344f40';
const text = (x: number, y: number, size: number, value: string | number, attrs = '') =>
  `<text x="${x}" y="${y}" font-size="${size}" ${attrs}>${String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</text>`;
const middle = 'text-anchor="middle"';
const flower = (x: number, y: number, r: number, colour: string) =>
  `<use href="#flower" transform="translate(${x} ${y}) scale(${r / 10})" fill="${colour}"/>`;

function drawing(m: Model, w: number, h: number) {
  const pts = [...m.beds.flat(), ...m.patches.flatMap((d) => d.points), ...m.dots.map((d) => d.at)];
  if (!pts.length) return text(w / 2, h / 2, 28, 'No planting yet', middle);
  const xs = pts.map((q) => q[0]),
    ys = pts.map((q) => q[1]);
  const left = Math.min(...xs),
    top = Math.min(...ys);
  const dx = Math.max(...xs) - left,
    dy = Math.max(...ys) - top;
  const k = Math.min((w - 72) / Math.max(dx, 1), (h - 102) / Math.max(dy, 1));
  const feet = [100, 50, 20, 10, 5, 2, 1].find((n) => n * 0.3048 * k <= 126) ?? 0.5;
  const bar = feet * 0.3048 * k;
  const edges = m.beds.map((b) => ({ shape: shapeOf(b), line: [...b, b[0]!] }));
  const fit = ([x, y]: Vec2): Vec2 => [
    (x - left - dx / 2) * k + w / 2,
    (y - top - dy / 2) * k + h / 2 - 15,
  ];
  const colours = new Map(m.plants.map((s) => [s.id, s.colour]));
  const colour = (id: string) => colours.get(id) ?? '#a9b7a0';
  const context =
    m.beds.length > 1
      ? `<clipPath id="frame"><rect width="${w}" height="${h}"/></clipPath><g clip-path="url(#frame)">${m.paving.map((p) => `<path d="${polyPath(p.map(fit))}" fill="#d9cfba"/>`).join('')}${m.house ? `<path d="${polyPath(m.house.map(fit))}" fill="url(#hatch)" stroke="#8b826e" stroke-width="2"/>` : ''}</g>`
      : '';
  return (
    context +
    m.beds
      .map(
        (b) =>
          `<path d="${polyPath(b.map(fit))}" fill="#dedcc4" stroke="${green}" stroke-width="5"/>`,
      )
      .join('') +
    m.patches
      .map((d) => {
        const path = driftPath(d.points.map(fit), d.ground ? 0 : 12);
        return `<path d="${path}" fill="${colour(d.id)}" fill-opacity="${d.ground ? 0.58 : 1}" stroke="${green}" stroke-width="1.6"/><path d="${path}" fill="url(#${d.ground ? 'grass' : 'petals'})"/>`;
      })
      .join('') +
    m.dots
      .map((d) => {
        const [x, y] = fit(d.at);
        // Keep freestanding plants outside beds. For planted points, shrink
        // near the edge and clip the last few pixels at the boundary.
        const bed = edges.find((b) => contains(b.shape, d.at));
        if (!bed)
          return `<circle cx="${x}" cy="${y}" r="8" fill="${colour(d.id)}" stroke="${ink}"/>`;
        const r = Math.max(6, Math.min(12, (distanceToLine(d.at, bed.line) * k - 2) / 1.1));
        return `<g clip-path="url(#beds)">${flower(x, y, r, colour(d.id))}</g>`;
      })
      .join('') +
    `<clipPath id="beds">${m.beds.map((b) => `<path d="${polyPath(b.map(fit))}"/>`).join('')}</clipPath>` +
    `<g transform="translate(16 ${h - 22})"><rect x="-6" y="-16" width="${bar + 86}" height="30" fill="${paper}"/><path d="M0 -6V6M0 0H${bar}M${bar} -6V6" stroke="${green}" stroke-width="3"/>${text(bar + 10, 6, 18, `${feet} ft`)}</g>` +
    m.beds
      .map((b, i) => {
        const [x, y] = fit(pointOnSurface(shapeOf(b)));
        return (
          `<circle cx="${x}" cy="${y}" r="23" fill="${green}" stroke="${paper}" stroke-width="3"/>` +
          text(
            x,
            y + 8,
            23,
            String(i + 1).padStart(2, '0'),
            `${middle} fill="white" font-weight="700"`,
          )
        );
      })
      .join('')
  );
}

export function posterSvg(m: Model, work: string, fonts = '') {
  const count = m.plants.reduce((n, s) => n + s.count, 0);
  const head = m.title
    .split(' that blooms ')[0]!
    .replace(/ bed$/, m.beds.length === 1 ? ' bed' : '')
    .replaceAll('-', '‑');
  const bloomMonths = [...new Set(m.plants.flatMap((s) => s.months))].length;
  const side = m.beds.length > 1 && m.plants.length >= 10 && m.plants.length <= 22;
  const w = side ? 494 : 960,
    h = side ? 764 : Math.max(390, 692 - Math.ceil(m.plants.length / 2) * 64);
  const cols = side ? 1 : 2,
    rows = Math.max(1, Math.ceil(m.plants.length / cols));
  const start = side ? 335 : 358 + h;
  const step = (1050 - start) / rows;
  const size = Math.min(23, step * 0.68);
  const ledger = m.plants
    .map((s, i) => {
      const y = start + ((i % rows) + 0.5) * step + size * 0.34,
        x = (side ? 585 : 66) + Math.floor(i / rows) * 486;
      const name = s.name + (s.hazard ? ' ! caution' : '');
      return (
        flower(x + 13, y - size * 0.34, Math.min(14, step * 0.39), s.colour) +
        text(
          x + 38,
          y,
          Math.min(size, 540 / name.length),
          name,
          s.hazard ? 'fill="#862c35" font-weight="700"' : '',
        ) +
        text(x + 427, y, size, `× ${s.count}`, 'text-anchor="end" font-weight="650"')
      );
    })
    .join('');
  const unchecked = m.plants.filter((s) => s.unchecked).length;
  const note = unchecked
    ? `Toxicity not checked yet for ${unchecked > m.plants.length / 2 ? 'most' : 'some'} plants; see the app before planting near pets or children.`
    : 'See the app before planting near pets or children.';
  const strip = [...'JFMAMJJASOND']
    .map((month, i) => {
      const blooming = m.plants.filter((s) => s.months.includes(i + 1));
      const x = 92 + i * 81;
      return (
        text(x, 1180, 22, month, middle) +
        blooming
          .map(
            (s, j) =>
              `<rect x="${x - 33 + (j * 66) / blooming.length}" y="1194" width="${66 / blooming.length}" height="26" fill="${s.flower}"${s.flower === '#ffffff' ? ' stroke="#857f70"' : ''}/>`,
          )
          .join('') +
        `<rect x="${x - 33}" y="1194" width="66" height="26" fill="${blooming.length ? 'none' : 'url(#empty)'}" stroke="#857f70"/>`
      );
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" font-family="Body,sans-serif" fill="${ink}">
 <style>${fonts}</style><defs>
 <pattern id="empty" width="7" height="7" patternUnits="userSpaceOnUse"><path d="M0 7L7 0" stroke="#d6cfbc" stroke-width="2"/></pattern>
 <pattern id="hatch" width="10" height="10" patternUnits="userSpaceOnUse"><path d="M0 10L10 0" stroke="#a69c83" stroke-width="2"/></pattern>
 <g id="flower" stroke="${ink}" stroke-width=".75">${Array.from({ length: 8 }, (_, i) => `<ellipse cy="-5.6" rx="2.7" ry="5" transform="rotate(${45 * i})"/>`).join('')}<circle r="3.8" fill="#d1a93a"/></g>
 <pattern id="petals" width="44" height="44" patternUnits="userSpaceOnUse"><g opacity=".55">${flower(11, 11, 8, paper)}${flower(33, 33, 6, paper)}</g></pattern>
 <pattern id="grass" width="28" height="24" patternUnits="userSpaceOnUse"><path d="M3 7l4 6 2-10m-2 10 6-7M16 16l4 6 2-10" fill="none" stroke="${green}" opacity=".45" stroke-width="1.5"/></pattern>
 <pattern id="dots" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="5" cy="5" r="1.4" fill="#918b73" opacity=".45"/></pattern></defs>
 <rect width="1080" height="1350" fill="${paper}"/><rect x="22" y="22" width="1036" height="1306" fill="none" stroke="${green}" stroke-width="3"/>
 <path d="M54 66H405M675 66H1026M54 207H1026M54 266H1026M54 1260H1026" stroke="${green}" stroke-width="2"/>
 ${flower(477, 65, 24, '#e3b7ae')}${flower(540, 65, 30, '#d1a93a')}${flower(603, 65, 24, '#b9c8d3')}
 ${text(540, 144, Math.min(62, 1550 / head.length), head, `${middle} dx="${[...head].map((c, i) => (c === '‑' || head[i - 1] === '‑' ? '-0.1em' : '0')).join(' ')}" font-family="Title,serif" fill="${green}"`)}
 ${text(540, 185, 26, `${count.toLocaleString('en-US')} ${count === 1 ? 'plant' : 'plants'} · ${bloomMonths ? `${bloomMonths} ${bloomMonths === 1 ? 'month' : 'months'} of bloom` : 'No recorded blooms'}`, middle)}
 ${[m.size, `Est. ${m.cost}`, `${work} upkeep`].map((v, i) => text([58, 590, 1022][i]!, 245, 23, v, `font-weight="650" text-anchor="${['start', 'middle', 'end'][i]}"`)).join('')}
 <g transform="translate(60 286)"><rect width="${w}" height="${h}" fill="#edead8"/><rect width="${w}" height="${h}" fill="url(#dots)"/>${drawing(m, w, h)}</g>
 ${text(side ? 585 : 66, start - 15, 23, 'PLANT LIST', 'letter-spacing="4" font-weight="700"')}${ledger}
 ${text(540, 1087, 20, note, middle)}
 ${text(540, 1140, 21, 'BLOOM CALENDAR', `${middle} letter-spacing="4" font-weight="700"`)}${strip}
 ${text(54, 1300, 19, 'Made with Four Seasons Total Gardening', 'font-weight="650"')}${text(1026, 1300, 19, 'four-seasons-total-gardening.pages.dev', 'text-anchor="end"')}
 </svg>`;
}
