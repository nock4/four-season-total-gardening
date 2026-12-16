import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Project, check, type RegionRule } from '@fstg/schemas';
import { validate, type EngineContext, type SpeciesTraits } from '../src/index';

interface Fixture {
  name: string;
  species: Record<
    string,
    {
      spacing: number;
      spread: number;
      height: number;
      maxHeight: number;
      unit: SpeciesTraits['unit'];
      costLow: number;
      costHigh: number;
      wetlandIndicator: string | null;
      light: string;
      regionNative: boolean;
      bloom: number[];
      commonName: string;
    }
  >;
  rules: RegionRule[];
  project: Project;
  expected: {
    qty: Record<string, number>;
    units: Record<'plug' | 'bulb' | 'shrub' | 'tree', number>;
    cost: { low: number; high: number };
    beds: number;
    lawn: number;
    stones: number;
    matrixCounts: number[];
    errors: string[];
    warnings: string[];
  };
}

const LIGHT: Record<string, string[]> = {
  sun: ['full'],
  'sun-part': ['full', 'part'],
  'part-shade': ['part', 'shade'],
  shade: ['shade'],
};

export function fixtureContext(fx: Fixture): EngineContext {
  const species: Record<string, SpeciesTraits> = {};
  for (const [id, s] of Object.entries(fx.species)) {
    species[id] = {
      id,
      commonName: s.commonName,
      unit: s.unit,
      spacing: s.spacing,
      spread: s.spread,
      height: s.height,
      maxHeight: s.maxHeight,
      costLow: s.costLow,
      costHigh: s.costHigh,
      wetlandIndicator: s.wetlandIndicator,
      lightLevels: LIGHT[s.light] ?? ['full'],
      bloomMonths: s.bloom,
      regionNative: s.regionNative,
    };
  }
  return { species, rules: fx.rules };
}

const dir = join(import.meta.dirname, '..', '..', '..', 'fixtures', 'golden');
const fixtures: Fixture[] = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as Fixture);

// kit code -> engine code; codes not listed are compared as-is
const CODE_MAP: Record<string, string | null> = {
  E_DTE: 'E_WIRE_HEIGHT',
  W_MF: null,
  E_NATIVE: null,
  W_REMAINDER: null,
};
const within5 = (got: number, want: number) =>
  Math.abs(got - want) <= Math.max(1, 0.05 * Math.abs(want));

describe('golden: engine reproduces the prototype kit on synthetic yards', () => {
  it('has fixtures', () => expect(fixtures.length).toBeGreaterThanOrEqual(4));

  for (const fx of fixtures) {
    describe(fx.name, () => {
      const ctx = fixtureContext(fx);
      const report = validate(fx.project, ctx);
      const t = report.totals!;

      it('fixture project is schema-valid', () => {
        expect(check(Project, fx.project)).toEqual([]);
      });

      it('per-species quantities within 5%', () => {
        const ids = new Set([...Object.keys(fx.expected.qty), ...Object.keys(t.quantities)]);
        const bad: string[] = [];
        for (const id of ids) {
          const want = fx.expected.qty[id] ?? 0;
          const got = t.quantities[id] ?? 0;
          if (!within5(got, want)) bad.push(`${id}: got ${got}, kit ${want}`);
        }
        expect(bad).toEqual([]);
      });

      it('unit totals, cost, bed and lawn area within 5%', () => {
        for (const u of ['plug', 'bulb', 'shrub', 'tree'] as const)
          expect(
            within5(t.units[u], fx.expected.units[u]),
            `${u}: ${t.units[u]} vs ${fx.expected.units[u]}`,
          ).toBe(true);
        expect(within5(t.cost.low, fx.expected.cost.low)).toBe(true);
        expect(within5(t.cost.high, fx.expected.cost.high)).toBe(true);
        expect(Math.abs(t.areas.beds - fx.expected.beds) / fx.expected.beds).toBeLessThan(0.01);
        expect(
          Math.abs(t.areas.lawn - fx.expected.lawn) / Math.max(1, fx.expected.lawn),
        ).toBeLessThan(0.01);
        expect(t.stones).toBe(fx.expected.stones);
      });

      it('same error codes as the kit', () => {
        const want = new Set(
          fx.expected.errors
            .map((c) => (c in CODE_MAP ? CODE_MAP[c] : c))
            .filter((c): c is string => !!c),
        );
        const got = new Set(report.issues.filter((i) => i.severity === 'error').map((i) => i.code));
        expect([...got].sort()).toEqual([...want].sort());
      });

      it('same geometric warning codes as the kit', () => {
        const geo = ['W_PILL', 'W_BLOB', 'W_THIN', 'W_SHADE', 'W_SHRUB', 'W_ROWEDGE', 'W_PATH'];
        const want = fx.expected.warnings.filter((c) => geo.includes(c)).sort();
        const got = [
          ...new Set(report.issues.filter((i) => geo.includes(i.code)).map((i) => i.code)),
        ].sort();
        expect(got).toEqual(want);
      });
    });
  }
});
