/**
 * USDA Forest Service, Silvics of North America (Agriculture Handbook 654, 1990; federal
 * public domain). One species account per tree; the loop reads only the shade-tolerance
 * class. The original web edition (srs.fs.usda.gov/pubs/misc/ag_654) is offline, so the
 * archived copy at the Internet Archive is read (raw `id_` capture, no toolbar).
 */
import { createHash } from 'node:crypto';
import type { PoliteClient } from '../http';

const DAY = 86_400_000;
const CONIFER_FAMILIES = /^(Pinaceae|Cupressaceae|Taxaceae)$/;

export type ShadeLevel = 'low' | 'medium' | 'high';

export function silvicsUrl(name: string, family: string): string {
  const [genus, epithet] = name.toLowerCase().split(' ');
  const vol = CONIFER_FAMILIES.test(family) ? 1 : 2;
  return `https://www.srs.fs.usda.gov/pubs/misc/ag_654/volume_${vol}/${genus}/${epithet}.htm`;
}

export function archiveUrl(url: string): string {
  return `https://web.archive.org/web/2021id_/${url}`;
}

const CLASS = /\b(very (?:in)?tolerant|moderately (?:in)?tolerant|intermediate|(?:in)?tolerant)\b/i;

export function shadeLevel(phrase: string): ShadeLevel {
  const p = phrase.toLowerCase();
  if (/intolerant/.test(p)) return 'low';
  if (/intermediate|moderately/.test(p)) return 'medium';
  return 'high';
}

const strip = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ');

/** Reader A: the "Reaction to Competition" paragraph, first class word next to "shade". */
export function readerA(html: string): string | null {
  const text = strip(html);
  const i = text.search(/Reaction to Competition/i);
  if (i < 0) return null;
  const para = text.slice(i, i + 1500);
  const m =
    /(?:shade[^.]{0,60}?|)\b(very (?:in)?tolerant|moderately (?:in)?tolerant|intermediate|(?:in)?tolerant)\b[^.]{0,40}shade|\bshade[^.]{0,60}?\b(very (?:in)?tolerant|moderately (?:in)?tolerant|intermediate|(?:in)?tolerant)\b/i.exec(
      para,
    );
  if (!m) return null;
  return (m[1] ?? m[2] ?? '').toLowerCase();
}

/** Reader B: first sentence anywhere that says "...tolerant of shade" or "shade tolerance is ...". */
export function readerB(html: string): string | null {
  const sentences = strip(html).split(/(?<=\.)\s+/);
  for (const s of sentences) {
    if (!/shade/i.test(s)) continue;
    if (!/(tolerant|intolerant|intermediate)/i.test(s)) continue;
    const m = CLASS.exec(s);
    if (m) return m[1]!.toLowerCase();
  }
  return null;
}

export interface SilvicsShade {
  url: string;
  archived: string;
  sha256: string;
  phraseA: string | null;
  phraseB: string | null;
  level: ShadeLevel | null;
  agree: boolean;
}

export async function fetchSilvicsShade(
  client: PoliteClient,
  name: string,
  family: string,
): Promise<SilvicsShade | null> {
  const url = silvicsUrl(name, family);
  const archived = archiveUrl(url);
  let body: Buffer;
  try {
    ({ body } = await client.get(archived, `silvics-${name.replace(/\s+/g, '-')}.html`, {
      maxAgeMs: 365 * DAY,
    }));
  } catch (err) {
    // 404 = no Silvics account for this species; anything else (429, network) is a source
    // failure the caller reports, never "no account".
    if (/HTTP 404/.test(err instanceof Error ? err.message : String(err))) return null;
    throw err;
  }
  const html = body.toString('utf8');
  if (!/Silvics|Reaction to Competition/i.test(html)) return null;
  const a = readerA(html);
  const b = readerB(html);
  const la = a ? shadeLevel(a) : null;
  const lb = b ? shadeLevel(b) : null;
  return {
    url,
    archived,
    sha256: createHash('sha256').update(body).digest('hex'),
    phraseA: a,
    phraseB: b,
    level: la,
    agree: la !== null && la === lb,
  };
}

/**
 * The Internet Archive answers Node's built-in fetch with HTTP 429 but serves curl, so the
 * Silvics reader fetches through the system curl (same polite client: throttle, cache, budget).
 */
export async function curlFetch(url: string): Promise<Response> {
  const { execFile } = await import('node:child_process');
  return new Promise((resolve, reject) => {
    execFile(
      'curl',
      ['-sL', '-m', '60', '-A', 'curl/8 (fstg-data-loop)', '-w', '\n%{http_code}', url],
      { encoding: 'buffer', maxBuffer: 20 * 1024 * 1024 },
      (err, stdout) => {
        if (err) return reject(err);
        const buf = stdout as Buffer;
        const cut = buf.lastIndexOf(0x0a);
        const status = Number(buf.subarray(cut + 1).toString('utf8'));
        resolve(new Response(new Uint8Array(buf.subarray(0, cut)), { status: status || 599 }));
      },
    );
  });
}
