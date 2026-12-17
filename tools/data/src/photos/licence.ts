/**
 * Image licence filter for plant photos. Images use a slightly wider allowlist than
 * extracted facts: CC0, CC BY 2.0/3.0/4.0 and public domain (US federal works or
 * files marked public domain / PD Mark on Wikimedia Commons). NC, ND and SA variants,
 * "all rights reserved" and anything unrecognised are always rejected (fail closed).
 */

export const IMAGE_LICENSES = [
  'CC0-1.0',
  'CC-BY-4.0',
  'CC-BY-3.0',
  'CC-BY-2.0',
  'US-PD-federal',
  'PD',
] as const;
export type ImageLicense = (typeof IMAGE_LICENSES)[number];

export const IMAGE_LICENSE_URL: Record<ImageLicense, string> = {
  'CC0-1.0': 'https://creativecommons.org/publicdomain/zero/1.0/',
  'CC-BY-4.0': 'https://creativecommons.org/licenses/by/4.0/',
  'CC-BY-3.0': 'https://creativecommons.org/licenses/by/3.0/',
  'CC-BY-2.0': 'https://creativecommons.org/licenses/by/2.0/',
  'US-PD-federal': 'https://www.law.cornell.edu/uscode/text/17/105',
  PD: 'https://creativecommons.org/publicdomain/mark/1.0/',
};

export const IMAGE_LICENSE_SHORT: Record<ImageLicense, string> = {
  'CC0-1.0': 'CC0',
  'CC-BY-4.0': 'CC BY 4.0',
  'CC-BY-3.0': 'CC BY 3.0',
  'CC-BY-2.0': 'CC BY 2.0',
  'US-PD-federal': 'public domain',
  PD: 'public domain',
};

/** Anything that mentions a restriction we can't accept. Checked before any mapping. */
const DENY =
  /(^|[^a-z])(nc|nd|sa)([^a-z]|$)|non-?commercial|no-?deriv|share-?alike|all rights|copyright(ed)? \(c\)|gfdl|gpl|fair use/i;

/**
 * Map a licence string as served by a source (iNaturalist `license_code`, Commons
 * `LicenseShortName` or a licence URL) to an allowed image licence, or null.
 */
export function normalizeImageLicense(raw: string | null | undefined): ImageLicense | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s || DENY.test(s)) return null;
  const t = s.toLowerCase();
  if (/^cc0([- ]1\.0)?$|^cc-?zero$|publicdomain\/zero\/1\.0/.test(t)) return 'CC0-1.0';
  if (/^(cc[- ]by|cc-by)$/.test(t)) return 'CC-BY-4.0'; // iNaturalist codes are 4.0
  const by = t.match(/^cc[- ]by[- ](\d\.\d)$|creativecommons\.org\/licenses\/by\/(\d\.\d)\/?/);
  if (by) {
    const v = by[1] ?? by[2];
    if (v === '4.0') return 'CC-BY-4.0';
    if (v === '3.0') return 'CC-BY-3.0';
    if (v === '2.0') return 'CC-BY-2.0';
    return null; // 1.0, 2.5 and ported variants: not on the list
  }
  if (t === 'us-pd-federal' || /^pd-usgov/.test(t)) return 'US-PD-federal';
  if (t === 'public domain' || t === 'pd' || /publicdomain\/mark\/1\.0/.test(t)) return 'PD';
  return null;
}

export function isAllowedImageLicense(raw: string | null | undefined): boolean {
  return normalizeImageLicense(raw) !== null;
}

/** "Photo: <author>, <licence short> via <source>" (the card's credit line). */
export function photoCreditLine(p: { author: string; license: string; source: string }): string {
  const short = IMAGE_LICENSE_SHORT[p.license as ImageLicense] ?? p.license;
  return `Photo: ${p.author}, ${short} via ${p.source}`;
}
