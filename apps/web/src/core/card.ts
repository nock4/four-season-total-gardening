/** Plain-English wording for the plant info card (kept pure so it can be unit tested). */
import type { Species } from '@fstg/schemas';

/** Human-readable names for source slugs. Unknown slugs are de-slugged, never shown raw. */
export const SRC_NAME: Record<string, string> = {
  'fstg-kit': 'FSTG plant list',
  user: 'you entered',
  'michigan-flora': 'Michigan Flora',
  powo: 'Plants of the World Online',
  wcvp: 'World Checklist of Vascular Plants',
  'usda-plants': 'USDA PLANTS',
  'usda-plants-characteristics': 'USDA PLANTS',
  'gbif-vouchers': 'GBIF herbarium records',
  'natureserve-explorer': 'NatureServe Explorer',
  'usace-nwpl-2022': 'US wetland plant list (2022)',
  'usfs-silvics': 'USFS Silvics of North America',
  'fstg-garden-dossier-2026-12': 'Garden research notes',
};

export function sourceName(slug: string): string {
  const known = SRC_NAME[slug];
  if (known) return known;
  const words = slug
    .replace(/-\d{4}(-\d{2})?$/, '')
    .split(/[-_]+/)
    .filter(Boolean);
  const upper = new Set(['usda', 'usfs', 'gbif', 'usace', 'fstg', 'wcvp', 'powo', 'ipni']);
  const s = words.map((w) => (upper.has(w) ? w.toUpperCase() : w)).join(' ');
  return s ? s[0]!.toUpperCase() + s.slice(1) : slug;
}

/** Kinds that are not grown for a separate, taller flowering stem. */
const NO_FLOWER_HEIGHT = new Set(['tree', 'fern', 'vine', 'grass', 'sedge', 'rush']);

/** True for needle evergreens (conifers): evergreen trees/shrubs that do not bloom. */
export function isConifer(s: Species): boolean {
  return (s.form.kind === 'tree' || s.form.kind === 'shrub') && s.form.evergreen;
}

/**
 * The bit after "X tall": "(Y in flower)" only for plants with a taller flowering stem;
 * "up to Y" for others that can grow taller; "" when equal.
 */
export function tallerText(s: Species, fmt: (m: number) => string): string {
  if (s.size.maxHeight <= s.size.height + 0.01) return '';
  const flowers = s.bloom.months.length > 0 && !NO_FLOWER_HEIGHT.has(s.form.kind) && !isConifer(s);
  return flowers ? ` (${fmt(s.size.maxHeight)} in flower)` : `, up to ${fmt(s.size.maxHeight)}`;
}

/** Year-3 line. Null when it adds nothing. */
export function yearThreeText(s: Species, fmt: (m: number) => string): string | null {
  const note = s.size.yr3Note ?? '';
  if (/planting size/i.test(note))
    return `Year 3: not known yet (planted at about ${fmt(s.size.heightYr3)})`;
  if (
    Math.abs(s.size.heightYr3 - s.size.height) <= 0.01 &&
    Math.abs(s.size.spreadYr3 - s.size.spread) <= 0.01
  )
    return null;
  return `Year 3: about ${fmt(s.size.heightYr3)} tall, ${fmt(s.size.spreadYr3)} wide`;
}

export const LIFESPAN_LABEL: Record<string, string> = {
  annual: 'annual (one year)',
  biennial: 'biennial (two years, then reseeds)',
  'short-lived perennial': 'short-lived perennial (a few years)',
  'short-lived-perennial': 'short-lived perennial (a few years)',
  perennial: 'perennial (comes back every year)',
  woody: 'woody (lives many years)',
};
export function lifespanText(s: Species): string {
  const l = s.form.lifespan;
  if (!l) return 'Not checked yet';
  return LIFESPAN_LABEL[l] ?? l;
}

/** Extra light wording from the published shade tolerance. */
export function shadeText(s: Species): string {
  const t = s.light.shadeTolerance;
  if (!t) return '';
  if (t === 'high')
    return s.light.levels.includes('shade')
      ? 'Shade tolerance high'
      : 'Shade tolerance high: copes with shade, flowers less';
  if (t === 'medium') return 'Shade tolerance medium: takes some shade';
  return 'Shade tolerance low: needs sun';
}

/** Leaf paths in `estimated` inside a group whose own src is a real source. */
export function partlyEstimated(s: Species, group: string): boolean {
  const g = (s as unknown as Record<string, { src?: string } | undefined>)[group];
  if (!g || g.src === 'estimate') return false;
  return s.estimated.some((p) => p.startsWith(`${group}.`));
}

export function spreadText(s: Species): string {
  const { mode, aggressiveness: a } = s.spreadHabit;
  if (mode === 'tip-layer')
    return a === 'high' ? 'Spreads quickly: roots from cane tips' : 'Roots from cane tips';
  if (mode === 'clump') return a === 'high' ? 'Spreads quickly from the clump' : 'Stays in a clump';
  const how: Record<string, string> = {
    rhizome: 'by rhizomes (underground stems)',
    'self-seed': 'by seed',
    suckers: 'by suckers',
    stolon: 'by runners',
  };
  const speed = a === 'high' ? 'Spreads quickly' : a === 'medium' ? 'Spreads' : 'Spreads slowly';
  return `${speed} ${how[mode] ?? mode}`;
}

const PENINSULA: [keyof NonNullable<Species['distribution']>['peninsulas'], string][] = [
  ['up', 'Upper Peninsula'],
  ['northernLP', 'Northern Lower Peninsula'],
  ['southernLP', 'Southern Lower Peninsula'],
];
export function distributionText(s: Species): { text: string; chips: string[] } | null {
  const d = s.distribution;
  if (!d) return null;
  const n = d.counties.length;
  const chips = PENINSULA.filter(([k]) => d.peninsulas[k] === true).map(([, label]) => label);
  const text =
    n > 0
      ? `Documented in ${n} ${n === 1 ? 'county' : 'counties'}`
      : 'No county records in the herbaria we can reuse yet';
  return { text, chips };
}

export function availabilityText(s: Species): string | null {
  const a = s.availability;
  if (!a || a.nursery === 'unknown') return null;
  const text: Record<string, string> = {
    listed: 'On a Michigan native nursery list',
    common: 'Commonly sold by Michigan native nurseries',
    limited: 'Sold by a few Michigan native nurseries',
    'not-found': 'Not on the Michigan nursery lists we checked',
  };
  return text[a.nursery] ?? null;
}

/** First http(s) link inside a note, for "see the list" links. */
export function firstUrl(note: string | undefined): string | null {
  const m = (note ?? '').match(/https?:\/\/[^\s)]+/);
  return m ? m[0] : null;
}

/** Vine shown as a placeholder (no climbing preset yet). */
export function isVinePlaceholder(s: Species): boolean {
  return /^no vine preset yet/i.test(s.render.proxyNote ?? '');
}

export function vinePlaceholderNote(s: Species, climbing3d: boolean): string | null {
  if (s.form.kind !== 'vine') return null;
  if (climbing3d && isVinePlaceholder(s))
    return '3D: with the WeedsJS trial on, a fence gets the trial vine model; walls get a simple leafy vine.';
  if (isVinePlaceholder(s))
    return '3D: drawn as a simple leafy vine climbing the nearest fence or house wall (within about 2 m). With nothing to climb, it sprawls on the ground.';
  return null;
}

/** Synonyms shown inline, the rest collapsed into "+N other names". */
export function synonymSummary(syn: string[], show = 2): { shown: string[]; more: number } {
  return { shown: syn.slice(0, show), more: Math.max(0, syn.length - show) };
}

/** Cautions sorted toxicity first. */
export function sortedCautions(s: Species): NonNullable<Species['cautions']> {
  const order = ['toxicity', 'look-alike', 'spread', 'dioecious', 'other'];
  return [...(s.cautions ?? [])].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}

/** Readable text colour (dark or white) on a hex background. */
export function textOn(hex: string): string {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? [...h].map((c) => c + c).join('') : h.slice(0, 6), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return lum > 0.6 ? '#2b2a26' : '#ffffff';
}

export const AFFINITY: Record<string, string> = {
  acid: 'acid-lover',
  calcicole: 'lime-lover (calcicole)',
};

/** Short licence names for photo credit lines. */
const PHOTO_LICENSE_SHORT: Record<string, string> = {
  'CC0-1.0': 'CC0',
  'CC-BY-4.0': 'CC BY 4.0',
  'CC-BY-3.0': 'CC BY 3.0',
  'CC-BY-2.0': 'CC BY 2.0',
  'US-PD-federal': 'public domain',
  PD: 'public domain',
};

/** "Photo: <author>, <licence short> via <source>" under a plant photo. */
export function photoCreditText(p: { author: string; license: string; source: string }): string {
  return `Photo: ${p.author}, ${PHOTO_LICENSE_SHORT[p.license] ?? p.license} via ${p.source}`;
}

/** Alt text for a plant photo: "<common name> (<latin>)". */
export function photoAltText(s: Pick<Species, 'commonName' | 'scientificName'>): string {
  return `${s.commonName} (${s.scientificName})`;
}

/** URL of a pack photo file (served next to the app, see vite.config.ts packPhotos). */
export function photoUrl(file: string): string {
  return `./photos/${file}`;
}

/**
 * The plant's form in plain words, from its kind, lifespan and habit fields ("Perennial
 * wildflower", "Clump-forming grass", "Evergreen shrub"); never the design-role shorthand
 * the generator uses ("pollinators", "fall blue").
 */
export function formText(s: Pick<Species, 'form'>): string {
  const f = s.form;
  const life =
    f.lifespan === 'annual'
      ? 'Annual'
      : f.lifespan === 'biennial'
        ? 'Biennial'
        : f.lifespan === 'short-lived perennial'
          ? 'Short-lived perennial'
          : 'Perennial';
  const ev = f.evergreen ? 'Evergreen ' : '';
  const habit = (f.habit ?? '').toLowerCase();
  switch (f.kind) {
    case 'flower':
      return `${life} wildflower`;
    case 'groundcover':
      return `${ev ? 'Evergreen' : life} groundcover`;
    case 'grass':
      return habit === 'fountain'
        ? 'Arching clump grass'
        : habit === 'upright'
          ? 'Upright clump grass'
          : 'Clump-forming grass';
    case 'sedge':
      return habit === 'carpet' ? 'Spreading sedge' : 'Sedge';
    case 'fern':
      return `${ev}${ev ? 'fern' : 'Fern'}`;
    case 'bulb':
      return 'Spring bulb';
    case 'vine':
      return `${ev}${ev ? 'climbing vine' : 'Climbing vine'}`;
    case 'berry':
      return 'Fruiting canes';
    case 'shrub':
      return `${ev}${ev ? 'shrub' : 'Shrub'}`;
    case 'tree': {
      const small = /small|multi-stem/.test(`${habit} ${f.role}`);
      const base = small ? 'small tree' : 'tree';
      return ev ? `Evergreen ${base}` : base.charAt(0).toUpperCase() + base.slice(1);
    }
    default:
      return f.kind;
  }
}
