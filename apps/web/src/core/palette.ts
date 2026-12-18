/**
 * Quick actions (Cmd+K): matching a typed query against the action list. DOM-free so it
 * can be unit-tested; the palette itself (app/Palette.tsx) builds the actions from the
 * existing command paths in actions.ts, so nothing here edits a project.
 */

export interface PaletteItem {
  id: string;
  /** What the row says, e.g. "Swap to Fox sedge". */
  title: string;
  /** Grouping shown at the right: Tool, View, Select, Add, Swap, Plant, Help. */
  group: string;
  /** Other words that should find it ("zoom", "frame" for Fit garden). */
  keywords?: string[];
  /** Shortcut shown in the row. */
  key?: string;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .trim();

/**
 * How well `query` matches an item (higher is better; 0 = no match). Every query word must
 * be found: a whole-word or word-start match in the title scores most, then keywords, then
 * letters in order inside a title word ("fxsdg" still finds Fox sedge).
 */
export function scoreItem(query: string, it: PaletteItem): number {
  const q = norm(query);
  if (!q) return 1;
  const title = norm(it.title);
  const tWords = title.split(' ');
  const kWords = (it.keywords ?? []).flatMap((k) => norm(k).split(' '));
  let score = 0;
  for (const w of q.split(/\s+/)) {
    let best = 0;
    for (const t of tWords) {
      if (t === w) best = Math.max(best, 10);
      else if (t.startsWith(w)) best = Math.max(best, 7 + w.length / t.length);
    }
    if (!best && title.includes(w)) best = 4;
    for (const k of kWords) if (k.startsWith(w)) best = Math.max(best, 5);
    // letters in order, starting at the start of a title word ("fxsdg" finds Fox sedge)
    if (!best && w.length > 2)
      for (let i = 0; i < tWords.length && !best; i++)
        if (tWords[i]![0] === w[0] && subsequence(w, tWords.slice(i).join(''))) best = 1.5;
    if (!best) return 0;
    score += best;
  }
  // shorter titles first among equals; title starts with the query gets a nudge
  return score + (title.startsWith(q) ? 3 : 0) - title.length / 200;
}

/** Letters of `w` in order in `s`, within a span no longer than twice the query. */
function subsequence(w: string, s: string): boolean {
  let i = 0;
  for (let j = 0; j < s.length; j++)
    if (s[j] === w[i] && ++i === w.length) return j + 1 <= 2 * w.length;
  return false;
}

/** Items matching the query, best first (stable for ties); all items when the query is empty. */
export function matchItems<T extends PaletteItem>(
  query: string,
  items: readonly T[],
  limit = 50,
): T[] {
  if (!norm(query)) return items.slice(0, limit);
  return items
    .map((it, i) => ({ it, i, s: scoreItem(query, it) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.it);
}

/**
 * The parts of `title` the query matched, as [start, end) ranges (merged, in order), so the
 * row can bold them: each query word at the start of a title word first, else anywhere.
 */
export function matchRanges(query: string, title: string): [number, number][] {
  const lower = title.toLowerCase();
  const out: [number, number][] = [];
  for (const w of query.toLowerCase().split(/\s+/).filter(Boolean)) {
    const re = new RegExp(`(^|[^a-z0-9])(${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`);
    const m = re.exec(lower);
    let at = m ? m.index + m[1]!.length : -1;
    if (at < 0) at = lower.indexOf(w);
    if (at >= 0) out.push([at, at + w.length]);
  }
  out.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const r of out) {
    const last = merged.at(-1);
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([...r]);
  }
  return merged;
}

/**
 * The title of a "swap" row, naming what it replaces: "Swap Wild bergamot → Butterfly
 * milkweed". A mixed selection says how many plantings it swaps.
 */
export function swapTitle(from: readonly string[], to: string): string {
  const names = [...new Set(from)];
  const src = names.length === 1 ? names[0]! : `${from.length} plantings`;
  return `Swap ${src} → ${to}`;
}
