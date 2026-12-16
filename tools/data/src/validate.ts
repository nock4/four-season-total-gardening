import type { EvidenceSidecar } from './evidence';
import { LOOP_WRITABLE_STATES } from './evidence';
import { checkRights, type RightsLedger } from './rights';

export interface ValidationIssue {
  file: string;
  problem: string;
}

/** Decimal-degree pairs that fall in or near Michigan (lat 41-49, lon -91 to -82). */
const COORD_PAIR = /(-?\d{1,3}\.\d{3,})\s*[, ]\s*(-?\d{1,3}\.\d{3,})/g;
const COORD_KEYS =
  /"(lat|latitude|lon|lng|longitude|decimalLatitude|decimalLongitude|coordinates|geometry|wkt)"\s*:/i;

export function findSensitiveCoordinates(text: string): string[] {
  const hits: string[] = [];
  if (COORD_KEYS.test(text)) hits.push('coordinate-like key');
  for (const m of text.matchAll(COORD_PAIR)) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const inMi = (lat: number, lon: number) => lat > 41 && lat < 49 && lon > -91 && lon < -82;
    if (inMi(a, b) || inMi(b, a)) hits.push(`coordinate pair ${m[0]}`);
  }
  return hits;
}

/**
 * Validate sidecars + credits: allowed states only, review records only with a
 * named human, every claim's dataset rights-cleared and credited, ids unique,
 * no coordinates. Returns issues (empty = pass).
 */
export function validateEvidence(
  ledger: RightsLedger,
  sidecars: { file: string; text: string; data: EvidenceSidecar }[],
  credits: { datasets: { id: string; credit: string | null; license: string | null }[] } | null,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const credited = new Set(
    (credits?.datasets ?? []).filter((d) => d.credit && d.license).map((d) => d.id),
  );
  for (const { file, text, data } of sidecars) {
    if (data.schema !== 'fstg.evidence') issues.push({ file, problem: 'wrong schema tag' });
    for (const hit of findSensitiveCoordinates(text))
      issues.push({ file, problem: `sensitive coordinates: ${hit}` });
    const ids = new Set<string>();
    for (const c of data.claims) {
      if (ids.has(c.claimId)) issues.push({ file, problem: `duplicate claim ${c.claimId}` });
      ids.add(c.claimId);
      if (c.state === 'reviewed' || c.state === 'rejected') {
        if (!c.review || !c.review.reviewer.trim() || Number.isNaN(Date.parse(c.review.at))) {
          issues.push({
            file,
            problem: `claim ${c.claimId} is ${c.state} without a named reviewer and timestamp`,
          });
        } else if (Boolean(c.review.auto) !== /^vivi-auto\b/.test(c.review.reviewer)) {
          issues.push({
            file,
            problem: `claim ${c.claimId}: automatic reviews must name vivi-auto and set auto=true (and only those)`,
          });
        }
      } else if (!LOOP_WRITABLE_STATES.includes(c.state)) {
        issues.push({ file, problem: `claim ${c.claimId} has unknown state ${String(c.state)}` });
      }
      if (c.state === 'pending' && (!c.verifier.agree || c.conflicts.length > 0)) {
        issues.push({
          file,
          problem: `claim ${c.claimId} is pending despite disagreement or conflict`,
        });
      }
      const r = checkRights(ledger, c.source, c.field);
      if (!r.allowed)
        issues.push({ file, problem: `claim ${c.claimId} fails rights: ${r.reason}` });
      if (!credited.has(c.source))
        issues.push({
          file,
          problem: `claim ${c.claimId} source ${c.source} missing from credits`,
        });
      for (const k of [
        'url',
        'recordId',
        'accessed',
        'license',
        'licenseUrl',
        'contentSha256',
      ] as const) {
        if (!c[k]) issues.push({ file, problem: `claim ${c.claimId} missing ${k}` });
      }
    }
  }
  return issues;
}

/** Minimal record shape the safety check reads (works on pack records and proposals). */
interface SafetyRecord {
  id: string;
  toxic: { toxic: boolean | null; note?: string; src: string };
  edible: { edible: boolean | null; note?: string; src: string };
  fieldCitations?: Record<string, { confidence: string; src: string }>;
}

/**
 * Safety rule: a record may say "not toxic" (toxic: false) only with a high-confidence
 * cited source, and "edible" only with a high-confidence source plus the part, the
 * preparation and a do-not-forage warning. Unknown is null ("Not checked yet"), never a
 * reassuring default. `newRecords` also checks edible (existing pack edibles are listed
 * on the recheck list instead).
 */
export function validateSafety(
  records: SafetyRecord[],
  opts: { checkEdible?: boolean } = {},
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const high = (r: SafetyRecord, leaf: string, group: { src: string }) => {
    const c = r.fieldCitations?.[leaf];
    return group.src !== 'estimate' && c?.confidence === 'high' && c.src === group.src;
  };
  for (const r of records) {
    if (r.toxic.toxic === false && !high(r, 'toxic.toxic', r.toxic))
      issues.push({
        file: r.id,
        problem: 'toxic:false (shown as "not known to be toxic") without a high-confidence source',
      });
    if (r.toxic.toxic === null && !/^Not checked yet/.test(r.toxic.note ?? ''))
      issues.push({ file: r.id, problem: 'unknown toxicity must say "Not checked yet"' });
    if (opts.checkEdible && r.edible.edible === true) {
      if (!high(r, 'edible.edible', r.edible))
        issues.push({ file: r.id, problem: 'edible:true without a high-confidence source' });
      if (!/forage/i.test(r.edible.note ?? ''))
        issues.push({ file: r.id, problem: 'edible:true without a do-not-forage warning' });
    }
  }
  return issues;
}
