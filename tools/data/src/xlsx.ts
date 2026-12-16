import { listZip, readZipEntry } from './zip';

/**
 * Deterministic XLSX table read: first worksheet, shared strings and inline
 * strings, returned as rows of cell text keyed by column letter.
 */
export type XlsxRow = { rowNumber: number; cells: Record<string, string> };

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');
}

function textOf(xml: string): string {
  let out = '';
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) out += m[1] ?? '';
  return decodeXml(out);
}

export function readXlsx(buf: Buffer, sheetIndex = 1): XlsxRow[] {
  const entries = listZip(buf);
  const ss = entries.find((e) => e.name === 'xl/sharedStrings.xml');
  const shared: string[] = [];
  if (ss) {
    const xml = readZipEntry(buf, ss).toString('utf8');
    const re = /<si>([\s\S]*?)<\/si>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(xml))) shared.push(textOf(m[1] ?? ''));
  }
  const sheet = entries.find((e) => e.name === `xl/worksheets/sheet${sheetIndex}.xml`);
  if (!sheet) throw new Error(`xlsx: sheet${sheetIndex} not found`);
  const xml = readZipEntry(buf, sheet).toString('utf8');
  const rows: XlsxRow[] = [];
  const rowRe = /<row\b[^>]*\br="(\d+)"[^>]*>([\s\S]*?)<\/row>/g;
  let rm: RegExpExecArray | null;
  while ((rm = rowRe.exec(xml))) {
    const cells: Record<string, string> = {};
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm: RegExpExecArray | null;
    while ((cm = cellRe.exec(rm[2] ?? ''))) {
      const attrs = cm[1] ?? '';
      const ref = /\br="([A-Z]+)\d+"/.exec(attrs)?.[1];
      if (!ref) continue;
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1];
      const inner = cm[2] ?? '';
      let v: string;
      if (type === 's') v = shared[Number(/<v>([\s\S]*?)<\/v>/.exec(inner)?.[1])] ?? '';
      else if (type === 'inlineStr') v = textOf(inner);
      else v = decodeXml(/<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? '');
      cells[ref] = v.trim();
    }
    rows.push({ rowNumber: Number(rm[1]), cells });
  }
  return rows;
}
