/**
 * Photo candidates for one species from iNaturalist (research-grade observations, CC0 /
 * CC BY photos, Michigan first, then the Great Lakes states, then anywhere) and, as a
 * fallback, Wikimedia Commons (files in the species category under CC0 / CC BY / PD).
 * Every request goes through the polite client, so responses are snapshot-cached in
 * ~/.cache/fstg-data and replayable offline.
 */
import type { PoliteClient } from '../http';
import { normalizeImageLicense, type ImageLicense } from './licence';

export interface PhotoCandidate {
  /** Stable key used by overrides, e.g. "inat-photo:123" or "commons:File:X.jpg". */
  key: string;
  obsKey?: string;
  dataset: 'inaturalist-photos' | 'wikimedia-commons-photos';
  source: 'iNaturalist' | 'Wikimedia Commons';
  imageUrl: string;
  sourceUrl: string;
  author: string;
  credit: string;
  license: ImageLicense;
  observer?: string;
  width: number;
  height: number;
  /** What the observation was annotated with (flowering, fruiting) or "" */
  phenology: string;
  /** Michigan, Great Lakes, anywhere */
  where: string;
}

export interface SpeciesQuery {
  id: string;
  scientificName: string;
  synonyms: string[];
  /** Try flowering observations first. */
  flowering: boolean;
  /** Woody plant with showy fruit: try a fruiting observation for the second photo. */
  fruiting: boolean;
  /**
   * iNaturalist taxon names to use INSTEAD of the scientific name, where iNaturalist's
   * concept differs from the pack's (e.g. Michigan Flora's gray dogwood Cornus foemina is
   * iNaturalist's Cornus racemosa; its C. foemina is the southern stiff dogwood).
   * From tools/data/photo-overrides.json `inatTaxa`.
   */
  inatTaxa?: string[];
}

const INAT = 'https://api.inaturalist.org/v1';
const MICHIGAN = '29';
/** Michigan, Ohio, Indiana, Illinois, Wisconsin, Minnesota, Ontario. */
const GREAT_LAKES = '29,31,20,35,32,38,6883';
/** iNaturalist annotation "Flowers and Fruits" (term 12): 13 flowering, 14 fruiting. */
const FLOWERING = { term_id: '12', term_value_id: '13' };
const FRUITING = { term_id: '12', term_value_id: '14' };

const MONTH_MS = 30 * 24 * 3600 * 1000;

function qs(params: Record<string, string>): string {
  return new URLSearchParams(params).toString();
}

interface InatTaxon {
  id: number;
  name: string;
  rank: string;
  is_active: boolean;
}

export async function inatTaxonId(
  client: PoliteClient,
  q: SpeciesQuery,
): Promise<{ id: number; name: string } | null> {
  for (const name of [q.scientificName, ...q.synonyms]) {
    const url = `${INAT}/taxa?${qs({ q: name, is_active: 'true', per_page: '20' })}`;
    const { body } = await client.get(url, `inat-taxa-${name}`, { maxAgeMs: 6 * MONTH_MS });
    const res = JSON.parse(body.toString('utf8')) as { results?: InatTaxon[] };
    const hit = (res.results ?? []).find(
      (t) =>
        t.name.toLowerCase() === name.toLowerCase() &&
        ['species', 'variety', 'subspecies', 'hybrid'].includes(t.rank),
    );
    if (hit) return { id: hit.id, name: hit.name };
  }
  return null;
}

interface InatPhoto {
  id: number;
  license_code: string | null;
  attribution: string;
  url: string;
  original_dimensions?: { width: number; height: number } | null;
}
interface InatObs {
  id: number;
  taxon?: { name: string };
  user?: { login: string; name?: string | null };
  photos?: InatPhoto[];
  captive?: boolean;
}

/** "(c) Jane Doe, some rights reserved (CC BY)" -> "Jane Doe" */
export function authorFromAttribution(attr: string, fallback: string): string {
  const m = attr.match(/^\(c\)\s*(.+?),\s*(some|no) rights reserved/i);
  if (m) return m[1]!.trim();
  const n = attr.match(/^(.+?),\s*no known copyright/i);
  if (n) return n[1]!.trim();
  return fallback;
}

/** Shape checks a usable photo must pass (size and aspect). */
export function usableSize(w: number, h: number): boolean {
  if (!w || !h) return false;
  const r = w / h;
  return Math.min(w, h) >= 480 && r >= 0.55 && r <= 2.1;
}

function inatCandidates(
  results: InatObs[],
  accepted: string[],
  phenology: string,
  where: string,
): PhotoCandidate[] {
  const out: PhotoCandidate[] = [];
  for (const o of results) {
    const tn = o.taxon?.name ?? '';
    if (!accepted.some((a) => tn === a || tn.startsWith(`${a} `))) continue;
    if (o.captive) continue;
    // the observer's lead photo is usually the clearest view of the plant
    const p = (o.photos ?? [])[0];
    if (!p) continue;
    const license = normalizeImageLicense(p.license_code);
    if (!license) continue;
    const dim = p.original_dimensions;
    if (!dim || !usableSize(dim.width, dim.height)) continue;
    const observer = o.user?.login ?? 'unknown';
    const author = authorFromAttribution(p.attribution, o.user?.name || observer);
    const scale = Math.min(1, 1024 / Math.max(dim.width, dim.height));
    out.push({
      key: `inat-photo:${p.id}`,
      obsKey: `inat-obs:${o.id}`,
      dataset: 'inaturalist-photos',
      source: 'iNaturalist',
      imageUrl: p.url.replace(/\/square\./, '/large.'),
      sourceUrl: `https://www.inaturalist.org/observations/${o.id}`,
      author,
      credit: p.attribution,
      license,
      observer,
      width: Math.round(dim.width * scale),
      height: Math.round(dim.height * scale),
      phenology,
      where,
    });
  }
  return out;
}

async function inatObs(
  client: PoliteClient,
  taxonIds: number[],
  extra: Record<string, string>,
  tag: string,
): Promise<InatObs[]> {
  const taxonId = taxonIds.join(',');
  const params = {
    taxon_id: taxonId,
    quality_grade: 'research',
    photo_license: 'cc0,cc-by',
    photos: 'true',
    captive: 'false',
    order_by: 'votes',
    per_page: '30',
    ...extra,
  };
  const url = `${INAT}/observations?${qs(params)}`;
  const { body } = await client.get(url, `inat-obs-${taxonId}-${tag}`, { maxAgeMs: MONTH_MS });
  return (JSON.parse(body.toString('utf8')) as { results?: InatObs[] }).results ?? [];
}

/**
 * Ordered iNaturalist candidates: the best-voted Michigan observations in the plant's
 * showy stage first, widening to the Great Lakes and then anywhere until there are
 * enough to choose from.
 */
export async function inatPhotoCandidates(
  client: PoliteClient,
  q: SpeciesQuery,
  want = 6,
): Promise<{ primary: PhotoCandidate[]; fruit: PhotoCandidate[]; taxon: string | null }> {
  const ids: number[] = [];
  const names: string[] = [];
  if (q.inatTaxa?.length) {
    for (const name of q.inatTaxa) {
      const t = await inatTaxonId(client, { ...q, scientificName: name, synonyms: [] });
      if (!t) throw new Error(`${q.id}: iNaturalist taxon ${name} not found`);
      ids.push(t.id);
      names.push(t.name);
    }
  } else {
    const t = await inatTaxonId(client, q);
    if (t) {
      ids.push(t.id);
      names.push(t.name);
    }
  }
  if (!ids.length) return { primary: [], fruit: [], taxon: null };
  const taxon = { name: names.join(' + ') };
  const tiers: [Record<string, string>, string, string, string][] = [];
  if (q.flowering) {
    tiers.push([{ place_id: MICHIGAN, ...FLOWERING }, 'mi-flower', 'flowering', 'Michigan']);
    tiers.push([{ place_id: GREAT_LAKES, ...FLOWERING }, 'gl-flower', 'flowering', 'Great Lakes']);
  }
  tiers.push([{ place_id: MICHIGAN }, 'mi', '', 'Michigan']);
  tiers.push([{ place_id: GREAT_LAKES }, 'gl', '', 'Great Lakes']);
  if (q.flowering) tiers.push([{ ...FLOWERING }, 'any-flower', 'flowering', 'anywhere']);
  tiers.push([{}, 'any', '', 'anywhere']);
  const primary: PhotoCandidate[] = [];
  const seen = new Set<string>();
  for (const [extra, tag, phen, where] of tiers) {
    const res = await inatObs(client, ids, extra, tag);
    for (const c of inatCandidates(res, names, phen, where)) {
      if (seen.has(c.key)) continue;
      seen.add(c.key);
      primary.push(c);
    }
    if (primary.length >= want) break;
  }
  let fruit: PhotoCandidate[] = [];
  if (q.fruiting) {
    const res = await inatObs(client, ids, { place_id: GREAT_LAKES, ...FRUITING }, 'gl-fruit');
    fruit = inatCandidates(res, names, 'fruiting', 'Great Lakes').filter((c) => !seen.has(c.key));
  }
  return { primary, fruit, taxon: taxon.name };
}

const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const BAD_TITLE =
  /herbar|specimen|sheet|map|distribution|range|illustrat|drawing|plate|botanical|scan|seed[s ]|\.svg$|\.tiff?$|\.pdf$|\.gif$/i;

interface CommonsPage {
  title: string;
  imageinfo?: {
    url: string;
    thumburl?: string;
    width: number;
    height: number;
    descriptionurl: string;
    mime: string;
    extmetadata?: Record<string, { value: string } | undefined>;
  }[];
}

export function stripHtml(s: string): string {
  return s
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Files in "Category:<scientific name>" on Wikimedia Commons with an allowed licence. */
export async function commonsCandidates(
  client: PoliteClient,
  q: SpeciesQuery,
): Promise<PhotoCandidate[]> {
  const params = {
    action: 'query',
    format: 'json',
    generator: 'categorymembers',
    gcmtitle: `Category:${q.scientificName}`,
    gcmtype: 'file',
    gcmlimit: '40',
    prop: 'imageinfo',
    iiprop: 'url|size|mime|extmetadata',
    iiurlwidth: '1024',
    iiextmetadatafilter: 'LicenseShortName|Artist|AttributionRequired',
  };
  const url = `${COMMONS}?${qs(params)}`;
  const { body } = await client.get(url, `commons-cat-${q.scientificName}`, {
    maxAgeMs: 6 * MONTH_MS,
  });
  const pages = Object.values(
    (JSON.parse(body.toString('utf8')) as { query?: { pages?: Record<string, CommonsPage> } }).query
      ?.pages ?? {},
  );
  const out: PhotoCandidate[] = [];
  for (const p of pages.sort((a, b) => a.title.localeCompare(b.title))) {
    const ii = p.imageinfo?.[0];
    if (!ii || !/^image\/(jpeg|png|webp)$/.test(ii.mime) || BAD_TITLE.test(p.title)) continue;
    if (!usableSize(ii.width, ii.height)) continue;
    const short = ii.extmetadata?.LicenseShortName?.value ?? '';
    const license = normalizeImageLicense(short);
    if (!license) continue;
    const author = stripHtml(ii.extmetadata?.Artist?.value ?? '') || 'Unknown author';
    const scale = Math.min(1, 1024 / Math.max(ii.width, ii.height));
    out.push({
      key: `commons:${p.title}`,
      dataset: 'wikimedia-commons-photos',
      source: 'Wikimedia Commons',
      imageUrl: ii.thumburl ?? ii.url,
      sourceUrl: ii.descriptionurl,
      author,
      credit: `${author}, ${short}, via Wikimedia Commons`,
      license,
      width: Math.round(ii.width * scale),
      height: Math.round(ii.height * scale),
      phenology: '',
      where: 'anywhere',
    });
  }
  return out;
}
