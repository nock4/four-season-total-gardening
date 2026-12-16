/**
 * Minimal YAML subset parser for tools/data/rights.yaml.
 *
 * Supports: comments, nested block maps, block sequences (of scalars or maps),
 * single-line flow sequences `[a, b]`, and plain / single- / double-quoted scalars.
 * Anything else throws, so a malformed allowlist fails closed.
 */
export type YamlValue = string | number | boolean | null | YamlValue[] | { [k: string]: YamlValue };

interface Line {
  indent: number;
  text: string;
  no: number;
}

function stripComment(raw: string): string {
  let inS = false;
  let inD = false;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c === "'" && !inD) inS = !inS;
    else if (c === '"' && !inS) inD = !inD;
    else if (c === '#' && !inS && !inD && (i === 0 || /\s/.test(raw[i - 1] ?? ''))) {
      return raw.slice(0, i);
    }
  }
  return raw;
}

export function parseScalar(s: string): YamlValue {
  const t = s.trim();
  if (t === '' || t === '~' || t === 'null') return null;
  if (t.startsWith('[')) {
    if (!t.endsWith(']')) throw new Error(`unterminated flow sequence: ${t}`);
    const inner = t.slice(1, -1).trim();
    if (inner === '') return [];
    return splitFlow(inner).map((x) => parseScalar(x));
  }
  if (t.startsWith("'")) {
    if (!t.endsWith("'") || t.length < 2) throw new Error(`bad quoted scalar: ${t}`);
    return t.slice(1, -1).replace(/''/g, "'");
  }
  if (t.startsWith('"')) {
    if (!t.endsWith('"') || t.length < 2) throw new Error(`bad quoted scalar: ${t}`);
    return JSON.parse(t) as string;
  }
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  return t;
}

function splitFlow(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inS = false;
  let inD = false;
  for (const c of s) {
    if (c === "'" && !inD) inS = !inS;
    if (c === '"' && !inS) inD = !inD;
    if (c === ',' && !inS && !inD) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  if (cur.trim() !== '') out.push(cur);
  return out;
}

function keyValue(text: string): [string, string] | null {
  const m = /^([A-Za-z0-9_.-]+):(?:\s+(.*))?$/.exec(text);
  if (!m || m[1] === undefined) return null;
  return [m[1], m[2] ?? ''];
}

export function parseYaml(src: string): YamlValue {
  const lines: Line[] = [];
  src.split(/\r?\n/).forEach((raw, i) => {
    if (raw.includes('\t')) throw new Error(`tab at line ${i + 1}`);
    const noComment = stripComment(raw).replace(/\s+$/, '');
    if (noComment.trim() === '') return;
    const indent = noComment.length - noComment.trimStart().length;
    lines.push({ indent, text: noComment.trimStart(), no: i + 1 });
  });
  let pos = 0;

  function parseBlock(indent: number): YamlValue {
    const first = lines[pos];
    if (!first || first.indent < indent) return null;
    if (first.text.startsWith('- ') || first.text === '-') return parseSeq(first.indent);
    return parseMap(first.indent);
  }

  function parseMap(indent: number): { [k: string]: YamlValue } {
    const obj: { [k: string]: YamlValue } = {};
    while (pos < lines.length) {
      const ln = lines[pos]!;
      if (ln.indent < indent) break;
      if (ln.indent > indent) throw new Error(`unexpected indent at line ${ln.no}`);
      const kv = keyValue(ln.text);
      if (!kv) throw new Error(`expected key at line ${ln.no}: ${ln.text}`);
      const [k, v] = kv;
      if (k in obj) throw new Error(`duplicate key ${k} at line ${ln.no}`);
      pos++;
      if (v.trim() === '') {
        const next = lines[pos];
        if (next && next.indent > indent) obj[k] = parseBlock(next.indent);
        else if (next && next.indent === indent && next.text.startsWith('- ')) {
          obj[k] = parseSeq(indent);
        } else obj[k] = null;
      } else obj[k] = parseScalar(v);
    }
    return obj;
  }

  function parseSeq(indent: number): YamlValue[] {
    const arr: YamlValue[] = [];
    while (pos < lines.length) {
      const ln = lines[pos]!;
      if (ln.indent !== indent || !(ln.text.startsWith('- ') || ln.text === '-')) break;
      const rest = ln.text === '-' ? '' : ln.text.slice(2);
      const kv = keyValue(rest);
      if (kv && !rest.startsWith('[') && !rest.startsWith('"') && !rest.startsWith("'")) {
        // Map item: re-home the first key as a line at indent + 2.
        lines[pos] = { indent: indent + 2, text: rest, no: ln.no };
        arr.push(parseMap(indent + 2));
      } else {
        pos++;
        arr.push(parseScalar(rest));
      }
    }
    return arr;
  }

  const result = parseBlock(0);
  if (pos !== lines.length) throw new Error(`trailing content at line ${lines[pos]?.no}`);
  return result;
}
