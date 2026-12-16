/**
 * The only module that imports TreeGen. Pinned: threejs-tree-gen 2.17.2 release tarball
 * (integrity in pnpm-lock.yaml) with three@0.187.0. MIT, SamG-Coder and contributors.
 */
import type * as THREE from 'three';
import { assetCatalog, createTree } from 'threejs-tree-gen';
import type { PlantFactory } from './scene';

export const TREEGEN_VERSION = '2.17.2';

export const treegenPresetNames = (): Set<string> =>
  new Set((assetCatalog as ReadonlyArray<{ name: string }>).map((a) => a.name));

export const treegenPlant: PlantFactory = (preset, seed) =>
  createTree({ species: preset, seed }) as unknown as THREE.Object3D;
