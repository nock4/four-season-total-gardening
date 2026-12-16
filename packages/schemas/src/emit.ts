import type { TSchema } from '@sinclair/typebox';

/** Stable JSON Schema text (TypeBox symbols dropped, draft 2020-12 header). */
export function renderSchema(schema: TSchema): string {
  const plain = JSON.parse(JSON.stringify(schema)) as Record<string, unknown>;
  return (
    JSON.stringify({ $schema: 'https://json-schema.org/draft/2020-12/schema', ...plain }, null, 2) +
    '\n'
  );
}
