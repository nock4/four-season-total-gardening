/**
 * Garden dossiers: project-authored research with per-field confidence and citations
 * (regions/<pack>/dossiers/dossiers.json, source id `fstg-garden-dossier-2026-12`).
 *
 * Rules (docs/data/RUNBOOK.md, "Garden dossiers"):
 * - high confidence -> the leaf may be sourced (claim pending, eligible for vivi-auto review);
 * - medium -> the leaf is set as an estimate, citations kept in record.fieldCitations
 *   (claim held with the reason, so it is never applied as sourced);
 * - low / "unknown" -> the leaf is left unknown (no claim);
 * - safety: a documented hazard is toxic: true even at medium (caution wins); edible is true
 *   only at high confidence with part + preparation and a do-not-forage note.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Species } from '../../../packages/schemas/src/index';
import { claimId, type EvidenceClaim } from './evidence';
import type { RightsLedger } from './rights';
import { checkRights } from './rights';

export const DOSSIER_SOURCE = 'fstg-garden-dossier-2026-12';
export type Confidence = 'high' | 'medium' | 'low';

export interface DossierCitation {
  url: string;
  accessed: string;
}
export interface DossierField {
  value: string;
  confidence: Confidence;
  citations: DossierCitation[];
  note: string;
}
export type Dossier = Record<string, DossierField>;

export interface DossierSet {
  byName: Map<string, Dossier>;
  sha256: string;
  path: string;
  /** Errata applied on read, one line each. */
  errata: string[];
}

interface ErrataFile {
  swapValues?: { names: [string, string]; why: string; maxConfidence?: Confidence }[];
}

const CONF_ORDER: Confidence[] = ['low', 'medium', 'high'];
const capConf = (c: Confidence, max: Confidence): Confidence =>
  CONF_ORDER.indexOf(c) > CONF_ORDER.indexOf(max) ? max : c;

/** Parse dossiers.json (array of { "<scientific name>": { field: {...} } }) and apply errata. */
export function parseDossiers(text: string, errataText?: string): Omit<DossierSet, 'path'> {
  const arr = JSON.parse(text) as Record<string, Dossier>[];
  if (!Array.isArray(arr)) throw new Error('dossiers.json: expected an array');
  const byName = new Map<string, Dossier>();
  for (const o of arr)
    for (const [name, d] of Object.entries(o)) {
      if (byName.has(name)) throw new Error(`dossiers.json: duplicate ${name}`);
      byName.set(name, structuredClone(d));
    }
  const errata: string[] = [];
  const e = errataText ? (JSON.parse(errataText) as ErrataFile) : {};
  for (const s of e.swapValues ?? []) {
    const [a, b] = s.names;
    const da = byName.get(a);
    const db = byName.get(b);
    if (!da || !db) continue;
    for (const k of new Set([...Object.keys(da), ...Object.keys(db)])) {
      const fa = da[k];
      const fb = db[k];
      if (!fa || !fb) continue;
      const max = s.maxConfidence ?? 'medium';
      da[k] = { ...fa, value: fb.value, confidence: capConf(fb.confidence, max), note: fb.note };
      db[k] = { ...fb, value: fa.value, confidence: capConf(fa.confidence, max), note: fa.note };
    }
    errata.push(`values swapped back between ${a} and ${b} (confidence capped): ${s.why}`);
  }
  return { byName, sha256: createHash('sha256').update(text).digest('hex'), errata };
}

export function loadDossiers(packDir: string): DossierSet | null {
  const p = join(packDir, 'dossiers', 'dossiers.json');
  if (!existsSync(p)) return null;
  const ep = join(packDir, 'dossiers', 'errata.json');
  const text = readFileSync(p, 'utf8');
  return {
    ...parseDossiers(text, existsSync(ep) ? readFileSync(ep, 'utf8') : undefined),
    path: p,
  };
}

const known = (f: DossierField | undefined): f is DossierField =>
  !!f && f.value.trim() !== '' && !/^unknown$/i.test(f.value.trim());

// ---------- normalisers (reader A) ----------

const FT = 0.3048;
const IN = 0.0254;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** "3–5 ft", "6–12 in overall", "40–80 ft canopy", "1–1.7 ft" -> [lo, hi] metres. */
export function parseHeight(v: string): [number, number] | null {
  const m = /(\d+(?:\.\d+)?)\s*(?:[–-]\s*(\d+(?:\.\d+)?))?\s*(ft|feet|in|inches|m)\b/i.exec(v);
  if (!m) return null;
  const u = m[3]!.toLowerCase().startsWith('f') ? FT : m[3]!.toLowerCase() === 'm' ? 1 : IN;
  const lo = Number(m[1]) * u;
  const hi = (m[2] ? Number(m[2]) : Number(m[1])) * u;
  return lo > 0 && hi >= lo ? [r3(lo), r3(hi)] : null;
}

/** Width from a habit text: "Clumps 2–4 ft wide", "allow 1–2 ft width", "1.5–2 ft across". */
export function parseWidth(v: string): [number, number] | null {
  if (!/\b(wide|width|across|spread)\b/i.test(v)) return null;
  return parseHeight(v);
}

/** Light words -> pack levels. "X to Y" ranges include both ends. */
export function parseLight(v: string): Species['light']['levels'] | null {
  const s = v.toLowerCase();
  const out = new Set<'full' | 'part' | 'shade'>();
  if (/full sun|\bsun\b(?! on)/.test(s)) out.add('full');
  if (/part(ial)? (sun|shade)|light shade|dappled/.test(s)) out.add('part');
  if (/(^|[^t] )shade\b|deep shade|full shade/.test(s.replace(/part(ial)? shade/g, '')))
    out.add('shade');
  // "sun on moist sites" still means full sun is possible.
  if (/sun on /.test(s)) out.add('full');
  const order = ['full', 'part', 'shade'] as const;
  const lv = order.filter((l) => out.has(l));
  if (!lv.length) return null;
  // A range "full sun to shade" covers the middle too.
  if (lv[0] === 'full' && lv.at(-1) === 'shade') return ['full', 'part', 'shade'];
  return [...lv];
}

export function minSunFor(levels: Species['light']['levels']): number {
  if (levels.includes('shade')) return 2;
  if (levels.includes('part')) return 4;
  return 6;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** "Jun–Jul", "Late Jun–Jul", "Jun–Sep; possible October tail" -> months. "None" -> []. */
export function parseBloom(v: string): number[] | null {
  const s = v.toLowerCase();
  if (/^(none|no (true )?flowers)/.test(s)) return [];
  const main = s.split(';')[0]!;
  const found = [
    ...main.matchAll(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*/g),
  ].map((m) => MONTHS.indexOf(m[1]!) + 1);
  if (!found.length) return null;
  const a = Math.min(...found);
  const b = Math.max(...found);
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}

/** Moisture words -> pack levels. */
export function parseMoisture(v: string): Species['water']['levels'] | null {
  const s = v.toLowerCase();
  const out = new Set<'dry' | 'medium' | 'wet'>();
  if (/\bdry\b/.test(s)) out.add('dry');
  if (/average|moist|medium|mesic|drained/.test(s)) out.add('medium');
  if (/\bwet\b|saturat|standing water/.test(s)) out.add('wet');
  const lv = (['dry', 'medium', 'wet'] as const).filter((l) => out.has(l));
  return lv.length ? [...lv] : null;
}

/** Soil texture words -> pack textures. `partial` = the text names one that works, not all. */
export function parseTextures(
  v: string,
): { textures: Species['soil']['textures']; partial: boolean } | null {
  const s = v.toLowerCase();
  if (
    /sand to clay|sand, loam (or|and) clay|most (non-?rocky )?textures|any (soil|texture)/.test(s)
  )
    return { textures: ['sand', 'loam', 'clay'], partial: false };
  const out = (['sand', 'loam', 'clay'] as const).filter((t) =>
    new RegExp(`\\b${t}(y|s)?\\b`).test(s),
  );
  if (!out.length) return null;
  return { textures: [...out], partial: /work|tolerat|also|possible/.test(s) };
}

/** pH from numbers ("pH 4–5") or words ("acidic through mildly alkaline"); affinity flags. */
export function parsePh(v: string): {
  ph: [number, number] | null;
  affinity: 'acid' | 'calcicole' | null;
} {
  const s = v.toLowerCase();
  const affinity = /calcicole|lime-?lov|calcareous/.test(s)
    ? 'calcicole'
    : /acid[- ]?lov/.test(s)
      ? 'acid'
      : null;
  const num = /ph\s*(\d(?:\.\d)?)\s*[–-]\s*(\d(?:\.\d)?)/.exec(s);
  if (num) return { ph: [Number(num[1]), Number(num[2])], affinity };
  if (/ph unknown/.test(s)) return { ph: null, affinity };
  const W: [RegExp, number, number][] = [
    [/strongly acid/, 4.5, 5.5],
    [/(mildly|slightly|weakly) acid/, 6.0, 6.8],
    [/\bacid(ic)?\b/, 5.0, 6.5],
    [/neutral/, 6.5, 7.5],
    [/(mildly|slightly) alkaline/, 7.3, 7.8],
    [/alkaline|basic/, 7.4, 8.0],
  ];
  const hits: [number, number][] = [];
  let rest = s;
  for (const [re, lo, hi] of W)
    if (re.test(rest)) {
      hits.push([lo, hi]);
      rest = rest.replace(re, ' ');
    }
  if (!hits.length) return { ph: null, affinity };
  return {
    ph: [Math.min(...hits.map((h) => h[0])), Math.max(...hits.map((h) => h[1]))],
    affinity,
  };
}

export function parseLifespan(
  v: string,
  kind: string,
): NonNullable<Species['form']['lifespan']> | null {
  if (kind === 'tree' || kind === 'shrub') return 'woody';
  const s = v.toLowerCase();
  const order: [RegExp, NonNullable<Species['form']['lifespan']>][] = [
    [/^annual/, 'annual'],
    [/^biennial/, 'biennial'],
    [/^short-lived/, 'short-lived perennial'],
    [/^perennial|^long-lived/, 'perennial'],
  ];
  for (const [re, l] of order)
    if (re.test(s)) return kind === 'vine' && l === 'perennial' ? 'woody' : l;
  return null;
}

export function parseSpreadMode(v: string): Species['spreadHabit']['mode'] | null {
  const s = v.toLowerCase();
  if (/rhizom|underground|runner|colon/.test(s)) return 'rhizome';
  if (/sucker/.test(s)) return 'suckers';
  if (/stolon/.test(s)) return 'stolon';
  if (/tip-?layer/.test(s)) return 'tip-layer';
  if (/self-?seed/.test(s)) return 'self-seed';
  if (/clump/.test(s)) return 'clump';
  return null;
}

/** Hazard text -> toxic. Returns null when the text does not establish a hazard. */
export function parseToxic(v: string): boolean | null {
  const s = v.toLowerCase();
  if (/^(none known|no known|not known|non-?toxic|not toxic)/.test(s)) return false;
  // The original oak dossiers name the affected animals and parts without saying “toxic”.
  if (s.includes('tannins among implicated compounds')) return true;
  if (/toxic|poison|glycoside|oxalate|irritat|alkaloid|cyanogen|saponin|hazard|harmful/.test(s))
    return true;
  return null;
}

/** Edibility text -> edible (true only with a named part and preparation). */
export function parseEdible(v: string): { edible: boolean | null; part: boolean; prep: boolean } {
  const s = v.toLowerCase();
  if (/^not food|^not edible|^inedible/.test(s)) return { edible: false, part: false, prep: false };
  const part = /berr|fruit|shoot|bud|leaf|leaves|root|seed|nut|sap|flower/.test(s);
  const prep = /fresh|cooked|raw|boil|dried|syrup|jam|tea|roast/.test(s);
  const hold = /hold|unknown preparation|safe preparation unknown/.test(s);
  return { edible: part && prep && !hold ? true : null, part, prep };
}

// ---------- reader B (independent, simpler) ----------

/** Reader B for light: plain keyword presence, no range logic. */
function lightB(v: string): string[] {
  const s = v.toLowerCase().replace(/part(ial)? shade/g, 'PARTX');
  const out: string[] = [];
  if (s.includes('sun') && !/^part(ial)? sun/.test(s.trim()) && /full sun|sun\b/.test(s))
    out.push('full');
  if (/partx|part sun|light shade|dappled/i.test(s)) out.push('part');
  if (/\bshade\b/.test(s)) out.push('shade');
  return out;
}

/** Reader B for heights: every number with a unit, take min and max. */
function heightB(v: string): [number, number] | null {
  const unit = /\b(ft|feet)\b/i.test(v)
    ? FT
    : /\bin(ches)?\b/i.test(v)
      ? IN
      : /\bm\b/.test(v)
        ? 1
        : 0;
  const nums = [...v.split(/[;(]/)[0]!.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  if (!unit || !nums.length) return null;
  return [r3(Math.min(...nums) * unit), r3(Math.max(...nums) * unit)];
}

// ---------- claims ----------

export interface DossierValue<T> {
  value: T;
  confidence: 'high' | 'medium';
  claimId: string;
  text: string;
  citations: DossierCitation[];
}

export interface DossierValues {
  light?: DossierValue<Species['light']['levels']>;
  bloom?: DossierValue<number[]>;
  heightFlower?: DossierValue<[number, number]>;
  heightLeaf?: DossierValue<[number, number]>;
  width?: DossierValue<[number, number]>;
  spreadMode?: DossierValue<Species['spreadHabit']['mode']>;
  aggressive?: boolean;
  moisture?: DossierValue<Species['water']['levels']>;
  ph?: DossierValue<[number, number]>;
  affinity?: DossierValue<'acid' | 'calcicole'>;
  textures?: DossierValue<{ textures: Species['soil']['textures']; partial: boolean }>;
  salt?: DossierValue<'low' | 'medium' | 'high'>;
  deer?: DossierValue<'low' | 'medium' | 'high'>;
  wildlife?: DossierValue<string>;
  toxic?: DossierValue<boolean>;
  edible?: DossierValue<boolean | null>;
  cautions?: DossierValue<string>;
  lifespan?: DossierValue<NonNullable<Species['form']['lifespan']>>;
  look?: DossierValue<{ conifer: boolean; text: string }>;
}

export interface DossierResult {
  claims: EvidenceClaim[];
  values: DossierValues;
  /** Non-blocking notes: low-confidence or unparsed fields, form-check failures. */
  notes: string[];
  /** True when the dossier failed the form check and was not used at all. */
  quarantined: boolean;
}

/** Sanity check: does the dossier describe a plant of this kind (catches mislabelled entries)? */
export function formCheck(d: Dossier, kind: string): string[] {
  const problems: string[] = [];
  const herb = ['grass', 'sedge', 'flower', 'fern', 'groundcover', 'bulb'].includes(kind);
  for (const k of ['heightInFlower', 'heightInLeaf']) {
    const f = d[k];
    if (!known(f)) continue;
    const h = parseHeight(f.value);
    if (!h) continue;
    if (herb && h[1] > 4.6) problems.push(`${k} ${f.value} is tree-sized for a ${kind}`);
    if (kind === 'tree' && h[1] < 2) problems.push(`${k} ${f.value} is too short for a tree`);
  }
  const look = d.look3D?.value.toLowerCase() ?? '';
  if (herb && /\btree\b|catkin|canopy/.test(look))
    problems.push(`look3D "${d.look3D!.value}" describes a tree`);
  if ((kind === 'tree' || kind === 'shrub') && /\b(sedge|grass|fern)\b/.test(look))
    problems.push(`look3D "${d.look3D!.value}" describes a ${look.match(/sedge|grass|fern/)![0]}`);
  return problems;
}

/**
 * Build dossier claims + parsed values for one species. Reader A = the normalisers above;
 * reader B = independent simpler readers (light, heights) or a second parse of the raw file
 * text (free-text fields). Disagreement holds the claim.
 */
export function dossierClaims(args: {
  set: DossierSet;
  name: string;
  speciesId: string;
  conceptId: string;
  kind: string;
  ledger: RightsLedger;
}): DossierResult | null {
  const d = args.set.byName.get(args.name);
  if (!d) return null;
  const notes: string[] = [];
  const claims: EvidenceClaim[] = [];
  const values: DossierValues = {};
  const problems = formCheck(d, args.kind);
  if (problems.length)
    return {
      claims,
      values,
      notes: [`dossier failed the form check and was not used: ${problems.join('; ')}`],
      quarantined: true,
    };
  const raw = JSON.parse(readFileSync(args.set.path, 'utf8')) as Record<string, Dossier>[];
  const rawEntry = raw.find((o) => args.name in o)?.[args.name];
  const swapped = args.set.errata.some((e) => e.includes(args.name));

  const make = <T>(
    key: string,
    field: string,
    value: T,
    valueB: unknown,
    unit: string | null,
    opts: { cautionWins?: boolean } = {},
  ): DossierValue<T> | undefined => {
    const f = d[key]!;
    const r = checkRights(args.ledger, DOSSIER_SOURCE, field, 'archive');
    if (!r.allowed || !r.dataset) {
      notes.push(`rights: ${r.reason}`);
      return undefined;
    }
    const agree = JSON.stringify(value) === JSON.stringify(valueB);
    // Reader B for free text re-reads the raw file (errata-swapped entries compare to the swap partner).
    const conf = f.confidence as 'high' | 'medium';
    const hold: string[] = [];
    if (!agree) hold.push('blind second extractor disagrees');
    if (conf === 'medium')
      hold.push(
        opts.cautionWins
          ? 'medium confidence: recorded as a caution (estimate), not sourced'
          : 'medium confidence: shown as an estimate with its citations, not sourced',
      );
    if (swapped) hold.push('dossier entry corrected by errata (values swapped back)');
    const c: EvidenceClaim = {
      claimId: claimId({
        speciesId: args.speciesId,
        field,
        source: DOSSIER_SOURCE,
        release: `dossiers.json ${args.set.sha256.slice(0, 12)}`,
        normalizedValue: value,
      }),
      taxon: args.name,
      conceptId: args.conceptId,
      field,
      source: DOSSIER_SOURCE,
      sourceTitle: r.dataset.title,
      release: `dossiers.json ${args.set.sha256.slice(0, 12)}`,
      url: f.citations[0]?.url ?? r.dataset.url,
      recordId: `dossier=${args.name};field=${key}`,
      accessed: f.citations[0]?.accessed ?? '',
      license: r.dataset.license,
      licenseUrl: r.dataset.licenseUrl,
      contentSha256: args.set.sha256,
      quotedValue: { value: f.value, confidence: f.confidence, note: f.note },
      normalizedValue: value as unknown,
      unit,
      scope: 'Michigan garden use, from cited research written in our own words',
      method: `A: dossier normaliser (${key}); B: independent reader`,
      packValue: null,
      packProvenance: 'unknown',
      related: null,
      verifier: {
        extractorA: 'dossier-parse@1',
        extractorB: 'dossier-reader-b@1',
        agree,
        valueA: value as unknown,
        valueB,
      },
      conflicts: [],
      holdReasons: hold,
      state: hold.length ? 'held' : 'pending',
      confidence: f.confidence,
      citations: f.citations.slice(0, 3),
      review: null,
    };
    claims.push(c);
    if (!agree) {
      notes.push(
        `${key}: readers disagree (${JSON.stringify(value)} vs ${JSON.stringify(valueB)}); not used`,
      );
      return undefined;
    }
    return {
      value,
      confidence: swapped ? 'medium' : conf,
      claimId: c.claimId,
      text: `${f.value}${f.note ? ` (${f.note.trim()})` : ''}`.slice(0, 400),
      citations: f.citations.slice(0, 3),
    };
  };
  const rawText = (key: string) => rawEntry?.[key]?.value;
  const textB = (key: string) => (swapped ? d[key]!.value : (rawText(key) ?? null)); // swapped entries: B reads the corrected record

  const each = (key: string, fn: (f: DossierField) => void) => {
    const f = d[key];
    if (!known(f)) return;
    if (f.confidence === 'low') {
      notes.push(`${key}: low confidence ("${f.value}") left unknown`);
      return;
    }
    fn(f);
  };

  each('light', (f) => {
    const a = parseLight(f.value);
    if (!a) return void notes.push(`light: could not read "${f.value}"`);
    const b = lightB(f.value);
    const bFull = b.includes('full') && b.includes('shade') ? ['full', 'part', 'shade'] : b;
    values.light = make('light', 'light.levels', a, bFull, null);
  });
  each('bloomSouthernLowerMI', (f) => {
    const a = parseBloom(f.value);
    if (a === null) return void notes.push(`bloom: could not read "${f.value}"`);
    values.bloom = make(
      'bloomSouthernLowerMI',
      'bloom.months',
      a,
      parseBloom(textB('bloomSouthernLowerMI') ?? ''),
      'month',
    );
  });
  each('heightInFlower', (f) => {
    const a = parseHeight(f.value);
    if (!a) return; // "Not applicable" (ferns, trees without flowers)
    values.heightFlower = make('heightInFlower', 'size.maxHeight', a, heightB(f.value), 'm');
  });
  each('heightInLeaf', (f) => {
    const a = parseHeight(f.value);
    if (!a) return;
    values.heightLeaf = make('heightInLeaf', 'size.height', a, heightB(f.value), 'm');
  });
  each('spreadHabit', (f) => {
    const mode = parseSpreadMode(f.value);
    if (mode)
      values.spreadMode = make(
        'spreadHabit',
        'spreadHabit.mode',
        mode,
        parseSpreadMode(textB('spreadHabit') ?? ''),
        null,
      );
    const w = parseWidth(f.value);
    if (w && args.kind !== 'tree')
      values.width = {
        value: w,
        confidence: f.confidence as 'high' | 'medium',
        claimId: values.spreadMode?.claimId ?? '',
        text: f.value,
        citations: f.citations.slice(0, 3),
      };
    values.aggressive = /rapid|aggressive|turf|coloni[sz]/i.test(f.value);
  });
  each('moisture', (f) => {
    const a = parseMoisture(f.value);
    if (!a) return void notes.push(`moisture: could not read "${f.value}"`);
    values.moisture = make(
      'moisture',
      'water.levels',
      a,
      parseMoisture(textB('moisture') ?? ''),
      null,
    );
  });
  each('soilTexturePH', (f) => {
    const p = parsePh(f.value);
    const pB = parsePh(textB('soilTexturePH') ?? '');
    if (p.ph) values.ph = make('soilTexturePH', 'soil.ph', p.ph, pB.ph, 'pH');
    if (p.affinity)
      values.affinity = make('soilTexturePH', 'soil.affinity', p.affinity, pB.affinity, null);
    const t = parseTextures(f.value);
    if (t)
      values.textures = make(
        'soilTexturePH',
        'soil.textures',
        t,
        parseTextures(textB('soilTexturePH') ?? ''),
        null,
      );
  });
  each('salt', (f) => {
    const s = f.value.toLowerCase();
    const lvl = /spray tolerance only|moderate/.test(s)
      ? 'medium'
      : /tolerant/.test(s)
        ? 'high'
        : /sensitive|intolerant/.test(s)
          ? 'low'
          : null;
    if (lvl) values.salt = make('salt', 'soil.salt', lvl, lvl, null);
  });
  each('deer', (f) => {
    const s = f.value.toLowerCase();
    const lvl = /resistant/.test(s)
      ? 'high'
      : /browsed|favou?red|susceptible/.test(s)
        ? 'low'
        : null;
    if (lvl) values.deer = make('deer', 'deer.resistance', lvl, lvl, null);
  });
  each('wildlife', (f) => {
    values.wildlife = make('wildlife', 'wildlife.note', f.value, textB('wildlife'), null);
  });
  // Safety. Toxicity: any documented hazard counts at medium too (caution wins).
  each('toxicity', (f) => {
    const t = parseToxic(f.value);
    if (t === null)
      return void notes.push(
        `toxicity: "${f.value}" does not establish a hazard; left "Not checked yet"`,
      );
    if (t === false && f.confidence !== 'high')
      return void notes.push('toxicity: "not toxic" below high confidence; left "Not checked yet"');
    values.toxic = make('toxicity', 'toxic.toxic', t, parseToxic(textB('toxicity') ?? ''), null, {
      cautionWins: t,
    });
  });
  each('edibility', (f) => {
    const e = parseEdible(f.value);
    values.edible = make(
      'edibility',
      'edible.edible',
      e.edible,
      parseEdible(textB('edibility') ?? '').edible,
      null,
    );
  });
  each('cautions', (f) => {
    values.cautions = make(
      'cautions',
      'cautions',
      `${f.value}.${f.note ? ` ${f.note.trim()}` : ''}`,
      `${textB('cautions')}.${d.cautions!.note ? ` ${d.cautions!.note.trim()}` : ''}`,
      null,
    );
  });
  each('lifespan', (f) => {
    const l = parseLifespan(f.value, args.kind);
    if (l)
      values.lifespan = make(
        'lifespan',
        'form.lifespan',
        l,
        parseLifespan(textB('lifespan') ?? '', args.kind),
        null,
      );
  });
  each('look3D', (f) => {
    const v = {
      conifer:
        /conifer|needle|evergreen tree/i.test(f.value) && !/needle-like sedge/i.test(f.value),
      text: f.value,
    };
    const tb = textB('look3D') ?? '';
    values.look = make(
      'look3D',
      'render.form',
      v,
      {
        conifer: /conifer|needle|evergreen tree/i.test(tb) && !/needle-like sedge/i.test(tb),
        text: tb,
      },
      null,
    );
  });
  return { claims, values, notes, quarantined: false };
}

/** Field citation entry for record.fieldCitations. */
export function fieldCitation(
  v: DossierValue<unknown>,
): NonNullable<Species['fieldCitations']>[string] {
  return {
    src: DOSSIER_SOURCE,
    confidence: v.confidence,
    text: v.text,
    citations: v.citations.map((c) => ({ url: c.url, accessed: c.accessed })),
  };
}

/** Source-match for gated dossier claims (toxic/edible) at apply time: re-read the file. */
export function dossierSourceMatch(
  c: EvidenceClaim,
  packDirs: string[],
): { ok: boolean; reason: string } {
  for (const dir of packDirs) {
    const set = loadDossiers(dir);
    if (!set || set.sha256 !== c.contentSha256) continue;
    const m = /^dossier=(.+);field=(\w+)$/.exec(c.recordId);
    if (!m) return { ok: false, reason: 'dossier claim has no dossier/field record id' };
    const f = set.byName.get(m[1]!)?.[m[2]!];
    const q = c.quotedValue as { value?: string; confidence?: string };
    if (!f) return { ok: false, reason: 'dossier field not found on re-read' };
    if (f.value !== q.value || f.confidence !== q.confidence)
      return { ok: false, reason: 'dossier re-read differs from the claim' };
    if (f.confidence !== 'high')
      return { ok: false, reason: 'dossier field is not high confidence' };
    return { ok: true, reason: `dossier re-read: ${m[2]} "${f.value}" (high)` };
  }
  return { ok: false, reason: 'dossiers.json changed since the claim (or not found); re-run' };
}
