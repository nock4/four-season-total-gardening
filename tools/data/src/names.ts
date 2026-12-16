import { readFileSync } from 'node:fs';
import type { WcvpIndex, WcvpName } from './sources/wcvp';
import { nameMatchesWithAuthor, type UsdaList } from './sources/usda';

export type JoinStatus = 'exact' | 'synonym' | 'ambiguous' | 'missing';

export interface NameJoin {
  input: string;
  wcvp: {
    status: JoinStatus;
    acceptedId?: string;
    acceptedName?: string;
    authors?: string;
    ipni?: string;
    via?: string;
    synonyms: string[];
    reasons: string[];
  };
  usda: {
    status: JoinStatus;
    symbol?: string;
    acceptedName?: string;
    via?: string;
    reasons: string[];
  };
  /** Overall: the worse of the two, plus a concept cross-check. */
  status: JoinStatus;
  quarantine: string[];
}

const HYBRID = /(^|\s)[×x]\s|×/;
const RANKS_OK = new Set(['Species', 'Variety', 'Subspecies']);

function acceptedOf(idx: WcvpIndex, r: WcvpName): WcvpName | undefined {
  if (r.status === 'Accepted') return r;
  if (!r.acceptedId) return undefined;
  const a = idx.byId.get(r.acceptedId);
  return a?.status === 'Accepted' ? a : undefined;
}

/**
 * Match a pack name to WCVP: accepted exact > unique exact synonym. Homonyms,
 * multiple targets, hybrids, unplaced/illegitimate names and rank mismatches
 * are quarantined, never guessed.
 */
export function joinWcvp(
  idx: WcvpIndex,
  name: string,
  packSynonyms: string[] = [],
): NameJoin['wcvp'] {
  const reasons: string[] = [];
  if (HYBRID.test(name)) return { status: 'ambiguous', synonyms: [], reasons: ['hybrid name'] };
  const tryName = (n: string) => {
    const rows = (idx.byName.get(n) ?? []).filter((r) => RANKS_OK.has(r.rank));
    const accepted = rows.filter((r) => r.status === 'Accepted');
    const targets = new Map<string, WcvpName>();
    for (const r of rows) {
      if (r.status === 'Unplaced' || r.status === 'Illegitimate' || r.status === 'Invalid')
        continue;
      const a = acceptedOf(idx, r);
      if (a) targets.set(a.id, a);
    }
    return { rows, accepted, targets };
  };
  const done = (status: JoinStatus, a: WcvpName, via: string): NameJoin['wcvp'] => ({
    status,
    acceptedId: a.id,
    acceptedName: a.name,
    authors: a.authors,
    ipni: a.ipni,
    via,
    synonyms: (idx.synonymsOf.get(a.id) ?? []).map((s) => s.name).sort(),
    reasons,
  });
  const t = tryName(name);
  if (t.accepted.length === 1 && t.targets.size === 1) return done('exact', t.accepted[0]!, name);
  if (t.accepted.length > 1) {
    return {
      status: 'ambiguous',
      synonyms: [],
      reasons: [`homonym: ${t.accepted.length} accepted rows`],
    };
  }
  if (t.targets.size === 1) {
    const a = [...t.targets.values()][0]!;
    reasons.push(`pack name is a WCVP synonym of ${a.name}`);
    return done('synonym', a, name);
  }
  if (t.targets.size > 1) {
    return {
      status: 'ambiguous',
      synonyms: [],
      reasons: [`name resolves to ${t.targets.size} accepted taxa (split/lumped concept)`],
    };
  }
  for (const s of packSynonyms) {
    const ts = tryName(s);
    if (ts.targets.size === 1) {
      const a = [...ts.targets.values()][0]!;
      reasons.push(`matched via pack synonym ${s}`);
      return done('synonym', a, s);
    }
  }
  if (t.rows.length)
    return { status: 'ambiguous', synonyms: [], reasons: ['only unplaced/illegitimate rows'] };
  return { status: 'missing', synonyms: [], reasons: ['no WCVP row at species/variety rank'] };
}

/** Match to USDA PLANTS: accepted row (no synonym symbol) > unique synonym row. */
export function joinUsda(
  list: UsdaList,
  name: string,
  extraNames: string[] = [],
): NameJoin['usda'] {
  for (const n of [name, ...extraNames]) {
    const hits = list.rows.filter((r) => nameMatchesWithAuthor(r.nameWithAuthor, n));
    const acc = hits.filter((r) => r.synonymSymbol === '');
    const syn = hits.filter((r) => r.synonymSymbol !== '');
    const accSymbols = new Set(acc.map((r) => r.symbol));
    if (accSymbols.size === 1) {
      return {
        status: n === name ? 'exact' : 'synonym',
        symbol: acc[0]!.symbol,
        acceptedName: n,
        via: n,
        reasons: [],
      };
    }
    if (accSymbols.size > 1)
      return {
        status: 'ambiguous',
        reasons: [`${accSymbols.size} accepted USDA symbols for ${n}`],
      };
    const synTargets = new Set(syn.map((r) => r.symbol));
    if (synTargets.size === 1) {
      const symbol = syn[0]!.symbol;
      const accRow = list.rows.find((r) => r.symbol === symbol && r.synonymSymbol === '');
      return {
        status: 'synonym',
        symbol,
        acceptedName: accRow?.nameWithAuthor,
        via: n,
        reasons: [`${n} is a USDA synonym (${syn[0]!.synonymSymbol}) of ${symbol}`],
      };
    }
    if (synTargets.size > 1)
      return {
        status: 'ambiguous',
        reasons: [`${n} is a synonym of ${synTargets.size} USDA taxa`],
      };
  }
  return { status: 'missing', reasons: ['no USDA PLANTS row'] };
}

const ORDER: JoinStatus[] = ['exact', 'synonym', 'ambiguous', 'missing'];

export function joinName(
  idx: WcvpIndex,
  list: UsdaList,
  name: string,
  packSynonyms: string[] = [],
): NameJoin {
  const wcvp = joinWcvp(idx, name, packSynonyms);
  const extra = [
    ...packSynonyms,
    ...(wcvp.acceptedName && wcvp.acceptedName !== name ? [wcvp.acceptedName] : []),
    ...wcvp.synonyms,
  ];
  const usda = joinUsda(list, name, extra);
  const quarantine: string[] = [];
  if (wcvp.status === 'ambiguous') quarantine.push(`WCVP: ${wcvp.reasons.join('; ')}`);
  if (usda.status === 'ambiguous') quarantine.push(`USDA: ${usda.reasons.join('; ')}`);
  // Concept cross-check: USDA's accepted name must be WCVP's accepted name or one of its synonyms.
  if (wcvp.acceptedName && usda.acceptedName) {
    const usdaBare = [wcvp.acceptedName, ...wcvp.synonyms].find((n) =>
      nameMatchesWithAuthor(usda.acceptedName!, n),
    );
    if (!usdaBare && usda.acceptedName !== wcvp.acceptedName) {
      quarantine.push(
        `concept mismatch: USDA accepts ${usda.acceptedName}, WCVP accepts ${wcvp.acceptedName}`,
      );
    }
  }
  let status = ORDER[Math.max(ORDER.indexOf(wcvp.status), ORDER.indexOf(usda.status))]!;
  if (quarantine.length) status = 'ambiguous';
  return { input: name, wcvp, usda, status, quarantine };
}

export interface NameOverride {
  name: string;
  wcvpAcceptedId: string;
  author: string;
  usdaSymbol: string;
  usdaConcept: 'same' | 'broader';
  reason: string;
}

/**
 * Resolve a quarantined join with a documented override. Only applies when the
 * override's WCVP row is present, accepted, has the stated author, and the
 * USDA symbol is an accepted USDA row. Otherwise the join stays quarantined.
 * A 'broader' USDA concept resolves the name but drops the USDA symbol.
 */
export function resolveOverride(
  j: NameJoin,
  overrides: NameOverride[],
  idx: WcvpIndex,
  list: UsdaList,
): NameJoin & { override?: NameOverride } {
  if (j.status !== 'ambiguous') return j;
  const o = overrides.find((x) => x.name === j.input);
  if (!o) return j;
  const row = idx.byId.get(o.wcvpAcceptedId);
  const usdaRow = list.rows.find((r) => r.symbol === o.usdaSymbol && r.synonymSymbol === '');
  if (!row || row.status !== 'Accepted' || row.authors !== o.author || !usdaRow) {
    return {
      ...j,
      quarantine: [...j.quarantine, 'override present but no longer matches sources'],
    };
  }
  return {
    ...j,
    status: j.wcvp.status === 'exact' || row.name === j.input ? 'exact' : 'synonym',
    wcvp: {
      ...j.wcvp,
      status: row.name === j.input ? 'exact' : 'synonym',
      acceptedId: row.id,
      acceptedName: row.name,
      authors: row.authors,
      ipni: row.ipni,
      reasons: [...j.wcvp.reasons, `override: ${o.reason}`],
    },
    usda:
      o.usdaConcept === 'same'
        ? {
            ...j.usda,
            status: 'synonym',
            symbol: o.usdaSymbol,
            reasons: [...j.usda.reasons, 'override: same concept'],
          }
        : {
            status: 'missing',
            reasons: ['override: USDA concept is broader; USDA traits not used'],
          },
    quarantine: [],
    override: o,
  };
}

export function loadOverrides(path: string): NameOverride[] {
  return (JSON.parse(readFileSync(path, 'utf8')) as { overrides: NameOverride[] }).overrides;
}
