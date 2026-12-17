import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Project } from '@fstg/schemas';
import { contextFromPack, validate } from '@fstg/engine';
import { buildYard } from '@fstg/render3d';
import { treegenPlant, TREEGEN_VERSION } from '@fstg/render3d/treegen';
import { objects, rules, species } from '@fstg/region-us-mi-se';
import demo from './demo-yard.json';
import './demo3d.css';

const project = demo as unknown as Project;
const ctx = contextFromPack(species, rules);
const report = validate(project, ctx);

const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `
  <canvas id="view" aria-label="3D view of the demo yard"></canvas>
  <aside class="panel">
    <h1>Four Seasons Total Gardening</h1>
    <p class="sub">Phase 0 demo: an invented yard, built with commands and drawn with TreeGen plants.</p>
    <dl id="totals"></dl>
    <p class="hint">Drag to orbit, pinch or scroll to zoom.</p>
  </aside>`;

const t = report.totals!;
const count = (sev: string) => report.issues.filter((i) => i.severity === sev).length;
const fmt = (n: number) => n.toLocaleString('en-US');
document.querySelector('#totals')!.innerHTML = `
  <dt>Plants</dt><dd>${fmt(t.units.plug)} plugs, ${fmt(t.units.bulb)} bulbs, ${fmt(t.units.shrub + t.units.tree)} shrubs/trees</dd>
  <dt>Cost</dt><dd>$${fmt(Math.round(t.cost.low))} to $${fmt(Math.round(t.cost.high))}</dd>
  <dt>Beds</dt><dd>${t.areas.beds.toFixed(0)} m²</dd>
  <dt>Checks</dt><dd>${count('error')} errors, ${count('warning')} warnings</dd>`;

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
const scene = new THREE.Scene();
scene.background = new THREE.Color('#cfe3ef');
scene.fog = new THREE.Fog('#cfe3ef', 60, 140);
scene.add(new THREE.HemisphereLight('#eaf4ff', '#5d6b3a', 1.6));
const sun = new THREE.DirectionalLight('#fff3dc', 2.2);
sun.position.set(-20, 30, 25);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.04;
Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20 });
sun.target.position.set(12, 0, 9);
scene.add(sun, sun.target);

const ground = new THREE.Mesh(
  new THREE.CircleGeometry(120, 48).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ color: '#86a866', roughness: 1 }),
);
ground.position.set(12, -0.02, 9);
ground.receiveShadow = true;
scene.add(ground);

// Build plants after the first paint so the page shows up before the heavy TreeGen work.
let stats: ReturnType<typeof buildYard>['stats'] | null = null;
setTimeout(() => {
  const t0 = performance.now();
  const built = buildYard(project, species, objects, {
    createPlant: treegenPlant,
    maxPerItem: 24,
    maxPerMatrix: 90,
  });
  built.group.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) o.castShadow = true;
  });
  scene.add(built.group);
  stats = { ...built.stats, buildMs: Math.round(performance.now() - t0) } as typeof built.stats;
  frames = 0;
}, 30);

let frames = 0;
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 400);
const controls = new OrbitControls(camera, canvas);
controls.target.set(11, 1, 10);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.48;

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  const phone = w < 600;
  // portrait phones: wider lens and a higher, centred view so the whole lot fits
  camera.fov = phone ? 60 : 45;
  controls.target.set(phone ? 12 : 11, phone ? 0 : 1, phone ? 10 : 10);
  if (phone) camera.position.set(12, 38, 48);
  else camera.position.set(-3, 15, 33);
  camera.updateProjectionMatrix();
  controls.update();
}
window.addEventListener('resize', resize);
resize();

renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
  frames++;
  (window as unknown as { __fstgFrames: number }).__fstgFrames = frames;
  if (stats && frames === 3) {
    (window as unknown as { __fstg: unknown }).__fstg = {
      ready: true,
      treegen: TREEGEN_VERSION,
      stats,
      totals: t,
      errors: count('error'),
    };
  }
});
