/**
 * Build a three.js scene graph from an FSTG project. Plan x -> X, plan y -> Z, Y up.
 * Plants are drawn from one prototype per species (TreeGen by default) and cloned, so
 * geometry and materials are shared. Dense fills are thinned for speed (see `maxPerItem`).
 */
import * as THREE from 'three';
import type { ObjectType, Project, Species, Vec2 } from '@fstg/schemas';
import { bbox, contains, createRng, hashString, shapeOf } from '@fstg/engine';
import { presetFor } from './presets';

export type PlantFactory = (preset: string, seed: number) => THREE.Object3D;

export interface BuildOptions {
  createPlant: PlantFactory;
  /** Max plants drawn per drift / scatter (counts are unaffected). */
  maxPerItem?: number;
  /** Max plants drawn per matrix fill. */
  maxPerMatrix?: number;
  houseHeight?: number;
  /** Rough triangle budget for all plants (phones need far less than desktops). */
  triangleBudget?: number;
}

export interface BuildStats {
  plantsDrawn: number;
  /** Plants skipped to stay inside the triangle budget (counts are unaffected). */
  plantsThinned: number;
  triangles: number;
  prototypes: number;
  proxies: string[];
}

/** Triangles drawn by an object tree, counting instanced copies. */
export function countTriangles(o: THREE.Object3D): number {
  let n = 0;
  o.traverse((m) => {
    const g = (m as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (!g) return;
    const tri = (g.index ? g.index.count : (g.attributes.position?.count ?? 0)) / 3;
    const im = m as THREE.InstancedMesh;
    n += im.isInstancedMesh ? tri * im.count : tri;
  });
  return n;
}

const mat = (color: string, roughness = 0.95) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness: 0, side: THREE.DoubleSide });

function flatShape(poly: Vec2[], y: number, material: THREE.Material): THREE.Mesh {
  const shape = new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, z)));
  const geo = new THREE.ShapeGeometry(shape);
  // ShapeGeometry lies in XY; rotate so plan y becomes +Z
  geo.rotateX(Math.PI / 2);
  const m = new THREE.Mesh(geo, material);
  m.position.y = y;
  m.receiveShadow = true;
  return m;
}

function prism(poly: Vec2[], height: number, material: THREE.Material): THREE.Mesh {
  const shape = new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, z)));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
  geo.rotateX(Math.PI / 2);
  geo.translate(0, height, 0);
  const m = new THREE.Mesh(geo, material);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function strip(line: Vec2[], width: number, y: number, material: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  for (let i = 0; i + 1 < line.length; i++) {
    const [x0, z0] = line[i]!;
    const [x1, z1] = line[i + 1]!;
    const len = Math.hypot(x1 - x0, z1 - z0);
    const m = new THREE.Mesh(new THREE.BoxGeometry(len, 0.03, width), material);
    m.position.set((x0 + x1) / 2, y, (z0 + z1) / 2);
    m.rotation.y = -Math.atan2(z1 - z0, x1 - x0);
    m.receiveShadow = true;
    g.add(m);
  }
  return g;
}

/** Deterministic jittered-grid positions inside a polygon, thinned to at most `max`. */
export function samplePositions(poly: Vec2[], spacing: number, max: number, seed: number): Vec2[] {
  const shape = shapeOf(poly);
  const [x0, y0, x1, y1] = bbox(poly);
  const rng = createRng(seed);
  const pts: Vec2[] = [];
  for (let y = y0 + spacing / 2; y < y1; y += spacing)
    for (let x = x0 + spacing / 2; x < x1; x += spacing) {
      const q: Vec2 = [x + rng.range(-0.3, 0.3) * spacing, y + rng.range(-0.3, 0.3) * spacing];
      if (contains(shape, q)) pts.push(q);
    }
  if (pts.length <= max) return pts;
  const step = pts.length / max;
  return Array.from({ length: max }, (_, i) => pts[Math.floor(i * step)]!);
}

export function buildYard(
  project: Project,
  species: Species[],
  objectTypes: ObjectType[],
  opts: BuildOptions,
): { group: THREE.Group; stats: BuildStats } {
  const byId = new Map(species.map((s) => [s.id, s]));
  const group = new THREE.Group();
  group.name = 'yard';
  const site = project.site;
  const maxPerItem = opts.maxPerItem ?? 30;
  const maxPerMatrix = opts.maxPerMatrix ?? 120;

  group.add(flatShape(site.lot, 0, mat('#7da85a')));
  if (site.rightOfWay) group.add(flatShape(site.rightOfWay, 0.005, mat('#8fb06a')));
  for (const h of site.hardscape)
    group.add(flatShape(h.polygon, 0.02, mat(h.kind === 'drive' ? '#9a9a96' : '#c8c2b4')));
  for (const l of project.planting.lawn) group.add(flatShape(l.polygon, 0.01, mat('#6f9e4c')));
  for (const b of project.planting.beds) group.add(flatShape(b.polygon, 0.015, mat('#6b4f3a')));
  for (const r of project.planting.rainGardens)
    group.add(flatShape(r.polygon, 0.016, mat('#4f5f6b')));
  for (const p of project.planting.paths) group.add(strip(p.line, p.width, 0.025, mat('#b7ad98')));
  if (site.house) {
    const house = prism(
      site.house.footprint,
      site.house.height ?? opts.houseHeight ?? 6,
      mat('#d9d4cb', 0.8),
    );
    house.name = 'house';
    group.add(house);
  }

  // one prototype per species, scaled to the species height and cloned per plant
  const protos = new Map<string, THREE.Object3D>();
  const protoTris = new Map<string, number>();
  const usedTris = new Map<string, number>();
  const nSpecies = Math.max(
    1,
    new Set(
      [
        ...project.planting.drifts,
        ...project.planting.matrix,
        ...project.planting.scatter,
        ...project.planting.plants,
        ...project.planting.woody,
      ].map((x) => x.speciesId),
    ).size + site.existingTrees.length,
  );
  const perSpecies = (opts.triangleBudget ?? 3_000_000) / nSpecies;
  let thinned = 0;
  let triangles = 0;
  const proxies = new Set<string>();
  const proto = (speciesId: string, height: number): THREE.Object3D | null => {
    const s = byId.get(speciesId);
    if (!s) return null;
    const key = `${speciesId}@${height.toFixed(2)}`;
    let o = protos.get(key);
    if (!o) {
      const choice = presetFor(s);
      if (choice.proxy) proxies.add(s.id);
      const made = opts.createPlant(choice.preset, hashString(s.id) % 1000);
      // Re-parent into a plain Group: TreeGen's Group subclass regenerates a default tree
      // when cloned (Object3D.clone calls its constructor), which is slow and wrong.
      const raw = new THREE.Group();
      made.updateMatrix();
      raw.applyMatrix4(made.matrix);
      for (const child of [...made.children]) raw.add(child);
      if ((made as THREE.Mesh).isMesh) raw.add(made);
      const box = new THREE.Box3().setFromObject(raw);
      const h = Math.max(0.01, box.max.y - box.min.y);
      const wrap = new THREE.Group();
      raw.scale.multiplyScalar(height / h);
      raw.position.y -= box.min.y * (height / h);
      wrap.add(raw);
      wrap.name = `plant:${s.id}`;
      o = wrap;
      protos.set(key, o);
      protoTris.set(key, countTriangles(wrap));
    }
    return o;
  };
  let drawn = 0;
  const plantAt = (speciesId: string, at: Vec2, height: number, seed: number) => {
    const p = proto(speciesId, height);
    if (!p) return;
    const key = `${speciesId}@${height.toFixed(2)}`;
    const tri = protoTris.get(key) ?? 0;
    const used = usedTris.get(speciesId) ?? 0;
    if (used > 0 && used + tri > perSpecies) {
      thinned++;
      return;
    }
    usedTris.set(speciesId, used + tri);
    triangles += tri;
    const c = p.clone();
    c.position.set(at[0], 0, at[1]);
    c.rotation.y = (seed % 628) / 100;
    const rng = createRng(seed);
    c.scale.multiplyScalar(0.85 + rng.next() * 0.3);
    c.userData = { speciesId };
    group.add(c);
    drawn++;
  };
  const sp = (id: string) => byId.get(id);

  for (const d of project.planting.drifts) {
    const s = sp(d.speciesId);
    if (!s) continue;
    const pts = samplePositions(
      d.polygon,
      s.size.spacing,
      Math.min(d.count, maxPerItem),
      hashString(d.id),
    );
    pts.forEach((q, i) => plantAt(s.id, q, s.size.heightYr3, hashString(d.id) + i));
  }
  for (const m of project.planting.matrix) {
    const s = sp(m.speciesId);
    if (!s) continue;
    const spacing = m.density ? 1 / Math.sqrt(m.density) : s.size.spacing;
    const pts = samplePositions(m.polygon, spacing, maxPerMatrix, hashString(m.id));
    const taken = project.planting.drifts.map((d) => shapeOf(d.polygon));
    pts
      .filter((q) => !taken.some((t) => contains(t, q)))
      .forEach((q, i) => plantAt(s.id, q, s.size.heightYr3, hashString(m.id) + i));
  }
  for (const sc of project.planting.scatter) {
    const s = sp(sc.speciesId);
    if (!s) continue;
    sc.points
      .slice(0, maxPerItem)
      .forEach((q, i) => plantAt(s.id, q, s.size.heightYr3, hashString(sc.id) + i));
  }
  for (const pl of project.planting.plants) {
    const s = sp(pl.speciesId);
    if (s) plantAt(s.id, pl.at, s.size.heightYr3, hashString(pl.id));
  }
  for (const w of project.planting.woody) {
    const s = sp(w.speciesId);
    if (s) plantAt(s.id, w.at, s.size.heightYr3, hashString(w.id));
  }
  for (const t of site.existingTrees) {
    if (t.remove || !t.speciesId) continue;
    const s = sp(t.speciesId);
    if (s)
      plantAt(
        s.id,
        t.at,
        t.height ?? Math.min(s.size.height, t.crownDiameter * 1.3),
        hashString(t.id),
      );
  }

  const types = new Map(objectTypes.map((o) => [o.id, o]));
  for (const o of project.objects) {
    const t = types.get(o.typeId);
    if (!t) continue;
    const { width, depth, height } = t.footprint;
    const geo =
      t.render.primitive === 'cylinder'
        ? new THREE.CylinderGeometry(width / 2, width / 2, height, 24)
        : t.render.primitive === 'sphere'
          ? new THREE.SphereGeometry(width / 2, 16, 12)
          : new THREE.BoxGeometry(width, height, depth);
    const m = new THREE.Mesh(geo, mat(t.render.colour, 0.7));
    m.position.set(o.at[0], height / 2, o.at[1]);
    m.rotation.y = o.rotation;
    m.castShadow = true;
    m.userData = { objectId: o.id, typeId: t.id };
    group.add(m);
  }
  return {
    group,
    stats: {
      plantsDrawn: drawn,
      plantsThinned: thinned,
      triangles: Math.round(triangles),
      prototypes: protos.size,
      proxies: [...proxies].sort(),
    },
  };
}
