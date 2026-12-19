/** App state: one small observable store. Project edits only go through `run()` (commands). */
import type { SunStudyState } from './SunStudy';
import { useLayoutEffect, useState } from 'preact/hooks';
import type {
  Command,
  Drainage,
  LightLevel,
  Moisture,
  Project,
  SoilTexture,
  Species,
} from '@fstg/schemas';
import { userPlantToSpecies } from '../core/userPlants';

type HardscapeKindT = Project['site']['hardscape'][number]['kind'];
import { contextFromPack } from '@fstg/engine';
import { objects, rules, species, starters, styles } from '@fstg/region-us-mi-se';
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
import type { PlanDiff } from '../core/ai';
import type { UnitSystem } from '../core/units';
import { parsePanelPrefs, type PanelPrefs } from '../core/shell';
import { isDesktop } from './desktop';
import { hitKind } from '../core/selection';
import { isBeginner, setBeginner } from '../core/firstrun';

export const ctx = contextFromPack(species, rules, styles, objects, starters);
export const allStarters = starters;
export const objectTypes = objects;
export const objectTypeById = new Map(objects.map((o) => [o.id, o]));
export const allStyles = styles;
/** Pack species plus the open garden's own plants ("user:…"), kept in step by setState. */
export const speciesById = new Map(species.map((s) => [s.id, s]));
export const allSpecies: Species[] = [...species];
export const packSpecies = species;
/** Bumps whenever the garden's own plants change (for memos over allSpecies). */
export let userPlantsRev = 0;
let userPlantsRef: unknown = undefined;
function syncUserPlants(p: Project | null | undefined): void {
  const ups = p?.userPlants;
  if (ups === userPlantsRef) return;
  userPlantsRef = ups;
  for (const id of [...speciesById.keys()]) if (id.startsWith('user:')) speciesById.delete(id);
  allSpecies.length = species.length;
  for (const u of ups ?? []) {
    const s = userPlantToSpecies(u);
    speciesById.set(s.id, s);
    allSpecies.push(s);
  }
  userPlantsRev++;
}

export type ToolId =
  | 'select'
  | 'hand'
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

export type Panel = 'plants' | 'details' | 'totals' | 'checks' | 'ai';

/** A pasted AI reply being previewed on the plan (nothing applied yet). */
export interface AiPreview {
  project: Project;
  report: Session['report'];
  commands: Command[];
  note: string;
  diff: PlanDiff;
  fixes: string[];
  stale: boolean;
}

export interface State {
  agentConnected?: boolean;
  screen: 'start' | 'editor' | 'wizard' | 'starters' | 'firstrun' | 'summary';
  session: Session | null;
  units: UnitSystem;
  mode: 'site' | 'plant';
  tool: ToolId;
  opts: ToolOptions;
  /** The primary selected item (the Inspector shows it); the last one clicked. */
  selected: string | null;
  /**
   * Everything selected (multi-select), primary last. Kept in step with `selected`:
   * setting only `selected` makes this [selected]; setting only this sets `selected`.
   */
  multi: string[];
  plantId: string | null;
  infoId: string | null;
  panel: Panel;
  sheetOpen: boolean;
  snap: boolean;
  showZones: boolean;
  underlay: UnderlayView | null;
  /** Object URL of the picture under the plan (loaded from this device's storage). */
  backdropUrl: { key: string; url: string } | null;
  /** Changing the picture under the plan: move, turn or resize it, or calibrate its scale. */
  backdropMode: null | 'adjust' | 'calibrate';
  /** The measure tool is on (its readings are never saved unless pinned as a note). */
  measure: boolean;
  /** The Add a plant form: open with a name to start from, or editing one of your plants. */
  plantForm: { name: string; editId?: string } | null;
  toast: { text: string; kind: 'info' | 'error' } | null;
  saved: 'saved' | 'saving' | 'error';
  /** Points of the shape being drawn (metres). */
  draft: [number, number][];
  dialog:
    | null
    | 'dims'
    | 'underlay'
    | 'aerial'
    | 'newProject'
    | 'restyle'
    | 'print'
    | 'poster'
    | 'export'
    | 'help'
    | 'about'
    | 'shortcuts'
    | 'care'
    | 'stakeout';
  /** Bumps to ask the canvas to fit the lot in view. */
  fitRev: number;
  /**
   * What the next fit shows: 'auto' frames the planted beds when there are any (a newly
   * opened or applied plan), else the lot; 'lot' always shows the whole lot (Fit button).
   */
  fitTo: 'auto' | 'lot' | 'selection';
  /** Desktop shell: side panel widths, open/closed, tool labels, minimap (remembered). */
  shell: PanelPrefs;
  /** Plan (2D) or the 3D view. */
  view: 'plan' | '3d';
  /** 3D look: season and plant age. */
  season: Season3d;
  age: Age3d;
  /** 3D quality preset; 'auto' picks from the device. */
  quality: Quality3d;
  /** WeedsJS grass/flower/vine models in 3D (trial, behind a flag). */
  weeds3d: boolean;
  /** Copy-paste AI: the reply being previewed, if any. */
  aiPreview: AiPreview | null;
  /** Layers panel (view only, per garden on this device): hidden ids are not drawn or picked. */
  hidden: string[];
  /** Locked ids are drawn but can't be picked or dragged. */
  locked: string[];
  /** The bed a library plant is being dragged over (its fit shows in the library). */
  dropBed: string | null;
  /** Sun and shade study (view only; never saved): month, time, heat map. Null = off. */
  sunStudy: SunStudyState | null;
  /** The calmer editor (fewer tools, tips instead of checks); per device. */
  beginner: boolean;
}

export type Season3d = 'spring' | 'summer' | 'fall' | 'winter';
export type Age3d = 'year1' | 'year3' | 'mature';
export type Quality3d = 'auto' | 'low' | 'medium' | 'high';

/** WeedsJS flag: ?weeds=1 / ?weeds=0 overrides the default (see WEEDS_DEFAULT). */
export const WEEDS_DEFAULT = false;
function weedsFlag(): boolean {
  const q = globalThis.location?.search ?? '';
  const m = q.match(/[?&]weeds=(0|1)/);
  if (m) return m[1] === '1';
  const ls = globalThis.localStorage?.getItem('fstg.weeds3d');
  if (ls === '1' || ls === '0') return ls === '1';
  return WEEDS_DEFAULT;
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
  multi: [],
  plantId: null,
  infoId: null,
  panel: 'plants',
  sheetOpen: false,
  snap: true,
  showZones: true,
  underlay: null,
  backdropUrl: null,
  backdropMode: null,
  measure: false,
  plantForm: null,
  toast: null,
  saved: 'saved',
  draft: [],
  dialog: null,
  fitRev: 0,
  fitTo: 'auto',
  shell: parsePanelPrefs(
    globalThis.localStorage?.getItem('fstg.panels'),
    globalThis.innerWidth ?? 1440,
  ),
  view: 'plan',
  season: 'summer',
  age: 'year3',
  quality: (globalThis.localStorage?.getItem('fstg.quality3d') as Quality3d) || 'auto',
  weeds3d: weedsFlag(),
  aiPreview: null,
  hidden: [],
  locked: [],
  dropBed: null,
  sunStudy: null,
  beginner: isBeginner(),
};

const layersKey = (id: string) => `fstg.layers.${id}`;
function loadLayers(id: string): { hidden: string[]; locked: string[] } {
  try {
    const o = JSON.parse(globalThis.localStorage?.getItem(layersKey(id)) ?? '{}') as {
      hidden?: unknown;
      locked?: unknown;
    };
    const strs = (v: unknown) =>
      Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    return { hidden: strs(o.hidden), locked: strs(o.locked) };
  } catch {
    return { hidden: [], locked: [] };
  }
}

let state: State = initial;
const subs = new Set<() => void>();

export const getState = () => state;
export function setState(patch: Partial<State> | ((s: State) => Partial<State>)): void {
  const p = { ...(typeof patch === 'function' ? patch(state) : patch) };
  // keep the primary selection and the multi-selection in step
  if ('selected' in p && !('multi' in p)) p.multi = p.selected ? [p.selected] : [];
  else if ('multi' in p && !('selected' in p)) p.selected = p.multi!.at(-1) ?? null;
  const project = (p.session ?? state.session)?.project;
  if (
    p.selected &&
    project &&
    !p.mode &&
    !isDesktop() &&
    (p.tool ?? state.tool) === 'select' &&
    !state.beginner
  ) {
    const kind = hitKind(project, p.selected);
    if (kind) p.mode = kind === 'site' || kind === 'zone' || kind === 'lot' ? 'site' : 'plant';
  }
  state = { ...state, ...p };
  if ('session' in p) syncUserPlants(state.session?.project);
  // desktop: anything that asks for the panel (a tab, Use, Ask AI, a plant tool with no
  // plant yet) opens the Inspector if it was tucked away
  if (p.sheetOpen === true && !state.shell.rOpen && isDesktop()) {
    state = { ...state, shell: { ...state.shell, rOpen: true } };
    p.shell = state.shell;
  }
  if (p.units) globalThis.localStorage?.setItem('fstg.units', p.units);
  if (p.beginner !== undefined) setBeginner(p.beginner);
  if (p.quality) globalThis.localStorage?.setItem('fstg.quality3d', p.quality);
  if (p.shell) globalThis.localStorage?.setItem('fstg.panels', JSON.stringify(p.shell));
  if (p.weeds3d !== undefined)
    globalThis.localStorage?.setItem('fstg.weeds3d', p.weeds3d ? '1' : '0');
  if ((p.hidden || p.locked) && state.session)
    globalThis.localStorage?.setItem(
      layersKey(state.session.project.id),
      JSON.stringify({ hidden: state.hidden, locked: state.locked }),
    );
  subs.forEach((f) => f());
}
export function subscribe(f: () => void): () => void {
  subs.add(f);
  return () => subs.delete(f);
}

export function useStore(): State {
  const [, force] = useState(0);
  const seen = state;
  // subscribe synchronously after mount (a plain effect runs a frame later, and a change in
  // between, like a key pressed straight after a reload, was never drawn)
  useLayoutEffect(() => {
    const off = subscribe(() => force((n) => n + 1));
    if (state !== seen) force((n) => n + 1);
    return off;
  }, []);
  return state;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(text: string, kind: 'info' | 'error' = 'info'): void {
  setState({ toast: { text, kind } });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => setState({ toast: null }), kind === 'error' ? 4500 : 1300);
}

/** The one write path: run commands as a single undoable step. */
export function run(cmds: Command[], label: string, coalesce?: string): boolean {
  const s = state.session;
  if (!s || !cmds.length) return false;
  const r = applyCommands(
    s,
    cmds,
    label,
    ctx,
    coalesce ? { coalesce, now: performance.now() } : {},
  );
  if (!r.ok) {
    toast(`Couldn't ${label.toLowerCase()}: ${r.error}`, 'error');
    return false;
  }
  setState({ session: r.session, aiPreview: null });
  scheduleSave();
  return true;
}

export function undo(): void {
  const s = state.session;
  if (!s || !canUndo(s)) return;
  const label = s.past[s.past.length - 1]!.label;
  const next = undoS(s, ctx);
  setState({ session: next, ...keepSelection(next.project), aiPreview: null });
  toast(`Undid: ${label}`);
  scheduleSave();
}
export function redo(): void {
  const s = state.session;
  if (!s || !canRedo(s)) return;
  const label = s.future[0]!.label;
  const next = redoS(s, ctx);
  setState({ session: next, ...keepSelection(next.project) });
  toast(`Redid: ${label}`);
  scheduleSave();
}

function keepSelection(p: Project): Pick<State, 'selected' | 'multi'> {
  const json = JSON.stringify(p);
  const live = (id: string) =>
    json.includes(`"id":"${id}"`) || id === 'lot' || (id === 'house' && !!p.site.house);
  const multi = state.multi.filter(live);
  return {
    multi,
    selected: state.selected && live(state.selected) ? state.selected : (multi.at(-1) ?? null),
  };
}

export function openProject(p: Project): void {
  setState({
    screen: 'editor',
    session: openSession(p, ctx),
    aiPreview: null,
    selected: null,
    tool: 'select',
    infoId: null,
    underlay: null,
    backdropMode: null,
    measure: false,
    saved: 'saved',
    draft: [],
    dialog: null,
    fitRev: state.fitRev + 1,
    fitTo: 'auto',
    ...loadLayers(p.id),
    dropBed: null,
    sunStudy: null,
    // the calmer editor has no Site/Plant switch: it plants
    ...(state.beginner ? { mode: 'plant' as const } : {}),
    // desktop: the Inspector opens on the Garden summary
    ...(isDesktop() ? { panel: 'details' as const } : {}),
  });
  if (location.hash !== `#/p/${p.id}`) history.replaceState(null, '', `#/p/${p.id}`);
}

export function closeProject(): void {
  flushSave();
  setState({ screen: 'start', session: null, selected: null, underlay: null, view: 'plan' });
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
