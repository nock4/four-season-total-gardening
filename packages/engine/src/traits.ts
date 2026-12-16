import type { ObjectType, RegionRule, Species, Style } from '@fstg/schemas';

/** The subset of species data the engine needs. All lengths in metres. */
export interface SpeciesTraits {
  id: string;
  commonName: string;
  unit: 'plug' | 'bulb' | 'shrub' | 'tree';
  spacing: number;
  spread: number;
  /** Mature height (used for overhead-wire checks). */
  height: number;
  /** Tallest in flower (used for sight-zone and road-edge checks). */
  maxHeight: number;
  costLow: number;
  costHigh: number;
  wetlandIndicator?: string | null;
  lightLevels?: string[];
  minSunHours?: number;
  waterLevels?: string[];
  textures?: string[];
  bloomMonths: number[];
  regionNative: boolean;
  nativityStatus?: string;
  nativityLabel?: string;
  /** Design role from the species form (matrix, structure, groundcover...). */
  role?: string;
}

export interface EngineContext {
  species: Record<string, SpeciesTraits>;
  rules: RegionRule[];
  /** Species ids allowed even though not region-native (still labelled). */
  allowNonNative?: string[];
  /** Region styles by id (needed for applyStyle generation). */
  styles?: Record<string, Style>;
  /** Region object types by id (footprints for placed objects). */
  objects?: Record<string, ObjectType>;
}

export function traitsFromSpecies(s: Species): SpeciesTraits {
  return {
    id: s.id,
    commonName: s.commonName,
    unit: s.form.unit,
    spacing: s.size.spacing,
    spread: s.size.spread,
    height: s.size.height,
    maxHeight: s.size.maxHeight,
    costLow: s.cost.low,
    costHigh: s.cost.high,
    wetlandIndicator: s.water.wetlandIndicator ?? null,
    lightLevels: [...s.light.levels],
    minSunHours: s.light.minSunHours,
    waterLevels: [...s.water.levels],
    textures: [...s.soil.textures],
    bloomMonths: [...s.bloom.months],
    regionNative: s.nativity.regionNative,
    nativityStatus: s.nativity.status,
    nativityLabel: s.nativity.label,
    role: s.form.role,
  };
}

export function contextFromPack(
  species: Species[],
  rules: RegionRule[],
  styles: Style[] = [],
  objects: ObjectType[] = [],
): EngineContext {
  return {
    species: Object.fromEntries(species.map((s) => [s.id, traitsFromSpecies(s)])),
    rules,
    styles: Object.fromEntries(styles.map((s) => [s.id, s])),
    objects: Object.fromEntries(objects.map((o) => [o.id, o])),
  };
}
