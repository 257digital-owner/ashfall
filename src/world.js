// Procedural 3D world: terrain, bright stylised daytime sky, lake, roads, buildings and forests.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import {
  WORLD, LAKE, POIS, STRUCTURES, ROADS, terrainHeight, structureBaseY, distToRoads, sampleRoad,
} from '../shared/world.js';

const SUN_DIR = new THREE.Vector3(-0.46, 0.62, 0.34).normalize();
const FOG_COLOR = 0xa9dcff;
const FOG_DENSITY = 0.0019;

// deterministic RNG for scenery
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

// ------------------------------------------------------------------ procedural textures
function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function texFromCanvas(c, repeat = [1, 1]) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
function speckle(ctx, w, h, n, alpha = 0.08, light = true) {
  for (let i = 0; i < n; i++) {
    const s = 1 + Math.random() * 4;
    ctx.fillStyle = light ? `rgba(255,255,255,${alpha * Math.random()})` : `rgba(0,0,0,${alpha * Math.random() * 2})`;
    ctx.fillRect(Math.random() * w, Math.random() * h, s, s);
  }
}

function makeNoiseTex(base = 232, variance = 24, repeat = [2, 2], ribs = 0, size = 256) {
  const c = makeCanvas(size, size); const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const s = size / 256;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let v = base + (Math.random() - 0.5) * variance * 2;
    // coarse blotches
    v += Math.sin(x * 0.05 / s + Math.sin(y * 0.03 / s) * 2) * variance * 0.35 + Math.sin(y * 0.09 / s + x * 0.021 / s) * variance * 0.25;
    if (ribs) v += Math.sin(x * Math.PI * 2 / (size / ribs)) * 16;
    v = Math.max(0, Math.min(255, v));
    const i = (y * size + x) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return texFromCanvas(c, repeat);
}

function makeWindowTex(lit) {
  const c = makeCanvas(128, 96); const ctx = c.getContext('2d');
  ctx.fillStyle = '#20384f'; ctx.fillRect(0, 0, 128, 96);
  ctx.fillStyle = lit ? '#ffe6a8' : '#3a8fd0';
  ctx.fillRect(8, 8, 112, 80);
  if (lit) {
    const g = ctx.createLinearGradient(0, 8, 0, 88);
    g.addColorStop(0, '#fff8dc'); g.addColorStop(0.45, '#ffd27a'); g.addColorStop(1, '#ff9d3d');
    ctx.fillStyle = g; ctx.fillRect(8, 8, 112, 80);
    ctx.fillStyle = 'rgba(90,50,20,0.35)'; ctx.fillRect(8, 8, 30, 80); ctx.fillRect(88, 8, 32, 80);
    ctx.fillStyle = 'rgba(40,24,12,0.5)'; ctx.fillRect(50, 34, 14, 54); // silhouette
  } else {
    const g = ctx.createLinearGradient(0, 8, 128, 88);
    g.addColorStop(0, '#9fe0ff'); g.addColorStop(0.5, '#3f8fd0'); g.addColorStop(1, '#79c8f2');
    ctx.fillStyle = g; ctx.fillRect(8, 8, 112, 80);
    ctx.fillStyle = 'rgba(255,255,255,0.4)'; ctx.beginPath(); ctx.moveTo(8, 88); ctx.lineTo(55, 8); ctx.lineTo(78, 8); ctx.lineTo(30, 88); ctx.fill();
  }
  ctx.strokeStyle = '#22384a'; ctx.lineWidth = 5;
  ctx.strokeRect(4, 4, 120, 88);
  ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(64, 6); ctx.lineTo(64, 90); ctx.moveTo(6, 48); ctx.lineTo(122, 48); ctx.stroke();
  ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(8, 88, 112, 8); // sill shadow
  return texFromCanvas(c);
}

function makeDoorTex(accent = '#ffb454', steel = false) {
  const c = makeCanvas(128, 224); const ctx = c.getContext('2d');
  ctx.fillStyle = '#1d1a17'; ctx.fillRect(0, 0, 128, 224);
  ctx.fillStyle = steel ? '#4a5457' : '#6d4c32'; ctx.fillRect(10, 8, 108, 212);
  ctx.fillStyle = 'rgba(0,0,0,0.22)'; ctx.fillRect(22, 22, 40, 74); ctx.fillRect(66, 22, 40, 74); ctx.fillRect(22, 112, 84, 92);
  ctx.fillStyle = '#0f171a'; ctx.fillRect(30, 34, 54, 26);
  ctx.fillStyle = accent; ctx.fillRect(10, 8, 108, 6);
  ctx.fillStyle = '#d9c9a8'; ctx.fillRect(100, 116, 8, 20);
  return texFromCanvas(c);
}

function makeRollDoorTex() {
  const c = makeCanvas(256, 224); const ctx = c.getContext('2d');
  for (let y = 0; y < 224; y += 16) {
    const g = ctx.createLinearGradient(0, y, 0, y + 16);
    g.addColorStop(0, '#6f7a7b'); g.addColorStop(0.45, '#8b9696'); g.addColorStop(1, '#485153');
    ctx.fillStyle = g; ctx.fillRect(0, y, 256, 16);
    ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(0, y + 14, 256, 3);
  }
  ctx.strokeStyle = '#292d2e'; ctx.lineWidth = 10; ctx.strokeRect(0, 0, 256, 224);
  for (let i = 0; i < 26; i++) { ctx.fillStyle = `rgba(120,62,32,${Math.random() * 0.25})`; ctx.fillRect(Math.random() * 256, Math.random() * 224, 8 + Math.random() * 26, 3 + Math.random() * 10); }
  return texFromCanvas(c);
}

function makeSignTex(text, accent = '#ffb454', sub = '') {
  const c = makeCanvas(640, 128); const ctx = c.getContext('2d');
  ctx.fillStyle = '#14181c'; ctx.fillRect(0, 0, 640, 128);
  ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 4; ctx.strokeRect(5, 5, 630, 118);
  ctx.fillStyle = accent; ctx.fillRect(5, 5, 14, 118);
  ctx.fillStyle = '#f4eee2'; ctx.font = '800 70px "Barlow Condensed", "Arial Narrow", sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const size = Math.min(70, 70 * 590 / Math.max(590, ctx.measureText(text).width));
  ctx.font = `800 ${size}px "Barlow Condensed", "Arial Narrow", sans-serif`;
  ctx.fillText(text, 332, sub ? 52 : 66);
  if (sub) { ctx.fillStyle = accent; ctx.font = '600 22px "Barlow Condensed", sans-serif'; ctx.letterSpacing = '4px'; ctx.fillText(sub, 332, 102); }
  return texFromCanvas(c);
}

function makeCrateTex() {
  const c = makeCanvas(256, 256); const ctx = c.getContext('2d');
  ctx.fillStyle = '#9b7648'; ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 6; i++) {
    ctx.fillStyle = i % 2 ? 'rgba(60,36,16,0.16)' : 'rgba(255,230,180,0.09)';
    ctx.fillRect(0, i * 43, 256, 21);
    ctx.fillStyle = 'rgba(35,22,10,0.55)'; ctx.fillRect(0, i * 43 + 40, 256, 3);
  }
  speckle(ctx, 256, 256, 260, 0.14, false);
  ctx.strokeStyle = '#57401f'; ctx.lineWidth = 20; ctx.strokeRect(10, 10, 236, 236);
  ctx.lineWidth = 15; ctx.beginPath(); ctx.moveTo(22, 22); ctx.lineTo(234, 234); ctx.moveTo(234, 22); ctx.lineTo(22, 234); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,230,180,0.25)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(20, 27); ctx.lineTo(229, 236); ctx.stroke();
  ctx.fillStyle = '#3c2a14'; ctx.font = '800 24px "Barlow Condensed", sans-serif'; ctx.textAlign = 'center'; ctx.fillText('ASHFALL · 07', 128, 140);
  return texFromCanvas(c);
}

function makeSandbagTex() {
  const c = makeCanvas(256, 128); const ctx = c.getContext('2d');
  ctx.fillStyle = '#26221c'; ctx.fillRect(0, 0, 256, 128);
  const rows = 3, bh = 128 / rows;
  for (let r = 0; r < rows; r++) {
    for (let i = 0; i < 4; i++) {
      const off = r % 2 ? 32 : 0;
      const x = i * 64 + off - 30, y = r * bh + 2, w = 66, h = bh - 4;
      const g = ctx.createLinearGradient(0, y, 0, y + h);
      g.addColorStop(0, '#b9a37a'); g.addColorStop(0.55, '#93805c'); g.addColorStop(1, '#5f5139');
      ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(45,35,22,0.55)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(x + w / 2, y + h / 2, w / 2 - 2, h / 2 - 2, 0, 0, Math.PI * 2); ctx.stroke();
    }
  }
  speckle(ctx, 256, 128, 220, 0.15, false);
  return texFromCanvas(c);
}

function makeRoadTex() {
  const c = makeCanvas(256, 512); const ctx = c.getContext('2d');
  ctx.fillStyle = '#59616e'; ctx.fillRect(0, 0, 256, 512);
  speckle(ctx, 256, 512, 2600, 0.13, true); speckle(ctx, 256, 512, 2200, 0.2, false);
  // worn edges
  const eg = ctx.createLinearGradient(0, 0, 256, 0);
  eg.addColorStop(0, 'rgba(224,196,142,0.9)'); eg.addColorStop(0.14, 'rgba(224,196,142,0)'); eg.addColorStop(0.86, 'rgba(224,196,142,0)'); eg.addColorStop(1, 'rgba(224,196,142,0.9)');
  ctx.fillStyle = eg; ctx.fillRect(0, 0, 256, 512);
  // cracks
  ctx.strokeStyle = 'rgba(15,15,15,0.5)'; ctx.lineWidth = 2;
  for (let i = 0; i < 7; i++) { let x = Math.random() * 256, y = Math.random() * 512; ctx.beginPath(); ctx.moveTo(x, y); for (let j = 0; j < 5; j++) { x += (Math.random() - 0.5) * 44; y += 18 + Math.random() * 30; ctx.lineTo(x, y); } ctx.stroke(); }
  // center dashes
  ctx.fillStyle = 'rgba(255,216,92,0.92)';
  for (let y = 10; y < 512; y += 92) ctx.fillRect(122, y, 12, 48);
  ctx.fillStyle = 'rgba(215,210,195,0.35)';
  ctx.fillRect(22, 0, 4, 512); ctx.fillRect(230, 0, 4, 512);
  return texFromCanvas(c, [1, 1]);
}

// Graphics presets: one table drives resolution, shadows, bloom and edge smoothing.
// BALANCED keeps the 1024 shadow map to hold down phone cost.
export const QUALITY_PRESETS = {
  high: { pixelRatio: 2, shadow: 4096, samples: 4, bloom: 0.44, post: true },
  balanced: { pixelRatio: 1.5, shadow: 1024, samples: 2, bloom: 0.36, post: true },
  performance: { pixelRatio: 1, shadow: 0, samples: 0, bloom: 0, post: false },
};

// ------------------------------------------------------------------ world creation
export function createWorld(scene, renderer, camera) {
  scene.fog = new THREE.FogExp2(FOG_COLOR, FOG_DENSITY);
  const world = new THREE.Group();
  scene.add(world);
  const animated = []; // { update(dt,time) }

  // ---- lights
  const hemi = new THREE.HemisphereLight(0xd8f1ff, 0x5f8f58, 1.32);
  scene.add(hemi);
  const ambient = new THREE.AmbientLight(0xa8c9ee, 0.44);
  scene.add(ambient);
  const sun = new THREE.DirectionalLight(0xfff4d8, 3.0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 20; sun.shadow.camera.far = 340;
  sun.shadow.camera.left = -75; sun.shadow.camera.right = 75; sun.shadow.camera.top = 75; sun.shadow.camera.bottom = -75;
  sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.06;
  scene.add(sun); scene.add(sun.target);
  const fill = new THREE.DirectionalLight(0x9fcfff, 0.55);
  fill.position.set(60, 40, -50);
  scene.add(fill);

  // ---- shared textures
  const T = {
    detail: makeNoiseTex(240, 12, [110, 110], 0, 512),
    stucco: makeNoiseTex(238, 18, [2, 2]),
    concrete: makeNoiseTex(220, 26, [2, 2]),
    metal: makeNoiseTex(214, 22, [1, 2], 16),
    rust: makeNoiseTex(225, 36, [2, 2]),
    stone: makeNoiseTex(222, 30, [2, 2]),
    winLit: makeWindowTex(true), winDark: makeWindowTex(false),
    door: makeDoorTex('#ffb454', true), doorWood: makeDoorTex('#7fd6ef', false), rollDoor: makeRollDoorTex(),
    crate: makeCrateTex(), sandbag: makeSandbagTex(), road: makeRoadTex(),
    wood: (() => { const c = makeCanvas(256, 256); const ctx = c.getContext('2d'); ctx.fillStyle = '#7d5c3b'; ctx.fillRect(0, 0, 256, 256); for (let i = 0; i < 8; i++) { ctx.fillStyle = i % 2 ? 'rgba(40,25,10,0.2)' : 'rgba(255,220,170,0.08)'; ctx.fillRect(0, i * 32, 256, 16); ctx.fillStyle = 'rgba(25,15,8,0.55)'; ctx.fillRect(0, i * 32 + 29, 256, 3); } speckle(ctx, 256, 256, 180, 0.16, false); return texFromCanvas(c, [2, 2]); })(),
  };

  // ---- sky dome
  const skyUniforms = { uSunDir: { value: SUN_DIR.clone() }, uTime: { value: 0 } };
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(880, 40, 22),
    new THREE.ShaderMaterial({
      uniforms: skyUniforms, side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: `varying vec3 vDir; void main(){ vDir = position; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `
        uniform vec3 uSunDir; uniform float uTime; varying vec3 vDir;
        float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
          return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
        float fbm(vec2 p){ float v=0.0, a=0.5; for(int i=0;i<5;i++){ v += a*noise(p); p = p*2.03 + vec2(17.1, 9.2); a*=0.5; } return v; }
        void main(){
          vec3 dir = normalize(vDir);
          float h = dir.y;
          vec3 sunH = normalize(vec3(uSunDir.x, 0.0, uSunDir.z));
          float toward = max(dot(normalize(vec3(dir.x, 0.0, dir.z)), sunH), 0.0);
          float sunFace = pow(toward, 2.2);
          vec3 zenith = vec3(0.06, 0.36, 0.88);
          vec3 midSky = mix(vec3(0.22, 0.60, 0.98), vec3(0.40, 0.74, 1.0), sunFace);
          vec3 horizon = mix(vec3(0.66, 0.89, 1.0), vec3(1.0, 0.93, 0.78), sunFace);
          vec3 col = mix(horizon, midSky, smoothstep(0.0, 0.22, h));
          col = mix(col, zenith, smoothstep(0.16, 0.72, h));
          // bright haze hugging the horizon
          col += vec3(0.30, 0.42, 0.46) * exp(-abs(h) * 12.0) * (0.35 + 0.65 * sunFace);
          // puffy clouds
          vec2 cp = dir.xz / (max(h, 0.0) + 0.18) * 1.35 + vec2(uTime * 0.0045, uTime * 0.0018);
          float n = fbm(cp);
          float n2 = fbm(cp * 2.2 + 7.0);
          float cloud = smoothstep(0.50, 0.76, n + n2 * 0.22) * smoothstep(0.015, 0.2, h);
          vec3 cloudDark = vec3(0.64, 0.79, 0.95);
          vec3 cloudLit = mix(vec3(0.96, 0.98, 1.0), vec3(1.25, 1.16, 0.98), sunFace);
          vec3 cloudCol = mix(cloudDark, cloudLit, smoothstep(0.32, 0.78, n2) * 0.85 + sunFace * 0.2);
          col = mix(col, cloudCol, cloud * 0.88);
          // sun
          float s = max(dot(dir, uSunDir), 0.0);
          col += vec3(1.0, 0.88, 0.60) * pow(s, 9.0) * 0.32;
          col += vec3(1.0, 0.94, 0.76) * pow(s, 70.0) * 0.55;
          col += vec3(1.0, 0.97, 0.88) * smoothstep(0.99945, 0.9998, s) * 6.0;
          // below horizon haze
          col = mix(col, vec3(0.42, 0.66, 0.86), smoothstep(0.0, -0.22, h));
          gl_FragColor = vec4(col, 1.0);
        }`,
    }),
  );
  sky.frustumCulled = false;
  world.add(sky);

  // ---- terrain
  const terrainGeo = new THREE.PlaneGeometry(444, 444, 198, 198);
  terrainGeo.rotateX(-Math.PI / 2);
  const pos = terrainGeo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const cGrassA = new THREE.Color('#3f9e4f'), cGrassB = new THREE.Color('#6ecb58'), cDry = new THREE.Color('#b9cf62');
  const cRock = new THREE.Color('#94a2b0'), cRockDark = new THREE.Color('#6d7c8e'), cSnow = new THREE.Color('#f6fbff'), cSand = new THREE.Color('#f0d18c');
  const tmpC = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const y = terrainHeight(x, z);
    pos.setY(i, y);
    const e = 1.6;
    const sx = (terrainHeight(x + e, z) - terrainHeight(x - e, z)) / (2 * e);
    const sz = (terrainHeight(x, z + e) - terrainHeight(x, z - e)) / (2 * e);
    const slope = Math.min(1, Math.hypot(sx, sz) / 1.1);
    const n = 0.5 + 0.25 * Math.sin(x * 0.045 + 0.3) * Math.cos(z * 0.039 - 0.8) + 0.25 * Math.sin(x * 0.11 + z * 0.07);
    tmpC.copy(cGrassA).lerp(cGrassB, n);
    tmpC.lerp(cDry, smooth(0.62, 0.95, n) * 0.55);
    // dusty clearings around landmarks
    let pad = 0;
    for (const p of POIS) { const d = Math.hypot(x - p.x, z - p.z); pad = Math.max(pad, 1 - smooth(p.r * 0.72, p.r + 7, d)); }
    tmpC.lerp(cSand, pad * 0.72);
    // shoreline sand / mud
    const shore = 1 - smooth(LAKE.y + 0.2, LAKE.y + 2.6, y);
    tmpC.lerp(cSand, shore * 0.8);
    if (y < LAKE.y) tmpC.lerp(new THREE.Color('#3f8095'), smooth(LAKE.y, LAKE.y - 3, y) * 0.7);
    // rock on steep / high ground
    const rockT = Math.max(smooth(0.38, 0.78, slope), smooth(17, 34, y));
    const rc = cRock.clone().lerp(cRockDark, Math.min(1, Math.max(0, slope)));
    tmpC.lerp(rc, rockT);
    // snow caps
    tmpC.lerp(cSnow, smooth(46, 62, y + n * 6) * 0.88);
    colors[i * 3] = tmpC.r; colors[i * 3 + 1] = tmpC.g; colors[i * 3 + 2] = tmpC.b;
  }
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  terrainGeo.computeVertexNormals();
  const terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: T.detail, roughness: 0.97, metalness: 0 });
  const terrain = new THREE.Mesh(terrainGeo, terrainMat);
  terrain.receiveShadow = true;
  world.add(terrain);

  // ---- lake water
  const waterUniforms = {
    uTime: { value: 0 }, uSunDir: { value: SUN_DIR.clone() }, uCam: { value: new THREE.Vector3() },
    uFogColor: { value: new THREE.Color(FOG_COLOR) }, uFogDensity: { value: FOG_DENSITY },
  };
  const waterGeo = new THREE.PlaneGeometry(LAKE.r * 2 + 34, LAKE.r * 2 + 34, 36, 36);
  waterGeo.rotateX(-Math.PI / 2);
  const water = new THREE.Mesh(waterGeo, new THREE.ShaderMaterial({
    uniforms: waterUniforms, transparent: true, depthWrite: false,
    vertexShader: `uniform float uTime; varying vec3 vWorld; varying float vWave;
      void main(){ vec3 p = position; float w = sin(p.x*0.28 + uTime*1.1)*0.11 + sin(p.z*0.42 - uTime*1.4)*0.07 + sin((p.x+p.z)*0.71 + uTime*2.1)*0.035;
        p.y += w; vWave = w; vec4 wp = modelMatrix * vec4(p,1.0); vWorld = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: `uniform float uTime; uniform vec3 uSunDir; uniform vec3 uCam; uniform vec3 uFogColor; uniform float uFogDensity;
      varying vec3 vWorld; varying float vWave;
      void main(){
        vec2 p = vWorld.xz;
        float t = uTime;
        vec3 n = normalize(vec3(
          cos(p.x*0.55 + t*1.3)*0.12 + cos((p.x+p.y)*0.9 + p.y*0.35 + t*2.0)*0.05 + cos(p.x*2.4 + p.y*1.3 + t*3.2)*0.025,
          1.0,
          cos(p.y*0.63 - t*1.15)*0.12 + cos(p.y*0.4 - p.x*0.5 + t*1.7)*0.05 + cos(p.y*2.1 - p.x*1.6 + t*2.8)*0.025));
        vec3 v = normalize(uCam - vWorld);
        float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
        vec3 deep = vec3(0.02, 0.38, 0.64);
        vec3 shallow = vec3(0.10, 0.74, 0.82);
        float sunFacing = max(dot(normalize(vec3(-uSunDir.x, 0.0, -uSunDir.z)), normalize(vec3(v.x, 0.0, v.z))), 0.0);
        vec3 horizon = mix(vec3(0.56, 0.82, 0.98), vec3(1.0, 0.94, 0.82), pow(1.0 - sunFacing, 2.0));
        vec3 col = mix(deep, shallow, 0.4 + 0.3 * smoothstep(-0.1, 0.2, vWave));
        col = mix(col, horizon, fres * 0.68);
        vec3 hv = normalize(v + uSunDir);
        float spec = pow(max(dot(n, hv), 0.0), 140.0) * 2.6 + pow(max(dot(n, hv), 0.0), 24.0) * 0.3;
        col += vec3(1.0, 0.96, 0.82) * spec;
        float dist = length(uCam - vWorld);
        float fog = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
        col = mix(col, uFogColor * 0.9, fog);
        gl_FragColor = vec4(col, 0.92);
      }`,
  }));
  water.position.set(LAKE.x, LAKE.y, LAKE.z);
  world.add(water);

  // ---- roads (dirt shoulder + asphalt ribbon)
  const roadMat = new THREE.MeshStandardMaterial({ map: T.road, roughness: 0.94, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide });
  const shoulderMat = new THREE.MeshStandardMaterial({ color: 0xe2c48e, map: T.stucco, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, side: THREE.DoubleSide });
  function ribbon(pts, width, lift, mat, vScale) {
    const line = sampleRoad(pts, 1.9);
    const verts = [], uvs = [], idx = [];
    let dist = 0;
    for (let i = 0; i < line.length; i++) {
      const [x, z] = line[i];
      const [px, pz] = line[Math.max(0, i - 1)];
      const [nx, nz] = line[Math.min(line.length - 1, i + 1)];
      let tx = nx - px, tz = nz - pz; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      const ox = -tz, oz = tx;
      if (i > 0) dist += Math.hypot(x - line[i - 1][0], z - line[i - 1][1]);
      for (const s of [-0.5, 0.5]) {
        const wx = x + ox * width * s, wz = z + oz * width * s;
        verts.push(wx, terrainHeight(wx, wz) + lift, wz);
        uvs.push(s + 0.5, dist / vScale);
      }
      if (i < line.length - 1) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat); m.receiveShadow = true; world.add(m);
    return m;
  }
  for (const r of ROADS) {
    ribbon(r.pts, 7.4, 0.06, shoulderMat, 6);
    ribbon(r.pts, 5.2, 0.12, roadMat, 11);
  }

  // ---- materials / helpers
  const matCache = new Map();
  function mat(color, opts = {}) {
    const key = `${color}|${opts.rough ?? ''}|${opts.metal ?? ''}|${opts.map ? opts.map.uuid : ''}|${opts.emissive ?? ''}|${opts.ei ?? ''}|${opts.side ?? ''}|${opts.transparent ? 1 : 0}|${opts.flat ? 1 : 0}`;
    if (matCache.has(key)) return matCache.get(key);
    const m = new THREE.MeshStandardMaterial({ color, roughness: opts.rough ?? 0.86, metalness: opts.metal ?? 0, map: opts.map || null, emissive: opts.emissive ?? 0x000000, emissiveIntensity: opts.ei ?? 1, side: opts.side ?? THREE.FrontSide, transparent: !!opts.transparent, flatShading: !!opts.flat });
    matCache.set(key, m); return m;
  }
  const basicCache = new Map();
  const basicMat = (map, opts = {}) => {
    const key = `${map.uuid}|${opts.transparent ? 1 : 0}|${opts.side ?? 0}|${opts.color ?? 0xffffff}|${opts.toneMapped ?? 1}|${opts.fog ?? 1}|${opts.depthWrite ?? 1}|${opts.blending ?? 1}`;
    if (basicCache.has(key)) return basicCache.get(key);
    const m = new THREE.MeshBasicMaterial({ map, transparent: !!opts.transparent, side: opts.side ?? THREE.FrontSide, color: opts.color ?? 0xffffff, toneMapped: opts.toneMapped ?? true, fog: opts.fog ?? true, depthWrite: opts.depthWrite ?? true, blending: opts.blending ?? THREE.NormalBlending });
    basicCache.set(key, m); return m;
  };
  const signCache = new Map();
  const signMat = (text, accent, sub) => {
    const key = `${text}|${accent}|${sub}`;
    if (signCache.has(key)) return signCache.get(key);
    const m = basicMat(makeSignTex(text, accent, sub)); signCache.set(key, m); return m;
  };
  const boxG = (w, h, d) => new THREE.BoxGeometry(w, h, d);

  function addMesh(parent, geo, material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, cast = true, receive = true) {
    const m = new THREE.Mesh(geo, material);
    m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
    m.castShadow = cast; m.receiveShadow = receive;
    parent.add(m); return m;
  }
  function planeSign(parent, text, accent, sub, w, h, x, y, z, ry = 0) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), signMat(text, accent, sub));
    m.position.set(x, y, z); m.rotation.y = ry; parent.add(m); return m;
  }

  // window planes on a building face: face = 'front' | 'back' | 'left' | 'right'
  function addWindow(g, face, w, d, u, y, ww, wh, lit) {
    const material = basicMat(lit ? T.winLit : T.winDark);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(ww, wh), material);
    if (face === 'front') { m.position.set(u, y, d / 2 + 0.035); }
    else if (face === 'back') { m.position.set(u, y, -d / 2 - 0.035); m.rotation.y = Math.PI; }
    else if (face === 'right') { m.position.set(w / 2 + 0.035, y, u); m.rotation.y = Math.PI / 2; }
    else { m.position.set(-w / 2 - 0.035, y, u); m.rotation.y = -Math.PI / 2; }
    g.add(m);
  }

  const STYLES = {
    adobe: { wall: 0xf2b273, trim: 0xfff0d8, roof: 0xd95e3c, roofType: 'flat', tex: 'stucco', beams: true },
    garage: { wall: 0xe9dcc0, trim: 0x4f6a7a, roof: 0x5c86a0, roofType: 'flat', tex: 'stucco' },
    warehouse: { wall: 0xa7cbd8, trim: 0x3b5a66, roof: 0xd06a4a, roofType: 'gable', tex: 'metal', rollDoor: true },
    shack: { wall: 0xcf9562, trim: 0x6a4a32, roof: 0x9a6242, roofType: 'gable', tex: 'wood' },
    hq: { wall: 0xdde6ea, trim: 0x2f4150, roof: 0x4f6f80, roofType: 'flat', tex: 'concrete', accentBand: true, techy: true },
    bunker: { wall: 0xaab29c, trim: 0x5f6b58, roof: 0x707a64, roofType: 'flat', tex: 'concrete', bunker: true },
    tech: { wall: 0xf0f2e8, trim: 0x2f4150, roof: 0x536672, roofType: 'flat', tex: 'concrete', accentBand: true, techy: true },
  };

  function buildBuilding(g, s, rng) {
    const st = STYLES[s.style] || STYLES.adobe;
    const { w, d, h } = s;
    const accent = s.accent || (s.team === 0 ? '#4fdcff' : s.team === 1 ? '#ff7a45' : '#ffb454');
    const wallMat = mat(st.wall, { map: T[st.tex], rough: 0.88 });
    const trimMat = mat(st.trim, { map: T.concrete, rough: 0.8 });
    const roofMat = mat(st.roof, { map: T.rust, rough: 0.82, metal: 0.15 });
    const litChance = 0.42;
    const floor2 = s.floors === 2;

    // body + plinth
    addMesh(g, boxG(w, h, d), wallMat, 0, h / 2, 0);
    addMesh(g, boxG(w + 0.24, 0.36, d + 0.24), mat(0x5b564f, { map: T.concrete }), 0, 0.18, 0);
    // corner trim
    if (s.style !== 'bunker' && s.style !== 'warehouse') {
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) addMesh(g, boxG(0.24, h, 0.24), trimMat, sx * (w / 2 - 0.05), h / 2, sz * (d / 2 - 0.05));
    }

    // roof
    if (st.roofType === 'gable') {
      const rh = Math.min(2.4, w * 0.17);
      const half = w / 2 + 0.42;
      const slope = Math.sqrt(half * half + rh * rh);
      const ang = Math.atan2(rh, half);
      addMesh(g, boxG(slope, 0.2, d + 0.85), roofMat, -half / 2, h + rh / 2, 0, 0, 0, ang);
      addMesh(g, boxG(slope, 0.2, d + 0.85), roofMat, half / 2, h + rh / 2, 0, 0, 0, -ang);
      addMesh(g, boxG(0.34, 0.22, d + 0.9), trimMat, 0, h + rh + 0.03, 0);
      // gable end triangles (thin boxes rotated) as warm wall infill
      addMesh(g, boxG(w * 0.72, 0.16, 0.12), wallMat, 0, h + rh * 0.5, d / 2 - 0.05);
    } else {
      addMesh(g, boxG(w + 0.55, 0.34, d + 0.55), roofMat, 0, h + 0.12, 0);
      addMesh(g, boxG(w + 0.22, 0.3, d + 0.22), trimMat, 0, h + 0.4, 0);
      // parapet corners
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) addMesh(g, boxG(0.42, 0.7, 0.42), trimMat, sx * (w / 2 + 0.02), h + 0.3, sz * (d / 2 + 0.02));
    }
    if (st.beams) {
      const beamMat = mat(0x4c3624, { rough: 0.9 });
      for (let i = 0; i < 5; i++) {
        const bx = -w / 2 + 1.3 + i * ((w - 2.6) / 4);
        addMesh(g, new THREE.CylinderGeometry(0.11, 0.13, 0.85, 6), beamMat, bx, h - 0.45, d / 2 + 0.3, Math.PI / 2, 0, 0);
        addMesh(g, new THREE.CylinderGeometry(0.11, 0.13, 0.85, 6), beamMat, bx, h - 0.45, -d / 2 - 0.3, Math.PI / 2, 0, 0);
      }
    }
    if (st.accentBand) {
      addMesh(g, boxG(w + 0.12, 0.34, d + 0.12), mat(new THREE.Color(accent).getHex(), { rough: 0.5, metal: 0.2, emissive: new THREE.Color(accent).getHex(), ei: 0.22 }), 0, h - 1.05, 0);
      addMesh(g, boxG(w + 0.16, 0.08, d + 0.16), mat(0x20262a, { rough: 0.5, metal: 0.5 }), 0, h - 1.27, 0);
    }

    // windows
    const rows = floor2 ? [h * 0.27, h * 0.68] : [h * 0.55];
    const frontCols = Math.max(2, Math.floor(w / 3.4));
    const sideCols = Math.max(1, Math.floor(d / 3.8));
    for (const y of rows) {
      for (let i = 0; i < frontCols; i++) {
        const u = -w / 2 + (i + 0.5) * (w / frontCols);
        if (i === Math.floor(frontCols / 2) && (y === rows[0] || floor2)) continue; // leave space for door/sign
        const ww = 1.45, wh = Math.min(1.25, h * 0.24);
        addWindow(g, 'front', w, d, u, y + (floor2 ? 0.4 : 0.25), ww, wh, rng() < litChance);
        addWindow(g, 'back', w, d, u, y + (floor2 ? 0.4 : 0.25), ww, wh, rng() < litChance);
      }
      for (let i = 0; i < sideCols; i++) {
        const u = -d / 2 + (i + 0.5) * (d / sideCols);
        const ww = 1.25, wh = Math.min(1.15, h * 0.23);
        addWindow(g, 'right', w, d, u, y + (floor2 ? 0.45 : 0.3), ww, wh, rng() < litChance);
        addWindow(g, 'left', w, d, u, y + (floor2 ? 0.45 : 0.3), ww, wh, rng() < litChance);
      }
    }

    // door + roll-up door
    const doorMat = basicMat(steelFor(s.style) ? T.door : T.doorWood);
    if (st.rollDoor) {
      const dm = new THREE.Mesh(new THREE.PlaneGeometry(Math.min(4.4, w * 0.36), 3.2), basicMat(T.rollDoor));
      dm.position.set(-w * 0.18, 1.65, d / 2 + 0.045); g.add(dm);
      const d2 = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 2.15), basicMat(T.door));
      d2.position.set(w * 0.28, 1.1, d / 2 + 0.045); g.add(d2);
      // wall lamps
      addMesh(g, boxG(0.3, 0.16, 0.16), mat(0xffc27a, { emissive: 0xffb454, ei: 2.2 }), -w * 0.18 - 2.6, 3.4, d / 2 + 0.1, 0, 0, 0, false, false);
    } else {
      if (st.bunker) {
        const dm = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 2.2), doorMat);
        dm.position.set(0, 1.12, d / 2 + 0.045); g.add(dm);
        // firing slit
        addMesh(g, boxG(2.6, 0.24, 0.12), mat(0x11161a, { rough: 0.4 }), -w * 0.24, h * 0.6, d / 2 + 0.04);
        addMesh(g, boxG(0.28, 0.85, 0.12), mat(0x11161a, { rough: 0.4 }), w * 0.25, h * 0.6, d / 2 + 0.035, 0, 0, 0.5);
      } else {
        const dm = new THREE.Mesh(new THREE.PlaneGeometry(1.25, 2.25), doorMat);
        dm.position.set(0, 1.14, d / 2 + 0.045); g.add(dm);
        // awning over street-level doors
        if (s.style === 'adobe' || s.style === 'shack' || s.style === 'garage') {
          const aw = Math.min(4.2, w * 0.46);
          addMesh(g, boxG(aw, 0.14, 1.5), roofMat, 0, 2.55, d / 2 + 0.68, 0.12, 0, 0);
          for (const sx of [-1, 1]) addMesh(g, new THREE.CylinderGeometry(0.055, 0.055, 2.45, 6), trimMat, sx * (aw / 2 - 0.2), 1.25, d / 2 + 1.28);
        }
      }
    }
    // back door
    const bd = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 2.05), selectedDoorMat(s));
    bd.position.set(w * 0.25, 1.05, -d / 2 - 0.045); bd.rotation.y = Math.PI; g.add(bd);

    // sign
    if (s.sign) {
      const sw = Math.min(w * 0.64, 7.6);
      planeSign(g, s.sign, accent, '', sw, sw * 0.2, 0, Math.min(h - 0.9, (floor2 ? h * 0.56 : h - 1.0)), d / 2 + 0.09);
    }

    // roof props
    const acMat = mat(0x565e61, { rough: 0.6, metal: 0.5 });
    const ac = (x, z) => {
      addMesh(g, boxG(1.35, 0.75, 1.0), acMat, x, h + 0.86, z);
      addMesh(g, new THREE.CylinderGeometry(0.3, 0.3, 0.09, 10), mat(0x22282a, { metal: 0.5 }), x + 0.2, h + 1.27, z, 0, 0, 0, false, false);
    };
    if (st.roofType === 'flat') {
      ac(-w * 0.24, -d * 0.16);
      if (w > 9) ac(w * 0.2, -d * 0.12);
      // antenna
      addMesh(g, new THREE.CylinderGeometry(0.035, 0.05, 2.2, 5), acMat, w * 0.32, h + 1.65, d * 0.15);
      addMesh(g, boxG(0.9, 0.04, 0.04), acMat, w * 0.32, h + 2.45, d * 0.15);
    } else {
      // gable roof vents
      addMesh(g, boxG(0.7, 0.8, 0.7), acMat, w * 0.2, h + Math.min(2.4, w * 0.17) * 0.65 + 0.3, -d * 0.15);
      addMesh(g, new THREE.CylinderGeometry(0.16, 0.16, 1.0, 8), roofMat, -w * 0.15, h + Math.min(2.4, w * 0.17) * 0.7 + 0.4, d * 0.1);
    }
  }
  function steelFor(style) { return style !== 'shack' && style !== 'adobe' && style !== 'garage'; }
  function selectedDoorMat(s) { return basicMat(steelFor(s.style) ? T.door : T.doorWood); }

  function buildContainer(g, s) {
    const colors = { rust: 0xd8653a, teal: 0x2fa7b0, olive: 0x9aa64a, navy: 0x3963a8, blue: 0x3d8fdb, charcoal: 0x5a646b };
    const col = colors[s.color] || colors.rust;
    const { w, d, h } = s;
    const cMat = mat(col, { map: T.metal, rough: 0.68, metal: 0.25 });
    addMesh(g, boxG(w, h, d), cMat, 0, h / 2, 0);
    addMesh(g, boxG(w + 0.08, 0.12, d + 0.08), mat(new THREE.Color(col).multiplyScalar(0.75).getHex(), { map: T.metal, rough: 0.7, metal: 0.25 }), 0, h - 0.08, 0);
    addMesh(g, boxG(w + 0.06, 0.12, d + 0.06), mat(0x2a2c2c, { metal: 0.4 }), 0, 0.1, 0);
    const dark = mat(new THREE.Color(col).multiplyScalar(0.6).getHex(), { rough: 0.6, metal: 0.4 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) addMesh(g, boxG(0.13, h, 0.13), dark, sx * (w / 2 - 0.03), h / 2, sz * (d / 2 - 0.03));
    // lock rods on doors (+X end)
    for (const sz of [-0.28, 0.28]) addMesh(g, new THREE.CylinderGeometry(0.035, 0.035, h * 0.84, 6), mat(0x9aa0a1, { metal: 0.7, rough: 0.4 }), w / 2 + 0.04, h * 0.5, sz * d);
    // code plate
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(Math.min(3.2, w * 0.55), Math.min(3.2, w * 0.55) * 0.19), signMat('ASHFALL LINE', '#e9e2d2', `UNIT ${String(Math.abs(Math.round(s.x * 3 + s.z)) % 900 + 100)}`));
    plate.position.set(-w * 0.1, h * 0.68, d / 2 + 0.04); g.add(plate);
  }

  function buildCrate(g, s) {
    addMesh(g, boxG(s.w, s.h, s.d), mat(0xffffff, { map: T.crate, rough: 0.9 }), 0, s.h / 2, 0);
  }

  function buildSandbag(g, s) {
    const t = T.sandbag.clone(); t.needsUpdate = true; t.repeat.set(Math.max(1, s.w / 1.3), Math.max(1, Math.round(s.h / 0.36)));
    const m = new THREE.MeshStandardMaterial({ map: t, roughness: 1 });
    addMesh(g, boxG(s.w, s.h, s.d), m, 0, s.h / 2, 0);
  }

  function buildRuinWall(g, s) {
    const stoneMat = mat(0xb3a48d, { map: T.stone, rough: 0.96 });
    const darkStone = mat(0x91836e, { map: T.stone, rough: 0.98 });
    const { w, d, h } = s;
    addMesh(g, boxG(w, h * 0.84, d), stoneMat, 0, h * 0.42, 0);
    addMesh(g, boxG(w + 0.3, 0.32, d + 0.3), darkStone, 0, 0.16, 0);
    // broken crown blocks
    const long = w > d;
    const L = long ? w : d;
    for (let i = 0; i < 4; i++) {
      const bl = L * (0.12 + (i % 2) * 0.08), bh = h * (0.08 + ((i * 7) % 3) * 0.045);
      const off = -L * 0.36 + i * L * 0.24;
      if (long) addMesh(g, boxG(bl, bh, d * 0.94), stoneMat, off, h * 0.84 + bh / 2, 0);
      else addMesh(g, boxG(w * 0.94, bh, bl), stoneMat, 0, h * 0.84 + bh / 2, off);
    }
    // cracks / moss blocks
    addMesh(g, boxG(long ? w * 0.25 : w + 0.06, 0.7, long ? d + 0.06 : d * 0.25), darkStone, long ? w * 0.2 : 0, h * 0.3, long ? 0 : d * 0.2);
  }

  function buildColumn(g, s) {
    const stoneMat = mat(0xb9aa92, { map: T.stone, rough: 0.95 });
    const r = s.w / 2;
    addMesh(g, boxG(s.w + 0.35, 0.42, s.w + 0.35), mat(0x9a8c76, { map: T.stone }), 0, 0.21, 0);
    addMesh(g, new THREE.CylinderGeometry(r * 0.86, r * 0.94, s.h - 0.8, 12), stoneMat, 0, 0.42 + (s.h - 0.8) / 2, 0);
    if (s.h > 3) {
      addMesh(g, boxG(s.w + 0.25, 0.32, s.w + 0.25), stoneMat, 0, s.h - 0.16, 0);
      addMesh(g, new THREE.CylinderGeometry(r * 0.95, r * 0.8, 0.35, 12), stoneMat, 0, s.h - 0.5, 0);
    }
  }

  function buildPlinth(g, s) {
    addMesh(g, boxG(s.w, s.h, s.d), mat(0xac9d85, { map: T.stone, rough: 0.96 }), 0, s.h / 2, 0);
    addMesh(g, boxG(s.w + 0.3, 0.16, s.d + 0.3), mat(0x8f816d, { map: T.stone }), 0, 0.08, 0);
  }

  function buildWatchtower(g, s) {
    const { w, d, h } = s;
    const wood = mat(0x6d543b, { map: T.wood, rough: 0.86 });
    const metal = mat(0x4d5558, { map: T.metal, rough: 0.65, metal: 0.35 });
    const legMat = s.style === 'metal' ? metal : wood;
    const ix = w / 2 - 0.3, iz = d / 2 - 0.3;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) addMesh(g, boxG(0.26, h - 0.2, 0.26), legMat, sx * ix, (h - 0.2) / 2, sz * iz);
    // cross braces (2 levels)
    const braceLen = Math.hypot(ix * 2, h * 0.36) + 0.2;
    const braceAng = Math.atan2(ix * 2, h * 0.36);
    for (const sz of [-1, 1]) {
      addMesh(g, boxG(0.09, braceLen, 0.09), legMat, 0, h * 0.3, sz * iz, 0, 0, braceAng);
      addMesh(g, boxG(0.09, braceLen, 0.09), legMat, 0, h * 0.3, sz * iz, 0, 0, -braceAng);
    }
    for (const sx of [-1, 1]) {
      addMesh(g, boxG(0.09, braceLen, 0.09), legMat, sx * ix, h * 0.3, 0, braceAng, 0, 0);
      addMesh(g, boxG(0.09, braceLen, 0.09), legMat, sx * ix, h * 0.3, 0, -braceAng, 0, 0);
    }
    // deck + rails
    const deckMat = wood;
    addMesh(g, boxG(w + 0.5, 0.28, d + 0.5), deckMat, 0, h - 0.26, 0);
    const ry = h + 0.6;
    for (const sz of [-1, 1]) {
      addMesh(g, boxG(w + 0.45, 0.1, 0.1), legMat, 0, ry, sz * (d / 2 + 0.22));
      addMesh(g, boxG(w + 0.45, 0.07, 0.07), legMat, 0, ry - 0.42, sz * (d / 2 + 0.22));
    }
    for (const sx of [-1, 1]) {
      addMesh(g, boxG(0.1, 0.1, d + 0.45), legMat, sx * (w / 2 + 0.22), ry, 0);
      addMesh(g, boxG(0.07, 0.07, d + 0.45), legMat, sx * (w / 2 + 0.22), ry - 0.42, 0);
    }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) addMesh(g, boxG(0.11, 1.25, 0.11), legMat, sx * (w / 2 + 0.22), h + 0.45, sz * (d / 2 + 0.22));
    // roof
    const roofMat = mat(0x5d4c3d, { map: T.rust, rough: 0.8, metal: 0.15 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) addMesh(g, boxG(0.13, 1.85, 0.13), legMat, sx * (w / 2 + 0.06), h + 0.9, sz * (d / 2 + 0.06));
    addMesh(g, boxG(w + 1.0, 0.18, d + 1.0), roofMat, 0, h + 1.88, 0, 0, 0, 0.02);
    addMesh(g, boxG(w + 0.5, 0.3, 0.12), roofMat, 0, h + 2.04, d / 2 + 0.35);
    // ladder
    for (const sx of [-0.27, 0.27]) addMesh(g, boxG(0.06, h, 0.06), metal, sx, h / 2, -iz - 0.2);
    for (let i = 0; i < 11; i++) addMesh(g, boxG(0.58, 0.05, 0.05), metal, 0, 0.5 + i * (h - 0.9) / 10, -iz - 0.2);
    // warm work light under the roof
    addMesh(g, boxG(0.45, 0.12, 0.45), mat(0xffd08a, { emissive: 0xffb454, ei: 2.0 }), 0, h + 1.62, 0, 0, 0, 0, false, false);
  }

  function buildWatertower(g, s) {
    const { w, h } = s;
    const metal = mat(0x596165, { map: T.metal, rough: 0.68, metal: 0.35 });
    const rustMat = mat(0x8a5a3e, { map: T.rust, rough: 0.78, metal: 0.2 });
    const wood = mat(0x5e4832, { map: T.wood, rough: 0.9 });
    const ix = w / 2 - 0.25, legH = h - 3.6;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) addMesh(g, boxG(0.32, legH, 0.32), wood, sx * ix, legH / 2, sz * ix);
    // braces
    const bl = Math.hypot(ix * 2, legH * 0.34) + 0.2, ba = Math.atan2(ix * 2, legH * 0.34);
    for (const sz of [-1, 1]) {
      addMesh(g, boxG(0.11, bl, 0.11), wood, 0, legH * 0.28, sz * ix, 0, 0, ba);
      addMesh(g, boxG(0.11, bl, 0.11), wood, 0, legH * 0.28, sz * ix, 0, 0, -ba);
      addMesh(g, boxG(0.11, bl, 0.11), wood, 0, legH * 0.66, sz * ix, 0, 0, ba);
      addMesh(g, boxG(0.11, bl, 0.11), wood, 0, legH * 0.66, sz * ix, 0, 0, -ba);
    }
    for (const sx of [-1, 1]) {
      addMesh(g, boxG(0.11, bl, 0.11), wood, sx * ix, legH * 0.28, 0, ba, 0, 0);
      addMesh(g, boxG(0.11, bl, 0.11), wood, sx * ix, legH * 0.28, 0, -ba, 0, 0);
      addMesh(g, boxG(0.11, bl, 0.11), wood, sx * ix, legH * 0.66, 0, ba, 0, 0);
      addMesh(g, boxG(0.11, bl, 0.11), wood, sx * ix, legH * 0.66, 0, -ba, 0, 0);
    }
    // central riser
    addMesh(g, new THREE.CylinderGeometry(0.42, 0.5, legH, 10), metal, 0, legH / 2, 0);
    // cross deck
    addMesh(g, boxG(w + 0.9, 0.2, w + 0.9), wood, 0, legH + 0.1, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) addMesh(g, boxG(0.12, 1.1, 0.12), wood, sx * (ix + 0.2), legH + 0.72, sz * (ix + 0.2));
    // tank
    const tankR = 2.55, tankH = 3.3, ty = legH + 0.35 + tankH / 2;
    addMesh(g, new THREE.CylinderGeometry(tankR, tankR, tankH, 20), rustMat, 0, ty, 0);
    for (const dy of [-1.15, 0, 1.15]) addMesh(g, new THREE.CylinderGeometry(tankR + 0.05, tankR + 0.05, 0.18, 20), metal, 0, ty + dy, 0);
    addMesh(g, new THREE.ConeGeometry(tankR + 0.35, 1.65, 20), mat(0x7a4a33, { map: T.rust, rough: 0.8, metal: 0.2 }), 0, ty + tankH / 2 + 0.82, 0);
    addMesh(g, new THREE.CylinderGeometry(0.06, 0.06, 1.2, 6), metal, 0, ty + tankH / 2 + 2.0, 0);
    // sign frame facing +Z
    planeSign(g, 'CROSSROADS', '#ffb454', 'POP. 214 · ELEV. 310M', 6.2, 1.42, 0, legH * 0.62, ix + 0.36);
    addMesh(g, boxG(6.5, 1.65, 0.14), mat(0x24292c, { rough: 0.7 }), 0, legH * 0.62, ix + 0.27);
    // hanging lantern
    addMesh(g, new THREE.SphereGeometry(0.22, 10, 8), mat(0xffd9a0, { emissive: 0xffb454, ei: 3.0 }), 0, legH - 0.5, 0, 0, 0, 0, false, false);
    const pl = new THREE.PointLight(0xffb066, 38, 30, 2); pl.position.set(0, legH - 0.5, 0.8); g.add(pl);
  }

  function buildCanopy(g, s) {
    const { w, d, h } = s;
    const steel = mat(0x9aa1a0, { map: T.metal, rough: 0.5, metal: 0.5 });
    const accent = mat(0xe0813a, { rough: 0.5, emissive: 0xff8a3d, ei: 0.25 });
    const ix = w / 2 - 0.35, iz = d / 2 - 0.35;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) addMesh(g, boxG(0.3, h - 0.35, 0.3), steel, sx * ix, (h - 0.35) / 2, sz * iz);
    addMesh(g, boxG(w + 0.8, 0.34, d + 0.8), mat(0xd7d3c8, { map: T.concrete, rough: 0.7 }), 0, h - 0.17, 0);
    addMesh(g, boxG(w + 0.92, 0.2, d + 0.92), accent, 0, h - 0.4, 0);
    // light bars
    const lightMat = mat(0xfff1d0, { emissive: 0xffcf8a, ei: 3.2 });
    for (const lx of [-w * 0.3, 0, w * 0.3]) addMesh(g, boxG(2.2, 0.08, 0.3), lightMat, lx, h - 0.62, 0, 0, 0, 0, false, false);
    // kiosk
    addMesh(g, boxG(3.9, 2.55, 2.6), mat(0xd9d2c2, { map: T.stucco, rough: 0.85 }), 0, 1.275, 0);
    addMesh(g, boxG(3.96, 0.3, 2.66), mat(0x3a4347, { rough: 0.6 }), 0, 2.5, 0);
    addWindow(g, 'front', 3.9, 2.6, 0, 1.55, 2.7, 1.05, true);
    addWindow(g, 'right', 3.9, 2.6, 0, 1.55, 1.6, 0.95, true);
    addWindow(g, 'left', 3.9, 2.6, 0, 1.55, 1.6, 0.95, true);
    // pumps
    for (const px of [-ix + 0.7, ix - 0.7]) {
      addMesh(g, boxG(0.72, 1.55, 0.52), mat(0xd6d3ca, { rough: 0.5, metal: 0.25 }), px, 0.78, 0.3);
      addMesh(g, boxG(0.76, 0.2, 0.56), accent, px, 1.54, 0.3);
      addMesh(g, boxG(0.42, 0.3, 0.04), mat(0x6fe2ff, { emissive: 0x47d6ff, ei: 1.5 }), px, 1.15, 0.57, 0, 0, 0, false, false);
    }
    planeSign(g, s.sign || 'CROSSROADS FUEL', '#ffb454', 'OPEN ALL HOURS', w + 1.0, (w + 1.0) * 0.2, 0, h + 0.3, d / 2 + 0.3);
    addMesh(g, boxG(w + 0.8, 2.0, 0.16), mat(0x1d2226, { rough: 0.7 }), 0, h + 0.3, d / 2 + 0.18);
    const pl = new THREE.PointLight(0xffc57e, 32, 20, 2); pl.position.set(0, h - 1.2, 1.4); g.add(pl);
  }

  function buildRadar(g, s, dishRef) {
    const { w, h } = s;
    addMesh(g, boxG(w, h, w), mat(0xb3b0a3, { map: T.concrete, rough: 0.85 }), 0, h / 2, 0);
    addMesh(g, boxG(w + 0.3, 0.3, w + 0.3), mat(0x3a4246, { rough: 0.6 }), 0, h + 0.1, 0);
    addMesh(g, boxG(w + 0.16, 0.26, w + 0.16), mat(0xff7a45, { rough: 0.5, emissive: 0xff7a45, ei: 0.28 }), 0, h - 0.8, 0);
    addMesh(g, new THREE.CylinderGeometry(0.65, 0.85, 1.6, 10), mat(0x626b6e, { metal: 0.5, rough: 0.5 }), 0, h + 0.95, 0);
    const dish = new THREE.Group(); dish.position.set(0, h + 2.6, 0); g.add(dish);
    const bowlMat = mat(0xd9d7cf, { side: THREE.DoubleSide, rough: 0.45, metal: 0.35 });
    const bowl = new THREE.Mesh(new THREE.SphereGeometry(2.6, 22, 10, 0, Math.PI * 2, 0, Math.PI * 0.36), bowlMat);
    bowl.rotation.x = -1.05; bowl.position.set(0, 0.5, 0); bowl.castShadow = true; dish.add(bowl);
    const back = new THREE.Mesh(new THREE.SphereGeometry(2.62, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.18), mat(0x4a5255, { metal: 0.4, rough: 0.5 }));
    back.rotation.x = -1.05; back.position.set(0, 0.5, 0); dish.add(back);
    addMesh(dish, new THREE.CylinderGeometry(0.05, 0.05, 2.4, 6), mat(0x3a4143, { metal: 0.5 }), 0, 1.3, 0.9, 0.8, 0, 0);
    addMesh(dish, new THREE.SphereGeometry(0.16, 8, 6), mat(0xff5a3a, { emissive: 0xff4a2a, ei: 3 }), 0, 2.3, 1.75, 0, 0, 0, false, false);
    dish.userData.dynamic = true; dishRef.push(dish);
    planeSign(g, 'RELAY 07', '#ff7a45', '', 3.2, 0.7, 0, h * 0.7, w / 2 + 0.06);
  }

  function buildPier(g, s) {
    const { w, d, top } = s;
    // group is at y=0 for piers
    const woodMat = mat(0x9b7d59, { map: T.wood, rough: 0.9 });
    const postMat = mat(0x5b4630, { map: T.wood, rough: 0.95 });
    addMesh(g, boxG(w, 0.26, d), woodMat, 0, top - 0.13, 0);
    const posts = 7;
    for (let i = 0; i < posts; i++) {
      const px = -w / 2 + 0.35 + i * ((w - 0.7) / (posts - 1));
      for (const sz of [-1, 1]) {
        addMesh(g, new THREE.CylinderGeometry(0.16, 0.19, 7.2, 7), postMat, px, top - 3.4, sz * (d / 2 - 0.16));
        if (i === posts - 1) { addMesh(g, new THREE.CylinderGeometry(0.07, 0.09, 2.3, 6), postMat, px, top + 1.15, sz * (d / 2 - 0.16)); addMesh(g, boxG(0.34, 0.36, 0.34), mat(0xffd18a, { emissive: 0xffb454, ei: 2.6 }), px, top + 2.45, sz * (d / 2 - 0.16), 0, 0, 0, false, false); addMesh(g, boxG(0.42, 0.08, 0.42), postMat, px, top + 2.66, sz * (d / 2 - 0.16)); }
      }
    }
    // cross beams
    for (let i = 0; i < 4; i++) {
      const px = -w / 2 + w * (0.12 + i * 0.25);
      addMesh(g, boxG(0.22, 0.22, d + 0.2), postMat, px, top - 0.4, 0);
    }
  }

  function buildBoat(g, s) {
    const w = s.w, d = s.d;
    const hullMat = s.style === 'blue' ? mat(0x456b86, { rough: 0.6 }) : mat(0x7c5c3f, { map: T.wood, rough: 0.85 });
    const inner = mat(0x5a4632, { map: T.wood, rough: 0.9 });
    addMesh(g, boxG(w * 0.66, 0.8, d), hullMat, -w * 0.1, 0.35, 0);
    const bow = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.62, w * 0.42, 4), hullMat);
    bow.scale.set(1, 1, d / 1.24);
    bow.rotation.z = -Math.PI / 2; bow.rotation.y = Math.PI / 4;
    bow.position.set(w * 0.32, 0.35, 0); bow.castShadow = true; g.add(bow);
    addMesh(g, boxG(w * 0.56, 0.1, d * 0.78), inner, -w * 0.1, 0.76, 0);
    addMesh(g, boxG(w * 0.22, 0.85, d * 0.64), mat(0xd8d0c0, { map: T.stucco }), -w * 0.2, 1.15, 0);
    addMesh(g, boxG(w * 0.25, 0.12, d * 0.7), mat(0x3b4a55, { rough: 0.6 }), -w * 0.2, 1.63, 0);
    addMesh(g, new THREE.CylinderGeometry(0.055, 0.065, 2.3, 6), mat(0x5f5a50, { metal: 0.3 }), w * 0.12, 1.9, 0);
  }

  // compile all structures
  const dishRefs = [];
  const boatRefs = [];
  const structureRoot = new THREE.Group();
  world.add(structureRoot);
  const rngWorld = mulberry32(WORLD.seed);
  for (const s of STRUCTURES) {
    const g = new THREE.Group();
    if (s.kind === 'pier') { g.position.set(s.x, 0, s.z); }
    else if (s.kind === 'boat') { g.position.set(s.x, LAKE.y + 0.2, s.z); }
    else { g.position.set(s.x, structureBaseY(s), s.z); }
    g.rotation.y = THREE.MathUtils.degToRad(s.yaw || 0);
    switch (s.kind) {
      case 'building': buildBuilding(g, s, rngWorld); break;
      case 'container': buildContainer(g, s); break;
      case 'crate': buildCrate(g, s); break;
      case 'sandbag': buildSandbag(g, s); break;
      case 'ruinWall': buildRuinWall(g, s); break;
      case 'column': buildColumn(g, s); break;
      case 'plinth': buildPlinth(g, s); break;
      case 'watchtower': buildWatchtower(g, s); break;
      case 'watertower': buildWatertower(g, s); break;
      case 'canopy': buildCanopy(g, s); break;
      case 'radar': buildRadar(g, s, dishRefs); break;
      case 'pier': buildPier(g, s); break;
      case 'boat': buildBoat(g, s); g.userData.dynamic = true; boatRefs.push({ g, baseY: LAKE.y + 0.2, phase: rngWorld() * 6 }); break;
      default: break;
    }
    structureRoot.add(g);
  }
  // Collapse all static structure geometry into one mesh per material (big draw-call win).
  function mergeStatic(root) {
    root.updateMatrixWorld(true);
    const buckets = new Map();
    root.traverse((o) => {
      if (!o.isMesh || o.isInstancedMesh) return;
      let p = o;
      while (p && p !== root) { if (p.userData.dynamic) return; p = p.parent; }
      const m = o.material;
      if (!m || Array.isArray(m) || m.transparent || !o.geometry || !o.geometry.attributes.position) return;
      let b = buckets.get(m.uuid);
      if (!b) { b = { mat: m, geos: [], meshes: [], cast: false, recv: false }; buckets.set(m.uuid, b); }
      const geo = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      for (const name of Object.keys(geo.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') geo.deleteAttribute(name);
      geo.applyMatrix4(o.matrixWorld);
      b.geos.push(geo); b.meshes.push(o); b.cast = b.cast || o.castShadow; b.recv = b.recv || o.receiveShadow;
    });
    let mergedCount = 0;
    for (const b of buckets.values()) {
      if (b.geos.length < 2) { b.geos[0].dispose(); continue; }
      const merged = mergeGeometries(b.geos, false);
      if (!merged) { b.geos.forEach((g) => g.dispose()); continue; }
      b.geos.forEach((g) => g.dispose());
      for (const mesh of b.meshes) mesh.parent.remove(mesh);
      const mesh = new THREE.Mesh(merged, b.mat);
      mesh.castShadow = b.cast; mesh.receiveShadow = b.recv;
      root.add(mesh); mergedCount++;
    }
    return mergedCount;
  }
  const mergedCount = mergeStatic(structureRoot);
  structureRoot.userData.merged = mergedCount;
  // a couple of warm point lights at faction HQs
  for (const [lx, ly, lz] of [[-146, 13, 10], [146, 13, -2]]) {
    const pl = new THREE.PointLight(0xffb167, 46, 26, 2);
    pl.position.set(lx, ly, lz); world.add(pl);
  }

  // ---- scenery scattering
  function nearStructure(x, z, pad) {
    for (const s of STRUCTURES) {
      if (s.kind === 'boat' || s.kind === 'pier') continue;
      const r = Math.max(s.w, s.d) / 2 + pad;
      if (Math.abs(x - s.x) < r && Math.abs(z - s.z) < r) return true;
    }
    return false;
  }
  function clearOfPois(x, z, pad) {
    for (const p of POIS) if (Math.hypot(x - p.x, z - p.z) < p.r + pad) return false;
    return true;
  }
  const forestNoise = (x, z) => 0.5 + 0.28 * Math.sin(x * 0.031 + 1.2) * Math.cos(z * 0.027 - 0.4) + 0.22 * Math.sin((x + z) * 0.049 + 0.6);

  function colorGeo(geo, hex) {
    if (geo.index) geo = geo.toNonIndexed();
    const c = new THREE.Color(hex); const n = geo.attributes.position.count; const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
    geo.setAttribute('color', new THREE.BufferAttribute(arr, 3)); return geo;
  }
  function makePine(height = 7.5, spread = 2.0) {
    const parts = [];
    const trunk = colorGeo(new THREE.CylinderGeometry(0.17, 0.3, height * 0.5, 6), '#7a5236'); trunk.translate(0, height * 0.25, 0); parts.push(trunk);
    const greens = ['#1f7f4a', '#2b9c58', '#42be6a'];
    for (let i = 0; i < 3; i++) {
      const f = i / 2;
      const r = spread * (1 - f * 0.44), ch = height * 0.38;
      const cone = colorGeo(new THREE.ConeGeometry(r, ch, 7), greens[i]);
      cone.translate((i % 2 ? 0.12 : -0.08), height * (0.38 + i * 0.23), (i % 2 ? -0.1 : 0.08));
      parts.push(cone);
    }
    return mergeGeometries(parts, false);
  }
  function makeBroadleaf(height = 6, spread = 1.8) {
    const parts = [];
    const trunk = colorGeo(new THREE.CylinderGeometry(0.2, 0.34, height * 0.55, 6), '#7d5636'); trunk.translate(0, height * 0.275, 0); parts.push(trunk);
    for (let i = 0; i < 3; i++) {
      const r = spread * (i === 0 ? 1 : 0.72);
      const blob = colorGeo(new THREE.IcosahedronGeometry(r, 1), i === 0 ? '#7fd94a' : i === 1 ? '#a8e85a' : '#d6ec7c');
      blob.scale(1, 0.78, 1);
      blob.translate((i - 1) * spread * 0.62, height * (0.66 + (i === 1 ? 0.16 : 0)), (i === 1 ? 0.4 : -0.3) * spread * 0.5);
      parts.push(blob);
    }
    return mergeGeometries(parts, false);
  }
  function makeRockGeo(seed) {
    const rng = mulberry32(seed);
    const g = new THREE.IcosahedronGeometry(1, 1);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const s = 0.72 + rng() * 0.55;
      p.setXYZ(i, p.getX(i) * s, p.getY(i) * s * 0.72, p.getZ(i) * s);
    }
    g.computeVertexNormals();
    return colorGeo(g, seed % 2 ? '#b3bfca' : '#96a3b0');
  }

  const treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0, flatShading: true });
  const rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, flatShading: true });
  const dummy = new THREE.Object3D();
  const icolor = new THREE.Color();

  function collectScatter(count, kind) {
    const out = []; const rng = mulberry32(WORLD.seed + kind.length * 977);
    let tries = 0;
    while (out.length < count && tries < count * 70) {
      tries++;
      const x = (rng() * 2 - 1) * 206, z = (rng() * 2 - 1) * 206;
      const y = terrainHeight(x, z);
      if (kind === 'tree') {
        if (y < LAKE.y + 0.8 || y > 36) continue;
        if (Math.hypot(x - LAKE.x, z - LAKE.z) < LAKE.r + 3) continue;
        if (!clearOfPois(x, z, 5)) continue;
        if (distToRoads(x, z) < 5.8) continue;
        if (nearStructure(x, z, 4)) continue;
        const density = forestNoise(x, z) + (rng() - 0.5) * 0.24;
        if (density < 0.5 && rng() > 0.2) continue;
        out.push({ x, y, z, s: 0.75 + rng() * 0.75, rot: rng() * Math.PI * 2, v: rng() });
      } else if (kind === 'rock') {
        if (Math.abs(x) > 200 || Math.abs(z) > 200) continue;
        if (!clearOfPois(x, z, -6)) continue;
        if (distToRoads(x, z) < 4.2) continue;
        if (nearStructure(x, z, 2)) continue;
        out.push({ x, y, z, s: 0.35 + rng() * rng() * 2.3, rot: rng() * Math.PI * 2, v: rng() });
      } else {
        if (y < LAKE.y + 0.4 || y > 30) continue;
        if (!clearOfPois(x, z, 1)) continue;
        if (distToRoads(x, z) < 4.2) continue;
        if (Math.hypot(x - LAKE.x, z - LAKE.z) < LAKE.r + 2) continue;
        if (nearStructure(x, z, 1)) continue;
        out.push({ x, y, z, s: 0.5 + rng() * 0.7, rot: rng() * Math.PI * 2, v: rng() });
      }
    }
    return out;
  }

  function addInstanced(geo, material, items, { shadow = true, colorFn = null, flatY = false } = {}) {
    const mesh = new THREE.InstancedMesh(geo, material, items.length);
    mesh.frustumCulled = false;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      dummy.position.set(it.x, it.y + (flatY ? 0 : 0), it.z);
      dummy.rotation.set(0, it.rot, 0);
      dummy.scale.set(it.s, it.s * (0.9 + it.v * 0.2), it.s);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      if (colorFn) { colorFn(it, icolor); mesh.setColorAt(i, icolor); }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = shadow; mesh.receiveShadow = true;
    world.add(mesh);
    return mesh;
  }

  // trees: mix of pines and golden broadleaf
  const itemsA = collectScatter(300, 'tree'), itemsB = collectScatter(240, 'tree'), itemsC = collectScatter(170, 'tree');
  addInstanced(makePine(7.5, 1.95), treeMat, itemsA, { colorFn: (it, c) => c.setRGB(0.86 + it.v * 0.25, 0.9 + it.v * 0.2, 0.84 + it.v * 0.2) });
  addInstanced(makePine(9.5, 2.3), treeMat, itemsB, { colorFn: (it, c) => c.setRGB(0.82 + it.v * 0.25, 0.88 + it.v * 0.22, 0.82 + it.v * 0.18) });
  const broadItems = collectScatter(200, 'tree');
  addInstanced(makeBroadleaf(6.2, 1.85), treeMat, broadItems, {
    colorFn: (it, c) => {
      if (it.v < 0.26) c.setRGB(1.0, 0.82, 0.3);        // sunny gold
      else if (it.v < 0.46) c.setRGB(1.0, 0.6, 0.28);   // tangerine
      else if (it.v < 0.86) c.setRGB(0.72, 1.0, 0.45);  // spring green
      else c.setRGB(1.0, 0.4, 0.42);                    // blossom pink
    },
  });
  // rocks
  const rockItems = collectScatter(480, 'rock');
  const rocks = [makeRockGeo(3), makeRockGeo(8), makeRockGeo(21)];
  for (let i = 0; i < 3; i++) {
    const subset = rockItems.filter((_, idx) => idx % 3 === i);
    addInstanced(rocks[i], rockMat, subset, { shadow: false, colorFn: (it, c) => { const v = 0.9 + it.v * 0.2; c.setRGB(v, v * 0.98, v * 0.96); } });
  }
  // shrubs
  const shrubGeo = colorGeo(new THREE.IcosahedronGeometry(0.65, 0).toNonIndexed(), '#ffffff');
  shrubGeo.scale(1, 0.62, 1);
  const shrubItems = collectScatter(760, 'shrub');
  addInstanced(shrubGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true }), shrubItems, {
    shadow: false,
    colorFn: (it, c) => { if (it.v < 0.4) c.setRGB(0.34, 0.78, 0.36); else if (it.v < 0.75) c.setRGB(0.58, 0.88, 0.4); else c.setRGB(1.0, 0.62, 0.78); },
  });

  // floating dust motes around the camera
  const dustCount = 240;
  const dustGeo = new THREE.BufferGeometry();
  const dustPos = new Float32Array(dustCount * 3);
  const rngDust = mulberry32(99);
  for (let i = 0; i < dustCount; i++) { dustPos[i * 3] = (rngDust() - 0.5) * 34; dustPos[i * 3 + 1] = rngDust() * 10; dustPos[i * 3 + 2] = (rngDust() - 0.5) * 34; }
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dustCanvas = document.createElement('canvas'); dustCanvas.width = dustCanvas.height = 32;
  const dg = dustCanvas.getContext('2d');
  const dgr = dg.createRadialGradient(16, 16, 0, 16, 16, 16);
  dgr.addColorStop(0, 'rgba(255,255,255,1)'); dgr.addColorStop(0.35, 'rgba(255,255,255,0.5)'); dgr.addColorStop(1, 'rgba(255,255,255,0)');
  dg.fillStyle = dgr; dg.fillRect(0, 0, 32, 32);
  const dustTex = new THREE.CanvasTexture(dustCanvas);
  const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({ color: 0xfff4c8, map: dustTex, size: 0.08, transparent: true, opacity: 0.42, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true }));
  dust.frustumCulled = false;
  world.add(dust);

  // ------------------------------------------------------------------ post-processing
  const GradeShader = {
    uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uVig: { value: 0.2 }, uGrain: { value: 0.012 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform sampler2D tDiffuse; uniform float uTime; uniform float uVig; uniform float uGrain; varying vec2 vUv;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main(){ vec2 uv = vUv; vec4 c = texture2D(tDiffuse, uv);
        vec2 q = uv - 0.5; float d = dot(q, q);
        // crisp, colourful stylised grade: boost saturation, cool shadows, sunny highlights
        float lum = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
        c.rgb = mix(vec3(lum), c.rgb, 1.14);
        c.rgb = mix(c.rgb, c.rgb * vec3(0.96, 1.0, 1.04), (1.0 - smoothstep(0.0, 0.35, lum)) * 0.3);
        c.rgb = mix(c.rgb, c.rgb * vec3(1.04, 1.02, 0.96), smoothstep(0.35, 1.0, lum) * 0.28);
        c.rgb *= 1.0 - smoothstep(0.2, 0.8, d) * uVig;
        float g = hash(uv * vec2(1920.0, 1080.0) + fract(uTime) * 71.0) - 0.5;
        c.rgb += g * uGrain;
        gl_FragColor = vec4(c.rgb, c.a);
      }`,
  };
  const composer = new EffectComposer(renderer);
  let bloomPass = null, gradePass = null;
  composer.addPass(new RenderPass(scene, camera));
  bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.42, 0.55, 0.86);
  composer.addPass(bloomPass);
  gradePass = new ShaderPass(GradeShader);
  composer.addPass(gradePass);
  composer.addPass(new OutputPass());

  let usePost = true, shadowSize = 0;
  const maxShadow = Math.min(4096, renderer.capabilities.maxTextureSize || 2048);
  const maxSamples = renderer.capabilities.maxSamples || 4;
  let compW = window.innerWidth, compH = window.innerHeight, compRatio = renderer.getPixelRatio();
  // Resize the post-processing chain only when its size or pixel ratio really changes.
  function syncComposer(w, h) {
    const ratio = renderer.getPixelRatio();
    if (ratio !== compRatio) { composer.setPixelRatio(ratio); compRatio = ratio; }
    if (w !== compW || h !== compH) { composer.setSize(w, h); compW = w; compH = h; }
  }
  // Edge smoothing lives on the composer buffers, so a sample-count change needs fresh buffers.
  function setSamples(n) {
    for (const rt of [composer.renderTarget1, composer.renderTarget2]) {
      if (rt.samples === n) continue;
      rt.samples = n;
      rt.dispose();
    }
  }
  function applyQuality(q) {
    const p = QUALITY_PRESETS[q] || QUALITY_PRESETS.high;
    usePost = p.post;
    const size = p.shadow > 0 ? Math.min(p.shadow, maxShadow) : 0;
    sun.castShadow = size > 0;
    if (size !== shadowSize) {
      shadowSize = size;
      if (size > 0) sun.shadow.mapSize.set(size, size);
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    }
    if (bloomPass) { bloomPass.strength = p.bloom; bloomPass.enabled = usePost; }
    setSamples(Math.min(p.samples, maxSamples));
    syncComposer(window.innerWidth, window.innerHeight);
  }

  function resize(w, h) {
    renderer.setSize(w, h, false);
    syncComposer(w, h);
  }

  const focus = new THREE.Vector3();
  function update(dt, time, cameraObj) {
    focus.copy(cameraObj.position);
    sky.position.set(focus.x, 0, focus.z);
    skyUniforms.uTime.value = time;
    waterUniforms.uTime.value = time;
    waterUniforms.uCam.value.copy(cameraObj.position);
    // snap shadow focus so the sun shadow texels stay stable
    const fx = Math.round(focus.x / 4) * 4, fz = Math.round(focus.z / 4) * 4;
    sun.position.set(fx + SUN_DIR.x * 150, SUN_DIR.y * 150 + 4, fz + SUN_DIR.z * 150);
    sun.target.position.set(fx, 2, fz);
    sun.target.updateMatrixWorld();
    for (const d of dishRefs) d.rotation.y = time * 0.32;
    for (const b of boatRefs) {
      b.g.position.y = b.baseY + Math.sin(time * 1.15 + b.phase) * 0.12;
      b.g.rotation.z = Math.sin(time * 0.9 + b.phase) * 0.035;
      b.g.rotation.x = Math.cos(time * 0.7 + b.phase) * 0.025;
    }
    dust.position.set(Math.round(focus.x / 6) * 6, 0, Math.round(focus.z / 6) * 6);
    dust.rotation.y = time * 0.012;
    dust.position.y = Math.sin(time * 0.25) * 0.5;
  }

  function render(dt, time) {
    gradePass.uniforms.uTime.value = time;
    if (usePost) composer.render(dt);
    else renderer.render(scene, camera);
  }

  return { update, render, resize, applyQuality, sun, sky, composer, bloomPass, gradePass };
}
