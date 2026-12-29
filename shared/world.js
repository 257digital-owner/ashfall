// Shared open-world definition. Both the renderer and the game server use this file.

export const WORLD = { half: 220, playable: 178, seed: 7041, waterLevel: -1.8 };
export const LAKE = { x: -120, z: 72, r: 36, y: WORLD.waterLevel };

export const POIS = [
  { id: 'crossroads', name: 'Crossroads', sub: 'CONTESTED TOWN', x: 0, z: 0, r: 38, flat: 3.0, team: null },
  { id: 'westwatch', name: 'Westwatch', sub: 'VANGUARD HQ', x: -140, z: 8, r: 24, flat: 8.0, team: 0 },
  { id: 'ruins', name: 'Old Ruins', sub: 'VANGUARD OUTPOST', x: -98, z: -92, r: 27, flat: 7.0, team: 0 },
  { id: 'docks', name: 'Stillwater Docks', sub: 'VANGUARD OUTPOST', x: -62, z: 90, r: 22, flat: 0.6, team: 0 },
  { id: 'eastgate', name: 'Eastgate', sub: 'EMBER HQ', x: 140, z: -8, r: 24, flat: 8.0, team: 1 },
  { id: 'relay', name: 'Relay 07', sub: 'EMBER OUTPOST', x: 100, z: 84, r: 26, flat: 15.0, team: 1 },
  { id: 'northridge', name: 'North Ridge', sub: 'EMBER OUTPOST', x: 22, z: -116, r: 25, flat: 10.5, team: 1 },
];

export const POI_BY_ID = Object.fromEntries(POIS.map((p) => [p.id, p]));

// Teams and their deployable spawn locations (4 points per location).
export const SPAWN_GROUPS = {
  0: [
    { poiId: 'westwatch', label: 'Westwatch', sub: 'VANGUARD HQ', points: [[-138, -5], [-139, 1.5], [-138, 4], [-140, 6.5]] },
    { poiId: 'ruins', label: 'Old Ruins', sub: 'WEST OUTPOST', points: [[-100, -85], [-91, -88], [-98, -101], [-106, -87]] },
    { poiId: 'docks', label: 'Stillwater Docks', sub: 'LAKESIDE OUTPOST', points: [[-60, 89], [-67, 86], [-71.5, 91.5], [-59.5, 105]] },
  ],
  1: [
    { poiId: 'eastgate', label: 'Eastgate', sub: 'EMBER HQ', points: [[137, -8], [138, -4], [137, 0], [140, 2]] },
    { poiId: 'relay', label: 'Relay 07', sub: 'HILLTOP OUTPOST', points: [[97, 84], [94, 86], [102, 94], [99, 98]] },
    { poiId: 'northridge', label: 'North Ridge', sub: 'MOUNTAIN OUTPOST', points: [[22, -104], [17, -103], [27, -103], [22, -119]] },
  ],
};
const SPAWN_YAW = { 0: -Math.PI / 2, 1: Math.PI / 2 };

function getSpawns(team) {
  const out = [];
  for (const group of SPAWN_GROUPS[team]) {
    for (let i = 0; i < group.points.length; i++) {
      const [x, z] = group.points[i];
      out.push({ x, z, yaw: SPAWN_YAW[team], poiId: group.poiId, label: group.label, group: SPAWN_GROUPS[team].indexOf(group), index: out.length });
    }
  }
  return out;
}

export const SPAWNS = { 0: getSpawns(0), 1: getSpawns(1) };

// ---------------------------------------------------------------- terrain
const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;

function rawTerrain(x, z) {
  let h = 2.5 * Math.sin(x * 0.019 + 0.6) * Math.cos(z * 0.016 - 0.4)
    + 1.15 * Math.sin((x * 0.7 + z) * 0.031 + 1.7)
    + 0.55 * Math.sin(x * 0.071 - z * 0.053)
    + 0.35 * Math.cos(x * 0.11 + z * 0.13);
  // rolling rise toward the north-east relay hill
  const dh = Math.hypot(x - 120, z - 100);
  h += Math.max(0, 1 - dh / 95) * 4.5;
  // lake basin
  const dl = Math.hypot(x - LAKE.x, z - LAKE.z);
  if (dl < LAKE.r + 12) {
    const t = 1 - smooth(LAKE.r * 0.2, LAKE.r + 12, dl);
    h = mix(h, -6.4, t);
  }
  // enclosing mountain rim
  const e = Math.max(Math.abs(x), Math.abs(z));
  if (e > 146) {
    const t = Math.min(1.25, (e - 146) / 68);
    const ridge = 0.82 + 0.22 * Math.sin(x * 0.045 + z * 0.03) + 0.14 * Math.sin(x * 0.09 - z * 0.07);
    h += t * t * 78 * ridge + t * 7 * ridge;
  }
  return h;
}

export function terrainHeight(x, z) {
  let h = rawTerrain(x, z);
  for (const p of POIS) {
    const d = Math.hypot(x - p.x, z - p.z);
    if (d < p.r + 14) {
      const w = 1 - smooth(p.r, p.r + 14, d);
      h = mix(h, p.flat, w);
    }
  }
  return h;
}

// Walkable floor from the natural world (water is waded waist deep).
export function groundAt(x, z) {
  return Math.max(terrainHeight(x, z), WORLD.waterLevel - 0.9);
}

// Nearest terrain or water hit along a ray. The direction must be normalized.
// Returns { dist, point, normal, water } or null.
export function raycastTerrain(ox, oy, oz, dx, dy, dz, maxDist) {
  if (!Number.isFinite(maxDist)) return null;
  const maxT = Math.min(maxDist, 330);
  if (!(maxT > 0)) return null;
  const floorAt = (x, z) => Math.max(terrainHeight(x, z), WORLD.waterLevel);
  if (oy < floorAt(ox, oz)) return null; // eye already under the surface
  let prev = 0;
  let t = 1;
  for (;;) {
    const end = Math.min(t, maxT);
    const py = oy + dy * end;
    if (py < floorAt(ox + dx * end, oz + dz * end)) {
      let lo = prev, hi = end;
      for (let i = 0; i < 6; i++) {
        const mid = (lo + hi) / 2;
        if (oy + dy * mid < floorAt(ox + dx * mid, oz + dz * mid)) hi = mid; else lo = mid;
      }
      const hx = ox + dx * hi, hy = oy + dy * hi, hz = oz + dz * hi;
      if (hy <= WORLD.waterLevel + 0.08) return { dist: hi, point: [hx, hy, hz], normal: [0, 1, 0], water: true };
      const e = 0.65;
      const gx = terrainHeight(hx - e, hz) - terrainHeight(hx + e, hz);
      const gz = terrainHeight(hx, hz - e) - terrainHeight(hx, hz + e);
      const gl = Math.hypot(gx, 2 * e, gz) || 1;
      return { dist: hi, point: [hx, hy, hz], normal: [gx / gl, (2 * e) / gl, gz / gl], water: false };
    }
    prev = end;
    if (end >= maxT) break;
    t += 2.4;
  }
  return null;
}

export function findZone(x, z) {
  let best = null;
  let bestD = Infinity;
  for (const p of POIS) {
    const d = Math.hypot(x - p.x, z - p.z);
    if (d < p.r + 8 && d < bestD) { best = p; bestD = d; }
  }
  return best;
}

// ---------------------------------------------------------------- structures
const S = (kind, x, z, w, d, h, o = {}) => ({ kind, x, z, w, d, h, yaw: 0, ...o });
const C = (kind, x, z, w, h, o = {}) => ({ kind, x, z, w, d: w, h, yaw: 0, ...o });

export const STRUCTURES = [
  // ---- Crossroads (central town)
  C('watertower', 0, 0, 4.6, 12.5, { style: 'rust' }),
  S('building', -23, -17, 14, 10, 5.2, { style: 'garage', sign: 'DUST & FUEL', accent: '#d98a3d' }),
  S('building', 20, -18, 11, 10, 8.2, { style: 'adobe', floors: 2, sign: 'TRADE POST', accent: '#b55b34' }),
  S('building', 23, 18, 16, 11, 6.4, { style: 'warehouse', sign: 'FREIGHT 09', accent: '#b08243' }),
  S('building', -24, 17, 9, 8, 4.4, { style: 'shack', sign: 'OUTPOST CLINIC', accent: '#7fa38a' }),
  S('canopy', 8, -29, 11.5, 7, 5.1, { style: 'fuel', sign: 'CROSSROADS FUEL' }),
  S('container', -4, 26, 6.2, 2.6, 2.6, { color: 'rust' }),
  S('container', 3, 31, 6.2, 2.6, 2.6, { yaw: 90, color: 'teal' }),
  S('container', -36, -21, 6.2, 2.6, 2.6, { yaw: 90, color: 'olive' }),
  S('container', 36, 14, 6.2, 2.6, 2.6, { color: 'navy' }),
  S('sandbag', 10, 8, 5, 1.3, 1.12, { yaw: 0 }),
  S('sandbag', 13, -8, 5, 1.3, 1.12, { yaw: 0 }),
  S('sandbag', -11, 11, 5, 1.3, 1.12, { yaw: 90 }),
  S('sandbag', -10, -9, 4.5, 1.3, 1.12, { yaw: 0 }),
  S('crate', 14, 10.5, 1.3, 1.3, 1.25, {}),
  S('crate', 15.4, 10.2, 1.1, 1.1, 1.1, {}),
  S('crate', -34.5, 16, 1.4, 1.4, 1.3, {}),
  S('crate', -33, 16.5, 1.1, 1.1, 1.2, {}),

  // ---- Westwatch (Vanguard HQ)
  S('building', -146, 2, 12, 9, 5.8, { style: 'hq', team: 0, sign: 'WESTWATCH' }),
  S('building', -134, -8, 8, 7, 3.8, { style: 'bunker', sign: 'ARMORY' }),
  C('watchtower', -131, 15, 4.4, 6.6, { style: 'metal' }),
  S('container', -148.5, 15.5, 6.2, 2.6, 2.6, { color: 'blue' }),
  S('container', -146.5, 20, 6.2, 2.6, 2.6, { yaw: 90, color: 'olive' }),
  S('crate', -127.5, 2.5, 1.4, 1.4, 1.3, {}),
  S('crate', -126.7, 0.8, 1.1, 1.1, 1.2, {}),
  S('crate', -139, -12, 1.5, 1.5, 1.3, {}),
  S('sandbag', -124.5, 17, 1.6, 6.5, 1.15, { yaw: 0 }),

  // ---- Eastgate (Ember HQ)
  S('building', 146, -14, 12, 9, 5.8, { style: 'hq', team: 1, sign: 'EASTGATE' }),
  S('building', 131.5, 7.5, 8, 7, 3.8, { style: 'bunker', sign: 'ARMORY' }),
  C('watchtower', 131, -15, 4.4, 6.6, { style: 'metal' }),
  S('container', 148, -2.5, 6.2, 2.6, 2.6, { yaw: 90, color: 'rust' }),
  S('container', 146.5, 6.5, 6.2, 2.6, 2.6, { color: 'charcoal' }),
  S('crate', 126, -3, 1.4, 1.4, 1.3, {}),
  S('crate', 127, -1.3, 1.1, 1.1, 1.2, {}),
  S('crate', 141, -22, 1.5, 1.5, 1.3, {}),
  S('sandbag', 124.5, -17, 1.6, 6.5, 1.15, { yaw: 0 }),

  // ---- Old Ruins (Vanguard outpost)
  S('ruinWall', -109, -96, 1.6, 13, 4.8, {}),
  S('ruinWall', -104, -105, 11, 1.6, 3.6, {}),
  S('ruinWall', -91, -105, 9, 1.6, 5.4, {}),
  S('ruinWall', -86, -99, 1.6, 8, 3.2, {}),
  C('column', -104.5, -94.5, 1.8, 5.2, {}),
  C('column', -99.5, -100, 1.8, 2.6, {}),
  C('column', -93.5, -98, 1.8, 5.2, {}),
  C('column', -104.5, -83.5, 1.8, 3.4, {}),
  S('plinth', -98, -94, 4, 4, 1.0, {}),
  S('container', -81, -93, 6.2, 2.6, 2.6, { yaw: 90, color: 'rust' }),
  S('crate', -107, -80.5, 1.4, 1.4, 1.3, {}),
  S('crate', -105.4, -81.2, 1.1, 1.1, 1.2, {}),

  // ---- Stillwater Docks (Vanguard outpost)
  S('building', -53, 78, 14, 10, 5.8, { style: 'warehouse', sign: 'LAKE FREIGHT', accent: '#6a8c99' }),
  S('building', -52, 99, 8, 7, 4.2, { style: 'shack', sign: 'BAIT & TACKLE', accent: '#c7a15a' }),
  S('pier', -90, 90, 26, 5, 0.15, { top: 0.15, yaw: 0 }),
  S('container', -76, 72, 6.2, 2.6, 2.6, { color: 'teal' }),
  S('container', -68, 106, 6.2, 2.6, 2.6, { yaw: 90, color: 'navy' }),
  S('crate', -71, 85.5, 1.4, 1.4, 1.3, {}),
  S('crate', -72, 84, 1.1, 1.1, 1.2, {}),
  S('boat', -101, 99, 5.2, 2.2, 1.5, { yaw: 28, style: 'wood' }),
  S('boat', -133, 61, 5.6, 2.4, 1.6, { yaw: -40, style: 'blue' }),

  // ---- Relay 07 (Ember outpost)
  S('building', 99, 72, 12, 8, 5.2, { style: 'tech', sign: 'RELAY 07', accent: '#ff7a45' }),
  S('radar', 108, 88, 4.4, 4.4, 4.5, { style: 'tech' }),
  S('building', 89, 93, 7, 6, 3.4, { style: 'bunker', sign: 'COMMS' }),
  S('container', 107, 80, 6.2, 2.6, 2.6, { yaw: 90, color: 'olive' }),
  S('sandbag', 104, 96, 5, 1.3, 1.12, { yaw: 0 }),
  S('crate', 94.5, 78, 1.3, 1.3, 1.25, { yaw: 0 }),

  // ---- North Ridge (Ember outpost)
  S('building', 15, -113, 9, 7, 4.0, { style: 'bunker', sign: 'RIDGE' }),
  S('building', 30, -114, 11, 8, 5.2, { style: 'warehouse', sign: 'PASS DEPOT', accent: '#8a6a4e' }),
  C('watchtower', 30, -125, 4.4, 6.6, { style: 'metal' }),
  S('container', 12, -127, 6.2, 2.6, 2.6, { color: 'charcoal' }),
  S('container', 20, -129, 6.2, 2.6, 2.6, { yaw: 90, color: 'rust' }),
  S('crate', 37, -111, 1.5, 1.5, 1.3, {}),
  S('crate', 38.2, -113, 1.2, 1.2, 1.2, {}),
  S('sandbag', 21, -107.5, 4.5, 1.3, 1.12, { yaw: 0 }),
];

export function footprint(s) {
  const sw = ((s.yaw % 180) + 180) % 180 === 90;
  return { wx: sw ? s.d : s.w, wz: sw ? s.w : s.d };
}

export function structureBaseY(s) {
  if (s.kind === 'pier') return s.top - 0.62;
  return terrainHeight(s.x, s.z);
}

function compileColliders() {
  const boxes = [];
  const cylinders = [];
  for (const s of STRUCTURES) {
    const { wx, wz } = footprint(s);
    const b = structureBaseY(s);
    const add = (minX, maxX, minZ, maxZ, minY, maxY, kind = s.kind) => boxes.push({ minX, maxX, minZ, maxZ, minY, maxY, kind, sid: s });
    if (s.kind === 'pier') {
      add(s.x - wx / 2, s.x + wx / 2, s.z - wz / 2, s.z + wz / 2, -3.6, s.top, 'pier');
    } else if (s.kind === 'column') {
      cylinders.push({ x: s.x, z: s.z, r: wx / 2, minY: b, maxY: b + s.h, kind: 'column', sid: s });
    } else if (s.kind === 'watchtower') {
      const ix = wx / 2 - 0.3, iz = wz / 2 - 0.3, lw = 0.19;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(s.x + sx * ix - lw, s.x + sx * ix + lw, s.z + sz * iz - lw, s.z + sz * iz + lw, b, b + s.h - 0.3, 'towerLeg');
      add(s.x - wx / 2, s.x + wx / 2, s.z - wz / 2, s.z + wz / 2, b + s.h - 1.9, b + s.h, 'towerDeck');
    } else if (s.kind === 'watertower') {
      const ix = wx / 2 - 0.25, iz = wz / 2 - 0.25, lw = 0.17;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(s.x + sx * ix - lw, s.x + sx * ix + lw, s.z + sz * iz - lw, s.z + sz * iz + lw, b, b + s.h, 'towerLeg');
      add(s.x - 0.7, s.x + 0.7, s.z - 0.7, s.z + 0.7, b, b + s.h, 'towerCore');
    } else if (s.kind === 'canopy') {
      const ix = wx / 2 - 0.35, iz = wz / 2 - 0.35, lw = 0.15;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(s.x + sx * ix - lw, s.x + sx * ix + lw, s.z + sz * iz - lw, s.z + sz * iz + lw, b, b + s.h, 'towerLeg');
      add(s.x - 1.9, s.x + 1.9, s.z - 1.3, s.z + 1.3, b, b + 2.55, 'kiosk');
      add(s.x - wx / 2, s.x + wx / 2, s.z - wz / 2, s.z + wz / 2, b + s.h - 0.35, b + s.h, 'canopyRoof');
    } else if (s.kind === 'boat') {
      // decorative: no collider
    } else {
      add(s.x - wx / 2, s.x + wx / 2, s.z - wz / 2, s.z + wz / 2, b, b + s.h);
    }
  }
  return { boxes, cylinders };
}

const compiled = compileColliders();
export const COLLIDERS = compiled;

// ---------------------------------------------------------------- roads
export const ROADS = [
  { id: 'west', name: 'Westwatch Road', pts: [[0, 0], [-32, -1], [-68, -4], [-104, 2], [-124, 6], [-137, 8]] },
  { id: 'east', name: 'Eastgate Road', pts: [[0, 0], [32, 1], [68, -1], [104, -6], [124, -7], [133, -5]] },
  { id: 'north', name: 'Ridge Pass', pts: [[0, 0], [-6, -28], [-16, -56], [-2, -82], [14, -94], [22, -101]] },
  { id: 'ruins', name: 'Ruins Trail', pts: [[0, 0], [-24, -4], [-46, -12], [-64, -30], [-78, -52], [-86, -72], [-90, -82], [-97, -86]] },
  { id: 'docks', name: 'Lake Road', pts: [[0, 0], [-14, 20], [-24, 38], [-40, 56], [-56, 70], [-64, 78], [-68, 84], [-64, 92], [-61, 94]] },
  { id: 'relay', name: 'Relay Ascent', pts: [[0, 0], [8, 16], [18, 32], [34, 44], [52, 52], [70, 58], [80, 70], [86, 84], [96, 87]] },
  { id: 'ridgeloop', name: 'Ridge Loop', pts: [[22, -101], [45, -82], [68, -48], [84, -8], [86, 36], [80, 58], [82, 74], [86, 84]] },
  { id: 'eastloop', name: 'Signal Run', pts: [[99, 91], [99, 101], [112, 98], [122, 72], [130, 42], [137, 16], [140.5, 3], [137.5, -6]] },
  { id: 'westloop', name: 'Shoreline Trail', pts: [[-104, -86], [-118, -80], [-128, -52], [-125, -24], [-116, -4], [-110, 16], [-92, 34], [-78, 52], [-70, 66], [-66, 80], [-63, 90]] },
];

// Road distance cache used by scenery scattering + minimap.
function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}
export function sampleRoad(pts, step = 4) {
  const out = [];
  const P = pts.map(([x, z]) => [x, z]);
  const ext = [P[0], ...P, P[P.length - 1]];
  for (let i = 1; i < ext.length - 2; i++) {
    const p0 = ext[i - 1], p1 = ext[i], p2 = ext[i + 1], p3 = ext[i + 2];
    const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const n = Math.max(2, Math.ceil(len / step));
    for (let j = 0; j < n; j++) {
      const t = j / n;
      out.push([catmull(p0[0], p1[0], p2[0], p3[0], t), catmull(p0[1], p1[1], p2[1], p3[1], t)]);
    }
  }
  out.push(P[P.length - 1]);
  return out;
}

const ROAD_SAMPLES = ROADS.map((r) => sampleRoad(r.pts, 5));

export function distToRoads(x, z) {
  let best = Infinity;
  for (const line of ROAD_SAMPLES) {
    for (let i = 0; i < line.length - 1; i++) {
      const ax = line[i][0], az = line[i][1], bx = line[i + 1][0], bz = line[i + 1][1];
      const dx = bx - ax, dz = bz - az;
      const l2 = dx * dx + dz * dz || 1;
      let t = ((x - ax) * dx + (z - az) * dz) / l2;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(x - (ax + dx * t), z - (az + dz * t));
      if (d < best) best = d;
    }
  }
  return best;
}
