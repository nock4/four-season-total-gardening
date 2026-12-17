import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { PhotoCredits } from '../../../packages/schemas/src/index';
import { choose, speciesQuery } from '../src/cli/photos';
import {
  IMAGE_LICENSE_URL,
  isAllowedImageLicense,
  normalizeImageLicense,
  photoCreditLine,
} from '../src/photos/licence';
import {
  authorFromAttribution,
  stripHtml,
  usableSize,
  type PhotoCandidate,
} from '../src/photos/sources';
import { validatePhotoCredits } from '../src/photos/store';
import { loadRights, parseRights } from '../src/rights';

const PACK = join(import.meta.dirname, '..', '..', '..', 'regions', 'us-mi-se');
const PHOTOS = join(PACK, 'photos');

describe('image licence filter', () => {
  it('accepts CC0, CC BY 2.0/3.0/4.0 and public domain', () => {
    expect(normalizeImageLicense('cc0')).toBe('CC0-1.0');
    expect(normalizeImageLicense('CC0-1.0')).toBe('CC0-1.0');
    expect(normalizeImageLicense('cc-by')).toBe('CC-BY-4.0');
    expect(normalizeImageLicense('CC BY 4.0')).toBe('CC-BY-4.0');
    expect(normalizeImageLicense('CC BY 3.0')).toBe('CC-BY-3.0');
    expect(normalizeImageLicense('CC BY 2.0')).toBe('CC-BY-2.0');
    expect(normalizeImageLicense('https://creativecommons.org/licenses/by/4.0/')).toBe('CC-BY-4.0');
    expect(normalizeImageLicense('Public domain')).toBe('PD');
    expect(normalizeImageLicense('US-PD-federal')).toBe('US-PD-federal');
  });

  it('rejects NC, ND, SA, all rights reserved and anything unknown', () => {
    for (const bad of [
      'cc-by-nc',
      'cc-by-sa',
      'cc-by-nd',
      'cc-by-nc-sa',
      'cc-by-nc-nd',
      'CC BY-SA 4.0',
      'CC BY-SA 3.0',
      'CC BY-NC 4.0',
      'https://creativecommons.org/licenses/by-sa/4.0/',
      'https://creativecommons.org/licenses/by-nc/4.0/',
      'All rights reserved',
      'GFDL',
      'CC BY 2.5',
      'CC BY 1.0',
      'Attribution',
      '',
      null,
      undefined,
    ]) {
      expect(isAllowedImageLicense(bad), String(bad)).toBe(false);
    }
  });
});

describe('credits', () => {
  it('formats the card credit line', () => {
    expect(
      photoCreditLine({ author: 'Jane Doe', license: 'CC-BY-4.0', source: 'iNaturalist' }),
    ).toBe('Photo: Jane Doe, CC BY 4.0 via iNaturalist');
    expect(photoCreditLine({ author: 'A B', license: 'CC0-1.0', source: 'iNaturalist' })).toBe(
      'Photo: A B, CC0 via iNaturalist',
    );
    expect(photoCreditLine({ author: 'USFWS', license: 'PD', source: 'Wikimedia Commons' })).toBe(
      'Photo: USFWS, public domain via Wikimedia Commons',
    );
  });

  it('reads the author out of iNaturalist attribution strings', () => {
    expect(authorFromAttribution('(c) Joseph D Kurtz, some rights reserved (CC BY)', 'x')).toBe(
      'Joseph D Kurtz',
    );
    expect(authorFromAttribution('(c) someone, no rights reserved (CC0)', 'x')).toBe('someone');
    expect(authorFromAttribution('odd', 'fallback')).toBe('fallback');
    expect(stripHtml('<a href="x">Jane &amp; Co</a>')).toBe('Jane & Co');
  });

  it('size and aspect checks', () => {
    expect(usableSize(2048, 1365)).toBe(true);
    expect(usableSize(300, 200)).toBe(false);
    expect(usableSize(3000, 800)).toBe(false);
  });
});

const cand = (
  n: number,
  observer: string,
  extra: Partial<PhotoCandidate> = {},
): PhotoCandidate => ({
  key: `inat-photo:${n}`,
  obsKey: `inat-obs:${n}`,
  dataset: 'inaturalist-photos',
  source: 'iNaturalist',
  imageUrl: `https://example.org/${n}.jpg`,
  sourceUrl: `https://www.inaturalist.org/observations/${n}`,
  author: observer,
  credit: `(c) ${observer}, some rights reserved (CC BY)`,
  license: 'CC-BY-4.0',
  observer,
  width: 1024,
  height: 768,
  phenology: '',
  where: 'Michigan',
  ...extra,
});

describe('choosing photos', () => {
  it('primary first; secondary prefers fruit, then another observer; skips honoured', () => {
    const a = cand(1, 'ann');
    const b = cand(2, 'ann');
    const c = cand(3, 'bob');
    const f = cand(4, 'cy', { phenology: 'fruiting' });
    expect(choose([a, b, c], [f], new Set(), 2).map((x) => x.key)).toEqual([a.key, f.key]);
    expect(choose([a, b, c], [], new Set(), 2).map((x) => x.key)).toEqual([a.key, c.key]);
    expect(choose([a, b], [], new Set(), 2).map((x) => x.key)).toEqual([a.key, b.key]);
    expect(choose([a, b, c], [], new Set(['inat-obs:1']), 1).map((x) => x.key)).toEqual([b.key]);
    expect(choose([a], [], new Set([a.key]), 2)).toEqual([]);
  });

  it('flowering for blooming herbs, not for ferns or conifers; fruit for woody plants', () => {
    const herb = {
      id: 'h',
      commonName: 'H',
      scientificName: 'A b',
      form: { kind: 'forb', evergreen: false },
      bloom: { months: [6] },
    };
    const fern = { ...herb, form: { kind: 'fern', evergreen: false } };
    const pine = { ...herb, form: { kind: 'tree', evergreen: true } };
    const shrub = { ...herb, form: { kind: 'shrub', evergreen: false } };
    expect(speciesQuery(herb)).toMatchObject({ flowering: true, fruiting: false });
    expect(speciesQuery(fern)).toMatchObject({ flowering: false });
    expect(speciesQuery(pine)).toMatchObject({ flowering: false, fruiting: false });
    expect(speciesQuery(shrub)).toMatchObject({ flowering: true, fruiting: true });
  });
});

describe('rights ledger: image datasets', () => {
  const ledger = loadRights();
  it('lists iNaturalist and Commons photos for images only, never NC/ND/SA', () => {
    for (const id of ['inaturalist-photos', 'wikimedia-commons-photos']) {
      const d = ledger.datasets.find((x) => x.id === id)!;
      expect(d.status).toBe('use');
      expect(d.fields).toEqual(['image']);
      expect(d.imageLicenses!.every((l) => isAllowedImageLicense(l))).toBe(true);
    }
  });
  it('rejects an image dataset with an SA licence or mixed fields', () => {
    const base = `version: 1\nupdated: 2026-12-17\ndatasets:\n  - id: x\n    title: X\n    publisher: P\n    access: api\n    url: https://x.org\n    license: per-image\n    licenseUrl: https://x.org\n    status: use\n    credit: c\n`;
    expect(() =>
      parseRights(`${base}    fields: [image]\n    imageLicenses: [CC-BY-SA-4.0]\n`),
    ).toThrow();
    expect(() =>
      parseRights(`${base}    fields: [image, soil.ph]\n    imageLicenses: [CC0-1.0]\n`),
    ).toThrow();
    expect(() => parseRights(`${base}    fields: [image]\n`)).toThrow();
    expect(
      parseRights(`${base}    fields: [image]\n    imageLicenses: [CC0-1.0]\n`).datasets[0]!
        .imageLicenses,
    ).toEqual(['CC0-1.0']);
  });
});

describe('photo credits validator', () => {
  const ledger = loadRights();
  const credits = JSON.parse(readFileSync(join(PHOTOS, 'credits.json'), 'utf8')) as PhotoCredits;
  const species = (
    JSON.parse(readFileSync(join(PACK, 'species.json'), 'utf8')) as { id: string }[]
  ).map((s) => s.id);

  it('the committed pack photos are valid (credit, licence, files, sha256, size, no EXIF)', () => {
    expect(validatePhotoCredits(credits, PHOTOS, species, ledger)).toEqual([]);
    expect(Object.keys(credits.photos).length).toBeGreaterThan(0);
  });

  const tmp = mkdtempSync(join(tmpdir(), 'fstg-photos-'));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  it('catches a bad licence, missing credit, missing file and a sha mismatch', () => {
    const [id, list] = Object.entries(credits.photos)[0]!;
    cpSync(join(PHOTOS, id), join(tmp, id), { recursive: true });
    const one: PhotoCredits = { ...credits, photos: { [id]: structuredClone(list) } };
    expect(validatePhotoCredits(one, tmp, species, ledger)).toEqual([]);

    const nc = structuredClone(one);
    (nc.photos[id]![0] as { license: string }).license = 'CC-BY-NC-4.0';
    expect(validatePhotoCredits(nc, tmp, species, ledger).join('\n')).toMatch(/schema/);

    const v3 = structuredClone(one);
    v3.photos[id]![0]!.license = 'CC-BY-3.0';
    v3.photos[id]![0]!.licenseUrl = IMAGE_LICENSE_URL['CC-BY-3.0'];
    if (v3.photos[id]![0]!.dataset === 'inaturalist-photos')
      expect(validatePhotoCredits(v3, tmp, species, ledger).join('\n')).toMatch(
        /not allowed for dataset/,
      );

    const noCredit = structuredClone(one);
    noCredit.photos[id]![0]!.credit = ' ';
    expect(validatePhotoCredits(noCredit, tmp, species, ledger).join('\n')).toMatch(
      /missing credit/,
    );

    const wrongSpecies = { ...one, photos: { 'not-a-plant': one.photos[id]! } };
    expect(validatePhotoCredits(wrongSpecies, tmp, species, ledger).join('\n')).toMatch(
      /not a species/,
    );

    writeFileSync(join(tmp, list[0]!.file), Buffer.from('RIFF0000WEBPVP8 tampered'));
    expect(validatePhotoCredits(one, tmp, species, ledger).join('\n')).toMatch(/sha256 mismatch/);

    rmSync(join(tmp, list[0]!.thumb));
    expect(validatePhotoCredits(one, tmp, species, ledger).join('\n')).toMatch(/missing file/);
  });
});
