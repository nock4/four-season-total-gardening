import type { RegionRule, Species } from '@fstg/schemas';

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
}

export interface EngineContext {
  species: Record<string, SpeciesTraits>;
  rules: RegionRule[];
  /** Species ids allowed even though not region-native (still labelled). */
  allowNonNative?: string[];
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
  };
}

export function contextFromPack(species: Species[], rules: RegionRule[]): EngineContext {
  return {
    species: Object.fromEntries(species.map((s) => [s.id, traitsFromSpecies(s)])),
    rules,
  };
}
