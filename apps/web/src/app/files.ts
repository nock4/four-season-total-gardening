/** Opening project files and the demo. */
import { makeProjectId, parseProjectText } from '../core/projectFile';
import { listProjects, loadProject, saveProject } from '../core/storage';
import { buildDemo, DEMO_ID } from '../core/demo';
import { allSpecies, ctx, flushSave, openProject, toast } from './store';

const known = new Set(allSpecies.map((s) => s.id));

export async function importFile(f: File): Promise<boolean> {
  const text = await f.text();
  const r = parseProjectText(text, known);
  if (!r.ok) {
    toast(r.errors.slice(0, 3).join(' '), 'error');
    return false;
  }
  let p = r.project;
  const existing = await loadProject(p.id).catch(() => null);
  if (existing && JSON.stringify(existing) !== JSON.stringify(p)) {
    // don't overwrite a different local copy: open the file as a new project
    p = { ...p, id: makeProjectId(), name: `${p.name} (from file)`.slice(0, 200) };
  }
  await flushSave();
  await saveProject(p);
  openProject(p);
  toast(`Opened “${p.name}”.`);
  return true;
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
