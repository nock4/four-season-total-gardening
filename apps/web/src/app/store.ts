/** App state: one small observable store. Project edits only go through `run()` (commands). */
import { useEffect, useState } from 'preact/hooks';
import type { Command, Drainage, LightLevel, Moisture, Project, SoilTexture } from '@fstg/schemas';

type HardscapeKindT = Project['site']['hardscape'][number]['kind'];
import { contextFromPack } from '@fstg/engine';
import { objects, rules, species, styles } from '@fstg/region-us-mi-se';
import {
  applyCommands,
  canRedo,
  canUndo,
  openSession,
  redo as redoS,
  undo as undoS,
  type Session,
} from '../core/session';
import { saveProject } from '../core/storage';
import type { UnitSystem } from '../core/units';

export const ctx = contextFromPack(species, rules, styles, objects);
export const objectTypes = objects;
export const objectTypeById = new Map(objects.map((o) => [o.id, o]));
export const allStyles = styles;
export const speciesById = new Map(species.map((s) => [s.id, s]));
export const allSpecies = species;

export type ToolId =
  | 'select'
  | 'lot'
  | 'house'
  | 'door'
  | 'window'
  | 'hardscape'
  | 'tree'
  | 'wire'
  | 'sun'
  | 'soil'
  | 'moisture'
  | 'bed'
  | 'drift'
  | 'matrix'
  | 'scatter'
  | 'plant'
  | 'object';

export const PLANT_TOOLS: ToolId[] = ['drift', 'matrix', 'scatter', 'plant'];

export interface ToolOptions {
  hardscapeKind: HardscapeKindT;
  sunLevel: LightLevel;
  sunHours: number;
  texture: SoilTexture;
  drainage: Drainage;
  moisture: Moisture;
  scatterCount: number;
  treeCrown: number;
  treeHeight: number;
  wireHeight: number;
  freehand: boolean;
  objectType: string;
}

export interface UnderlayView {
  url: string;
  width: number;
  x: number;
  y: number;
  opacity: number;
  visible: boolean;
}

export type Panel = 'plants' | 'details' | 'totals' | 'checks';

export interface State {
  screen: 'start' | 'editor' | 'wizard';
  session: Session | null;
  units: UnitSystem;
  mode: 'site' | 'plant';
  tool: ToolId;
  opts: ToolOptions;
  selected: string | null;
  plantId: string | null;
  infoId: string | null;
  panel: Panel;
  sheetOpen: boolean;
  snap: boolean;
  showZones: boolean;
  underlay: UnderlayView | null;
  toast: { text: string; kind: 'info' | 'error' } | null;
  saved: 'saved' | 'saving' | 'error';
  /** Points of the shape being drawn (metres). */
  draft: [number, number][];
  dialog: null | 'dims' | 'underlay' | 'newProject' | 'restyle' | 'print';
  /** Bumps to ask the canvas to fit the lot in view. */
  fitRev: number;
}

const initial: State = {
  screen: 'start',
  session: null,
  units: (globalThis.localStorage?.getItem('fstg.units') as UnitSystem) || 'ft',
  mode: 'site',
  tool: 'select',
  opts: {
    hardscapeKind: 'patio',
    sunLevel: 'full',
    sunHours: 8,
    texture: 'loam',
    drainage: 'moderate',
    moisture: 'medium',
    scatterCount: 12,
    treeCrown: 6,
    treeHeight: 10,
    wireHeight: 7,
    freehand: false,
    objectType: 'bench',
  },
  selected: null,
  plantId: null,
  infoId: null,
  panel: 'plants',
  sheetOpen: false,
  snap: true,
  showZones: true,
  underlay: null,
  toast: null,
  saved: 'saved',
  draft: [],
  dialog: null,
  fitRev: 0,
};

let state: State = initial;
const subs = new Set<() => void>();

export const getState = () => state;
export function setState(patch: Partial<State> | ((s: State) => Partial<State>)): void {
  const p = typeof patch === 'function' ? patch(state) : patch;
  state = { ...state, ...p };
  if (p.units) globalThis.localStorage?.setItem('fstg.units', p.units);
  subs.forEach((f) => f());
}
export function subscribe(f: () => void): () => void {
  subs.add(f);
  return () => subs.delete(f);
}

export function useStore(): State {
  const [, force] = useState(0);
  useEffect(() => subscribe(() => force((n) => n + 1)), []);
  return state;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(text: string, kind: 'info' | 'error' = 'info'): void {
  setState({ toast: { text, kind } });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => setState({ toast: null }), kind === 'error' ? 6000 : 2600);
}

/** The one write path: run commands as a single undoable step. */
export function run(cmds: Command[], label: string): boolean {
  const s = state.session;
  if (!s || !cmds.length) return false;
  const r = applyCommands(s, cmds, label, ctx);
  if (!r.ok) {
    toast(`Couldn't ${label.toLowerCase()}: ${r.error}`, 'error');
    return false;
  }
  setState({ session: r.session });
  scheduleSave();
  return true;
}

export function undo(): void {
  const s = state.session;
  if (!s || !canUndo(s)) return;
  const label = s.past[s.past.length - 1]!.label;
  const next = undoS(s, ctx);
  setState({ session: next, selected: keepSelection(next.project) });
  toast(`Undid: ${label}`);
  scheduleSave();
}
export function redo(): void {
  const s = state.session;
  if (!s || !canRedo(s)) return;
  const label = s.future[0]!.label;
  const next = redoS(s, ctx);
  setState({ session: next, selected: keepSelection(next.project) });
  toast(`Redid: ${label}`);
  scheduleSave();
}

function keepSelection(p: Project): string | null {
  const id = state.selected;
  if (!id) return null;
  const json = JSON.stringify(p);
  return json.includes(`"id":"${id}"`) || id === 'lot' || (id === 'house' && p.site.house)
    ? id
    : null;
}

export function openProject(p: Project): void {
  setState({
    screen: 'editor',
    session: openSession(p, ctx),
    selected: null,
    tool: 'select',
    infoId: null,
    underlay: null,
    saved: 'saved',
    draft: [],
    dialog: null,
    fitRev: state.fitRev + 1,
  });
  if (location.hash !== `#/p/${p.id}`) history.replaceState(null, '', `#/p/${p.id}`);
}

export function closeProject(): void {
  flushSave();
  setState({ screen: 'start', session: null, selected: null, underlay: null });
  history.replaceState(null, '', '#/');
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
let pending: Promise<void> = Promise.resolve();
export function scheduleSave(): void {
  setState({ saved: 'saving' });
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 350);
}
export function flushSave(): Promise<void> {
  clearTimeout(saveTimer);
  const p = state.session?.project;
  if (!p) return pending;
  pending = pending
    .then(() => saveProject(p))
    .then(
      () => {
        if (state.session?.project === p) setState({ saved: 'saved' });
      },
      () => setState({ saved: 'error' }),
    );
  return pending;
}
