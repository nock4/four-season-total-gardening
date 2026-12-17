/**
 * Store, validate and review plant photos for a region pack.
 *
 * Images are converted with ImageMagick (`magick`, with WebP support): auto-orient,
 * centre-crop to 4:3, 640x480 WebP (quality 72, re-encoded lower if over the size cap)
 * plus a 160x120 thumbnail; `-strip` drops EXIF/GPS and every other metadata block.
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PhotoCredits, check, type SpeciesPhoto } from '../../../../packages/schemas/src/index';
import type { RightsLedger } from '../rights';
import { IMAGE_LICENSE_URL, normalizeImageLicense } from './licence';
import type { PhotoCandidate } from './sources';

export const MAX_PHOTO_BYTES = 90 * 1024;
export const MAX_THUMB_BYTES = 12 * 1024;
export const PHOTO_W = 640;
export const PHOTO_H = 480;

export const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

function magick(args: string[]): void {
  const r = spawnSync('magick', args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`magick failed: ${r.stderr || r.error?.message}`);
}

/** Encode `src` (any image) to a centre-cropped 4:3 WebP with no metadata. */
export function encodeWebp(src: string, out: string, w: number, h: number, cap: number): void {
  mkdirSync(dirname(out), { recursive: true });
  for (const q of [72, 64, 56, 48, 40, 32]) {
    magick([
      src,
      '-auto-orient',
      '-resize',
      `${w}x${h}^`,
      '-gravity',
      'center',
      '-extent',
      `${w}x${h}`,
      '-strip',
      '-quality',
      String(q),
      '-define',
      'webp:method=6',
      out,
    ]);
    if (statSync(out).size <= cap) return;
  }
}

export interface StoredPhoto {
  file: string;
  thumb: string;
  sha256: string;
  thumbSha256: string;
}

export function storePhoto(
  rawPath: string,
  photosDir: string,
  speciesId: string,
  n: 1 | 2,
): StoredPhoto {
  const file = `${speciesId}/${n}.webp`;
  const thumb = `${speciesId}/${n}-thumb.webp`;
  encodeWebp(rawPath, join(photosDir, file), PHOTO_W, PHOTO_H, MAX_PHOTO_BYTES);
  encodeWebp(rawPath, join(photosDir, thumb), 160, 120, MAX_THUMB_BYTES);
  return {
    file,
    thumb,
    sha256: sha256(readFileSync(join(photosDir, file))),
    thumbSha256: sha256(readFileSync(join(photosDir, thumb))),
  };
}

export function photoRecord(
  c: PhotoCandidate,
  stored: StoredPhoto,
  role: 'primary' | 'secondary',
  names: { commonName: string; scientificName: string },
  retrieved: string,
): SpeciesPhoto {
  return {
    role,
    file: stored.file,
    thumb: stored.thumb,
    width: PHOTO_W,
    height: PHOTO_H,
    alt: photoAlt(names),
    author: c.author,
    credit: c.credit,
    license: c.license,
    licenseUrl: IMAGE_LICENSE_URL[c.license],
    source: c.source,
    dataset: c.dataset,
    sourceUrl: c.sourceUrl,
    originalUrl: c.imageUrl,
    retrieved,
    sha256: stored.sha256,
    thumbSha256: stored.thumbSha256,
  };
}

export function photoAlt(s: { commonName: string; scientificName: string }): string {
  return `${s.commonName} (${s.scientificName})`;
}

export function emptyCredits(packId: string, date: string): PhotoCredits {
  return { schema: 'fstg.photo-credits', version: 1, packId, generated: date, photos: {} };
}

export function readCredits(path: string, packId: string, date: string): PhotoCredits {
  if (!existsSync(path)) return emptyCredits(packId, date);
  return JSON.parse(readFileSync(path, 'utf8')) as PhotoCredits;
}

/** Stable order (species id), 2-space JSON with a trailing newline (prettier-clean). */
export function writeCredits(path: string, credits: PhotoCredits): void {
  const photos = Object.fromEntries(
    Object.keys(credits.photos)
      .sort()
      .map((k) => [k, credits.photos[k]!]),
  );
  writeFileSync(path, `${JSON.stringify({ ...credits, photos }, null, 2)}\n`);
}

/**
 * Validate a photo credits manifest against the files on disk, the species list and the
 * rights ledger. Returns human-readable problems ([] = valid).
 */
export function validatePhotoCredits(
  credits: unknown,
  photosDir: string,
  speciesIds: Iterable<string>,
  ledger: RightsLedger,
): string[] {
  const errs = check(PhotoCredits, credits).map((e) => `schema ${e.path}: ${e.message}`);
  if (errs.length) return errs;
  const c = credits as PhotoCredits;
  const ids = new Set(speciesIds);
  for (const [id, list] of Object.entries(c.photos)) {
    if (!ids.has(id)) errs.push(`${id}: not a species in the pack`);
    list.forEach((p, i) => {
      const where = `${id}[${i}]`;
      const want = i === 0 ? 'primary' : 'secondary';
      if (p.role !== want) errs.push(`${where}: role should be ${want}`);
      if (p.file !== `${id}/${i + 1}.webp` || p.thumb !== `${id}/${i + 1}-thumb.webp`)
        errs.push(`${where}: file names must be ${id}/${i + 1}.webp and -thumb`);
      if (!p.credit.trim() || !p.author.trim()) errs.push(`${where}: missing credit`);
      if (normalizeImageLicense(p.license) !== p.license)
        errs.push(`${where}: licence ${p.license} is not allowed for images`);
      if (IMAGE_LICENSE_URL[p.license] !== p.licenseUrl)
        errs.push(`${where}: licence URL does not match ${p.license}`);
      const ds = ledger.datasets.find((d) => d.id === p.dataset);
      if (!ds) errs.push(`${where}: dataset ${p.dataset} not in rights.yaml`);
      else if (ds.status !== 'use' || !ds.fields.includes('image'))
        errs.push(`${where}: dataset ${p.dataset} is not allowlisted for images`);
      else if (!(ds.imageLicenses ?? []).includes(p.license))
        errs.push(`${where}: ${p.license} not allowed for dataset ${p.dataset}`);
      for (const [f, sha, cap] of [
        [p.file, p.sha256, MAX_PHOTO_BYTES],
        [p.thumb, p.thumbSha256, MAX_THUMB_BYTES],
      ] as const) {
        const path = join(photosDir, f);
        if (!existsSync(path)) {
          errs.push(`${where}: missing file ${f}`);
          continue;
        }
        const buf = readFileSync(path);
        if (sha256(buf) !== sha) errs.push(`${where}: sha256 mismatch for ${f}`);
        if (buf.length > cap) errs.push(`${where}: ${f} is ${buf.length} bytes (cap ${cap})`);
        if (
          buf.subarray(0, 4).toString('latin1') !== 'RIFF' ||
          !/WEBP/.test(buf.toString('latin1', 8, 12))
        )
          errs.push(`${where}: ${f} is not a WebP file`);
        if (/EXIF|XMP /.test(buf.toString('latin1', 12, Math.min(buf.length, 64))))
          errs.push(`${where}: ${f} carries EXIF/XMP metadata`);
      }
    });
  }
  return errs;
}

const FONTS = [
  '/System/Library/Fonts/Supplemental/Arial.ttf',
  '/System/Library/Fonts/Helvetica.ttc',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
];
function sheetFont(): string | undefined {
  return process.env.FSTG_SHEET_FONT ?? FONTS.find((f) => existsSync(f));
}

/** Contact sheets: 16 tiles per sheet (8 species x up to 2 photos), labelled. */
export function contactSheets(
  credits: PhotoCredits,
  photosDir: string,
  species: { id: string; commonName: string; scientificName: string }[],
  outDir: string,
  perSheet = 16,
): string[] {
  mkdirSync(outDir, { recursive: true });
  const tiles: { path: string; label: string }[] = [];
  species.forEach((s) => {
    for (const p of credits.photos[s.id] ?? []) {
      const n = p.role === 'primary' ? 1 : 2;
      tiles.push({
        path: join(photosDir, p.file),
        label: `${s.commonName}\n${s.scientificName} #${n} (${p.source === 'iNaturalist' ? 'iNat' : 'Commons'})`,
      });
    }
  });
  const sheets: string[] = [];
  for (let i = 0; i < tiles.length; i += perSheet) {
    const out = join(outDir, `sheet-${sheets.length + 1}.png`);
    const args = ['montage', '-pointsize', '15', '-background', 'white'];
    const font = sheetFont();
    if (font) args.push('-font', font);
    for (const t of tiles.slice(i, i + perSheet)) args.push('-label', t.label, t.path);
    args.push('-tile', '4x', '-geometry', '320x240+6+6', out);
    magick(args);
    sheets.push(out);
  }
  return sheets;
}
