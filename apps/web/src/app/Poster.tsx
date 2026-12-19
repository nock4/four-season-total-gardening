import { useEffect, useState } from 'preact/hooks';
import { speciesById, useStore } from './store';
import { WORK_LABEL } from '../core/firstrun';
import { workFor } from './Summary';
import { downloadBlob } from './download';
import './poster.css';

export function Poster({ close }: { close: () => void }) {
  const { project, report } = useStore().session!;
  const [png, setPng] = useState<{ url: string; blob: Blob }>();
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    let cancelled = false,
      url = '';
    async function render() {
      const { posterModel, posterSvg } = await import('../core/poster');
      const { default: body } = await import('../fonts/schibsted-grotesk-latin.woff2?inline');
      const { default: title } = await import('../fonts/xanh-mono-latin.woff2?inline');
      const fonts = `@font-face{font-family:Body;src:url(${body});font-weight:400 900}@font-face{font-family:Title;src:url(${title})}`;
      const model = posterModel(project, report.totals!, speciesById);
      const svg = posterSvg(
        model,
        WORK_LABEL[workFor(project, model.plants.filter((s) => s.count).length)],
        fonts,
      );
      const img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 1080;
      canvas.height = 1350;
      canvas.getContext('2d')!.drawImage(img, 0, 0);
      canvas.toBlob((blob) => {
        if (cancelled) return;
        if (!blob) {
          setFailed(true);
          return;
        }
        url = URL.createObjectURL(blob);
        setPng({ url, blob });
      }, 'image/png');
    }
    void render().catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [project, report]);
  return (
    <main class="print-sheet poster">
      <div class="no-print poster-actions">
        <button onClick={close}>Back</button>
        <button disabled={!png} onClick={() => window.print()}>
          Print
        </button>
        <button
          class="primary"
          disabled={!png}
          onClick={() => png && downloadBlob('garden-plan.png', png.blob)}
        >
          Save image
        </button>
      </div>
      {png ? (
        <div class={`poster-window${zoom ? ' enlarged' : ''}`}>
          <button
            class="poster-zoom"
            aria-label={zoom ? 'Fit poster' : 'Enlarge poster'}
            onClick={(event) => {
              const button = event.currentTarget;
              const frame = button.parentElement!;
              const rect = button.getBoundingClientRect();
              // Frame the whole tapped column, including its counts.
              const x =
                !event.detail || rect.width >= 490
                  ? 0.5
                  : event.clientX < rect.left + rect.width / 2
                    ? 0.26
                    : 0.74;
              const y = event.detail ? (event.clientY - rect.top) / rect.height : 0.5;
              setZoom(!zoom);
              requestAnimationFrame(() =>
                frame.scrollTo(
                  zoom ? 0 : x * button.clientWidth - frame.clientWidth / 2,
                  zoom ? 0 : y * button.clientHeight - frame.clientHeight / 2,
                ),
              );
            }}
          >
            <img
              alt="Garden poster with numbered beds, plant counts and bloom calendar"
              src={png.url}
            />
          </button>
        </div>
      ) : (
        <p role="status">
          {failed ? 'Couldn’t draw this poster. Go back and try again.' : 'Drawing your plan…'}
        </p>
      )}
      <div class="no-print">
        {png && (zoom ? 'Tap to fit · ' : 'Tap to enlarge · ')}PNG · 1080 × 1350
        <br />
        Your address and aerial photo stay off the poster.
      </div>
    </main>
  );
}
