import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  Command,
  Project,
  RegionPack,
  SCHEMAS,
  Species,
  type Species as SpeciesT,
  check,
  ftToM,
  mToFt,
  renderSchema,
  sqftToSqm,
  type Project as ProjectT,
} from '../src/index';

export function tinyProject(): ProjectT {
  return {
    schema: 'fstg.project',
    version: 1,
    id: 'demo',
    name: 'Demo yard',
    units: 'm',
    region: { packId: 'us-mi-se', packVersion: '0.1.0' },
    seed: 7,
    options: { bulbTrios: true },
    site: {
      lot: [
        [0, 0],
        [20, 0],
        [20, 15],
        [0, 15],
      ],
      hardscape: [],
      existingTrees: [],
      utilities: [],
      sightZones: [],
      ground: [],
      sun: [],
      soil: [],
      moisture: [],
      defaults: { sunHours: 8, texture: 'loam', moisture: 'medium' },
    },
    planting: {
      beds: [],
      drifts: [],
      matrix: [],
      scatter: [],
      plants: [],
      woody: [],
      lawn: [],
      rainGardens: [],
      paths: [],
    },
    objects: [],
    notes: [],
  };
}

describe('schemas', () => {
  it('accepts a minimal project', () => {
    expect(check(Project, tinyProject())).toEqual([]);
  });

  it('rejects unknown fields', () => {
    const p = { ...tinyProject(), colour: 'red' };
    expect(check(Project, p).length).toBeGreaterThan(0);
  });

  it('rejects wrong version', () => {
    expect(check(Project, { ...tinyProject(), version: 2 }).length).toBeGreaterThan(0);
  });

  it('validates commands', () => {
    expect(
      check(Command, {
        type: 'drawDrift',
        id: 'd1',
        speciesId: 'drop',
        polygon: [
          [0, 0],
          [3, 0],
          [3, 1],
        ],
      }),
    ).toEqual([]);
    expect(check(Command, { type: 'moveItem', id: 'd1', by: [1, 0] })).toEqual([]);
    expect(check(Command, { type: 'query', what: 'totals' })).toEqual([]);
    expect(check(Command, { type: 'explode' }).length).toBeGreaterThan(0);
  });

  it('committed JSON Schema files match the TypeBox source', () => {
    const dir = join(import.meta.dirname, '..', 'json');
    for (const [name, schema] of Object.entries(SCHEMAS)) {
      const onDisk = readFileSync(join(dir, `${name}.schema.json`), 'utf8');
      expect(onDisk, `${name}.schema.json is stale: run pnpm --filter @fstg/schemas build`).toBe(
        renderSchema(schema),
      );
    }
  });

  it('species: new optional fields validate, old records stay valid, auto review is distinguishable', () => {
    const packFile = join(
      import.meta.dirname,
      '..',
      '..',
      '..',
      'regions',
      'us-mi-se',
      'species.json',
    );
    const base = (JSON.parse(readFileSync(packFile, 'utf8')) as SpeciesT[])[0]!;
    expect(check(Species, base)).toEqual([]);
    const rich: SpeciesT = structuredClone(base);
    rich.light.shadeTolerance = 'low';
    rich.soil.textureClasses = ['coarse', 'medium'];
    rich.conservation = { miStateRank: 'SNR', src: 'natureserve-explorer' };
    rich.distribution = {
      counties: ['Marquette', 'Kent'],
      peninsulas: { up: true, northernLP: false, southernLP: true },
      src: 'gbif-vouchers',
    };
    rich.availability = { nursery: 'unknown' };
    rich.traitReview = {
      'soil.ph': {
        src: 'usda-plants-characteristics',
        claimId: '0123456789abcdef',
        reviewedBy: 'vivi-auto (Nick standing approval 2026-12-16)',
        reviewedAt: '2026-12-16T22:00:00Z',
        auto: true,
      },
    };
    expect(check(Species, rich)).toEqual([]);
    const badTime = structuredClone(rich);
    badTime.traitReview!['soil.ph']!.reviewedAt = 'yesterday';
    expect(check(Species, badTime).length).toBeGreaterThan(0);
    const badClass = structuredClone(rich) as unknown as { soil: { textureClasses: string[] } };
    badClass.soil.textureClasses = ['gravel'];
    expect(check(Species, badClass).length).toBeGreaterThan(0);
  });

  it('region pack: aliases and sub-areas are optional', () => {
    const dir = join(import.meta.dirname, '..', '..', '..', 'regions', 'us-mi-se', 'manifest.json');
    const m = JSON.parse(readFileSync(dir, 'utf8')) as Record<string, unknown>;
    expect(check(RegionPack, m)).toEqual([]);
    const { aliases: _a, ...noAlias } = m;
    expect(check(RegionPack, noAlias)).toEqual([]);
  });

  it('converts units exactly', () => {
    expect(ftToM(1)).toBe(0.3048);
    expect(mToFt(ftToM(12.5))).toBeCloseTo(12.5, 12);
    expect(sqftToSqm(100)).toBeCloseTo(9.290304, 9);
  });
});
