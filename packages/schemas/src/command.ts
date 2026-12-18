import { Type, type Static } from '@sinclair/typebox';
import { Id, NonNegMetres, Obj, Polygon, Vec2 } from './common';
import { Backdrop, Bed, Lawn, MatrixFill, Note, PlacedObject } from './project';
import { Polyline } from './common';
import { UserPlant, UserPlantId } from './userPlant';

const Cmd = <T extends string, P extends Parameters<typeof Obj>[0]>(
  type: T,
  props: P,
  description: string,
) => Obj({ type: Type.Literal(type), ...props }, { description });

export const SITE_FACTS = [
  'lot',
  'rightOfWay',
  'roadEdge',
  'house',
  'hardscape',
  'existingTrees',
  'utilities',
  'sightZones',
  'ground',
  'sun',
  'soil',
  'moisture',
  'defaults',
] as const;
export type SiteFact = (typeof SITE_FACTS)[number];

export const COLLECTIONS = [
  'planting.beds',
  'planting.drifts',
  'planting.matrix',
  'planting.scatter',
  'planting.plants',
  'planting.woody',
  'planting.lawn',
  'planting.rainGardens',
  'planting.paths',
  'objects',
  'notes',
] as const;
export type Collection = (typeof COLLECTIONS)[number];

export const AddBed = Cmd('addBed', { bed: Bed }, 'Add a planting bed outline.');
export const AddLawn = Cmd('addLawn', { lawn: Lawn }, 'Add a mown lawn area.');
export const DrawDrift = Cmd(
  'drawDrift',
  {
    id: Id,
    speciesId: Id,
    polygon: Polygon,
    count: Type.Optional(Type.Integer({ minimum: 0 })),
    label: Type.Optional(Type.String()),
  },
  'Draw a drift of one species. Count defaults to area / spacing^2.',
);
export const FillMatrix = Cmd(
  'fillMatrix',
  { fill: MatrixFill },
  'Add a matrix fill mask. Earlier masks win where they overlap.',
);
export const ScatterCmd = Cmd(
  'scatter',
  {
    id: Id,
    speciesId: Id,
    points: Type.Optional(Type.Array(Vec2)),
    within: Type.Optional(Polygon),
    count: Type.Optional(Type.Integer({ minimum: 1, maximum: 2000 })),
    minDistance: Type.Optional(NonNegMetres),
  },
  'Scatter single plants: explicit points, or `count` seeded points inside `within`.',
);
export const PlacePlant = Cmd(
  'placePlant',
  {
    id: Id,
    speciesId: Id,
    at: Vec2,
    crownDiameter: Type.Optional(NonNegMetres),
  },
  'Place one plant. Shrubs and trees go to the woody layer automatically.',
);
export const PlaceObject = Cmd(
  'placeObject',
  { object: PlacedObject },
  'Place a bench, path, etc.',
);
export const MoveItem = Cmd(
  'moveItem',
  { id: Id, by: Type.Optional(Vec2), to: Type.Optional(Vec2) },
  'Move an item by an offset or to a point (its first vertex / anchor goes to `to`).',
);
export const RotateItem = Cmd(
  'rotateItem',
  { id: Id, angle: Type.Number({ description: 'Radians, counter-clockwise' }) },
  'Rotate an item about its centre.',
);
export const RemoveItem = Cmd('removeItem', { id: Id }, 'Remove an item by id.');
export const RestoreItem = Cmd(
  'restoreItem',
  {
    collection: Type.Union(COLLECTIONS.map((c) => Type.Literal(c))),
    index: Type.Integer({ minimum: 0 }),
    item: Type.Unknown(),
  },
  'Insert an item at an index (used by undo).',
);
/** Collections `addItem` can add to (each item is checked against its own schema). */
export const ADDABLE = [
  'planting.beds',
  'planting.drifts',
  'planting.matrix',
  'planting.scatter',
  'planting.plants',
  'planting.woody',
  'planting.lawn',
  'objects',
] as const;
export const AddItem = Cmd(
  'addItem',
  {
    collection: Type.Union(ADDABLE.map((c) => Type.Literal(c))),
    item: Type.Unknown({ description: 'A complete item of that collection, with a new id' }),
  },
  'Add a complete item (used by duplicate and paste). The item must match its collection.',
);
export const ReshapeItem = Cmd(
  'reshapeItem',
  { id: Id, polygon: Polygon },
  'Replace the outline of a bed, drift, matrix or lawn (vertex edits).',
);
export const ResizeObject = Cmd(
  'resizeObject',
  {
    id: Id,
    width: Type.Number({ exclusiveMinimum: 0, maximum: 200, description: 'Along its length, m' }),
    depth: Type.Number({ exclusiveMinimum: 0, maximum: 200, description: 'Across, m' }),
    at: Type.Optional(Vec2),
  },
  'Resize a placed object (bench, patio...) and optionally move its centre.',
);
export const UpdateItem = Cmd(
  'updateItem',
  {
    id: Id,
    set: Type.Object(
      {
        label: Type.Optional(
          Type.Union([Type.String({ maxLength: 80 }), Type.Null()], {
            description: 'Name of a bed, drift, matrix or thing; null clears it',
          }),
        ),
        count: Type.Optional(
          Type.Integer({ minimum: 1, maximum: 5000, description: 'Drift plants' }),
        ),
        density: Type.Optional(
          Type.Number({ exclusiveMinimum: 0, maximum: 100, description: 'Matrix plants per m²' }),
        ),
        rotation: Type.Optional(
          Type.Number({ description: 'Thing rotation, radians counter-clockwise' }),
        ),
      },
      { additionalProperties: false },
    ),
  },
  'Change simple fields of one item: a name, a drift count, a matrix density or a rotation.',
);
export const ReorderItem = Cmd(
  'reorderItem',
  {
    id: Id,
    by: Type.Integer({
      minimum: -1000,
      maximum: 1000,
      description: 'Steps up (+, drawn later, on top) or down (-) within its own list',
    }),
  },
  'Bring an item forward or send it back among items of its own kind (draw order).',
);
export const SwapSpecies = Cmd(
  'swapSpecies',
  {
    to: Id,
    ids: Type.Optional(Type.Array(Id)),
    from: Type.Optional(Id),
    keepCount: Type.Optional(Type.Boolean()),
  },
  'Swap species on the given items, or everywhere `from` is used.',
);
export const SetSiteFact = Cmd(
  'setSiteFact',
  { fact: Type.Union(SITE_FACTS.map((f) => Type.Literal(f))), value: Type.Unknown() },
  'Replace one site fact (lot, house, utilities, sun zones, ...).',
);
export const SetBackdrop = Cmd(
  'setBackdrop',
  { backdrop: Backdrop },
  'Put a picture under the plan to trace over (replaces any picture already there).',
);
export const UpdateBackdrop = Cmd(
  'updateBackdrop',
  {
    set: Type.Object(
      {
        mPerPx: Type.Optional(Type.Number({ exclusiveMinimum: 0, maximum: 100 })),
        rotation: Type.Optional(Type.Number({ minimum: -7, maximum: 7 })),
        offset: Type.Optional(Vec2),
        opacity: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
        locked: Type.Optional(Type.Boolean()),
        hidden: Type.Optional(Type.Boolean()),
      },
      { additionalProperties: false },
    ),
  },
  'Change the picture under the plan: its scale, turn, position, fade, lock or visibility.',
);
export const RemoveBackdrop = Cmd(
  'removeBackdrop',
  {},
  'Take the picture away from under the plan.',
);
const Level = Type.Union([Type.Literal('low'), Type.Literal('medium'), Type.Literal('high')]);
export const ApplyStyle = Cmd(
  'applyStyle',
  {
    styleId: Type.Union([Id, Type.Null()]),
    beds: Type.Optional(
      Type.Array(Id, {
        description:
          'Beds to (re)plant in this style. Items an earlier run generated in these beds are replaced; hand-drawn ones stay.',
      }),
    ),
    upkeep: Type.Optional(Level),
    budget: Type.Optional(Level),
  },
  'Set the project style; with `beds`, also plant those beds in it (drifts, matrix, scatter, shrubs). Undo removes everything it added.',
);
export const ApplyStarter = Cmd(
  'applyStarter',
  {
    starterId: Type.Union([Id, Type.Null()]),
    beds: Type.Optional(
      Type.Array(Id, {
        description:
          'Beds to plant from the starter plan, fitted to each bed: drift sizes and counts follow the bed. Items an earlier run generated in these beds are replaced.',
      }),
    ),
    maxHeight: Type.Optional(
      Type.Number({
        minimum: 0,
        description: 'Tallest plant allowed, metres (defaults to the plan)',
      }),
    ),
    upkeep: Type.Optional(Level),
    budget: Type.Optional(Level),
    plant: Type.Optional(
      Type.Boolean({
        description: 'false = only record which plan the beds follow (used by undo)',
      }),
    ),
  },
  'Plant beds from a starter plan (sunny border, hellstrip, rain garden...). Undo removes everything it added.',
);
export const AddNote = Cmd('addNote', { note: Note }, 'Add a note.');
export const AddUserPlant = Cmd(
  'addUserPlant',
  { plant: UserPlant, index: Type.Optional(Type.Integer({ minimum: 0 })) },
  'Add your own plant to this garden (id user:<slug>). It is unreviewed and never counted as native.',
);
export const UpdateUserPlant = Cmd(
  'updateUserPlant',
  { plant: UserPlant },
  'Replace the details of one of your own plants (same id).',
);
export const RemoveUserPlant = Cmd(
  'removeUserPlant',
  { id: UserPlantId },
  'Delete one of your own plants. Remove its plantings first.',
);
export const Query = Cmd(
  'query',
  {
    what: Type.Union(['totals', 'validate', 'item', 'fit', 'species'].map((k) => Type.Literal(k))),
    id: Type.Optional(Id),
  },
  'Read-only question; the project is unchanged.',
);

export const Command = Type.Union(
  [
    AddBed,
    AddLawn,
    DrawDrift,
    FillMatrix,
    ScatterCmd,
    PlacePlant,
    PlaceObject,
    MoveItem,
    RotateItem,
    RemoveItem,
    RestoreItem,
    AddItem,
    ReshapeItem,
    ResizeObject,
    UpdateItem,
    ReorderItem,
    SwapSpecies,
    SetSiteFact,
    ApplyStyle,
    ApplyStarter,
    AddNote,
    AddUserPlant,
    UpdateUserPlant,
    RemoveUserPlant,
    SetBackdrop,
    UpdateBackdrop,
    RemoveBackdrop,
    Query,
  ],
  { $id: 'https://fstg.dev/schemas/command.v1.json', title: 'FSTG command v1' },
);
export type Command = Static<typeof Command>;
export type CommandType = Command['type'];

export const Severity = Type.Union([
  Type.Literal('error'),
  Type.Literal('warning'),
  Type.Literal('info'),
]);
export const Issue = Obj({
  code: Type.String({ pattern: '^[A-Z][A-Z0-9_]*$' }),
  severity: Severity,
  message: Type.String(),
  itemId: Type.Optional(Id),
});
export type Issue = Static<typeof Issue>;

export const Totals = Obj({
  quantities: Type.Record(Type.String(), Type.Integer()),
  units: Obj({
    plug: Type.Integer(),
    bulb: Type.Integer(),
    shrub: Type.Integer(),
    tree: Type.Integer(),
  }),
  cost: Obj({ low: Type.Number(), high: Type.Number(), currency: Type.Literal('USD') }),
  areas: Obj({
    beds: Type.Number({ description: 'm^2' }),
    lawn: Type.Number(),
    remainder: Type.Number(),
    rightOfWayShare: Type.Union([Type.Number(), Type.Null()]),
  }),
  stones: Type.Integer(),
  bloomMonths: Type.Array(Type.Integer(), { description: 'Species in bloom per month, Jan..Dec' }),
});
export type Totals = Static<typeof Totals>;

export const ValidationReport = Obj(
  {
    ok: Type.Boolean({ description: 'True when there are no errors' }),
    issues: Type.Array(Issue),
    totals: Type.Union([Totals, Type.Null()]),
  },
  { $id: 'https://fstg.dev/schemas/validation-report.v1.json', title: 'FSTG validation report v1' },
);
export type ValidationReport = Static<typeof ValidationReport>;

export { Polyline };
