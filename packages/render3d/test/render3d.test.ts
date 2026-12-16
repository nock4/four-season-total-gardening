import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { Project } from '@fstg/schemas';
import { objects, species } from '@fstg/region-us-mi-se';
import { FALLBACK_PRESET, buildYard, presetFor, samplePositions } from '../src/index';
import { treegenPlant, treegenPresetNames } from '../src/treegen';
import demo from '../../../apps/web/src/demo-yard.json';

describe('TreeGen adapter', () => {
  const names = treegenPresetNames();

  it('every region species maps to a preset in the pinned TreeGen catalog', () => {
    const missing = species
      .map((s) => [s.id, presetFor(s).preset])
      .filter(([, p]) => !names.has(p!));
    expect(missing).toEqual([]);
  });

  it('fallback presets exist', () => {
    for (const p of Object.values(FALLBACK_PRESET)) expect(names.has(p), p).toBe(true);
  });

  it('proxies are labelled', () => {
    const proxies = species.filter((s) => presetFor(s).proxy);
    expect(proxies.length).toBeGreaterThan(0);
    for (const s of proxies) expect(presetFor(s).note.length, s.id).toBeGreaterThan(0);
  });

  it('TreeGen builds a plant mesh in Node', () => {
    const o = treegenPlant('Prairie Dropseed', 1);
    const box = new THREE.Box3().setFromObject(o);
    expect(box.max.y - box.min.y).toBeGreaterThan(0);
  });
});

describe('scene builder', () => {
  it('samples positions deterministically inside a polygon', () => {
    const sq: [number, number][] = [
      [0, 0],
      [4, 0],
      [4, 2],
      [0, 2],
    ];
    const a = samplePositions(sq, 0.5, 100, 7);
    expect(a).toEqual(samplePositions(sq, 0.5, 100, 7));
    expect(a.length).toBe(32);
    expect(samplePositions(sq, 0.5, 10, 7)).toHaveLength(10);
  });

  it('builds the demo yard with a house, plants and objects', () => {
    const stub = () => new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    const { group, stats } = buildYard(demo as unknown as Project, species, objects, {
      createPlant: stub,
    });
    expect(group.getObjectByName('house')).toBeDefined();
    expect(stats.plantsDrawn).toBeGreaterThan(100);
    expect(stats.prototypes).toBeGreaterThan(5);
    const objectsDrawn: string[] = [];
    group.traverse((o) => {
      if (o.userData.objectId) objectsDrawn.push(o.userData.objectId as string);
    });
    expect(objectsDrawn.sort()).toEqual(['bench-1', 'birdbath-1']);
  });
});
