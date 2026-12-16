import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AUTO_REVIEWER,
  applyProposals,
  isGatedField,
  mapClaim,
  resolveReviewer,
} from '../src/apply';
import type { EvidenceClaim } from '../src/evidence';
import { listSidecars } from '../src/evidence';
import { loadRights } from '../src/rights';
import { rollbackRun } from '../src/run';
import { validateEvidence } from '../src/validate';
import { fixtureSandbox, tempDir } from './helpers';

/** A temp repo root holding the frozen pre-apply pack + evidence + first-week proposals. */
function sandbox() {
  const { root, dir } = fixtureSandbox('fstg-apply-', ['2026-12-16.json']);
  return { root, dir, file: join(dir, 'data-loop', 'proposals', '2026-12-16.json') };
}

const okGate = () => ({ ok: true, output: 'stub gate' });
const AT = '2026-12-16T23:00:00.000Z';

describe('reviewer', () => {
  it('vivi-auto expands to the standing-approval reviewer; humans need a full name', () => {
    expect(resolveReviewer('vivi-auto')).toEqual({ name: AUTO_REVIEWER, auto: true });
    expect(resolveReviewer('Jane Gardener')).toEqual({ name: 'Jane Gardener', auto: false });
    expect(() => resolveReviewer('')).toThrow();
    expect(() => resolveReviewer('jane')).toThrow(/full name/);
    expect(() => resolveReviewer('vivi bot')).toThrow(/automated/);
  });
});

describe('mapClaim', () => {
  const claim = (field: string, v: unknown) => ({ field, normalizedValue: v }) as EvidenceClaim;
  it('maps scale words and records the mapping', () => {
    expect(mapClaim(claim('soil.salt', 'none'))).toMatchObject({ path: 'soil.salt', value: 'low' });
    expect(mapClaim(claim('soil.salt', 'none'))).toHaveProperty('mapped');
    expect(mapClaim(claim('water.drought', 'high'))).toEqual({
      path: 'water.drought',
      value: 'high',
    });
    expect(mapClaim(claim('soil.ph', [4.7, 7.3]))).toEqual({ path: 'soil.ph', value: [4.7, 7.3] });
    expect(mapClaim(claim('light.shadeTolerance', 'intolerant'))).toMatchObject({ value: 'low' });
  });
  it('refuses split wetland ratings and fields without a pack slot', () => {
    expect(mapClaim(claim('water.wetlandIndicator', { MW: 'FACW', NCNE: 'FAC' }))).toHaveProperty(
      'skip',
    );
    expect(mapClaim(claim('size.matureHeight', 12))).toHaveProperty('skip');
    expect(mapClaim(claim('soil.ph', [9, 3]))).toHaveProperty('skip');
  });
  it('gates nativity, legal and safety fields', () => {
    for (const f of [
      'nativity.status',
      'edible.edible',
      'toxic.toxic',
      'legal.noxious',
      'distribution.tdwgL3',
    ])
      expect(isGatedField(f), f).toBe(true);
    expect(isGatedField('soil.ph')).toBe(false);
  });
});

describe('applyProposals (trait proposals, real 2026-12-16 file on a copy)', () => {
  it('applies ready items, never held ones, marks auto review, is idempotent and rolls back', async () => {
    const { root, dir, file } = sandbox();
    const before = readFileSync(join(dir, 'species.json'), 'utf8');
    const cache = tempDir('fstg-apply-cache-');
    const r = await applyProposals({
      proposalsFile: file,
      reviewer: resolveReviewer('vivi-auto'),
      root,
      cacheDir: cache,
      at: AT,
      gate: okGate,
    });
    const props = JSON.parse(readFileSync(file, 'utf8')) as {
      items: { change: string; claimId: string }[];
    };
    const heldIds = new Set(props.items.filter((i) => i.change === 'held').map((i) => i.claimId));
    expect(r.applied).toBeGreaterThan(15);
    for (const o of r.outcomes) if (heldIds.has(o.claimId!)) expect(o.result).toBe('skipped');
    const pack = JSON.parse(readFileSync(join(dir, 'species.json'), 'utf8')) as {
      id: string;
      soil: { ph: unknown; salt: unknown };
      water: { drought: string };
      estimated: string[];
      traitReview?: Record<string, { reviewedBy: string; auto: boolean; claimId: string }>;
    }[];
    const maple = pack.find((s) => s.id === 'red-maple')!;
    expect(maple.soil.ph).toEqual([4.7, 7.3]);
    expect(maple.soil.salt).toBe('low');
    expect(maple.estimated).not.toContain('water.drought');
    expect(maple.traitReview!['soil.ph']).toMatchObject({ reviewedBy: AUTO_REVIEWER, auto: true });
    // Held: black chokeberry wetland rating (MW vs NCNE) stays as it was.
    const choke = pack.find((s) => s.id === 'black-chokeberry')!;
    expect(choke.traitReview?.['water.wetlandIndicator']).toBeUndefined();
    // Sidecars: applied claims reviewed with auto=true; evidence rules still pass.
    const sidecars = listSidecars(join(dir, 'evidence'));
    const reviewed = sidecars.flatMap((s) => s.claims).filter((c) => c.state === 'reviewed');
    expect(reviewed.length).toBe(r.applied);
    expect(
      reviewed.every((c) => c.review?.auto === true && c.review.reviewer === AUTO_REVIEWER),
    ).toBe(true);
    const credits = JSON.parse(readFileSync(join(dir, 'evidence', '_credits.json'), 'utf8'));
    expect(
      validateEvidence(
        loadRights(),
        sidecars.map((s) => ({ file: s.speciesId, text: JSON.stringify(s), data: s })),
        credits,
      ),
    ).toEqual([]);
    expect(r.written.some((w) => w.includes('data-loop/applied/'))).toBe(true);

    // Idempotent: second apply writes nothing.
    const again = await applyProposals({
      proposalsFile: file,
      reviewer: resolveReviewer('vivi-auto'),
      root,
      cacheDir: cache,
      at: '2026-12-17T01:00:00.000Z',
      gate: okGate,
    });
    expect(again.applied).toBe(0);
    expect(again.alreadyApplied).toBe(r.applied);
    expect(again.written).toEqual([]);

    // Canonical writer: same layout as the committed file, only changed lines differ.
    const after = readFileSync(join(dir, 'species.json'), 'utf8');
    expect(JSON.stringify(JSON.parse(after), null, 2) + '\n').toBe(after);
    const blocks = (t: string) =>
      (JSON.parse(t) as { id: string }[]).map((s) => JSON.stringify(s, null, 2));
    const touchedIds = new Set(
      r.outcomes.filter((o) => o.result === 'applied').map((o) => o.speciesId),
    );
    const untouched = (JSON.parse(before) as { id: string }[])
      .map((s, i) => ({ id: s.id, block: blocks(before)[i]! }))
      .filter((b) => !touchedIds.has(b.id));
    expect(untouched.length).toBeGreaterThan(40);
    for (const b of untouched) expect(blocks(after), b.id).toContain(b.block);

    // Rollback restores the pack byte for byte.
    rollbackRun(r.manifest!, root);
    expect(readFileSync(join(dir, 'species.json'), 'utf8')).toBe(before);
  });

  it('a failing post-apply gate rolls everything back', async () => {
    const { root, dir, file } = sandbox();
    const before = readFileSync(join(dir, 'species.json'), 'utf8');
    await expect(
      applyProposals({
        proposalsFile: file,
        reviewer: resolveReviewer('vivi-auto'),
        root,
        cacheDir: tempDir('fstg-apply-cache-'),
        at: AT,
        gate: () => ({ ok: false, output: 'engine test failed' }),
      }),
    ).rejects.toThrow(/rolled back/);
    expect(readFileSync(join(dir, 'species.json'), 'utf8')).toBe(before);
  });

  it('a stale pack value is skipped, not overwritten', async () => {
    const { root, dir, file } = sandbox();
    const p = join(dir, 'species.json');
    const pack = JSON.parse(readFileSync(p, 'utf8')) as { id: string; soil: { ph: unknown } }[];
    pack.find((s) => s.id === 'red-maple')!.soil.ph = [5, 6];
    const { writeFileSync } = await import('node:fs');
    writeFileSync(p, JSON.stringify(pack));
    const r = await applyProposals({
      proposalsFile: file,
      reviewer: resolveReviewer('vivi-auto'),
      root,
      cacheDir: tempDir('fstg-apply-cache-'),
      at: AT,
      gate: okGate,
      dryRun: true,
    });
    const o = r.outcomes.find((x) => x.speciesId === 'red-maple' && x.field === 'soil.ph')!;
    expect(o.result).toBe('skipped');
    expect(o.reason).toMatch(/changed since/);
  });
});
