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
  allStyles,
  ctx,
  getState,
  objectTypes,
  run,
  setState,
  toast,
  useStore,
} from './store';
import { copyText } from './download';
import type { Project } from '@fstg/schemas';
import { locate } from '../core/edit';
import { objectTypeById, speciesById, type AiPreview } from './store';

const fmtMoney = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

export const AI_DATA: AiData = { species: allSpecies, objectTypes, styles: allStyles, ctx };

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
  const [copied, setCopied] = useState(false);
  const [byo, setByo] = useState(loadByo);
  const [busy, setBusy] = useState(false);
  const briefRef = useRef<HTMLTextAreaElement>(null);
  const brief = useMemo(
    () => buildBrief(ask, s.project, s.report, AI_DATA),
    [ask, s.project, s.report],
  );
  const preview = st.aiPreview;

  const check = (text = reply) => {
    const r = parseReply(text, s.project, AI_DATA);
    setParsed(r);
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
    ? `Your last answer had problems:\n- ${parsed.errors.join('\n- ')}\nPlease answer the original question again with just one complete JSON object, using only the listed ids.`
    : '';

  return (
    <section class="ask-ai" aria-label="Ask an AI">
      <h2>Ask an AI</h2>
      <p class="muted small">
        Optional. Works with free or paid ChatGPT, Claude or Gemini. You copy a question, paste it
        into your chat, and paste the answer back here. This app sends nothing anywhere; you see
        every change before it happens.
      </p>

      <h3>1. Say what you want</h3>
      <div class="ai-templates" role="group" aria-label="Common asks">
        {ASK_TEMPLATES.map((t) => (
          <button key={t.id} class="chip" onClick={() => setAsk(t.ask)}>
            {t.label}
          </button>
        ))}
      </div>
      <label class="ai-field">
        <span>Your request</span>
        <textarea
          rows={3}
          value={ask}
          placeholder="For example: more flowers in September, and a bench by the back bed"
          onInput={(e) => setAsk((e.target as HTMLTextAreaElement).value)}
        />
      </label>
      <button
        class="primary"
        disabled={!ask.trim()}
        onClick={async () => {
          const ok = await copyText(brief, briefRef.current);
          setCopied(true);
          toast(
            ok
              ? 'Question copied. Paste it into your AI chat.'
              : 'Select the question below and copy it.',
          );
        }}
      >
        Copy the question
      </button>
      <details class="ai-brief">
        <summary>See exactly what gets copied</summary>
        <textarea ref={briefRef} readOnly rows={8} value={brief} data-testid="ai-brief" />
        <p class="muted small">
          It describes your beds, plants and sizes in metres. It has no address, name or photos.
        </p>
      </details>

      <h3>2. Paste it into your chat</h3>
      <ol class="ai-steps small">
        <li>
          Start a new chat at{' '}
          <a href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer">
            ChatGPT
          </a>
          ,{' '}
          <a href="https://claude.ai/" target="_blank" rel="noopener noreferrer">
            Claude
          </a>{' '}
          or{' '}
          <a href="https://gemini.google.com/" target="_blank" rel="noopener noreferrer">
            Gemini
          </a>
          .
        </li>
        <li>Paste the question and send it.</li>
        <li>Copy the whole answer (all of it is fine; we find the part we need).</li>
      </ol>
      {copied && <p class="ok small">Copied. Now paste the AI’s answer below.</p>}

      <h3>3. Paste the AI reply</h3>
      <label class="ai-field">
        <span class="sr-only">AI reply</span>
        <textarea
          rows={5}
          value={reply}
          aria-label="Paste the AI reply"
          placeholder='Paste the answer here. It should contain {"commands": [...]}'
          onInput={(e) => {
            setReply((e.target as HTMLTextAreaElement).value);
            setParsed(null);
          }}
        />
      </label>
      <button class="primary" disabled={!reply.trim()} onClick={() => check()}>
        Check the changes
      </button>

      {parsed && !parsed.ok && (
        <div class="ai-errors" role="alert">
          <strong>That reply can’t be used yet.</strong>
          <ul>
            {parsed.errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
          <button
            class="ghost"
            onClick={() =>
              void copyText(fixMessage).then(() => toast('Copied. Paste it into the same chat.'))
            }
          >
            Copy a fix-it message for the AI
          </button>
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
              const text = await askWithKey(byo, brief);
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

/** "Adds: a bed, Culver's root drift, bench. Removes: ..." in plain words. */
function whatChanged(p: AiPreview, before: Project): string {
  const label = (proj: Project, id: string): string => {
    const loc = locate(proj, id);
    if (!loc || loc.where !== 'planting') return id;
    const it = loc.item as { speciesId?: string; typeId?: string; label?: string };
    const sp = it.speciesId ? speciesById.get(it.speciesId)?.commonName : null;
    switch (loc.collection) {
      case 'objects':
        return (objectTypeById.get(it.typeId ?? '')?.name ?? 'thing').toLowerCase();
      case 'planting.beds':
        return it.label ? `bed “${it.label}”` : 'a bed';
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
  const parts: string[] = [];
  const list = (ids: string[], proj: Project) =>
    ids
      .slice(0, 6)
      .map((id) => label(proj, id))
      .join(', ') + (ids.length > 6 ? ` and ${ids.length - 6} more` : '');
  if (p.diff.added.length) parts.push(`Adds ${list(p.diff.added, p.project)}.`);
  if (p.diff.removed.length) parts.push(`Removes ${list(p.diff.removed, before)}.`);
  if (p.diff.changed.length) parts.push(`Changes ${list(p.diff.changed, p.project)}.`);
  return parts.join(' ');
}

function sign(n: number): string {
  return n > 0 ? `+${n}` : String(n);
}

/** What the pasted reply would change, with Apply / Reject. */
export function PreviewSummary({ compact = false }: { compact?: boolean }) {
  const st = useStore();
  const p = st.aiPreview;
  if (!p) return null;
  const d = p.diff;
  const nothing = !d.added.length && !d.removed.length && !d.changed.length;
  return (
    <div
      class={`ai-preview${compact ? ' compact' : ''}`}
      role="region"
      aria-label="AI changes preview"
    >
      <strong>{nothing ? 'No changes suggested' : 'Preview of the AI’s changes'}</strong>
      {p.note && <p class="ai-note">“{p.note}”</p>}
      {p.stale && (
        <p class="warn small">
          This answer was written for an earlier version of your plan. Check it carefully.
        </p>
      )}
      {!nothing && <p class="ai-what small">{whatChanged(p, st.session!.project)}</p>}
      {compact && d.newWarnings.length > 0 && (
        <p class="warn small">
          {d.newWarnings.length} new thing{d.newWarnings.length === 1 ? '' : 's'} to check (see
          Details).
        </p>
      )}
      {!nothing && (
        <p class="ai-counts" data-testid="ai-counts">
          <span class="diff-add">{d.added.length} added</span> ·{' '}
          <span class="diff-del">{d.removed.length} removed</span> ·{' '}
          <span class="diff-chg">{d.changed.length} changed</span>
        </p>
      )}
      {!compact && (
        <>
          <p class="small">
            Plants: {d.plants[0]} → <strong>{d.plants[1]}</strong> (
            {sign(d.plants[1] - d.plants[0])}). Cost: {fmtMoney(d.cost[0][0])}–
            {fmtMoney(d.cost[0][1])} →{' '}
            <strong>
              {fmtMoney(d.cost[1][0])}–{fmtMoney(d.cost[1][1])}
            </strong>
          </p>
          {d.species.length > 0 && (
            <ul class="ai-species small">
              {d.species.slice(0, 10).map((x) => (
                <li key={x.id}>
                  {x.name}: {x.before} → {x.after}
                </li>
              ))}
            </ul>
          )}
          {d.newWarnings.length > 0 && (
            <div class="small">
              <strong>New things to check:</strong>
              <ul>
                {d.newWarnings.slice(0, 6).map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}
          {d.clearedWarnings.length > 0 && (
            <p class="small ok">Clears {d.clearedWarnings.length} earlier warning(s).</p>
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
    </div>
  );
}
