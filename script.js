/* ═══════════════════════════════════════════
   STAR GIFT MAP — script.js (3D WebGL Engine)
   ═══════════════════════════════════════════ */

import * as THREE from 'three';
import { OrbitControls }    from 'three/addons/controls/OrbitControls.js';
import { EffectComposer }   from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass }       from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass }  from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass }       from 'three/addons/postprocessing/OutputPass.js';

// ── CONFIG ───────────────────────────────────
const MOON_RADIUS        = 4.2;
const DEFAULT_TARGET     = new THREE.Vector3(0, 0, 0);
const MAX_SHOOTING_STARS = 8;

function getDefaultCameraPos() {
  const isPortraitPhone = window.innerWidth < window.innerHeight && window.innerWidth <= 680;
  return new THREE.Vector3(0, 4.5, isPortraitPhone ? 30 : 24);
}

const TIER_NAMES  = { standard: 'Standard', blue_giant: 'Blue Giant', legendary: 'Legendary' };
const TIER_COLORS = { standard: '#eef5ff',  blue_giant: '#9ec5ff',    legendary: '#ffe1a8'   };

// ── STATE ────────────────────────────────────
let starsData        = [];
let starEntries      = []; // { star, group, core, halo, ring, hitMesh, labelEl, baseScale, phase }
let shootingStars    = [];
let lastSearchedId   = null;
let currentModalStar = null;
let hoveredEntry     = null;
let pinnedEntry      = null;
let urlParamsHandled = false;

let audioCtx       = null;
let audioUnlocked  = false;
let notifyTimeout  = null;
let toastTimeout   = null;
let flyAnim        = null;
let pointerDown    = null;
let shootTimer     = 0;
let nextShootDelay = 1.2;

// ── DOM REFS ─────────────────────────────────
const canvas         = document.getElementById('scene-canvas');
const labelsLayer    = document.getElementById('labels-layer');
const loadingScreen  = document.getElementById('loading-screen');
const welcomeScreen  = document.getElementById('welcome-screen');
const welcomeBtn     = document.getElementById('welcome-btn');
const searchInput    = document.getElementById('search-input');
const scanBtn        = document.getElementById('scan-btn');
const resetViewBtn   = document.getElementById('reset-view-btn');
const qrBtn          = document.getElementById('qr-btn');
const searchNotify   = document.getElementById('search-notify');
const starCount      = document.getElementById('star-count');
const starModal      = document.getElementById('star-modal');
const modalClose     = document.getElementById('modal-close');
const qrModal        = document.getElementById('qr-modal');
const qrModalClose   = document.getElementById('qr-modal-close');
const copyToast      = document.getElementById('copy-toast');
const shareWhatsapp  = document.getElementById('share-whatsapp');
const shareInstagram = document.getElementById('share-instagram');
const copyStarLink   = document.getElementById('copy-star-link');

// ── THREE.JS CORE ────────────────────────────
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance'
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x03050c);

const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 400);
camera.position.copy(getDefaultCameraPos());

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.55,
  0.42,
  0.78
);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping   = true;
controls.dampingFactor   = 0.055;
controls.enablePan       = false;
controls.minDistance     = 7.5;
controls.maxDistance     = 55;
controls.autoRotate      = true;
controls.autoRotateSpeed = 0.25;

controls.addEventListener('start', () => {
  flyAnim = null;
  controls.autoRotate = false;
});

const raycaster  = new THREE.Raycaster();
const pointerNDC = new THREE.Vector2();
const projVec    = new THREE.Vector3();

let moonGroup       = null;
let sunLight        = null;
let moonCorona      = null;
let starHitMeshes   = [];
const giftStarGroup = new THREE.Group();
scene.add(giftStarGroup);

const moonGlowUniforms = {
  uSunDir: { value: new THREE.Vector3(0.72, 0.30, 0.56).normalize() }
};
const camRight = new THREE.Vector3();
const camUp    = new THREE.Vector3();
const camBack  = new THREE.Vector3();
const sunDir   = new THREE.Vector3();

// ── SEEDED PRNG ──────────────────────────────
function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomUnitVector(rng) {
  const z = rng() * 2 - 1;
  const a = rng() * Math.PI * 2;
  const r = Math.sqrt(Math.max(0, 1 - z * z));
  return [r * Math.cos(a), z, r * Math.sin(a)];
}

// ── LIGHTING ─────────────────────────────────
function setupLighting() {
  sunLight = new THREE.DirectionalLight(0xfffaf2, 4.2);
  sunLight.position.copy(moonGlowUniforms.uSunDir.value).multiplyScalar(30);
  scene.add(sunLight);

  const ambient = new THREE.AmbientLight(0x0a0e18, 0.02);
  scene.add(ambient);
}

// ── REALISTIC 3D MOON ────────────────────────
async function createMoon() {
  const group  = new THREE.Group();
  const loader = new THREE.TextureLoader();

  const moonMap = await loader.loadAsync('textures/moon_1024.jpg');
  moonMap.colorSpace = THREE.SRGBColorSpace;
  moonMap.anisotropy = renderer.capabilities.getMaxAnisotropy();

  const moonBump = moonMap.clone();
  moonBump.colorSpace  = THREE.NoColorSpace;
  moonBump.needsUpdate = true;

  const moonGeo = new THREE.SphereGeometry(MOON_RADIUS, 96, 96);
  const moonMat = new THREE.MeshStandardMaterial({
    color: 0xf4f6fa,
    map: moonMap,
    bumpMap: moonBump,
    bumpScale: 0.08,
    roughness: 0.92,
    metalness: 0.02
  });

  const moonMesh = new THREE.Mesh(moonGeo, moonMat);
  moonMesh.rotation.y = -Math.PI * 0.35;
  group.add(moonMesh);

  // Subtle FrontSide Fresnel rim glow on the sunlit hemisphere only
  const rimGeo = new THREE.SphereGeometry(MOON_RADIUS * 1.005, 96, 96);
  const rimMat = new THREE.ShaderMaterial({
    uniforms: moonGlowUniforms,
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vWorldNormal;
      void main() {
        vNormal = normalize(normalMatrix * normal);
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vWorldNormal;
      void main() {
        float fresnel = pow(1.0 - clamp(dot(normalize(vNormal), normalize(vViewDir)), 0.0, 1.0), 2.8);
        float sunMask = smoothstep(-0.08, 0.45, dot(normalize(vWorldNormal), normalize(uSunDir)));
        gl_FragColor = vec4(vec3(0.92, 0.96, 1.0), fresnel * sunMask * 0.65);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    depthWrite: false
  });
  group.add(new THREE.Mesh(rimGeo, rimMat));

  // Soft outer radial corona biased toward the sunlit side
  const coronaMat = new THREE.SpriteMaterial({
    map: glowTexture,
    color: 0xdce8ff,
    transparent: true,
    opacity: 0.24,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  moonCorona = new THREE.Sprite(coronaMat);
  moonCorona.scale.set(13.5, 13.5, 1);
  moonCorona.position.copy(moonGlowUniforms.uSunDir.value).multiplyScalar(1.1);
  scene.add(moonCorona);

  scene.add(group);
  return group;
}

// ── SPRITE TEXTURES ──────────────────────────
function createStarSpriteTexture() {
  const S   = 256;
  const c   = document.createElement('canvas');
  c.width   = S;
  c.height  = S;
  const ctx = c.getContext('2d');
  const cx  = S / 2;
  const cy  = S / 2;

  // Smooth multi-stop circular stellar glow (pinpoint core -> soft halo falloff)
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, cx - 4);
  g.addColorStop(0.00, 'rgba(255,255,255,1.0)');
  g.addColorStop(0.06, 'rgba(255,255,255,0.92)');
  g.addColorStop(0.16, 'rgba(255,255,255,0.52)');
  g.addColorStop(0.34, 'rgba(255,255,255,0.18)');
  g.addColorStop(0.62, 'rgba(255,255,255,0.045)');
  g.addColorStop(1.00, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);

  // Delicate tapering 4-point telescope diffraction spikes
  ctx.save();
  ctx.translate(cx, cy);
  for (let i = 0; i < 2; i++) {
    ctx.rotate(Math.PI / 2);
    const sg = ctx.createLinearGradient(-108, 0, 108, 0);
    sg.addColorStop(0.00, 'rgba(255,255,255,0)');
    sg.addColorStop(0.32, 'rgba(255,255,255,0.12)');
    sg.addColorStop(0.50, 'rgba(255,255,255,0.68)');
    sg.addColorStop(0.68, 'rgba(255,255,255,0.12)');
    sg.addColorStop(1.00, 'rgba(255,255,255,0)');

    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.moveTo(-108, 0);
    ctx.quadraticCurveTo(0, -1.6, 108, 0);
    ctx.quadraticCurveTo(0,  1.6, -108, 0);
    ctx.fill();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSoftGlowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0.0,  'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.38)');
  g.addColorStop(1.0,  'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const flareTexture = createStarSpriteTexture();
const glowTexture  = createSoftGlowTexture();

// ── 3D STARFIELD & NEBULA ────────────────────
function createStarfield() {
  const count     = 4500;
  const positions = new Float32Array(count * 3);
  const colors    = new Float32Array(count * 3);
  const palette   = [
    new THREE.Color(0xcce4ff),
    new THREE.Color(0xffffff),
    new THREE.Color(0xffe7c2),
    new THREE.Color(0x9be8ff)
  ];

  const rng = mulberry32(12345);
  for (let i = 0; i < count; i++) {
    const [vx, vy, vz] = randomUnitVector(rng);
    const dist = 48 + rng() * 137;
    positions[i * 3]     = vx * dist;
    positions[i * 3 + 1] = vy * dist;
    positions[i * 3 + 2] = vz * dist;

    const col   = palette[Math.floor(rng() * palette.length)];
    const shade = 0.55 + rng() * 0.45;
    colors[i * 3]     = col.r * shade;
    colors[i * 3 + 1] = col.g * shade;
    colors[i * 3 + 2] = col.b * shade;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color',    new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.PointsMaterial({
    size: 0.65,
    map: glowTexture,
    vertexColors: true,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true
  });

  scene.add(new THREE.Points(geo, mat));
}

function createNebulaClouds() {
  const specs = [
    { pos: [-52,  26, -82], scale: 85,  color: 0x3b1278, opacity: 0.18 },
    { pos: [ 68, -20, -76], scale: 95,  color: 0x074b7a, opacity: 0.17 },
    { pos: [ 18,  55, -96], scale: 110, color: 0x16245e, opacity: 0.22 },
    { pos: [-66, -34,  58], scale: 88,  color: 0x45126e, opacity: 0.15 },
    { pos: [ 58,  28,  66], scale: 92,  color: 0x095c78, opacity: 0.15 },
    { pos: [ -8, -58, -68], scale: 100, color: 0x10285c, opacity: 0.18 }
  ];

  specs.forEach(spec => {
    const mat = new THREE.SpriteMaterial({
      map: glowTexture,
      color: spec.color,
      transparent: true,
      opacity: spec.opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(...spec.pos);
    sprite.scale.set(spec.scale, spec.scale, 1);
    scene.add(sprite);
  });
}

// ── 3D SHOOTING STARS ────────────────────────
const METEOR_COLORS = [0xffffff, 0xdceeff, 0xfff0d4];

function spawnShootingStar() {
  if (shootingStars.length >= MAX_SHOOTING_STARS) return;

  const rng   = Math.random;
  const depth = 55 + rng() * 50;
  const hSpan = (rng() - 0.5) * 95;
  const vSpan = 12 + rng() * 34;

  // Spawn across the camera's forward sky hemisphere so meteors stay visible at any orbit angle
  const start = controls.target.clone()
    .addScaledVector(camBack, -depth)
    .addScaledVector(camRight, hSpan)
    .addScaledVector(camUp, vSpan);

  const dir = new THREE.Vector3()
    .addScaledVector(camRight, (rng() < 0.5 ? -1 : 1) * (0.65 + rng() * 0.55))
    .addScaledVector(camUp,    -(0.45 + rng() * 0.45))
    .addScaledVector(camBack,  (rng() - 0.5) * 0.35)
    .normalize();

  const len       = 7 + rng() * 6;
  const segments  = 12;
  const positions = new Float32Array((segments + 1) * 3);
  const colors    = new Float32Array((segments + 1) * 3);
  const tint      = new THREE.Color(METEOR_COLORS[Math.floor(rng() * METEOR_COLORS.length)]);

  for (let i = 0; i <= segments; i++) {
    const dist = (i / segments) * len;
    positions[i * 3]     = -dir.x * dist;
    positions[i * 3 + 1] = -dir.y * dist;
    positions[i * 3 + 2] = -dir.z * dist;

    const t    = 1 - i / segments;
    const fade = t * t;
    colors[i * 3]     = tint.r * fade;
    colors[i * 3 + 1] = tint.g * fade;
    colors[i * 3 + 2] = tint.b * fade;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color',    new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });

  const group = new THREE.Group();
  group.position.copy(start);

  const line = new THREE.Line(geo, mat);
  group.add(line);

  const headMat = new THREE.SpriteMaterial({
    map: glowTexture,
    color: tint,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const head      = new THREE.Sprite(headMat);
  const headScale = 0.7 + rng() * 0.5;
  head.scale.set(headScale, headScale, 1);
  group.add(head);

  scene.add(group);

  shootingStars.push({
    group,
    line,
    head,
    vel: dir.multiplyScalar(48 + rng() * 30),
    life: 0,
    maxLife: 0.85 + rng() * 0.7
  });
}

function updateShootingStars(dt) {
  shootTimer += dt;
  if (!document.hidden && shootTimer >= nextShootDelay) {
    shootTimer     = 0;
    nextShootDelay = 0.8 + Math.random() * 1.2;
    spawnShootingStar();
  }

  for (let i = shootingStars.length - 1; i >= 0; i--) {
    const s = shootingStars[i];
    s.life += dt;
    s.group.position.addScaledVector(s.vel, dt);

    const t   = Math.min(s.life / s.maxLife, 1);
    const env = Math.pow(Math.sin(t * Math.PI), 0.75);
    s.line.material.opacity = env * 0.95;
    s.head.material.opacity = env * 0.95;

    if (s.life >= s.maxLife) {
      scene.remove(s.group);
      s.line.geometry.dispose();
      s.line.material.dispose();
      s.head.material.dispose();
      shootingStars.splice(i, 1);
    }
  }
}

// ── 3D GIFT STARS (stars.json) ───────────────
function mapStarTo3D(star, index, total) {
  const dx = (star.x - 2000) / 600;
  const dy = (star.y - 2000) / 600;

  // Deterministic angle & elevation blending stars.json coordinates with clean 3D distribution
  const azimuth   = Math.atan2(dy, dx) + index * 0.22;
  const elevation = Math.sin(star.id * 1.37 + index * 0.9) * 0.52;
  const distNorm  = Math.min(1, Math.hypot(dx, dy));
  const radius    = 8.5 + distNorm * 4.5 + (index % Math.max(1, total)) * 0.28;

  const cosEl = Math.cos(elevation);
  return new THREE.Vector3(
    radius * cosEl * Math.cos(azimuth),
    radius * Math.sin(elevation),
    radius * cosEl * Math.sin(azimuth)
  );
}

function createStarLabelElement(star) {
  const el = document.createElement('div');
  el.className = `star-3d-label tier-${star.tier}`;

  const nameEl = document.createElement('div');
  nameEl.className   = 'label-name';
  nameEl.textContent = star.name;

  const msgEl = document.createElement('div');
  msgEl.className   = 'label-message';
  msgEl.textContent = star.message;

  el.append(nameEl, msgEl);
  labelsLayer.appendChild(el);
  return el;
}

function createGiftStars() {
  giftStarGroup.clear();
  labelsLayer.replaceChildren();
  starEntries   = [];
  starHitMeshes = [];

  starsData.forEach((star, index) => {
    const group    = new THREE.Group();
    const pos      = mapStarTo3D(star, index, starsData.length);
    group.position.copy(pos);

    const tierColor  = new THREE.Color(TIER_COLORS[star.tier] || '#eef5ff');
    const coreRadius = star.tier === 'legendary' ? 0.24 : star.tier === 'blue_giant' ? 0.22 : 0.17;
    const coreColor  = star.tier === 'legendary' ? 0xfff5e0 : star.tier === 'blue_giant' ? 0xeaf2ff : 0xffffff;

    // Bright stellar core sphere (triggers subtle Bloom)
    const coreGeo = new THREE.SphereGeometry(coreRadius, 24, 24);
    const coreMat = new THREE.MeshBasicMaterial({ color: coreColor });
    const core    = new THREE.Mesh(coreGeo, coreMat);
    group.add(core);

    // Realistic astronomical flare sprite
    const flareScale = star.tier === 'legendary' ? 2.5 : star.tier === 'blue_giant' ? 2.15 : 1.75;
    const flareMat   = new THREE.SpriteMaterial({
      map: flareTexture,
      color: tierColor,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const flare = new THREE.Sprite(flareMat);
    flare.scale.set(flareScale, flareScale, 1);
    group.add(flare);

    // Soft radial stellar atmosphere halo
    const haloColor   = star.tier === 'legendary' ? 0xffcf75 : star.tier === 'blue_giant' ? 0x7fb5ff : 0xd8e8ff;
    const haloOpacity = star.tier === 'legendary' ? 0.45     : star.tier === 'blue_giant' ? 0.42     : 0.32;
    const haloScale   = star.tier === 'legendary' ? 3.0      : star.tier === 'blue_giant' ? 2.8      : 2.2;
    const outerHaloMat = new THREE.SpriteMaterial({
      map: glowTexture,
      color: haloColor,
      transparent: true,
      opacity: haloOpacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const outerHalo = new THREE.Sprite(outerHaloMat);
    outerHalo.scale.set(haloScale, haloScale, 1);
    group.add(outerHalo);

    let ring = null;
    if (star.tier === 'legendary') {
      const ringGeo = new THREE.TorusGeometry(0.46, 0.014, 12, 64);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xffd98e,
        transparent: true,
        opacity: 0.55
      });
      ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.set(Math.PI * 0.35, Math.PI * 0.15, 0);
      group.add(ring);
    }

    // Invisible hit sphere for easy raycasting (larger on touch devices)
    const hitRadius = window.matchMedia('(pointer: coarse)').matches ? 1.05 : 0.75;
    const hitGeo    = new THREE.SphereGeometry(hitRadius, 12, 12);
    const hitMat  = new THREE.MeshBasicMaterial({ visible: false });
    const hitMesh = new THREE.Mesh(hitGeo, hitMat);
    hitMesh.userData.star = star;
    group.add(hitMesh);

    giftStarGroup.add(group);
    starHitMeshes.push(hitMesh);

    const labelEl = createStarLabelElement(star);
    starEntries.push({
      star,
      group,
      core,
      flare,
      ring,
      hitMesh,
      labelEl,
      baseScale: flareScale,
      phase: index * 0.85
    });
  });
}

// ── LOAD STARS ───────────────────────────────
async function loadStars() {
  try {
    const res = await fetch('stars.json');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    starsData = await res.json();
  } catch (err) {
    console.error('Failed to load stars.json:', err);
    starsData = [];
  }
  starCount.textContent = starsData.length;
  createGiftStars();
}

// ── CAMERA FLY-TO & RESET ────────────────────
function flyTo(targetVec3, cameraPosVec3) {
  controls.autoRotate = false;
  flyAnim = {
    startTarget: controls.target.clone(),
    endTarget:   targetVec3.clone(),
    startCam:    camera.position.clone(),
    endCam:      cameraPosVec3.clone(),
    elapsed:     0,
    duration:    1.1
  };
}

function flyToStar(entry) {
  const starPos = entry.group.position;
  const dir     = starPos.clone().normalize();
  const camPos  = starPos.clone().addScaledVector(dir, 5.2).add(new THREE.Vector3(0, 1.1, 0));
  flyTo(starPos, camPos);
}

function resetView() {
  pinnedEntry = null;
  flyTo(DEFAULT_TARGET, getDefaultCameraPos());
  setTimeout(() => {
    if (!flyAnim && !pinnedEntry) controls.autoRotate = true;
  }, 1150);
}

resetViewBtn.addEventListener('click', () => {
  unlockAudio();
  playClick();
  resetView();
});

// ── 3D PROJECTED LABELS ──────────────────────
function updateProjectedLabels() {
  const w = window.innerWidth;
  const h = window.innerHeight;

  for (const entry of starEntries) {
    const isVisible = entry === hoveredEntry || entry === pinnedEntry;
    if (!isVisible) {
      entry.labelEl.classList.remove('visible');
      continue;
    }

    projVec.copy(entry.group.position).project(camera);
    const inFront = projVec.z >= -1 && projVec.z <= 1;
    if (!inFront) {
      entry.labelEl.classList.remove('visible');
      continue;
    }

    let x = (projVec.x * 0.5 + 0.5) * w;
    if (w > 220) {
      x = Math.min(Math.max(x, 95), w - 95);
    }
    const y = (-projVec.y * 0.5 + 0.5) * h;

    entry.labelEl.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -125%)`;
    entry.labelEl.classList.add('visible');
  }
}

// ── POINTER INTERACTION (RAYCASTER) ──────────
function pickStar(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerNDC, camera);
  const hits = raycaster.intersectObjects(starHitMeshes, false);
  if (!hits.length) return null;
  const hitStar = hits[0].object.userData.star;
  return starEntries.find(e => e.star.id === hitStar.id) || null;
}

canvas.addEventListener('pointermove', e => {
  const entry = pickStar(e.clientX, e.clientY);
  hoveredEntry = entry;
  canvas.style.cursor = entry ? 'pointer' : 'grab';
});

canvas.addEventListener('pointerdown', e => {
  pointerDown = { x: e.clientX, y: e.clientY };
});

canvas.addEventListener('pointerup', e => {
  if (!pointerDown) return;
  const dist = Math.hypot(e.clientX - pointerDown.x, e.clientY - pointerDown.y);
  pointerDown = null;
  if (dist >= 6) return;

  const entry = pickStar(e.clientX, e.clientY);
  if (entry) {
    unlockAudio();
    playClick();
    pinnedEntry    = entry;
    lastSearchedId = entry.star.id;
    flyToStar(entry);
    openModal(entry.star);
  } else {
    pinnedEntry = null;
  }
});

// ── QR CODE RENDERER ─────────────────────────
function renderQRCode(container, text, size) {
  container.replaceChildren();
  if (typeof window.qrcode !== 'function') return;

  const qr = window.qrcode(0, 'M');
  qr.addData(text);
  qr.make();

  const count  = qr.getModuleCount();
  const quiet  = 2;
  const total  = count + quiet * 2;
  const qCanvas = document.createElement('canvas');
  qCanvas.width  = size;
  qCanvas.height = size;

  const ctx = qCanvas.getContext('2d');
  ctx.fillStyle = '#0a0e1e';
  ctx.fillRect(0, 0, size, size);

  const cell = size / total;
  ctx.fillStyle = '#ffffff';
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.isDark(row, col)) {
        ctx.fillRect(
          Math.floor((col + quiet) * cell),
          Math.floor((row + quiet) * cell),
          Math.ceil(cell),
          Math.ceil(cell)
        );
      }
    }
  }

  container.appendChild(qCanvas);
}

function getStarUrl(id) {
  const base = location.href.split('?')[0];
  return id ? `${base}?id=${id}` : base;
}

// ── MODAL ────────────────────────────────────
function openModal(star) {
  currentModalStar = star;
  lastSearchedId   = star.id;

  document.getElementById('modal-star-name').textContent = star.name;
  document.getElementById('modal-id').textContent        = `#${star.id}`;
  document.getElementById('modal-owner').textContent     = star.owner;
  document.getElementById('modal-message').textContent   = star.message;

  const badge = document.getElementById('modal-tier-badge');
  badge.textContent = TIER_NAMES[star.tier] || star.tier;
  badge.className   = `modal-tier-badge badge-${star.tier}`;

  const icon = document.getElementById('modal-star-icon');
  icon.style.color = TIER_COLORS[star.tier] || '#fff';
  icon.textContent = star.tier === 'legendary' ? '★' : star.tier === 'blue_giant' ? '◆' : '✦';

  renderQRCode(document.getElementById('qr-container'), getStarUrl(star.id), 100);
  starModal.style.display = 'flex';
}

shareWhatsapp.addEventListener('click', () => {
  if (!currentModalStar) return;
  const url  = getStarUrl(currentModalStar.id);
  const text = `✦ Star Gift Map: ${currentModalStar.name} — ${url}`;
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
});

shareInstagram.addEventListener('click', () => {
  if (currentModalStar) copyText(getStarUrl(currentModalStar.id));
});

copyStarLink.addEventListener('click', () => {
  if (currentModalStar) copyText(getStarUrl(currentModalStar.id));
});

modalClose.addEventListener('click', () => { starModal.style.display = 'none'; });
starModal.addEventListener('click', e => {
  if (e.target === starModal) starModal.style.display = 'none';
});

// ── QR MODAL ─────────────────────────────────
qrBtn.addEventListener('click', () => {
  renderQRCode(
    document.getElementById('qr-standalone-container'),
    getStarUrl(lastSearchedId),
    140
  );
  qrModal.style.display = 'flex';
});

qrModalClose.addEventListener('click', () => { qrModal.style.display = 'none'; });
qrModal.addEventListener('click', e => {
  if (e.target === qrModal) qrModal.style.display = 'none';
});

// ── SEARCH ───────────────────────────────────
function doSearch() {
  const q = searchInput.value.trim();
  if (!q) return;
  searchInput.blur();

  let found = null;
  const num = Number.parseInt(q, 10);
  if (!Number.isNaN(num)) {
    found = starsData.find(s => s.id === num);
  }
  if (!found) {
    const norm = normalizeAr(q.toLowerCase());
    found = starsData.find(s => normalizeAr(s.name.toLowerCase()).includes(norm));
  }

  if (found) {
    const entry = starEntries.find(e => e.star.id === found.id);
    if (entry) {
      pinnedEntry    = entry;
      lastSearchedId = found.id;
      unlockAudio();
      playClick();
      flyToStar(entry);
      showNotify(`✦ ${found.name}`, false);
    }
  } else {
    showNotify('لم يتم العثور على النجمة', true);
  }
}

scanBtn.addEventListener('click', doSearch);
searchInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') doSearch();
});

function normalizeAr(str) {
  return str
    .replace(/[أإآ]/g, 'ا')
    .replace(/[ةه]/g, 'ه')
    .replace(/ى/g, 'ي');
}

function showNotify(msg, isError) {
  clearTimeout(notifyTimeout);
  searchNotify.textContent = msg;
  searchNotify.className   = `search-notify show${isError ? ' error' : ''}`;
  notifyTimeout = setTimeout(() => {
    searchNotify.className = 'search-notify';
  }, 3000);
}

// ── URL PARAMS ───────────────────────────────
function handleURLParams() {
  if (urlParamsHandled || !starsData.length) return;
  urlParamsHandled = true;

  const params = new URLSearchParams(location.search);
  const id     = Number.parseInt(params.get('id'), 10);
  if (!Number.isNaN(id)) {
    const entry = starEntries.find(e => e.star.id === id);
    if (entry) {
      pinnedEntry = entry;
      flyToStar(entry);
      setTimeout(() => openModal(entry.star), 900);
    }
  }
}

// ── AUDIO ────────────────────────────────────
function unlockAudio() {
  if (audioUnlocked || typeof window.AudioContext !== 'function') return;
  audioUnlocked = true;
  audioCtx = new window.AudioContext();
}

function playClick() {
  if (!audioCtx) return;
  const now  = audioCtx.currentTime;
  const osc  = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.connect(gain);
  gain.connect(audioCtx.destination);
  osc.frequency.setValueAtTime(880, now);
  osc.frequency.exponentialRampToValueAtTime(440, now + 0.12);
  gain.gain.setValueAtTime(0.07, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
  osc.start();
  osc.stop(now + 0.2);
}

// ── COPY ─────────────────────────────────────
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    showToast();
  } catch (err) {
    console.error('Clipboard copy failed:', err);
  }
}

function showToast() {
  clearTimeout(toastTimeout);
  copyToast.classList.add('show');
  toastTimeout = setTimeout(() => {
    copyToast.classList.remove('show');
  }, 2500);
}

// ── KEYBOARD & RESIZE ────────────────────────
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    starModal.style.display = 'none';
    qrModal.style.display   = 'none';
  }
});

window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
  bloomPass.setSize(w, h);
});

// ── ANIMATION LOOP ───────────────────────────
const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const dt      = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;

  if (moonGroup) {
    moonGroup.rotation.y += dt * 0.03;
  }

  // Pulse & twinkle gift stars
  for (const entry of starEntries) {
    const isActive = entry === hoveredEntry || entry === pinnedEntry;
    const pulse    = 1 + Math.sin(elapsed * 2.2 + entry.phase) * 0.12 + (isActive ? 0.35 : 0);
    const s        = entry.baseScale * pulse;
    entry.flare.scale.set(s, s, 1);
    if (entry.ring) {
      entry.ring.rotation.z += dt * 0.55;
    }
  }

  // Smooth cubic-eased camera fly-to
  if (flyAnim) {
    flyAnim.elapsed += dt;
    const raw   = Math.min(flyAnim.elapsed / flyAnim.duration, 1);
    const eased = raw < 0.5
      ? 4 * raw * raw * raw
      : 1 - Math.pow(-2 * raw + 2, 3) / 2;

    controls.target.lerpVectors(flyAnim.startTarget, flyAnim.endTarget, eased);
    camera.position.lerpVectors(flyAnim.startCam, flyAnim.endCam, eased);
    if (raw >= 1) flyAnim = null;
  }

  controls.update();

  // Keep sunlight and meteor sky basis aligned with the camera orbit perspective
  camera.updateMatrixWorld();
  camRight.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
  camUp.setFromMatrixColumn(camera.matrixWorld, 1).normalize();
  camBack.subVectors(camera.position, controls.target).normalize();

  updateShootingStars(dt);

  sunDir.set(0, 0, 0)
    .addScaledVector(camRight, 0.72)
    .addScaledVector(camUp,    0.30)
    .addScaledVector(camBack,  0.56)
    .normalize();

  if (sunLight) sunLight.position.copy(sunDir).multiplyScalar(30);
  moonGlowUniforms.uSunDir.value.copy(sunDir);
  if (moonCorona) moonCorona.position.copy(sunDir).multiplyScalar(1.1);

  updateProjectedLabels();
  composer.render();
}

// ── INIT ─────────────────────────────────────
function checkWelcome() {
  if (!localStorage.getItem('sgm_welcomed')) {
    welcomeScreen.style.display = 'flex';
  } else {
    handleURLParams();
  }
}

welcomeBtn.addEventListener('click', () => {
  localStorage.setItem('sgm_welcomed', '1');
  welcomeScreen.style.display = 'none';
  handleURLParams();
});

async function initApp() {
  setupLighting();
  createStarfield();
  createNebulaClouds();

  const [moon] = await Promise.all([createMoon(), loadStars()]);
  moonGroup = moon;

  // Prime camera basis and spawn 2 initial meteors so the night sky is active right away
  controls.update();
  camera.updateMatrixWorld();
  camRight.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
  camUp.setFromMatrixColumn(camera.matrixWorld, 1).normalize();
  camBack.subVectors(camera.position, controls.target).normalize();
  spawnShootingStar();
  spawnShootingStar();

  animate();

  loadingScreen.classList.add('fade-out');
  setTimeout(() => {
    loadingScreen.style.display = 'none';
    checkWelcome();
  }, 600);
}

initApp();
