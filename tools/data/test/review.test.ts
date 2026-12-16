import { describe, expect, it } from 'vitest';
import { resolveReviewer } from '../src/apply';
import { buildReviewPack, confirmations, diffRecords, reviewMarkdown } from '../src/review';
import { fixtureSandbox, tempDir } from './helpers';

describe('review pack', () => {
  it('diffs leaves and ignores traitReview', () => {
    expect(
      diffRecords({ a: { b: 1, c: [1, 2] }, traitReview: { x: 1 } }, { a: { b: 2, c: [1, 2] } }),
    ).toEqual([{ path: 'a.b', before: 1, after: 2 }]);
  });

  it('simulates the apply on a copy and reports changed plants, confirmations and skips', async () => {
    const { root } = fixtureSandbox('fstg-review-test-', ['2026-12-16.json']);
    const p = await buildReviewPack({
      date: '2026-12-16',
      root,
      cacheDir: tempDir(),
      reviewer: resolveReviewer('vivi-auto'),
    });
    expect(p.counts.newSpecies).toBe(0);
    expect(p.counts.changedSpecies).toBeGreaterThan(5);
    expect(p.counts.skipped).toBe(6);
    const maple = p.entries.find((e) => e.speciesId === 'red-maple')!;
    expect(maple.diffs.some((d) => d.path === 'soil.ph')).toBe(true);
    expect(confirmations(maple).some((c) => c.path === 'water.drought')).toBe(true);
    expect(reviewMarkdown(p, [])).toMatch(/pnpm data:apply .*--reviewer vivi-auto/);
  });
});
