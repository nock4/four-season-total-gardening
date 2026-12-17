import { describe, expect, it } from 'vitest';
import { SourceStopped, USER_AGENT } from '../src/http';
import { readXlsx } from '../src/xlsx';
import { listZip, readZipFile } from '../src/zip';
import { parseDelimited, parseRecords } from '../src/csv';
import { makeZip, mockFetch, testClient } from './helpers';

describe('PoliteClient', () => {
  it('sends the repo User-Agent and spaces requests to one host by 2 s', async () => {
    const m = mockFetch({ 'https://a.test/': { body: 'ok' } });
    const { client, sleeps } = testClient(m.impl);
    await client.get('https://a.test/1', 'k1');
    await client.get('https://a.test/2', 'k2');
    await client.get('https://a.test/3', 'k3');
    const ua = (m.calls[0]!.init!.headers as Record<string, string>)['User-Agent'];
    expect(ua).toBe(USER_AGENT);
    expect(ua).toContain('github.com/nock4/four-seasons-total-gardening');
    expect(sleeps).toEqual([2000, 2000]);
  });

  it('stops a host after 100 requests per run', async () => {
    const m = mockFetch({ 'https://a.test/': { body: 'ok' } });
    const { client } = testClient(m.impl);
    for (let i = 0; i < 100; i++) await client.get(`https://a.test/${i}`, `k${i}`);
    await expect(client.get('https://a.test/x', 'kx')).rejects.toThrow(/budget/);
    expect(m.calls.length).toBe(100);
  });

  it('writes a checksum snapshot and revalidates with a conditional GET', async () => {
    const m = mockFetch({
      'https://a.test/f': [
        { body: 'v1', headers: { etag: '"e1"', 'last-modified': 'Thu, 04 Jun 2026 14:30:32 GMT' } },
        { status: 304 },
      ],
    });
    const { client } = testClient(m.impl);
    const first = await client.get('https://a.test/f', 'file');
    expect(first.snap.sha256).toMatch(/^[0-9a-f]{64}$/);
    const second = await client.get('https://a.test/f', 'file');
    expect(second.snap.status).toBe('not-modified');
    expect(second.body.toString()).toBe('v1');
    const h = m.calls[1]!.init!.headers as Record<string, string>;
    expect(h['If-None-Match']).toBe('"e1"');
  });

  it('reuses a fresh snapshot without any request when maxAge allows', async () => {
    const m = mockFetch({ 'https://a.test/f': { body: 'v1' } });
    const { client } = testClient(m.impl);
    await client.get('https://a.test/f', 'file');
    await client.get('https://a.test/f', 'file', { maxAgeMs: 60_000 });
    expect(m.calls.length).toBe(1);
  });

  it('stops the source on 401/403 and does not retry', async () => {
    const m = mockFetch({ 'https://a.test/': { status: 401 } });
    const { client } = testClient(m.impl);
    await expect(client.get('https://a.test/x', 'x')).rejects.toBeInstanceOf(SourceStopped);
    await expect(client.get('https://a.test/y', 'y')).rejects.toThrow(/401/);
    expect(m.calls.length).toBe(1);
  });

  it('retries 429/5xx at most twice, honouring Retry-After', async () => {
    const m = mockFetch({ 'https://a.test/': { status: 429, headers: { 'retry-after': '7' } } });
    const { client, sleeps } = testClient(m.impl);
    await expect(client.get('https://a.test/x', 'x')).rejects.toThrow(/deferred/);
    expect(m.calls.length).toBe(3);
    expect(sleeps.filter((s) => s === 7000).length).toBe(2);
  });
});

describe('archive readers', () => {
  it('reads deflated zip entries', () => {
    const z = makeZip({ 'a.txt': 'hello', 'dir/b.csv': 'x|y\n1|2\n' });
    expect(listZip(z).map((e) => e.name)).toEqual(['a.txt', 'dir/b.csv']);
    expect(readZipFile(z, 'b.csv').toString()).toBe('x|y\n1|2\n');
  });

  it('reads xlsx shared and inline strings by column', () => {
    const z = makeZip({
      'xl/sharedStrings.xml':
        '<sst><si><t>Scientific Name</t></si><si><t>Aronia melanocarpa</t></si><si><r><t>FA</t></r><r><t>C</t></r></si></sst>',
      'xl/worksheets/sheet1.xml':
        '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2" t="s"><v>2</v></c><c r="C2" t="inlineStr"><is><t>Q &amp; A</t></is></c><c r="D2"><v>4.5</v></c></row></sheetData></worksheet>',
    });
    const rows = readXlsx(z);
    expect(rows[1]!.cells).toEqual({ A: 'Aronia melanocarpa', B: 'FAC', C: 'Q & A', D: '4.5' });
  });

  it('parses quoted delimited text', () => {
    expect(parseDelimited('a|"b|c"|"d""e"\n1|2|3\n', '|')).toEqual([
      ['a', 'b|c', 'd"e'],
      ['1', '2', '3'],
    ]);
    expect(parseRecords('h1,h2\r\nx,y\r\n')).toEqual([{ h1: 'x', h2: 'y' }]);
  });
});
