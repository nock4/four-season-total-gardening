declare module 'weedsjs/geometry' {
  import type { BufferGeometry } from 'three';
  export const plantCatalog: Readonly<Record<string, unknown>>;
  export function createStandGeometry(
    species: string,
    options?: Record<string, unknown>,
  ): BufferGeometry;
  export function createPlantGeometry(
    species: string,
    options?: Record<string, unknown>,
  ): BufferGeometry;
}
