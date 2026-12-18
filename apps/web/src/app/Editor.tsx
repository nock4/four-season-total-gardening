/** Editor screen: top bar, tools, plan, side panel / bottom sheet, dialogs. */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Vec2 } from '@fstg/schemas';
import { canRedo, canUndo } from '../core/session';
import { exportProjectText, fileNameFor } from '../core/projectFile';
import { bounds } from '../core/geo';
import { deleteUnderlay, loadUnderlay, saveUnderlay } from '../core/storage';
import { parseLen, toDisplay } from '../core/units';
import { LIGHT_DEFAULT_HOURS, LIGHT_LABEL } from '../core/plants';
import { PlanCanvas } from './PlanCanvas';
import { InfoCard, Palette } from './Plants';
import { Checks, Details, Totals } from './Panels';
import { Inspector } from './Inspector';
import {
  addRectangle,
  copySelected,
  deleteSelected,
  duplicateSelected,
  finishDraft,
  LINE_TOOLS,
  nudgeSelected,
  pasteAt,
  planCursor,
  selectAll,
  POLY_TOOLS,
  rotateSelected,
  selectTool,
  TOOL_INFO,
  toolHint,
} from './actions';
import {
  closeProject,
  getState,
  objectTypes,
  redo,
  setState,
  speciesById,
  undo,
  useStore,
  type ToolId,
  type Panel,
} from './store';
import { importFile } from './files';
import { RestyleDialog } from './Wizard';
import { PrintSheet } from './Print';
import { AskAI, PreviewSummary } from './AskAI';
import { ExportDialog } from './Export';
import { View3D } from './View3D';
import { AboutSheet, HelpSheet } from './Welcome';
import { isDesktop, useDesktop } from './desktop';
import { DeskToolbar, LayersPanel, Resizer, setShell, showInspector, TOOL_ICON } from './Shell';
import { Icon } from './icons';
import { getSelectionAnchor } from './anchor';
import { QuickActionsHost, ShortcutSheet } from './Palette';
import { shortcutFor, togglePanels } from '../core/shell';
import { nudgeStep } from '../core/selection';

const SITE_TOOLS: ToolId[] = [
  'select',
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
const PLANT_TOOLS_UI: ToolId[] = ['select', 'bed', 'drift', 'matrix', 'scatter', 'plant', 'object'];

export function Editor() {
  const st = useStore();
  const s = st.session!;
  const fileRef = useRef<HTMLInputElement>(null);
  const [menu, setMenu] = useState(false);

  // keyboard shortcuts (a layout effect, so they work from the first frame after a reload)
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing =
        t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA');
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') {
        if (typing) return;
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }
      if (typing || getState().infoId) return;
      const g = getState();
      // "?" opens the keyboard shortcut sheet (desktop)
      if (e.key === '?' && !mod && isDesktop() && !g.dialog) {
        e.preventDefault();
        setState({ dialog: 'shortcuts' });
        return;
      }
      // Cmd/Ctrl + D duplicate, C copy, V paste (at the cursor), A select all
      if (mod && !e.altKey && g.view === 'plan' && !g.dialog && !g.draft.length) {
        const k = e.key.toLowerCase();
        if (k === 'd' && g.selected) {
          e.preventDefault();
          duplicateSelected();
          return;
        }
        if (k === 'c' && g.selected) {
          e.preventDefault();
          copySelected();
          return;
        }
        if (k === 'v') {
          e.preventDefault();
          pasteAt(isDesktop() ? planCursor.at : null);
          return;
        }
        if (k === 'a') {
          e.preventDefault();
          selectAll();
          return;
        }
      }
      const sc = shortcutFor(e, isDesktop());
      if (sc && !g.dialog) {
        if (sc.kind === 'togglePanels') {
          e.preventDefault();
          setState({ shell: togglePanels(g.shell) });
          return;
        }
        if (sc.kind === 'fit' && g.view === 'plan') {
          e.preventDefault();
          setState({ fitRev: g.fitRev + 1, fitTo: sc.to });
          return;
        }
        // tool letters stay out of the 3D view (it walks with W A S D)
        if (sc.kind === 'tool' && g.view === 'plan' && !g.draft.length) {
          e.preventDefault();
          selectTool(sc.tool as ToolId);
          return;
        }
        // zoom keys are handled by the plan itself
        if (sc.kind === 'zoom') return;
      }
      if (e.key === 'Escape') {
        if (g.draft.length) setState({ draft: [] });
        else if (g.dialog) setState({ dialog: null });
        else setState({ selected: null, tool: 'select' });
      } else if (e.key === 'Enter' && g.draft.length) {
        e.preventDefault();
        finishDraft();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && g.draft.length) {
        e.preventDefault();
        setState({ draft: g.draft.slice(0, -1) });
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && g.selected) {
        e.preventDefault();
        deleteSelected();
      } else if (e.key.startsWith('Arrow') && g.view === '3d') {
        return; // the 3D view uses arrows to walk
      } else if (e.key.startsWith('Arrow') && g.selected) {
        e.preventDefault();
        // 1 in (Shift 1 ft); metric 2 cm (Shift 20 cm). Quick repeats undo as one step.
        const step = nudgeStep(g.units, e.shiftKey);
        const d: Record<string, Vec2> = {
          ArrowLeft: [-step, 0],
          ArrowRight: [step, 0],
          ArrowUp: [0, -step],
          ArrowDown: [0, step],
        };
        if (d[e.key]) nudgeSelected(d[e.key]!);
      } else if (e.key === '[' && g.selected) rotateSelected(15);
      else if (e.key === ']' && g.selected) rotateSelected(-15);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const desk = useDesktop();

  // load the underlay picture for this project, if any
  useEffect(() => {
    let url: string | null = null;
    loadUnderlay(s.project.id)
      .then((u) => {
        if (u) {
          url = URL.createObjectURL(u.blob);
          setState({
            underlay: {
              url,
              width: u.width,
              x: u.x,
              y: u.y,
              opacity: u.opacity,
              visible: u.visible,
            },
          });
        }
      })
      .catch(() => undefined);
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [s.project.id]);

  const exportFile = () => {
    const blob = new Blob([exportProjectText(s.project)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileNameFor(s.project);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    setMenu(false);
  };

  const tools = st.mode === 'site' ? SITE_TOOLS : PLANT_TOOLS_UI;
  if (st.dialog === 'print') return <PrintSheet />;
  const plant = st.plantId ? speciesById.get(st.plantId) : null;

  return (
    <div
      class={`editor mode-${st.mode} view-${st.view} panel-${st.panel}${st.sheetOpen ? ' sheet-open' : ''}${desk ? ' desk' : ''}`}
      style={
        desk
          ? {
              '--lw': st.shell.lOpen ? `${st.shell.lw}px` : '0px',
              '--rw': st.shell.rOpen ? `${st.shell.rw}px` : '0px',
            }
          : undefined
      }
    >
      <header class="topbar">
        <button class="ghost home" onClick={closeProject} aria-label="Back to start">
          ←
        </button>
        {desk && (
          <button
            class="ghost icon pane-toggle"
            aria-pressed={st.shell.lOpen}
            aria-label={st.shell.lOpen ? 'Hide the layers panel' : 'Show the layers panel'}
            title="Layers (⌘\ or Ctrl+\ hides both panels)"
            onClick={() => setShell({ lOpen: !st.shell.lOpen })}
          >
            ◧
          </button>
        )}
        <div class="title">
          <h1>{s.project.name.trim() || 'My garden'}</h1>
          <span class={`saved ${st.saved}`} aria-live="polite" data-testid="save-status">
            {st.saved === 'saved'
              ? 'Saved on this device'
              : st.saved === 'saving'
                ? 'Saving…'
                : "Couldn't save"}
          </span>
        </div>
        <div class="tb-actions">
          <div class="seg viewtoggle" role="radiogroup" aria-label="View">
            <button
              role="radio"
              aria-checked={st.view === 'plan'}
              onClick={() => setState({ view: 'plan' })}
            >
              Plan
            </button>
            <button
              role="radio"
              aria-checked={st.view === '3d'}
              onClick={() => setState({ view: '3d', draft: [], tool: 'select' })}
            >
              3D
            </button>
          </div>
          <button onClick={undo} disabled={!canUndo(s)} aria-label="Undo" title="Undo (Ctrl+Z)">
            ↶<span class="wide-only"> Undo</span>
          </button>
          <button
            class="redo-btn"
            onClick={redo}
            disabled={!canRedo(s)}
            aria-label="Redo"
            title="Redo (Ctrl+Shift+Z)"
          >
            ↷<span class="wide-only"> Redo</span>
          </button>
          <div class="seg units" role="radiogroup" aria-label="Units">
            <button
              role="radio"
              aria-checked={st.units === 'ft'}
              onClick={() => setState({ units: 'ft' })}
            >
              ft
            </button>
            <button
              role="radio"
              aria-checked={st.units === 'm'}
              onClick={() => setState({ units: 'm' })}
            >
              m
            </button>
          </div>
          {desk && (
            <button
              class={`checks-badge${countIssues(st) ? ' has' : ''}`}
              aria-pressed={st.panel === 'checks' && st.shell.rOpen}
              onClick={() =>
                st.panel === 'checks' && st.shell.rOpen
                  ? setState({ panel: 'plants' })
                  : showInspector('checks')
              }
              title="Things to check in this plan"
            >
              Checks
              {countIssues(st) > 0 && (
                <span class="count" aria-label={`, ${countIssues(st)} things to check`}>
                  {countIssues(st)}
                </span>
              )}
            </button>
          )}
          {desk && (
            <button
              class="ghost icon pane-toggle"
              aria-pressed={st.shell.rOpen}
              aria-label={st.shell.rOpen ? 'Hide the inspector' : 'Show the inspector'}
              title="Inspector (⌘\ or Ctrl+\ hides both panels)"
              onClick={() => setShell({ rOpen: !st.shell.rOpen })}
            >
              ◨
            </button>
          )}
          <div class="menu-wrap">
            <button
              aria-haspopup="menu"
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
              aria-label="Project menu"
            >
              ⋯
            </button>
            {menu && (
              <div class="menu" role="menu">
                <button
                  role="menuitem"
                  class="narrow-only"
                  disabled={!canRedo(s)}
                  onClick={() => {
                    setMenu(false);
                    redo();
                  }}
                >
                  Redo
                </button>
                <button
                  role="menuitem"
                  class="narrow-only"
                  onClick={() => {
                    setMenu(false);
                    setState({ units: st.units === 'ft' ? 'm' : 'ft' });
                  }}
                >
                  Show sizes in {st.units === 'ft' ? 'metres' : 'feet'}
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setMenu(false);
                    setState({ dialog: 'restyle', mode: 'plant' });
                  }}
                >
                  Plant beds in a style or plan…
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setMenu(false);
                    setState({ dialog: 'print' });
                  }}
                >
                  Plan sheet, plant list and install sheet (print / PDF)
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setMenu(false);
                    setState({ panel: 'ai', sheetOpen: true, view: 'plan' });
                  }}
                >
                  Ask an AI (copy and paste)…
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setMenu(false);
                    setState({ dialog: 'help' });
                  }}
                >
                  How to use this app
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setMenu(false);
                    setState({ dialog: 'about' });
                  }}
                >
                  About, credits and privacy
                </button>
                {desk && (
                  <button
                    role="menuitemcheckbox"
                    aria-checked={st.shell.labels}
                    onClick={() => {
                      setMenu(false);
                      setShell({ labels: !st.shell.labels });
                    }}
                  >
                    {st.shell.labels ? '✓ ' : ''}Show tool labels
                  </button>
                )}
                {desk && (
                  <button
                    role="menuitem"
                    onClick={() => {
                      setMenu(false);
                      setState({ dialog: 'shortcuts' });
                    }}
                  >
                    Keyboard shortcuts <kbd>?</kbd>
                  </button>
                )}
                <button role="menuitem" onClick={exportFile}>
                  Save a copy to a file
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setMenu(false);
                    setState({ dialog: 'export' });
                  }}
                >
                  Export pictures and TreeGen Studio scene…
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setMenu(false);
                    fileRef.current?.click();
                  }}
                >
                  Open a project file…
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    setMenu(false);
                    setState({ dialog: 'underlay', mode: 'site' });
                  }}
                >
                  Trace over a picture…
                </button>
              </div>
            )}
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              hidden
              data-testid="import-input"
              onChange={(e) => {
                const f = (e.target as HTMLInputElement).files?.[0];
                if (f) void importFile(f);
                (e.target as HTMLInputElement).value = '';
              }}
            />
          </div>
        </div>
      </header>

      {!desk && (
        <nav class="toolbar" aria-label="Tools" hidden={st.view === '3d'}>
          <div class="seg modes" role="radiogroup" aria-label="Mode">
            <button
              role="radio"
              aria-checked={st.mode === 'site'}
              onClick={() => setState({ mode: 'site', tool: 'select', draft: [], selected: null })}
            >
              Site
            </button>
            <button
              role="radio"
              aria-checked={st.mode === 'plant'}
              onClick={() => setState({ mode: 'plant', tool: 'select', draft: [], selected: null })}
            >
              Plant
            </button>
          </div>
          <div class="tools" role="toolbar">
            {tools.map((t) => (
              <button
                key={t}
                class="tool"
                aria-pressed={st.tool === t}
                onClick={() => selectTool(t)}
                title={TOOL_INFO[t].hint}
                data-tool={t}
              >
                <span class="ti" aria-hidden="true">
                  {TOOL_ICON[t]}
                </span>
                <span class="tl">{TOOL_INFO[t].label}</span>
              </button>
            ))}
          </div>
        </nav>
      )}
      {desk && st.shell.lOpen && <LayersPanel />}

      <main class="stage">
        {st.view === '3d' ? <View3D /> : <PlanCanvas />}
        {/* inside the stage, so on a phone it sits at the foot of the plan, above the panel;
            a plain notice never covers an open plant card */}
        {st.toast && !(st.toast.kind === 'info' && st.infoId) && (
          <div
            class={`toast ${st.toast.kind}${desk && toastUp() ? ' toast-up' : ''}`}
            role={st.toast.kind === 'error' ? 'alert' : 'status'}
          >
            {st.toast.text}
          </div>
        )}
        {st.view === 'plan' && <ToolBar />}
        {desk && st.view === 'plan' && <DeskToolbar />}
        {!desk && (
          <div class="zoom" hidden={st.view === '3d'}>
            <button
              onClick={() => setState({ fitRev: st.fitRev + 1, fitTo: 'lot' })}
              aria-label="Fit the lot in view"
              title="Fit lot"
            >
              <Icon name="fit" />
            </button>
            <button
              aria-pressed={st.snap}
              onClick={() => setState({ snap: !st.snap })}
              title="Snap to grid"
              aria-label="Snap to grid"
            >
              <Icon name="grid" />
            </button>
            <button
              aria-pressed={st.showZones}
              onClick={() => setState({ showZones: !st.showZones })}
              title="Show sun, soil and wet zones"
              aria-label="Show zones"
            >
              <Icon name="zones" />
            </button>
          </div>
        )}
        {st.aiPreview && st.view === 'plan' && !(st.panel === 'ai' && st.sheetOpen) && (
          <div class="ai-float">
            <PreviewSummary compact />
          </div>
        )}
        {st.aiPreview && st.view === 'plan' && st.panel === 'ai' && st.sheetOpen && (
          <button class="ai-show-plan narrow-only" onClick={() => setState({ sheetOpen: false })}>
            Show the changes on the plan
          </button>
        )}
        {st.view === 'plan' && <EmptyHint />}
        {plant && !desk && st.mode === 'plant' && st.view === 'plan' && (
          <button
            class="plant-chip"
            onClick={() => setState({ panel: 'plants', sheetOpen: true })}
            aria-label={`Planting ${plant.commonName}. Change plant`}
          >
            <span class="swatch" style={{ background: plant.bloom.colour }} /> {plant.commonName}
          </button>
        )}
      </main>

      <aside
        class="side"
        aria-label={desk ? 'Inspector' : 'Panels'}
        hidden={desk && !st.shell.rOpen}
      >
        {desk && <Resizer side="r" />}
        <button
          class="sheet-handle"
          aria-label={st.sheetOpen ? 'Hide panel' : 'Show panel'}
          onClick={() => setState({ sheetOpen: !st.sheetOpen })}
        >
          <span />
        </button>
        <div class="tabs" role="tablist">
          {(desk
            ? // desktop: the Inspector follows the selection (Garden when nothing is
              // selected); Checks lives in the top bar badge
              ([
                ['details', st.multi.length ? 'Details' : 'Garden'],
                ['plants', 'Plants'],
                ['ai', 'Ask AI'],
              ] as [Panel, string][])
            : ([
                ['plants', 'Plants'],
                ['details', 'Details'],
                ['totals', 'Totals'],
                ['checks', 'Checks'],
                ['ai', 'Ask AI'],
              ] as [Panel, string][])
          ).map(([k, label]) => (
            <button
              key={k}
              role="tab"
              aria-selected={st.panel === k || (desk && k === 'details' && st.panel === 'totals')}
              onClick={() => setState({ panel: k, sheetOpen: true })}
            >
              {label}
              {k === 'checks' && countIssues(st) > 0 && (
                <span class="count" aria-label={`, ${countIssues(st)} things to check`}>
                  {countIssues(st)}
                </span>
              )}
            </button>
          ))}
        </div>
        <div class="panel-body" role="tabpanel">
          {desk && st.panel === 'checks' && <h2 class="pane-title">Checks</h2>}
          {st.panel === 'plants' && <Palette />}
          {desk && (st.panel === 'details' || st.panel === 'totals') && <Inspector />}
          {!desk && st.panel === 'details' && <Details />}
          {!desk && st.panel === 'totals' && <Totals />}
          {st.panel === 'checks' && <Checks />}
          {st.panel === 'ai' && <AskAI />}
        </div>
      </aside>

      <InfoCard />
      {st.dialog === 'dims' && <DimsDialog />}
      {st.dialog === 'underlay' && <UnderlayDialog />}
      {st.dialog === 'restyle' && <RestyleDialog />}
      {st.dialog === 'export' && <ExportDialog />}
      {st.dialog === 'help' && <HelpSheet />}
      {st.dialog === 'about' && <AboutSheet />}
      {st.dialog === 'shortcuts' && <ShortcutSheet />}
      {desk && <QuickActionsHost />}
    </div>
  );
}

function countIssues(st: ReturnType<typeof getState>): number {
  return st.session?.report.issues.filter((i) => i.severity !== 'info').length ?? 0;
}

/** Desktop toasts sit bottom left; they move up when the selection is down there. */
function toastUp(): boolean {
  const a = getSelectionAnchor();
  const r = document.querySelector('.stage')?.getBoundingClientRect();
  return !!a && !!r && a.y + a.h + 40 > r.bottom - 70 && a.x < r.left + 400;
}

const HINT_OFF = 'fstg.hint.off';

/** Empty plan: say what to do next, in plain words (desktop: dismissible, remembered). */
function EmptyHint() {
  const st = useStore();
  const desk = useDesktop();
  const [off, setOff] = useState(() => {
    try {
      return localStorage.getItem(HINT_OFF) === '1';
    } catch {
      return false;
    }
  });
  const p = st.session!.project;
  const pl = p.planting;
  const empty =
    !pl.drifts.length &&
    !pl.matrix.length &&
    !pl.plants.length &&
    !pl.woody.length &&
    !pl.scatter.length;
  const beds = pl.beds.length > 0;
  // only on a fresh lot, or in Plant mode before the first bed: not while drawing the site
  const fresh = !p.site.house && !p.site.hardscape.length && !beds;
  const relevant = fresh || ((desk || st.mode === 'plant') && !pl.drifts.length);
  if (!empty || !relevant || st.tool !== 'select' || st.aiPreview || st.draft.length) return null;
  if (desk && off) return null;
  const dismiss = () => {
    try {
      localStorage.setItem(HINT_OFF, '1');
    } catch {
      /* private mode: hide for this visit only */
    }
    setOff(true);
  };
  return (
    <div class={`plan-empty${desk ? ' first-run' : ''}`} role="note" data-testid="plan-empty">
      {desk && (
        <button class="ghost icon hint-x" aria-label="Dismiss this hint" onClick={dismiss}>
          ✕
        </button>
      )}
      <strong>Nothing planted yet.</strong>{' '}
      {beds
        ? desk
          ? 'Drag a plant from the library onto a bed, or press D to draw a drift. Or '
          : 'Next: pick a plant in the Plants tab and tap or draw in a bed, or '
        : desk
          ? p.site.house
            ? 'Press B to draw a bed, then drag a plant from the library onto it. Or '
            : 'Press B to draw a bed (Site ▾ → House adds your house first). Or '
          : p.site.house
            ? 'Next: Plant → Bed to draw a bed. Or '
            : 'Next: Site → House to draw your house, then Plant → Bed. Or '}
      {beds && (
        <>
          <button class="link" onClick={() => setState({ dialog: 'restyle', mode: 'plant' })}>
            plant the beds in a style
          </button>
          ,{' '}
        </>
      )}
      <button class="link" onClick={() => setState({ panel: 'ai', sheetOpen: true })}>
        ask an AI
      </button>
      . New here?{' '}
      <button class="link" onClick={() => setState({ dialog: 'help' })}>
        How it works
      </button>
    </div>
  );
}

/** Tool hint + options + Done/Cancel while drawing. */
function ToolBar() {
  const st = useStore();
  if (st.tool === 'select' || st.tool === 'hand') return null;
  const o = st.opts;
  const setO = (patch: Partial<typeof o>) => setState({ opts: { ...o, ...patch } });
  const poly = POLY_TOOLS.includes(st.tool);
  const line = LINE_TOOLS.includes(st.tool);
  const canType = poly && !(st.tool === 'drift' && o.freehand);
  return (
    <div class="toolhint" role="region" aria-label="Tool options">
      <p>{toolHint(st.tool, st.plantId ? speciesById.get(st.plantId)?.commonName : null)}</p>
      <div class="row">
        {st.tool === 'hardscape' && (
          <select
            aria-label="Paving kind"
            value={o.hardscapeKind}
            onChange={(e) =>
              setO({
                hardscapeKind: (e.target as HTMLSelectElement).value as typeof o.hardscapeKind,
              })
            }
          >
            <option value="drive">Driveway</option>
            <option value="walk">Walk</option>
            <option value="patio">Patio</option>
            <option value="stoop">Stoop</option>
            <option value="gravel">Gravel</option>
            <option value="deck">Deck</option>
          </select>
        )}
        {st.tool === 'sun' && (
          <div class="seg" role="radiogroup" aria-label="Sun">
            {(['full', 'part', 'shade'] as const).map((l) => (
              <button
                key={l}
                role="radio"
                aria-checked={o.sunLevel === l}
                onClick={() => setO({ sunLevel: l, sunHours: LIGHT_DEFAULT_HOURS[l] })}
              >
                {LIGHT_LABEL[l]}
              </button>
            ))}
          </div>
        )}
        {st.tool === 'soil' && (
          <select
            aria-label="Soil type"
            value={o.texture}
            onChange={(e) =>
              setO({ texture: (e.target as HTMLSelectElement).value as typeof o.texture })
            }
          >
            <option value="sand">Sandy</option>
            <option value="loam">Loam</option>
            <option value="clay">Clay</option>
          </select>
        )}
        {st.tool === 'moisture' && (
          <div class="seg" role="radiogroup" aria-label="Moisture">
            {(['dry', 'medium', 'wet'] as const).map((m) => (
              <button
                key={m}
                role="radio"
                aria-checked={o.moisture === m}
                onClick={() => setO({ moisture: m })}
              >
                {m === 'medium' ? 'Average' : m[0]!.toUpperCase() + m.slice(1)}
              </button>
            ))}
          </div>
        )}
        {st.tool === 'drift' && (
          <label class="check">
            <input
              type="checkbox"
              checked={o.freehand}
              onChange={(e) => setO({ freehand: (e.target as HTMLInputElement).checked })}
            />{' '}
            Freehand
          </label>
        )}
        {st.tool === 'object' && (
          <select
            aria-label="Thing to place"
            value={o.objectType}
            onChange={(e) => setO({ objectType: (e.target as HTMLSelectElement).value })}
          >
            {objectTypes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        )}
        {st.tool === 'scatter' && (
          <label class="check">
            How many
            <input
              type="number"
              min={1}
              max={500}
              value={o.scatterCount}
              style={{ width: '4.5em' }}
              onChange={(e) =>
                setO({
                  scatterCount: Math.max(
                    1,
                    Math.min(500, Number((e.target as HTMLInputElement).value) || 1),
                  ),
                })
              }
            />
          </label>
        )}
        {canType && st.draft.length === 0 && (
          <button onClick={() => setState({ dialog: 'dims' })}>Type the size</button>
        )}
        {(poly || line) && st.draft.length > 0 && (
          <>
            <button onClick={() => setState({ draft: st.draft.slice(0, -1) })}>Undo point</button>
            <button
              class="primary"
              onClick={() => finishDraft()}
              disabled={st.draft.length < (line ? 2 : 3)}
            >
              Done
            </button>
          </>
        )}
        <button class="ghost" onClick={() => setState({ tool: 'select', draft: [] })}>
          {st.draft.length ? 'Cancel' : 'Close'}
        </button>
      </div>
    </div>
  );
}

function viewCentre(): Vec2 {
  const p = getState().session!.project;
  const b = bounds(p.site.lot);
  return [b.x + b.w / 2, b.y + b.h / 2];
}

function DimsDialog() {
  const st = useStore();
  const lot = bounds(st.session!.project.site.lot);
  const isLot = st.tool === 'lot';
  const [w, setW] = useState(
    String(isLot ? toDisplay(lot.w, st.units) : st.units === 'm' ? 3 : 10),
  );
  const [d, setD] = useState(String(isLot ? toDisplay(lot.h, st.units) : st.units === 'm' ? 2 : 6));
  const [err, setErr] = useState('');
  const submit = (e: Event) => {
    e.preventDefault();
    const wm = parseLen(w, st.units);
    const dm = parseLen(d, st.units);
    if (!wm || !dm || wm <= 0 || dm <= 0) return setErr('Enter both sizes, like 50 or 12 ft 6 in.');
    if (addRectangle(wm, dm, viewCentre())) setState({ dialog: null });
  };
  return (
    <div class="modal-back">
      <form
        class="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="dims-title"
        onSubmit={submit}
      >
        <h2 id="dims-title">{isLot ? 'Lot size' : `${TOOL_INFO[st.tool].label} size`}</h2>
        <p class="muted small">
          {isLot
            ? 'Width along the street, and depth front to back.'
            : 'It will be placed in the middle of the lot; drag it where you want it.'}
        </p>
        <label class="field">
          Width ({st.units})
          <input
            inputMode="decimal"
            value={w}
            onInput={(e) => setW((e.target as HTMLInputElement).value)}
            autoFocus
          />
        </label>
        <label class="field">
          Depth ({st.units})
          <input
            inputMode="decimal"
            value={d}
            onInput={(e) => setD((e.target as HTMLInputElement).value)}
          />
        </label>
        {err && <p class="error">{err}</p>}
        <div class="row end">
          <button type="button" class="ghost" onClick={() => setState({ dialog: null })}>
            Cancel
          </button>
          <button type="submit" class="primary">
            {isLot ? 'Set lot' : 'Add'}
          </button>
        </div>
      </form>
    </div>
  );
}

function UnderlayDialog() {
  const st = useStore();
  const p = st.session!.project;
  const u = st.underlay;
  const lot = bounds(p.site.lot);
  const persist = async (next: {
    blob?: Blob;
    width?: number;
    opacity?: number;
    visible?: boolean;
  }) => {
    const cur = await loadUnderlay(p.id);
    const blob = next.blob ?? cur?.blob;
    if (!blob) return;
    const rec = {
      projectId: p.id,
      blob,
      width: next.width ?? cur?.width ?? lot.w,
      x: cur?.x ?? lot.x,
      y: cur?.y ?? lot.y,
      opacity: next.opacity ?? cur?.opacity ?? 0.6,
      visible: next.visible ?? cur?.visible ?? true,
    };
    await saveUnderlay(rec);
    if (next.blob && u) URL.revokeObjectURL(u.url);
    const url = next.blob || !u ? URL.createObjectURL(blob) : u.url;
    setState({
      underlay: {
        url,
        width: rec.width,
        x: rec.x,
        y: rec.y,
        opacity: rec.opacity,
        visible: rec.visible,
      },
    });
  };
  return (
    <div
      class="modal-back"
      onClick={(e) => e.target === e.currentTarget && setState({ dialog: null })}
    >
      <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="ul-title">
        <h2 id="ul-title">Trace over a picture</h2>
        <p class="muted small">
          Add a sketch, survey or screenshot of your yard and draw over it. The picture stays on
          this device; it isn't saved in project files.
        </p>
        <label class="field">
          Picture
          <input
            type="file"
            accept="image/*"
            onChange={(e) => {
              const f = (e.target as HTMLInputElement).files?.[0];
              if (f) void persist({ blob: f });
            }}
          />
        </label>
        {u && (
          <>
            <label class="field">
              Picture width on the plan ({st.units})
              <input
                inputMode="decimal"
                defaultValue={String(toDisplay(u.width, st.units))}
                onChange={(e) => {
                  const m = parseLen((e.target as HTMLInputElement).value, st.units);
                  if (m && m > 0) void persist({ width: m });
                }}
              />
            </label>
            <label class="field">
              Fade
              <input
                type="range"
                min={0.1}
                max={1}
                step={0.05}
                value={u.opacity}
                onInput={(e) =>
                  void persist({ opacity: Number((e.target as HTMLInputElement).value) })
                }
              />
            </label>
            <label class="check">
              <input
                type="checkbox"
                checked={u.visible}
                onChange={(e) => void persist({ visible: (e.target as HTMLInputElement).checked })}
              />{' '}
              Show picture
            </label>
            <button
              class="danger"
              onClick={() => {
                void deleteUnderlay(p.id).then(() => {
                  URL.revokeObjectURL(u.url);
                  setState({ underlay: null });
                });
              }}
            >
              Remove picture
            </button>
          </>
        )}
        <div class="row end">
          <button class="primary" onClick={() => setState({ dialog: null })}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
