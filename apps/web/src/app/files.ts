/** Opening project files and the demo. */
import { makeProjectId, parseProjectText } from '../core/projectFile';
import type { Project } from '@fstg/schemas';
import { listProjects, loadProject, saveBackdropImage, saveProject } from '../core/storage';
import { imageKeyFor, projectForDevice } from '../core/aerial';
import { buildDemo, DEMO_ID } from '../core/demo';
import { ctx, flushSave, openProject, packSpecies, toast } from './store';

const known = new Set(packSpecies.map((s) => s.id));

export async function importFile(f: File): Promise<boolean> {
  const text = await f.text();
  const r = parseProjectText(text, known);
  if (!r.ok) {
    toast(r.errors.slice(0, 3).join(' '), 'error');
    return false;
  }
  let p = r.project;
  const existing = await loadProject(p.id).catch(() => null);
  if (existing && JSON.stringify(existing) !== JSON.stringify(projectForDevice(p))) {
    // don't overwrite a different local copy: open the file as a new project
    p = { ...p, id: makeProjectId(), name: `${p.name} (from file)`.slice(0, 200) };
  }
  p = await keepBackdropOnDevice(p);
  await flushSave();
  await saveProject(p);
  openProject(p);
  toast(`Opened “${p.name}”.`);
  return true;
}

/**
 * A file exported with its aerial photo carries the picture and its location: move them
 * into this device's storage, so the saved project holds neither. A picture layer that
 * arrived without its picture is dropped.
 */
async function keepBackdropOnDevice(p: Project): Promise<Project> {
  const b = p.site.backdrop;
  if (!b) return p;
  const { backdrop: _b, ...site } = p.site;
  if (!b.image?.startsWith('data:image/')) return { ...p, site };
  try {
    const blob = await (await fetch(b.image)).blob();
    const key = imageKeyFor(p.id);
    await saveBackdropImage({ key, projectId: p.id, blob, geo: b.geo, credit: b.credit });
    return projectForDevice({ ...p, site: { ...p.site, backdrop: { ...b, imageKey: key } } });
  } catch {
    return { ...p, site };
  }
}

export async function openDemo(): Promise<void> {
  await flushSave();
  const saved = await loadProject(DEMO_ID).catch(() => null);
  const p = saved ?? buildDemo(ctx);
  if (!saved) await saveProject(p);
  openProject(p);
}

export async function openSaved(id: string): Promise<boolean> {
  const p = await loadProject(id).catch(() => null);
  if (!p) return false;
  await flushSave();
  openProject(p);
  return true;
}

export { listProjects };
