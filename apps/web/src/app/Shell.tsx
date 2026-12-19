import { Label, folio } from './Catalogue';
/**
 * Desktop shell pieces: the slim bottom toolbar (Select and Hand first, a Site fly-out for
 * the site tools and condition painters), the armed-plant chip, the Layers panel and the
 * panel resizers. Every tool still goes through selectTool / usePlant and the same
 * commands as on phones; this file only arranges them.
 */
import { toggleSunStudy } from './SunStudy';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { plantKey } from '../core/key';
import { clampPanel, TOOL_KEYS, isSiteTool, type PanelPrefs } from '../core/shell';
import { locate } from '../core/edit';
import { idsOfSpecies, layerTree, MODE_NAME, type LayerRow } from '../core/layers';
import { compute } from '@fstg/engine';
import { toggleIn } from '../core/selection';
import { selectSameSpecies, selectTool, toggleHidden, toggleLock, TOOL_INFO } from './actions';
import { onPlanHover, planApi } from './planBus';
import { Icon, ToolIcon } from './icons';
import {
  ctx,
  getState,
  objectTypeById,
  run,
  setState,
  speciesById,
  toast,
  useStore,
  type ToolId,
} from './store';

import { visibleTools } from '../core/firstrun';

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

export { ToolIcon } from './icons';

/** Fly-out glyphs: monochrome, so no row looks heavier than the rest. */
const MENU_ICON: Record<ToolId, string> = { ...TOOL_ICON, wire: '⌁', moisture: '≋' };

/** Desktop names: one word per tool, as the shortcut table reads. */
const DESK_LABEL: Partial<Record<ToolId, string>> = {
  plant: 'Plant',
  object: 'Thing',
  drift: 'Patch',
  matrix: 'Ground cover',
};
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
      aria-pressed={st.tool === t && !st.measure}
      aria-label={
        t === 'hand' ? 'Pan (Hand)' : t === 'matrix' ? 'Grid (Ground cover)' : deskLabel(t)
      }
      aria-keyshortcuts={TOOL_KEYS[t]}
      data-tool={t}
      data-tip={deskLabel(t)}
      data-key={TOOL_KEYS[t] ?? ''}
      onClick={() => {
        if (st.measure) setState({ measure: false });
        selectTool(t);
      }}
    >
      <ToolIcon name={t} />
      {labels && (
        <span class="tl">{t === 'hand' ? 'Pan' : t === 'matrix' ? 'Grid' : deskLabel(t)}</span>
      )}
    </button>
  );

  return (
    <div class={`desk-tools${labels ? ' with-labels' : ''}`} ref={wrap}>
      <PlantChip />
      <div class="desk-bar" role="toolbar" aria-label="Tools">
        {DESK_TOOLS.slice(0, 2).map(btn)}
        <span class="tsep" aria-hidden="true" />
        {visibleTools(
          DESK_TOOLS.slice(2).map((id) => ({ id })),
          st.beginner,
        ).map((t) => btn(t.id))}
        <span class="tsep" aria-hidden="true" />
        {st.beginner && (
          <button
            class="tbtn more-tools"
            data-tip="Show all the tools"
            onClick={() => setState({ beginner: false })}
          >
            <span class="tl">More tools</span>
          </button>
        )}
        {!st.beginner && (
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
        )}
        <button
          class="tbtn measure-btn"
          aria-label="Measure"
          data-tip="Measure a distance, area or mulch"
          aria-pressed={st.measure}
          data-testid="tool-measure"
          onClick={() =>
            setState(
              st.measure
                ? { measure: false }
                : { measure: true, view: 'plan', tool: 'select', draft: [], sheetOpen: false },
            )
          }
        >
          <span class="ti" aria-hidden="true">
            ⟷
          </span>
          {labels && <span class="tl">Measure</span>}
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
          <button
            role="menuitemcheckbox"
            aria-checked={!!st.sunStudy}
            data-testid="site-sunstudy"
            onClick={() => {
              setSiteOpen(false);
              toggleSunStudy();
            }}
          >
            <span class="ti" aria-hidden="true">
              ☀
            </span>
            Sun and shade study
          </button>
          <p class="site-head">Trace over</p>
          <button
            role="menuitem"
            data-testid="site-aerial"
            onClick={() => {
              setSiteOpen(false);
              setState({ dialog: 'aerial', mode: 'site' });
            }}
          >
            <span class="ti" aria-hidden="true">
              ◫
            </span>
            Aerial photo…
          </button>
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
      class={`lrow d${depth}${row.kind === 'bed' ? ' bed' : ''}${sel ? ' sel' : ''}${hidden ? ' is-hidden' : ''}${locked ? ' is-locked' : ''}`}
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
          {row.kind === 'bed' && (
            <span aria-hidden="true" class="plate-key">
              {folio(
                1 +
                  (st.aiPreview?.project ?? st.session!.project).planting.beds.findIndex(
                    (b) => b.id === row.id,
                  ),
              )}
            </span>
          )}
          {siteGlyph(row.kind)}
          <span class="lname">{row.name}</span>
          {/* every row keeps the count + mode column, so the tools beside it line up */}
          <span
            class="lmeta"
            title={
              row.mode
                ? `${row.count ?? ''} ${row.count === 1 ? 'plant' : 'plants'}, ${MODE_NAME[row.mode]}`
                : row.count !== undefined
                  ? `${row.count} planted here`
                  : undefined
            }
          >
            <span class="lcount">{row.count ?? ''}</span>
            {row.mode ? (
              <Icon name={row.mode} size={12} />
            ) : (
              <span class="lmode-none" aria-hidden="true" />
            )}
          </span>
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

function siteGlyph(kind: string) {
  const outlines: Record<string, string> = {
    house: 'M1 8L8 2L15 8M3 6V14H13V6M7 14V10H9V14',
    opening: 'M3 14V2H13V14ZM9 8H11',
    paving: 'M1 3H15V13H1ZM1 8H15M6 3V8M10 8V13',
    tree: 'M8 15V8M8 12C-2 12 4 1 8 1S18 12 8 12Z',
    wire: 'M2 15V2M14 15V2M2 4Q8 11 14 4',
    zone: 'M2 4L9 1L14 5L13 13L4 14ZM4 11L11 4M8 12L13 7',
    lawn: 'M2 5L7 14L8 2M9 14L14 6',
  };
  return outlines[kind] ? (
    <svg width="16" height="16" aria-hidden="true" style={{ flexShrink: 0 }}>
      <path d={outlines[kind]} fill="none" stroke="currentColor" stroke-width="1.4" />
    </svg>
  ) : null;
}
function LayerSection(props: {
  number: number;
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
        <Label title={props.title} number={props.number} count={props.rows.length} />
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
  const tree = useMemo(() => {
    const plugs = new Map(compute(project, ctx).matrix.map((m) => [m.id, m.count]));
    return layerTree(project, {
      species: (id) => speciesById.get(id)?.commonName ?? id,
      objectType: (id) => objectTypeById.get(id)?.name ?? id,
      matrixCount: (id) => plugs.get(id),
    });
  }, [project]);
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
  // a fade at the bottom while more of the list sits below (the plant key runs long)
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const check = () => setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 4);
    check();
    el.addEventListener('scroll', check, { passive: true });
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(check);
    ro?.observe(el);
    return () => {
      el.removeEventListener('scroll', check);
      ro?.disconnect();
    };
  }, [key, tree, open]);
  return (
    <aside class="layers packet" aria-label="Layers">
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
      {more && (
        <div class="lfade" data-testid="layers-more" aria-hidden="true">
          Scroll for more ↓
        </div>
      )}
      <div class="pane-body" ref={bodyRef}>
        <div class="plate-title">Planting plate</div>
        {(
          [
            ['Beds', tree.beds],
            ['Planting outside beds', tree.loose],
            ['Things', tree.things],
            ['Site', tree.site],
          ] as const
        )
          .filter(([, rows]) => rows.length)
          .map(([title, rows], i) => (
            <LayerSection
              key={title}
              number={i + 1}
              title={title}
              rows={rows}
              open={open}
              toggle={toggle}
            />
          ))}
        <h3 class="pane-sub">
          <Label title="Plants in this garden" count={key.length} />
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
