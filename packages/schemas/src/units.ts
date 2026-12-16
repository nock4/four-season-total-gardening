/**
 * Units. Everything inside FSTG is metres (lengths, heights), square metres (areas) and
 * plants per square metre (densities). Feet appear only at the edges (UI display, imports
 * from feet-based tools). Conversions use the exact international foot.
 */
export const M_PER_FT = 0.3048;
export const SQM_PER_SQFT = M_PER_FT * M_PER_FT;

export const ftToM = (ft: number): number => ft * M_PER_FT;
export const mToFt = (m: number): number => m / M_PER_FT;
export const sqftToSqm = (sqft: number): number => sqft * SQM_PER_SQFT;
export const sqmToSqft = (sqm: number): number => sqm / SQM_PER_SQFT;
/** Plants per square foot -> plants per square metre. */
export const perSqftToPerSqm = (d: number): number => d / SQM_PER_SQFT;
