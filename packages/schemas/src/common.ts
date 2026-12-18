import {
  Type,
  type Static,
  type TSchema,
  type TProperties,
  type ObjectOptions,
} from '@sinclair/typebox';

/** Closed object: unknown fields are rejected everywhere. */
export const Obj = <T extends TProperties>(props: T, opts: ObjectOptions = {}) =>
  Type.Object(props, { additionalProperties: false, ...opts });

export const Id = Type.String({
  pattern: '^(user:)?[a-z0-9][a-z0-9._-]{0,63}$',
  description:
    'Lower-case id: letters, digits, dot, dash, underscore; max 64 chars. Plants a gardener added start with user:.',
});
export type Id = Static<typeof Id>;

/** Metres. Plan coordinates: x grows east, y grows south (screen-like, north is up on plans). */
export const Metres = Type.Number({ description: 'Length in metres' });
export const NonNegMetres = Type.Number({ minimum: 0, description: 'Length in metres, >= 0' });
export const Vec2 = Type.Tuple([Metres, Metres], {
  description: '[x, y] in metres; x east, y south',
});
export type Vec2 = Static<typeof Vec2>;
export const Polygon = Type.Array(Vec2, {
  minItems: 3,
  description: 'Closed ring (first point not repeated), metres',
});
export type Polygon = Static<typeof Polygon>;
export const Polyline = Type.Array(Vec2, { minItems: 2, description: 'Open line, metres' });
export type Polyline = Static<typeof Polyline>;
export const Month = Type.Integer({ minimum: 1, maximum: 12 });
export const HexColour = Type.String({ pattern: '^#[0-9a-fA-F]{6}$' });
export const Level3 = Type.Union([
  Type.Literal('low'),
  Type.Literal('medium'),
  Type.Literal('high'),
]);
export type Level3 = Static<typeof Level3>;

export const LightLevel = Type.Union([
  Type.Literal('full'),
  Type.Literal('part'),
  Type.Literal('shade'),
]);
export type LightLevel = Static<typeof LightLevel>;
export const Moisture = Type.Union([
  Type.Literal('dry'),
  Type.Literal('medium'),
  Type.Literal('wet'),
]);
export type Moisture = Static<typeof Moisture>;
export const SoilTexture = Type.Union([
  Type.Literal('sand'),
  Type.Literal('loam'),
  Type.Literal('clay'),
]);
export type SoilTexture = Static<typeof SoilTexture>;
export const Drainage = Type.Union([
  Type.Literal('well'),
  Type.Literal('moderate'),
  Type.Literal('poor'),
]);
export type Drainage = Static<typeof Drainage>;

/**
 * Source reference for a trait: a source id declared in the region pack manifest
 * (e.g. "usda-plants", "michigan-flora", "fstg-kit"), or the literal "estimate".
 */
export const Src = Type.String({
  pattern: '^(estimate|[a-z0-9][a-z0-9-]*)$',
  description: 'Source id from the pack manifest, or "estimate"',
});

export const schemaHeader = <N extends string>(name: N) =>
  ({
    schema: Type.Literal(name),
    version: Type.Literal(1),
  }) as const;

export type AnySchema = TSchema;
