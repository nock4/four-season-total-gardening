import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { afterAll } from 'vitest';
import { PoliteClient, type FetchLike } from '../src/http';

const created: string[] = [];
// Each test file imports this module fresh, so this runs after every file.
afterAll(() => {
  for (const d of created.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** Temp dir removed after the test file finishes. */
export function tempDir(prefix = 'fstg-data-test-'): string {
  const d = mkdtempSync(join(tmpdir(), prefix));
  created.push(d);
  return d;
}

/**
 * Frozen pack state from before the 2026-12-16 apply (see fixtures/pre-apply-2026-12-16/README.md).
 * Tests read this, never the live regions/ files, so applying real proposals can't break them.
 */
export const FIXTURE = join(
  dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'pre-apply-2026-12-16',
);

/** A temp repo root holding a copy of the frozen pack + evidence (+ chosen proposals files). */
export function fixtureSandbox(prefix: string, proposals: string[] = []) {
  const root = tempDir(prefix);
  const dir = join(root, 'regions', 'us-mi-se');
  mkdirSync(join(dir, 'data-loop', 'proposals'), { recursive: true });
  cpSync(join(FIXTURE, 'species.json'), join(dir, 'species.json'));
  cpSync(join(FIXTURE, 'evidence'), join(dir, 'evidence'), { recursive: true });
  for (const p of proposals)
    cpSync(join(FIXTURE, 'proposals', p), join(dir, 'data-loop', 'proposals', p));
  return { root, dir };
}

/** Build a small deflate ZIP in memory (test fixture only). */
export function makeZip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content, 'utf8');
    const comp = deflateRawSync(data);
    const nameBuf = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, comp);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

export interface MockRoute {
  status?: number;
  body?: string | Buffer;
  headers?: Record<string, string>;
}

/** Fake fetch keyed by URL prefix; records calls. No network in tests. */
export function mockFetch(routes: Record<string, MockRoute | MockRoute[]>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const counters = new Map<string, number>();
  const impl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const key = Object.keys(routes)
      .filter((k) => url.startsWith(k))
      .sort((a, b) => b.length - a.length)[0];
    if (!key) return new Response('not found', { status: 404 });
    const r = routes[key]!;
    let route: MockRoute;
    if (Array.isArray(r)) {
      const i = counters.get(key) ?? 0;
      counters.set(key, i + 1);
      route = r[Math.min(i, r.length - 1)]!;
    } else route = r;
    const body = route.body === undefined ? '' : route.body;
    const status = route.status ?? 200;
    const payload =
      status === 204 || status === 304
        ? null
        : typeof body === 'string'
          ? body
          : new Uint8Array(body);
    return new Response(payload, {
      status,
      headers: route.headers,
    });
  };
  return { impl, calls };
}

export function testClient(fetchImpl: FetchLike, cacheDir = tempDir()) {
  let t = 1_700_000_000_000;
  const sleeps: number[] = [];
  const client = new PoliteClient({
    cacheDir,
    fetchImpl,
    now: () => t,
    sleep: async (ms) => {
      sleeps.push(ms);
      t += ms;
    },
    random: () => 0,
  });
  return { client, sleeps, advance: (ms: number) => (t += ms), cacheDir };
}

/** Repo root (read-only use: committed research inputs such as the garden dossiers). */
export const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
