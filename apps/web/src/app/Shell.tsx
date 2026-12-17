/**
 * Desktop shell pieces: the slim bottom toolbar (Select and Hand first, a Site fly-out for
 * the site tools and condition painters), the armed-plant chip, the Layers panel and the
 * panel resizers. Every tool still goes through selectTool / usePlant and the same
 * commands as on phones; this file only arranges them.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { plantKey } from '../core/key';
import { clampPanel, TOOL_KEYS, isSiteTool, type PanelPrefs } from '../core/shell';
import { locate } from '../core/edit';
import { idsOfSpecies, layerTree, type LayerRow } from '../core/layers';
import { toggleIn } from '../core/selection';
import { selectSameSpecies, selectTool, toggleHidden, toggleLock, TOOL_INFO } from './actions';
import { onPlanHover, planApi } from './planBus';
import { Icon } from './icons';
import {
  getState,
  objectTypeById,
  run,
  setState,
  speciesById,
  toast,
  useStore,
  type ToolId,
} from './store';

export const DESK_TOOLS: ToolId[] = [
  'select',
  'hand',
  'bed',
  'drift',
  'matrix',
  'scatter',
  'plant',
  'object',
];
export const SITE_MENU: ToolId[] = [
  'lot',
  'house',
  'door',
  'window',
  'hardscape',
  'tree',
  'wire',
  'sun',
  'soil',
  'moisture',
];

export const TOOL_ICON: Record<ToolId, string> = {
  select: '↖',
  hand: '✋',
  lot: '▱',
  house: '⌂',
  door: '◫',
  window: '▭',
  hardscape: '▦',
  tree: '✿',
  wire: '⚡',
  sun: '☀',
  soil: '⁘',
  moisture: '💧',
  bed: '◌',
  drift: '〰',
  matrix: '▒',
  scatter: '∴',
  plant: '•',
  object: '⊡',
};

/** One stroke icon set for the toolbar (20px, currentColor), so every tool reads equally. */
const SVG_ICON: Record<string, preact.JSX.Element> = {
  select: <path d="M5 3l10.5 6.2-4.6 1.3-2.2 4.6z" fill="currentColor" stroke-linejoin="round" />,
  hand: (
    <path d="M7 10.5V5a1.25 1.25 0 0 1 2.5 0v4.5M9.5 9V3.8a1.25 1.25 0 0 1 2.5 0V9M12 9V5a1.25 1.25 0 0 1 2.5 0v5M14.5 10V7.6a1.25 1.25 0 0 1 2.5 0v4c0 3.4-2.4 5.6-5.6 5.6-2.3 0-3.6-1-4.8-2.9l-2.4-3.6a1.25 1.25 0 0 1 2.1-1.4L7 12" />
  ),
  bed: (
    <path d="M3.5 11.5c0-4.2 3.2-7.5 7.3-7.5 3.6 0 5.7 2.2 5.7 5.2 0 3.9-2.6 6.8-6.6 6.8-3.9 0-6.4-1.5-6.4-4.5z" />
  ),
  drift: (
    <path d="M2.5 7.5c2.6-2.6 4.9 2.6 7.5 0s4.9 2.6 7.5 0M2.5 12.5c2.6-2.6 4.9 2.6 7.5 0s4.9 2.6 7.5 0" />
  ),
  matrix: (
    <g fill="currentColor" stroke="none">
      {[5, 10, 15].flatMap((x) =>
        [5, 10, 15].map((y) => <circle key={`${x}-${y}`} cx={x} cy={y} r={1.5} />),
      )}
    </g>
  ),
  scatter: (
    <g fill="currentColor" stroke="none">
      <circle cx="5" cy="6" r="1.6" />
      <circle cx="13" cy="4.5" r="1.6" />
      <circle cx="9.5" cy="10.5" r="1.6" />
      <circle cx="15.5" cy="12" r="1.6" />
      <circle cx="5.5" cy="15" r="1.6" />
    </g>
  ),
  plant: (
    <>
      <circle cx="10" cy="10" r="6" />
      <circle cx="10" cy="10" r="1.8" fill="currentColor" stroke="none" />
    </>
  ),
  object: <path d="M3 8.5h14M4.5 5.5h11M5.5 8.5v6M14.5 8.5v6M3 12h14" />,
  site: <path d="M3 10l7-6 7 6M5.2 8.4V16h9.6V8.4M8.5 16v-4h3v4" />,
  ask: (
    <path
      d="M10 2.8l1.7 4.6 4.6 1.7-4.6 1.7L10 15.4l-1.7-4.6-4.6-1.7 4.6-1.7zM16 13.5l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z"
      stroke-linejoin="round"
    />
  ),
};

export function ToolIcon({ name }: { name: string }) {
  return (
    <svg
      class="ticon"
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      stroke-width="1.7"
      stroke-linecap="round"
      aria-hidden="true"
    >
      {SVG_ICON[name]}
    </svg>
  );
}

/** Fly-out glyphs: monochrome, so no row looks heavier than the rest. */
const MENU_ICON: Record<ToolId, string> = { ...TOOL_ICON, wire: '⌁', moisture: '≋' };

/** Desktop names: one word per tool, as the shortcut table reads. */
const DESK_LABEL: Partial<Record<ToolId, string>> = { plant: 'Plant', object: 'Thing' };
export const deskLabel = (t: ToolId): string => DESK_LABEL[t] ?? TOOL_INFO[t].label;

export function setShell(patch: Partial<PanelPrefs>): void {
  setState((s) => ({ shell: { ...s.shell, ...patch } }));
}

/** Open the Inspector on a tab (desktop), e.g. from the ✨ Ask button or the Checks badge. */
export function showInspector(panel: ReturnType<typeof getState>['panel']): void {
  setState((s) => ({ panel, sheetOpen: true, shell: { ...s.shell, rOpen: true } }));
}

export function DeskToolbar() {
  const st = useStore();
  const [siteOpen, setOpen] = useState(false);
  // read by the key listener, which may outlive the menu by a frame
  const openRef = useRef(false);
  const setSiteOpen = (v: boolean) => {
    openRef.current = v;
    setOpen(v);
  };
  const wrap = useRef<HTMLDivElement>(null);
  const siteActive = isSiteTool(st.tool);
  const labels = st.shell.labels;

  useLayoutEffect(() => {
    if (!siteOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setSiteOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && openRef.current) {
        e.stopPropagation();
        setSiteOpen(false);
      }
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [siteOpen]);

  const btn = (t: ToolId) => (
    <button
      key={t}
      class="tbtn"
      aria-pressed={st.tool === t}
      aria-label={deskLabel(t)}
      aria-keyshortcuts={TOOL_KEYS[t]}
      data-tool={t}
      data-tip={deskLabel(t)}
      data-key={TOOL_KEYS[t] ?? ''}
      onClick={() => selectTool(t)}
    >
      <ToolIcon name={t} />
      {labels && <span class="tl">{deskLabel(t)}</span>}
    </button>
  );

  return (
    <div class={`desk-tools${labels ? ' with-labels' : ''}`} ref={wrap}>
      <PlantChip />
      <div class="desk-bar" role="toolbar" aria-label="Tools">
        {DESK_TOOLS.slice(0, 2).map(btn)}
        <span class="tsep" aria-hidden="true" />
        {DESK_TOOLS.slice(2).map(btn)}
        <span class="tsep" aria-hidden="true" />
        <button
          class="tbtn site-btn"
          aria-haspopup="menu"
          aria-expanded={siteOpen}
          aria-pressed={siteActive}
          aria-label={siteActive ? `Site: ${TOOL_INFO[st.tool].label}` : 'Site tools'}
          data-tip="Site: lot, house, paving, sun, soil…"
          onClick={() => setSiteOpen(!siteOpen)}
        >
          {siteActive ? (
            <span class="ti" aria-hidden="true">
              {MENU_ICON[st.tool]}
            </span>
          ) : (
            <ToolIcon name="site" />
          )}
          <span class="tl site-tl">
            {siteActive ? TOOL_INFO[st.tool].label : 'Site'}
            <span aria-hidden="true"> ▾</span>
          </span>
        </button>
        <button
          class="tbtn ask-btn"
          aria-label="Ask AI"
          data-tip="Ask an AI (copy and paste)"
          aria-pressed={st.panel === 'ai' && st.shell.rOpen}
          onClick={() => showInspector('ai')}
        >
          <ToolIcon name="ask" />
          <span class="tl">Ask</span>
        </button>
      </div>
      {siteOpen && (
        <div class="site-menu" role="menu" aria-label="Site tools">
          <p class="site-head">Draw the site</p>
          {SITE_MENU.slice(0, 7).map((t) => siteItem(t))}
          <p class="site-head">Mark conditions</p>
          {SITE_MENU.slice(7).map((t) => siteItem(t))}
        </div>
      )}
    </div>
  );

  function siteItem(t: ToolId) {
    return (
      <button
        key={t}
        role="menuitemradio"
        aria-checked={st.tool === t}
        data-tool={t}
        onClick={() => {
          setSiteOpen(false);
          selectTool(t);
        }}
      >
        <span class="ti" aria-hidden="true">
          {MENU_ICON[t]}
        </span>
        {TOOL_INFO[t].label}
      </button>
    );
  }
}

/** "Planting: Fox sedge ✕" by the toolbar while a plant tool has a plant armed. */
function PlantChip() {
  const st = useStore();
  const plant = st.plantId ? speciesById.get(st.plantId) : null;
  if (!plant || !['drift', 'matrix', 'scatter', 'plant'].includes(st.tool) || st.view !== 'plan')
    return null;
  return (
    <div class="desk-chip" data-testid="plant-chip">
      <button
        class="chip-main"
        onClick={() => setState({ panel: 'plants', sheetOpen: true })}
        aria-label={`Planting ${plant.commonName}. Change plant`}
      >
        <span class="swatch" style={{ background: plant.bloom.colour }} />
        <span class="muted">Planting:</span> {plant.commonName}
      </button>
      <button
        class="chip-x"
        aria-label="Stop planting"
        onClick={() => setState({ plantId: null, tool: 'select', draft: [] })}
      >
        ✕
      </button>
    </div>
  );
}

/** One row of the Layers tree: select, hover, hide, lock (and rename for beds). */
function LayerRowView({
  row,
  depth,
  open,
  onToggle,
}: {
  row: LayerRow;
  depth: number;
  open?: boolean;
  onToggle?: () => void;
}) {
  const st = useStore();
  const [editing, setEditing] = useState(false);
  const hidden = st.hidden.includes(row.id);
  const locked = st.locked.includes(row.id);
  const sel = st.multi.includes(row.id);
  const kids = row.children?.length ?? 0;
  const select = (e: MouseEvent) => {
    if (hidden) return toast(`${row.name} is hidden. Show it to select it.`);
    if (locked) return toast(`${row.name} is locked. Unlock it to select it.`);
    const cur = getState().multi;
    setState({
      multi: e.shiftKey ? toggleIn(cur, row.id) : [row.id],
      panel: 'details',
      tool: 'select',
    });
    planApi.reveal?.(row.id);
  };
  const commit = (v: string) => {
    setEditing(false);
    const cur = getState().session!.project.planting.beds.find((b) => b.id === row.id)?.label ?? '';
    if (v.trim() !== cur)
      run([{ type: 'updateItem', id: row.id, set: { label: v.trim() || null } }], 'Rename bed');
  };
  return (
    <div
      class={`lrow d${depth}${sel ? ' sel' : ''}${hidden ? ' is-hidden' : ''}${locked ? ' is-locked' : ''}`}
      data-lid={row.id}
      onMouseEnter={() => !hidden && planApi.setHover?.(row.id)}
      onMouseLeave={() => planApi.setHover?.(null)}
    >
      {kids ? (
        <button
          class="ltwisty"
          aria-expanded={!!open}
          aria-label={`${open ? 'Collapse' : 'Expand'} ${row.name}`}
          onClick={onToggle}
        >
          {open ? '▾' : '▸'}
        </button>
      ) : (
        <span class="ltwisty" aria-hidden="true" />
      )}
      {editing ? (
        <input
          class="lrename"
          aria-label={`Name for ${row.name}`}
          defaultValue={row.name}
          maxLength={80}
          autoFocus
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit((e.target as HTMLInputElement).value);
            if (e.key === 'Escape') {
              e.stopPropagation();
              setEditing(false);
            }
          }}
          onBlur={(e) => editing && commit((e.target as HTMLInputElement).value)}
        />
      ) : (
        <button
          class="lname-btn"
          aria-pressed={sel}
          title={row.name}
          onClick={select}
          onDblClick={() => row.kind === 'bed' && setEditing(true)}
        >
          {row.speciesId && (
            <span
              class="lswatch sm"
              style={{ background: speciesById.get(row.speciesId)?.bloom.colour ?? '#999' }}
            />
          )}
          <span class="lname">{row.name}</span>
          {(row.meta || kids > 0) && <span class="lcount">{row.meta ?? kids}</span>}
        </button>
      )}
      {row.kind === 'bed' && !editing && (
        <button
          class="ltool lren"
          aria-label={`Rename ${row.name}`}
          title="Rename (or double-click the name)"
          onClick={() => setEditing(true)}
        >
          <Icon name="pencil" size={14} />
        </button>
      )}
      <button
        class={`ltool${hidden ? ' on' : ''}`}
        aria-label={`${hidden ? 'Show' : 'Hide'} ${row.name}`}
        aria-pressed={hidden}
        title={hidden ? 'Show' : 'Hide'}
        onClick={() => toggleHidden([row.id])}
      >
        <Icon name={hidden ? 'eyeOff' : 'eye'} />
      </button>
      <button
        class={`ltool${locked ? ' on' : ''}`}
        aria-label={`${locked ? 'Unlock' : 'Lock'} ${row.name}`}
        aria-pressed={locked}
        title={locked ? 'Unlock' : 'Lock'}
        onClick={() => toggleLock([row.id])}
      >
        <Icon name={locked ? 'lock' : 'unlock'} />
      </button>
    </div>
  );
}

function LayerSection(props: {
  title: string;
  rows: LayerRow[];
  open: Set<string>;
  toggle: (id: string) => void;
}) {
  const [shut, setShut] = useState(false);
  if (!props.rows.length) return null;
  return (
    <section class="lsec" aria-label={props.title}>
      <h3 class="pane-sub lsec-head">
        <button class="ltwisty" aria-expanded={!shut} onClick={() => setShut(!shut)}>
          {shut ? '▸' : '▾'}
        </button>
        {props.title} <span class="muted">({props.rows.length})</span>
      </h3>
      {!shut && (
        <ul class="ltree" role="tree" aria-label={props.title}>
          {props.rows.map((r) => (
            <li
              key={r.id}
              role="treeitem"
              aria-expanded={r.children?.length ? props.open.has(r.id) : undefined}
            >
              <LayerRowView
                row={r}
                depth={0}
                open={props.open.has(r.id)}
                onToggle={() => props.toggle(r.id)}
              />
              {!!r.children?.length && props.open.has(r.id) && (
                <ul role="group">
                  {r.children.map((c) => (
                    <li key={c.id} role="treeitem">
                      <LayerRowView row={c} depth={1} />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The species under the pointer on the plan (the legend highlights its row). */
function useHoverSpecies(): string | null {
  const [sid, setSid] = useState<string | null>(null);
  useEffect(
    () =>
      onPlanHover((h) => {
        const p = getState().session?.project;
        const loc = p && h.id ? locate(p, h.id) : null;
        const s =
          loc && 'item' in loc ? ((loc.item.speciesId as string | undefined) ?? null) : null;
        setSid((c) => (c === s ? c : s));
      }),
    [],
  );
  return sid;
}

/** Left panel: the layer tree (Site, Beds, Things) and the plant key ("Plants in this garden"). */
export function LayersPanel() {
  const st = useStore();
  const project = st.aiPreview?.project ?? st.session!.project;
  const report = st.aiPreview?.report ?? st.session!.report;
  const key = useMemo(() => plantKey(project, report.totals, speciesById), [project, report]);
  const tree = useMemo(
    () =>
      layerTree(project, {
        species: (id) => speciesById.get(id)?.commonName ?? id,
        objectType: (id) => objectTypeById.get(id)?.name ?? id,
      }),
    [project],
  );
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (id: string) =>
    setOpen((o) => {
      const n = new Set(o);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const hoverSid = useHoverSpecies();
  const bodyRef = useRef<HTMLDivElement>(null);
  // a canvas selection opens its bed in the tree and scrolls its row into view
  useEffect(() => {
    const id = st.selected;
    if (!id) return;
    const bed = tree.beds.find((b) => b.children?.some((c) => c.id === id));
    if (bed && !open.has(bed.id)) setOpen((o) => new Set(o).add(bed.id));
    requestAnimationFrame(() =>
      bodyRef.current
        ?.querySelector(`[data-lid="${CSS.escape(id)}"]`)
        ?.scrollIntoView({ block: 'nearest' }),
    );
  }, [st.selected, tree]);
  const beds = project.planting.beds.length;
  return (
    <aside class="layers" aria-label="Layers">
      <div class="pane-head">
        <h2>Layers</h2>
        <button
          class="ghost icon"
          aria-label="Hide the layers panel"
          title="Hide (Ctrl+\)"
          onClick={() => setShell({ lOpen: false })}
        >
          ⟨
        </button>
      </div>
      <div class="pane-body" ref={bodyRef}>
        <LayerSection title="Beds" rows={tree.beds} open={open} toggle={toggle} />
        <LayerSection title="Planting outside beds" rows={tree.loose} open={open} toggle={toggle} />
        <LayerSection title="Things" rows={tree.things} open={open} toggle={toggle} />
        <LayerSection title="Site" rows={tree.site} open={open} toggle={toggle} />
        <h3 class="pane-sub">
          Plants in this garden <span class="muted">({key.length})</span>
        </h3>
        {key.length ? (
          <ul class="layer-plants" aria-label="Plants in this garden">
            {key.map((e) => (
              <li key={e.id} class={hoverSid === e.id ? 'hl' : ''}>
                <button
                  class="layer-row"
                  onClick={() => selectSameSpecies(e.id)}
                  onMouseEnter={() => planApi.setHover?.(idsOfSpecies(project, e.id))}
                  onMouseLeave={() => planApi.setHover?.(null)}
                  title={`${e.name}: select every one on the plan`}
                >
                  <span
                    class={`lswatch${e.layer === 'drift' ? ' sq' : ''}`}
                    style={{ background: e.colour, borderColor: e.edge }}
                  />
                  <span class="ln" style={{ color: e.edge }}>
                    {e.n}
                  </span>
                  <span class="lname">{e.name}</span>
                  <span class="lcount" title="Plants to buy">
                    {e.buy}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p class="muted small">
            {beds
              ? 'No plants yet. Pick one in Plants, then draw a drift in a bed.'
              : 'No plants yet. Press B to draw a bed.'}
          </p>
        )}
      </div>
      <Resizer side="l" />
    </aside>
  );
}

/** Drag handle on a panel's inner edge; double-click resets the width. */
export function Resizer({ side }: { side: 'l' | 'r' }) {
  const start = useRef<{ x: number; w: number } | null>(null);
  const width = () => (side === 'l' ? getState().shell.lw : getState().shell.rw);
  const set = (w: number) => setShell(side === 'l' ? { lw: w } : { rw: w });
  return (
    <div
      class={`resizer resizer-${side}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={side === 'l' ? 'Resize the layers panel' : 'Resize the inspector'}
      aria-valuenow={width()}
      tabIndex={0}
      onPointerDown={(e) => {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, w: width() };
        document.body.classList.add('resizing');
      }}
      onPointerMove={(e) => {
        const s = start.current;
        if (!s) return;
        const dx = e.clientX - s.x;
        set(clampPanel(side, s.w + (side === 'l' ? dx : -dx)));
      }}
      onPointerUp={() => {
        start.current = null;
        document.body.classList.remove('resizing');
      }}
      onPointerCancel={() => {
        start.current = null;
        document.body.classList.remove('resizing');
      }}
      onDblClick={() => set(side === 'l' ? 232 : 360)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 40 : 10;
        const grow = side === 'l' ? 1 : -1;
        if (e.key === 'ArrowLeft') set(clampPanel(side, width() - step * grow));
        else if (e.key === 'ArrowRight') set(clampPanel(side, width() + step * grow));
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    />
  );
}
