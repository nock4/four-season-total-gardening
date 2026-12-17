/**
 * Build a three.js scene graph from an FSTG project. Plan x -> X, plan y -> Z, Y up.
 *
 * Plants come from one prototype per species, season and age (TreeGen by default).
 * Herbaceous plants are drawn as InstancedMeshes (one draw per prototype part); trees
 * and shrubs are clones inside a THREE.LOD that swaps to a simple crown far away.
 * Every drawn thing carries pick info (`userData.pick`, or `userData.picks[instanceId]`
 * for instanced plants) so the app can open plant cards and nudge items.
 */
import * as THREE from 'three';
import type { ObjectType, Project, Species, Vec2 } from '@fstg/schemas';
import { bbox, contains, createRng, hashString, shapeOf } from '@fstg/engine';
import { presetFor } from './presets';
import {
  buildCarpet,
  buildVine,
  buildVineSprawl,
  carpetGround,
  isCarpetSpecies,
  type VineFrame,
} from './procedural';
import {
  GROUND_COLOURS,
  QUALITY,
  SEASON_DAY,
  isWoody,
  plantHeight,
  seasonLook,
  type Age,
  type Quality,
  type Season,
} from './look';

export type PlantFactory = (
  preset: string,
  seed: number,
  opts?: { day?: number; woody?: boolean },
) => THREE.Object3D;

export type PickKind =
  'plant' | 'object' | 'house' | 'hardscape' | 'bed' | 'lawn' | 'lot' | 'path' | 'rain';
export interface PickInfo {
  kind: PickKind;
  /** Project item id (drift, matrix, plant, object, hardscape...); 'house' / 'lot' for those. */
  itemId: string;
  speciesId?: string;
}

/** Optional plug-ins (e.g. WeedsJS) for layers TreeGen does not cover. Return null to decline. */
export interface ExtraModels {
  matrix?(a: {
    id: string;
    polygon: Vec2[];
    species: Species;
    height: number;
    season: Season;
    seed: number;
    quality: Quality;
  }): THREE.Object3D | null;
  drift?(a: {
    id: string;
    points: Vec2[];
    species: Species;
    height: number;
    season: Season;
    seed: number;
    quality: Quality;
  }): THREE.Object3D | null;
  vine?(a: {
    id: string;
    species: Species;
    height: number;
    season: Season;
    seed: number;
    /** The fence (or other upright object) the vine climbs: centre, rotation, size. */
    support: { at: Vec2; rotation: number; width: number; height: number; depth: number };
    at: Vec2;
  }): THREE.Object3D | null;
}

export interface BuildOptions {
  createPlant: PlantFactory;
  season?: Season;
  age?: Age;
  quality?: Quality;
  /** Overrides of the quality preset (kept for older callers). */
  maxPerItem?: number;
  maxPerMatrix?: number;
  triangleBudget?: number;
  houseHeight?: number;
  extras?: ExtraModels;
}

export interface BuildStats {
  plantsDrawn: number;
  /** Plants skipped to stay inside the triangle budget (counts are unaffected). */
  plantsThinned: number;
  triangles: number;
  prototypes: number;
  instancedMeshes: number;
  woodyLods: number;
  /** Matrix fills drawn as a procedural grass/sedge carpet. */
  carpets: number;
  /** Vines drawn as a procedural climbing mass (or ground sprawl). */
  vines: number;
  extras: string[];
  proxies: string[];
}

/** Triangles drawn by an object tree, counting instanced copies (LOD: level 0 only). */
export function countTriangles(o: THREE.Object3D): number {
  let n = 0;
  const visit = (m: THREE.Object3D) => {
    const lod = m as THREE.LOD;
    if (lod.isLOD) {
      if (lod.levels[0]) visit(lod.levels[0].object);
      return;
    }
    const g = (m as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (g && (m as THREE.Mesh).visible !== false) {
      const tri = (g.index ? g.index.count : (g.attributes.position?.count ?? 0)) / 3;
      const im = m as THREE.InstancedMesh;
      n += im.isInstancedMesh ? tri * im.count : tri;
    }
    for (const c of m.children) visit(c);
  };
  visit(o);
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

/** Nearest footprint edge to a point: start, unit direction, outward normal, distance along. */
export function nearestEdge(
  poly: Vec2[],
  p: Vec2,
): { a: Vec2; dir: Vec2; normal: Vec2; t: number; len: number; dist: number } {
  let best = { a: poly[0]!, dir: [1, 0] as Vec2, normal: [0, 1] as Vec2, t: 0, len: 1, dist: 1e9 };
  // signed area tells winding, so the outward normal is known
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i]!;
    const [x1, y1] = poly[(i + 1) % poly.length]!;
    area += x0 * y1 - x1 * y0;
  }
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6) continue;
    const dir: Vec2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    const t = Math.max(0, Math.min(len, (p[0] - a[0]) * dir[0] + (p[1] - a[1]) * dir[1]));
    const q: Vec2 = [a[0] + dir[0] * t, a[1] + dir[1] * t];
    const dist = Math.hypot(p[0] - q[0], p[1] - q[1]);
    const normal: Vec2 = area > 0 ? [dir[1], -dir[0]] : [-dir[1], dir[0]];
    if (dist < best.dist) best = { a, dir, normal, t, len, dist };
  }
  return best;
}

/** Simple massing: walls, hip roof (pyramid when not a rectangle), doors and windows. */
export function buildHouse(house: NonNullable<Project['site']['house']>, total = 6): THREE.Group {
  const g = new THREE.Group();
  g.name = 'house';
  const H = house.height ?? total;
  const wallH = H > 4.5 ? Math.max(2.6, H * 0.58) : H;
  const walls = prism(house.footprint, wallH, mat('#d9d4cb', 0.8));
  walls.name = 'house-walls';
  g.add(walls);
  const fp = house.footprint;
  if (H > wallH + 0.2) {
    const roofMat = mat('#6d625b', 0.9);
    const [x0, z0, x1, z1] = bbox(fp);
    const pos: number[] = [];
    const tri = (a: number[], b: number[], c: number[]) => pos.push(...a, ...b, ...c);
    const isRect =
      fp.length === 4 &&
      fp.every(
        ([x, z]) =>
          (Math.abs(x - x0) < 1e-6 || Math.abs(x - x1) < 1e-6) &&
          (Math.abs(z - z0) < 1e-6 || Math.abs(z - z1) < 1e-6),
      );
    const o = 0.35; // eave overhang
    if (isRect) {
      const ex0 = x0 - o;
      const ex1 = x1 + o;
      const ez0 = z0 - o;
      const ez1 = z1 + o;
      const w = ex1 - ex0;
      const d = ez1 - ez0;
      const y = wallH;
      const Y = H;
      if (w >= d) {
        const r0 = ex0 + d / 2;
        const r1 = ex1 - d / 2;
        const zc = (ez0 + ez1) / 2;
        tri([ex0, y, ez0], [r0, Y, zc], [ex0, y, ez1]);
        tri([ex1, y, ez1], [r1, Y, zc], [ex1, y, ez0]);
        tri([ex0, y, ez0], [ex1, y, ez0], [r1, Y, zc]);
        tri([ex0, y, ez0], [r1, Y, zc], [r0, Y, zc]);
        tri([ex1, y, ez1], [ex0, y, ez1], [r0, Y, zc]);
        tri([ex1, y, ez1], [r0, Y, zc], [r1, Y, zc]);
      } else {
        const r0 = ez0 + w / 2;
        const r1 = ez1 - w / 2;
        const xc = (ex0 + ex1) / 2;
        tri([ex0, y, ez0], [ex1, y, ez0], [xc, Y, r0]);
        tri([ex1, y, ez1], [ex0, y, ez1], [xc, Y, r1]);
        tri([ex1, y, ez0], [ex1, y, ez1], [xc, Y, r1]);
        tri([ex1, y, ez0], [xc, Y, r1], [xc, Y, r0]);
        tri([ex0, y, ez1], [ex0, y, ez0], [xc, Y, r0]);
        tri([ex0, y, ez1], [xc, Y, r0], [xc, Y, r1]);
      }
    } else {
      let cx = 0;
      let cz = 0;
      for (const [x, z] of fp) {
        cx += x / fp.length;
        cz += z / fp.length;
      }
      for (let i = 0; i < fp.length; i++) {
        const a = fp[i]!;
        const b = fp[(i + 1) % fp.length]!;
        tri([a[0], wallH, a[1]], [b[0], wallH, b[1]], [cx, H, cz]);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    const roof = new THREE.Mesh(geo, roofMat);
    roof.name = 'house-roof';
    roof.castShadow = true;
    roof.receiveShadow = true;
    g.add(roof);
  }
  const doorMat = mat('#5b3b2a', 0.7);
  const glassMat = new THREE.MeshStandardMaterial({
    color: '#3d5566',
    roughness: 0.2,
    metalness: 0.1,
  });
  const opening = (at: Vec2, w: number, h: number, y0: number, m: THREE.Material, name: string) => {
    const e = nearestEdge(fp, at);
    const q: Vec2 = [e.a[0] + e.dir[0] * e.t, e.a[1] + e.dir[1] * e.t];
    const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.08), m);
    box.position.set(q[0] + e.normal[0] * 0.03, y0 + h / 2, q[1] + e.normal[1] * 0.03);
    box.rotation.y = -Math.atan2(e.dir[1], e.dir[0]);
    box.name = name;
    g.add(box);
  };
  for (const d of house.doors) opening(d.at, d.width ?? 0.9, 2.05, 0, doorMat, `door:${d.id}`);
  const windows = house.windows.length ? house.windows : autoWindows(house);
  for (const w of windows)
    opening(w.at, w.width ?? 1, 1.2, w.sill ?? 0.9, glassMat, `window:${w.id}`);
  g.traverse((m) => (m.userData.pick = { kind: 'house', itemId: 'house' } satisfies PickInfo));
  return g;
}

/** Decorative windows for a house drawn without any: every ~3 m along walls, clear of doors. */
export function autoWindows(house: NonNullable<Project['site']['house']>) {
  const fp = house.footprint;
  const out: { id: string; at: Vec2; width: number; sill: number }[] = [];
  for (let i = 0; i < fp.length; i++) {
    const a = fp[i]!;
    const b = fp[(i + 1) % fp.length]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 3.5) continue;
    const n = Math.floor((len - 1) / 3);
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5 + (len - n * 3) / 6) / (len / 3);
      const at: Vec2 = [
        a[0] + (b[0] - a[0]) * Math.min(0.92, t),
        a[1] + (b[1] - a[1]) * Math.min(0.92, t),
      ];
      if (house.doors.some((d) => Math.hypot(d.at[0] - at[0], d.at[1] - at[1]) < 1.4)) continue;
      out.push({ id: `auto-${i}-${k}`, at, width: 1.1, sill: 0.9 });
    }
  }
  return out;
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

interface Proto {
  object: THREE.Object3D;
  tris: number;
  /** Mesh parts with their transform relative to the prototype root (for instancing). */
  parts: {
    geometry: THREE.BufferGeometry;
    material: THREE.Material | THREE.Material[];
    rel: THREE.Matrix4;
  }[];
  /** Cheap stand-in for far away woody plants. */
  far?: THREE.Object3D;
  height: number;
  spread: number;
}

/** Build the whole yard. Returns the group, stats and the pickable roots. */
export function buildYard(
  project: Project,
  species: Species[],
  objectTypes: ObjectType[],
  opts: BuildOptions,
): { group: THREE.Group; stats: BuildStats } {
  const byId = new Map(species.map((s) => [s.id, s]));
  const season = opts.season ?? 'summer';
  const age = opts.age ?? 'year3';
  const q: Quality = {
    ...(opts.quality ?? QUALITY.high),
    ...(opts.maxPerItem ? { maxPerItem: opts.maxPerItem } : {}),
    ...(opts.maxPerMatrix ? { maxPerMatrix: opts.maxPerMatrix } : {}),
    ...(opts.triangleBudget ? { triangleBudget: opts.triangleBudget } : {}),
  };
  const day = SEASON_DAY[season];
  const colours = GROUND_COLOURS[season];
  const group = new THREE.Group();
  group.name = 'yard';
  const site = project.site;
  const extrasUsed: string[] = [];
  const pick = (o: THREE.Object3D, info: PickInfo) => {
    o.traverse((m) => {
      m.userData.pick = info;
      const im = m as THREE.InstancedMesh;
      if (im.isInstancedMesh && !im.userData.picks)
        im.userData.picks = Array.from({ length: im.count }, () => info);
    });
    return o;
  };

  group.add(pick(flatShape(site.lot, 0, mat(colours.lot)), { kind: 'lot', itemId: 'lot' }));
  if (site.rightOfWay) group.add(flatShape(site.rightOfWay, 0.005, mat(colours.lawn)));
  for (const h of site.hardscape)
    group.add(
      pick(
        flatShape(
          h.polygon,
          0.02,
          mat(h.kind === 'street' ? '#55585c' : h.kind === 'drive' ? '#9a9a96' : '#c8c2b4'),
        ),
        {
          kind: 'hardscape',
          itemId: h.id,
        },
      ),
    );
  // a raised curb along the road edge where a street is drawn
  const edge = site.roadEdge;
  if (edge && edge.length > 1 && site.hardscape.some((h) => h.kind === 'street'))
    for (let i = 0; i + 1 < edge.length; i++) {
      const [a, b] = [edge[i]!, edge[i + 1]!];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const nx = (-(b[1] - a[1]) / len) * 0.08;
      const ny = ((b[0] - a[0]) / len) * 0.08;
      group.add(
        prism(
          [
            [a[0] - nx, a[1] - ny],
            [b[0] - nx, b[1] - ny],
            [b[0] + nx, b[1] + ny],
            [a[0] + nx, a[1] + ny],
          ],
          0.12,
          mat('#d6d1c6'),
        ),
      );
    }
  for (const l of project.planting.lawn)
    group.add(pick(flatShape(l.polygon, 0.01, mat(colours.lawn)), { kind: 'lawn', itemId: l.id }));
  for (const b of project.planting.beds)
    group.add(pick(flatShape(b.polygon, 0.015, mat(colours.bed)), { kind: 'bed', itemId: b.id }));
  for (const r of project.planting.rainGardens)
    group.add(pick(flatShape(r.polygon, 0.016, mat('#4f5f6b')), { kind: 'rain', itemId: r.id }));
  for (const p of project.planting.paths)
    group.add(pick(strip(p.line, p.width, 0.025, mat('#b7ad98')), { kind: 'path', itemId: p.id }));
  if (site.house) group.add(buildHouse(site.house, opts.houseHeight ?? 6));

  // ---- plants ----
  const protos = new Map<string, Proto>();
  const proxies = new Set<string>();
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
  const perSpecies = q.triangleBudget / nSpecies;
  let thinned = 0;
  let triangles = 0;
  let drawn = 0;
  let woodyLods = 0;
  let carpets = 0;
  let vines = 0;

  const proto = (s: Species, height: number): Proto => {
    const woody = isWoody(s);
    const key = `${s.id}@${height.toFixed(2)}`;
    const hit = protos.get(key);
    if (hit) return hit;
    const choice = presetFor(s);
    if (choice.proxy) proxies.add(s.id);
    const made = opts.createPlant(choice.preset, hashString(s.id) % 1000, { day, woody });
    // Re-parent into a plain Group: TreeGen's Group subclass regenerates a default tree
    // when cloned (Object3D.clone calls its constructor), which is slow and wrong.
    const raw = new THREE.Group();
    made.updateMatrix();
    raw.applyMatrix4(made.matrix);
    for (const child of [...made.children]) raw.add(child);
    if ((made as THREE.Mesh).isMesh) raw.add(made);
    // soften alpha-tested card edges with MSAA instead of hard, shimmering cut-outs
    raw.traverse((m) => {
      const mesh = m as THREE.Mesh;
      if (!mesh.isMesh) return;
      for (const mm of [mesh.material].flat())
        if (mm.alphaTest > 0 && q.antialias) mm.alphaToCoverage = true;
    });
    const box = new THREE.Box3().setFromObject(raw);
    const h = Math.max(0.01, box.max.y - box.min.y);
    const look = made.userData.seasonal ? null : seasonLook(s, season);
    const target = height * (look?.height ?? 1);
    raw.scale.multiplyScalar(target / h);
    raw.position.y -= box.min.y * (target / h);
    if (look?.tint && look.mix > 0) {
      const tint = new THREE.Color(look.tint);
      raw.traverse((m) => {
        const mesh = m as THREE.Mesh;
        if (!mesh.isMesh) return;
        const tintOne = (mm: THREE.Material) => {
          const c = mm.clone() as THREE.MeshStandardMaterial;
          // Keep TreeGen's shader patches, then re-colour in the shader: a multiply can't turn
          // green leaves tan, so blend toward the season colour scaled by the texel's brightness.
          const orig = mm.onBeforeCompile;
          const key = mm.customProgramCacheKey();
          const v = `vec3(${tint.r.toFixed(4)},${tint.g.toFixed(4)},${tint.b.toFixed(4)})`;
          c.onBeforeCompile = (shader, renderer) => {
            orig.call(c, shader, renderer);
            shader.fragmentShader = shader.fragmentShader.replace(
              '#include <color_fragment>',
              `#include <color_fragment>
              { float fstgL = dot(diffuseColor.rgb, vec3(.2126,.7152,.0722));
                diffuseColor.rgb = mix(diffuseColor.rgb, ${v} * (.45 + 1.6 * fstgL), ${look.mix.toFixed(3)}); }`,
            );
          };
          c.customProgramCacheKey = () => `${key}|season:${v}:${look.mix}`;
          return c;
        };
        mesh.material = Array.isArray(mesh.material)
          ? mesh.material.map(tintOne)
          : tintOne(mesh.material);
      });
    }
    const wrap = new THREE.Group();
    wrap.add(raw);
    wrap.name = `plant:${s.id}`;
    wrap.updateMatrixWorld(true);
    const parts: Proto['parts'] = [];
    raw.traverse((m) => {
      const mesh = m as THREE.Mesh;
      if (mesh.isMesh && mesh.visible !== false && (mesh.geometry.index?.count ?? 1) > 0)
        parts.push({
          geometry: mesh.geometry,
          material: mesh.material,
          rel: mesh.matrixWorld.clone(),
        });
    });
    const spread = Math.max(
      0.3,
      Math.min(target * 0.9, (isWoody(s) ? s.size.spreadYr3 : s.size.spread) || target * 0.6),
    );
    let far: THREE.Object3D | undefined;
    if (woody) far = farCrown(s, target, spread, season, made.userData.seasonal === true);
    const p: Proto = {
      object: wrap,
      tris: countTriangles(wrap),
      parts,
      far,
      height: target,
      spread,
    };
    protos.set(key, p);
    return p;
  };

  // herbaceous instances, batched per prototype
  const batches = new Map<Proto, { mats: THREE.Matrix4[]; picks: PickInfo[] }>();
  const budgetOk = (s: Species, tri: number) => {
    const used = usedTris.get(s.id) ?? 0;
    if (used > 0 && used + tri > perSpecies) {
      thinned++;
      return false;
    }
    usedTris.set(s.id, used + tri);
    triangles += tri;
    return true;
  };
  const tmpM = new THREE.Matrix4();
  const tmpQ = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const plantAt = (s: Species, at: Vec2, height: number, seed: number, info: PickInfo) => {
    const p = proto(s, height);
    if (!budgetOk(s, p.tris)) return;
    const rng = createRng(seed);
    const sc = 0.85 + rng.next() * 0.3;
    const rot = (seed % 628) / 100;
    drawn++;
    if (!isWoody(s)) {
      let b = batches.get(p);
      if (!b) batches.set(p, (b = { mats: [], picks: [] }));
      tmpQ.setFromAxisAngle(up, rot);
      b.mats.push(
        new THREE.Matrix4().compose(
          new THREE.Vector3(at[0], 0, at[1]),
          tmpQ,
          new THREE.Vector3(sc, sc, sc),
        ),
      );
      b.picks.push(info);
      return;
    }
    const near = p.object.clone();
    const lod = new THREE.LOD();
    lod.addLevel(near, 0);
    if (p.far) lod.addLevel(p.far.clone(), Math.max(q.woodyLod, p.height * 2.2));
    lod.position.set(at[0], 0, at[1]);
    lod.rotation.y = rot;
    lod.scale.setScalar(sc);
    lod.name = `plant:${s.id}`;
    pick(lod, info);
    for (const l of lod.levels) pick(l.object, info);
    group.add(lod);
    woodyLods++;
  };
  const sp = (id: string) => byId.get(id);
  const H = (s: Species) => plantHeight(s, age);

  for (const d of project.planting.drifts) {
    const s = sp(d.speciesId);
    if (!s) continue;
    const seed = hashString(d.id);
    const pts = samplePositions(d.polygon, s.size.spacing, Math.min(d.count, q.maxPerItem), seed);
    const info: PickInfo = { kind: 'plant', itemId: d.id, speciesId: s.id };
    const extra = opts.extras?.drift?.({
      id: d.id,
      points: pts,
      species: s,
      height: H(s),
      season,
      seed,
      quality: q,
    });
    if (extra) {
      group.add(pick(extra, info));
      extrasUsed.push(`drift:${d.id}`);
      drawn += pts.length;
      continue;
    }
    pts.forEach((p, i) => plantAt(s, p, H(s), seed + i, info));
  }
  const driftShapes = project.planting.drifts.map((d) => shapeOf(d.polygon));
  for (const m of project.planting.matrix) {
    const s = sp(m.speciesId);
    if (!s) continue;
    const seed = hashString(m.id);
    const info: PickInfo = { kind: 'plant', itemId: m.id, speciesId: s.id };
    const extra = opts.extras?.matrix?.({
      id: m.id,
      polygon: m.polygon,
      species: s,
      height: H(s),
      season,
      seed,
      quality: q,
    });
    if (extra) {
      group.add(pick(extra, info));
      extrasUsed.push(`matrix:${m.id}`);
      continue;
    }
    // green-brown ground under the matrix so gaps read as low growth, not bare soil
    group.add(pick(flatShape(m.polygon, 0.018, mat(carpetGround(season))), info));
    if (isCarpetSpecies(s)) {
      const carpet = buildCarpet({
        polygon: m.polygon,
        exclude: driftShapes,
        species: s,
        height: H(s),
        season,
        seed,
        quality: q,
      });
      if (carpet) {
        group.add(pick(carpet, info));
        drawn += carpet.count;
        triangles += countTriangles(carpet);
        carpets++;
      }
      continue;
    }
    const spacing = m.density ? 1 / Math.sqrt(m.density) : s.size.spacing;
    samplePositions(m.polygon, spacing, q.maxPerMatrix, seed)
      .filter((p) => !driftShapes.some((t) => contains(t, p)))
      .forEach((p, i) => plantAt(s, p, H(s), seed + i, info));
  }
  for (const sc of project.planting.scatter) {
    const s = sp(sc.speciesId);
    if (!s) continue;
    const info: PickInfo = { kind: 'plant', itemId: sc.id, speciesId: s.id };
    sc.points
      .slice(0, q.maxPerItem)
      .forEach((p, i) => plantAt(s, p, H(s), hashString(sc.id) + i, info));
  }
  const types = new Map(objectTypes.map((o) => [o.id, o]));
  const supports = project.objects
    .map((o) => ({ o, t: types.get(o.typeId) }))
    .filter(
      (x) =>
        x.t &&
        (x.t.id === 'fence' || x.t.render.primitive === 'box') &&
        x.t.footprint.height >= 0.9,
    );
  const singles = [...project.planting.plants, ...project.planting.woody];
  const houseH = opts.houseHeight ?? 6;
  /** A vine climbs the nearest fence/screen, else a house wall within 2 m, else sprawls. */
  const vineOn = (
    s: Species,
    pl: { id: string; at: Vec2 },
    support: { o: Project['objects'][number]; t: ObjectType } | null,
  ): THREE.Object3D => {
    const seed = hashString(pl.id);
    const spread = age === 'mature' ? s.size.spread : age === 'year3' ? s.size.spreadYr3 : 0.8;
    const h = H(s);
    if (support) {
      const size = objectSize(support.o, support.t);
      const r = support.o.rotation;
      const dir: Vec2 = [Math.cos(r), -Math.sin(r)];
      const nrm: Vec2 = [-dir[1], dir[0]];
      const rel: Vec2 = [pl.at[0] - support.o.at[0], pl.at[1] - support.o.at[1]];
      const side = rel[0] * nrm[0] + rel[1] * nrm[1] >= 0 ? 1 : -1;
      const w = Math.min(size.width, Math.max(2, (spread || 2) * 1.2));
      const along = Math.max(
        -size.width / 2 + w / 2,
        Math.min(size.width / 2 - w / 2, rel[0] * dir[0] + rel[1] * dir[1]),
      );
      const frame: VineFrame = {
        at: [support.o.at[0] + dir[0] * along, support.o.at[1] + dir[1] * along],
        dir,
        normal: [nrm[0] * side, nrm[1] * side],
        offset: Math.max(0.05, size.depth / 2 + 0.02),
        through: Math.max(0.06, size.depth + 0.04),
      };
      return buildVine({
        species: s,
        width: w,
        height: Math.min(h, size.height + 0.3),
        season,
        seed,
        frame,
        quality: q,
      });
    }
    const fp = site.house?.footprint;
    if (fp) {
      const e = nearestEdge(fp, pl.at);
      if (e.dist < 2) {
        const w = Math.min(e.len, Math.max(1.2, spread || 2));
        const t = Math.max(w / 2, Math.min(e.len - w / 2, e.t));
        const H0 = site.house?.height ?? houseH;
        const wallH = H0 > 4.5 ? Math.max(2.6, H0 * 0.58) : H0;
        return buildVine({
          species: s,
          width: w,
          height: Math.min(h, wallH * 0.9),
          season,
          seed,
          frame: {
            at: [e.a[0] + e.dir[0] * t, e.a[1] + e.dir[1] * t],
            dir: e.dir,
            normal: e.normal,
            offset: 0.02,
          },
          quality: q,
        });
      }
    }
    return buildVineSprawl({
      species: s,
      at: pl.at,
      radius: Math.max(0.5, (spread || 1.5) / 2),
      season,
      seed,
      quality: q,
    });
  };
  for (const pl of singles) {
    const s = sp(pl.speciesId);
    if (!s) continue;
    const info: PickInfo = { kind: 'plant', itemId: pl.id, speciesId: s.id };
    if (s.form.kind === 'vine') {
      const near = supports
        .map(({ o, t }) => ({ o, t: t!, d: Math.hypot(o.at[0] - pl.at[0], o.at[1] - pl.at[1]) }))
        .filter((x) => x.d < Math.max(2.5, objectSize(x.o, x.t).width / 2 + 1))
        .sort((a, b) => a.d - b.d)[0];
      if (near && opts.extras?.vine) {
        const size = objectSize(near.o, near.t);
        const v = opts.extras.vine({
          id: pl.id,
          species: s,
          height: H(s),
          season,
          seed: hashString(pl.id),
          support: { at: near.o.at, rotation: near.o.rotation, ...size },
          at: pl.at,
        });
        if (v) {
          group.add(pick(v, info));
          extrasUsed.push(`vine:${pl.id}`);
          drawn++;
          continue;
        }
      }
      group.add(pick(vineOn(s, pl, near ? { o: near.o, t: near.t } : null), info));
      drawn++;
      vines++;
      continue;
    }
    plantAt(s, pl.at, H(s), hashString(pl.id), info);
  }
  for (const t of site.existingTrees) {
    if (t.remove || !t.speciesId) continue;
    const s = sp(t.speciesId);
    if (s)
      plantAt(
        s,
        t.at,
        t.height ?? Math.min(s.size.height, t.crownDiameter * 1.3),
        hashString(t.id),
        {
          kind: 'plant',
          itemId: t.id,
          speciesId: s.id,
        },
      );
  }

  let instancedMeshes = 0;
  for (const [p, b] of batches) {
    for (const part of p.parts) {
      const im = new THREE.InstancedMesh(part.geometry, part.material, b.mats.length);
      b.mats.forEach((m, i) => im.setMatrixAt(i, tmpM.multiplyMatrices(m, part.rel)));
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      im.computeBoundingBox();
      im.castShadow = q.shadows;
      im.receiveShadow = q.shadows;
      im.userData.picks = b.picks;
      im.name = p.object.name;
      group.add(im);
      instancedMeshes++;
    }
  }

  // ---- objects ----
  for (const o of project.objects) {
    const t = types.get(o.typeId);
    if (!t) continue;
    const m = buildObject(o, t);
    pick(m, { kind: 'object', itemId: o.id });
    m.userData.objectId = o.id;
    m.userData.typeId = t.id;
    group.add(m);
  }
  return {
    group,
    stats: {
      plantsDrawn: drawn,
      plantsThinned: thinned,
      triangles: Math.round(triangles),
      prototypes: protos.size,
      instancedMeshes,
      woodyLods,
      carpets,
      vines,
      extras: extrasUsed,
      proxies: [...proxies].sort(),
    },
  };
}

/** Placed object size, honouring numeric width/depth/height/length params. */
export function objectSize(o: Project['objects'][number], t: ObjectType) {
  const num = (k: string) =>
    typeof o.params?.[k] === 'number' ? (o.params[k] as number) : undefined;
  return {
    width: num('length') ?? num('width') ?? t.footprint.width,
    depth: num('depth') ?? t.footprint.depth,
    height: num('height') ?? t.footprint.height,
  };
}

function buildObject(o: Project['objects'][number], t: ObjectType): THREE.Object3D {
  const { width, depth, height } = objectSize(o, t);
  const material = mat(t.render.colour, 0.7);
  let obj: THREE.Object3D;
  if (t.id === 'fence') {
    // posts, two rails and boards: reads as a fence and gives vines something to climb
    const g = new THREE.Group();
    const posts = Math.max(2, Math.round(width / 1.8) + 1);
    for (let i = 0; i < posts; i++) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.09, height + 0.05, 0.09), material);
      p.position.set(-width / 2 + (i * width) / (posts - 1), (height + 0.05) / 2, 0);
      g.add(p);
    }
    for (const y of [0.25, height - 0.15]) {
      const r = new THREE.Mesh(new THREE.BoxGeometry(width, 0.07, 0.04), material);
      r.position.set(0, y, -0.04);
      g.add(r);
    }
    const boards = new THREE.Mesh(new THREE.BoxGeometry(width, height * 0.92, 0.02), material);
    boards.position.set(0, (height * 0.92) / 2, 0.035);
    g.add(boards);
    obj = g;
  } else {
    const geo =
      t.render.primitive === 'cylinder'
        ? new THREE.CylinderGeometry(width / 2, width / 2, height, 24)
        : t.render.primitive === 'sphere'
          ? new THREE.SphereGeometry(width / 2, 16, 12)
          : new THREE.BoxGeometry(width, height, depth);
    const m = new THREE.Mesh(geo, material);
    if (t.render.primitive === 'sphere') m.scale.y = Math.max(0.3, height / width);
    m.position.y = height / 2;
    obj = new THREE.Group().add(m);
  }
  obj.position.set(o.at[0], 0, o.at[1]);
  // the plan draws an object's local x axis as (cos r, -sin r); rotation.y = r matches it
  obj.rotation.y = o.rotation;
  obj.traverse((m) => {
    if ((m as THREE.Mesh).isMesh) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
  });
  return obj;
}

const farCache = new Map<string, THREE.BufferGeometry>();
/** A cheap trunk + crown used past the LOD distance. */
function farCrown(
  s: Species,
  height: number,
  spread: number,
  season: Season,
  leafless: boolean,
): THREE.Object3D {
  const g = new THREE.Group();
  const bare =
    !s.form.evergreen &&
    (season === 'winter' || (leafless && season !== 'summer' && season !== 'fall'));
  const crownCol =
    season === 'fall' && !s.form.evergreen ? '#b8743a' : s.form.evergreen ? '#3f5a35' : '#5f8a45';
  const tree = s.form.kind === 'tree';
  const trunkH = tree ? height * 0.35 : 0;
  if (tree) {
    const key = 'trunk';
    let tg = farCache.get(key);
    if (!tg) {
      farCache.set(key, (tg = new THREE.CylinderGeometry(0.5, 0.7, 1, 6)));
      tg.userData.shared = true;
    }
    const trunk = new THREE.Mesh(tg, mat('#5b4636'));
    trunk.scale.set(Math.max(0.12, height * 0.025), trunkH, Math.max(0.12, height * 0.025));
    trunk.position.y = trunkH / 2;
    g.add(trunk);
  }
  let cg = farCache.get('crown');
  if (!cg) {
    farCache.set('crown', (cg = new THREE.IcosahedronGeometry(1, 1)));
    cg.userData.shared = true;
  }
  const crown = new THREE.Mesh(
    cg,
    new THREE.MeshStandardMaterial({
      color: bare ? '#6b5a4a' : crownCol,
      roughness: 1,
      transparent: bare,
      opacity: bare ? 0.2 : 1,
      flatShading: true,
    }),
  );
  const ch = height - trunkH;
  crown.scale.set(spread / 2, ch / 2, spread / 2);
  crown.position.y = trunkH + ch / 2;
  g.add(crown);
  g.name = 'far';
  return g;
}

/** Pick info for a raycast hit (instanced plants resolve per instance). */
export function pickInfoOf(hit: THREE.Intersection): PickInfo | null {
  const im = hit.object as THREE.InstancedMesh;
  if (im.isInstancedMesh && hit.instanceId !== undefined) {
    const picks = im.userData.picks as PickInfo[] | undefined;
    if (picks) return picks[hit.instanceId] ?? null;
  }
  for (let o: THREE.Object3D | null = hit.object; o; o = o.parent)
    if (o.userData.pick) return o.userData.pick as PickInfo;
  return null;
}
