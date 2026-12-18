/** Export: project file, plan picture, 3D picture, TreeGen Studio scene, plant suggestions. */
import { useState } from 'preact/hooks';
import { exportProjectText, fileNameFor } from '../core/projectFile';
import { loadSuggestions, suggestionsFile } from '../core/names';
import { SCENE_DESIGNER_URL, SCENE_LIMITS, sceneFromProject } from '../core/sceneExport';
import { allSpecies, setState, toast, useStore } from './store';
import { projectForExport } from '../core/aerial';
import { backdropDataUrl } from './Backdrop';
import { downloadBlob, downloadText } from './download';

const base = (name: string) => fileNameFor({ name } as never).replace(/\.json$/i, '');

/** Draw the on-screen plan (an SVG styled by the app's CSS) into a PNG. */
export async function planPng(scale = 2, backdrop: string | null = null): Promise<Blob | null> {
  const svg = document.querySelector<SVGSVGElement>('svg.plan');
  if (!svg) return null;
  const r = svg.getBoundingClientRect();
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(r.width));
  clone.setAttribute('height', String(r.height));
  // the picture under the plan stays out unless the owner opted in (then it travels inline)
  for (const g of [...clone.querySelectorAll('.backdrop')]) {
    const img = g.querySelector('image');
    if (backdrop && img) img.setAttribute('href', backdrop);
    else g.remove();
  }
  // carry the app's styles into the standalone SVG
  let css = '';
  for (const sheet of [...document.styleSheets])
    try {
      css += [...sheet.cssRules].map((x) => x.cssText).join('\n');
    } catch {
      /* cross-origin sheet: skip */
    }
  const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
  style.textContent = css;
  clone.insertBefore(style, clone.firstChild);
  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  bg.setAttribute('width', '100%');
  bg.setAttribute('height', '100%');
  bg.setAttribute('fill', '#f7f3ea');
  clone.insertBefore(bg, style.nextSibling);
  const url = URL.createObjectURL(
    new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' }),
  );
  try {
    const img = new Image();
    await new Promise<void>((ok, bad) => {
      img.onload = () => ok();
      img.onerror = () => bad(new Error('plan image failed'));
      img.src = url;
    });
    const c = document.createElement('canvas');
    c.width = Math.round(r.width * scale);
    c.height = Math.round(r.height * scale);
    const g = c.getContext('2d')!;
    g.scale(scale, scale);
    g.drawImage(img, 0, 0, r.width, r.height);
    return await new Promise((ok) => c.toBlob(ok, 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The current 3D frame as a PNG (the 3D view must be open). */
export async function viewPng(): Promise<Blob | null> {
  const hook = (window as unknown as { __fstg3d?: { snapshot(): string } }).__fstg3d;
  if (!hook) return null;
  const res = await fetch(hook.snapshot());
  return res.blob();
}

export function ExportDialog() {
  const st = useStore();
  const p = st.session!.project;
  const [scene] = useState(() => sceneFromProject(p, allSpecies));
  const suggestions = loadSuggestions();
  const close = () => setState({ dialog: null });
  const bd = p.site.backdrop;
  // off by default: the aerial photo shows where you live
  const [withAerial, setWithAerial] = useState(false);
  const aerial = async () => (withAerial && bd ? await backdropDataUrl(bd.imageKey) : null);
  return (
    <div class="modal-back" onClick={(e) => e.target === e.currentTarget && close()}>
      <div class="dialog export-dialog" role="dialog" aria-modal="true" aria-label="Export">
        <h2>Export</h2>
        <p class="muted small">Everything is made on this device and saved to your downloads.</p>
        {bd && (
          <div class="export-aerial">
            <label class="check">
              <input
                type="checkbox"
                checked={withAerial}
                data-testid="export-aerial"
                onChange={(e) => setWithAerial((e.target as HTMLInputElement).checked)}
              />{' '}
              Include aerial photo and location in this export
            </label>
            {withAerial && (
              <p class="warn small" role="note">
                Anyone you share the file with can see where this garden is
                {bd.kind === 'aerial' ? ' (the photo and its map position)' : ' (your photo)'}.
              </p>
            )}
          </div>
        )}
        <div class="export-list">
          <button
            onClick={async () => {
              downloadText(fileNameFor(p), exportProjectText(projectForExport(p, await aerial())));
              toast('Saved the project file.');
            }}
          >
            <strong>Project file</strong>
            <span>Reopen or share your whole plan (.json)</span>
          </button>
          <button
            disabled={st.view !== 'plan'}
            onClick={async () => {
              const b = await planPng(2, (await aerial())?.image ?? null);
              if (b) downloadBlob(`${base(p.name)}-plan.png`, b);
              toast(
                b ? 'Saved the plan picture.' : "Couldn't draw the plan.",
                b ? 'info' : 'error',
              );
            }}
          >
            <strong>Plan picture</strong>
            <span>
              {st.view === 'plan' ? 'PNG of the plan as you see it now' : 'Switch to Plan first'}
            </span>
          </button>
          <button
            disabled={st.view !== '3d'}
            onClick={async () => {
              const b = await viewPng();
              if (b) downloadBlob(`${base(p.name)}-3d.png`, b);
              toast(b ? 'Saved the 3D picture.' : 'Open the 3D view first.', b ? 'info' : 'error');
            }}
          >
            <strong>3D picture</strong>
            <span>
              {st.view === '3d' ? 'PNG of the 3D view as you see it now' : 'Open 3D first'}
            </span>
          </button>
          <button
            onClick={() => {
              downloadText(`${base(p.name)}-treegen-scene.json`, JSON.stringify(scene.scene));
              toast('Saved the TreeGen Studio scene.');
            }}
          >
            <strong>Open in TreeGen Studio</strong>
            <span>
              Scene Designer file: {scene.stats.entities.toLocaleString('en-US')} plants,{' '}
              {scene.stats.prefabs} plant models
            </span>
          </button>
          {suggestions.length > 0 && (
            <button
              onClick={() => downloadText('plant-suggestions.json', suggestionsFile(suggestions))}
            >
              <strong>Plant suggestions</strong>
              <span>
                {suggestions.length} plant{suggestions.length === 1 ? '' : 's'} you asked us to add
              </span>
            </button>
          )}
        </div>
        <details class="small">
          <summary>How to open the scene in TreeGen Studio, and what it leaves out</summary>
          <ol>
            <li>
              Open{' '}
              <a href={SCENE_DESIGNER_URL} target="_blank" rel="noopener noreferrer">
                TreeGen Scene Designer
              </a>
              .
            </li>
            <li>
              Use its project Open button and pick the downloaded file (not the prefab import).
            </li>
          </ol>
          <ul>
            {SCENE_LIMITS.map((l) => (
              <li key={l}>{l}</li>
            ))}
            {scene.stats.thinned > 0 && (
              <li>
                This plan was thinned by {scene.stats.thinned.toLocaleString('en-US')} plants.
              </li>
            )}
          </ul>
        </details>
        <div class="dialog-actions">
          <button class="primary" onClick={close}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
