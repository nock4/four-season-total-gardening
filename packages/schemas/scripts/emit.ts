// Writes packages/schemas/json/*.schema.json from the TypeBox source of truth.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCHEMAS } from '../src/index';
import { renderSchema } from '../src/emit';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'json');
mkdirSync(out, { recursive: true });
for (const [name, schema] of Object.entries(SCHEMAS)) {
  writeFileSync(join(out, `${name}.schema.json`), renderSchema(schema));
}
console.log(`wrote ${Object.keys(SCHEMAS).length} schemas to ${out}`);
