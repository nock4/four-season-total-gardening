import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PackSpecies } from '../src/claims';
import type { EvidenceSidecar } from '../src/evidence';
import {
  fieldUnknown,
  loadPriorities,
  loadRunHistory,
  NO_PRIORITIES,
  parsePriorities,
  prioritisedPicks,
  tierMatches,
  type Priorities,
} from '../src/priorities';
import { packPaths, planNightly } from '../src/run';
import { fixtureSandbox, tempDir } from './helpers';

const IN = 0.0254;

/** A made-up species with just the fields the picker reads. */
function sp(
  id: string,
  o: {
    h?: number;
    light?: string[];
    water?: string[];
    salt?: string | null;
    saltSrc?: string;
    ph?: [number, number] | null;
    drought?: string | null;
    native?: boolean;
  } = {},
): PackSpecies {
  return {
    id,
    scientificName: `Testus ${id}`,
    nativity: { regionNative: o.native ?? true },
    size: { height: (o.h ?? 24) * IN, maxHeight: (o.h ?? 24) * IN },
    light: { levels: o.light ?? ['full'] },
    water: { levels: o.water ?? ['medium'], drought: o.drought ?? 'medium', src: 'fstg-kit' },
    soil: { salt: o.salt ?? null, ph: o.ph ?? [6, 7], src: o.saltSrc ?? 'fstg-kit' },
    estimated: [],
  } as unknown as PackSpecies;
}

function sidecar(id: string, fields: string[]): EvidenceSidecar {
  return {
    speciesId: id,
    claims: fields.map((field) => ({ field })),
  } as unknown as EvidenceSidecar;
}

const P: Priorities = parsePriorities(`
schema: fstg.data-loop.priorities
version: 1
nightly:
  cooldownDays: 28
  maxAttempts: 2
  tiers:
    - id: low-salt
      why: test
      maxHeightInches: 30
      unknownAny: [soil.salt]
    - id: dry-shade
      why: test
      light: [shade]
      water: [dry, medium]
      unknownAny: [soil.ph, soil.salt, water.drought]
`);

describe('priorities.yaml', () => {
  it('the committed file parses and steers salt first, then dry shade', () => {
    const p = loadPriorities();
    expect(p.nightly.tiers.map((t) => t.id)).toEqual(['low-salt-unknown', 'dry-shade-gaps']);
    expect(p.nightly.tiers[0]!.maxHeightInches).toBe(30);
    expect(p.weekly.boosts.map((b) => b.id)).toEqual([
      'dry-shade',
      'salt-curb',
      'keystone-woody',
      'sunflowers',
    ]);
    expect(p.weekly.usdaLookups).toBeLessThanOrEqual(45);
  });

  it('fails closed on typos, unknown fields and values', () => {
    const base = 'schema: fstg.data-loop.priorities\nversion: 1\nnightly:\n  tiers:\n';
    expect(() =>
      parsePriorities(
        `${base}    - id: a\n      why: x\n      unknownAny: [soil.salt]\n      maxHeigth: 3\n`,
      ),
    ).toThrow(/unknown key/);
    expect(() =>
      parsePriorities(`${base}    - id: a\n      why: x\n      unknownAny: [bloom.months]\n`),
    ).toThrow(/unknown value/);
    expect(() =>
      parsePriorities(
        `${base}    - id: a\n      why: x\n      light: [sunny]\n      unknownAny: [soil.salt]\n`,
      ),
    ).toThrow(/unknown value/);
    expect(() => parsePriorities(`${base}    - id: a\n      why: x\n`)).toThrow(/unknownAny/);
    expect(() => parsePriorities('schema: other\nversion: 1\n')).toThrow(/schema/);
  });

  it('a missing file means no steering', () => {
    expect(loadPriorities(join(tempDir(), 'none.yaml'))).toEqual(NO_PRIORITIES);
  });
});

describe('unknown traits and tier matching', () => {
  it('unknown = no claim yet and the pack value is null or an estimate', () => {
    expect(fieldUnknown(sp('a'), undefined, 'soil.salt')).toBe(true);
    expect(fieldUnknown(sp('a', { salt: 'low' }), undefined, 'soil.salt')).toBe(false);
    expect(
      fieldUnknown(sp('a', { salt: 'low', saltSrc: 'estimate' }), undefined, 'soil.salt'),
    ).toBe(true);
    // a claim already read from a source (even "none") is not unknown
    expect(fieldUnknown(sp('a'), sidecar('a', ['soil.salt']), 'soil.salt')).toBe(false);
  });

  it('height cap, light, water and native filters', () => {
    const t = P.nightly.tiers;
    expect(tierMatches(sp('a', { h: 30 }), undefined, t[0]!)).toBe(true);
    expect(tierMatches(sp('a', { h: 31 }), undefined, t[0]!)).toBe(false);
    expect(tierMatches(sp('a', { h: 12, native: false }), undefined, t[0]!)).toBe(false);
    expect(
      tierMatches(sp('a', { h: 60, light: ['part', 'shade'], water: ['dry'] }), undefined, t[1]!),
    ).toBe(true);
    expect(tierMatches(sp('a', { h: 60, light: ['part'], water: ['dry'] }), undefined, t[1]!)).toBe(
      false,
    );
    expect(
      tierMatches(sp('a', { h: 60, light: ['shade'], water: ['wet'] }), undefined, t[1]!),
    ).toBe(false);
  });
});

describe('nightly pick', () => {
  const pack = [
    sp('tall-sun', { h: 60 }),
    sp('low-known', { h: 12, salt: 'medium' }),
    sp('low-a', { h: 12 }),
    sp('shade-dry', { h: 48, light: ['shade'], water: ['dry'], ph: null }),
    sp('low-b', { h: 20 }),
    sp('shade-wet', { h: 48, light: ['shade'], water: ['wet'], ph: null }),
  ];
  const sidecars = [sidecar('tall-sun', ['soil.ph']), sidecar('low-known', ['soil.salt'])];
  const run = (n: number, history = new Map<string, string[]>(), date = '2026-12-18') =>
    prioritisedPicks({ pack, sidecars, n, date, history, priorities: P });

  it('salt tier, then dry-shade tier, then the default rotation', () => {
    const picks = run(5);
    expect(picks.map((p) => [p.sp.id, p.tier])).toEqual([
      ['low-a', 'low-salt'],
      ['low-b', 'low-salt'],
      ['shade-dry', 'dry-shade'],
      ['shade-wet', 'default'],
      ['tall-sun', 'default'],
    ]);
    expect(picks[0]!.reason).toMatch(/soil\.salt unknown; 0 earlier/);
  });

  it('is deterministic and respects n', () => {
    expect(run(2).map((p) => p.sp.id)).toEqual(['low-a', 'low-b']);
    expect(run(4)).toEqual(run(4));
  });

  it('fewer earlier attempts first; cooldown and max attempts hand a taxon back', () => {
    const h = new Map([['low-a', ['2026-10-01']]]);
    expect(run(2, h).map((p) => p.sp.id)).toEqual(['low-b', 'low-a']);
    const recent = new Map([['low-a', ['2026-12-10']]]);
    const r = run(3, recent);
    expect(r.map((p) => [p.sp.id, p.tier])).toEqual([
      ['low-b', 'low-salt'],
      ['shade-dry', 'dry-shade'],
      ['low-a', 'default'],
    ]);
    const tried = new Map([['low-a', ['2026-09-01', '2026-10-01']]]);
    expect(run(1, tried).map((p) => p.sp.id)).toEqual(['low-b']);
    // runs on or after the pick date (a replay) don't count
    expect(run(1, new Map([['low-a', ['2026-12-18']]])).map((p) => p.sp.id)).toEqual(['low-a']);
  });

  it('a tier max caps that tier per night', () => {
    const capped: Priorities = {
      ...P,
      nightly: { ...P.nightly, tiers: [{ ...P.nightly.tiers[0]!, max: 1 }, P.nightly.tiers[1]!] },
    };
    const picks = prioritisedPicks({
      pack,
      sidecars,
      n: 3,
      date: '2026-12-18',
      history: new Map(),
      priorities: capped,
    });
    expect(picks.map((p) => p.sp.id)).toEqual(['low-a', 'shade-dry', 'low-b']);
  });

  it('no priorities = the original fewest-claims rotation', () => {
    const picks = prioritisedPicks({
      pack,
      sidecars,
      n: 3,
      date: '2026-12-18',
      history: new Map(),
      priorities: NO_PRIORITIES,
    });
    expect(picks.map((p) => p.sp.id)).toEqual(['low-a', 'shade-dry', 'low-b']);
  });
});

describe('planNightly on the frozen fixture pack', () => {
  it('reads run logs for history, and --ids still overrides the tiers', () => {
    const { root, dir } = fixtureSandbox('fstg-prio-');
    mkdirSync(join(dir, 'data-loop', 'runs'), { recursive: true });
    writeFileSync(
      join(dir, 'data-loop', 'runs', '2026-12-17.json'),
      JSON.stringify({ date: '2026-12-17', taxa: ['june-grass'] }),
    );
    writeFileSync(join(dir, 'data-loop', 'runs', '2026-12-17-joins.json'), '{}');
    const paths = packPaths('us-mi-se', root);
    expect(loadRunHistory(paths.loopDir).get('june-grass')).toEqual(['2026-12-17']);

    const picks = planNightly({ paths, taxa: 3, date: '2026-12-18' });
    expect(picks).toHaveLength(3);
    expect(picks.every((p) => p.tier === 'low-salt-unknown')).toBe(true);
    expect(picks.map((p) => p.sp.id)).not.toContain('june-grass'); // in cooldown
    for (const p of picks) {
      const s = p.sp as unknown as { size: { height: number; maxHeight?: number } };
      expect(s.size.maxHeight ?? s.size.height).toBeLessThanOrEqual(30 * IN + 1e-9);
    }

    const ids = planNightly({ paths, taxa: 3, date: '2026-12-18', ids: ['red-maple'] });
    expect(ids.map((p) => [p.sp.id, p.tier])).toEqual([['red-maple', 'ids']]);
  });
});
