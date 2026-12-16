/**
 * Warm the snapshot cache for the stable archives (WCVP, USDA list, NWPL).
 * Polite: conditional GET, one request per host, cached copies reused.
 */
import { PoliteClient } from '../http';
import { fetchWcvp } from '../sources/wcvp';
import { fetchNwpl } from '../sources/nwpl';
import { USDA_LIST_URL } from '../sources/usda';

const client = new PoliteClient();
const jobs: [string, () => Promise<{ snap: { bytes: number; sha256: string; status: string } }>][] =
  [
    ['wcvp', () => fetchWcvp(client)],
    [
      'usda-list',
      () => client.get(USDA_LIST_URL, 'usda-plantlst.txt', { maxAgeMs: 7 * 86_400_000 }),
    ],
    ['nwpl', () => fetchNwpl(client)],
  ];
for (const [name, job] of jobs) {
  try {
    const { snap } = await job();
    console.log(`${name}: ${snap.status} ${snap.bytes} bytes sha256=${snap.sha256.slice(0, 12)}`);
  } catch (err) {
    console.log(`${name}: FAILED ${String(err)}`);
  }
}
