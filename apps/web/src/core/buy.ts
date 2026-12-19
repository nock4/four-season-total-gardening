import directory from '@fstg/region-us-mi-se/buy/nurseries.json';

export const regions = {
  SE: 'Southeast',
  SW: 'Southwest',
  Mid: 'Mid-Michigan',
  West: 'West Michigan',
  North: 'Northern Lower Peninsula',
  UP: 'Upper Peninsula',
};
export type Region = keyof typeof regions;
export type Seller = (typeof directory)[number];

// Coarse browsing bands, not service boundaries or travel distances. A pack ID alone
// doesn't locate a garden: even us-mi-se covers the whole state.
export function gardenRegion({
  lat,
  lon,
  from,
}: {
  lat: number;
  lon: number;
  from: string;
}): Region | undefined {
  if (from !== 'aerial' || lat < 41.69 || lat > 48.4 || lon < -90.5 || lon > -82.1) return;
  if (lat >= 45.8 || (lon < -86.5 && lat > 45.1)) return 'UP';
  if (lat >= 43.95) return 'North';
  if (lon < -85.3) return lat < 42.55 ? 'SW' : 'West';
  return lon > -83.95 && lat < 43.2 ? 'SE' : 'Mid';
}

export function listsPlant(seller: Seller, id: string) {
  return seller.catalog?.speciesIds.includes(id) ?? false;
}

export function sellers(first?: Region, id?: string) {
  const rank = (s: Seller) => (s.region === first ? 2 : 0) + (id && listsPlant(s, id) ? 1 : 0);
  return [...directory].sort((a, b) => rank(b) - rank(a) || a.name.localeCompare(b.name));
}
