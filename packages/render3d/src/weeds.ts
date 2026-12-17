/**
 * WeedsJS adapter (trial, behind the app's `weeds3d` flag). The only module that imports
 * WeedsJS. Pinned: commit b3c8e62 (v0.24.0) as a codeload tarball with sha512 integrity in
 * pnpm-lock.yaml; MIT, (c) 2026 Max Liebscher (maxliebscher/WeedsJS).
 *
 * Only the renderer-free `weedsjs/geometry` API is used: its animated field factories need
 * three's WebGPU/TSL renderer, while FSTG draws with the classic WebGLRenderer (TreeGen's
 * materials are WebGL shader patches). So the blades, flowers and vines here are static
 * baked meshes with vertex colours: no wind, but they share our lights and shadows.
 *
 * WeedsJS models European plants; we use its growth tools as stand-ins and tint them toward
 * the Michigan species' own colours. Every use is labelled in the plant card.
 */
import * as THREE from 'three';
import { createPlantGeometry, createStandGeometry, plantCatalog } from 'weedsjs/geometry';
import type { Species, Vec2 } from '@fstg/schemas';
import { createRng } from '@fstg/engine';
import { samplePositions, type ExtraModels } from './scene';
import type { Season } from './look';

export const WEEDS_COMMIT = 'b3c8e62b61fcedf9d8fecfe404374a0e5214b059';
export const WEEDS_VERSION = '0.24.0';

const SEASON: Record<Season, string> = {
  spring: 'spring',
  summer: 'summer',
  fall: 'autumn',
  winter: 'winter',
};

/** Which WeedsJS model stands in for a Michigan species (null = keep TreeGen). */
export function weedsModelFor(s: Species, layer: 'matrix' | 'drift' | 'vine'): string | null {
  if (layer === 'matrix') {
    if (s.form.kind === 'sedge' || s.form.kind === 'rush') return 'sedge';
    if (s.form.kind === 'grass') return 'meadow';
    return null;
  }
  if (layer === 'drift') return DRIFT_LOOK[s.scientificName.split(' ')[0]!]?.key ?? null;
  if (s.form.kind !== 'vine') return null;
  if (/^Parthenocissus/.test(s.scientificName)) return 'virginiaCreeper';
  if (/^Clematis/.test(s.scientificName)) return 'clematis';
  return null;
}

/**
 * Wildflower drifts in the trial: bee balms drawn with knapweed-style heads and
 * Rudbeckias with daisy heads, each tinted to the species' own bloom colour.
 */
const DRIFT_LOOK: Record<string, { key: string; tint: Record<string, string | 'bloom'> }> = {
  Monarda: { key: 'brownKnapweed', tint: { flower: 'bloom', head: 'bloom' } },
  Rudbeckia: { key: 'oxeyeDaisy', tint: { flower: 'bloom', head: '#3a2414' } },
};

const nominal = (key: string) =>
  ((plantCatalog as Record<string, { height?: number }>)[key]?.height ?? 0.6) || 0.6;

const materials = new Map<string, THREE.MeshStandardMaterial>();
function material(geo: THREE.BufferGeometry): THREE.MeshStandardMaterial {
  const m = (geo.userData.material ?? {}) as { roughness?: number; metalness?: number };
  const key = `${m.roughness ?? 0.9}|${m.metalness ?? 0}`;
  let mat = materials.get(key);
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      roughness: m.roughness ?? 0.9,
      metalness: m.metalness ?? 0,
    });
    mat.userData.shared = true;
    materials.set(key, mat);
  }
  return mat;
}

/** Blend named organs' vertex colours toward target colours (linear RGB). */
function tintOrgans(geo: THREE.BufferGeometry, targets: Record<string, string>, amount: number) {
  const organs = ((geo.userData.material as { organs?: string[] } | undefined)?.organs ?? []).map(
    String,
  );
  const byIndex = new Map<number, THREE.Color>();
  for (const [name, hex] of Object.entries(targets)) {
    const i = organs.indexOf(name);
    if (i >= 0) byIndex.set(i, new THREE.Color(hex));
  }
  const organ = geo.getAttribute('organ');
  const col = geo.getAttribute('color');
  if (!organ || !col || !byIndex.size) return;
  for (let i = 0; i < col.count; i++) {
    const c = byIndex.get(Math.round(organ.getX(i)));
    if (!c) continue;
    col.setXYZ(
      i,
      col.getX(i) + (c.r - col.getX(i)) * amount,
      col.getY(i) + (c.g - col.getY(i)) * amount,
      col.getZ(i) + (c.b - col.getZ(i)) * amount,
    );
  }
  col.needsUpdate = true;
}

function mesh(geo: THREE.BufferGeometry, name: string, shadows: boolean): THREE.Mesh {
  const m = new THREE.Mesh(geo, material(geo));
  m.name = name;
  m.castShadow = shadows;
  m.receiveShadow = true;
  return m;
}

export function weedsExtras(): ExtraModels {
  return {
    matrix: ({ id, polygon, species, height, season, seed, quality }) => {
      const key = weedsModelFor(species, 'matrix');
      if (!key) return null;
      const grass = key === 'meadow';
      // blades are tiny for grass tufts, so plant them closer than the plug spacing
      const spacing = grass ? 0.22 : Math.max(0.26, Math.min(0.4, species.size.spacing * 0.7));
      const cap = { low: 260, medium: 700, high: 1400 }[quality.name];
      const pts = samplePositions(polygon, spacing, cap, seed);
      if (!pts.length) return null;
      const rng = createRng(seed);
      const scale = Math.max(0.5, Math.min(2.4, height / nominal(key)));
      // two or three roots per spot make a tuft instead of an even scatter
      const per = quality.name === 'low' ? 1 : grass ? 3 : 2;
      const roots = pts.flatMap(([x, z], i) =>
        Array.from({ length: per }, (_, k) => ({
          x: x + (k ? rng.range(-0.07, 0.07) : 0),
          z: z + (k ? rng.range(-0.07, 0.07) : 0),
          yaw: rng.range(0, Math.PI * 2),
          scale: scale * (0.8 + rng.next() * 0.35),
          variant: (i + k) % 3,
        })),
      );
      const geo = createStandGeometry(key, {
        roots,
        season: SEASON[season],
        lod: quality.name === 'high' ? 'mid' : 'far',
      });
      return mesh(geo, `weeds:matrix:${id}`, false);
    },
    drift: ({ id, points, species, height, season, seed, quality }) => {
      const key = weedsModelFor(species, 'drift');
      if (!key || !points.length) return null;
      const rng = createRng(seed);
      const scale = Math.max(0.5, Math.min(2.4, height / nominal(key)));
      // fill each plug position with a small clump so a drift reads as a mass
      const per = { low: 2, medium: 3, high: 4 }[quality.name];
      const roots = points.flatMap(([x, z]) =>
        Array.from({ length: per }, (_, k) => ({
          x: x + rng.range(-0.18, 0.18),
          z: z + rng.range(-0.18, 0.18),
          yaw: rng.range(0, Math.PI * 2),
          scale: scale * (0.85 + rng.next() * 0.3),
          variant: k % 3,
        })),
      );
      const geo = createStandGeometry(key, {
        roots,
        season: SEASON[season],
        lod: quality.name === 'low' ? 'far' : 'mid',
      });
      const look = DRIFT_LOOK[species.scientificName.split(' ')[0]!]!;
      if (season === 'summer' || season === 'fall')
        tintOrgans(
          geo,
          Object.fromEntries(
            Object.entries(look.tint).map(([k, v]) => [
              k,
              v === 'bloom' ? species.bloom.colour : v,
            ]),
          ),
          0.85,
        );
      return mesh(geo, `weeds:drift:${id}`, quality.shadows);
    },
    vine: ({ id, species, season, seed, support, at }) => {
      const key = weedsModelFor(species, 'vine');
      if (!key) return null;
      const { width, height: h, depth } = support;
      const half = width / 2;
      // where along the fence the vine is planted (local x), clamped onto the fence
      const ax: Vec2 = [Math.cos(support.rotation), -Math.sin(support.rotation)];
      const along = (at[0] - support.at[0]) * ax[0] + (at[1] - support.at[1]) * ax[1];
      const x0 = Math.max(-half + 0.3, Math.min(half - 0.3, along));
      const top = Math.max(0.6, h - 0.1);
      const path: Vec2[] = [
        [x0 - 0.15, -0.25],
        [x0, 0],
        [x0 + 0.25, top * 0.55],
        [Math.min(half - 0.15, x0 + half * 0.6), top * 0.92],
        [Math.min(half - 0.05, x0 + half), top],
      ];
      const geo = createPlantGeometry(key, {
        seed: seed % 997,
        support: { type: 'wall', height: top, depth: Math.max(0.04, depth) },
        path,
        density: 1.1,
        spread: Math.min(1.2, half),
        season: SEASON[season],
        // maturity drives the autumn red; keep it green until fall
        maturity: { spring: 0.3, summer: 0.5, fall: 0.95, winter: 0.95 }[season],
      });
      const g = new THREE.Group();
      const m = mesh(geo, `weeds:vine:${id}`, true);
      // wall frame: x along the fence, y up, z out of the face we picked (the planted side)
      const nrm: Vec2 = [-ax[1], ax[0]];
      const side =
        (at[0] - support.at[0]) * nrm[0] + (at[1] - support.at[1]) * nrm[1] >= 0 ? 1 : -1;
      m.position.z = (side * Math.max(0.04, depth)) / 2;
      if (side < 0) m.rotation.y = Math.PI;
      g.add(m);
      g.position.set(support.at[0], 0, support.at[1]);
      g.rotation.y = support.rotation;
      g.name = `weeds:vine:${id}`;
      return g;
    },
  };
}
