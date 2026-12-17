declare module 'threejs-tree-gen' {
  // The package ships plain JS; only the entry points used by @fstg/render3d are typed.
  export const assetCatalog: ReadonlyArray<{ name: string; kind: string; tags: string[] }>;
  export function createTree(input: {
    species: string;
    seed?: number;
    height?: number;
    phenology?: { day: number };
  }): unknown;
  export function phenologyId(name: string): number | undefined;
}
