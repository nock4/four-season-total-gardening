import { Type, type Static } from '@sinclair/typebox';
import { Id, LightLevel, Moisture, NonNegMetres, Obj, SoilTexture, schemaHeader } from './common';

export const Style = Obj(
  {
    ...schemaHeader('fstg.style'),
    id: Id,
    name: Type.String(),
    promise: Type.String({ description: 'One plain sentence: what this style gives you' }),
    eligible: Obj({
      light: Type.Array(LightLevel, { minItems: 1 }),
      moisture: Type.Array(Moisture, { minItems: 1 }),
      textures: Type.Optional(Type.Array(SoilTexture)),
    }),
    /** Share of bed area by layer; basis is the planted bed area. Sums to 1. */
    fractions: Obj({
      matrix: Type.Number({ minimum: 0, maximum: 1 }),
      drifts: Type.Number({ minimum: 0, maximum: 1 }),
      woody: Type.Number({ minimum: 0, maximum: 1 }),
      basis: Type.Literal('bed-area'),
    }),
    matrixSpecies: Type.Array(Id, { minItems: 1 }),
    pools: Type.Array(
      Obj({
        role: Type.String(),
        weight: Type.Number({ minimum: 0 }),
        species: Type.Array(Id, { minItems: 1 }),
      }),
      { minItems: 1 },
    ),
    scatterSpecies: Type.Array(Id, { default: [] }),
    drifts: Obj({
      minPlants: Type.Integer({ minimum: 1 }),
      maxPlants: Type.Integer({ minimum: 1 }),
      rowSpacing: NonNegMetres,
      rowWidth: NonNegMetres,
      shape: Type.Union([Type.Literal('ribbons'), Type.Literal('bands'), Type.Literal('clusters')]),
    }),
    pathWidth: NonNegMetres,
    maintenance: Type.Union([Type.Literal('low'), Type.Literal('medium'), Type.Literal('high')]),
    keyPlants: Type.Array(Obj({ id: Id, reason: Type.String() })),
    watchOut: Type.Optional(Type.String()),
    exclusions: Type.Array(Type.String(), { default: [] }),
  },
  { $id: 'https://fstg.dev/schemas/style.v1.json', title: 'FSTG style v1' },
);
export type Style = Static<typeof Style>;

export const ObjectCategory = Type.Union(
  [
    'bench',
    'path',
    'patio',
    'fence',
    'screen',
    'edging',
    'boulder',
    'birdbath',
    'rainbarrel',
    'sign',
    'raisedbed',
    'trellis',
    'light',
    'table',
    'other',
  ].map((k) => Type.Literal(k)),
);

export const ObjectType = Obj(
  {
    ...schemaHeader('fstg.object-type'),
    id: Id,
    name: Type.String(),
    category: ObjectCategory,
    footprint: Obj({
      shape: Type.Union([Type.Literal('rect'), Type.Literal('circle'), Type.Literal('line')]),
      width: NonNegMetres,
      depth: NonNegMetres,
      height: NonNegMetres,
    }),
    params: Type.Array(
      Obj({
        name: Id,
        kind: Type.Union([Type.Literal('number'), Type.Literal('enum')]),
        default: Type.Union([Type.Number(), Type.String()]),
        min: Type.Optional(Type.Number()),
        max: Type.Optional(Type.Number()),
        options: Type.Optional(Type.Array(Type.String())),
      }),
      { default: [] },
    ),
    render: Obj({
      primitive: Type.Union(
        ['box', 'cylinder', 'sphere', 'slab', 'glb'].map((k) => Type.Literal(k)),
      ),
      colour: Type.String(),
      url: Type.Optional(Type.String()),
    }),
    blocksPlanting: Type.Boolean(),
  },
  { $id: 'https://fstg.dev/schemas/object-type.v1.json', title: 'FSTG object type v1' },
);
export type ObjectType = Static<typeof ObjectType>;

/** Editable local rules. Every rule is labelled "check your city". */
export const RegionRule = Type.Union([
  Obj({
    id: Id,
    kind: Type.Literal('overheadWireBands'),
    label: Type.String(),
    checkYourCity: Type.Literal(true),
    note: Type.String(),
    /** Within `within` metres of a wire, mature height must be <= `maxHeight`. Checked in order. */
    bands: Type.Array(Obj({ within: NonNegMetres, maxHeight: NonNegMetres }), { minItems: 1 }),
  }),
  Obj({
    id: Id,
    kind: Type.Literal('sightZoneHeight'),
    label: Type.String(),
    checkYourCity: Type.Literal(true),
    note: Type.String(),
    /** Default max plant height inside a sight zone when the zone gives none. */
    maxHeight: NonNegMetres,
    /** Suggested triangle leg along each road/drive edge for auto-drawn zones. */
    triangleLeg: NonNegMetres,
  }),
  Obj({
    id: Id,
    kind: Type.Literal('roadEdgeHeight'),
    label: Type.String(),
    checkYourCity: Type.Literal(true),
    note: Type.String(),
    /** Plants taller than maxHeight should stay `depth` metres back from the road edge. */
    depth: NonNegMetres,
    maxHeight: NonNegMetres,
  }),
]);
export type RegionRule = Static<typeof RegionRule>;

export const SourceDef = Obj({
  id: Id,
  name: Type.String(),
  url: Type.Optional(Type.String()),
  license: Type.String(),
  note: Type.Optional(Type.String()),
});

export const RegionPack = Obj(
  {
    ...schemaHeader('fstg.region-pack'),
    packId: Id,
    /** Other ids this pack answers to (e.g. "us-mi" for a pack that grew statewide). */
    aliases: Type.Optional(Type.Array(Id, { uniqueItems: true })),
    name: Type.String(),
    packVersion: Type.String({ pattern: '^\\d+\\.\\d+\\.\\d+$' }),
    revised: Type.String({ format: 'date' }),
    coverage: Obj({
      country: Type.String(),
      state: Type.String(),
      counties: Type.Array(Type.String()),
      scope: Type.String(),
      /** Named parts of the coverage area, each a county list (e.g. Upper Peninsula). */
      subAreas: Type.Optional(
        Type.Array(Obj({ id: Id, name: Type.String(), counties: Type.Array(Type.String()) })),
      ),
    }),
    climate: Obj({ hardinessZones: Type.Array(Type.String()), calendarBasis: Type.String() }),
    units: Type.Literal('m'),
    currency: Type.String(),
    maintainers: Type.Array(Type.String()),
    license: Obj({ code: Type.String(), data: Type.String() }),
    sources: Type.Array(SourceDef, { minItems: 1 }),
    files: Obj({
      species: Type.String(),
      styles: Type.String(),
      rules: Type.String(),
      objects: Type.Optional(Type.String()),
    }),
  },
  { $id: 'https://fstg.dev/schemas/region-pack.v1.json', title: 'FSTG region pack manifest v1' },
);
export type RegionPack = Static<typeof RegionPack>;
