/**
 * A plant someone added for their own garden ("Add a plant"). It lives in the project file
 * only, never in a region pack: it is unreviewed, never counted as native, and its safety
 * (toxic / edible) is never checked. Traits are whatever the gardener typed.
 */
import { Type, type Static } from '@sinclair/typebox';
import { HexColour, LightLevel, Moisture, Month, Obj, SoilTexture } from './common';
import { PlantKind } from './species';

/** `user:` plus a lower-case slug of the common name, e.g. "user:blue-false-indigo". */
export const UserPlantId = Type.String({
  pattern: '^user:[a-z0-9][a-z0-9._-]{0,58}$',
  description: 'user: plus a lower-case slug',
});

export const UserPlant = Obj({
  id: UserPlantId,
  commonName: Type.String({ minLength: 1, maxLength: 80 }),
  scientificName: Type.Optional(Type.String({ maxLength: 120 })),
  kind: PlantKind,
  /** Mature height and spread, metres. */
  height: Type.Number({ minimum: 0, maximum: 60 }),
  spread: Type.Number({ minimum: 0, maximum: 40 }),
  light: Type.Array(LightLevel, { minItems: 1, uniqueItems: true }),
  water: Type.Array(Moisture, { minItems: 1, uniqueItems: true }),
  /** Soils it takes; empty = not given. */
  soil: Type.Array(SoilTexture, { uniqueItems: true }),
  bloomMonths: Type.Array(Month, { uniqueItems: true }),
  bloomColour: HexColour,
  notes: Type.Optional(Type.String({ maxLength: 1000 })),
  /** A small picture from this device (data: URL); it is never uploaded. */
  photo: Type.Optional(Type.String({ maxLength: 600_000, pattern: '^data:image/' })),
});
export type UserPlant = Static<typeof UserPlant>;
