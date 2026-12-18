/**
 * The 3D view: renderer, orbit + walk cameras, picking, rebuilds. Loaded lazily so the
 * plan editor never downloads three.js / TreeGen until someone opens 3D.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { ObjectType, Project, Species, Vec2 } from '@fstg/schemas';
import { area, bbox, contains, shapeOf } from '@fstg/engine';
import {
  QUALITY,
  buildYard,
  pickInfoOf,
  type Age,
  type ExtraModels,
  type PickInfo,
  type PlantFactory,
  type QualityName,
  type Season,
} from '@fstg/render3d';
import { treegenPlant, TREEGEN_VERSION } from '@fstg/render3d/treegen';

export type CamMode = 'orbit' | 'walk';
export interface Look {
  season: Season;
  age: Age;
  quality: QualityName;
  weeds: boolean;
}

export const EYE = 1.6;
const SKY: Record<Season, string> = {
  spring: '#d3e6f0',
  summer: '#cfe3ef',
  fall: '#dfe0dc',
  winter: '#e4e8ec',
};

/** Cache TreeGen output as plain groups: cloning those is cheap and shares geometry. */
const plantCache = new Map<string, THREE.Group>();
const cachedPlant: PlantFactory = (preset, seed, opts) => {
  const key = `${preset}|${seed}|${opts?.woody ? opts.day : 0}|${opts?.woody ? 1 : 0}`;
  let g = plantCache.get(key);
  if (!g) {
    const made = treegenPlant(preset, seed, opts);
    g = new THREE.Group();
    made.updateMatrix();
    g.applyMatrix4(made.matrix);
    for (const c of [...made.children]) g.add(c);
    if ((made as THREE.Mesh).isMesh) g.add(made);
    g.userData.seasonal = made.userData.seasonal;
    plantCache.set(key, g);
  }
  const c = g.clone();
  c.userData = { ...g.userData };
  return c;
};

/** Is WebGL usable here? (2D fallback otherwise.) */
export function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

/** Grow a polygon outward by roughly `d` metres around its centroid (collision margin). */
function grow(poly: Vec2[], d: number): Vec2[] {
  const [x0, y0, x1, y1] = bbox(poly);
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  return poly.map(([x, y]) => {
    const l = Math.hypot(x - cx, y - cy) || 1;
    return [x + ((x - cx) / l) * d, y + ((y - cy) / l) * d];
  });
}

export interface ViewerOptions {
  species: Species[];
  objectTypes: ObjectType[];
  onPick: (p: PickInfo | null) => void;
  onBuilt?: () => void;
  extras?: () => Promise<ExtraModels | undefined>;
}

export class Viewer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 500);
  private orbit: OrbitControls;
  private sun = new THREE.DirectionalLight('#fff3dc', 2.4);
  private hemi = new THREE.HemisphereLight('#eaf4ff', '#5d6b3a', 1.5);
  private ground: THREE.Mesh;
  private yard: THREE.Group | null = null;
  private highlight = new THREE.Group();
  private project: Project | null = null;
  private look: Look;
  private mode: CamMode = 'orbit';
  private keys = new Set<string>();
  private yaw = 0;
  private pitch = 0;
  private walkPos = new THREE.Vector2();
  private move = new THREE.Vector2(); // joystick: x right, y forward
  private clock = new THREE.Clock();
  private frameTimes: number[] = [];
  private buildSeq = 0;
  private disposed = false;
  private extras: ExtraModels | undefined;
  private extrasFor = false;
  private lastFit = '';
  private drag: { x: number; y: number; id: number; moved: number; look: boolean } | null = null;
  private resizeObs: ResizeObserver;
  stats: Record<string, unknown> = {};

  constructor(
    private canvas: HTMLCanvasElement,
    look: Look,
    private opts: ViewerOptions,
  ) {
    this.look = look;
    const q = QUALITY[look.quality];
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: q.antialias,
      powerPreference: 'high-performance',
    });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.scene.add(this.hemi, this.sun, this.sun.target, this.highlight);
    this.sun.castShadow = true;
    // enough bias that sun-facing walls don't band (shadow acne), little enough that
    // plants stay grounded
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.06;
    this.ground = new THREE.Mesh(
      new THREE.CircleGeometry(160, 48).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: '#86a866', roughness: 1 }),
    );
    this.ground.position.y = -0.03;
    this.ground.receiveShadow = true;
    this.scene.add(this.ground);
    this.orbit = new OrbitControls(this.camera, canvas);
    this.orbit.enableDamping = true;
    this.orbit.maxPolarAngle = Math.PI * 0.49;
    this.orbit.minDistance = 2;
    this.orbit.maxDistance = 140;
    this.camera.rotation.order = 'YXZ';
    this.applyQuality();
    this.applySeasonSky();
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMoveP);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointercancel', this.onCancel);
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(canvas.parentElement ?? canvas);
    this.resize();
    this.renderer.setAnimationLoop(this.frame);
    (window as unknown as { __fstg3d: unknown }).__fstg3d = this.hook();
  }

  // ---------- public API ----------
  setProject(p: Project): void {
    this.project = p;
    void this.rebuild();
  }
  private sunFrame = { cx: 0, cz: 0, r: 20 };
  private sunDir: { azimuth: number; elevation: number } | null = null;

  /**
   * Drive the light from the sun study (azimuth clockwise from north, elevation in degrees;
   * plan y = south = +z here). Null, or a sun below the horizon, keeps the default
   * afternoon light.
   */
  setSun(dir: { azimuth: number; elevation: number } | null): void {
    this.sunDir = dir;
    this.placeSun();
  }

  private placeSun(): void {
    const { cx, cz, r } = this.sunFrame;
    const d = this.sunDir;
    if (d && d.elevation > 1) {
      const az = (d.azimuth * Math.PI) / 180;
      const el = (d.elevation * Math.PI) / 180;
      const dist = r * 1.6;
      this.sun.position.set(
        cx + Math.sin(az) * Math.cos(el) * dist,
        Math.sin(el) * dist,
        cz - Math.cos(az) * Math.cos(el) * dist,
      );
    } else {
      // afternoon sun from the south-west, so shadows fall across the view
      this.sun.position.set(cx - r * 1.0, r * 0.95, cz + r * 0.35);
    }
    this.sun.target.position.set(cx, 0, cz);
  }

  setLook(look: Look): void {
    const prev = this.look;
    this.look = look;
    if (prev.quality !== look.quality) this.applyQuality();
    if (prev.season !== look.season) this.applySeasonSky();
    if (
      prev.season !== look.season ||
      prev.age !== look.age ||
      prev.quality !== look.quality ||
      prev.weeds !== look.weeds
    )
      void this.rebuild();
  }
  setMode(m: CamMode): void {
    if (m === this.mode) return;
    this.mode = m;
    this.orbit.enabled = m === 'orbit';
    if (m === 'walk') this.enterWalk();
    else this.fitOrbit(true);
  }
  /** Joystick input: x = strafe right, y = forward; each -1..1. */
  /**
   * Which way the camera looks, as plan vectors: forward (away from the viewer) and right.
   * Used so the nudge pad moves things relative to the view in Walk.
   */
  heading(): { forward: Vec2; right: Vec2 } {
    const d = new THREE.Vector3();
    this.camera.getWorldDirection(d);
    const l = Math.hypot(d.x, d.z) || 1;
    const f: Vec2 = [d.x / l, d.z / l];
    return { forward: f, right: [-f[1], f[0]] };
  }

  setMove(x: number, y: number): void {
    this.move.set(x, y);
  }
  setSelection(points: Vec2[] | null): void {
    this.highlight.clear();
    if (!points || !points.length) return;
    const m = new THREE.LineBasicMaterial({
      color: '#ffcf3a',
      depthTest: false,
      transparent: true,
    });
    if (points.length === 1) {
      const [x, z] = points[0]!;
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.35, 0.5, 32).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({
          color: '#ffcf3a',
          depthTest: false,
          transparent: true,
          opacity: 0.9,
        }),
      );
      ring.position.set(x, 0.06, z);
      ring.renderOrder = 10;
      this.highlight.add(ring);
      return;
    }
    const pts = [...points, points[0]!].map(([x, z]) => new THREE.Vector3(x, 0.06, z));
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), m);
    line.renderOrder = 10;
    this.highlight.add(line);
  }
  dispose(): void {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    this.canvas.removeEventListener('pointerdown', this.onDown);
    this.canvas.removeEventListener('pointermove', this.onMoveP);
    this.canvas.removeEventListener('pointerup', this.onUp);
    this.canvas.removeEventListener('pointercancel', this.onCancel);
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.resizeObs.disconnect();
    this.orbit.dispose();
    this.renderer.dispose();
    delete (window as unknown as { __fstg3d?: unknown }).__fstg3d;
  }

  // ---------- building ----------
  private async rebuild(): Promise<void> {
    const p = this.project;
    if (!p) return;
    const seq = ++this.buildSeq;
    if (this.look.weeds !== this.extrasFor) {
      this.extrasFor = this.look.weeds;
      this.extras = this.look.weeds && this.opts.extras ? await this.opts.extras() : undefined;
      if (seq !== this.buildSeq || this.disposed) return;
    }
    // let the browser paint the "growing plants" state first
    await new Promise((r) => setTimeout(r, 0));
    if (seq !== this.buildSeq || this.disposed) return;
    const t0 = performance.now();
    const built = buildYard(p, this.opts.species, this.opts.objectTypes, {
      createPlant: cachedPlant,
      season: this.look.season,
      age: this.look.age,
      quality: QUALITY[this.look.quality],
      extras: this.extras,
    });
    if (this.yard) {
      this.scene.remove(this.yard);
      disposeOwned(this.yard);
    }
    this.yard = built.group;
    const shadows = QUALITY[this.look.quality].shadows;
    this.yard.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !(m as unknown as THREE.InstancedMesh).isInstancedMesh) {
        m.castShadow = shadows && m.castShadow !== false;
        m.receiveShadow = true;
      }
    });
    this.scene.add(this.yard);
    this.stats = {
      ...built.stats,
      buildMs: Math.round(performance.now() - t0),
      treegen: TREEGEN_VERSION,
      season: this.look.season,
      age: this.look.age,
      quality: this.look.quality,
      weeds: this.look.weeds,
      seq,
    };
    this.opts.onBuilt?.();
    const fitKey = JSON.stringify(p.site.lot);
    if (fitKey !== this.lastFit) {
      this.lastFit = fitKey;
      if (this.mode === 'orbit') this.fitOrbit(false);
      else this.enterWalk();
    }
    this.frameTimes = [];
  }

  private lotBox() {
    const lot = this.project?.site.lot ?? [
      [0, 0],
      [20, 0],
      [20, 30],
      [0, 30],
    ];
    const [x0, z0, x1, z1] = bbox(lot);
    return {
      x0,
      z0,
      x1,
      z1,
      cx: (x0 + x1) / 2,
      cz: (z0 + z1) / 2,
      size: Math.max(x1 - x0, z1 - z0),
    };
  }

  private fitOrbit(keepAngle: boolean) {
    const b = this.lotBox();
    const phone = this.canvas.clientWidth < 600;
    this.orbit.target.set(b.cx, 0.5, b.cz);
    if (!keepAngle || this.camera.position.y < 3) {
      // fit the lot's bounding circle inside the narrower field of view
      const radius = Math.hypot(b.x1 - b.x0, b.z1 - b.z0) / 2;
      const vfov = (this.camera.fov * Math.PI) / 180;
      const hfov = 2 * Math.atan(Math.tan(vfov / 2) * this.camera.aspect);
      const dist = (radius / Math.sin(Math.min(vfov, hfov) / 2)) * (phone ? 0.74 : 0.85);
      const dir = phone
        ? new THREE.Vector3(-0.2, 0.92, 0.55).normalize()
        : new THREE.Vector3(-0.42, 0.6, 0.85).normalize();
      this.camera.position.set(b.cx + dir.x * dist, dir.y * dist, b.cz + dir.z * dist);
    }
    const sx = b.x1 - b.x0;
    const sz = b.z1 - b.z0;
    const r = Math.max(sx, sz);
    Object.assign(this.sun.shadow.camera, {
      left: -r * 0.8,
      right: r * 0.8,
      top: r * 0.8,
      bottom: -r * 0.8,
      far: 200,
    });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.sunFrame = { cx: b.cx, cz: b.cz, r };
    this.placeSun();
    this.ground.position.x = b.cx;
    this.ground.position.z = b.cz;
    this.orbit.update();
  }

  private enterWalk() {
    const spread = new Map(this.opts.species.map((x) => [x.id, x.size.spread]));
    const s = spawnPoint(
      this.project,
      (p) => this.free(p),
      (id) => spread.get(id) ?? 0.6,
    );
    this.walkPos.set(s.at[0], s.at[1]);
    this.yaw = s.yaw;
    this.pitch = s.pitch;
    this.applyWalkCamera();
  }

  /** Is this spot walkable: inside the lot and outside the house (with a margin)? */
  free(p: Vec2): boolean {
    const proj = this.project;
    if (!proj) return true;
    if (!contains(shapeOf(proj.site.lot), p)) return false;
    const h = proj.site.house?.footprint;
    if (h && contains(shapeOf(grow(h, 0.35)), p)) return false;
    return true;
  }

  private applyWalkCamera() {
    this.camera.position.set(this.walkPos.x, EYE, this.walkPos.y);
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }

  private stepWalk(dt: number) {
    let f = this.move.y;
    let s = this.move.x;
    if (this.keys.has('w') || this.keys.has('arrowup')) f += 1;
    if (this.keys.has('s') || this.keys.has('arrowdown')) f -= 1;
    if (this.keys.has('d')) s += 1;
    if (this.keys.has('a')) s -= 1;
    if (this.keys.has('arrowleft')) this.yaw += dt * 1.6;
    if (this.keys.has('arrowright')) this.yaw -= dt * 1.6;
    const l = Math.hypot(f, s);
    if (l > 1) {
      f /= l;
      s /= l;
    }
    if (l > 0.01) {
      const speed = this.keys.has('shift') ? 3.2 : 1.4;
      const fx = -Math.sin(this.yaw);
      const fz = -Math.cos(this.yaw);
      const dx = (fx * f + Math.cos(this.yaw) * s) * speed * dt;
      const dz = (fz * f - Math.sin(this.yaw) * s) * speed * dt;
      const p = this.walkPos;
      // slide along walls: try both axes, then each axis alone
      if (this.free([p.x + dx, p.y + dz])) p.set(p.x + dx, p.y + dz);
      else if (this.free([p.x + dx, p.y])) p.x += dx;
      else if (this.free([p.x, p.y + dz])) p.y += dz;
    }
    this.applyWalkCamera();
  }

  // ---------- input ----------
  private onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
    if (this.mode !== 'walk' || e.metaKey || e.ctrlKey) return;
    const k = e.key.toLowerCase();
    if (
      ['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift'].includes(k)
    ) {
      this.keys.add(k);
      if (k.startsWith('arrow')) e.preventDefault();
    }
  };
  private onKeyUp = (e: KeyboardEvent) => this.keys.delete(e.key.toLowerCase());
  private onBlur = () => this.keys.clear();
  private onDown = (e: PointerEvent) => {
    this.drag = {
      x: e.clientX,
      y: e.clientY,
      id: e.pointerId,
      moved: 0,
      look: this.mode === 'walk',
    };
    if (this.mode === 'walk') this.canvas.setPointerCapture?.(e.pointerId);
  };
  private onMoveP = (e: PointerEvent) => {
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    d.moved += Math.abs(dx) + Math.abs(dy);
    d.x = e.clientX;
    d.y = e.clientY;
    if (d.look) {
      const k = e.pointerType === 'touch' ? 0.006 : 0.004;
      this.yaw -= dx * k;
      this.pitch = Math.max(-1.2, Math.min(1.2, this.pitch - dy * k));
    }
  };
  private onUp = (e: PointerEvent) => {
    const d = this.drag;
    this.drag = null;
    if (!d || d.id !== e.pointerId || d.moved > 8) return;
    this.opts.onPick(this.pickAt(e.clientX, e.clientY));
  };
  private onCancel = () => (this.drag = null);

  pickAt(clientX: number, clientY: number): PickInfo | null {
    if (!this.yard) return null;
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - r.left) / r.width) * 2 - 1,
      -((clientY - r.top) / r.height) * 2 + 1,
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hits = ray
      .intersectObject(this.yard, true)
      .map((h) => ({ h, info: pickInfoOf(h) }))
      .filter((x) => x.info);
    const first = hits[0];
    if (!first) return null;
    // thin matrix grass shouldn't steal a tap meant for the plant just behind its blades
    if (first.h.object.name.startsWith('carpet:')) {
      const behind = hits.find(
        (x) =>
          !x.h.object.name.startsWith('carpet:') &&
          x.info!.kind === 'plant' &&
          x.h.distance - first.h.distance < 0.6,
      );
      if (behind) return behind.info;
    }
    return first.info;
  }

  /** Page coordinates of a plan point at height y (for tests and labels). */
  screenOf(p: Vec2, y = 0.3): Vec2 | null {
    const v = new THREE.Vector3(p[0], y, p[1]).project(this.camera);
    if (v.z > 1) return null;
    const r = this.canvas.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  }

  // ---------- loop ----------
  private frame = () => {
    const dt = Math.min(0.1, this.clock.getDelta());
    if (this.mode === 'walk') this.stepWalk(dt);
    else this.orbit.update();
    this.renderer.render(this.scene, this.camera);
    const now = performance.now();
    this.frameTimes.push(now);
    while (this.frameTimes.length && now - this.frameTimes[0]! > 2000) this.frameTimes.shift();
  };

  fps(): number {
    const t = this.frameTimes;
    if (t.length < 2) return 0;
    return ((t.length - 1) * 1000) / (t[t.length - 1]! - t[0]!);
  }

  private resize() {
    const el = this.canvas;
    const w = el.clientWidth || 1;
    const h = el.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.fov = w < 600 ? 62 : 50;
    this.camera.updateProjectionMatrix();
  }

  private applyQuality() {
    const q = QUALITY[this.look.quality];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
    this.renderer.shadowMap.enabled = q.shadows;
    this.sun.castShadow = q.shadows;
    this.sun.shadow.mapSize.set(q.shadowMap, q.shadowMap);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
    this.resize();
  }

  private applySeasonSky() {
    const c = SKY[this.look.season];
    this.scene.background = new THREE.Color(c);
    this.scene.fog = new THREE.Fog(c, 70, 170);
    (this.ground.material as THREE.MeshStandardMaterial).color.set(
      this.look.season === 'winter'
        ? '#a9a690'
        : this.look.season === 'fall'
          ? '#8f9a5c'
          : '#86a866',
    );
    this.sun.intensity = this.look.season === 'winter' ? 1.6 : 2.4;
  }

  private hook() {
    return {
      ready: () => !!this.yard,
      stats: () => this.stats,
      /** Colours of the instanced plant materials (tests check the seasonal tint). */
      plantColours: () => {
        const out: string[] = [];
        this.yard?.traverse((o) => {
          const im = o as THREE.InstancedMesh;
          if (!im.isInstancedMesh) return;
          const m = im.material as THREE.MeshStandardMaterial;
          if (m.color) out.push(`${im.name}:${m.color.getHexString()}`);
        });
        return out;
      },
      fps: () => this.fps(),
      mode: () => this.mode,
      camera: () => ({
        x: this.camera.position.x,
        y: this.camera.position.y,
        z: this.camera.position.z,
        yaw: this.yaw,
      }),
      info: () => ({
        calls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        geometries: this.renderer.info.memory.geometries,
        textures: this.renderer.info.memory.textures,
        heapMB:
          Math.round(
            (((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory
              ?.usedJSHeapSize ?? 0) /
              1048576) *
              10,
          ) / 10,
      }),
      /**
       * Render `n` frames back to back, waiting for the GPU after each (1-pixel read), and
       * return the achievable frames per second. Headless browsers throttle
       * requestAnimationFrame, so this is the honest speed measure for tests.
       */
      bench: (n = 30) => {
        const gl = this.renderer.getContext();
        const px = new Uint8Array(4);
        const t0 = performance.now();
        for (let i = 0; i < n; i++) {
          if (this.mode === 'walk') this.stepWalk(1 / 60);
          else this.orbit.update();
          this.renderer.render(this.scene, this.camera);
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        }
        const ms = (performance.now() - t0) / n;
        return { msPerFrame: Math.round(ms * 100) / 100, fps: Math.round(10000 / ms) / 10 };
      },
      screenOf: (p: Vec2, y?: number) => this.screenOf(p, y),
      /** The current frame as a PNG data URL (rendered and read in the same task). */
      snapshot: () => {
        this.renderer.render(this.scene, this.camera);
        return this.canvas.toDataURL('image/png');
      },
      pickAt: (x: number, y: number) => this.pickAt(x, y),
      free: (p: Vec2) => this.free(p),
      /** Stand at a plan point facing `yaw` (walk mode). */
      walkTo: (x: number, z: number, yaw = 0, pitch = 0) => {
        this.setMode('walk');
        if (this.free([x, z])) this.walkPos.set(x, z);
        this.yaw = yaw;
        this.pitch = pitch;
        this.applyWalkCamera();
      },
      setOrbit: (azimuth: number, polar: number) => {
        const t = this.orbit.target;
        const r = this.camera.position.distanceTo(t);
        this.camera.position.set(
          t.x + r * Math.sin(polar) * Math.sin(azimuth),
          t.y + r * Math.cos(polar),
          t.z + r * Math.sin(polar) * Math.cos(azimuth),
        );
        this.orbit.update();
      },
    };
  }
}

/** Distance from a point to a polygon's outline. */
export function distToOutline(q: Vec2, poly: Vec2[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const vx = b[0] - a[0];
    const vy = b[1] - a[1];
    const l2 = vx * vx + vy * vy || 1;
    const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * vx + (q[1] - a[1]) * vy) / l2));
    best = Math.min(best, Math.hypot(q[0] - a[0] - vx * t, q[1] - a[1] - vy * t));
  }
  return best;
}

/**
 * Where Walk starts: on open ground (lawn, path or paving; never inside a bed, drift,
 * matrix or a plant's crown) about 3 m off the edge of the biggest bed, at least
 * 1 m from the house and the lot edge, with the house out of the way, facing the bed's
 * middle and looking slightly down. Falls back to the old rules when nothing qualifies.
 */
export function spawnPoint(
  p: Project | null,
  free: (q: Vec2) => boolean,
  spreadOf: (speciesId: string) => number = () => 0.6,
): { at: Vec2; yaw: number; pitch: number } {
  const lot = p?.site.lot ?? [
    [0, 0],
    [20, 0],
    [20, 30],
    [0, 30],
  ];
  const [x0, z0, x1, z1] = bbox(lot);
  const house = p?.site.house?.footprint;
  const houseShape = house ? shapeOf(grow(house, 1)) : null;
  const clear = (q: Vec2) => {
    if (!free(q) || (houseShape && contains(houseShape, q))) return false;
    // 1 m clearance all round: inside the lot and off the house
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const r: Vec2 = [q[0] + Math.cos(a), q[1] + Math.sin(a)];
      if (!free(r)) return false;
    }
    return true;
  };
  const pl = p?.planting;
  const beds = (pl?.beds ?? []).map((b) => b.polygon);
  const areas = beds.map((b) => area(shapeOf(b)));
  // everything planted: beds, drifts, matrix fills and rain gardens (grass clumps live here)
  const plantedShapes = [
    ...beds,
    ...(pl?.drifts ?? []).map((d) => d.polygon),
    ...(pl?.matrix ?? []).map((m) => m.polygon),
    ...(pl?.rainGardens ?? []).map((r) => r.polygon),
  ].map((poly) => shapeOf(poly));
  // single plants, shrubs, trees, scatter points and objects: centre + clear radius
  const crowns: [Vec2, number][] = [
    ...(pl?.plants ?? []).map((x) => [x.at, spreadOf(x.speciesId) / 2] as [Vec2, number]),
    ...(pl?.woody ?? []).map(
      (x) => [x.at, (x.crownDiameter ?? spreadOf(x.speciesId)) / 2] as [Vec2, number],
    ),
    ...(pl?.scatter ?? []).flatMap((x) =>
      x.points.map((q) => [q, spreadOf(x.speciesId) / 2] as [Vec2, number]),
    ),
    ...(p?.site.existingTrees ?? [])
      .filter((t) => !t.remove)
      // stand clear of the trunk, not the whole canopy
      .map((t) => [t.at, Math.min(1.2, t.crownDiameter / 4)] as [Vec2, number]),
    ...(p?.objects ?? []).filter((o) => o.at).map((o) => [o.at!, 0.9] as [Vec2, number]),
  ];
  const openGround = (q: Vec2) =>
    !plantedShapes.some((s) => contains(s, q)) &&
    crowns.every(([c, r]) => Math.hypot(q[0] - c[0], q[1] - c[1]) >= r + 0.6);

  let target: Vec2 = [(x0 + x1) / 2, (z0 + z1) / 2];
  let radius = 3;
  let main: Vec2[] | null = null;
  if (beds.length) {
    const i = areas.indexOf(Math.max(...areas));
    main = beds[i]!;
    const [bx0, bz0, bx1, bz1] = bbox(main);
    target = [(bx0 + bx1) / 2, (bz0 + bz1) / 2];
    radius = Math.max(1.5, Math.min(bx1 - bx0, bz1 - bz0) / 2);
  }
  const nearHouse = house ? shapeOf(grow(house, 3)) : null;
  const viewBlocked = (q: Vec2) => {
    if (!house) return false;
    const hs = shapeOf(house);
    for (let t = 0.05; t < 1; t += 0.05)
      if (contains(hs, [q[0] + (target[0] - q[0]) * t, q[1] + (target[1] - q[1]) * t])) return true;
    return false;
  };
  const score = (q: Vec2, a: number, strict: boolean): number | null => {
    if (!clear(q) || viewBlocked(q)) return null;
    if (strict && !openGround(q)) return null;
    let sc = 0;
    if (main) {
      const edge = distToOutline(q, main);
      // about 3 m off the bed edge: close enough to read the planting, far enough that
      // tall grasses at the edge don't fill the lower half of the view
      sc += 10 - Math.abs(edge - 3) * 2;
    } else sc += 10 - Math.abs(Math.hypot(q[0] - target[0], q[1] - target[1]) - 6);
    if (!strict && !plantedShapes.some((s) => contains(s, q))) sc += 3;
    if (nearHouse && contains(nearHouse, q)) sc -= 4; // keep the wall out of the view
    if (house) {
      // and out of the edges of the view: look along +-25 degrees for the house
      const hs = shapeOf(house);
      const yaw0 = Math.atan2(target[0] - q[0], target[1] - q[1]);
      for (const off of [-0.45, 0.45])
        for (let r = 1; r <= 8; r += 1) {
          const a2 = yaw0 + off;
          if (contains(hs, [q[0] + Math.sin(a2) * r, q[1] + Math.cos(a2) * r])) {
            sc -= 3;
            break;
          }
        }
    }
    return sc + Math.cos(a) * 0.5; // slight preference for the street (south) side
  };
  let best = null as { at: Vec2; score: number } | null;
  for (const strict of [true, false]) {
    for (let d = 0.5; d <= 10; d += 0.5)
      for (let k = 0; k < 36; k++) {
        const a = (k / 36) * Math.PI * 2;
        const q: Vec2 = [
          target[0] + Math.sin(a) * (radius + d),
          target[1] + Math.cos(a) * (radius + d),
        ];
        const sc = score(q, a, strict);
        if (sc !== null && (!best || sc > best.score)) best = { at: q, score: sc };
      }
    if (best) break;
  }
  const at: Vec2 = best?.at ?? [(x0 + x1) / 2, z1 - 1.5];
  const dx = target[0] - at[0];
  const dz = target[1] - at[1];
  const yaw = best ? Math.atan2(-dx, -dz) : 0;
  return { at, yaw, pitch: -0.1 };
}

/** Dispose geometries/materials created for one build (TreeGen cache entries are shared). */
function disposeOwned(g: THREE.Object3D) {
  const shared = new Set<unknown>();
  for (const c of plantCache.values())
    c.traverse((m) => {
      const mesh = m as THREE.Mesh;
      if (mesh.isMesh) {
        shared.add(mesh.geometry);
        for (const mm of [mesh.material].flat()) shared.add(mm);
      }
    });
  g.traverse((m) => {
    const mesh = m as THREE.Mesh;
    if (!mesh.isMesh && !(m as THREE.Line).isLine) return;
    if (!shared.has(mesh.geometry) && !mesh.geometry.userData?.shared) mesh.geometry.dispose();
    for (const mm of [mesh.material].flat())
      if (!shared.has(mm) && !(mm as THREE.Material).userData?.shared)
        (mm as THREE.Material).dispose();
    if ((m as THREE.InstancedMesh).isInstancedMesh) (m as THREE.InstancedMesh).dispose();
  });
}
