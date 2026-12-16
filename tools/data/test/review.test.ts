import { cpSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveReviewer } from '../src/apply';
import { buildReviewPack, confirmations, diffRecords, reviewMarkdown } from '../src/review';
import { REPO_ROOT } from '../src/run';
import { tempDir } from './helpers';

describe('review pack', () => {
  it('diffs leaves and ignores traitReview', () => {
    expect(
      diffRecords({ a: { b: 1, c: [1, 2] }, traitReview: { x: 1 } }, { a: { b: 2, c: [1, 2] } }),
    ).toEqual([{ path: 'a.b', before: 1, after: 2 }]);
  });

  it('simulates the apply on a copy and reports changed plants, confirmations and skips', async () => {
    const root = tempDir('fstg-review-test-');
    const src = join(REPO_ROOT, 'regions', 'us-mi-se');
    const dir = join(root, 'regions', 'us-mi-se');
    mkdirSync(join(dir, 'data-loop', 'proposals'), { recursive: true });
    cpSync(join(src, 'species.json'), join(dir, 'species.json'));
    cpSync(join(src, 'evidence'), join(dir, 'evidence'), { recursive: true });
    cpSync(
      join(src, 'data-loop', 'proposals', '2026-12-16.json'),
      join(dir, 'data-loop', 'proposals', '2026-12-16.json'),
    );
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
