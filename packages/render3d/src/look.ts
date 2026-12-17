/** Season, age and quality settings for the 3D view (pure; no three.js). */
import type { Species } from '@fstg/schemas';

export type Season = 'spring' | 'summer' | 'fall' | 'winter';
export type Age = 'year1' | 'year3' | 'mature';
export type QualityName = 'low' | 'medium' | 'high';

/** Day of year used for TreeGen's Michigan phenology calendar. */
export const SEASON_DAY: Record<Season, number> = {
  spring: 135, // mid May
  summer: 200, // mid July
  fall: 290, // mid October
  winter: 15, // mid January
};
export const SEASON_MONTHS: Record<Season, number[]> = {
  spring: [4, 5],
  summer: [6, 7, 8],
  fall: [9, 10],
  winter: [12, 1, 2],
};

const WOODY = new Set(['tree', 'shrub', 'berry', 'vine']);
export const isWoody = (s: Species): boolean => WOODY.has(s.form.kind);

/** Drawn height for a plant of this age (metres). */
export function plantHeight(s: Species, age: Age): number {
  const yr3 = s.size.heightYr3 > 0 ? s.size.heightYr3 : s.size.height;
  const mature = Math.max(s.size.height, yr3);
  if (age === 'mature') return mature;
  if (age === 'year3') return yr3;
  // year 1: herbaceous plugs reach about half their year-3 height; woody plants are nursery size
  if (isWoody(s)) return Math.min(yr3, Math.max(0.45, Math.min(1.8, yr3 * 0.3)));
  return Math.max(0.1, yr3 * 0.55);
}

export interface SeasonLook {
  /** Height multiplier on top of the age height. */
  height: number;
  /** Colour to blend materials toward, and how much (0 = as modelled). */
  tint: string | null;
  mix: number;
  inBloom: boolean;
}

/**
 * Fallback seasonal look for plants TreeGen has no phenology for: bloom from the species'
 * months, winter colour from the species' winter colour, spring as short fresh growth.
 */
export function seasonLook(s: Species, season: Season): SeasonLook {
  const inBloom = s.bloom.months.some((m) => SEASON_MONTHS[season].includes(m));
  const ever = s.form.evergreen;
  if (season === 'summer') return { height: 1, tint: null, mix: 0, inBloom };
  if (season === 'spring')
    return isWoody(s)
      ? { height: 1, tint: '#9cc463', mix: ever ? 0 : 0.35, inBloom }
      : { height: 0.5, tint: '#8fc25a', mix: 0.35, inBloom };
  if (season === 'fall')
    return { height: 1, tint: isWoody(s) ? '#c46a2a' : '#b08a4a', mix: ever ? 0.1 : 0.45, inBloom };
  // winter
  if (ever) return { height: 1, tint: '#4a5a3a', mix: 0.2, inBloom: false };
  const cutBack = s.seasons.some((x) => x.month === 1 && x.look === 'collapsed');
  // dormant: stems and seed heads take the species' winter colour completely (no flower colour)
  return {
    height: isWoody(s) ? 1 : cutBack ? 0.15 : 0.8,
    tint: s.appearance.winterColour,
    mix: isWoody(s) ? 0.92 : 1,
    inBloom: false,
  };
}

export const GROUND_COLOURS: Record<Season, { lawn: string; lot: string; bed: string }> = {
  // beds: shredded-bark mulch, lighter and warmer than bare soil
  spring: { lawn: '#79b257', lot: '#86b062', bed: '#7a6046' },
  summer: { lawn: '#6f9e4c', lot: '#7da85a', bed: '#806449' },
  fall: { lawn: '#86984f', lot: '#8c9a58', bed: '#806449' },
  winter: { lawn: '#a39f84', lot: '#aaa68c', bed: '#7d6a56' },
};

export interface Quality {
  name: QualityName;
  /** Max plants drawn per drift / scatter (counts in the plan are unaffected). */
  maxPerItem: number;
  maxPerMatrix: number;
  triangleBudget: number;
  /** Distance (m) where trees and shrubs switch to a simple crown. */
  woodyLod: number;
  shadows: boolean;
  shadowMap: number;
  pixelRatio: number;
  antialias: boolean;
}

export const QUALITY: Record<QualityName, Quality> = {
  low: {
    name: 'low',
    maxPerItem: 8,
    maxPerMatrix: 30,
    triangleBudget: 350_000,
    woodyLod: 14,
    shadows: false,
    shadowMap: 512,
    // with MSAA on, 1.5x keeps grass edges clean on phones without the 3x fill cost
    pixelRatio: 1.5,
    // Apple's tile GPUs make MSAA cheap; jagged bed edges looked broken on phones
    antialias: true,
  },
  medium: {
    name: 'medium',
    maxPerItem: 16,
    maxPerMatrix: 60,
    triangleBudget: 900_000,
    woodyLod: 24,
    shadows: true,
    shadowMap: 2048,
    pixelRatio: 1.75,
    antialias: true,
  },
  high: {
    name: 'high',
    maxPerItem: 28,
    maxPerMatrix: 110,
    triangleBudget: 2_400_000,
    woodyLod: 45,
    shadows: true,
    shadowMap: 4096,
    pixelRatio: 2,
    antialias: true,
  },
};

/** Pick a preset from the device: phones and small/low-core devices start low. */
export function autoQuality(d: {
  width: number;
  height: number;
  touch: boolean;
  cores?: number;
  memoryGb?: number;
}): QualityName {
  const small = Math.min(d.width, d.height) < 600;
  if ((d.cores ?? 8) <= 4 || (d.memoryGb ?? 8) <= 3) return 'low';
  if (small && d.touch) return 'low';
  if (small || d.touch) return 'medium';
  return 'high';
}
