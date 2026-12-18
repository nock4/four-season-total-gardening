/** What each tool does with taps and finished shapes. All edits become commands via run(). */
import type { Command, Vec2 } from '@fstg/schemas';
import {
  addOpeningCommand,
  addSiteCommand,
  HOUSE_ID,
  locate,
  moveCommands,
  nextId,
  removeCommands,
  rotateCommands,
  updateSiteCommand,
} from '../core/edit';
import { dist, polyArea, polyCentroid, roundPt, selfIntersects } from '../core/geo';
import {
  CLIP_KEY,
  copyItems,
  dupOffset,
  moveManyCommands,
  parseClip,
  pasteCommands,
  plantingIds,
  removeManyCommands,
  type Clip,
  type Lookups,
} from '../core/selection';
import { rectPoly } from '../core/projectFile';
import { expandLayerIds, idsOfSpecies, pickable } from '../core/layers';
import {
  getState,
  objectTypeById,
  PLANT_TOOLS,
  run,
  setState,
  speciesById,
  toast,
  type ToolId,
} from './store';

export const POLY_TOOLS: ToolId[] = [
  'lot',
  'house',
  'hardscape',
  'sun',
  'soil',
  'moisture',
  'bed',
  'drift',
  'matrix',
  'scatter',
];
export const LINE_TOOLS: ToolId[] = ['wire'];
export const POINT_TOOLS: ToolId[] = ['tree', 'plant', 'door', 'window', 'object'];

export const TOOL_INFO: Record<ToolId, { label: string; hint: string }> = {
  select: {
    label: 'Select',
    hint: 'Tap something to select it. Drag to move it. Drag empty space to pan.',
  },
  hand: { label: 'Hand', hint: 'Drag to move around the plan. Hold Space to pan with any tool.' },
  lot: { label: 'Lot', hint: 'Tap each corner of your lot, then tap the first corner (or Done).' },
  house: {
    label: 'House',
    hint: 'Tap each corner of the house, then tap the first corner (or Done).',
  },
  door: { label: 'Door', hint: 'Tap on a house wall to add a door.' },
  window: { label: 'Window', hint: 'Tap on a house wall to add a window.' },
  hardscape: { label: 'Paving', hint: 'Tap the corners of a drive, walk or patio, then Done.' },
  tree: {
    label: 'Existing tree',
    hint: 'Tap where a tree already grows. Set its crown size in Details.',
  },
  wire: { label: 'Overhead wire', hint: 'Tap along the wire, then Done.' },
  sun: { label: 'Sun', hint: 'Outline an area and say how much sun it gets.' },
  soil: { label: 'Soil', hint: 'Outline an area and pick its soil type.' },
  moisture: { label: 'Wet / dry', hint: 'Outline a spot that stays wet or dry.' },
  bed: {
    label: 'Bed',
    hint: 'Tap the corners of a planting bed, then tap the first corner (or Done).',
  },
  drift: {
    label: 'Group of one plant',
    hint: 'Outline a group of the chosen plant. Turn on Freehand to draw it in one stroke.',
  },
  matrix: {
    label: 'Ground cover planting',
    hint: 'Outline an area to fill evenly with the chosen plant.',
  },
  scatter: { label: 'Sprinkle', hint: 'Outline an area to sprinkle the chosen plant through.' },
  object: {
    label: 'Things',
    hint: 'Pick a thing (bench, path, fence...), then tap the plan to place it.',
  },
  plant: {
    label: 'Add a plant',
    hint: 'Tap to place one plant. Shrubs and trees show their mature size.',
  },
};

/** A tool's hint naming the chosen plant: "Tap to place one Wild bergamot." */
export function toolHint(tool: ToolId, plantName?: string | null): string {
  const h = TOOL_INFO[tool].hint;
  if (!plantName) return h;
  return h.replace('one plant', `one ${plantName}`).replace('the chosen plant', plantName);
}

const PREFIX: Partial<Record<ToolId, string>> = {
  bed: 'bed',
  drift: 'drift',
  matrix: 'matrix',
  scatter: 'scatter',
  sun: 'sun',
  soil: 'soil',
  moisture: 'wet',
  tree: 'tree',
  wire: 'wire',
  door: 'door',
  window: 'window',
};

export function selectTool(tool: ToolId): void {
  const s = getState();
  if (PLANT_TOOLS.includes(tool) && !s.plantId) {
    setState({ tool, draft: [], panel: 'plants', sheetOpen: true });
    toast('Pick a plant from the list first.');
    return;
  }
  // on phones the panel covers the plan; close it so the drawing area is visible
  setState({ tool, draft: [], ...(tool !== 'select' ? { sheetOpen: false } : {}) });
}

export function usePlant(id: string): void {
  const s = getState();
  const tool = PLANT_TOOLS.includes(s.tool) ? s.tool : 'drift';
  setState({ plantId: id, mode: 'plant', tool, draft: [], sheetOpen: false });
  toast(
    `${speciesById.get(id)?.commonName ?? id}: now ${TOOL_INFO[tool].hint.charAt(0).toLowerCase()}${TOOL_INFO[tool].hint.slice(1)}`,
  );
}

function needPlant(): string | null {
  const id = getState().plantId;
  if (!id) {
    setState({ panel: 'plants', sheetOpen: true });
    toast('Pick a plant from the list first.', 'error');
  }
  return id;
}

const doneSelect = (id: string) => setState({ selected: id, draft: [] });

/** Finish the shape being drawn. Returns true when something was added. */
export function finishDraft(): boolean {
  const s = getState();
  const p = s.session?.project;
  if (!p) return false;
  const pts = s.draft.map(roundPt);
  const tool = s.tool;
  if (LINE_TOOLS.includes(tool)) {
    if (pts.length < 2) return (toast('Tap at least two points.', 'error'), false);
    const id = nextId(p, 'wire');
    const ok = run(
      [
        addSiteCommand(p, 'utilities', {
          id,
          kind: 'overheadWire',
          line: pts,
          height: s.opts.wireHeight,
        }),
      ],
      'Add overhead wire',
    );
    if (ok) doneSelect(id);
    return ok;
  }
  if (!POLY_TOOLS.includes(tool)) return false;
  if (pts.length < 3) return (toast('Tap at least three corners.', 'error'), false);
  if (selfIntersects(pts)) return (toast('The outline crosses itself. Try again.', 'error'), false);
  if (polyArea(pts) < 0.05) return (toast('That shape is too small.', 'error'), false);
  return addPolygon(tool, pts);
}

/** Add a finished outline for a polygon tool. */
export function addPolygon(tool: ToolId, polygon: Vec2[]): boolean {
  const s = getState();
  const p = s.session!.project;
  const id = PREFIX[tool]
    ? nextId(p, tool === 'hardscape' ? s.opts.hardscapeKind : PREFIX[tool]!)
    : '';
  let cmds: Command[];
  let label = `Add ${TOOL_INFO[tool].label.toLowerCase()}`;
  switch (tool) {
    case 'lot':
      cmds = [{ type: 'setSiteFact', fact: 'lot', value: polygon }];
      label = 'Draw lot';
      break;
    case 'house': {
      const h = p.site.house;
      cmds = [
        {
          type: 'setSiteFact',
          fact: 'house',
          value: { ...(h ?? { doors: [], windows: [] }), footprint: polygon },
        },
      ];
      label = 'Draw house';
      break;
    }
    case 'hardscape': {
      const hid = nextId(p, s.opts.hardscapeKind);
      cmds = [addSiteCommand(p, 'hardscape', { id: hid, kind: s.opts.hardscapeKind, polygon })];
      label = `Add ${s.opts.hardscapeKind}`;
      const ok = run(cmds, label);
      if (ok) doneSelect(hid);
      return ok;
    }
    case 'sun':
      cmds = [addSiteCommand(p, 'sun', { id, polygon, sunHours: s.opts.sunHours })];
      label = 'Mark sun';
      break;
    case 'soil':
      cmds = [
        addSiteCommand(p, 'soil', {
          id,
          polygon,
          texture: s.opts.texture,
          drainage: s.opts.drainage,
        }),
      ];
      label = 'Mark soil';
      break;
    case 'moisture':
      cmds = [addSiteCommand(p, 'moisture', { id, polygon, moisture: s.opts.moisture })];
      label = 'Mark wet/dry spot';
      break;
    case 'bed':
      cmds = [{ type: 'addBed', bed: { id, polygon } }];
      break;
    case 'drift':
    case 'matrix':
    case 'scatter': {
      const sid = needPlant();
      if (!sid) return false;
      const name = speciesById.get(sid)!.commonName;
      if (tool === 'drift') cmds = [{ type: 'drawDrift', id, speciesId: sid, polygon }];
      else if (tool === 'matrix')
        cmds = [{ type: 'fillMatrix', fill: { id, speciesId: sid, polygon } }];
      else
        cmds = [
          { type: 'scatter', id, speciesId: sid, within: polygon, count: s.opts.scatterCount },
        ];
      label = `Add ${name} ${tool}`;
      break;
    }
    default:
      return false;
  }
  const ok = run(cmds, label);
  if (ok) {
    if (tool === 'lot')
      setState({ draft: [], tool: 'select', fitRev: getState().fitRev + 1, fitTo: 'lot' });
    else doneSelect(tool === 'house' ? HOUSE_ID : id);
  }
  return ok;
}

/** A tap on the plan with a point tool (or a corner for shape tools). */
export function tapPoint(at: Vec2): void {
  const s = getState();
  const p = s.session?.project;
  if (!p) return;
  const tool = s.tool;
  if (POLY_TOOLS.includes(tool) || LINE_TOOLS.includes(tool)) {
    setState({ draft: [...s.draft, roundPt(at)] });
    return;
  }
  if (tool === 'tree') {
    const id = nextId(p, 'tree');
    if (
      run(
        [
          addSiteCommand(p, 'existingTrees', {
            id,
            at: roundPt(at),
            crownDiameter: s.opts.treeCrown,
            height: s.opts.treeHeight,
          }),
        ],
        'Add existing tree',
      )
    )
      doneSelect(id);
    return;
  }
  if (tool === 'plant') {
    const sid = needPlant();
    if (!sid) return;
    const id = nextId(p, sid.split('-').slice(-1)[0] ?? 'plant');
    if (
      run(
        [{ type: 'placePlant', id, speciesId: sid, at: roundPt(at) }],
        `Place ${speciesById.get(sid)!.commonName}`,
      )
    )
      doneSelect(id);
    return;
  }
  if (tool === 'object') {
    const typeId = s.opts.objectType;
    const t = objectTypeById.get(typeId);
    if (!t) return toast('Pick a thing to place first.', 'error');
    const id = nextId(p, typeId);
    if (
      run(
        [{ type: 'placeObject', object: { id, typeId, at: roundPt(at), rotation: 0 } }],
        `Place ${t.name.toLowerCase()}`,
      )
    )
      doneSelect(id);
    return;
  }
  if (tool === 'door' || tool === 'window') {
    const h = p.site.house;
    if (!h) return toast('Draw the house first.', 'error');
    const onWall = nearestOnRing(h.footprint, at);
    if (dist(onWall, at) > 2) return toast('Tap closer to a house wall.', 'error');
    const id = nextId(p, tool);
    const cmd = addOpeningCommand(p, tool === 'door' ? 'doors' : 'windows', {
      id,
      at: roundPt(onWall),
      width: tool === 'door' ? 0.9 : 1.2,
    });
    if (cmd && run([cmd], `Add ${tool}`)) doneSelect(id);
  }
}

export function nearestOnRing(ring: readonly Vec2[], p: Vec2): Vec2 {
  let best: Vec2 = ring[0]!;
  let bd = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const t = Math.max(
      0,
      Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)),
    );
    const q: Vec2 = [a[0] + t * dx, a[1] + t * dy];
    const d = dist(p, q);
    if (d < bd) {
      bd = d;
      best = q;
    }
  }
  return best;
}

/** Rectangle from typed dimensions: the lot sits at the origin, other shapes at `centre`. */
export function addRectangle(width: number, depth: number, centre: Vec2): boolean {
  const tool = getState().tool;
  const poly =
    tool === 'lot'
      ? rectPoly(0, 0, width, depth)
      : rectPoly(centre[0] - width / 2, centre[1] - depth / 2, width, depth).map(roundPt);
  return addPolygon(tool, poly);
}

/** The pointer's last spot on the plan (metres), for paste-at-cursor. */
export const planCursor: { at: Vec2 | null } = { at: null };

/** Object footprints and plant spreads for the selection maths. */
export const LOOKUPS: Lookups = {
  objectType: (id) => objectTypeById.get(id),
  spread: (id) => speciesById.get(id)?.size.spread,
};

const selIds = (): string[] => {
  const s = getState();
  return s.multi.length ? s.multi : s.selected ? [s.selected] : [];
};

export function deleteSelected(): void {
  const s = getState();
  const p = s.session?.project;
  const ids = selIds();
  if (!p || !ids.length) return;
  const cmds = ids.length === 1 ? removeCommands(p, ids[0]!) : removeManyCommands(p, ids);
  if (!cmds.length) return toast("The lot can't be deleted. Use the Lot tool to redraw it.");
  if (run(cmds, ids.length > 1 ? `Delete ${ids.length} items` : 'Delete'))
    setState({ selected: null });
}

/** Arrow keys: nudge the selection; quick repeats undo as one step. */
export function nudgeSelected(by: Vec2): void {
  const p = getState().session?.project;
  const ids = selIds();
  if (!p || !ids.length) return;
  run(moveManyCommands(p, ids, by), 'Nudge', `nudge:${[...ids].sort().join(',')}`);
}

/** Cmd+A: select everything on the planting layer. */
export function selectAll(): void {
  const p = getState().session?.project;
  if (!p) return;
  const g = getState();
  const ids = pickable(plantingIds(p), expandLayerIds(p, [...g.hidden, ...g.locked]));
  setState({ multi: ids, tool: 'select' });
  if (ids.length) toast(`${ids.length} selected`);
}

function pasteClip(clip: Clip, by: Vec2, label: string): boolean {
  const p = getState().session?.project;
  if (!p) return false;
  const r = pasteCommands(p, clip, by, (id) => speciesById.has(id));
  if (r.skipped) toast(`${r.skipped} plant(s) aren't in this region's list and were skipped.`);
  if (!r.cmds.length) return false;
  const ok = run(r.cmds, label);
  if (ok) setState({ multi: r.ids, tool: 'select' });
  return ok;
}

/** Cmd+D (and Alt-drag): copies of the selection, offset by `by`, as one step. */
export function duplicateSelected(by?: Vec2): boolean {
  const s = getState();
  const p = s.session?.project;
  if (!p) return false;
  const clip = copyItems(p, selIds(), LOOKUPS);
  if (!clip) {
    toast("That can't be duplicated.");
    return false;
  }
  return pasteClip(clip, by ?? dupOffset(s.units), 'Duplicate');
}

/** Cmd+C: put the selection on this device's clipboard (works across gardens). */
export function copySelected(): void {
  const p = getState().session?.project;
  if (!p) return;
  const clip = copyItems(p, selIds(), LOOKUPS);
  if (!clip) return toast('Nothing to copy.');
  try {
    localStorage.setItem(CLIP_KEY, JSON.stringify(clip));
    toast(`Copied ${clip.items.length} item${clip.items.length > 1 ? 's' : ''}`);
  } catch {
    toast("Couldn't copy (storage is full).", 'error');
  }
}

/** Cmd+V: paste the clipboard centred on `at` (the cursor), or offset from where it was. */
export function pasteAt(at: Vec2 | null): void {
  const clip = parseClip(localStorage.getItem(CLIP_KEY));
  if (!clip) return toast('The clipboard is empty.');
  const c: Vec2 = [clip.box.x + clip.box.w / 2, clip.box.y + clip.box.h / 2];
  const by: Vec2 = at ? roundPt([at[0] - c[0], at[1] - c[1]]) : dupOffset(getState().units);
  pasteClip(clip, by, 'Paste');
}

/** Select every planting of the primary selection's species (legend / "Select same"). */
export function selectSameSpecies(speciesId?: string): void {
  const s = getState();
  const p = s.session?.project;
  if (!p) return;
  let sid = speciesId;
  if (!sid && s.selected) {
    const loc = locate(p, s.selected);
    sid = loc && 'item' in loc ? (loc.item.speciesId as string | undefined) : undefined;
  }
  if (!sid) return toast('Select a plant first.');
  const blocked = expandLayerIds(p, [...s.hidden, ...s.locked]);
  const ids = pickable(idsOfSpecies(p, sid), blocked);
  if (!ids.length) return;
  setState({ multi: ids, tool: 'select', panel: 'details' });
  toast(`${ids.length} ${speciesById.get(sid)?.commonName ?? 'plants'} selected`);
}

/** Lock (or unlock) the selection: locked things are drawn but can't be picked. */
export function toggleLock(ids: readonly string[] = selIds()): void {
  const s = getState();
  if (!ids.length) return;
  const all = ids.every((id) => s.locked.includes(id));
  const locked = all
    ? s.locked.filter((x) => !ids.includes(x))
    : [...s.locked, ...ids.filter((x) => !s.locked.includes(x))];
  setState({ locked, ...(all ? {} : { multi: s.multi.filter((x) => !ids.includes(x)) }) });
  toast(all ? 'Unlocked' : `Locked ${ids.length > 1 ? `${ids.length} items` : ''}`.trim());
}

/** Hide (or show) items: hidden things are not drawn and can't be picked. */
export function toggleHidden(ids: readonly string[]): void {
  const s = getState();
  if (!ids.length) return;
  const all = ids.every((id) => s.hidden.includes(id));
  const hidden = all
    ? s.hidden.filter((x) => !ids.includes(x))
    : [...s.hidden, ...ids.filter((x) => !s.hidden.includes(x))];
  setState({ hidden, ...(all ? {} : { multi: s.multi.filter((x) => !ids.includes(x)) }) });
}

/** Bring forward (+1) or send back (-1) within its own kind: one reorderItem command. */
export function reorderSelected(by: number): void {
  const s = getState();
  const p = s.session?.project;
  if (!p || !s.selected) return;
  run([{ type: 'reorderItem', id: s.selected, by }], by > 0 ? 'Bring forward' : 'Send back');
}

/** Whether draw order means anything for an item (several of its kind that can overlap). */
export function canReorder(id: string | null): boolean {
  const p = getState().session?.project;
  if (!p || !id) return false;
  const loc = locate(p, id);
  if (!loc || loc.where !== 'planting') return false;
  const c = loc.collection;
  const n =
    c === 'objects'
      ? p.objects.length
      : (p.planting[c.slice('planting.'.length) as keyof typeof p.planting] as unknown[]).length;
  return n > 1 && ['planting.drifts', 'planting.matrix', 'planting.beds', 'objects'].includes(c);
}

export function rotateSelected(deg: number): void {
  const s = getState();
  const p = s.session?.project;
  if (!p || !s.selected) return;
  const cmds = rotateCommands(p, s.selected, (deg * Math.PI) / 180);
  if (!cmds.length) return toast("This item can't be rotated.");
  run(cmds, 'Rotate');
}

export function moveSelected(by: Vec2, label = 'Move'): void {
  const s = getState();
  const p = s.session?.project;
  if (!p || !s.selected) return;
  run(moveCommands(p, s.selected, by), label);
}

export function updateSelectedSite(patch: Record<string, unknown>, label: string): void {
  const s = getState();
  const p = s.session?.project;
  if (!p || !s.selected) return;
  const cmd = updateSiteCommand(p, s.selected, patch);
  if (cmd) run([cmd], label);
}

export function centreOfView(poly: readonly Vec2[]): Vec2 {
  return polyCentroid(poly);
}
