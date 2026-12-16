import { Type, type Static } from '@sinclair/typebox';
import {
  Drainage,
  HexColour,
  Id,
  Level3,
  LightLevel,
  Moisture,
  Month,
  NonNegMetres,
  Obj,
  SoilTexture,
  Src,
  schemaHeader,
} from './common';

export const NativityStatus = Type.Union([
  Type.Literal('region-native'),
  Type.Literal('us-native'),
  Type.Literal('introduced'),
  Type.Literal('uncertain'),
]);
export type NativityStatus = Static<typeof NativityStatus>;

export const Evidence = Obj({
  source: Src,
  claim: Type.String({
    maxLength: 300,
    description: 'Our own one-line summary of what the record shows',
  }),
  ref: Type.Optional(Type.String({ description: 'Record id in that source' })),
  url: Type.Optional(Type.String({ format: 'uri' })),
  accessed: Type.Optional(Type.String({ format: 'date' })),
});

export const Unit = Type.Union([
  Type.Literal('plug'),
  Type.Literal('bulb'),
  Type.Literal('shrub'),
  Type.Literal('tree'),
]);
export type Unit = Static<typeof Unit>;

export const PlantKind = Type.Union(
  ['grass', 'sedge', 'flower', 'fern', 'groundcover', 'bulb', 'shrub', 'tree', 'vine', 'berry'].map(
    (k) => Type.Literal(k),
  ),
);

export const SeasonState = Obj({
  name: Type.String(),
  month: Month,
  look: Type.Union(
    ['leafy', 'flowering', 'seedheads', 'dormant-standing', 'collapsed', 'evergreen', 'bare'].map(
      (k) => Type.Literal(k),
    ),
  ),
  note: Type.Optional(Type.String()),
});

export const Species = Obj(
  {
    ...schemaHeader('fstg.species'),
    id: Id,
    scientificName: Type.String(),
    commonName: Type.String(),
    synonyms: Type.Array(Type.String(), { default: [] }),
    ids: Obj({
      ipni: Type.Optional(Type.String({ description: 'IPNI name LSID (also the POWO taxon key)' })),
      powoUrl: Type.Optional(Type.String({ format: 'uri' })),
      michiganFlora: Type.Optional(Type.Integer({ description: 'Michigan Flora record id' })),
      usda: Type.Optional(Type.String({ description: 'USDA PLANTS symbol' })),
    }),
    nativity: Obj({
      status: NativityStatus,
      /** True only when evidence supports native status inside the pack's region. */
      regionNative: Type.Boolean(),
      label: Type.String({ description: 'Plain-English label shown to users' }),
      evidence: Type.Array(Evidence, { minItems: 1 }),
    }),
    form: Obj({
      kind: PlantKind,
      role: Type.String({ description: 'Design role, e.g. matrix, drift, scatter, shrub, tree' }),
      habit: Type.Optional(Type.String()),
      unit: Unit,
      evergreen: Type.Boolean(),
      src: Src,
    }),
    size: Obj({
      height: NonNegMetres,
      spread: NonNegMetres,
      /** Tallest in flower; sight-zone checks use this. */
      maxHeight: NonNegMetres,
      heightYr3: NonNegMetres,
      spreadYr3: NonNegMetres,
      spacing: Type.Number({ exclusiveMinimum: 0, description: 'On-centre spacing, metres' }),
      src: Src,
      yr3Src: Src,
    }),
    light: Obj({
      levels: Type.Array(LightLevel, { minItems: 1, uniqueItems: true }),
      minSunHours: Type.Number({ minimum: 0, maximum: 16 }),
      src: Src,
    }),
    water: Obj({
      levels: Type.Array(Moisture, { minItems: 1, uniqueItems: true }),
      drought: Level3,
      flood: Level3,
      /** US wetland indicator status as used by Michigan Flora (OBL, FACW, FAC, FACU, UPL). */
      wetlandIndicator: Type.Optional(
        Type.Union(['OBL', 'FACW', 'FAC', 'FACU', 'UPL'].map((k) => Type.Literal(k))),
      ),
      src: Src,
    }),
    soil: Obj({
      textures: Type.Array(SoilTexture, { minItems: 1, uniqueItems: true }),
      drainage: Type.Array(Drainage, { minItems: 1, uniqueItems: true }),
      ph: Type.Union([Type.Tuple([Type.Number(), Type.Number()]), Type.Null()]),
      salt: Type.Union([Level3, Type.Null()]),
      src: Src,
    }),
    bloom: Obj({
      months: Type.Array(Month, { uniqueItems: true }),
      colour: HexColour,
      colourName: Type.Optional(Type.String()),
      src: Src,
    }),
    appearance: Obj({
      winterColour: HexColour,
      winterInterest: Type.Optional(Type.String()),
      fruit: Type.Optional(Obj({ name: Type.String(), colour: HexColour })),
      src: Src,
    }),
    wildlife: Obj({
      pollinators: Level3,
      birds: Level3,
      hostPlant: Type.Boolean({ description: 'Known caterpillar host plant' }),
      note: Type.Optional(Type.String()),
      src: Src,
    }),
    deer: Obj({ resistance: Level3, src: Src }),
    spreadHabit: Obj({
      aggressiveness: Level3,
      mode: Type.Union(
        ['clump', 'rhizome', 'self-seed', 'suckers', 'stolon'].map((k) => Type.Literal(k)),
      ),
      src: Src,
    }),
    edible: Obj({ edible: Type.Boolean(), note: Type.Optional(Type.String()), src: Src }),
    toxic: Obj({ toxic: Type.Boolean(), note: Type.Optional(Type.String()), src: Src }),
    cost: Obj({
      low: Type.Number({ minimum: 0 }),
      high: Type.Number({ minimum: 0 }),
      currency: Type.Literal('USD'),
      per: Unit,
      src: Src,
    }),
    /**
     * Dotted trait paths that are estimates even though their group cites a source
     * (e.g. "water.drought"). Groups whose `src` is "estimate" are estimates as a whole.
     */
    estimated: Type.Array(Type.String(), { default: [] }),
    coefficientOfConservatism: Type.Optional(Type.Integer({ minimum: 0, maximum: 10 })),
    render: Obj({
      treegenPreset: Type.Optional(Type.String()),
      treegenPresetId: Type.Optional(Type.Integer()),
      presetScientificName: Type.Optional(Type.String()),
      proxy: Type.Boolean({
        description: 'True when the preset is a stand-in for a different plant',
      }),
      proxyNote: Type.Optional(Type.String()),
      summerColour: HexColour,
    }),
    seasons: Type.Array(SeasonState, { default: [] }),
    review: Type.Union([Type.Literal('unreviewed'), Type.Literal('reviewed')]),
  },
  { $id: 'https://fstg.dev/schemas/species.v1.json', title: 'FSTG species v1' },
);
export type Species = Static<typeof Species>;
