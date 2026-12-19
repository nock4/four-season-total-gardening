/**
 * pnpm data:review-pack <date> [--pack us-mi-se] [--out dir] [--no-shots]
 *
 * What the reviewing agent looks at before `data:apply`: simulates the apply
 * on a copy, writes summary.md and contact-sheet-N.png into
 * tools/data/.review/<date>/ (gitignored). Each sheet row shows the app's real
 * plant info card before and after (rendered by the web app's own component
 * through a local Vite dev server + Playwright), changed card rows in yellow,
 * and a before/after table. Nothing in the repo is modified.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Page } from 'playwright';
import { resolveReviewer } from '../apply';
import type { PackSpecies } from '../claims';
import {
  buildReviewPack,
  CARD_FIELDS,
  confirmations,
  reviewMarkdown,
  type ReviewEntry,
} from '../review';
import { REPO_ROOT, detroitDate, formatMd } from '../run';
import { parseArgs, str } from './args';

const WEB = join(REPO_ROOT, 'apps', 'web');
// Cards are ~4200 px tall now; Chromium full-page screenshots repeat content past 16384 px,
// so keep each sheet to 3 plants (~12.6k px).
const PER_SHEET = 3;

async function startVite() {
  const req = createRequire(join(WEB, 'package.json'));
  // vite is the web app's dependency; resolve it from there (tools/data adds no deps).
  const vite = (await import(pathToFileURL(req.resolve('vite')).href)) as {
    createServer: (cfg: Record<string, unknown>) => Promise<{
      listen: () => Promise<unknown>;
      close: () => Promise<void>;
      resolvedUrls: { local: string[] } | null;
    }>;
  };
  const server = await vite.createServer({
    configFile: join(WEB, 'vite.config.ts'),
    root: WEB,
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 5199, strictPort: false },
  });
  await server.listen();
  const url = server.resolvedUrls?.local[0];
  if (!url) throw new Error('vite did not report a URL');
  return { server, url };
}

async function cardShot(
  page: Page,
  rec: PackSpecies,
  highlightAgainst: Record<string, string> | null,
) {
  await page.evaluate(
    async (r) => {
      const STORE = '/src/app/store.ts';
      const st = (await import(/* @vite-ignore */ STORE)) as {
        speciesById: Map<string, unknown>;
        setState: (p: Record<string, unknown>) => void;
      };
      st.setState({ infoId: null });
      st.speciesById.set(r.id, r);
    },
    rec as unknown as { id: string },
  );
  await page.waitForSelector('.infocard', { state: 'detached' });
  await page.evaluate(async (id) => {
    const STORE = '/src/app/store.ts';
    const st = (await import(/* @vite-ignore */ STORE)) as {
      setState: (p: Record<string, unknown>) => void;
    };
    st.setState({ infoId: id });
  }, rec.id);
  const card = await page.waitForSelector('.infocard');
  const texts = await page.evaluate((against) => {
    const el = document.querySelector('.infocard') as HTMLElement;
    el.style.maxHeight = 'none';
    el.style.overflow = 'visible';
    const out: Record<string, string> = {};
    const dts = [...el.querySelectorAll('dl.traits dt')];
    for (const dt of dts) {
      const dd = dt.nextElementSibling as HTMLElement | null;
      if (!dd) continue;
      const key = (dt.textContent ?? '').trim();
      out[key] = (dd.textContent ?? '').trim();
      if (against && against[key] !== undefined && against[key] !== out[key]) {
        dd.style.background = '#fff2a8';
        (dt as HTMLElement).style.background = '#fff2a8';
      }
    }
    return out;
  }, highlightAgainst);
  const png = await card.screenshot();
  return { png, texts };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const fmt = (v: unknown) =>
  v === null || v === undefined
    ? '—'
    : Array.isArray(v)
      ? v.join(', ')
      : typeof v === 'object'
        ? JSON.stringify(v)
        : String(v);

/** Leaf estimates plus groups whose src is estimate (whole group). */
function estimateList(r: PackSpecies): string[] {
  const groups = Object.entries(r)
    .filter(([, v]) => v && typeof v === 'object' && (v as { src?: string }).src === 'estimate')
    .map(([k]) => `${k} (all)`);
  return [...(r.estimated ?? []), ...groups];
}

function rowHtml(e: ReviewEntry, before: Buffer | null, after: Buffer): string {
  const img = (b: Buffer) => `<img src="data:image/png;base64,${b.toString('base64')}">`;
  const table = e.isNew
    ? `<p class="new">NEW species. Sourced leaves: ${esc(Object.keys(e.after.traitReview ?? {}).join(', '))}</p>
       <p>Estimates flagged: ${esc(estimateList(e.after).join(', '))}</p>`
    : `<table><tr><th>Field</th><th>Now</th><th>After</th><th>Card</th></tr>${e.diffs
        .map(
          (d) =>
            `<tr><td>${esc(d.path)}</td><td>${esc(fmt(d.before))}</td><td class="hi">${esc(fmt(d.after))}</td><td>${CARD_FIELDS.includes(d.path) ? 'yes' : 'not yet'}</td></tr>`,
        )
        .join('')}${confirmations(e)
        .map(
          (c) =>
            `<tr><td>${esc(c.path)}</td><td>${esc(fmt(c.value))}</td><td class="ok">same value, now sourced (${esc(c.src)})</td><td>no change</td></tr>`,
        )
        .join('')}</table>`;
  return `<section><h2>${esc(e.commonName)} <em>${esc(e.scientificName)}</em>${e.isNew ? ' <span class="new">NEW</span>' : ''}</h2>
  <div class="row"><div class="col"><h3>Now</h3>${before ? img(before) : '<p class="none">not in the pack yet</p>'}</div>
  <div class="col"><h3>After apply</h3>${img(after)}</div><div class="col diff">${table}</div></div></section>`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const date = process.argv.slice(2).find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a)) ?? detroitDate();
  const out = str(args.out) ?? join(REPO_ROOT, 'tools', 'data', '.review', date);
  mkdirSync(out, { recursive: true });
  const cacheDir =
    process.env.FSTG_DATA_CACHE ?? join(process.env.HOME ?? '.', '.cache', 'fstg-data');
  const pack = await buildReviewPack({
    date,
    pack: str(args.pack),
    cacheDir,
    reviewer: resolveReviewer('vivi-auto'),
  });
  const sheets: string[] = [];
  if (args['no-shots'] !== true && pack.entries.length) {
    const { server, url } = await startVite();
    // Playwright's bundled Chromium if installed, else the system Chrome (no download).
    const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }));
    try {
      const page = await browser.newPage({ viewport: { width: 900, height: 2400 } });
      // Skip the first-run welcome dialog (apps/web Welcome.tsx WELCOME_KEY); it blocks the start buttons.
      await page.addInitScript(() => localStorage.setItem('fstg.welcomed', '1'));
      await page.goto(url);
      // Select by accessible label, not class: the start screen moved the demo into a link row.
      await page
        .getByRole('button', { name: /demo yard/i })
        .first()
        .click(); // demo yard -> editor
      await page.waitForFunction(() => {
        const a = (window as unknown as { __fstgApp?: { getState: () => { screen: string } } })
          .__fstgApp;
        return a?.getState().screen === 'editor';
      });
      const rows: string[] = [];
      for (const e of pack.entries) {
        const b = e.before ? await cardShot(page, e.before, null) : null;
        const a = await cardShot(page, e.after, b?.texts ?? null);
        rows.push(rowHtml(e, b?.png ?? null, a.png));
      }
      const sheetPage = await browser.newPage({ viewport: { width: 1800, height: 1000 } });
      for (let i = 0; i < rows.length; i += PER_SHEET) {
        const n = i / PER_SHEET + 1;
        const html = `<!doctype html><meta charset="utf-8"><style>
          body{font:14px system-ui,sans-serif;margin:16px;background:#f4f1ea;color:#222}
          h1{font-size:20px} section{background:#fff;margin:0 0 18px;padding:10px 14px;border-radius:8px}
          h2{font-size:17px;margin:4px 0 8px} h3{font-size:13px;color:#666;margin:0 0 4px}
          .row{display:flex;gap:14px;align-items:flex-start} .col{flex:0 0 auto}
          .col img{width:440px;border:1px solid #ccc;border-radius:6px}
          .diff{flex:1 1 auto} table{border-collapse:collapse;width:100%}
          td,th{border:1px solid #ddd;padding:4px 6px;text-align:left;vertical-align:top}
          .hi{background:#fff2a8;font-weight:600} .ok{background:#dff0ff} .new{background:#c9f0c9;padding:2px 6px;border-radius:4px}
          .none{width:440px;color:#888}</style>
          <h1>Review pack ${date} (${pack.pack}), sheet ${n} of ${Math.ceil(rows.length / PER_SHEET)}: now vs after apply</h1>
          ${rows.slice(i, i + PER_SHEET).join('\n')}`;
        await sheetPage.setContent(html, { waitUntil: 'load' });
        const file = join(out, `contact-sheet-${n}.png`);
        await sheetPage.screenshot({ path: file, fullPage: true });
        sheets.push(file);
      }
    } finally {
      await browser.close();
      await server.close();
    }
  }
  const summary = join(out, 'summary.md');
  writeFileSync(
    summary,
    await formatMd(
      reviewMarkdown(
        pack,
        sheets.map((s) => s.slice(REPO_ROOT.length + 1)),
      ),
    ),
  );
  console.log(
    `review pack ${date}: ${pack.counts.changedSpecies} changed, ${pack.counts.newSpecies} new, ${pack.counts.leaves} values, ${pack.counts.skipped} will not apply`,
  );
  console.log(`summary: ${summary}`);
  for (const s of sheets) console.log(`sheet: ${s}`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
  process.exit(1);
});
