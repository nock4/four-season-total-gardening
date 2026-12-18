import { FormatRegistry, type TSchema } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { Command, ValidationReport } from './command';
import { ObjectType, RegionPack, RegionRule, Starter, Style } from './pack';
import { Project } from './project';
import { Species } from './species';
import { PhotoCredits } from './photos';

export * from './common';
export * from './project';
export * from './species';
export * from './pack';
export * from './photos';
export * from './userPlant';
export * from './command';
export * from './units';
export { renderSchema } from './emit';

// TypeBox only checks formats it has been told about.
if (!FormatRegistry.Has('date'))
  FormatRegistry.Set('date', (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v)));
if (!FormatRegistry.Has('date-time'))
  FormatRegistry.Set(
    'date-time',
    (v) =>
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(v) &&
      !isNaN(Date.parse(v)),
  );
if (!FormatRegistry.Has('uri'))
  FormatRegistry.Set('uri', (v) => {
    try {
      return Boolean(new URL(v).protocol);
    } catch {
      return false;
    }
  });

export const PACKAGE = '@fstg/schemas';
export const SCHEMA_VERSION = 1 as const;

/** Every published schema, keyed by its file stem in `packages/schemas/json/`. */
export const SCHEMAS: Record<string, TSchema> = {
  project: Project,
  command: Command,
  'validation-report': ValidationReport,
  species: Species,
  style: Style,
  starter: Starter,
  'object-type': ObjectType,
  'region-pack': RegionPack,
  'region-rule': RegionRule,
  'photo-credits': PhotoCredits,
};

export interface SchemaError {
  path: string;
  message: string;
}

/** Validate a value; returns [] when valid. Unknown fields are errors (closed objects). */
export function check(schema: TSchema, value: unknown): SchemaError[] {
  if (Value.Check(schema, value)) return [];
  return [...Value.Errors(schema, value)].slice(0, 20).map((e) => ({
    path: e.path || '/',
    message: e.message,
  }));
}

export function assertValid<T>(schema: TSchema, value: unknown, what = 'value'): T {
  const errs = check(schema, value);
  if (errs.length) {
    throw new Error(
      `${what} is not valid:\n` + errs.map((e) => `  ${e.path}: ${e.message}`).join('\n'),
    );
  }
  return value as T;
}
