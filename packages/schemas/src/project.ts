import { Type, type Static } from '@sinclair/typebox';
import {
  Drainage,
  Id,
  Metres,
  Moisture,
  NonNegMetres,
  Obj,
  Polygon,
  Polyline,
  SoilTexture,
  Vec2,
  schemaHeader,
} from './common';
import { UserPlant } from './userPlant';

const Opening = Obj({ id: Id, at: Vec2, width: Type.Optional(NonNegMetres) });

export const House = Obj({
  footprint: Polygon,
  height: Type.Optional(NonNegMetres),
  doors: Type.Array(Opening, { default: [] }),
  windows: Type.Array(
    Obj({
      id: Id,
      at: Vec2,
      width: Type.Optional(NonNegMetres),
      sill: Type.Optional(NonNegMetres),
    }),
    { default: [] },
  ),
});

export const HardscapeKind = Type.Union(
  ['drive', 'walk', 'patio', 'stoop', 'gravel', 'deck', 'street', 'other'].map((k) =>
    Type.Literal(k),
  ),
);
export const Hardscape = Obj({ id: Id, kind: HardscapeKind, polygon: Polygon });

export const ExistingTree = Obj({
  id: Id,
  speciesId: Type.Optional(Id),
  at: Vec2,
  crownDiameter: NonNegMetres,
  height: Type.Optional(NonNegMetres),
  remove: Type.Optional(Type.Boolean({ description: 'Planned for removal' })),
});

export const Utility = Obj({
  id: Id,
  kind: Type.Union([
    Type.Literal('overheadWire'),
    Type.Literal('buriedLine'),
    Type.Literal('pole'),
  ]),
  line: Type.Optional(Polyline),
  at: Type.Optional(Vec2),
  height: Type.Optional(NonNegMetres),
  note: Type.Optional(Type.String()),
});

export const SightZone = Obj({ id: Id, polygon: Polygon, maxHeight: NonNegMetres });
export const GroundZone = Obj({
  id: Id,
  polygon: Polygon,
  kind: Type.Union([Type.Literal('low'), Type.Literal('slope'), Type.Literal('high')]),
  note: Type.Optional(Type.String()),
});
export const SunZone = Obj({
  id: Id,
  polygon: Polygon,
  sunHours: Type.Number({ minimum: 0, maximum: 16 }),
});
export const SoilZone = Obj({
  id: Id,
  polygon: Polygon,
  texture: SoilTexture,
  drainage: Type.Optional(Drainage),
  ph: Type.Optional(Type.Number({ minimum: 3, maximum: 10 })),
});
export const MoistureZone = Obj({ id: Id, polygon: Polygon, moisture: Moisture });

/**
 * A picture under the plan to trace over: an aerial photo or the owner's own photo or
 * survey. The picture itself, and where on Earth it is, stay on the device (IndexedDB,
 * under `imageKey`); `geo` and `image` only appear in a file the owner exported with
 * "include aerial photo and location" ticked.
 */
export const Backdrop = Obj({
  id: Id,
  kind: Type.Union([Type.Literal('aerial'), Type.Literal('photo')]),
  /** Key of the picture in this device's storage. */
  imageKey: Type.String({ maxLength: 120 }),
  /** Picture size in pixels. */
  widthPx: Type.Integer({ minimum: 1, maximum: 20000 }),
  heightPx: Type.Integer({ minimum: 1, maximum: 20000 }),
  /** Ground size of one picture pixel, metres (project units are metres). */
  mPerPx: Type.Number({ exclusiveMinimum: 0, maximum: 100 }),
  /** Radians, counter-clockwise on the plan; 0 = north up for an aerial. */
  rotation: Type.Number({ minimum: -7, maximum: 7 }),
  /** Where the picture's centre sits on the plan, metres. */
  offset: Vec2,
  opacity: Type.Number({ minimum: 0, maximum: 1 }),
  locked: Type.Boolean(),
  hidden: Type.Boolean(),
  /** Only in exports the owner opted into: the picture's centre on Earth. */
  geo: Type.Optional(
    Obj({
      lat: Type.Number({ minimum: -90, maximum: 90 }),
      lon: Type.Number({ minimum: -180, maximum: 180 }),
    }),
  ),
  /** Only in exports the owner opted into: the picture as a data: URL. */
  image: Type.Optional(Type.String({ maxLength: 30_000_000 })),
  /** Credit line for the picture (e.g. the imagery source). */
  credit: Type.Optional(Type.String({ maxLength: 200 })),
});
export type Backdrop = Static<typeof Backdrop>;

export const Site = Obj({
  lot: Polygon,
  /** A picture under the plan to trace over (see Backdrop). */
  backdrop: Type.Optional(Backdrop),
  /** Optional strip between the lot line and the road that the owner may plant. */
  rightOfWay: Type.Optional(Polygon),
  roadEdge: Type.Optional(Polyline),
  house: Type.Optional(House),
  hardscape: Type.Array(Hardscape, { default: [] }),
  existingTrees: Type.Array(ExistingTree, { default: [] }),
  utilities: Type.Array(Utility, { default: [] }),
  sightZones: Type.Array(SightZone, { default: [] }),
  ground: Type.Array(GroundZone, { default: [] }),
  sun: Type.Array(SunZone, { default: [] }),
  soil: Type.Array(SoilZone, { default: [] }),
  moisture: Type.Array(MoistureZone, { default: [] }),
  defaults: Obj({
    sunHours: Type.Optional(Type.Number({ minimum: 0, maximum: 16 })),
    texture: Type.Optional(SoilTexture),
    drainage: Type.Optional(Drainage),
    moisture: Type.Optional(Moisture),
    roadSalt: Type.Optional(
      Type.Boolean({
        description: 'Near a salted road or sidewalk: plans weight salt tolerance',
      }),
    ),
  }),
});
export type Site = Static<typeof Site>;

export const Bed = Obj({ id: Id, polygon: Polygon, label: Type.Optional(Type.String()) });
export const Drift = Obj({
  id: Id,
  speciesId: Id,
  polygon: Polygon,
  count: Type.Integer({ minimum: 0 }),
  label: Type.Optional(Type.String()),
});
export const MatrixFill = Obj({
  id: Id,
  speciesId: Id,
  polygon: Polygon,
  /** Plants per square metre. Default 1 / spacing^2. */
  density: Type.Optional(Type.Number({ exclusiveMinimum: 0 })),
  label: Type.Optional(Type.String()),
});
export const Scatter = Obj({ id: Id, speciesId: Id, points: Type.Array(Vec2) });
export const Plant = Obj({ id: Id, speciesId: Id, at: Vec2 });
export const Woody = Obj({
  id: Id,
  speciesId: Id,
  at: Vec2,
  /** Maintained crown diameter if pruned smaller than the species' mature spread. */
  crownDiameter: Type.Optional(NonNegMetres),
});
export const Lawn = Obj({ id: Id, polygon: Polygon });
export const RainGarden = Obj({ id: Id, polygon: Polygon, label: Type.Optional(Type.String()) });
export const PathKind = Type.Union(
  ['stones', 'gravel', 'mown', 'mulch', 'swale'].map((k) => Type.Literal(k)),
);
export const GardenPath = Obj({
  id: Id,
  kind: PathKind,
  line: Polyline,
  width: NonNegMetres,
  /** Stepping-stone spacing along the line (stones only). */
  step: Type.Optional(NonNegMetres),
});

export const Planting = Obj({
  beds: Type.Array(Bed, { default: [] }),
  drifts: Type.Array(Drift, { default: [] }),
  matrix: Type.Array(MatrixFill, { default: [], description: 'Ordered fill masks; first wins' }),
  scatter: Type.Array(Scatter, { default: [] }),
  plants: Type.Array(Plant, { default: [] }),
  woody: Type.Array(Woody, { default: [] }),
  lawn: Type.Array(Lawn, { default: [] }),
  rainGardens: Type.Array(RainGarden, { default: [] }),
  paths: Type.Array(GardenPath, { default: [] }),
});
export type Planting = Static<typeof Planting>;

export const PlacedObject = Obj({
  id: Id,
  typeId: Id,
  at: Vec2,
  rotation: Type.Number({ description: 'Radians, counter-clockwise on the plan' }),
  params: Type.Optional(Type.Record(Type.String(), Type.Union([Type.Number(), Type.String()]))),
  label: Type.Optional(Type.String()),
});

export const Note = Obj({
  id: Id,
  text: Type.String({ maxLength: 2000 }),
  at: Type.Optional(Vec2),
  targetId: Type.Optional(Id),
});

export const Project = Obj(
  {
    ...schemaHeader('fstg.project'),
    id: Id,
    name: Type.String({ maxLength: 200 }),
    units: Type.Literal('m'),
    region: Obj({ packId: Id, packVersion: Type.String() }),
    seed: Type.Integer({ minimum: 0, maximum: 2 ** 31 - 1 }),
    styleId: Type.Optional(Id),
    /** The starter plan the given beds were planted from (see applyStarter). */
    starter: Type.Optional(
      Obj({ id: Id, beds: Type.Array(Id), maxHeight: Type.Optional(NonNegMetres) }),
    ),
    options: Obj({
      bulbTrios: Type.Boolean({ description: 'Each bulb point is planted as a trio of 3' }),
    }),
    site: Site,
    planting: Planting,
    objects: Type.Array(PlacedObject, { default: [] }),
    notes: Type.Array(Note, { default: [] }),
    /** Plants the gardener added for this garden (unreviewed, never native). */
    userPlants: Type.Optional(Type.Array(UserPlant)),
  },
  { $id: 'https://fstg.dev/schemas/project.v1.json', title: 'FSTG project v1' },
);
export type Project = Static<typeof Project>;
export type Bed = Static<typeof Bed>;
export type Drift = Static<typeof Drift>;
export type MatrixFill = Static<typeof MatrixFill>;
export type Scatter = Static<typeof Scatter>;
export type Plant = Static<typeof Plant>;
export type Woody = Static<typeof Woody>;
export type GardenPath = Static<typeof GardenPath>;
export type PlacedObject = Static<typeof PlacedObject>;
export type Note = Static<typeof Note>;
export type ExistingTree = Static<typeof ExistingTree>;
export type Utility = Static<typeof Utility>;
export type SightZone = Static<typeof SightZone>;
export type Hardscape = Static<typeof Hardscape>;
export type Lawn = Static<typeof Lawn>;
export type RainGarden = Static<typeof RainGarden>;
export { Metres };
