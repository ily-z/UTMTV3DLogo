import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { LOGO_DATA } from './logoData.js';

const LOGO_PNG = './utm%20tv%20Logo%20outlined.png';
const SCALE = LOGO_DATA.scale;
const IMG = LOGO_DATA.size;
const HALF = IMG / 2;

/* ------------------------------------------------------------------ *
 *  Device profiling — pick a cheap rendering tier on weak hardware.   *
 * ------------------------------------------------------------------ */
const ua = navigator.userAgent || '';
const isMobile =
  /Android|iPhone|iPad|iPod|Mobile|Silk|Kindle/i.test(ua) ||
  (navigator.maxTouchPoints > 1 && window.matchMedia('(pointer: coarse)').matches);
const lowCpu = typeof navigator.hardwareConcurrency === 'number' && navigator.hardwareConcurrency <= 4;
const lowMem = typeof navigator.deviceMemory === 'number' && navigator.deviceMemory <= 4;
const potato = isMobile || lowCpu || lowMem;

const QUALITY = potato
  ? { pixelRatioCap: 1, antialias: false, envMap: false, doubleSide: false, maxAnisotropy: 1, curveSegments: 4, bevelSegments: 1, extraLights: false }
  : { pixelRatioCap: 1.5, antialias: true, envMap: true, doubleSide: true, maxAnisotropy: 4, curveSegments: 8, bevelSegments: 2, extraLights: true };

const SIDE = QUALITY.doubleSide ? THREE.DoubleSide : THREE.FrontSide;
const dpr = () => window.devicePixelRatio || 1;

/* ------------------------------------------------------------------ *
 *  Renderer — single forward pass, no post-processing.                *
 * ------------------------------------------------------------------ */
const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: QUALITY.antialias,
  powerPreference: 'high-performance',
  stencil: false,
  depth: true,
});
renderer.setClearColor(0xffffff, 1);
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.25;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = !potato;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

/* Adaptive resolution scaling — drops render scale if the GPU stalls. */
let renderScale = QUALITY.pixelRatioCap;
const MIN_SCALE = potato ? 0.5 : 0.6;
const MAX_SCALE = QUALITY.pixelRatioCap;
function applyRenderScale() {
  renderer.setPixelRatio(Math.min(dpr(), renderScale));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
}
applyRenderScale();

/* ------------------------------------------------------------------ *
 *  Scene + camera                                                     *
 * ------------------------------------------------------------------ */
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xffffff);

const camera = new THREE.PerspectiveCamera(32, window.innerWidth / window.innerHeight, 0.1, 600);
camera.position.set(0, 0.9, 23);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.075;
controls.minDistance = 13;
controls.maxDistance = 42;
controls.minPolarAngle = Math.PI * 0.18;
controls.maxPolarAngle = Math.PI * 0.82;
controls.autoRotate = true;
controls.autoRotateSpeed = 0.55;
controls.target.set(0, 0.35, 0);

/* ------------------------------------------------------------------ *
 *  Tiny built-in tween engine — replaces anime.js (no CDN dependency).*
 * ------------------------------------------------------------------ */
const Easings = {
  linear: (t) => t,
  easeOutCubic: (t) => 1 - Math.pow(1 - t, 3),
  easeOutExpo: (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  easeInOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  easeOutElastic: (t) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    const p = 0.6;
    return Math.pow(2, -10 * t) * Math.sin(((t - p / 4) * (2 * Math.PI)) / p) + 1;
  },
};

const tweens = [];
function tween(target, props, { duration = 1000, delay = 0, easing = Easings.easeOutCubic, onComplete } = {}) {
  const keys = Object.keys(props);
  const from = {};
  for (const k of keys) from[k] = target[k];
  tweens.push({ target, keys, from, to: props, start: performance.now() + delay, duration, easing, onComplete });
}
function updateTweens(now) {
  for (let i = tweens.length - 1; i >= 0; i--) {
    const a = tweens[i];
    const elapsed = now - a.start;
    if (elapsed < 0) continue;
    const p = a.duration <= 0 ? 1 : Math.min(elapsed / a.duration, 1);
    const e = a.easing(p);
    for (const k of a.keys) a.target[k] = a.from[k] + (a.to[k] - a.from[k]) * e;
    if (p >= 1) {
      tweens.splice(i, 1);
      if (a.onComplete) a.onComplete();
    }
  }
}

/* ------------------------------------------------------------------ *
 *  Motion state                                                       *
 * ------------------------------------------------------------------ */
const motion = { scale: 0.7, spin: Math.PI * 0.85, glow: 1 };
const pointerTarget = { x: 0, y: 0 };
const pointer = { x: 0, y: 0 };

window.addEventListener(
  'pointermove',
  (event) => {
    pointerTarget.x = (event.clientX / window.innerWidth) * 2 - 1;
    pointerTarget.y = (event.clientY / window.innerHeight) * 2 - 1;
  },
  { passive: true }
);

/* ------------------------------------------------------------------ *
 *  Custom HDR "building" environment — a procedurally built room      *
 *  shell with recessed ceiling lights, a lit window facade and side   *
 *  windows, rendered once into a PMREM cubemap. Glossy surfaces then  *
 *  reflect the lights and architecture of the building.               *
 * ------------------------------------------------------------------ */
function hdrColor(color, intensity) {
  const c = new THREE.Color(color);
  c.multiplyScalar(intensity);
  return c;
}

function basicMat(color, intensity = 1, side = THREE.DoubleSide) {
  return new THREE.MeshBasicMaterial({ color: hdrColor(color, intensity), side });
}

function envPanel(w, h, color, intensity, pos, rotX = 0, rotY = 0, rotZ = 0) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), basicMat(color, intensity));
  mesh.position.set(pos[0], pos[1], pos[2]);
  mesh.rotation.set(rotX, rotY, rotZ);
  return mesh;
}

function buildBuildingEnvironment() {
  const env = new THREE.Scene();
  const W = 44, H = 15, D = 44, FLOOR_Y = -8;

  // Architectural shell (inside-out box).
  const shell = new THREE.Mesh(
    new THREE.BoxGeometry(W, H, D),
    new THREE.MeshBasicMaterial({ color: 0x141a22, side: THREE.BackSide })
  );
  shell.position.y = FLOOR_Y + H / 2;
  env.add(shell);

  // Floor + ceiling.
  env.add(envPanel(W, D, 0x2a323c, 1.0, [0, FLOOR_Y + 0.02, 0], -Math.PI / 2));
  env.add(envPanel(W, D, 0xb9c2cd, 1.0, [0, FLOOR_Y + H - 0.02, 0], Math.PI / 2));

  // Recessed ceiling light grid — crisp highlights reflected in the crystal.
  const gridX = 5, gridZ = 5;
  const cellX = (W * 0.9) / gridX, cellZ = (D * 0.9) / gridZ;
  for (let ix = 0; ix < gridX; ix++) {
    for (let iz = 0; iz < gridZ; iz++) {
      const x = (ix - (gridX - 1) / 2) * cellX;
      const z = (iz - (gridZ - 1) / 2) * cellZ;
      env.add(envPanel(cellX * 0.62, cellZ * 0.62, 0xfff4e2, 9.0, [x, FLOOR_Y + H - 0.06, z], Math.PI / 2));
    }
  }

  // Thin bright accent strips along the ceiling rim.
  env.add(envPanel(W * 0.96, 0.12, 0xffffff, 6.0, [0, FLOOR_Y + H - 0.04, D / 2 - 0.1], Math.PI / 2));
  env.add(envPanel(W * 0.96, 0.12, 0xffffff, 6.0, [0, FLOOR_Y + H - 0.04, -D / 2 + 0.1], Math.PI / 2));
  env.add(envPanel(D * 0.96, 0.12, 0xffffff, 6.0, [W / 2 - 0.1, FLOOR_Y + H - 0.04, 0], Math.PI / 2, Math.PI / 2));
  env.add(envPanel(D * 0.96, 0.12, 0xffffff, 6.0, [-W / 2 + 0.1, FLOOR_Y + H - 0.04, 0], Math.PI / 2, -Math.PI / 2));

  // Back "facade" wall: grid of windows, some lit, some dark — building structure.
  const wallZ = -D / 2 + 0.1;
  const facade = new THREE.Mesh(new THREE.PlaneGeometry(W, H), basicMat(0x1d242e, 1.0, THREE.FrontSide));
  facade.position.set(0, FLOOR_Y + H / 2, wallZ);
  env.add(facade);

  const cols = 6, rows = 3;
  const cellW = W / cols, cellH = H / rows;
  const winW = cellW * 0.62, winH = cellH * 0.55;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = (c - (cols - 1) / 2) * cellW;
      const y = FLOOR_Y + (r + 0.5) * cellH;
      const lit = (r + c) % 3 !== 0;
      const intensity = lit ? 7.5 : 1.2;
      const color = lit ? (c % 2 ? 0xdfe9ff : 0xfff0d8) : 0x232c38;
      env.add(envPanel(winW, winH, color, intensity, [x, y, wallZ + 0.06]));
    }
  }

  // Large side windows.
  env.add(envPanel(D * 0.5, H * 0.55, 0xeaf2ff, 5.5, [-W / 2 + 0.06, FLOOR_Y + H * 0.55, 0], 0, Math.PI / 2));
  env.add(envPanel(D * 0.5, H * 0.55, 0xfff0da, 5.0, [W / 2 - 0.06, FLOOR_Y + H * 0.55, 0], 0, -Math.PI / 2));

  return env;
}

if (QUALITY.envMap) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envScene = buildBuildingEnvironment();
  scene.environment = pmrem.fromScene(envScene, 0.03).texture;
  pmrem.dispose();
  envScene.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
}

/* ------------------------------------------------------------------ *
 *  Lighting — small fixed rig + real-time area lights (softboxes      *
 *  and window lights whose reflections slide across the crystal).     *
 * ------------------------------------------------------------------ */
scene.add(new THREE.HemisphereLight(0xffffff, 0xe6eef7, QUALITY.envMap ? 0.85 : 1.1));

const key = new THREE.DirectionalLight(0xfff8f2, 0.85);
key.position.set(5, 9, 9);
scene.add(key);

if (QUALITY.extraLights) {
  const rim = new THREE.DirectionalLight(0xd6e8ff, 0.45);
  rim.position.set(-10, 5, -6);
  scene.add(rim);

  RectAreaLightUniformsLib.init();

  // Overhead softbox — the dominant moving reflection.
  const keyArea = new THREE.RectAreaLight(0xfff4e2, 3.0, 14, 8);
  keyArea.position.set(0, 13, 4);
  keyArea.lookAt(0, 0, 0);
  scene.add(keyArea);

  // Window lights on both sides of the "building".
  const leftWindow = new THREE.RectAreaLight(0xdfe9ff, 2.0, 6, 12);
  leftWindow.position.set(-15, 5, 5);
  leftWindow.lookAt(0, 0, 0);
  scene.add(leftWindow);

  const rightWindow = new THREE.RectAreaLight(0xffe9cf, 2.0, 6, 12);
  rightWindow.position.set(15, 5, 3);
  rightWindow.lookAt(0, 0, 0);
  scene.add(rightWindow);
}

/* Soft contact shadow on a transparent ground plane. */
let shadowGround = null;
if (!potato) {
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 50;
  key.shadow.camera.left = -12;
  key.shadow.camera.right = 12;
  key.shadow.camera.top = 12;
  key.shadow.camera.bottom = -12;

  shadowGround = new THREE.Mesh(
    new THREE.PlaneGeometry(140, 140),
    new THREE.ShadowMaterial({ opacity: 0.16 })
  );
  shadowGround.rotation.x = -Math.PI / 2;
  shadowGround.position.y = -5.1;
  shadowGround.receiveShadow = true;
  scene.add(shadowGround);
}

/* ------------------------------------------------------------------ *
 *  Build the logo from the traced PNG silhouettes                     *
 * ------------------------------------------------------------------ */
const logo = new THREE.Group();
scene.add(logo);

const emissiveMaterials = []; // materials whose emissiveIntensity pulses with `glow`

function signedArea(loop) {
  let a = 0;
  for (let i = 0; i < loop.length; i++) {
    const [x1, y1] = loop[i];
    const [x2, y2] = loop[(i + 1) % loop.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

function roundCorners(loop, radius = 0.05, minTurnDeg = 15) {
  const n = loop.length;
  if (n < 3 || radius <= 0) return loop.slice();

  const pts = loop.map(([x, y]) => ({ x, y }));
  const out = [];

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
  const len = (v) => Math.hypot(v.x, v.y);
  const norm = (v) => {
    const l = len(v) || 1;
    return { x: v.x / l, y: v.y / l };
  };
  const dot = (a, b) => a.x * b.x + a.y * b.y;

  function lineIntersect(p1, d1, p2, d2) {
    const den = d1.x * d2.y - d1.y * d2.x;
    if (Math.abs(den) < 1e-12) return null;
    const t = ((p2.x - p1.x) * d2.y - (p2.y - p1.y) * d2.x) / den;
    return { x: p1.x + t * d1.x, y: p1.y + t * d1.y };
  }

  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const cur = pts[i];
    const next = pts[(i + 1) % n];

    const inVec = sub(cur, prev);
    const outVec = sub(next, cur);
    const len1 = len(inVec);
    const len2 = len(outVec);
    if (len1 < 1e-12 || len2 < 1e-12) {
      out.push([cur.x, cur.y]);
      continue;
    }

    const dIn = norm(inVec);
    const dOut = norm(outVec);

    const turn = Math.acos(clamp(dot(dIn, dOut), -1, 1));
    const turnDeg = (turn * 180) / Math.PI;
    if (turnDeg < minTurnDeg || Math.PI - turn < 1e-6) {
      out.push([cur.x, cur.y]);
      continue;
    }

    const a = { x: -dIn.x, y: -dIn.y };
    const b = { x: dOut.x, y: dOut.y };

    let t = radius * Math.tan(turn / 2);
    const tMax = 0.45 * Math.min(len1, len2);
    if (t > tMax) t = tMax;
    if (t < 1e-9) {
      out.push([cur.x, cur.y]);
      continue;
    }

    const rEff = t / Math.tan(turn / 2);
    const t1 = { x: cur.x + a.x * t, y: cur.y + a.y * t };
    const t2 = { x: cur.x + b.x * t, y: cur.y + b.y * t };

    const perp1 = { x: -dIn.y, y: dIn.x };
    const perp2 = { x: -dOut.y, y: dOut.x };
    const center = lineIntersect(t1, perp1, t2, perp2);
    if (!center) {
      out.push([cur.x, cur.y]);
      continue;
    }

    const a1 = Math.atan2(t1.y - center.y, t1.x - center.x);
    const a2 = Math.atan2(t2.y - center.y, t2.x - center.x);
    let sweep = a2 - a1;
    while (sweep <= -Math.PI) sweep += 2 * Math.PI;
    while (sweep > Math.PI) sweep -= 2 * Math.PI;

    const arcRadius = Math.hypot(t1.x - center.x, t1.y - center.y) || rEff;
    const k = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 4)));

    out.push([t1.x, t1.y]);
    for (let s = 1; s < k; s++) {
      const ang = a1 + (sweep * s) / k;
      out.push([center.x + arcRadius * Math.cos(ang), center.y + arcRadius * Math.sin(ang)]);
    }
    out.push([t2.x, t2.y]);
  }

  return out;
}

function perpDist(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-24) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function rdp(points, eps) {
  if (points.length < 3) return points.slice();
  const end = points.length - 1;
  let dmax = 0;
  let index = 0;
  for (let i = 1; i < end; i++) {
    const d = perpDist(points[i], points[0], points[end]);
    if (d > dmax) {
      dmax = d;
      index = i;
    }
  }
  if (dmax > eps) {
    const a = rdp(points.slice(0, index + 1), eps);
    const b = rdp(points.slice(index), eps);
    return a.slice(0, -1).concat(b);
  }
  return [points[0], points[end]];
}

function simplifyClosed(loop, eps) {
  const closed = loop.concat([loop[0]]);
  const simp = rdp(closed, eps);
  simp.pop();
  const out = [];
  for (const p of simp) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 1e-9) out.push(p);
  }
  if (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 1e-9) {
    out.pop();
  }
  return out;
}

const SIMPLIFY_EPS = 0.02;

function loopToShape(loop, roundRadius = 0, simplifyEps = SIMPLIFY_EPS) {
  const oriented = signedArea(loop) < 0 ? [...loop].reverse() : loop;
  let pts = simplifyEps > 0 ? simplifyClosed(oriented, simplifyEps) : oriented;
  if (roundRadius > 0) pts = roundCorners(pts, roundRadius);
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
  shape.closePath();
  return shape;
}

function applyWorldUV(geo) {
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    uv.setXY(i, (x * SCALE + HALF) / IMG, 0.5 + (y * SCALE) / IMG);
  }
  uv.needsUpdate = true;
}

// Crystal-glass outline — original brand navy (#00273F), glossy clearcoated PBR.
const crystalNavy = new THREE.MeshPhysicalMaterial({
  color: 0x00273f,
  roughness: 0.16,
  metalness: 0.0,
  clearcoat: 1.0,
  clearcoatRoughness: 0.08,
  reflectivity: 0.6,
  envMapIntensity: QUALITY.envMap ? 1.35 : 0.5,
  side: SIDE,
});

function buildLogo(logoTexture) {
  logoTexture.colorSpace = THREE.SRGBColorSpace;
  logoTexture.anisotropy = Math.min(QUALITY.maxAnisotropy, renderer.capabilities.getMaxAnisotropy());

  const coloredAcrylic = new THREE.MeshPhysicalMaterial({
    map: logoTexture,
    color: 0xffffff,
    roughness: 0.2,
    metalness: 0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.1,
    envMapIntensity: QUALITY.envMap ? 1.2 : 0.5,
    emissive: 0xffffff,
    emissiveMap: logoTexture,
    emissiveIntensity: 0.16,
    side: SIDE,
  });

  const whiteAcrylic = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.24,
    metalness: 0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.1,
    envMapIntensity: QUALITY.envMap ? 1.05 : 0.4,
    emissive: 0xffffff,
    emissiveIntensity: 0.18,
    side: SIDE,
  });

  emissiveMaterials.push(coloredAcrylic, whiteAcrylic);
  coloredAcrylic.userData.baseEmissive = 0.16;
  whiteAcrylic.userData.baseEmissive = 0.18;

  const { curveSegments, bevelSegments } = QUALITY;

const CORNER_RADIUS = 0.06;

  // 1) Crystal-navy badge body — keep the original crisp outline.
  const baseGeo = new THREE.ExtrudeGeometry(loopToShape(LOGO_DATA.base[0], CORNER_RADIUS), {
    depth: 1.05,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.05,
    bevelSegments,
    curveSegments,
  });
  baseGeo.computeBoundingBox();
  const baseCenterZ = (baseGeo.boundingBox.min.z + baseGeo.boundingBox.max.z) / 2;
  baseGeo.translate(0, 0, -baseCenterZ);
  baseGeo.computeBoundingBox();
  const baseFrontZ = baseGeo.boundingBox.max.z;

  const baseMesh = new THREE.Mesh(baseGeo, crystalNavy);
  baseMesh.castShadow = !potato;
  baseMesh.receiveShadow = !potato;
  logo.add(baseMesh);

  // 2) Colored + white layers raised on the face.
  const overlayMeshes = [];
  const addOverlay = (loops, material, depth, bevel, lift) => {
    for (const loop of loops) {
      const geo = new THREE.ExtrudeGeometry(loopToShape(loop), {
        depth,
        bevelEnabled: true,
        bevelThickness: bevel,
        bevelSize: bevel,
        bevelSegments,
        curveSegments,
      });
      applyWorldUV(geo);
      geo.computeBoundingBox();
      geo.translate(0, 0, baseFrontZ + lift - geo.boundingBox.min.z);
      const mesh = new THREE.Mesh(geo, material);
      mesh.castShadow = !potato;
      mesh.receiveShadow = !potato;
      logo.add(mesh);
      overlayMeshes.push(mesh);
    }
  };

  addOverlay(LOGO_DATA.colored, coloredAcrylic, 0.34, 0.035, -0.02);
  addOverlay(LOGO_DATA.white, whiteAcrylic, 0.28, 0.03, -0.02);

  runIntro(overlayMeshes);
}

/* ------------------------------------------------------------------ *
 *  Assets                                                             *
 * ------------------------------------------------------------------ */
const loading = document.getElementById('loading');
function hideLoading() {
  if (!loading) return;
  loading.classList.add('hidden');
  setTimeout(() => loading.remove(), 450);
}

/* ------------------------------------------------------------------ *
 *  Intro + idle motion                                                *
 * ------------------------------------------------------------------ */
let idleStarted = false;
let idleStart = 0;
const idleOffset = { floatY: 0, glow: 0 };

function runIntro(overlayMeshes) {
  hideLoading();

  for (const mesh of overlayMeshes) mesh.position.z = -7;

  tween(motion, { scale: 1 }, { duration: 1800, easing: Easings.easeOutElastic });
  tween(motion, { spin: 0 }, { duration: 2200, easing: Easings.easeOutExpo });
  tween(renderer, { toneMappingExposure: 1.0 }, { duration: 1600, easing: Easings.easeOutCubic });

  const stagger = potato ? 12 : 28;
  overlayMeshes.forEach((mesh, i) => {
    tween(mesh.position, { z: 0 }, { duration: 1200, delay: i * stagger, easing: Easings.easeOutCubic });
  });

  setTimeout(startIdle, 1500);
}

function startIdle() {
  if (idleStarted) return;
  idleStarted = true;
  idleStart = performance.now();
}

/* ------------------------------------------------------------------ *
 *  Texture loading with lightweight fallback                          *
 * ------------------------------------------------------------------ */
new THREE.TextureLoader().load(
  LOGO_PNG,
  (tex) => buildLogo(tex),
  undefined,
  (err) => {
    console.warn('Could not load logo PNG, using fallback gradient.', err);
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 8;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 512, 0);
    g.addColorStop(0.0, '#1a5fd0');
    g.addColorStop(0.34, '#25c4e0');
    g.addColorStop(0.52, '#ffd21f');
    g.addColorStop(0.7, '#ffa800');
    g.addColorStop(1.0, '#ff3d1e');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 8);
    buildLogo(new THREE.CanvasTexture(c));
  }
);

/* ------------------------------------------------------------------ *
 *  Render loop — single pass, adaptive resolution, pauses when hidden *
 * ------------------------------------------------------------------ */
let rafId = 0;
let running = true;

// FPS-based adaptive resolution.
let fpsFrames = 0;
let fpsLast = performance.now();

function updateAdaptiveResolution(now) {
  fpsFrames++;
  const elapsed = now - fpsLast;
  if (elapsed < 1000) return;
  const fps = (fpsFrames * 1000) / elapsed;
  fpsFrames = 0;
  fpsLast = now;
  if (fps < 45 && renderScale > MIN_SCALE) {
    renderScale = Math.max(MIN_SCALE, renderScale - 0.25);
    applyRenderScale();
  } else if (fps > 58 && renderScale < MAX_SCALE) {
    renderScale = Math.min(MAX_SCALE, renderScale + 0.25);
    applyRenderScale();
  }
}

function animate(now) {
  rafId = requestAnimationFrame(animate);

  updateTweens(now);

  // Smoothed pointer parallax (cheap lerp, no spring tween).
  pointer.x += (pointerTarget.x - pointer.x) * 0.08;
  pointer.y += (pointerTarget.y - pointer.y) * 0.08;

  // Idle float + glow (procedural, no extra tween bookkeeping).
  let floatY = 0;
  let glow = motion.glow;
  if (idleStarted) {
    const t = (now - idleStart) / 1000;
    floatY = Math.sin((t * Math.PI * 2) / 3.6) * 0.09;
    glow = 1 + 0.35 * (0.5 + 0.5 * Math.sin((t * Math.PI * 2) / 5.2));
  }

  logo.scale.setScalar(motion.scale);
  logo.position.y = floatY;
  logo.rotation.y = motion.spin + pointer.x * 0.18;
  logo.rotation.x = -pointer.y * 0.12;

  for (const m of emissiveMaterials) {
    m.emissiveIntensity = m.userData.baseEmissive * glow;
  }

  controls.update();
  renderer.render(scene, camera);

  updateAdaptiveResolution(now);
}

function start() {
  if (running) return;
  running = true;
  fpsLast = performance.now();
  fpsFrames = 0;
  animate(performance.now());
}
function stop() {
  if (!running) return;
  running = false;
  cancelAnimationFrame(rafId);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) stop();
  else start();
});

animate(performance.now());

/* ------------------------------------------------------------------ *
 *  Resize                                                             *
 * ------------------------------------------------------------------ */
window.__app = { renderer, scene, camera, logo };

let resizeQueued = false;
window.addEventListener('resize', () => {
  if (resizeQueued) return;
  resizeQueued = true;
  requestAnimationFrame(() => {
    resizeQueued = false;
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    applyRenderScale();
  });
});
