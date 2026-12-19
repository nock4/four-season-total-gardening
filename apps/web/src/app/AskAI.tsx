/**
 * "Ask an AI": copy a bounded question into any chat AI, paste the reply back, check it,
 * preview the changes on the plan, then apply them as one undoable step (or reject).
 * The app makes no network calls here unless the gardener turns on the expert
 * "use my own API key" option and presses its button.
 */
import { useMemo, useRef, useState } from 'preact/hooks';
import {
  ASK_TEMPLATES,
  BYO_DEFAULT,
  askWithKey,
  buildBrief,
  diffPlans,
  parseReply,
  previewCommands,
  type AiData,
  type ParsedReply,
} from '../core/ai';
import {
  allSpecies,
  allStarters,
  allStyles,
  ctx,
  getState,
  objectTypes,
  run,
  setState,
  toast,
  useStore,
} from './store';
import { Setup } from './Setup';
import { copyText } from './download';
import type { Project } from '@fstg/schemas';
import { locate } from '../core/edit';
import { objectTypeById, speciesById, type AiPreview } from './store';

import { fmtArea, localizeMessage } from '../core/units';

const fmtMoney = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

export const AI_DATA: AiData = {
  species: allSpecies,
  objectTypes,
  styles: allStyles,
  starters: allStarters,
  ctx,
};

/** Plain links to the chat apps (new tab; no integration). */
export const AI_LINKS: [string, string][] = [
  ['ChatGPT', 'https://chatgpt.com/'],
  ['Claude', 'https://claude.ai/'],
  ['Gemini', 'https://gemini.google.com/'],
];

const BYO_KEY = 'fstg.byo';
function loadByo(): { baseUrl: string; model: string; key: string; remember: boolean } {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(BYO_KEY) ?? 'null') as {
      baseUrl: string;
      model: string;
      key: string;
    } | null;
    if (v) return { ...v, remember: true };
  } catch {
    /* ignore */
  }
  return { ...BYO_DEFAULT, key: '', remember: false };
}

export function AskAI() {
  const st = useStore();
  const s = st.session!;
  const [ask, setAsk] = useState('');
  const [reply, setReply] = useState('');
  const [parsed, setParsed] = useState<ParsedReply | null>(null);
  const [copied, setCopied] = useState<'no' | 'yes' | 'select'>('no');
  const step3Ref = useRef<HTMLDivElement>(null);
  const [fixCopied, setFixCopied] = useState(false);
  const [byo, setByo] = useState(loadByo);
  const [busy, setBusy] = useState(false);
  const briefRef = useRef<HTMLTextAreaElement>(null);
  const [short, setShort] = useState(false);
  const brief = useMemo(
    () => buildBrief(ask, s.project, s.report, AI_DATA, short),
    [ask, s.project, s.report, short],
  );
  const preview = st.aiPreview;

  const check = (text = reply) => {
    const r = parseReply(text, s.project, AI_DATA);
    setParsed(r);
    setFixCopied(false);
    setState({ toast: null }); // no stale toasts over the preview
    if (!r.ok) return setState({ aiPreview: null });
    const after = previewCommands(s.project, r.commands, ctx);
    if (!after) return setState({ aiPreview: null });
    setState({
      aiPreview: {
        project: after.project,
        report: after.report,
        commands: r.commands,
        note: r.note,
        diff: diffPlans(s, after, allSpecies),
        fixes: r.fixes,
        stale: r.stale,
      },
    });
    // bring the preview (and its Apply / Reject) into view
    requestAnimationFrame(() =>
      document.querySelector('.ask-ai .ai-preview')?.scrollIntoView({ block: 'nearest' }),
    );
  };

  const fixMessage = parsed?.errors.length
    ? `Your last answer had problems:\n- ${parsed.errors.join('\n- ')}\nPlease answer my original request again with just one complete JSON object, using only the listed ids.`
    : '';

  const copy = async () => {
    setState({ toast: null });
    const ok = await copyText(brief, briefRef.current);
    setCopied(ok ? 'yes' : 'select');
    if (!ok && briefRef.current) {
      const d = briefRef.current.closest('details');
      if (d) d.open = true;
      briefRef.current.select();
    }
    // the paste box (step 3) comes into view right after copying
    requestAnimationFrame(() => step3Ref.current?.scrollIntoView({ block: 'nearest' }));
  };

  return (
    <section class="ask-ai" aria-label="Ask an AI">
      <h2>Ask an AI</h2>
      <p class="muted small">
        Optional. Free ChatGPT, Claude or Gemini all work. This app sends nothing anywhere; you see
        every change before it happens.
      </p>
      <ol class="ai-guide" aria-label="How it works">
        <li>
          <b>1</b> Copy your request
        </li>
        <li>
          <b>2</b> Paste it into ChatGPT, Claude or Gemini
        </li>
        <li>
          <b>3</b> Paste the reply here
        </li>
      </ol>

      <Setup />
      <label class="ai-field" for="ai-ask">
        <span>What would you like?</span>
      </label>
      <div class="ai-templates" role="group" aria-label="Common requests">
        {ASK_TEMPLATES.map((t) => (
          <button
            key={t.id}
            class="chip"
            aria-pressed={ask === t.ask}
            onClick={() => {
              setAsk(t.ask);
              setCopied('no');
            }}
          >
            {t.label}
          </button>
        ))}
      </div>
      <textarea
        id="ai-ask"
        class="ai-ask"
        rows={3}
        value={ask}
        aria-label="Your request"
        placeholder="For example: more flowers in September, and a bench by the back bed"
        onInput={(e) => {
          setAsk((e.target as HTMLTextAreaElement).value);
          setCopied('no');
        }}
      />

      <label class="ai-short small">
        <input
          type="checkbox"
          checked={short}
          onChange={(e) => {
            setShort(e.currentTarget.checked);
            setCopied('no');
          }}
        />{' '}
        My AI is already set up
      </label>
      <div class="ai-step">
        <span class="ai-num" aria-hidden="true">
          1
        </span>
        <div>
          <div class="ai-row">
            <button class="primary" disabled={!ask.trim()} onClick={() => void copy()}>
              Copy my request
            </button>
            {copied === 'yes' && (
              <span class="ai-copied" role="status">
                ✓ Copied
              </span>
            )}
            {copied === 'select' && (
              <span class="warn small" role="status">
                Select the text below and copy it.
              </span>
            )}
          </div>
          <details class="ai-brief">
            <summary>See exactly what gets copied</summary>
            <textarea ref={briefRef} readOnly rows={8} value={brief} data-testid="ai-brief" />
            <p class="muted small">
              Your words and plan sizes in metres. Leave names and addresses out of your request.
            </p>
          </details>
        </div>
      </div>

      <div class="ai-step">
        <span class="ai-num" aria-hidden="true">
          2
        </span>
        <div>
          <p class="small ai-step-t">
            {short
              ? 'Paste the short request into the Project, GPT or Gem you set up.'
              : 'Paste it into a new chat and send it. Then come back here; your plan is saved.'}
          </p>
          <div class="ai-open">
            {AI_LINKS.map(([name, href]) => (
              <a key={name} class="btn" href={href} target="_blank" rel="noopener noreferrer">
                Open {name} <span aria-hidden="true">↗</span>
                <span class="sr-only"> (opens in a new tab)</span>
              </a>
            ))}
          </div>
        </div>
      </div>

      <div class="ai-step" ref={step3Ref}>
        <span class="ai-num" aria-hidden="true">
          3
        </span>
        <div>
          <label class="small ai-step-t" for="ai-reply">
            Copy the AI’s whole reply and paste it here.
          </label>
          <p class="muted small ai-tip">Tip: most chat apps have a copy button under each reply.</p>
          <textarea
            id="ai-reply"
            class="ai-reply"
            rows={4}
            value={reply}
            aria-label="Paste the AI reply"
            placeholder="Paste the whole reply here; we find the part we need."
            onInput={(e) => {
              setReply((e.target as HTMLTextAreaElement).value);
              setParsed(null);
            }}
          />
          <button class="primary" disabled={!reply.trim()} onClick={() => check()}>
            Check the changes
          </button>
        </div>
      </div>

      {parsed && !parsed.ok && (
        <div class="ai-errors" role="alert">
          <strong>That reply can’t be used yet.</strong>
          <ul>
            {parsed.errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
          {parsed.unknownPlants.length > 0 && (
            <p class="ai-row" data-testid="ai-unknown-plants">
              Not in the plant list: add it?{' '}
              {parsed.unknownPlants.map((n) => (
                <button
                  key={n}
                  class="ghost small"
                  onClick={() => setState({ plantForm: { name: n } })}
                >
                  Add “{n}”…
                </button>
              ))}
            </p>
          )}
          <div class="ai-row">
            <button class="ghost" onClick={() => void copyText(fixMessage).then(setFixCopied)}>
              Copy a fix-it message for the AI
            </button>
            {fixCopied && (
              <span class="ai-copied" role="status">
                ✓ Copied. Paste it into the same chat.
              </span>
            )}
          </div>
        </div>
      )}

      {preview && <PreviewSummary />}

      <details class="ai-byo">
        <summary>Expert: use my own API key</summary>
        <p class="warn small">
          Only for people who have an API key and know what it costs. The key stays in this browser
          and is sent only to the address below when you press the button. Anyone using this device
          could use it. Leave this off if unsure; copy and paste works without it.
        </p>
        <label>
          Service address (OpenAI-compatible)
          <input
            value={byo.baseUrl}
            onInput={(e) => setByo({ ...byo, baseUrl: (e.target as HTMLInputElement).value })}
          />
        </label>
        <label>
          Model
          <input
            value={byo.model}
            onInput={(e) => setByo({ ...byo, model: (e.target as HTMLInputElement).value })}
          />
        </label>
        <label>
          API key
          <input
            type="password"
            autocomplete="off"
            value={byo.key}
            onInput={(e) => setByo({ ...byo, key: (e.target as HTMLInputElement).value })}
          />
        </label>
        <label class="check">
          <input
            type="checkbox"
            checked={byo.remember}
            onChange={(e) => setByo({ ...byo, remember: (e.target as HTMLInputElement).checked })}
          />
          Remember on this device
        </label>
        <button
          disabled={!byo.key || !ask.trim() || busy || !/^https:\/\//.test(byo.baseUrl)}
          onClick={async () => {
            if (byo.remember)
              localStorage.setItem(
                BYO_KEY,
                JSON.stringify({ baseUrl: byo.baseUrl, model: byo.model, key: byo.key }),
              );
            else localStorage.removeItem(BYO_KEY);
            setBusy(true);
            try {
              const text = await askWithKey(byo, buildBrief(ask, s.project, s.report, AI_DATA));
              setReply(text);
              check(text);
            } catch (e) {
              toast(`Couldn't ask: ${(e as Error).message}`, 'error');
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Asking…' : 'Ask with my key'}
        </button>
      </details>
    </section>
  );
}

type Kind = 'add' | 'del' | 'chg';

/** Every change in plain words, with its colour (no "and N more": nothing is hidden). */
export function changeList(p: AiPreview, before: Project): { kind: Kind; text: string }[] {
  const label = (proj: Project, id: string): string => {
    const loc = locate(proj, id);
    if (!loc) return id;
    if (loc.where !== 'planting') return 'part of the site';
    const it = loc.item as { speciesId?: string; typeId?: string; label?: string };
    const sp = it.speciesId ? (speciesById.get(it.speciesId)?.commonName ?? it.speciesId) : null;
    switch (loc.collection) {
      case 'objects':
        return objectTypeById.get(it.typeId ?? '')?.name ?? 'thing';
      case 'planting.beds':
        return it.label ? `Bed “${it.label}”` : 'Bed';
      case 'planting.drifts':
        return `${sp} drift`;
      case 'planting.matrix':
        return `${sp} matrix (even fill)`;
      case 'planting.scatter':
        return `${sp} scattered`;
      default:
        return sp ?? id;
    }
  };
  return [
    ...p.diff.added.map((id) => ({ kind: 'add' as const, text: label(p.project, id) })),
    ...p.diff.removed.map((id) => ({ kind: 'del' as const, text: label(before, id) })),
    ...p.diff.changed.map((id) => ({ kind: 'chg' as const, text: label(p.project, id) })),
  ];
}

const KIND_WORD: Record<Kind, string> = { add: 'Added', del: 'Removed', chg: 'Changed' };

function sign(n: number, f: (x: number) => string = String): string {
  return n > 0 ? `+${f(n)}` : n < 0 ? `−${f(-n)}` : '—';
}

function costDelta(c: [[number, number], [number, number]]): string {
  const lo = Math.round(c[1][0] - c[0][0]);
  const hi = Math.round(c[1][1] - c[0][1]);
  if (!lo && !hi) return '—';
  if (lo === hi) return sign(lo, fmtMoney);
  return `${sign(lo, fmtMoney)} to ${sign(hi, fmtMoney)}`;
}

/** Before -> after rows for the totals that matter. */
function DeltaTable({ p }: { p: AiPreview }) {
  const u = useStore().units;
  const d = p.diff;
  const money = (c: [number, number]) =>
    Math.round(c[0]) === Math.round(c[1]) ? fmtMoney(c[0]) : `${fmtMoney(c[0])}–${fmtMoney(c[1])}`;
  const rows: [string, string, string, string][] = [
    ['Plants', String(d.plants[0]), String(d.plants[1]), sign(d.plants[1] - d.plants[0])],
    ['Cost', money(d.cost[0]), money(d.cost[1]), costDelta(d.cost)],
    [
      'Planted area',
      fmtArea(d.area[0], u),
      fmtArea(d.area[1], u),
      Math.abs(d.area[1] - d.area[0]) < 0.05
        ? '—'
        : sign(d.area[1] - d.area[0], (x) => fmtArea(x, u)),
    ],
    [
      'Lawn',
      fmtArea(d.lawn[0], u),
      fmtArea(d.lawn[1], u),
      Math.abs(d.lawn[1] - d.lawn[0]) < 0.05
        ? '—'
        : sign(d.lawn[1] - d.lawn[0], (x) => fmtArea(x, u)),
    ],
    ['Things to check', String(d.checks[0]), String(d.checks[1]), sign(d.checks[1] - d.checks[0])],
  ];
  return (
    <table class="ai-delta small" data-testid="ai-delta">
      <thead>
        <tr>
          <th scope="col">
            <span class="sr-only">Total</span>
          </th>
          <th scope="col">Now</th>
          <th scope="col">After</th>
          <th scope="col" class="ai-dd">
            Change
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([k, a, b, c]) => (
          <tr key={k}>
            <th scope="row">{k}</th>
            <td>{a}</td>
            <td>
              <strong>{b}</strong>
            </td>
            <td
              class={`ai-dd${k === 'Things to check' && d.checks[1] > d.checks[0] ? ' warn' : ''}`}
            >
              {c}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** What the pasted reply would change, with Apply / Reject. */
export function PreviewSummary({ compact = false }: { compact?: boolean }) {
  const st = useStore();
  const p = st.aiPreview;
  if (!p) return null;
  const d = p.diff;
  const nothing = !d.added.length && !d.removed.length && !d.changed.length;
  const changes = changeList(p, st.session!.project);
  return (
    <div
      class={`ai-preview${compact ? ' compact' : ''}`}
      role="region"
      aria-label="AI changes preview"
    >
      <strong>{nothing ? 'No changes suggested' : 'Preview of the AI’s changes'}</strong>
      {p.note && !compact && <p class="ai-note">“{p.note}”</p>}
      {p.stale && (
        <p class="warn small">
          This answer was written for an earlier version of your plan. Check it carefully.
        </p>
      )}
      {!nothing && (
        <p class="ai-counts small" data-testid="ai-counts">
          <span class="diff-add">{d.added.length} added</span> ·{' '}
          <span class="diff-del">{d.removed.length} removed</span> ·{' '}
          <span class="diff-chg">{d.changed.length} changed</span>
        </p>
      )}
      {!nothing && (
        <p class="ai-legend small" data-testid="ai-legend">
          On the plan:{' '}
          <span class="nw">
            <span class="lg lg-add" /> green = added
          </span>{' '}
          <span class="nw">
            <span class="lg lg-del" /> red = removed
          </span>{' '}
          <span class="nw">
            <span class="lg lg-chg" /> amber = changed
          </span>
        </p>
      )}
      {!nothing && (
        <div class="ai-changes small" data-testid="ai-changes">
          {(['add', 'del', 'chg'] as const).map((k) => {
            const items = changes.filter((c) => c.kind === k);
            if (!items.length) return null;
            return (
              <p key={k}>
                <span class={`diff-${k}`}>{KIND_WORD[k]}:</span>{' '}
                {items.map((c, i) => (
                  <span key={i} data-change={k}>
                    {c.text}
                    {i < items.length - 1 ? ', ' : ''}
                  </span>
                ))}
              </p>
            );
          })}
        </div>
      )}
      <DeltaTable p={p} />
      <div class="ai-actions">
        <button
          class="primary"
          disabled={nothing}
          onClick={() => {
            const cur = getState().aiPreview;
            if (!cur) return;
            if (run(cur.commands, `AI: ${cur.note || 'changes'}`.slice(0, 80)))
              toast('Applied. Undo puts it back in one step.');
          }}
        >
          Apply changes
        </button>
        <button
          onClick={() => {
            setState({ aiPreview: null });
            toast('Kept your plan as it was.');
          }}
        >
          Reject
        </button>
        {compact && (
          <button class="ghost" onClick={() => setState({ panel: 'ai', sheetOpen: true })}>
            Details
          </button>
        )}
      </div>
      {!compact && (
        <>
          {d.species.length > 0 && (
            <details class="small">
              <summary>Plant counts by species ({d.species.length})</summary>
              <ul class="ai-species">
                {d.species.map((x) => (
                  <li key={x.id}>
                    {x.name}: {x.before} → {x.after}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {d.newWarnings.length > 0 && (
            <div class="small">
              <strong>New things to check:</strong>
              <ul>
                {d.newWarnings.map((w, i) => (
                  <li key={i}>{localizeMessage(w, st.units)}</li>
                ))}
              </ul>
            </div>
          )}
          {d.clearedWarnings.length > 0 && (
            <p class="small ok">
              Clears {d.clearedWarnings.length} earlier thing
              {d.clearedWarnings.length === 1 ? '' : 's'} to check.
            </p>
          )}
          {p.fixes.length > 0 && (
            <details class="small">
              <summary>How we read the reply ({p.fixes.length})</summary>
              <ul>
                {p.fixes.map((f, i) => (
                  <li key={i}>{f}</li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </div>
  );
}
