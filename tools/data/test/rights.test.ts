import { describe, expect, it } from 'vitest';
import { checkRights, loadRights, normalizeLicense, parseRights } from '../src/rights';
import { parseYaml } from '../src/yaml';

const ledger = loadRights();

function one(license: string, licenseUrl: string, extra = '') {
  return parseRights(`version: 1
updated: 2026-12-16
datasets:
  - id: x
    title: X
    publisher: P
    access: api
    url: https://example.org/
    license: ${license}
    licenseUrl: ${licenseUrl}
    fields: [a.b]
    status: use
    credit: X credit
${extra}`);
}

describe('rights allowlist', () => {
  it('parses the committed rights.yaml with unique ids and credits', () => {
    expect(ledger.datasets.length).toBeGreaterThan(10);
    for (const d of ledger.datasets) expect(d.credit.length).toBeGreaterThan(5);
  });

  it('allows a listed federal field', () => {
    const d = checkRights(ledger, 'usace-nwpl-2022', 'water.wetlandIndicator', 'archive');
    expect(d.allowed).toBe(true);
  });

  it('denies unknown datasets and unlisted fields (fails closed)', () => {
    expect(checkRights(ledger, 'nope', 'soil.ph').allowed).toBe(false);
    expect(checkRights(ledger, 'usace-nwpl-2022', 'soil.ph').allowed).toBe(false);
    expect(checkRights(ledger, 'usace-nwpl-2022', 'water.wetlandIndicator', 'api').allowed).toBe(
      false,
    );
  });

  it('denies NC, ND and SA licences even if mislabelled as use', () => {
    for (const lic of ['CC-BY-NC-4.0', 'CC-BY-ND-4.0', 'CC-BY-SA-4.0', 'CC-BY-NC-SA-4.0']) {
      const l = one(lic, 'https://creativecommons.org/licenses/by/4.0/legalcode');
      const d = checkRights(l, 'x', 'a.b');
      expect(d.allowed, lic).toBe(false);
    }
  });

  it('denies link/ref datasets such as MICH and Michigan Flora', () => {
    expect(
      checkRights(ledger, 'gbif-mich-herbarium', 'distribution.countyVoucherCount').allowed,
    ).toBe(false);
    expect(checkRights(ledger, 'michigan-flora', 'nativity').reason).toMatch(/link-only/);
    expect(checkRights(ledger, 'ladybird-npin', 'soil.ph').allowed).toBe(false);
  });

  it('denies a licence URL that does not match the licence id', () => {
    const l = one('CC0-1.0', 'https://creativecommons.org/licenses/by-nc/4.0/legalcode');
    expect(checkRights(l, 'x', 'a.b').reason).toMatch(/URL/);
  });

  it('denies licence drift observed at fetch time', () => {
    const d = checkRights(
      ledger,
      'gbif-cmu-herbarium',
      'distribution.countyVoucherCount',
      'api-facet',
      'CC_BY_NC_4_0',
    );
    expect(d.allowed).toBe(false);
    expect(d.reason).toMatch(/drift/);
    const ok = checkRights(
      ledger,
      'gbif-nybg-herbarium',
      'distribution.countyVoucherCount',
      'api-facet',
      'CC0_1_0',
    );
    expect(ok.allowed).toBe(true);
  });

  it('rejects malformed ledgers instead of guessing', () => {
    expect(() => parseRights('version: 1\ndatasets: nope\n')).toThrow();
    expect(() => one('CC0-1.0', '')).toThrow();
  });

  it('normalises GBIF licence enums and URLs', () => {
    expect(normalizeLicense('CC0_1_0')).toBe('CC0-1.0');
    expect(normalizeLicense('http://creativecommons.org/licenses/by/4.0/legalcode')).toBe(
      'CC-BY-4.0',
    );
    expect(normalizeLicense('CC_BY_NC_4_0')).toBe('CC-BY-NC-4.0');
    expect(normalizeLicense('whatever')).toMatch(/^unrecognised/);
  });
});

describe('yaml subset', () => {
  it('reads maps, block and flow sequences, quotes and comments', () => {
    const v = parseYaml(`a: 1 # c
b: 'it''s'
c: [x, "y z"]
d:
  - p: 1
    q: [r]
  - s
e:
  f: true
`);
    expect(v).toEqual({
      a: 1,
      b: "it's",
      c: ['x', 'y z'],
      d: [{ p: 1, q: ['r'] }, 's'],
      e: { f: true },
    });
  });
  it('throws on tabs and duplicate keys', () => {
    expect(() => parseYaml('a:\t1')).toThrow();
    expect(() => parseYaml('a: 1\na: 2')).toThrow();
  });
});
