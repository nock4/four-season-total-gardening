/**
 * Engine thresholds, in metres / square metres. The prototype kit worked in feet; each
 * value keeps its original feet figure in the comment so the port is auditable.
 */
const FT = 0.3048;
const SQFT = FT * FT;

export const K = {
  /** 0.5 sq ft: area noise ignored by overlap/hardscape/outside checks. */
  AREA_TOL: 0.5 * SQFT,
  /** 2 sq ft of drift under a path before warning. */
  PATH_UNDER: 2 * SQFT,
  /** Half of the 3 ft minimum drift width. */
  HALF_MIN_WIDTH: 1.5 * FT,
  /** Share of a drift that must be at least min-width wide. */
  THIN_SHARE: 0.7,
  COUNT_RATIO_MIN: 0.75,
  COUNT_RATIO_MAX: 1.33,
  DRIFT_MIN: 6,
  DRIFT_MAX: 30,
  /** 0.05 sq ft inside a sight zone counts as inside. */
  SIGHT_TOL: 0.05 * SQFT,
  /** 0.5 sq ft inside the road-edge strip. */
  ROW_TOL: 0.5 * SQFT,
  /** 2 sq ft of a dry-ground plant inside a rain-garden basin. */
  BASIN_TOL: 2 * SQFT,
  /** 4 sq ft of drift under a shrub canopy. */
  SHRUB_TOL: 4 * SQFT,
  /** 0.6 ft: drifts closer than this share an edge. */
  SHARED_BUFFER: 0.6 * FT,
  SHARED_MIN: 0.05,
  BLOB_ASPECT: 1.8,
  MIN_RECT_SIDE: 0.1 * FT,
  /** 0.8 ft trunk radius kept clear of matrix. */
  TRUNK_RADIUS: 0.8 * FT,
  /** Shrub canopy excluded from matrix = 80% of half the spread. */
  SHRUB_DISK_FACTOR: 0.8,
  SCATTER_TOL: 0.01 * FT,
  HARD_ERODE: 0.05 * FT,
  REGION_GROW: 0.3 * FT,
  DEFAULT_PATH_WIDTH: 1.4 * FT,
  DEFAULT_STONE_STEP: 2.2 * FT,
  MAX_STONES: 60,
  /** 60 sq ft of unassigned ground before warning. */
  REMAINDER_WARN: 60 * SQFT,
  /** Default when no sight zone height and no region rule: 3 ft. */
  DEFAULT_SIGHT_HEIGHT: 3 * FT,
  /** Months that should have something in bloom. */
  BLOOM_SEASON: [4, 5, 6, 7, 8, 9, 10],
  DRY_WETLAND_CODES: ['UPL', 'FACU'],
} as const;
