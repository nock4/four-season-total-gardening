import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { photoCredits, species } from '@fstg/region-us-mi-se';
import { photoAltText, photoCreditText, photoUrl } from '../src/core/card';

const PHOTOS = join(import.meta.dirname, '..', '..', '..', 'regions', 'us-mi-se', 'photos');

describe('plant card photos', () => {
  it('credit line: "Photo: <author>, <licence short> via <source>"', () => {
    expect(
      photoCreditText({ author: 'Jane Doe', license: 'CC-BY-4.0', source: 'iNaturalist' }),
    ).toBe('Photo: Jane Doe, CC BY 4.0 via iNaturalist');
    expect(photoCreditText({ author: 'J', license: 'CC0-1.0', source: 'iNaturalist' })).toBe(
      'Photo: J, CC0 via iNaturalist',
    );
    expect(
      photoCreditText({ author: 'K', license: 'CC-BY-2.0', source: 'Wikimedia Commons' }),
    ).toBe('Photo: K, CC BY 2.0 via Wikimedia Commons');
    expect(photoCreditText({ author: 'L', license: 'PD', source: 'Wikimedia Commons' })).toBe(
      'Photo: L, public domain via Wikimedia Commons',
    );
  });

  it('alt text is "<common name> (<latin>)" and urls sit next to the app', () => {
    expect(photoAltText({ commonName: 'Wild bergamot', scientificName: 'Monarda fistulosa' })).toBe(
      'Wild bergamot (Monarda fistulosa)',
    );
    expect(photoUrl('wild-bergamot/1.webp')).toBe('./photos/wild-bergamot/1.webp');
  });

  it('every pack photo belongs to a pack species, has a credit and its files exist', () => {
    const ids = new Set(species.map((s) => s.id));
    for (const [id, list] of Object.entries(photoCredits.photos)) {
      expect(ids.has(id), id).toBe(true);
      expect(list[0]!.role).toBe('primary');
      for (const p of list) {
        expect(p.author.trim().length).toBeGreaterThan(0);
        expect(existsSync(join(PHOTOS, p.file)), p.file).toBe(true);
        expect(existsSync(join(PHOTOS, p.thumb)), p.thumb).toBe(true);
      }
    }
  });
});
