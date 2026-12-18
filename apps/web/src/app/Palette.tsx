import { Label } from './Catalogue';
/**
 * Desktop power tools: the Cmd+K quick-actions palette and the "?" keyboard shortcut sheet.
 * Every action the palette runs is an existing path (selectTool, usePlant, the selection
 * actions, run() with a typed command), so it undoes like the same action anywhere else.
 */
import { toggleSunStudy } from './SunStudy';
import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { locate } from '../core/edit';
import { idsOfSpecies } from '../core/layers';
import { matchItems, matchRanges, swapTitle, type PaletteItem } from '../core/palette';
import { carriedBy } from '../core/selection';
import { parseNatural, planNatural } from '../core/nlcommands';
import { TOOL_KEYS, togglePanels } from '../core/shell';
import {
  copySelected,
  deleteSelected,
  duplicateSelected,
  pasteAt,
  planCursor,
  selectAll,
  selectSameSpecies,
  selectTool,
  tapPoint,
  TOOL_INFO,
  usePlant,
} from './actions';
import { Icon } from './icons';
import { planApi } from './planBus';
import { DESK_TOOLS, SITE_MENU, deskLabel, showInspector } from './Shell';
import {
  allSpecies,
  getState,
  objectTypes,
  redo,
  run,
  setState,
  speciesById,
  toast,
  undo,
  useStore,
  type ToolId,
} from './store';

const TOOL_TITLE: Partial<Record<ToolId, string>> = {
  select: 'Select and move',
  hand: 'Hand: pan the plan',
  bed: 'Draw a bed',
  drift: 'Draw a drift',
  matrix: 'Fill a ground layer',
  scatter: 'Sprinkle plants through (scatter)',
  plant: 'Place one plant',
  object: 'Place a thing',
};

interface Action extends PaletteItem {
  /** Small grey text after the title ("in Front meadow"). */
  sub?: string;
  run: () => void;
}

const MOD = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '') ? '⌘' : 'Ctrl+';

/** Species ids carried by the selection (what "Swap to" changes). */
function selectedPlantIds(): string[] {
  const s = getState();
  const p = s.session?.project;
  if (!p) return [];
  return s.multi.filter((id) => {
    const l = locate(p, id);
    return l?.where === 'planting' && typeof l.item.speciesId === 'string';
  });
}

/** Place a thing in the middle of the view (one placeObject command), then select it. */
function addThing(typeId: string) {
  const el = document.querySelector('svg.plan')?.getBoundingClientRect();
  const at = el ? planApi.toWorld?.(el.left + el.width / 2, el.top + el.height / 2) : null;
  setState((s) => ({ opts: { ...s.opts, objectType: typeId }, tool: 'object' as ToolId }));
  if (at) tapPoint(at);
  setState({ tool: 'select' });
}

/** The actions on offer now. Plant, thing and swap rows only show once something is typed. */
export function paletteActions(withLists: boolean): Action[] {
  const s = getState();
  const p = s.session!.project;
  const out: Action[] = [];
  const tools: Action[] = [];
  const shell = (patch: Partial<typeof s.shell>) => setState({ shell: { ...s.shell, ...patch } });
  for (const t of [...DESK_TOOLS, ...SITE_MENU])
    tools.push({
      id: `tool-${t}`,
      title: TOOL_TITLE[t] ?? `Draw: ${deskLabel(t).toLowerCase()}`,
      group: 'Tool',
      keywords: [TOOL_INFO[t].label, TOOL_INFO[t].hint, 'draw'],
      ...(TOOL_KEYS[t] ? { key: TOOL_KEYS[t] } : {}),
      run: () => {
        setState({ view: 'plan' });
        selectTool(t);
      },
    });
  const fit = (to: 'lot' | 'selection') =>
    setState({ view: 'plan', fitRev: getState().fitRev + 1, fitTo: to });
  out.push(
    {
      id: 'fit',
      title: 'Fit garden',
      group: 'View',
      keywords: ['zoom', 'frame', 'all'],
      key: '⇧1',
      run: () => fit('lot'),
    },
    {
      id: 'fit-sel',
      title: 'Zoom to selection',
      group: 'View',
      keywords: ['fit', 'frame'],
      key: '⇧2',
      run: () => fit('selection'),
    },
    {
      id: 'view',
      title: s.view === '3d' ? 'Back to the plan' : 'Show in 3D',
      group: 'View',
      keywords: ['3d', 'walk', 'plan', 'view'],
      run: () => setState({ view: s.view === '3d' ? 'plan' : '3d' }),
    },
    {
      id: 'zones',
      title: `${s.showZones ? 'Hide' : 'Show'} sun, soil and wet zones`,
      group: 'View',
      keywords: ['conditions'],
      run: () => setState({ showZones: !s.showZones }),
    },
    {
      id: 'numbers',
      title: `${s.shell.numbers ? 'Hide' : 'Show'} plant numbers`,
      group: 'View',
      keywords: ['key', 'labels'],
      run: () => shell({ numbers: !s.shell.numbers }),
    },
    {
      id: 'pins',
      title: `${s.shell.pins ? 'Hide' : 'Show'} problem pins`,
      group: 'View',
      keywords: ['checks', 'warnings'],
      run: () => shell({ pins: !s.shell.pins }),
    },
    {
      id: 'minimap',
      title: `${s.shell.minimap ? 'Hide' : 'Show'} minimap`,
      group: 'View',
      run: () => shell({ minimap: !s.shell.minimap }),
    },
    {
      id: 'snap',
      title: `Snap to grid: turn ${s.snap ? 'off' : 'on'}`,
      group: 'View',
      run: () => setState({ snap: !s.snap }),
    },
    {
      id: 'labels',
      title: `${s.shell.labels ? 'Hide' : 'Show'} tool labels`,
      group: 'View',
      run: () => shell({ labels: !s.shell.labels }),
    },
    {
      id: 'panels',
      title: 'Hide or show the side panels',
      group: 'View',
      key: `${MOD}\\`,
      run: () => setState({ shell: togglePanels(getState().shell) }),
    },
    { id: 'undo', title: 'Undo', group: 'Edit', key: `${MOD}Z`, run: undo },
    { id: 'redo', title: 'Redo', group: 'Edit', key: `⇧${MOD}Z`, run: redo },
    { id: 'all', title: 'Select all', group: 'Edit', key: `${MOD}A`, run: selectAll },
    {
      id: 'paste',
      title: 'Paste',
      group: 'Edit',
      key: `${MOD}V`,
      run: () => pasteAt(planCursor.at),
    },
  );
  if (s.multi.length)
    out.push(
      {
        id: 'dup',
        title: 'Duplicate selection',
        group: 'Edit',
        key: `${MOD}D`,
        run: () => duplicateSelected(),
      },
      { id: 'copy', title: 'Copy selection', group: 'Edit', key: `${MOD}C`, run: copySelected },
      { id: 'del', title: 'Delete selection', group: 'Edit', key: 'Del', run: deleteSelected },
    );
  out.push(
    {
      id: 'care',
      title: 'Care calendar',
      group: 'Help',
      keywords: ['care', 'water', 'watering', 'cut back', 'weeding', 'bloom', 'ics', 'calendar'],
      run: () => setState({ dialog: 'care' }),
    },
    {
      id: 'measure',
      title: 'Measure distance, area or mulch',
      group: 'Tool',
      keywords: ['measure', 'ruler', 'distance', 'length', 'area', 'mulch', 'gravel', 'volume'],
      run: () =>
        setState({ measure: true, view: 'plan', tool: 'select', draft: [], sheetOpen: false }),
    },
    {
      id: 'sunstudy',
      title: getState().sunStudy ? 'Close the sun and shade study' : 'Sun and shade study',
      group: 'Tool',
      keywords: ['sun', 'shade', 'shadow', 'study', 'light', 'hours', 'sunlight', 'trees'],
      run: () => toggleSunStudy(),
    },
    {
      id: 'stakeout',
      title: 'Stake-out grid for planting day',
      group: 'Help',
      keywords: ['stake', 'install', 'grid', 'print', 'layout', 'planting day'],
      run: () => setState({ dialog: 'stakeout' }),
    },
    {
      id: 'ask',
      title: 'Ask an AI',
      group: 'Help',
      keywords: ['assistant', 'chatgpt', 'claude', 'prompt'],
      run: () => showInspector('ai'),
    },
    {
      id: 'checks',
      title: 'Show the checks',
      group: 'Help',
      keywords: ['problems', 'warnings'],
      run: () => showInspector('checks'),
    },
    {
      id: 'keys',
      title: 'Keyboard shortcuts',
      group: 'Help',
      keywords: ['keys', 'help'],
      key: '?',
      run: () => setState({ dialog: 'shortcuts' }),
    },
    {
      id: 'help',
      title: 'How to use this app',
      group: 'Help',
      run: () => setState({ dialog: 'help' }),
    },
  );
  out.push(...tools);
  // plants used in this garden: select every one
  const used = new Set<string>();
  for (const x of [
    ...p.planting.drifts,
    ...p.planting.matrix,
    ...p.planting.scatter,
    ...p.planting.plants,
    ...p.planting.woody,
  ])
    used.add(x.speciesId);
  for (const sid of used) {
    const name = speciesById.get(sid)?.commonName ?? sid;
    out.push({
      id: `sel-${sid}`,
      title: `Select all ${name}`,
      group: 'Select',
      keywords: [speciesById.get(sid)?.scientificName ?? ''],
      run: () => {
        if (idsOfSpecies(p, sid).length) selectSameSpecies(sid);
      },
    });
  }
  if (!withLists) return out;
  for (const t of objectTypes)
    out.push({
      id: `add-${t.id}`,
      title: `Add ${t.name.toLowerCase()}`,
      group: 'Add',
      keywords: ['thing', 'place', t.category],
      run: () => addThing(t.id),
    });
  const ids = selectedPlantIds();
  const spOf = (id: string) => (locate(p, id) as { item?: { speciesId?: string } }).item?.speciesId;
  const cur = ids[0] ? spOf(ids[0]) : undefined;
  const curS = cur ? speciesById.get(cur) : undefined;
  const woody = curS ? curS.form.unit === 'tree' || curS.form.unit === 'shrub' : false;
  // the swap rows name what they replace, and the bed it sits in
  const fromNames = ids.map((id) => speciesById.get(spOf(id) ?? '')?.commonName ?? 'plant');
  const bedNames = [
    ...new Set(
      ids.map((id) => p.planting.beds.find((b) => carriedBy(p, b.id).includes(id))?.label ?? null),
    ),
  ];
  const where = bedNames.length === 1 && bedNames[0] ? `in ${bedNames[0]}` : undefined;
  for (const sp of allSpecies) {
    if (
      ids.length &&
      sp.id !== cur &&
      (sp.form.unit === 'tree' || sp.form.unit === 'shrub') === woody
    )
      out.push({
        id: `swap-${sp.id}`,
        title: swapTitle(fromNames, sp.commonName),
        ...(where ? { sub: where } : {}),
        group: 'Swap',
        keywords: [sp.scientificName, 'to', 'replace', 'change'],
        run: () => {
          if (run([{ type: 'swapSpecies', to: sp.id, ids }], `Swap to ${sp.commonName}`))
            toast(`Swapped to ${sp.commonName}.`);
        },
      });
    out.push({
      id: `plant-${sp.id}`,
      title: `Plant ${sp.commonName}`,
      group: 'Plant',
      keywords: [sp.scientificName, 'use', 'draw'],
      run: () => {
        setState({ view: 'plan' });
        usePlant(sp.id);
      },
    });
  }
  return out;
}

/**
 * Plain-words commands ("add culvers root to front meadow"): one row that says exactly what
 * Enter does, or choices when a name fits several plants, or "add it as your own plant".
 */
function naturalRows(q: string): { rows: Action[]; note: string } {
  const parsed = parseNatural(q);
  const s = getState();
  const p = s.session?.project;
  // "swap to X" on the selection already has its own rows ("Swap A → X")
  if (!parsed || !p || (parsed.verb === 'swap' && !parsed.plant)) return { rows: [], note: '' };
  const pc = {
    species: allSpecies,
    selected: s.multi,
    spacing: (id: string) => speciesById.get(id)?.size.spacing ?? 0.3,
  };
  const plan = planNatural(parsed, p, pc);
  if (plan.ok)
    return {
      note: '',
      rows: [
        {
          id: 'nl-run',
          title: plan.preview,
          group: plan.select ? 'Select' : 'Do',
          key: '↵',
          run: () => {
            if (plan.select) {
              setState({ multi: plan.select, tool: 'select', panel: 'details', view: 'plan' });
              toast(plan.preview.replace(/^Select/, 'Selected'));
              return;
            }
            if (!run(plan.commands, plan.label)) return;
            const added = plan.commands
              .filter((c) => c.type === 'placePlant' || c.type === 'drawDrift')
              .map((c) => (c as { id: string }).id);
            if (added.length) setState({ multi: added, tool: 'select', view: 'plan' });
            toast(`Done: ${plan.label}. Undo with ${MOD}Z.`);
          },
        },
      ],
    };
  const rows: Action[] = (plan.choices ?? []).map((sp) => ({
    id: `nl-pick-${sp.id}`,
    title: `${sp.commonName}`,
    sub: sp.scientificName ? sp.scientificName : undefined,
    group: 'Pick',
    run: () => {
      const next = { ...parsed, [plan.field ?? 'plant']: sp.id };
      const again = planNatural(next, getState().session!.project, pc);
      if (!again.ok) return toast(again.preview, 'error');
      if (again.select) {
        setState({ multi: again.select, tool: 'select', panel: 'details', view: 'plan' });
        return;
      }
      if (run(again.commands, again.label)) toast(`Done: ${again.label}.`);
    },
  })) as Action[];
  if (plan.addName)
    rows.unshift({
      id: 'nl-add-plant',
      title: `Add “${plan.addName}” as your own plant…`,
      group: 'Add',
      run: () => setState({ plantForm: { name: plan.addName! } }),
    });
  return { rows, note: plan.preview };
}

/** A row title with the typed words in bold. */
function Marked({ text, q }: { text: string; q: string }) {
  const parts: (string | JSX.Element)[] = [];
  let at = 0;
  for (const [a, b] of matchRanges(q, text)) {
    if (a > at) parts.push(text.slice(at, a));
    parts.push(<b key={a}>{text.slice(a, b)}</b>);
    at = b;
  }
  parts.push(text.slice(at));
  return <>{parts}</>;
}

/** Centre the palette on the plan (not the window): side padding that shifts its middle. */
function canvasShift(): { paddingLeft?: string; paddingRight?: string } {
  const r = document.querySelector('.stage')?.getBoundingClientRect();
  if (!r || !r.width) return {};
  const d = Math.round(r.left + r.width / 2 - window.innerWidth / 2);
  return d >= 0 ? { paddingLeft: `${2 * d}px` } : { paddingRight: `${-2 * d}px` };
}

export function QuickActions({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const shift = useMemo(canvasShift, []);
  // focus on open (autofocus doesn't fire for an element added after page load)
  useLayoutEffect(() => inputRef.current?.focus(), []);
  const nl = useMemo(() => naturalRows(q), [q]);
  const items = useMemo(
    () => [...nl.rows, ...matchItems(q, paletteActions(q.trim().length > 0), 40)],
    [q, nl],
  );
  useEffect(() => setI(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [i]);
  const go = (a: Action | undefined) => {
    if (!a) return;
    onClose();
    a.run();
  };
  return (
    <div
      class="qa-back"
      style={shift}
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div class="qa packet" role="dialog" aria-label="Quick actions" data-testid="quick-actions">
        <Label title="Quick actions" />
        <div class="qa-search">
          <Icon name="search" />
          <input
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="qa-list"
            aria-activedescendant={items[i] ? `qa-${items[i]!.id}` : undefined}
            aria-label="Search actions"
            placeholder="Search actions and plants…"
            value={q}
            ref={inputRef}
            onInput={(e) => setQ((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setI((x) => Math.min(items.length - 1, x + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setI((x) => Math.max(0, x - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                go(items[i]);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                onClose();
              }
            }}
          />
        </div>
        <ul id="qa-list" class="qa-list" role="listbox" aria-label="Actions" ref={listRef}>
          {nl.note && (
            <li class="qa-nl-note" data-testid="nl-note" role="presentation">
              {nl.note}
            </li>
          )}
          {items.map((a, n) => (
            <li
              key={a.id}
              id={`qa-${a.id}`}
              role="option"
              class={a.id.startsWith('nl-') ? 'qa-nl' : undefined}
              data-testid={
                a.id === 'nl-run' ? 'nl-preview' : a.id.startsWith('nl-') ? 'nl-choice' : undefined
              }
              aria-selected={n === i}
              onPointerMove={() => n !== i && setI(n)}
              onClick={() => go(a)}
            >
              <span class="qa-title">
                <Marked text={a.title} q={q} />
                {a.sub && <span class="qa-sub"> {a.sub}</span>}
              </span>
              <span class="qa-key">{a.key && <kbd>{a.key}</kbd>}</span>
              <span class="qa-group">{a.group}</span>
            </li>
          ))}
          {!items.length && (
            <li class="qa-none">
              {/^\s*swap/i.test(q) && !selectedPlantIds().length
                ? 'Select a plant on the plan first, then swap it here.'
                : `Nothing matches “${q}”.`}
            </li>
          )}
        </ul>
        <p class="qa-foot" aria-hidden="true">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> move
          </span>
          <span>
            <kbd>↵</kbd> run
          </span>
          <span>
            <kbd>Esc</kbd> close
          </span>
          <span class="qa-tip">Try “swap to”, “add bench”, “fit”, “3D”</span>
        </p>
      </div>
    </div>
  );
}

type Rows = [string, string][];
/** The sheet in three columns: tools; view and find; editing. */
const SHEET: [string, Rows][][] = [
  [
    [
      'Tools',
      [
        ['V', 'Select and move'],
        ['H', 'Hand: pan the plan (or hold Space)'],
        ['B', 'Draw a bed'],
        ['D', 'Draw a drift'],
        ['M', 'Fill a ground layer'],
        ['S', 'Sprinkle plants through'],
        ['P', 'Place one plant'],
        ['T', 'Place a thing (bench, path…)'],
        ['Esc', 'Back to Select'],
      ],
    ],
  ],
  [
    [
      'View',
      [
        ['⇧ 1', 'Fit garden'],
        ['⇧ 2', 'Zoom to selection'],
        ['⇧ 0', 'Zoom to 100%'],
        ['+', 'Zoom in'],
        ['−', 'Zoom out'],
        [`${MOD} \\`, 'Hide or show the side panels'],
      ],
    ],
    [
      'Find',
      [
        [`${MOD} K`, 'Quick actions: any tool, view or plant'],
        ['?', 'Keyboard shortcuts'],
      ],
    ],
  ],
  [
    [
      'Edit',
      [
        [`${MOD} Z`, 'Undo'],
        [`⇧ ${MOD} Z`, 'Redo'],
        [`${MOD} D`, 'Duplicate'],
        [`${MOD} C`, 'Copy'],
        [`${MOD} V`, 'Paste at the pointer'],
        [`${MOD} A`, 'Select all'],
        ['Del', 'Delete'],
        ['← ↑ → ↓', 'Nudge (hold ⇧ to go further)'],
        ['[', 'Turn a thing 15° left'],
        [']', 'Turn a thing 15° right'],
        ['⇧ click', 'Add to or take from the selection'],
        [`${MOD} click`, 'Pick what is underneath'],
      ],
    ],
  ],
];

export function ShortcutSheet() {
  const close = () => setState({ dialog: null });
  return (
    <div class="qa-back" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div
        class="keys-sheet"
        role="dialog"
        aria-label="Keyboard shortcuts"
        data-testid="shortcut-sheet"
      >
        <div class="keys-head">
          <h2>Keyboard shortcuts</h2>
          <button class="ghost icon" aria-label="Close" onClick={close}>
            ✕
          </button>
        </div>
        <div class="keys-cols">
          {SHEET.map((col, ci) => (
            <div key={ci}>
              {col.map(([title, rows]) => (
                <section key={title}>
                  <h3>{title}</h3>
                  <dl>
                    {rows.map(([k, what]) => (
                      <div key={k} class="keys-row">
                        <dt>
                          {k.split(' ').map((part, i) => (
                            <kbd key={i}>{part}</kbd>
                          ))}
                        </dt>
                        <dd>{what}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Mounted once in the editor (desktop): opens the palette on Cmd+K or Cmd+/. */
export function QuickActionsHost() {
  const st = useStore();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.altKey && (e.key.toLowerCase() === 'k' || e.key === '/')) {
        e.preventDefault();
        e.stopPropagation();
        setOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  if (!open || st.dialog) return null;
  return <QuickActions onClose={() => setOpen(false)} />;
}
