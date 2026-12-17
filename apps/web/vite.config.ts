import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/**
 * Offline support without extra dependencies: after the bundle is written, emit `sw.js`
 * with the exact list of files to precache (the app shell, its code including the bundled
 * Michigan region pack, the 3D plant library, icons and the manifest). The cache name is a
 * hash of that list, so a new build replaces the old cache. The optional WeedsJS trial and
 * the standalone 3D demo page are left out; they are cached the first time they are used.
 */
function offline(): Plugin {
  return {
    name: 'fstg-offline',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const files = Object.keys(bundle).filter(
        (f) => !/(^|\/)(demo3d|demo-3d|weeds)[-.]/.test(f) && !f.endsWith('.map'),
      );
      const assets = [
        './',
        ...files.map((f) => `./${f}`),
        './manifest.webmanifest',
        './icons/icon-192.png',
        './icons/icon-512.png',
        './icons/icon-maskable-512.png',
        './icons/apple-touch-icon.png',
        './icons/favicon-48.png',
      ].filter((f) => f !== './index.html');
      const version = createHash('sha256').update(assets.join('\n')).digest('hex').slice(0, 12);
      const source = `/* Four Seasons Total Gardening: offline cache (generated at build) */
const CACHE = 'fstg-${version}';
const ASSETS = ${JSON.stringify(assets)};
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('fstg-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    // the app is one page: online first (fresh index), the cached shell when offline
    e.respondWith(
      fetch(req)
        .then((r) => {
          const copy = r.clone();
          if (r.ok) caches.open(CACHE).then((c) => c.put('./', copy));
          return r;
        })
        .catch(() => caches.match('./', { ignoreSearch: true, ignoreVary: true })),
    );
    return;
  }
  e.respondWith(
    caches.match(req, { ignoreSearch: true, ignoreVary: true }).then(
      (hit) =>
        hit ||
        fetch(req).then((r) => {
          if (r.ok) {
            const copy = r.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return r;
        }),
    ),
  );
});
`;
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

export default defineConfig({
  base: './',
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  plugins: [offline()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        demo3d: resolve(import.meta.dirname, 'demo-3d.html'),
      },
    },
  },
});
