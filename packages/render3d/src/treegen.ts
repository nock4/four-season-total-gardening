/**
 * The only module that imports TreeGen. Pinned: threejs-tree-gen 2.17.2 release tarball
 * (integrity in pnpm-lock.yaml) with three@0.187.0. MIT, SamG-Coder and contributors.
 */
import type * as THREE from 'three';
import { assetCatalog, createTree, phenologyId } from 'threejs-tree-gen';
import type { PlantFactory } from './scene';

export const TREEGEN_VERSION = '2.17.2';

export const treegenPresetNames = (): Set<string> =>
  new Set((assetCatalog as ReadonlyArray<{ name: string }>).map((a) => a.name));

/** True when TreeGen's Michigan phenology calendar covers this preset. */
export const treegenHasPhenology = (preset: string): boolean => phenologyId(preset) !== undefined;

/**
 * Herbaceous plants stay on TreeGen's cheap cards (a few triangles each, ideal for
 * instancing); woody plants get TreeGen's own seasonal state (leaf-out, autumn colour,
 * bare winter branches) when its Michigan calendar covers them.
 */
export const treegenPlant: PlantFactory = (preset, seed, opts) => {
  const seasonal = !!opts?.day && !!opts.woody && treegenHasPhenology(preset);
  const o = createTree({
    species: preset,
    seed,
    ...(seasonal ? { phenology: { day: opts!.day! } } : {}),
  }) as unknown as THREE.Object3D;
  o.userData.seasonal = seasonal;
  return o;
};
