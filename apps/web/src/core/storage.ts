/** Local saving in the browser (IndexedDB). Nothing leaves the device. */
import type { Project } from '@fstg/schemas';

const DB_NAME = 'fstg';
const DB_VERSION = 2;

export interface SavedProjectMeta {
  id: string;
  name: string;
  updatedAt: number;
}
interface SavedProject extends SavedProjectMeta {
  project: Project;
}

/** Underlay image settings (the picture stays on this device; it is not in the project file). */
export interface Underlay {
  projectId: string;
  blob: Blob;
  /** Picture width on the plan, metres. */
  width: number;
  x: number;
  y: number;
  opacity: number;
  visible: boolean;
}

let dbp: Promise<IDBDatabase> | null = null;

function idb(): IDBFactory {
  const f = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  if (!f) throw new Error('This browser cannot save projects locally (no IndexedDB).');
  return f;
}

function open(): Promise<IDBDatabase> {
  dbp ??= new Promise((resolve, reject) => {
    const req = idb().open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('projects'))
        db.createObjectStore('projects', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('underlays'))
        db.createObjectStore('underlays', { keyPath: 'projectId' });
      if (!db.objectStoreNames.contains('backdrops'))
        db.createObjectStore('backdrops', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

/** For tests: forget the cached connection. */
export function resetStorageForTests(): void {
  dbp = null;
}

function run<T>(
  store: 'projects' | 'underlays' | 'backdrops',
  mode: IDBTransactionMode,
  f: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(store, mode);
        const req = f(tx.objectStore(store));
        tx.oncomplete = () => resolve(req.result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      }),
  );
}

export async function saveProject(p: Project, now = Date.now()): Promise<void> {
  const rec: SavedProject = { id: p.id, name: p.name, updatedAt: now, project: p };
  await run('projects', 'readwrite', (s) => s.put(rec));
}

export async function loadProject(id: string): Promise<Project | null> {
  const rec = await run<SavedProject | undefined>('projects', 'readonly', (s) => s.get(id));
  return rec?.project ?? null;
}

export async function listProjects(): Promise<SavedProjectMeta[]> {
  const all = await run<SavedProject[]>('projects', 'readonly', (s) => s.getAll());
  return all
    .map(({ id, name, updatedAt }) => ({ id, name, updatedAt }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteProject(id: string): Promise<void> {
  await run('projects', 'readwrite', (s) => s.delete(id));
  await run('underlays', 'readwrite', (s) => s.delete(id));
  await pruneBackdropImages(id, []);
}

export async function saveUnderlay(u: Underlay): Promise<void> {
  await run('underlays', 'readwrite', (s) => s.put(u));
}

export async function loadUnderlay(projectId: string): Promise<Underlay | null> {
  return (
    (await run<Underlay | undefined>('underlays', 'readonly', (s) => s.get(projectId))) ?? null
  );
}

export async function deleteUnderlay(projectId: string): Promise<void> {
  await run('underlays', 'readwrite', (s) => s.delete(projectId));
}

/**
 * The picture under a garden's plan (an aerial or the owner's own photo), kept only on
 * this device. `geo` is where an aerial was taken from; it never goes into the project.
 */
export interface BackdropImage {
  key: string;
  projectId: string;
  blob: Blob;
  geo?: { lat: number; lon: number } | undefined;
  credit?: string | undefined;
}

export async function saveBackdropImage(rec: BackdropImage): Promise<void> {
  await run('backdrops', 'readwrite', (s) => s.put(rec));
}

export async function loadBackdropImage(key: string): Promise<BackdropImage | null> {
  return (await run<BackdropImage | undefined>('backdrops', 'readonly', (s) => s.get(key))) ?? null;
}

/** Forget every picture of a garden except `keep` (undo may still need the current one). */
export async function pruneBackdropImages(projectId: string, keep: string[]): Promise<void> {
  const all = await run<BackdropImage[]>('backdrops', 'readonly', (s) => s.getAll());
  for (const r of all)
    if (r.projectId === projectId && !keep.includes(r.key))
      await run('backdrops', 'readwrite', (s) => s.delete(r.key));
}
