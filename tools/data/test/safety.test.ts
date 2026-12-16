import { describe, expect, it } from 'vitest';
import { allowedRecordFields, checkRights, loadRights } from '../src/rights';
import { validateSafety } from '../src/validate';

const rec = (over: Record<string, unknown> = {}) => ({
  id: 'x',
  toxic: { toxic: null as boolean | null, note: 'Not checked yet.', src: 'estimate' },
  edible: { edible: null as boolean | null, note: 'Not checked yet.', src: 'estimate' },
  ...over,
});

describe('safety validator', () => {
  it('rejects toxic:false without a high-confidence source', () => {
    const bad = validateSafety([rec({ toxic: { toxic: false, src: 'estimate' } })]);
    expect(bad.map((i) => i.problem).join()).toMatch(/without a high-confidence source/);
    const medium = validateSafety([
      rec({
        toxic: { toxic: false, src: 'fstg-garden-dossier-2026-12' },
        fieldCitations: {
          'toxic.toxic': { confidence: 'medium', src: 'fstg-garden-dossier-2026-12' },
        },
      }),
    ]);
    expect(medium).toHaveLength(1);
    const ok = validateSafety([
      rec({
        toxic: { toxic: false, src: 'fstg-garden-dossier-2026-12' },
        fieldCitations: {
          'toxic.toxic': { confidence: 'high', src: 'fstg-garden-dossier-2026-12' },
        },
      }),
    ]);
    expect(ok).toEqual([]);
  });

  it('unknown toxicity must read "Not checked yet"', () => {
    expect(
      validateSafety([rec({ toxic: { toxic: null, note: 'Safe', src: 'estimate' } })]),
    ).toHaveLength(1);
    expect(validateSafety([rec()])).toEqual([]);
  });

  it('edible:true needs a high source and a do-not-forage note (new records)', () => {
    const e = rec({ edible: { edible: true, note: 'Berries.', src: 'estimate' } });
    expect(validateSafety([e], { checkEdible: true }).length).toBe(2);
    const ok = rec({
      edible: {
        edible: true,
        note: 'Ripe berries, fresh or cooked. Do not forage without expert ID.',
        src: 'fstg-garden-dossier-2026-12',
      },
      fieldCitations: {
        'edible.edible': { confidence: 'high', src: 'fstg-garden-dossier-2026-12' },
      },
    });
    expect(validateSafety([ok], { checkEdible: true })).toEqual([]);
  });
});

describe('rights: approved data-loop-4 entries', () => {
  const ledger = loadRights();
  it('Harvard Herbaria is CC BY 4.0 and allows facet and county-field record reads only', () => {
    expect(
      checkRights(ledger, 'gbif-harvard-herbaria', 'distribution.countyVoucherCount', 'api-facet')
        .allowed,
    ).toBe(true);
    expect(
      checkRights(ledger, 'gbif-harvard-herbaria', 'distribution.countyVoucherCount', 'api-records')
        .allowed,
    ).toBe(true);
    expect(allowedRecordFields(ledger, 'gbif-harvard-herbaria')).toEqual([
      'stateProvince',
      'county',
      'license',
    ]);
    expect(allowedRecordFields(ledger, 'gbif-mich-herbarium')).toEqual([]);
    expect(
      checkRights(ledger, 'gbif-mich-herbarium', 'distribution.countyVoucherCount', 'api-records')
        .allowed,
    ).toBe(false);
  });
  it('Silvics (federal PD) is allowed for tree shade tolerance; the dossier source is CC0', () => {
    expect(checkRights(ledger, 'usfs-silvics', 'light.shadeTolerance').allowed).toBe(true);
    expect(checkRights(ledger, 'fstg-garden-dossier-2026-12', 'toxic.toxic').allowed).toBe(true);
    expect(checkRights(ledger, 'fstg-garden-dossier-2026-12', 'nativity').allowed).toBe(false);
  });
  it('no recordFields ever include coordinates', () => {
    for (const d of ledger.datasets)
      for (const f of d.recordFields ?? []) expect(f).not.toMatch(/lat|lon|coord|geo|locality/i);
  });
});
