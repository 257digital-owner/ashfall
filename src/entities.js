// Soldier avatars (third person) and the first-person weapon viewmodel.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TEAMS, WEAPONS, PLAYER, clamp, lerp, damp, wrapAngle } from '../shared/config.js';
import { SKIN_BY_ID, getSkin, skinForName } from '../shared/skins.js';

const teamCss = (team) => TEAMS[team]?.color ?? '#4fdcff';

// ------------------------------------------------------------------ shared materials
const MAT = {
  charcoal: new THREE.MeshStandardMaterial({ color: 0x434b51, roughness: 0.75 }),
  boot: new THREE.MeshStandardMaterial({ color: 0x171a1c, roughness: 0.9 }),
  glove: new THREE.MeshStandardMaterial({ color: 0x50524c, roughness: 0.9 }),
  gun: new THREE.MeshStandardMaterial({ color: 0x3b444c, roughness: 0.42, metalness: 0.55, emissive: 0x0b0d10, emissiveIntensity: 0.6 }),
  gunMid: new THREE.MeshStandardMaterial({ color: 0x7b868d, roughness: 0.45, metalness: 0.5 }),
  gunTan: new THREE.MeshStandardMaterial({ color: 0xcaae84, roughness: 0.8 }),
  brass: new THREE.MeshStandardMaterial({ color: 0xc99c45, roughness: 0.35, metalness: 0.8, emissive: 0x3a2508, emissiveIntensity: 0.4 }),
};
const TEAM_GLOW = [
  new THREE.MeshStandardMaterial({ color: 0x0d2630, emissive: 0x4fdcff, emissiveIntensity: 1.8, roughness: 0.4 }),
  new THREE.MeshStandardMaterial({ color: 0x30140a, emissive: 0xff7a45, emissiveIntensity: 1.8, roughness: 0.4 }),
];

// Per-skin parts: primary jacket, secondary undersuit, accent trim, glowing visor, helmet and face.
// mergeRigid bakes the matte parts into vertex colours, so they only carry a colour. Only the glow is a real material.
function makeSkinMats(skin) {
  const glow = new THREE.MeshStandardMaterial({ color: skin.glow, emissive: skin.glow, emissiveIntensity: 1.7, roughness: 0.35 });
  glow.userData.glow = true;
  const secondary = new THREE.Color(skin.secondary);
  const accent = new THREE.Color(skin.accent);
  const paint = (c) => ({ color: c instanceof THREE.Color ? c : new THREE.Color(c), userData: {} });
  return {
    jacket: paint(skin.primary),
    secondary: paint(secondary),
    accent: paint(accent),
    helmet: paint(skin.helmet),
    pack: paint(secondary.clone().lerp(new THREE.Color(0x0a0d12), 0.22)),
    dark: paint(secondary.clone().lerp(new THREE.Color(0x0a0d12), 0.5)),
    vest: paint(secondary.clone().lerp(accent, 0.26)),
    face: paint(skin.skin),
    glow,
    all: [glow],
  };
}

function addPart(parent, geo, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true; m.receiveShadow = true;
  parent.add(m); return m;
}

const SOLDIER_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.18 });
const GLOW_SET = new Set(TEAM_GLOW);

// Bake the static boxes of one rigid body group into a single vertex-colored mesh.
function mergeRigid(top, skip = []) {
  top.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(top.matrixWorld).invert();
  const geos = [], remove = [];
  top.traverse((o) => {
    if (!o.isMesh) return;
    let p = o;
    while (p && p !== top) { if (skip.includes(p)) return; p = p.parent; }
    if (!o.material || GLOW_SET.has(o.material) || o.material.userData?.glow) return;
    const geo = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    for (const name of Object.keys(geo.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') geo.deleteAttribute(name);
    geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    const c = o.material.color;
    const n = geo.attributes.position.count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geos.push(geo); remove.push(o);
  });
  if (!geos.length) return;
  const merged = geos.length > 1 ? mergeGeometries(geos, false) : geos[0];
  if (geos.length > 1) geos.forEach((g) => g.dispose());
  for (const o of remove) { o.parent.remove(o); o.geometry.dispose(); }
  const mesh = new THREE.Mesh(merged, SOLDIER_MAT);
  mesh.castShadow = true; mesh.receiveShadow = true;
  top.add(mesh);
}

// ------------------------------------------------------------------ avatar
export class Avatar {
  constructor(scene, info) {
    this.id = info.id;
    this.scene = scene;
    this.team = info.team;
    this.name = info.name;
    this.bot = !!info.bot;
    this.kills = info.k || 0;
    this.hp = 100;
    this.alive = !!info.alive;
    this.x = info.x; this.y = info.y; this.z = info.z;
    this.tx = info.x; this.ty = info.y; this.tz = info.z;
    this.yaw = info.yaw || 0; this.tyaw = this.yaw;
    this.pitch = info.pitch || 0; this.tpitch = 0;
    this.anim = 0; this.curAnim = 0;
    this.deadT = 0; this.wasAlive = true;
    this.flashT = 0;
    this.phase = Math.random() * 10;
    this.lastHpDrawn = -1;
    this.lastPos = new THREE.Vector3(this.x, this.y, this.z);
    this.speed = 0; this.stride = Math.random() * 6;
    this.crouchT = 0;
    this.noPlate = !!info.noPlate;
    const wantSkin = info.skin || info.sk;
    this.skinId = SKIN_BY_ID[wantSkin] ? wantSkin : skinForName(info.name || 'Ranger').id;

    this.group = new THREE.Group();
    this.rig = new THREE.Group();
    this.rig.scale.setScalar(0.95);
    this.group.add(this.rig);
    this.buildBody();
    this.buildNameplate();
    scene.add(this.group);
    this.snapTo(info);
  }

  buildBody() {
    const team = this.team;
    const teamGlow = TEAM_GLOW[team];
    const SK = makeSkinMats(getSkin(this.skinId));
    this.skinMats = SK.all;
    const rig = this.rig;

    // hips
    addPart(rig, new THREE.BoxGeometry(0.5, 0.2, 0.28), SK.secondary, 0, 1.0, 0);
    addPart(rig, new THREE.BoxGeometry(0.54, 0.08, 0.3), SK.dark, 0, 1.1, 0);
    for (const sx of [-1, 1]) addPart(rig, new THREE.BoxGeometry(0.11, 0.14, 0.12), SK.pack, sx * 0.27, 1.0, 0.02);

    // legs
    this.legL = new THREE.Group(); this.legL.position.set(-0.15, 0.94, 0); rig.add(this.legL);
    this.legR = new THREE.Group(); this.legR.position.set(0.15, 0.94, 0); rig.add(this.legR);
    for (const leg of [this.legL, this.legR]) {
      addPart(leg, new THREE.BoxGeometry(0.2, 0.46, 0.24), SK.secondary, 0, -0.22, 0);
      addPart(leg, new THREE.BoxGeometry(0.175, 0.44, 0.2), SK.dark, 0, -0.64, 0);
      addPart(leg, new THREE.BoxGeometry(0.195, 0.13, 0.34), MAT.boot, 0, -0.87, -0.055);
      addPart(leg, new THREE.BoxGeometry(0.22, 0.16, 0.08), SK.accent, 0, -0.43, -0.13); // knee pad
    }

    // torso
    this.torso = new THREE.Group(); this.torso.position.set(0, 1.08, 0); rig.add(this.torso);
    addPart(this.torso, new THREE.BoxGeometry(0.43, 0.24, 0.27), SK.dark, 0, 0.02, 0);
    addPart(this.torso, new THREE.BoxGeometry(0.57, 0.52, 0.32), SK.jacket, 0, 0.31, 0);
    addPart(this.torso, new THREE.BoxGeometry(0.49, 0.38, 0.365), SK.vest, 0, 0.3, 0);
    addPart(this.torso, new THREE.BoxGeometry(0.56, 0.085, 0.37), SK.accent, 0, 0.47, 0);
    addPart(this.torso, new THREE.BoxGeometry(0.24, 0.1, 0.06), SK.dark, -0.15, 0.22, -0.19); // pouches
    addPart(this.torso, new THREE.BoxGeometry(0.08, 0.06, 0.03), SK.glow, 0.14, 0.36, -0.195);
    addPart(this.torso, new THREE.BoxGeometry(0.42, 0.48, 0.23), SK.pack, 0, 0.3, 0.27);
    addPart(this.torso, new THREE.BoxGeometry(0.12, 0.2, 0.1), SK.dark, -0.24, 0.5, 0.26);
    addPart(this.torso, new THREE.CylinderGeometry(0.018, 0.018, 0.62, 5), SK.dark, 0.19, 0.86, 0.28); // radio antenna
    addPart(this.torso, new THREE.SphereGeometry(0.06, 6, 5), teamGlow, 0.19, 1.16, 0.28);
    // shoulder pads
    for (const sx of [-1, 1]) addPart(this.torso, new THREE.BoxGeometry(0.16, 0.17, 0.3), SK.accent, sx * 0.36, 0.5, 0);

    // head
    this.head = new THREE.Group(); this.head.position.set(0, 0.66, 0); this.torso.add(this.head);
    addPart(this.head, new THREE.CylinderGeometry(0.105, 0.12, 0.12, 8), SK.dark, 0, 0.02, 0);
    addPart(this.head, new THREE.SphereGeometry(0.195, 12, 10), SK.face, 0, 0.17, -0.015);
    const helm = addPart(this.head, new THREE.SphereGeometry(0.235, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62), SK.helmet, 0, 0.2, 0);
    helm.scale.set(1, 0.94, 1.06);
    addPart(this.head, new THREE.BoxGeometry(0.36, 0.06, 0.16), SK.accent, 0, 0.345, 0.02);
    addPart(this.head, new THREE.BoxGeometry(0.3, 0.085, 0.07), SK.glow, 0, 0.205, -0.185); // visor
    addPart(this.head, new THREE.BoxGeometry(0.24, 0.13, 0.1), SK.dark, 0, 0.08, -0.135); // mask
    for (const sx of [-1, 1]) addPart(this.head, new THREE.CylinderGeometry(0.045, 0.045, 0.06, 8), SK.dark, sx * 0.22, 0.19, 0.02).rotation.z = Math.PI / 2;

    // arms holding the rifle
    this.armL = new THREE.Group(); this.armL.position.set(-0.37, 0.49, 0); this.torso.add(this.armL);
    this.armR = new THREE.Group(); this.armR.position.set(0.37, 0.49, 0); this.torso.add(this.armR);
    this.armL.rotation.set(-1.22, 0.25, 0.38);
    this.armR.rotation.set(-1.02, -0.22, -0.36);
    for (const arm of [this.armL, this.armR]) {
      addPart(arm, new THREE.BoxGeometry(0.17, 0.34, 0.19), SK.jacket, 0, -0.16, 0);
      const fore = new THREE.Group(); fore.position.set(0, -0.33, 0); arm.add(fore);
      fore.rotation.x = -0.45;
      addPart(fore, new THREE.BoxGeometry(0.145, 0.33, 0.155), SK.secondary, 0, -0.155, 0);
      addPart(fore, new THREE.BoxGeometry(0.15, 0.12, 0.16), MAT.glove, 0, -0.35, 0);
      if (arm === this.armL) this.foreL = fore; else this.foreR = fore;
    }

    // rifle in hands
    this.gun = new THREE.Group();
    this.gun.position.set(0.16, 0.26, -0.34);
    this.torso.add(this.gun);
    addPart(this.gun, new THREE.BoxGeometry(0.085, 0.125, 0.5), MAT.gun, 0, 0, 0);
    addPart(this.gun, new THREE.BoxGeometry(0.07, 0.08, 0.32), MAT.gunTan, 0, 0.005, -0.4);
    addPart(this.gun, new THREE.CylinderGeometry(0.022, 0.022, 0.42, 6), MAT.gun, 0, 0.02, -0.72).rotation.x = Math.PI / 2;
    addPart(this.gun, new THREE.CylinderGeometry(0.034, 0.034, 0.1, 6), MAT.gunMid, 0, 0.02, -0.95).rotation.x = Math.PI / 2;
    addPart(this.gun, new THREE.BoxGeometry(0.08, 0.13, 0.24), MAT.gun, 0, -0.02, 0.35);
    addPart(this.gun, new THREE.BoxGeometry(0.065, 0.2, 0.1), MAT.gun, 0, -0.14, -0.02);
    addPart(this.gun, new THREE.BoxGeometry(0.065, 0.14, 0.08), MAT.gun, 0, -0.11, 0.13);
    addPart(this.gun, new THREE.BoxGeometry(0.03, 0.05, 0.06), MAT.gunMid, 0, 0.09, 0.1);
    addPart(this.gun, new THREE.BoxGeometry(0.03, 0.06, 0.04), MAT.gunMid, 0, 0.1, -0.5);
    // muzzle flash planes
    this.muzzleFlash = new THREE.Group();
    this.muzzleFlash.position.set(0, 0.02, -1.06);
    this.gun.add(this.muzzleFlash);
    const fm = new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    this.flashMat = fm;
    for (let i = 0; i < 2; i++) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.7), fm);
      p.rotation.z = i * Math.PI / 2; p.rotation.y = Math.PI / 2; p.position.z = -0.2;
      this.muzzleFlash.add(p);
    }
    this.muzzleFlash.visible = false;

    // collapse body parts into one mesh per animated group (about 45 draw calls -> 11)
    mergeRigid(rig, [this.legL, this.legR, this.torso]);
    mergeRigid(this.legL); mergeRigid(this.legR);
    mergeRigid(this.torso, [this.head, this.armL, this.armR, this.gun]);
    mergeRigid(this.head);
    mergeRigid(this.armL); mergeRigid(this.armR);
    mergeRigid(this.gun, [this.muzzleFlash]);
  }

  buildNameplate() {
    const canvas = document.createElement('canvas'); canvas.width = 512; canvas.height = 128;
    this.plateCanvas = canvas; this.plateCtx = canvas.getContext('2d');
    this.plateTex = new THREE.CanvasTexture(canvas);
    this.plateTex.colorSpace = THREE.SRGBColorSpace;
    this.plateMat = new THREE.SpriteMaterial({ map: this.plateTex, transparent: true, depthWrite: false, depthTest: true });
    this.plate = new THREE.Sprite(this.plateMat);
    this.plate.scale.set(2.7, 0.675, 1);
    this.plate.position.set(0, 2.38, 0);
    this.plate.renderOrder = 5;
    this.scene.add(this.plate);
    this.drawPlate();
    if (this.noPlate) this.plate.visible = false;
  }

  drawPlate() {
    const ctx = this.plateCtx, W = 512, H = 128, col = teamCss(this.team);
    ctx.clearRect(0, 0, W, H);
    // background pill
    ctx.fillStyle = 'rgba(7,10,14,0.72)';
    roundRect(ctx, 26, 8, W - 52, 112, 10); ctx.fill();
    // team accent
    ctx.fillStyle = col; ctx.fillRect(26, 8, 7, 112);
    // name
    ctx.font = '700 46px "Rajdhani", "Arial Narrow", sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f6f0e4';
    let nm = this.name.toUpperCase();
    if (ctx.measureText(nm).width > 370) nm = nm.slice(0, 13) + '…';
    ctx.fillText(nm, 54, 46);
    if (this.bot) { ctx.font = '600 22px "Barlow Condensed", sans-serif'; ctx.fillStyle = 'rgba(255,255,255,0.4)'; ctx.textAlign = 'right'; ctx.fillText('BOT', W - 42, 42); }
    // health bar
    const bx = 54, by = 82, bw = W - 108, bh = 16;
    ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = col; ctx.fillRect(bx, by, bw * clamp(this.hp / 100, 0, 1), bh);
    // small notch marks
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    for (let i = 1; i < 4; i++) ctx.fillRect(bx + (bw * i) / 4 - 1, by, 2, bh);
    this.plateTex.needsUpdate = true;
    this.lastHpDrawn = Math.round(this.hp);
  }

  applyState(p) {
    this.tx = p.x; this.ty = p.y; this.tz = p.z;
    this.tyaw = p.yaw; this.tpitch = p.pitch;
    this.curAnim = p.anim;
    if (p.hp !== undefined && Math.round(p.hp) !== this.lastHpDrawn) { this.hp = p.hp; this.drawPlate(); }
    const nowAlive = !!p.alive;
    if (nowAlive && !this.alive) {
      // respawn teleport: snap
      this.x = p.x; this.y = p.y; this.z = p.z; this.yaw = p.yaw; this.pitch = p.pitch;
      this.group.rotation.set(0, this.yaw, 0);
      this.group.position.set(this.x, this.y, this.z);
      this.deadT = 0; this.wasAlive = true;
      this.group.visible = true;
      this.lastPos.set(p.x, p.y, p.z);
    }
    if (!nowAlive) {
      if (this.alive) { this.deadT = 0; }
      this.alive = false;
    } else {
      this.alive = true;
      if (Math.hypot(p.x - this.x, p.z - this.z) > 6) {
        this.x = p.x; this.y = p.y; this.z = p.z; this.lastPos.set(p.x, p.y, p.z);
      }
    }
  }

  snapTo(p) {
    this.x = p.x; this.y = p.y; this.z = p.z; this.yaw = p.yaw || 0; this.pitch = p.pitch || 0;
    this.tx = this.x; this.ty = this.y; this.tz = this.z; this.tyaw = this.yaw; this.tpitch = this.pitch;
    this.group.position.set(this.x, this.y, this.z);
    this.group.rotation.set(0, this.yaw, 0);
    this.plate.position.set(this.x, this.y + 2.38, this.z);
  }

  flash() { this.flashT = 0.055; this.muzzleFlash.visible = true; this.muzzleFlash.rotation.z = Math.random() * 6; }

  update(dt, time, cameraPos) {
    const p = this.group.position;
    // position smoothing
    const k = 1 - Math.exp(-13 * dt);
    this.x += (this.tx - this.x) * k; this.z += (this.tz - this.z) * k; this.y += (this.ty - this.y) * k;
    // yaw/pitch smoothing
    this.yaw = wrapAngle(this.yaw + wrapAngle(this.tyaw - this.yaw) * (1 - Math.exp(-14 * dt)));
    this.pitch += (this.tpitch - this.pitch) * (1 - Math.exp(-12 * dt));

    if (!this.alive) {
      this.deadT += dt;
      const fall = clamp(this.deadT * 3.8, 0, 1);
      this.group.rotation.set(fall * 1.46, this.yaw, 0);
      p.y = this.y - Math.max(0, this.deadT - 1.35) * 2.5;
      p.x = this.x; p.z = this.z;
      this.plate.visible = false;
      this.muzzleFlash.visible = false;
      if (this.deadT > 2.9) this.group.visible = false;
      return;
    }
    this.group.visible = true;
    const moved = Math.hypot(this.x - this.lastPos.x, this.z - this.lastPos.z);
    this.lastPos.set(this.x, this.y, this.z);
    const instSpeed = dt > 0 ? moved / dt : 0;
    this.speed = damp(this.speed, Math.min(instSpeed, 9), 10, dt);

    p.set(this.x, this.y, this.z);
    this.group.rotation.set(0, this.yaw, 0);

    // animation
    const crouch = this.curAnim === 3;
    this.crouchT = damp(this.crouchT, crouch ? 1 : 0, 12, dt);
    const amp = clamp(this.speed / 6.5, 0, 1);
    const moving = amp > 0.08;
    if (moving) this.stride += dt * (6 + this.speed * 1.15);
    const sw = Math.sin(this.stride) * (0.35 + 0.4 * amp) * amp;
    const idle = Math.sin(time * 1.7 + this.phase) * 0.012;

    if (this.curAnim === 4) { // air
      this.legL.rotation.x = damp(this.legL.rotation.x, 0.35, 10, dt);
      this.legR.rotation.x = damp(this.legR.rotation.x, -0.3, 10, dt);
    } else {
      this.legL.rotation.x = damp(this.legL.rotation.x, moving ? sw : crouch ? 0.55 : 0, 14, dt);
      this.legR.rotation.x = damp(this.legR.rotation.x, moving ? -sw : crouch ? -0.55 : 0, 14, dt);
    }
    this.rig.position.y = -this.crouchT * 0.4 + (moving ? Math.abs(Math.cos(this.stride)) * 0.035 * amp : 0);
    this.torso.position.y = 1.08 + idle;
    this.torso.rotation.x = this.pitch * 0.52 + (moving ? 0.035 * amp : 0);
    this.torso.rotation.y = moving ? Math.sin(this.stride) * 0.07 * amp : 0;
    this.head.rotation.x = this.pitch * 0.22;
    this.head.rotation.y = -this.torso.rotation.y * 0.8;
    this.gun.rotation.x = 0.04 + (moving ? Math.sin(this.stride * 2) * 0.025 * amp : 0);
    this.gun.rotation.z = -0.06;

    // muzzle flash
    if (this.flashT > 0) {
      this.flashT -= dt;
      const s = 0.75 + Math.random() * 0.7;
      this.muzzleFlash.scale.setScalar(s);
      if (this.flashT <= 0) this.muzzleFlash.visible = false;
    }

    // nameplate
    if (this.noPlate) return;
    const d = cameraPos ? cameraPos.distanceTo(p) : 0;
    this.plate.position.set(p.x, p.y + 2.38 - this.crouchT * 0.36 + this.rig.position.y * 0.3, p.z);
    this.plate.visible = d < 82;
    this.plateMat.opacity = clamp((82 - d) / 14, 0, 1);
    const sc = 0.85 + clamp(d / 45, 0, 1) * 0.55;
    this.plate.scale.set(2.7 * sc, 0.675 * sc, 1);
  }

  dispose() {
    this.scene.remove(this.group); this.scene.remove(this.plate);
    this.group.traverse((o) => { if (o.isMesh) o.geometry?.dispose(); });
    this.flashMat?.dispose();
    this.plateTex.dispose(); this.plateMat.dispose();
    if (this.skinMats) for (const m of this.skinMats) m.dispose();
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
}
function hashStr(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; }

// ------------------------------------------------------------------ first-person viewmodel
function makeMuzzleTexture() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128; const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,235,1)'); g.addColorStop(0.18, 'rgba(255,220,140,0.95)');
  g.addColorStop(0.45, 'rgba(255,140,50,0.55)'); g.addColorStop(1, 'rgba(255,90,20,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
  ctx.globalCompositeOperation = 'lighter';
  ctx.translate(64, 64);
  for (let i = 0; i < 6; i++) {
    ctx.rotate(Math.PI / 3 + (i % 2) * 0.25);
    const lg = ctx.createLinearGradient(0, 0, 58, 0);
    lg.addColorStop(0, 'rgba(255,240,190,0.95)'); lg.addColorStop(1, 'rgba(255,130,40,0)');
    ctx.fillStyle = lg; ctx.beginPath(); ctx.moveTo(0, -6); ctx.lineTo(58, 0); ctx.lineTo(0, 6); ctx.closePath(); ctx.fill();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function gunPart(g, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
  g.add(m); return m;
}

function buildHands(g, leftPos, rightPos, sleeveMat) {
  for (const [pos, side] of [[leftPos, -1], [rightPos, 1]]) {
    const hand = new THREE.Group(); hand.position.set(pos[0], pos[1], pos[2]); g.add(hand);
    const glove = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.1, 0.14), MAT.glove); glove.position.set(0, 0, 0); hand.add(glove);
    const knuckle = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.045, 0.1), MAT.charcoal); knuckle.position.set(0, 0.045, -0.02); hand.add(knuckle);
    const fore = new THREE.Group(); fore.position.set(side * 0.015, -0.035, side < 0 ? -0.02 : 0.05); hand.add(fore);
    fore.rotation.set(-0.95, side * 0.26, side * 0.32);
    const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.34, 0.135), sleeveMat); sleeve.position.set(0, -0.17, 0); fore.add(sleeve);
    const cuff = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.125), MAT.charcoal); cuff.position.set(0, -0.02, 0); fore.add(cuff);
    if (side < 0) g.userData.leftHand = hand;
  }
}

export class ViewModel {
  constructor(camera) {
    this.camera = camera;
    this.root = new THREE.Group();
    camera.add(this.root);
    this.muzzleTex = makeMuzzleTexture();
    this.flashMat = new THREE.MeshBasicMaterial({ map: this.muzzleTex, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false });
    this.guns = {};
    this.current = 'rifle';
    this.sleeveMat = new THREE.MeshStandardMaterial({ color: getSkin('ranger').primary, roughness: 0.78 });
    this.buildRifle();
    this.buildMarksman();
    this.buildTempest();
    this.setWeapon('rifle', true);

    // shells (camera-space brass particles)
    this.shells = [];
    const shellGeo = new THREE.BoxGeometry(0.014, 0.014, 0.045);
    for (let i = 0; i < 12; i++) {
      const m = new THREE.Mesh(shellGeo, MAT.brass); m.visible = false; camera.add(m);
      this.shells.push({ mesh: m, life: 0, pos: new THREE.Vector3(), vel: new THREE.Vector3(), rot: new THREE.Vector3() });
    }
    this.shellIdx = 0;
    this.camFov = 78;

    // pose state
    this.adsT = 0; this.kick = 0; this.kickRot = 0; this.reloadT = -1; this.reloadDur = 1; this.reloading = false;
    this.swayX = 0; this.swayY = 0; this.swayTX = 0; this.swayTY = 0;
    this.bobPhase = 0; this.flashT = 0; this.hiddenForScope = false; this.sprintT = 0;
    this.tmpA = new THREE.Vector3(); this.tmpB = new THREE.Vector3();
  }

  buildRifle() {
    const g = new THREE.Group();
    const M = MAT;
    gunPart(g, new THREE.BoxGeometry(0.09, 0.125, 0.46), M.gun, 0, 0, 0);
    gunPart(g, new THREE.BoxGeometry(0.07, 0.04, 0.44), M.gunMid, 0, 0.08, -0.02);
    gunPart(g, new THREE.BoxGeometry(0.08, 0.085, 0.34), M.gunTan, 0, 0.005, -0.4);
    for (let i = 0; i < 4; i++) gunPart(g, new THREE.BoxGeometry(0.088, 0.018, 0.04), M.dark, 0, 0.04, -0.3 - i * 0.07);
    gunPart(g, new THREE.CylinderGeometry(0.021, 0.021, 0.34, 8), M.gun, 0, 0.018, -0.72, Math.PI / 2);
    gunPart(g, new THREE.CylinderGeometry(0.034, 0.034, 0.11, 8), M.gunMid, 0, 0.018, -0.93, Math.PI / 2);
    gunPart(g, new THREE.CylinderGeometry(0.026, 0.026, 0.02, 8), M.dark, 0, 0.018, -0.99, Math.PI / 2);
    gunPart(g, new THREE.BoxGeometry(0.075, 0.125, 0.25), M.gun, 0, -0.018, 0.34);
    gunPart(g, new THREE.BoxGeometry(0.085, 0.155, 0.035), M.dark, 0, -0.035, 0.475);
    gunPart(g, new THREE.BoxGeometry(0.07, 0.05, 0.19), M.gunTan, 0, 0.055, 0.32);
    gunPart(g, new THREE.BoxGeometry(0.065, 0.15, 0.085), M.gun, 0, -0.12, 0.13, -0.26);
    gunPart(g, new THREE.BoxGeometry(0.062, 0.21, 0.11), M.gun, 0, -0.155, -0.045, 0.2);
    gunPart(g, new THREE.BoxGeometry(0.066, 0.28, 0.115), M.gun, 0, -0.185, -0.01, 0.36);
    gunPart(g, new THREE.BoxGeometry(0.068, 0.025, 0.12), M.gunMid, 0, -0.32, 0.04, 0.36);
    gunPart(g, new THREE.BoxGeometry(0.072, 0.13, 0.05), M.gunMid, 0, -0.02, -0.22); // handstop
    gunPart(g, new THREE.CylinderGeometry(0.022, 0.022, 0.13, 8), M.gun, 0, -0.1, -0.36, 0.28);
    // iron sights
    gunPart(g, new THREE.BoxGeometry(0.06, 0.03, 0.1), M.gun, 0, 0.112, 0.14);
    for (const sx of [-1, 1]) gunPart(g, new THREE.BoxGeometry(0.014, 0.045, 0.05), M.gunMid, sx * 0.024, 0.142, 0.14);
    gunPart(g, new THREE.BoxGeometry(0.055, 0.025, 0.08), M.gun, 0, 0.112, -0.5);
    gunPart(g, new THREE.BoxGeometry(0.011, 0.06, 0.03), M.gunMid, 0, 0.15, -0.5);
    gunPart(g, new THREE.BoxGeometry(0.012, 0.014, 0.02), M.gunMid, -0.018, 0.15, -0.5);
    // ejection port + charging handle
    gunPart(g, new THREE.BoxGeometry(0.012, 0.05, 0.12), M.dark, 0.047, 0.02, 0.02);
    gunPart(g, new THREE.BoxGeometry(0.06, 0.03, 0.04), M.gunMid, 0.055, 0.055, 0.08);
    buildHands(g, [-0.02, -0.105, -0.36], [0.015, -0.14, 0.15], this.sleeveMat);
    this.finishGun(g, 'rifle', [0, 0.018, -1.0], [0.225, -0.245, -0.5], [0, -0.133, -0.36], [0.025, 0.035, 0], [0, 0, 0]);
  }

  buildMarksman() {
    const g = new THREE.Group(); const M = MAT;
    gunPart(g, new THREE.BoxGeometry(0.085, 0.115, 0.55), M.gun, 0, 0, 0);
    gunPart(g, new THREE.BoxGeometry(0.065, 0.08, 0.28), M.gunTan, 0, -0.005, -0.38);
    gunPart(g, new THREE.CylinderGeometry(0.019, 0.021, 0.72, 10), M.gunMid, 0, 0.018, -0.86, Math.PI / 2);
    gunPart(g, new THREE.CylinderGeometry(0.036, 0.036, 0.14, 8), M.gun, 0, 0.018, -1.28, Math.PI / 2);
    gunPart(g, new THREE.BoxGeometry(0.082, 0.145, 0.42), M.gun, 0, -0.035, 0.42);
    gunPart(g, new THREE.BoxGeometry(0.09, 0.17, 0.035), M.gunTan, 0, -0.045, 0.64);
    gunPart(g, new THREE.BoxGeometry(0.078, 0.06, 0.2), M.gunTan, 0, 0.06, 0.44);
    gunPart(g, new THREE.BoxGeometry(0.06, 0.15, 0.085), M.gunTan, 0, -0.12, 0.16, -0.28);
    gunPart(g, new THREE.BoxGeometry(0.058, 0.16, 0.11), M.gun, 0, -0.13, -0.03, 0.15);
    // scope
    gunPart(g, new THREE.CylinderGeometry(0.042, 0.042, 0.34, 14), M.gunMid, 0, 0.16, 0.02, Math.PI / 2);
    gunPart(g, new THREE.CylinderGeometry(0.062, 0.042, 0.13, 14), M.gunMid, 0, 0.16, -0.19, Math.PI / 2);
    gunPart(g, new THREE.CylinderGeometry(0.052, 0.042, 0.1, 14), M.gun, 0, 0.16, 0.23, Math.PI / 2);
    gunPart(g, new THREE.CylinderGeometry(0.058, 0.058, 0.016, 14), M.lens, 0, 0.16, -0.262, Math.PI / 2);
    gunPart(g, new THREE.CylinderGeometry(0.048, 0.048, 0.016, 14), M.lens, 0, 0.16, 0.286, Math.PI / 2);
    gunPart(g, new THREE.CylinderGeometry(0.03, 0.03, 0.05, 10), M.gun, 0, 0.215, 0.02);
    gunPart(g, new THREE.CylinderGeometry(0.028, 0.028, 0.05, 10), M.gun, 0.055, 0.16, 0.02, 0, 0, Math.PI / 2);
    for (const z of [-0.1, 0.12]) gunPart(g, new THREE.BoxGeometry(0.05, 0.075, 0.045), M.gun, 0, 0.11, z);
    gunPart(g, new THREE.BoxGeometry(0.035, 0.03, 0.55), M.gunMid, 0, 0.07, -0.02);
    gunPart(g, new THREE.BoxGeometry(0.047, 0.04, 0.06), M.gun, 0.048, 0.045, 0.1);
    // folded bipod
    for (const sx of [-1, 1]) gunPart(g, new THREE.CylinderGeometry(0.013, 0.013, 0.34, 6), M.gunMid, sx * 0.036, -0.065, -0.42, Math.PI / 2 + 0.02 * sx);
    gunPart(g, new THREE.BoxGeometry(0.11, 0.045, 0.05), M.gun, 0, -0.055, -0.25);
    buildHands(g, [-0.02, -0.1, -0.38], [0.012, -0.14, 0.18], this.sleeveMat);
    this.finishGun(g, 'marksman', [0, 0.018, -1.38], [0.24, -0.25, -0.48], [0, -0.168, -0.34], [0.02, 0.03, 0], [0, 0, 0]);
  }

  buildTempest() {
    const g = new THREE.Group(); const M = MAT;
    gunPart(g, new THREE.BoxGeometry(0.1, 0.135, 0.36), M.gun, 0, 0, 0);
    gunPart(g, new THREE.BoxGeometry(0.115, 0.06, 0.22), M.gunTan, 0, -0.02, -0.22);
    gunPart(g, new THREE.CylinderGeometry(0.042, 0.042, 0.2, 10), M.gunMid, 0, 0.015, -0.37, Math.PI / 2);
    gunPart(g, new THREE.CylinderGeometry(0.03, 0.034, 0.08, 8), M.gun, 0, 0.015, -0.5, Math.PI / 2);
    for (let i = 0; i < 5; i++) gunPart(g, new THREE.BoxGeometry(0.088, 0.012, 0.022), M.dark, 0, 0.058, -0.3 - i * 0.03);
    // folded stock rails
    for (const sx of [-1, 1]) gunPart(g, new THREE.BoxGeometry(0.018, 0.024, 0.28), M.gunMid, sx * 0.035, 0.02, 0.3);
    gunPart(g, new THREE.BoxGeometry(0.09, 0.1, 0.03), M.dark, 0, 0.0, 0.43);
    gunPart(g, new THREE.BoxGeometry(0.06, 0.14, 0.08), M.gun, 0, -0.12, 0.1, -0.25);
    gunPart(g, new THREE.BoxGeometry(0.055, 0.3, 0.085), M.gunMid, 0, -0.21, -0.045, 0.08);
    gunPart(g, new THREE.BoxGeometry(0.06, 0.025, 0.095), M.gun, 0, -0.365, -0.033, 0.08);
    gunPart(g, new THREE.BoxGeometry(0.055, 0.14, 0.07), M.gunTan, 0, -0.095, -0.24, 0.3);
    gunPart(g, new THREE.BoxGeometry(0.065, 0.03, 0.3), M.gunMid, 0, 0.082, -0.06);
    // reflex sight
    gunPart(g, new THREE.BoxGeometry(0.075, 0.035, 0.1), M.gun, 0, 0.112, 0.02);
    for (const sx of [-1, 1]) gunPart(g, new THREE.BoxGeometry(0.012, 0.075, 0.045), M.gun, sx * 0.036, 0.165, 0.03);
    gunPart(g, new THREE.BoxGeometry(0.084, 0.014, 0.045), M.gun, 0, 0.207, 0.03);
    gunPart(g, new THREE.CircleGeometry(0.011, 10), M.dot, 0, 0.165, 0.06);
    gunPart(g, new THREE.BoxGeometry(0.014, 0.055, 0.1), M.dark, 0.056, 0.04, -0.02);
    buildHands(g, [-0.01, -0.1, -0.26], [0.012, -0.135, 0.14], this.sleeveMat);
    this.finishGun(g, 'tempest', [0, 0.015, -0.56], [0.225, -0.238, -0.42], [0, -0.17, -0.32], [0.022, 0.035, 0], [0, 0, 0]);
  }

  finishGun(g, id, muzzlePos, hipPos, adsPos, hipRot, adsRot) {
    const flash = new THREE.Group(); flash.position.set(...muzzlePos); g.add(flash);
    for (let i = 0; i < 2; i++) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.34), this.flashMat);
      p.rotation.set(0, 0, i * Math.PI / 2 + Math.PI / 4);
      flash.add(p);
    }
    const front = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.22), this.flashMat);
    front.rotation.set(0, Math.PI / 2, Math.PI / 4); front.position.z = 0.02; flash.add(front);
    flash.visible = false;
    g.visible = false;
    this.root.add(g);
    this.guns[id] = { group: g, flash, muzzlePos, hipPos: new THREE.Vector3(...hipPos), adsPos: new THREE.Vector3(...adsPos), hipRot: new THREE.Euler(...hipRot), adsRot: new THREE.Euler(...adsRot), leftHand: g.userData.leftHand, leftBase: g.userData.leftHand ? g.userData.leftHand.position.clone() : new THREE.Vector3() };
  }

  setWeapon(id, instant = false) {
    if (!this.guns[id]) return;
    this.current = id;
    this.reloading = false; this.reloadT = -1;
    for (const k in this.guns) this.guns[k].group.visible = k === id;
    if (instant) { this.kick = 0; this.kickRot = 0; }
  }

  setSkin(id) {
    this.sleeveMat.color.set(getSkin(id).primary);
  }

  fire() {
    this.kick = Math.min(1.25, this.kick + 0.75);
    this.kickRot = Math.min(1.2, this.kickRot + 0.8);
    this.flashT = 0.045;
    const gun = this.guns[this.current];
    gun.flash.visible = true; gun.flash.rotation.z = Math.random() * 6.28; gun.flash.scale.setScalar(0.75 + Math.random() * 0.5);
    this.ejectShell();
  }

  ejectShell() {
    const s = this.shells[this.shellIdx++ % this.shells.length];
    s.life = 0.65;
    s.pos.set(0.2, -0.14, -0.4);
    s.vel.set(1.5 + Math.random() * 0.6, 1.0 + Math.random() * 0.5, 0.5 + Math.random() * 0.4);
    s.rot.set(Math.random() * 8, Math.random() * 8, Math.random() * 8);
    s.mesh.visible = true;
  }

  startReload(duration) {
    this.reloading = true; this.reloadT = 0; this.reloadDur = duration;
  }

  addLook(dx, dy) {
    this.swayTX = clamp(this.swayTX + dx * 0.00035, -0.035, 0.035);
    this.swayTY = clamp(this.swayTY + dy * 0.00035, -0.03, 0.03);
  }

  update(dt, st) {
    // st: {ads, moveSpeed, grounded, sprinting, crouch, time, adsFov}
    const gun = this.guns[this.current];
    if (!gun) return;
    const w = WEAPONS[this.current];
    this.adsT = damp(this.adsT, st.ads && !this.reloading ? 1 : 0, 13, dt);
    const hideScope = w.scope && this.adsT > 0.4;
    gun.group.visible = !hideScope;
    this.hiddenForScope = hideScope;

    if (this.reloading) {
      this.reloadT += dt;
      if (this.reloadT >= this.reloadDur) { this.reloading = false; this.reloadT = -1; }
    }
    const rp = this.reloading ? clamp(this.reloadT / this.reloadDur, 0, 1) : 0;
    const dip = Math.sin(rp * Math.PI); // 0 → 1 → 0
    const rOut = rp > 0 ? clamp(rp * 6, 0, 1) * (rp < 0.88 ? 1 : clamp((1 - rp) / 0.12, 0, 1)) : 0;

    // sway spring
    this.swayTX = damp(this.swayTX, 0, 6, dt); this.swayTY = damp(this.swayTY, 0, 6, dt);
    this.swayX = damp(this.swayX, this.swayTX, 14, dt); this.swayY = damp(this.swayY, this.swayTY, 14, dt);

    // bob
    const sp = st.moveSpeed || 0;
    const ampBase = clamp(sp / PLAYER.sprint, 0, 1);
    if (st.grounded && sp > 0.4) this.bobPhase += dt * (7.5 + sp * 0.85);
    const adsMul = 1 - this.adsT * 0.78;
    const bobAmp = (st.sprinting ? 0.017 : 0.008) * ampBase * adsMul;
    const bobX = Math.sin(this.bobPhase) * bobAmp;
    const bobY = -Math.abs(Math.cos(this.bobPhase)) * bobAmp * 0.85;

    // kick decay
    this.kick = damp(this.kick, 0, 15, dt);
    this.kickRot = damp(this.kickRot, 0, 12, dt);
    this.sprintT = damp(this.sprintT, st.sprinting && !st.ads && !this.reloading && sp > 1 ? 1 : 0, 9, dt);

    // base transform from hip → ADS
    const pos = this.tmpA.copy(gun.hipPos).lerp(gun.adsPos, this.adsT);
    pos.x += bobX + this.swayX * 1.6 + this.sprintT * -0.035;
    pos.y += bobY + this.swayY * 1.3 - this.sprintT * 0.03 + (st.crouch ? -0.012 : 0) - rOut * 0.09 - dip * 0.05;
    pos.z += this.kick * 0.055 + rOut * 0.02;
    // reload arc
    const rx = lerp(gun.hipRot.x, gun.adsRot.x, this.adsT) + this.kickRot * 0.085 + this.swayY * 1.4 + this.sprintT * -0.22 + rOut * -0.35 - dip * 0.3;
    const ry = lerp(gun.hipRot.y, gun.adsRot.y, this.adsT) - this.swayX * 1.8 + this.sprintT * 0.48 + rOut * 0.25;
    const rz = lerp(gun.hipRot.z, gun.adsRot.z, this.adsT) + this.swayX * 0.9 + this.sprintT * 0.22 + rOut * 0.55 + dip * 0.22;
    gun.group.position.copy(pos);
    gun.group.rotation.set(rx, ry, rz);

    // left hand goes to the magazine during reloads
    if (gun.leftHand) {
      gun.leftHand.position.copy(gun.leftBase);
      if (rOut > 0) {
        gun.leftHand.position.x += rOut * 0.03;
        gun.leftHand.position.y += dip * -0.25 + (rp > 0.25 ? -0.08 : 0) * rOut;
        gun.leftHand.position.z += rOut * 0.24;
      }
    }

    // flash timer
    if (this.flashT > 0) {
      this.flashT -= dt;
      const s = 0.8 + Math.random() * 0.6;
      gun.flash.scale.setScalar(s);
      if (this.flashT <= 0) gun.flash.visible = false;
    }

    // shells
    for (const s of this.shells) {
      if (s.life <= 0) { s.mesh.visible = false; continue; }
      s.life -= dt;
      s.vel.y -= 6.5 * dt;
      s.pos.addScaledVector(s.vel, dt);
      s.mesh.position.copy(s.pos);
      s.rot.x += dt * 14; s.rot.y += dt * 9;
      s.mesh.rotation.set(s.rot.x, s.rot.y, s.rot.z);
      s.mesh.visible = s.life > 0;
    }
  }

  muzzleWorld(out) {
    const gun = this.guns[this.current];
    out.set(gun.muzzlePos[0] + 0.18, gun.muzzlePos[1] - 0.18, gun.muzzlePos[2] - 0.25);
    return this.camera.localToWorld(out);
  }

  dispose() {
    this.camera.remove(this.root);
    for (const s of this.shells) this.camera.remove(s.mesh);
  }
}
