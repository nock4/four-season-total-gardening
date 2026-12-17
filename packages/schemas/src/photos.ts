import { Type, type Static } from '@sinclair/typebox';
import { Id, Obj, schemaHeader } from './common';

/**
 * One plant photo in a region pack (`photos/credits.json`). Kept out of species.json so
 * the data loop's species diffs stay clean; the app joins photos to species by id.
 * Paths are relative to the pack's `photos/` folder.
 */
export const SpeciesPhoto = Obj({
  role: Type.Union([Type.Literal('primary'), Type.Literal('secondary')]),
  file: Type.String({ pattern: '^[a-z0-9-]+/[12]\\.webp$' }),
  thumb: Type.String({ pattern: '^[a-z0-9-]+/[12]-thumb\\.webp$' }),
  width: Type.Integer({ minimum: 1 }),
  height: Type.Integer({ minimum: 1 }),
  alt: Type.String({ minLength: 3 }),
  /** Person (or institution) for the short credit line. */
  author: Type.String({ minLength: 1 }),
  /** Full attribution exactly as the source asks for it. */
  credit: Type.String({ minLength: 1 }),
  license: Type.Union([
    Type.Literal('CC0-1.0'),
    Type.Literal('CC-BY-4.0'),
    Type.Literal('CC-BY-3.0'),
    Type.Literal('CC-BY-2.0'),
    Type.Literal('US-PD-federal'),
    Type.Literal('PD'),
  ]),
  licenseUrl: Type.String({ format: 'uri' }),
  /** Display name of the source, e.g. "iNaturalist". */
  source: Type.String(),
  /** Rights ledger dataset id (tools/data/rights.yaml). */
  dataset: Id,
  /** Observation or file page. */
  sourceUrl: Type.String({ format: 'uri' }),
  /** The image file that was downloaded. */
  originalUrl: Type.String({ format: 'uri' }),
  retrieved: Type.String({ format: 'date' }),
  sha256: Type.String({ pattern: '^[0-9a-f]{64}$' }),
  thumbSha256: Type.String({ pattern: '^[0-9a-f]{64}$' }),
});
export type SpeciesPhoto = Static<typeof SpeciesPhoto>;

export const PhotoCredits = Obj(
  {
    ...schemaHeader('fstg.photo-credits'),
    packId: Id,
    generated: Type.String({ format: 'date' }),
    photos: Type.Record(Id, Type.Array(SpeciesPhoto, { maxItems: 2 })),
  },
  {
    $id: 'https://fstg.dev/schemas/photo-credits.v1.json',
    title: 'FSTG region pack photo credits v1',
  },
);
export type PhotoCredits = Static<typeof PhotoCredits>;
