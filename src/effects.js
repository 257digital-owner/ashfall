// Pooled visual effects: bullet tracers, impact sparks, dust puffs.
import * as THREE from 'three';

function makeGlowTexture() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 64; const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,240,1)'); g.addColorStop(0.25, 'rgba(255,214,130,0.9)');
  g.addColorStop(0.6, 'rgba(255,140,60,0.35)'); g.addColorStop(1, 'rgba(255,100,30,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function makeDustTexture() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 64; const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(210,190,160,0.55)'); g.addColorStop(0.5, 'rgba(190,165,135,0.3)'); g.addColorStop(1, 'rgba(170,150,125,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class Effects {
  constructor(scene) {
    this.scene = scene;
    const UP = new THREE.Vector3(0, 1, 0);
    this.UP = UP;
    this.glowTex = makeGlowTexture(); this.dustTex = makeDustTexture();
    this.tracers = [];
    const tracerGeo = new THREE.CylinderGeometry(1, 1, 1, 5, 1, true);
    tracerGeo.translate(0, 0.5, 0);
    for (let i = 0; i < 30; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
      const mesh = new THREE.Mesh(tracerGeo, mat); mesh.visible = false; mesh.frustumCulled = false;
      scene.add(mesh);
      this.tracers.push({ mesh, mat, life: 0, max: 0.085 });
    }
    this.tIdx = 0;

    this.impacts = [];
    for (let i = 0; i < 26; i++) {
      const g = new THREE.Group();
      const sparkMat = new THREE.MeshBasicMaterial({ map: this.glowTex, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
      const spark = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), sparkMat); g.add(spark);
      const dustMat = new THREE.MeshBasicMaterial({ map: this.dustTex, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide });
      const dust = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), dustMat); dust.position.z = 0.02; g.add(dust);
      g.visible = false; scene.add(g);
      this.impacts.push({ g, spark, sparkMat, dust, dustMat, life: 0, max: 0.36, base: 0.25 });
    }
    this.iIdx = 0;
    this._v1 = new THREE.Vector3(); this._v2 = new THREE.Vector3(); this._v3 = new THREE.Vector3();
  }

  tracer(start, end, color = 0xffd27a, width = 0.018) {
    const t = this.tracers[this.tIdx++ % this.tracers.length];
    const dir = this._v1.subVectors(end, start);
    const len = dir.length();
    if (len < 0.3) return;
    dir.multiplyScalar(1 / len);
    // tracer starts just in front of the shooter
    const from = this._v2.copy(start).addScaledVector(dir, 2.2);
    const seg = Math.max(0.1, len - 2.2);
    t.mesh.position.copy(from);
    t.mesh.quaternion.setFromUnitVectors(this.UP, dir);
    t.mat.color.setHex(color);
    t.mesh.scale.set(width, seg, width);
    t.mesh.visible = true;
    t.life = t.max;
  }

  impact(point, normal, { spark = true, dust = true, scale = 1 } = {}) {
    const it = this.impacts[this.iIdx++ % this.impacts.length];
    it.g.position.copy(point).addScaledVector(normal, 0.04);
    it.g.lookAt(this._v3.copy(it.g.position).add(normal));
    it.g.rotation.z = Math.random() * 6.28;
    it.life = it.max; it.base = 0.25 * scale;
    it.spark.visible = spark; it.dust.visible = dust;
    it.g.visible = true;
  }

  update(dt) {
    for (const t of this.tracers) {
      if (t.life <= 0) continue;
      t.life -= dt;
      if (t.life <= 0) { t.mesh.visible = false; continue; }
      const k = t.life / t.max;
      t.mat.opacity = k * 0.85;
      t.mesh.scale.x = t.mesh.scale.z = 0.018 * (0.5 + k * 0.5);
    }
    for (const it of this.impacts) {
      if (it.life <= 0) { it.g.visible = false; continue; }
      it.life -= dt;
      const k = Math.max(0, it.life / it.max);
      const prog = 1 - k;
      it.spark.scale.setScalar(it.base * (0.7 + prog * 1.9));
      it.sparkMat.opacity = k * k;
      it.dust.scale.setScalar(it.base * (1.2 + prog * 4.2));
      it.dustMat.opacity = k * 0.6;
      it.g.position.y += dt * 0.05 * (1 - k);
    }
  }
}
