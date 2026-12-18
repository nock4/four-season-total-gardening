/**
 * Desktop: the floating action bar above the selection (anchored with app/anchor.ts; it
 * flips below when the selection is near the top and never covers it) and the right-click
 * menu with the same actions plus copy, paste and select all. Every action is an existing
 * command path (actions.ts), so it undoes in one step like the keyboard shortcuts.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { locate } from '../core/edit';
import { searchPlants, EMPTY_FILTERS, plantFit, spotConditions } from '../core/plants';
import type { Box } from '../core/shell';
import {
  canReorder,
  copySelected,
  deleteSelected,
  duplicateSelected,
  pasteAt,
  planCursor,
  reorderSelected,
  selectAll,
  selectSameSpecies,
  toggleLock,
} from './actions';
import { getSelectionAnchor, onSelectionAnchor } from './anchor';
import { tipText } from './PlanTip';
import { Icon } from './icons';
import { allSpecies, getState, run, setState, speciesById, toast, useStore } from './store';
import { itemCentre } from '../core/edit';
import type { Vec2 } from '@fstg/schemas';

/** Species-carrying ids in the selection (what "Swap plant" changes). */
function plantIds(): string[] {
  const s = getState();
  const p = s.session?.project;
  if (!p) return [];
  return s.multi.filter((id) => {
    const l = locate(p, id);
    return l?.where === 'planting' && typeof l.item.speciesId === 'string';
  });
}

function speciesOfSelection(): string | null {
  const s = getState();
  const p = s.session?.project;
  if (!p || !s.selected) return null;
  const l = locate(p, s.selected);
  return l && 'item' in l ? ((l.item.speciesId as string | undefined) ?? null) : null;
}

function selectionName(): string {
  const s = getState();
  if (s.multi.length > 1) return `${s.multi.length} selected`;
  if (!s.selected) return '';
  if (s.selected === 'house') return 'House';
  if (s.selected === 'lot') return 'Lot';
  return tipText(s.selected) ?? 'Selected';
}

/** Searchable plant list for swapping the selected plants (one swapSpecies command). */
function SwapPicker({ onDone }: { onDone: () => void }) {
  const [q, setQ] = useState('');
  const ids = plantIds();
  const p = getState().session!.project;
  const cur = speciesOfSelection();
  const curS = cur ? speciesById.get(cur) : undefined;
  const woody = curS ? curS.form.unit === 'tree' || curS.form.unit === 'shrub' : false;
  const loc = getState().selected ? locate(p, getState().selected!) : null;
  const at: Vec2 | null = loc && 'item' in loc ? itemCentre(loc.item) : null;
  const list = useMemo(() => {
    const cond = at ? spotConditions(p, at) : null;
    const rank = { good: 0, ok: 1, poor: 2 } as const;
    return searchPlants(allSpecies, { ...EMPTY_FILTERS, query: q })
      .filter((x) => x.id !== cur && (x.form.unit === 'tree' || x.form.unit === 'shrub') === woody)
      .map((s) => ({ s, lv: cond ? rank[plantFit(s, cond).level] : 1 }))
      .sort((a, b) => a.lv - b.lv)
      .slice(0, 40);
  }, [q]);
  const swap = (to: string) => {
    const name = speciesById.get(to)?.commonName;
    if (run([{ type: 'swapSpecies', to, ids }], `Swap to ${name}`)) toast(`Swapped to ${name}.`);
    onDone();
  };
  return (
    <div class="swap-pick" role="dialog" aria-label="Swap plant">
      <input
        type="search"
        placeholder="Swap for…"
        aria-label="Search plants to swap in"
        value={q}
        autoFocus
        onInput={(e) => setQ((e.target as HTMLInputElement).value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && list[0]) swap(list[0].s.id);
          if (e.key === 'Escape') onDone();
        }}
      />
      <ul>
        {list.map(({ s, lv }) => (
          <li key={s.id}>
            <button role="menuitem" onClick={() => swap(s.id)}>
              <span class="swatch" style={{ background: s.bloom.colour }} /> {s.commonName}
              {lv === 0 && <span class="fit fit-good">Good fit</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface Item {
  key: string;
  label: string;
  hint?: string;
  run: () => void;
  danger?: boolean;
}

/** The actions for the current selection, shared by the bar's More menu and right-click. */
function menuItems(withAll: boolean): Item[] {
  const s = getState();
  const has = s.multi.length > 0;
  const sid = speciesOfSelection();
  const out: Item[] = [];
  if (has) {
    out.push({ key: 'dup', label: 'Duplicate', hint: '⌘D', run: () => duplicateSelected() });
    out.push({ key: 'copy', label: 'Copy', hint: '⌘C', run: copySelected });
  }
  out.push({ key: 'paste', label: 'Paste', hint: '⌘V', run: () => pasteAt(planCursor.at) });
  if (has && sid)
    out.push({
      key: 'same',
      label: `Select all ${speciesById.get(sid)?.commonName ?? 'of this plant'}`,
      run: () => selectSameSpecies(sid),
    });
  if (s.multi.length === 1 && canReorder(s.selected)) {
    out.push({ key: 'fwd', label: 'Bring forward', run: () => reorderSelected(1) });
    out.push({ key: 'back', label: 'Send back', run: () => reorderSelected(-1) });
  }
  if (has) out.push({ key: 'lock', label: 'Lock', run: () => toggleLock() });
  if (withAll) out.push({ key: 'all', label: 'Select all', hint: '⌘A', run: selectAll });
  if (has)
    out.push({ key: 'del', label: 'Delete', hint: 'Del', run: deleteSelected, danger: true });
  return out;
}

function Menu({ items, onDone }: { items: Item[]; onDone: () => void }) {
  return (
    <>
      {items.map((it) => (
        <button
          key={it.key}
          role="menuitem"
          aria-label={it.label}
          class={it.danger ? 'danger' : ''}
          onClick={() => {
            onDone();
            it.run();
          }}
        >
          <span>{it.label}</span>
          {it.hint && <kbd>{it.hint}</kbd>}
        </button>
      ))}
    </>
  );
}

const GAP = 20;
/** Room the dims readout takes under the selection box. */
const DIMS = 30;

/**
 * Where the bar goes: centred above the selection, or below it (under the size readout).
 * `clear` keeps extra room around the box, e.g. for a thing's rotate handle, which sits
 * beyond its outline and turns with it.
 */
export function barPlace(
  box: Box,
  bar: { w: number; h: number },
  stage: { x: number; y: number; w: number; h: number },
  clear = 0,
): { x: number; y: number; below: boolean } {
  const sel = { x: box.x - clear, y: box.y - clear, w: box.w + 2 * clear, h: box.h + 2 * clear };
  const x = Math.max(
    stage.x + 8,
    Math.min(stage.x + stage.w - bar.w - 8, sel.x + sel.w / 2 - bar.w / 2),
  );
  const above = sel.y - GAP - bar.h;
  if (above >= stage.y + 8) return { x, y: above, below: false };
  const below = sel.y + sel.h + Math.max(0, DIMS - clear);
  return { x, y: Math.min(below, stage.y + stage.h - bar.h - 8), below: true };
}

export function ActionBar() {
  const st = useStore();
  const [box, setBox] = useState<Box | null>(getSelectionAnchor());
  const [open, setOpenS] = useState<null | 'more' | 'swap'>(null);
  const [ctx, setCtxS] = useState<{ x: number; y: number } | null>(null);
  // read by the window listeners at once (a closed menu must not swallow the next Esc
  // while its effect cleanup is still pending)
  const live = useRef<{ open: typeof open; ctx: typeof ctx }>({ open: null, ctx: null });
  const setOpen = (v: typeof open) => {
    live.current.open = v;
    setOpenS(v);
  };
  const setCtx = (v: typeof ctx) => {
    live.current.ctx = v;
    setCtxS(v);
  };
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // the menu opens at the pointer, kept inside the plan (it must never run under a panel)
  const [ctxPos, setCtxPos] = useState({ x: 0, y: 0 });
  useLayoutEffect(() => {
    if (!ctx) return;
    const m = menuRef.current?.getBoundingClientRect();
    const s = svgStage();
    if (!m || !s) return;
    const x = Math.max(s.x + 8, Math.min(ctx.x, s.x + s.w - m.width - 8));
    const y =
      ctx.y + m.height > s.y + s.h - 8
        ? Math.max(s.y + 8, ctx.y - m.height)
        : Math.max(ctx.y, s.y + 8);
    if (Math.abs(x - ctxPos.x) > 0.5 || Math.abs(y - ctxPos.y) > 0.5) setCtxPos({ x, y });
  });
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => onSelectionAnchor(setBox), []);
  useEffect(() => setOpen(null), [st.multi.join(',')]);
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r && (Math.abs(r.width - size.w) > 0.5 || Math.abs(r.height - size.h) > 0.5))
      setSize({ w: r.width, h: r.height });
  });

  // right-click on the plan: select what is under the pointer, then show the menu there
  useEffect(() => {
    const onCtx = (e: MouseEvent) => {
      const t = e.target as Element;
      if (!t.closest?.('svg.plan, svg.sel-svg')) return;
      e.preventDefault();
      const hook = (
        window as unknown as { __fstgPlan?: { pickAt: (x: number, y: number) => string | null } }
      ).__fstgPlan;
      const id = hook?.pickAt(e.clientX, e.clientY) ?? null;
      const cur = getState().multi;
      if (id && !cur.includes(id)) setState({ multi: [id], panel: 'details' });
      if (!id && cur.length) setState({ selected: null });
      planCursorFrom(e.clientX, e.clientY);
      setOpen(null);
      setCtxPos({ x: e.clientX, y: e.clientY });
      setCtx({ x: e.clientX, y: e.clientY });
    };
    window.addEventListener('contextmenu', onCtx);
    return () => window.removeEventListener('contextmenu', onCtx);
  }, []);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!live.current.ctx && !live.current.open) return;
      const t = e.target as Element;
      if (t.closest?.('.ctx-menu, .action-bar')) return;
      setCtx(null);
      setOpen(null);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (live.current.ctx || live.current.open)) {
        e.stopPropagation();
        setCtx(null);
        setOpen(null);
      }
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
    };
  }, []);

  const ctxMenu = ctx && (
    <div
      ref={menuRef}
      class="ctx-menu menu"
      role="menu"
      aria-label="Plan menu"
      data-testid="ctx-menu"
      style={{ left: `${ctxPos.x}px`, top: `${ctxPos.y}px` }}
    >
      {plantIds().length > 0 && (
        <button
          role="menuitem"
          onClick={() => {
            setCtx(null);
            setOpen('swap');
          }}
        >
          <span>Swap plant…</span>
        </button>
      )}
      <Menu items={menuItems(true)} onDone={() => setCtx(null)} />
    </div>
  );

  const stage = svgStage();
  const dragging = !!document.querySelector('svg.plan.dragging');
  // the bar steps aside while the right-click menu (same actions) is open
  if (!box || !st.multi.length || !stage || dragging || ctx) return <>{ctxMenu}</>;
  // a single thing has a rotate handle about 32 px beyond its outline: keep clear of it
  const p = st.session?.project;
  const loc = p && st.multi.length === 1 ? locate(p, st.multi[0]!) : null;
  const isThing = loc?.where === 'planting' && loc.collection === 'objects';
  // keep clear of the zoom rail on the plan's right edge
  const rail = document.querySelector('.navctl')?.getBoundingClientRect();
  const room = rail ? { ...stage, w: Math.min(stage.w, rail.left - stage.x - 4) } : stage;
  const pos = barPlace(box, size.w ? size : { w: 240, h: 36 }, room, isThing ? 36 : 0);
  const plants = plantIds().length > 0;
  const locked = st.multi.every((id) => st.locked.includes(id));
  return (
    <>
      <div
        ref={ref}
        class={`action-bar${pos.below ? ' below' : ''}${size.w ? '' : ' measuring'}`}
        role="toolbar"
        aria-label={`Actions for ${selectionName()}`}
        data-testid="action-bar"
        style={{ transform: `translate3d(${Math.round(pos.x)}px, ${Math.round(pos.y)}px, 0)` }}
      >
        {plants && (
          <button
            class="ab-swap"
            aria-haspopup="dialog"
            aria-expanded={open === 'swap'}
            aria-label="Swap plant"
            title="Swap plant"
            onClick={() => setOpen(open === 'swap' ? null : 'swap')}
          >
            <Icon name="swap" />
            <span>Swap</span>
          </button>
        )}
        <button onClick={() => duplicateSelected()} title="Duplicate  ⌘D" aria-label="Duplicate">
          <Icon name="dup" />
        </button>
        <button
          onClick={() => toggleLock()}
          title={locked ? 'Unlock' : 'Lock (stays put, can’t be picked)'}
          aria-label={locked ? 'Unlock' : 'Lock'}
        >
          <Icon name={locked ? 'unlock' : 'lock'} />
        </button>
        {st.multi.length === 1 && canReorder(st.selected) && (
          <>
            <button
              onClick={() => reorderSelected(1)}
              title="Bring forward"
              aria-label="Bring forward"
            >
              <Icon name="up" />
            </button>
            <button onClick={() => reorderSelected(-1)} title="Send back" aria-label="Send back">
              <Icon name="down" />
            </button>
          </>
        )}
        <span class="ab-sep" aria-hidden="true" />
        <button class="ab-del" onClick={deleteSelected} title="Delete  Del" aria-label="Delete">
          <Icon name="trash" />
        </button>
        <button
          aria-haspopup="menu"
          aria-expanded={open === 'more'}
          aria-label="More actions"
          title="More: copy, paste, select all of this plant"
          onClick={() => setOpen(open === 'more' ? null : 'more')}
        >
          <Icon name="more" />
        </button>
        {open === 'more' && (
          <div class={`ab-pop menu${pos.below ? ' up' : ''}`} role="menu" aria-label="More actions">
            <Menu
              items={menuItems(false).filter(
                (i) => !['dup', 'del', 'lock', 'fwd', 'back'].includes(i.key),
              )}
              onDone={() => setOpen(null)}
            />
          </div>
        )}
        {open === 'swap' && (
          <div class={`ab-pop${pos.below ? ' up' : ''}`}>
            <SwapPicker onDone={() => setOpen(null)} />
          </div>
        )}
      </div>
      {ctxMenu}
    </>
  );
}

function svgStage(): { x: number; y: number; w: number; h: number } | null {
  const r = document.querySelector('svg.plan')?.getBoundingClientRect();
  return r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
}

/** Keep paste-at-cursor pointing where the menu was opened. */
function planCursorFrom(cx: number, cy: number): boolean {
  const hook = (
    window as unknown as {
      __fstgPlan?: { view: () => { tx: number; ty: number; k: number } };
    }
  ).__fstgPlan;
  const r = document.querySelector('svg.plan')?.getBoundingClientRect();
  const v = hook?.view();
  if (!r || !v) return false;
  planCursor.at = [(cx - r.left - v.tx) / v.k, (cy - r.top - v.ty) / v.k];
  return true;
}
