import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const USER_AGENT =
  'fstg-data-loop/0.1 (+https://github.com/nock4/four-seasons-total-gardening; Michigan native plant evidence)';

export const MIN_INTERVAL_MS = 2000;
export const MAX_PER_HOST = 100;
export const MAX_RETRIES = 2;

export function defaultCacheDir(): string {
  return process.env.FSTG_DATA_CACHE ?? join(homedir(), '.cache', 'fstg-data');
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface Snapshot {
  url: string;
  key: string;
  sha256: string;
  bytes: number;
  fetchedAt: string;
  etag?: string;
  lastModified?: string;
  status: 'fetched' | 'not-modified' | 'cached';
  path: string;
}

export class SourceStopped extends Error {
  constructor(
    public host: string,
    public reason: string,
  ) {
    super(`source stopped (${host}): ${reason}`);
  }
}

export interface GetOptions {
  maxAgeMs?: number;
  method?: 'GET' | 'POST';
  body?: string;
  contentType?: string;
  /** Transform applied before the snapshot is written; the checksum is of the redacted body. */
  redact?: (raw: Buffer) => Buffer;
}

export interface PoliteOptions {
  cacheDir?: string;
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  minIntervalMs?: number;
  maxPerHost?: number;
  random?: () => number;
  /** When true, never touch the network: cached snapshots only. */
  offline?: boolean;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * One outstanding request per host, at most one every 2 s and 100 per host per
 * run, retries at most twice with jitter and Retry-After, hard stop on 401/403.
 * Every body is written to a checksum-pinned snapshot in the cache directory.
 */
export class PoliteClient {
  readonly cacheDir: string;
  private fetchImpl: FetchLike;
  private sleep: (ms: number) => Promise<void>;
  private now: () => number;
  private minIntervalMs: number;
  private maxPerHost: number;
  private random: () => number;
  private offline: boolean;
  private lastAt = new Map<string, number>();
  private counts = new Map<string, number>();
  private queues = new Map<string, Promise<unknown>>();
  readonly stopped = new Map<string, string>();
  readonly log: { host: string; status: number | string; key: string }[] = [];

  constructor(opts: PoliteOptions = {}) {
    this.cacheDir = opts.cacheDir ?? defaultCacheDir();
    this.fetchImpl = opts.fetchImpl ?? ((u, i) => fetch(u, i));
    this.sleep = opts.sleep ?? realSleep;
    this.now = opts.now ?? Date.now;
    this.minIntervalMs = opts.minIntervalMs ?? MIN_INTERVAL_MS;
    this.maxPerHost = opts.maxPerHost ?? MAX_PER_HOST;
    this.random = opts.random ?? Math.random;
    this.offline = opts.offline ?? false;
  }

  requestCount(host: string): number {
    return this.counts.get(host) ?? 0;
  }

  private paths(key: string) {
    const safe = key.replace(/[^A-Za-z0-9._-]/g, '_');
    const dir = join(this.cacheDir, 'snapshots');
    return { dir, body: join(dir, safe), meta: join(dir, `${safe}.meta.json`) };
  }

  readSnapshot(key: string): { snap: Snapshot; body: Buffer } | null {
    const p = this.paths(key);
    if (!existsSync(p.meta) || !existsSync(p.body)) return null;
    const snap = JSON.parse(readFileSync(p.meta, 'utf8')) as Snapshot;
    const body = readFileSync(p.body);
    const sha = createHash('sha256').update(body).digest('hex');
    if (sha !== snap.sha256)
      throw new SourceStopped(new URL(snap.url).host, `checksum anomaly for ${key}`);
    return { snap: { ...snap, status: 'cached', path: p.body }, body };
  }

  /**
   * GET (or POST) with snapshot caching. `maxAgeMs` reuses a fresh snapshot
   * without any request; otherwise a conditional GET revalidates it.
   */
  async get(
    url: string,
    key: string,
    opts: GetOptions = {},
  ): Promise<{ snap: Snapshot; body: Buffer }> {
    const host = new URL(url).host;
    const cached = this.readSnapshot(key);
    if (
      cached &&
      (this.offline ||
        (opts.maxAgeMs !== undefined &&
          this.now() - Date.parse(cached.snap.fetchedAt) < opts.maxAgeMs))
    ) {
      return cached;
    }
    if (this.offline) throw new SourceStopped(host, `offline and no snapshot for ${key}`);
    const prev = this.queues.get(host) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(() => this.doFetch(url, key, host, cached, opts));
    this.queues.set(host, run);
    return run;
  }

  private async throttle(host: string) {
    const stop = this.stopped.get(host);
    if (stop) throw new SourceStopped(host, stop);
    const n = this.counts.get(host) ?? 0;
    if (n >= this.maxPerHost) {
      throw new SourceStopped(host, `per-host budget of ${this.maxPerHost} requests reached`);
    }
    const last = this.lastAt.get(host);
    if (last !== undefined) {
      const wait = last + this.minIntervalMs - this.now();
      if (wait > 0) await this.sleep(wait);
    }
    this.lastAt.set(host, this.now());
    this.counts.set(host, n + 1);
  }

  private async doFetch(
    url: string,
    key: string,
    host: string,
    cached: { snap: Snapshot; body: Buffer } | null,
    opts: GetOptions,
  ): Promise<{ snap: Snapshot; body: Buffer }> {
    for (let attempt = 0; ; attempt++) {
      await this.throttle(host);
      const headers: Record<string, string> = { 'User-Agent': USER_AGENT, Accept: '*/*' };
      if (opts.contentType) headers['Content-Type'] = opts.contentType;
      if (cached && (opts.method ?? 'GET') === 'GET') {
        if (cached.snap.etag) headers['If-None-Match'] = cached.snap.etag;
        if (cached.snap.lastModified) headers['If-Modified-Since'] = cached.snap.lastModified;
      }
      let res: Response;
      try {
        res = await this.fetchImpl(url, { method: opts.method ?? 'GET', headers, body: opts.body });
      } catch (err) {
        this.log.push({ host, status: 'network-error', key });
        if (attempt >= MAX_RETRIES) throw new SourceStopped(host, `network error: ${String(err)}`);
        await this.sleep(this.backoff(attempt, null));
        continue;
      }
      this.log.push({ host, status: res.status, key });
      if (res.status === 304 && cached) {
        const snap: Snapshot = {
          ...cached.snap,
          status: 'not-modified',
          fetchedAt: new Date(this.now()).toISOString(),
        };
        this.writeMeta(key, snap);
        return { snap, body: cached.body };
      }
      if (res.status === 401 || res.status === 403) {
        const reason = `HTTP ${res.status} (needs credentials or blocked); source stopped for this run`;
        this.stopped.set(host, reason);
        throw new SourceStopped(host, reason);
      }
      if (res.status === 429 || res.status >= 500) {
        if (attempt >= MAX_RETRIES)
          throw new SourceStopped(host, `HTTP ${res.status} after retries; deferred`);
        await this.sleep(this.backoff(attempt, res.headers.get('retry-after')));
        continue;
      }
      if (!res.ok) throw new SourceStopped(host, `HTTP ${res.status} for ${key}`);
      const raw = Buffer.from(await res.arrayBuffer());
      // Redaction runs before anything touches disk (e.g. strip coordinates).
      const body = opts.redact ? opts.redact(raw) : raw;
      const snap: Snapshot = {
        url,
        key,
        sha256: createHash('sha256').update(body).digest('hex'),
        bytes: body.length,
        fetchedAt: new Date(this.now()).toISOString(),
        status: 'fetched',
        path: this.paths(key).body,
      };
      const etag = res.headers.get('etag');
      const lm = res.headers.get('last-modified');
      if (etag) snap.etag = etag;
      if (lm) snap.lastModified = lm;
      this.writeSnapshot(key, body, snap);
      return { snap, body };
    }
  }

  private backoff(attempt: number, retryAfter: string | null): number {
    const ra = retryAfter ? Number(retryAfter) : NaN;
    if (Number.isFinite(ra) && ra >= 0) return Math.min(ra, 120) * 1000;
    return 2 ** attempt * 2000 + Math.floor(this.random() * 1000);
  }

  private writeSnapshot(key: string, body: Buffer, snap: Snapshot) {
    const p = this.paths(key);
    mkdirSync(p.dir, { recursive: true });
    writeFileSync(`${p.body}.tmp`, body);
    renameSync(`${p.body}.tmp`, p.body);
    this.writeMeta(key, snap);
  }

  private writeMeta(key: string, snap: Snapshot) {
    const p = this.paths(key);
    mkdirSync(p.dir, { recursive: true });
    writeFileSync(p.meta, JSON.stringify(snap, null, 2));
  }
}
