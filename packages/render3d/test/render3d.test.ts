import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { Project } from '@fstg/schemas';
import { objects, species } from '@fstg/region-us-mi-se';
import {
  FALLBACK_PRESET,
  QUALITY,
  autoQuality,
  buildHouse,
  buildYard,
  nearestEdge,
  pickInfoOf,
  plantHeight,
  presetFor,
  samplePositions,
  seasonLook,
  type PickInfo,
} from '../src/index';
import { CARPET_MAX } from '../src/procedural';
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

describe('3D layer (pass 1C)', () => {
  const stub: Parameters<typeof buildYard>[3]['createPlant'] = () =>
    new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
  const project = demo as unknown as Project;
  const build = (o: Partial<Parameters<typeof buildYard>[3]> = {}) =>
    buildYard(project, species, objects, { createPlant: stub, ...o });

  it('instances herbaceous plants and wraps woody plants in LODs', () => {
    const { group, stats } = build();
    const inst: THREE.InstancedMesh[] = [];
    group.traverse((o) => {
      if ((o as THREE.InstancedMesh).isInstancedMesh && /^plant:/.test(o.name))
        inst.push(o as THREE.InstancedMesh);
    });
    expect(inst.length).toBe(stats.instancedMeshes);
    expect(inst.length).toBeGreaterThan(3);
    expect(inst.reduce((n, m) => n + m.count, 0)).toBeGreaterThan(50);
    for (const m of inst) expect((m.userData.picks as PickInfo[]).length).toBe(m.count);
    expect(stats.woodyLods).toBeGreaterThan(0);
    const lods: THREE.LOD[] = [];
    group.traverse((o) => (o as THREE.LOD).isLOD && lods.push(o as THREE.LOD));
    expect(lods.every((l) => l.levels.length === 2)).toBe(true);
  });

  it('every plant and object is pickable back to a project item', () => {
    const { group } = build();
    const ids = new Set<string>();
    group.traverse((o) => {
      const im = o as THREE.InstancedMesh;
      if (im.isInstancedMesh) for (const p of im.userData.picks as PickInfo[]) ids.add(p.itemId);
      else if (o.userData.pick) ids.add((o.userData.pick as PickInfo).itemId);
    });
    for (const d of project.planting.drifts) expect(ids.has(d.id), d.id).toBe(true);
    for (const o of project.objects) expect(ids.has(o.id), o.id).toBe(true);
    expect(ids.has('house')).toBe(true);
  });

  it('raycast through an instanced plant resolves to its drift and species', () => {
    const { group } = build();
    group.updateMatrixWorld(true);
    const d = project.planting.drifts[0]!;
    const [x0, z0, x1, z1] = [
      Math.min(...d.polygon.map((p) => p[0])),
      Math.min(...d.polygon.map((p) => p[1])),
      Math.max(...d.polygon.map((p) => p[0])),
      Math.max(...d.polygon.map((p) => p[1])),
    ];
    const ray = new THREE.Raycaster();
    let found: PickInfo | null = null;
    for (let i = 0; i < 40 && !found; i++) {
      const x = x0 + ((i % 7) + 0.5) * ((x1 - x0) / 7);
      const z = z0 + (Math.floor(i / 7) + 0.5) * ((z1 - z0) / 6);
      ray.set(new THREE.Vector3(x, 30, z), new THREE.Vector3(0, -1, 0));
      const hit = ray.intersectObject(group, true).find((h) => pickInfoOf(h)?.kind === 'plant');
      if (hit) found = pickInfoOf(hit);
    }
    expect(found).not.toBeNull();
    expect(found!.speciesId).toBeDefined();
  });

  it('house massing has walls, a roof and a door', () => {
    const house = buildHouse(project.site.house!);
    expect(house.getObjectByName('house-walls')).toBeDefined();
    expect(house.getObjectByName('house-roof')).toBeDefined();
    expect(house.children.some((c) => c.name.startsWith('door:'))).toBe(
      project.site.house!.doors.length > 0,
    );
    expect(house.children.some((c) => c.name.startsWith('window:'))).toBe(true);
  });

  it('age changes plant heights; season changes the look', () => {
    const s = species.find((x) => x.form.kind === 'flower' && x.size.heightYr3 > 0.5)!;
    expect(plantHeight(s, 'year1')).toBeLessThan(plantHeight(s, 'year3'));
    expect(plantHeight(s, 'year3')).toBeLessThanOrEqual(plantHeight(s, 'mature'));
    const tree = species.find((x) => x.form.kind === 'tree')!;
    expect(plantHeight(tree, 'year1')).toBeLessThan(plantHeight(tree, 'mature') / 3);
    expect(seasonLook(s, 'summer').mix).toBe(0);
    expect(seasonLook(s, 'winter').tint).toBe(s.appearance.winterColour);
    const winterTris = build({ season: 'winter' }).stats;
    const y1 = build({ age: 'year1' }).group;
    const box = (g: THREE.Object3D) => new THREE.Box3().setFromObject(g).max.y;
    expect(box(y1)).toBeLessThan(box(build({ age: 'mature' }).group) + 1e-6);
    expect(winterTris.plantsDrawn).toBeGreaterThan(0);
  });

  it('quality presets thin plants on low', () => {
    const low = build({ quality: QUALITY.low }).stats.plantsDrawn;
    const high = build({ quality: QUALITY.high }).stats.plantsDrawn;
    expect(low).toBeLessThan(high);
    expect(autoQuality({ width: 390, height: 844, touch: true })).toBe('low');
    expect(autoQuality({ width: 1440, height: 900, touch: false, cores: 10 })).toBe('high');
  });

  it('vines climb a nearby fence through the extras hook, else fall back', () => {
    const vine = species.find((x) => x.form.kind === 'vine')!;
    const p = structuredClone(project);
    p.objects.push({ id: 'fence-t', typeId: 'fence', at: [5, 2], rotation: 0 });
    p.planting.plants.push({ id: 'vine-t', speciesId: vine.id, at: [5, 2.3] });
    const calls: string[] = [];
    const { stats } = buildYard(p, species, objects, {
      createPlant: stub,
      extras: {
        vine: (a) => {
          calls.push(`${a.id}:${a.support.width}`);
          return new THREE.Group();
        },
      },
    });
    expect(calls).toEqual(['vine-t:3']);
    expect(stats.extras).toContain('vine:vine-t');
    const none = buildYard(p, species, objects, {
      createPlant: stub,
      extras: { vine: () => null },
    });
    expect(none.stats.extras).toEqual([]);
  });

  it('vines climb a fence or a house wall with the built-in model, else sprawl', () => {
    const vine = species.find((x) => x.form.kind === 'vine')!;
    const p = structuredClone(project);
    p.objects.push({ id: 'fence-t', typeId: 'fence', at: [5, 2], rotation: 0 });
    p.planting.plants.push({ id: 'vine-t', speciesId: vine.id, at: [5, 2.3] });
    const fp = p.site.house!.footprint;
    const e = nearestEdge(fp, [fp[0]![0] + 0.5, fp[0]![1] + 0.5]);
    const wallAt: [number, number] = [
      e.a[0] + e.dir[0] * (e.len / 2) + e.normal[0] * 0.4,
      e.a[1] + e.dir[1] * (e.len / 2) + e.normal[1] * 0.4,
    ];
    p.planting.plants.push({ id: 'vine-w', speciesId: vine.id, at: wallAt });
    p.planting.plants.push({ id: 'vine-s', speciesId: vine.id, at: [-50, -50] });
    const { group, stats } = buildYard(p, species, objects, { createPlant: stub });
    expect(stats.vines).toBe(3);
    const vines: THREE.Object3D[] = [];
    group.traverse((o) => /^vine(-sprawl)?:/.test(o.name) && vines.push(o));
    expect(vines.map((v) => v.name.split(':')[0]).sort()).toEqual(['vine', 'vine', 'vine-sprawl']);
    // the fence vine stands up against the fence: leaves within 0.4 m of its face, up to ~fence height
    group.updateMatrixWorld(true);
    const fenceVine = vines.find(
      (v) => v.name.startsWith('vine:') && Math.abs(v.position.z - 2) < 0.5,
    )!;
    const box = new THREE.Box3().setFromObject(fenceVine);
    expect(box.max.y).toBeGreaterThan(0.9);
    // leaves hug both faces of the fence (it reads as growing on it, not in front of it)
    expect(box.max.z - box.min.z).toBeLessThan(0.5);
    expect(box.min.z).toBeLessThan(2 - 0.02);
    expect(box.min.z).toBeGreaterThan(2 - 0.3);
    expect(box.max.z).toBeLessThan(2 + 0.3);
    // the wall vine sits outside the house on the planting side
    const wall = vines.find((v) => v !== fenceVine && v.name.startsWith('vine:'))!;
    const wb = new THREE.Box3().setFromObject(wall);
    expect(wb.max.y).toBeGreaterThan(1.5);
    // every vine part is pickable back to its plant
    for (const v of vines) expect((v.userData.pick as PickInfo).kind).toBe('plant');
    // no columnar far-LOD placeholder for vines any more
    const lods: string[] = [];
    group.traverse((o) => (o as THREE.LOD).isLOD && lods.push(o.name));
    expect(lods.filter((n) => n === `plant:${vine.id}`)).toEqual([]);
  });

  it('grass and sedge matrix fills draw as a closed carpet at species height', () => {
    const sedge = species.find((x) => x.form.kind === 'sedge')!;
    const p = structuredClone(project);
    p.planting.matrix = [
      {
        id: 'mx-t',
        speciesId: sedge.id,
        polygon: [
          [0, 0],
          [6, 0],
          [6, 4],
          [0, 4],
        ],
      },
    ];
    const { group, stats } = buildYard(p, species, objects, {
      createPlant: stub,
      quality: QUALITY.low,
    });
    expect(stats.carpets).toBe(1);
    const carpet = group.getObjectByName(`carpet:${sedge.id}`) as THREE.InstancedMesh;
    expect(carpet.count).toBeGreaterThan(24 / (sedge.size.spacing * sedge.size.spacing) / 2);
    expect(carpet.count).toBeLessThanOrEqual(CARPET_MAX.low);
    const box = new THREE.Box3().setFromObject(carpet);
    const h = plantHeight(sedge, 'year3');
    expect(box.max.y).toBeGreaterThan(h * 0.8);
    expect(box.max.y).toBeLessThan(h * 1.25);
    expect((carpet.userData.picks as PickInfo[])[0]!.itemId).toBe('mx-t');
  });

  it('nearestEdge gives an outward normal', () => {
    const sq: [number, number][] = [
      [0, 0],
      [4, 0],
      [4, 2],
      [0, 2],
    ];
    const e = nearestEdge(sq, [2, 2.1]);
    expect(e.normal[1]).toBeCloseTo(1);
  });
});

describe('WeedsJS adapter (trial)', () => {
  it('maps grasses/sedges, bee balms/Rudbeckias and the creeper; builds static meshes', async () => {
    const { weedsExtras, weedsModelFor } = await import('../src/weeds');
    const by = (id: string) => species.find((s) => s.id === id)!;
    expect(weedsModelFor(by('fox-sedge'), 'matrix')).toBe('sedge');
    expect(weedsModelFor(by('little-bluestem'), 'matrix')).toBe('meadow');
    expect(weedsModelFor(by('wild-bergamot'), 'drift')).toBe('brownKnapweed');
    expect(weedsModelFor(by('virginia-creeper'), 'vine')).toBe('virginiaCreeper');
    expect(weedsModelFor(by('butterfly-milkweed'), 'drift')).toBeNull();
    const x = weedsExtras();
    const m = x.matrix!({
      id: 'm',
      polygon: [
        [0, 0],
        [3, 0],
        [3, 2],
        [0, 2],
      ],
      species: by('fox-sedge'),
      height: 0.6,
      season: 'summer',
      seed: 1,
      quality: QUALITY.low,
    }) as THREE.Mesh;
    expect(m.isMesh).toBe(true);
    expect(m.geometry.index!.count).toBeGreaterThan(0);
    const v = x.vine!({
      id: 'v',
      species: by('virginia-creeper'),
      height: 2,
      season: 'fall',
      seed: 3,
      support: { at: [5, 2], rotation: 0, width: 3, height: 1.2, depth: 0.1 },
      at: [5, 2.3],
    })!;
    const box = new THREE.Box3().setFromObject(v);
    expect(box.max.y).toBeGreaterThan(0.8);
  }, 30000);
});
