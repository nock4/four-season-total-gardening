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

/**
 * Per-leaf review record, written when an evidence claim is applied to the pack.
 * `auto: true` marks an agent review under a standing approval (e.g.
 * reviewedBy "vivi-auto (Nick standing approval 2026-12-16)"), so a later human
 * review can find and re-check it. `auto: false` is a named human.
 */
export const TraitReview = Obj({
  src: Src,
  claimId: Type.String({ pattern: '^[0-9a-f]{16}$' }),
  reviewedBy: Type.String({ minLength: 1 }),
  reviewedAt: Type.String({ format: 'date-time' }),
  auto: Type.Boolean(),
  mapped: Type.Optional(
    Type.String({ description: 'How the source value was mapped onto the pack scale' }),
  ),
});
export type TraitReview = Static<typeof TraitReview>;

export const TextureClass = Type.Union([
  Type.Literal('coarse'),
  Type.Literal('medium'),
  Type.Literal('fine'),
]);

/** Michigan peninsula bands used for county filtering. */
export const Peninsulas = Obj({
  up: Type.Boolean({ description: 'Upper Peninsula' }),
  northernLP: Type.Boolean({ description: 'Northern Lower Peninsula' }),
  southernLP: Type.Boolean({ description: 'Southern Lower Peninsula' }),
});

/** How long one plant lives (gardener's terms). Woody = trees, shrubs and woody vines. */
export const Lifespan = Type.Union(
  ['annual', 'biennial', 'short-lived perennial', 'perennial', 'woody'].map((k) => Type.Literal(k)),
);
export type Lifespan = Static<typeof Lifespan>;

/** One citation behind a value: URL + accessed date (facts only; no copied text). */
export const Citation = Obj({
  url: Type.String({ format: 'uri' }),
  accessed: Type.String({ format: 'date' }),
});

/**
 * Where a value came from when it is not a single cleared dataset record: e.g. a garden
 * dossier fact. confidence high = 2+ agreeing authoritative sources (may be sourced);
 * medium = shown as an estimate with its citations.
 */
export const FieldCitation = Obj({
  src: Src,
  confidence: Type.Union([Type.Literal('high'), Type.Literal('medium')]),
  /** The fact in our own words, as researched. */
  text: Type.String({ maxLength: 400 }),
  citations: Type.Array(Citation, { minItems: 1, maxItems: 3 }),
});
export type FieldCitation = Static<typeof FieldCitation>;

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
      /** Annual, biennial, short-lived perennial, perennial or woody. Optional; absent = not checked. */
      lifespan: Type.Optional(Lifespan),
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
      /** How the year-3 size was estimated, or why it is only the planting size. */
      yr3Note: Type.Optional(Type.String()),
    }),
    light: Obj({
      levels: Type.Array(LightLevel, { minItems: 1, uniqueItems: true }),
      minSunHours: Type.Number({ minimum: 0, maximum: 16 }),
      /** Shade tolerance as published (e.g. USDA PLANTS); does not imply sun hours. */
      shadeTolerance: Type.Optional(Level3),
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
      /** Published texture classes (USDA coarse/medium/fine), kept apart from named textures. */
      textureClasses: Type.Optional(Type.Array(TextureClass, { uniqueItems: true })),
      /** Strong soil preference: acid-lover (e.g. blueberries) or calcicole (lime-lover). */
      affinity: Type.Optional(Type.Union([Type.Literal('acid'), Type.Literal('calcicole')])),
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
        ['clump', 'rhizome', 'self-seed', 'suckers', 'stolon', 'tip-layer'].map((k) =>
          Type.Literal(k),
        ),
      ),
      src: Src,
    }),
    /** `edible: null` = not checked yet (unknown); true only from a high-confidence source. */
    edible: Obj({
      edible: Type.Union([Type.Boolean(), Type.Null()]),
      note: Type.Optional(Type.String()),
      src: Src,
    }),
    /** `toxic: null` = not checked yet (unknown); never shown as yes or no. */
    toxic: Obj({
      toxic: Type.Union([Type.Boolean(), Type.Null()]),
      note: Type.Optional(Type.String()),
      src: Src,
    }),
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
    /** Conservation ranks (NatureServe). Optional; absent means not checked yet. */
    conservation: Type.Optional(
      Obj({
        miStateRank: Type.Optional(Type.String({ maxLength: 16 })),
        globalRank: Type.Optional(Type.String({ maxLength: 16 })),
        src: Src,
      }),
    ),
    /**
     * Where in Michigan the plant is documented: county names from cleared
     * herbarium vouchers (counts only, never coordinates) and peninsula bands.
     * Absent = not checked; an empty county list is not proof of absence.
     */
    distribution: Type.Optional(
      Obj({
        counties: Type.Array(Type.String(), { uniqueItems: true }),
        peninsulas: Peninsulas,
        src: Src,
        note: Type.Optional(Type.String()),
      }),
    ),
    /** Nursery availability; 'unknown' until a permitted supplier source exists. */
    availability: Type.Optional(
      Obj({
        nursery: Type.Union(
          ['unknown', 'listed', 'common', 'limited', 'not-found'].map((k) => Type.Literal(k)),
        ),
        note: Type.Optional(Type.String()),
      }),
    ),
    /**
     * Buying and growing cautions shown with the plant: invasive look-alikes, separate male and
     * female plants, and similar. Optional; absent means none recorded.
     */
    cautions: Type.Optional(
      Type.Array(
        Obj({
          kind: Type.Union(
            ['look-alike', 'dioecious', 'toxicity', 'spread', 'other'].map((k) => Type.Literal(k)),
          ),
          text: Type.String({ minLength: 1 }),
          src: Src,
        }),
      ),
    ),
    /**
     * Citations for values that come from cited research rather than one dataset record,
     * keyed by dotted trait path (e.g. "toxic.toxic", "light.levels"). Optional.
     */
    fieldCitations: Type.Optional(
      Type.Record(Type.String({ pattern: '^[a-zA-Z]+(\\.[a-zA-Z0-9]+)*$' }), FieldCitation),
    ),
    /** Leaf-level review records keyed by dotted trait path (e.g. "soil.ph"). */
    traitReview: Type.Optional(
      Type.Record(Type.String({ pattern: '^[a-zA-Z]+(\\.[a-zA-Z0-9]+)*$' }), TraitReview),
    ),
  },
  { $id: 'https://fstg.dev/schemas/species.v1.json', title: 'FSTG species v1' },
);
export type Species = Static<typeof Species>;
