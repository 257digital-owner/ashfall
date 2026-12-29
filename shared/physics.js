// Shared collision and hit-detection helpers. Works on every entity as a feet-origin capsule.
import { PLAYER } from './config.js';

const EPS = 1e-6;

// --- ray primitives. origin (ox,oy,oz), direction (dx,dy,dz) is normalized.
function rayAabb(ox, oy, oz, dx, dy, dz, box, maxT) {
  let tmin = 0, tmax = maxT, axis = -1, sign = 0;
  // X
  if (Math.abs(dx) < EPS) {
    if (ox < box.minX || ox > box.maxX) return null;
  } else {
    const inv = 1 / dx;
    let t1 = (box.minX - ox) * inv, t2 = (box.maxX - ox) * inv, s = -1;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; s = 1; }
    if (t1 > tmin) { tmin = t1; axis = 0; sign = s; }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  // Y
  if (Math.abs(dy) < EPS) {
    if (oy < box.minY || oy > box.maxY) return null;
  } else {
    const inv = 1 / dy;
    let t1 = (box.minY - oy) * inv, t2 = (box.maxY - oy) * inv, s = -1;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; s = 1; }
    if (t1 > tmin) { tmin = t1; axis = 1; sign = s; }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  // Z
  if (Math.abs(dz) < EPS) {
    if (oz < box.minZ || oz > box.maxZ) return null;
  } else {
    const inv = 1 / dz;
    let t1 = (box.minZ - oz) * inv, t2 = (box.maxZ - oz) * inv, s = -1;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; s = 1; }
    if (t1 > tmin) { tmin = t1; axis = 2; sign = s; }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  if (axis === -1) return null; // origin inside
  return {
    t: tmin, axis,
    nx: axis === 0 ? sign : 0, ny: axis === 1 ? sign : 0, nz: axis === 2 ? sign : 0,
  };
}

function rayCylinderY(ox, oy, oz, dx, dy, dz, cyl, maxT) {
  const fx = ox - cyl.x, fz = oz - cyl.z;
  const a = dx * dx + dz * dz;
  if (a < EPS) return null;
  const b = 2 * (fx * dx + fz * dz);
  const c = fx * fx + fz * fz - cyl.r * cyl.r;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const s = Math.sqrt(disc);
  let t = (-b - s) / (2 * a);
  if (t < 0) t = (-b + s) / (2 * a);
  if (t < 0 || t > maxT) return null;
  const y = oy + dy * t;
  if (y < cyl.minY || y > cyl.maxY) return null;
  const hx = ox + dx * t - cyl.x, hz = oz + dz * t - cyl.z;
  const hl = Math.hypot(hx, hz) || 1;
  return { t, nx: hx / hl, ny: 0, nz: hz / hl };
}

function raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r, maxT) {
  const fx = ox - cx, fy = oy - cy, fz = oz - cz;
  const b = 2 * (fx * dx + fy * dy + fz * dz);
  const c = fx * fx + fy * fy + fz * fz - r * r;
  const disc = b * b - 4 * c;
  if (disc < 0) return null;
  const s = Math.sqrt(disc);
  let t = (-b - s) / 2;
  if (t < 0) t = (-b + s) / 2;
  if (t < 0 || t > maxT) return null;
  return { t };
}

// Nearest static world hit along a ray.
export function raycastWorld(ox, oy, oz, dx, dy, dz, maxDist, colliders) {
  let best = maxDist, hit = null;
  for (const b of colliders.boxes) {
    const r = rayAabb(ox, oy, oz, dx, dy, dz, b, best);
    if (r && r.t < best) {
      best = r.t;
      hit = { dist: r.t, normal: [r.nx, r.ny, r.nz], kind: b.kind };
    }
  }
  for (const c of colliders.cylinders) {
    const r = rayCylinderY(ox, oy, oz, dx, dy, dz, c, best);
    if (r && r.t < best) {
      best = r.t;
      hit = { dist: r.t, normal: [r.nx, r.ny, r.nz], kind: c.kind };
    }
  }
  if (!hit) return null;
  hit.point = [ox + dx * best, oy + dy * best, oz + dz * best];
  return hit;
}

// Hit test a soldier standing at feet position (x,y,z). Returns {dist, head} or null.
export function raycastSoldier(ox, oy, oz, dx, dy, dz, ex, ey, ez, maxT, headOnly = false) {
  // Lower body + torso as a vertical cylinder, head as a sphere.
  const body = rayCylinderY(ox, oy, oz, dx, dy, dz, { x: ex, z: ez, r: 0.36, minY: ey + 0.08, maxY: ey + 1.4 }, maxT);
  const torso = raySphere(ox, oy, oz, dx, dy, dz, ex, ey + 1.26, ez, 0.33, maxT);
  const head = raySphere(ox, oy, oz, dx, dy, dz, ex, ey + 1.63, ez, 0.25, maxT);
  if (headOnly) return head ? { dist: head.t, head: true } : null;
  let bodyT = Infinity;
  if (body) bodyT = Math.min(bodyT, body.t);
  if (torso) bodyT = Math.min(bodyT, torso.t);
  const headT = head ? head.t : Infinity;
  if (headT === Infinity && bodyT === Infinity) return null;
  // When the head sphere overlaps the torso sphere, treat a close call as a headshot.
  if (headT <= bodyT + 0.08) return { dist: headT, head: true };
  return { dist: bodyT, head: false };
}

// --- Kinematic character movement (circle in XZ + vertical feet axis).
function moveHorizontal(pos, dx, dz, radius, height, step, boxes, cylinders) {
  pos.x += dx; pos.z += dz;
  let blocked = false;
  const feet = pos.y;
  const head = pos.y + height;
  for (let pass = 0; pass < 2; pass++) {
    // boxes
    for (const b of boxes) {
      if (b.maxY <= feet + step + 0.001 || b.minY >= head - 0.05) continue;
      const nx = Math.max(b.minX, Math.min(pos.x, b.maxX));
      const nz = Math.max(b.minZ, Math.min(pos.z, b.maxZ));
      let ddx = pos.x - nx, ddz = pos.z - nz;
      const d2 = ddx * ddx + ddz * ddz;
      if (d2 >= radius * radius) continue;
      blocked = true;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        const push = radius - d;
        pos.x += (ddx / d) * push;
        pos.z += (ddz / d) * push;
      } else {
        // center inside the box: exit through the nearest face
        const pl = pos.x - b.minX, pr = b.maxX - pos.x, pt = pos.z - b.minZ, pb = b.maxZ - pos.z;
        const m = Math.min(pl, pr, pt, pb);
        if (m === pl) pos.x = b.minX - radius;
        else if (m === pr) pos.x = b.maxX + radius;
        else if (m === pt) pos.z = b.minZ - radius;
        else pos.z = b.maxZ + radius;
      }
    }
    // cylinders
    for (const c of cylinders) {
      if (c.maxY <= feet + step + 0.001 || c.minY >= head - 0.05) continue;
      let ddx = pos.x - c.x, ddz = pos.z - c.z;
      const d2 = ddx * ddx + ddz * ddz;
      const rr = radius + c.r;
      if (d2 >= rr * rr) continue;
      blocked = true;
      let d = Math.sqrt(d2);
      if (d < 1e-5) { ddx = 1; ddz = 0; d = 1; }
      pos.x = c.x + (ddx / d) * rr;
      pos.z = c.z + (ddz / d) * rr;
    }
  }
  return blocked;
}

// Height of the walkable surface under the body (terrain/water or tops of low colliders).
function supportHeight(x, z, feetY, radius, step, boxes, cylinders, groundFn) {
  let g = groundFn(x, z);
  const maxTop = feetY + step + 0.02;
  const r = radius * 0.72;
  for (const b of boxes) {
    if (b.maxY > maxTop || b.maxY <= g) continue;
    const nx = Math.max(b.minX, Math.min(x, b.maxX));
    const nz = Math.max(b.minZ, Math.min(z, b.maxZ));
    const d2 = (x - nx) * (x - nx) + (z - nz) * (z - nz);
    if (d2 <= r * r) g = b.maxY;
  }
  for (const c of cylinders) {
    if (c.maxY > maxTop || c.maxY <= g) continue;
    const d2 = (x - c.x) * (x - c.x) + (z - c.z) * (z - c.z);
    const rr = c.r + r * 0.7;
    if (d2 <= rr * rr) g = c.maxY;
  }
  return g;
}

// Advance a feet-origin physics body. Returns {onGround, blocked, stepped}.
export function stepBody(body, dt, colliders, groundFn) {
  const radius = body.radius ?? PLAYER.radius;
  const height = body.height ?? PLAYER.height;
  const step = body.step ?? PLAYER.step;
  if (body.onGround) {
    const g = supportHeight(body.x, body.z, body.y, radius, step, colliders.boxes, colliders.cylinders, groundFn);
    if (g > body.y) body.y = Math.min(g, body.y + 0.6);
    else if (g < body.y - 0.02) body.onGround = false; // walked off an edge
    else body.y = g;
  }
  const blocked = moveHorizontal(body, body.vx * dt, body.vz * dt, radius, height, step, colliders.boxes, colliders.cylinders);
  body.vy -= PLAYER.gravity * dt;
  let ny = body.y + body.vy * dt;
  const g = supportHeight(body.x, body.z, body.y, radius, step, colliders.boxes, colliders.cylinders, groundFn);
  if (ny <= g) {
    ny = g;
    body.vy = 0;
    body.onGround = true;
  } else {
    body.onGround = false;
  }
  body.y = ny;
  return { onGround: body.onGround, blocked };
}

export function clampToWorld(pos, limit) {
  pos.x = Math.max(-limit, Math.min(limit, pos.x));
  pos.z = Math.max(-limit, Math.min(limit, pos.z));
}
