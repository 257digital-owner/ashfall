// Authoritative game server for ASHFALL: serves the built client and runs the live match.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { TEAMS, PLAYER, MATCH, WEAPONS, WEAPON_ORDER, BOT_NAMES, fireInterval, clamp, wrapAngle, forwardFromAngles } from '../shared/config.js';
import { SPAWNS, COLLIDERS, WORLD, groundAt, POIS, POI_BY_ID, raycastTerrain } from '../shared/world.js';
import { raycastWorld, raycastSoldier, stepBody, clampToWorld } from '../shared/physics.js';
import { SKIN_BY_ID, DEFAULT_SKIN, skinForName } from '../shared/skins.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(__dirname, '..', 'dist');
const PORT = Number(process.env.PORT || 3000);
const TICK = 50;          // simulation: 20 Hz
const SNAP_EVERY = 3;     // snapshots: 15 Hz
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.map': 'application/json',
  '.webmanifest': 'application/manifest+json',
};

// ------------------------------------------------------------------ static http
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/status') {
    const body = JSON.stringify({ online: humans.size, bots: bots.size, total: entities.size, max: MATCH.maxPlayers, match: { ...match, target: MATCH.target } });
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(body);
    return;
  }
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  let file = path.normalize(path.join(DIST, rel));
  if (!file.startsWith(DIST)) { res.writeHead(403); res.end('Forbidden'); return; }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      // SPA fallback to index.html
      if (!path.extname(rel)) file = path.join(DIST, 'index.html');
      else { res.writeHead(404); res.end('Not found'); return; }
    }
    const ext = path.extname(file);
    const cache = file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache';
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': cache });
    fs.createReadStream(file).pipe(res);
  });
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });

// ------------------------------------------------------------------ game state
const entities = new Map(); // id -> entity
const humans = new Map();   // ws -> entity
const bots = new Map();
let nextId = 1;
let nextBotId = 1;
let events = [];
let chatLog = [];

const match = {
  phase: 'live', // live | ended
  startedAt: Date.now(),
  endsAt: Date.now() + MATCH.duration * 1000,
  resetAt: 0,
  scores: [0, 0],
  winner: null,
  matchNo: 1,
};

function now() { return Date.now(); }

function emit(ev) {
  events.push(ev);
  broadcast(ev);
}

function broadcast(obj) {
  const raw = JSON.stringify(obj);
  for (const ws of humans.keys()) {
    if (ws.readyState === 1) ws.send(raw);
  }
}

function publicEntity(e) {
  return {
    id: e.id, name: e.name, team: e.team, sk: e.skin || DEFAULT_SKIN, x: +e.x.toFixed(2), y: +e.y.toFixed(2), z: +e.z.toFixed(2),
    yaw: +e.yaw.toFixed(3), pitch: +e.pitch.toFixed(3), hp: Math.round(e.hp), alive: e.alive ? 1 : 0,
    anim: e.anim, w: e.weapon, k: e.kills, d: e.deaths, bot: e.bot ? 1 : 0, ping: e.ping || 0,
    sh: Math.max(0, Math.round((e.protectedUntil || 0) - Date.now())),
  };
}

function pickSpawn(team, wantGroup = -1) {
  const all = SPAWNS[team];
  let opts = all;
  if (wantGroup >= 0 && wantGroup <= 2) {
    opts = all.filter((s) => s.group === wantGroup);
    const p = opts[Math.floor(Math.random() * opts.length)];
    return { ...p };
  }
  // choose a point away from enemies
  let best = null, bestScore = -Infinity;
  for (let i = 0; i < 6; i++) {
    const p = all[Math.floor(Math.random() * all.length)];
    let minD = 120;
    for (const e of entities.values()) {
      if (e.alive && e.team !== team) minD = Math.min(minD, Math.hypot(e.x - p.x, e.z - p.z));
    }
    if (minD > bestScore) { bestScore = minD; best = p; }
  }
  return { ...best };
}

function respawnEntity(e, spawn) {
  e.x = spawn.x; e.z = spawn.z;
  e.y = groundAt(e.x, e.z);
  e.yaw = spawn.yaw; e.pitch = 0; e.vx = 0; e.vy = 0; e.vz = 0; e.onGround = true;
  e.hp = PLAYER.maxHp; e.alive = true; e.respawnAt = 0; e.spawnGroup = spawn.group ?? 0;
  e.lastDamagedAt = 0; e.lastShot = 0; e.anim = 0;
  e.protectedUntil = now() + PLAYER.spawnShield * 1000;
  e.ammo = Object.fromEntries(WEAPON_ORDER.map((w) => [w, WEAPONS[w].mag]));
}

function makeBot(team, index) {
  const id = `b${nextBotId++}`;
  const used = new Set([...entities.values()].map((e) => e.name));
  const pool = BOT_NAMES;
  let name = pool[(index * 7 + team * 5 + nextBotId * 3) % pool.length];
  let n = 2;
  while (used.has(name)) name = `${pool[(index * 7 + team * 5 + nextBotId * 3 + n) % pool.length]}${n++}`;
  const skin = skinForName(name).id;
  const e = {
    id, name, team, bot: true, skin, ws: null, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0,
    hp: 100, alive: false, respawnAt: 0, weapon: WEAPON_ORDER[(index + team) % 3], ammo: {},
    kills: 0, deaths: 0, anim: 0, radius: PLAYER.radius, height: PLAYER.height, step: PLAYER.step,
    onGround: true, lastDamagedAt: 0, lastShot: 0, ping: 0, spawnGroup: 0, protectedUntil: 0,
    // AI
    skill: 0.38 + Math.random() * 0.34, targetId: null, targetUntil: 0, goal: null, goalUntil: 0,
    burstLeft: 0, nextBurstAt: 0, strafeDir: Math.random() < 0.5 ? -1 : 1, strafeUntil: 0, stuckUntil: 0,
    evadeDir: 0, evadeUntil: 0, thinkAt: 0, voice: 'bot',
  };
  // bots pick weapons that vary the fight
  const wr = Math.random();
  e.weapon = wr < 0.5 ? 'rifle' : wr < 0.8 ? 'tempest' : 'marksman';
  bots.set(id, e);
  entities.set(id, e);
  return e;
}

function seedBots() {
  for (let t = 0; t < 2; t++) {
    for (let i = 0; i < MATCH.botsPerTeam; i++) {
      const b = makeBot(t, i);
      respawnEntity(b, pickSpawn(t));
    }
  }
}

function teamCounts() {
  let h = [0, 0], b = [0, 0];
  for (const e of entities.values()) {
    if (e.team !== 0 && e.team !== 1) continue;
    if (e.bot) b[e.team]++; else h[e.team]++;
  }
  return { humans: h, bots: b };
}

function sanitizeName(raw) {
  let n = String(raw || '').replace(/[^A-Za-z0-9 _.-]/g, '').trim().slice(0, 16);
  if (n.length < 2) n = `Operator${Math.floor(100 + Math.random() * 900)}`;
  const used = new Set([...entities.values()].map((e) => e.name.toLowerCase()));
  let base = n, i = 2;
  while (used.has(n.toLowerCase())) n = `${base.slice(0, 13)}_${i++}`;
  return n;
}

// ------------------------------------------------------------------ combat
function damageAt(weaponId, dist) {
  const w = WEAPONS[weaponId];
  if (dist <= w.falloffStart) return 1;
  if (dist >= w.falloffEnd) return w.falloffMin;
  const t = (dist - w.falloffStart) / (w.falloffEnd - w.falloffStart);
  return 1 + (w.falloffMin - 1) * t;
}

function fireShot(e, originOverride, dir, weaponId) {
  const w = WEAPONS[weaponId];
  if (!w || !e.alive) return;
  const t = now();
  if (t - e.lastShot < fireInterval(weaponId) * 1000 * (e.bot ? 0.85 : 0.72)) return;
  if ((e.ammo[weaponId] ?? 0) <= 0) return;
  e.lastShot = t;
  e.ammo[weaponId]--;
  e.weapon = weaponId;
  e.protectedUntil = 0; // firing drops the shooter's own spawn shield

  const [ox, oy, oz] = originOverride;
  // normalize direction
  const dl = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const dx = dir[0] / dl, dy = dir[1] / dl, dz = dir[2] / dl;

  // Nearest solid hit: structures first, then terrain and water.
  const worldHit = raycastWorld(ox, oy, oz, dx, dy, dz, w.range, COLLIDERS);
  const terrainHit = raycastTerrain(ox, oy, oz, dx, dy, dz, w.range);
  let maxT = w.range;
  let solid = null;
  if (worldHit) { maxT = worldHit.dist; solid = { p: worldHit.point, n: worldHit.normal }; }
  if (terrainHit && terrainHit.dist < maxT) { maxT = terrainHit.dist; solid = { p: terrainHit.point, n: terrainHit.normal }; }
  let best = null;
  for (const target of entities.values()) {
    if (target === e || !target.alive || target.team === e.team) continue;
    // cheap reject
    const tx = target.x - ox, tz = target.z - oz;
    const proj = tx * dx + tz * dz;
    if (proj < -2 || proj > maxT + 2) continue;
    if (Math.hypot(tx, tz) > maxT + 2) continue;
    const h = raycastSoldier(ox, oy, oz, dx, dy, dz, target.x, target.y, target.z, maxT + 0.5);
    if (h && h.dist < maxT + 0.02 && (!best || h.dist < best.dist)) best = { ...h, target };
  }

  let hitInfo = null;
  let endPoint;
  let worldInfo = null;
  if (best && (best.target.protectedUntil || 0) > t) {
    // Spawn shield absorbs the round: it stops at the target and deals no damage.
    endPoint = [ox + dx * best.dist, oy + dy * best.dist, oz + dz * best.dist];
    hitInfo = { id: best.target.id, head: 0, dmg: 0, hp: Math.max(0, Math.round(best.target.hp)), killed: 0, protected: 1 };
  } else if (best) {
    const tgt = best.target;
    let dmg = w.damage * (best.head ? w.headMult : 1) * damageAt(weaponId, best.dist);
    if (e.bot) dmg *= 0.8;
    dmg = Math.max(1, Math.round(dmg));
    tgt.hp -= dmg;
    tgt.lastDamagedAt = t;
    endPoint = [ox + dx * best.dist, oy + dy * best.dist, oz + dz * best.dist];
    const killed = tgt.hp <= 0;
    hitInfo = { id: tgt.id, head: best.head ? 1 : 0, dmg, hp: Math.max(0, Math.round(tgt.hp)), killed: killed ? 1 : 0 };
    if (killed) killEntity(tgt, e, weaponId, best.head);
  } else if (solid) {
    endPoint = solid.p;
    worldInfo = solid;
  } else {
    endPoint = [ox + dx * w.range, oy + dy * w.range, oz + dz * w.range];
  }

  emit({
    t: 'shot', id: e.id, w: weaponId,
    o: [+ox.toFixed(2), +oy.toFixed(2), +oz.toFixed(2)],
    d: [+dx.toFixed(4), +dy.toFixed(4), +dz.toFixed(4)],
    e: endPoint.map((v) => +v.toFixed(2)),
    hit: hitInfo, wh: worldInfo, bot: e.bot ? 1 : 0,
  });
}

function killEntity(victim, killer, weaponId, headshot) {
  if (!victim.alive) return;
  victim.alive = false;
  victim.hp = 0;
  victim.deaths++;
  victim.respawnAt = now() + PLAYER.respawnDelay * 1000;
  victim.anim = 0;
  if (victim.bot) { victim.targetId = null; victim.burstLeft = 0; }
  let scored = false;
  if (killer && killer !== victim) {
    killer.kills++;
    if (match.phase === 'live' && killer.team !== victim.team) {
      match.scores[killer.team]++;
      scored = true;
    }
  }
  emit({
    t: 'death', v: victim.id, vn: victim.name, vt: victim.team,
    k: killer ? killer.id : null, kn: killer ? killer.name : 'The Frontier', kt: killer ? killer.team : null,
    w: weaponId, hs: headshot ? 1 : 0, sc: match.scores.slice(),
  });
  if (match.phase === 'live') {
    if (match.scores[0] >= MATCH.target || match.scores[1] >= MATCH.target) endMatch();
  }
  void scored;
}

function endMatch() {
  if (match.phase === 'ended') return;
  match.phase = 'ended';
  match.winner = match.scores[0] === match.scores[1] ? null : (match.scores[0] > match.scores[1] ? 0 : 1);
  match.resetAt = now() + MATCH.endHold * 1000;
  emit({ t: 'matchEnd', sc: match.scores.slice(), winner: match.winner });
}

function resetMatch() {
  match.phase = 'live';
  match.matchNo++;
  match.scores = [0, 0];
  match.winner = null;
  match.startedAt = now();
  match.endsAt = now() + MATCH.duration * 1000;
  match.resetAt = 0;
  for (const e of entities.values()) {
    e.kills = 0; e.deaths = 0;
    respawnEntity(e, pickSpawn(e.team));
  }
  emit({ t: 'matchStart', sc: [0, 0], no: match.matchNo, endsAt: match.endsAt });
  for (const e of entities.values()) {
    if (e.ws && e.ws.readyState === 1) {
      emit({ t: 'respawn', id: e.id, x: e.x, y: e.y, z: e.z, yaw: e.yaw, spawnGroup: e.spawnGroup, spawn: 0 });
    }
  }
}

// ------------------------------------------------------------------ bot AI
function botThink(e, t) {
  if (t < e.thinkAt) return;
  e.thinkAt = t + 350 + Math.random() * 300;
  // keep target if valid
  let tgt = e.targetId ? entities.get(e.targetId) : null;
  if (tgt && (!tgt.alive || tgt.team === e.team || t > e.targetUntil || (tgt.protectedUntil || 0) > t || Math.hypot(tgt.x - e.x, tgt.z - e.z) > 105)) tgt = null;
  if (!tgt) {
    let best = null, bestScore = Infinity;
    for (const o of entities.values()) {
      if (!o.alive || o.team === e.team) continue;
      if ((o.protectedUntil || 0) > t) continue;
      const d = Math.hypot(o.x - e.x, o.z - e.z);
      if (d > 88) continue;
      if (!canSee(e, o)) continue;
      // prefer closer targets, with a little randomness
      const score = d - Math.random() * 14;
      if (!best || score < bestScore) { bestScore = score; best = o; }
    }
    if (best) { tgt = best; e.targetId = best.id; e.targetUntil = t + 5000 + Math.random() * 3000; }
  }
  e.target = tgt || null;

  // choose a new roaming goal when needed
  const distTarget = tgt ? Math.hypot(tgt.x - e.x, tgt.z - e.z) : Infinity;
  if (!e.goal || t > e.goalUntil || Math.hypot(e.goal.x - e.x, e.goal.z - e.z) < 5) {
    let poiId;
    const r = Math.random();
    if (tgt && r < 0.55) {
      e.goal = { x: tgt.x + (Math.random() - 0.5) * 16, z: tgt.z + (Math.random() - 0.5) * 16 };
      e.goalUntil = t + 4500 + Math.random() * 2000;
    } else {
      const own = POIS.filter((p) => p.team === e.team);
      const roll = Math.random();
      poiId = roll < 0.45 ? 'crossroads' : (roll < 0.75 ? own[Math.floor(Math.random() * 2)].id : 'crossroads');
      const p = POI_BY_ID[poiId] || POI_BY_ID.crossroads;
      const a = Math.random() * Math.PI * 2, rad = Math.random() * Math.max(4, p.r - 10);
      e.goal = { x: p.x + Math.cos(a) * rad, z: p.z + Math.sin(a) * rad };
      e.goalUntil = t + 12000 + Math.random() * 8000;
    }
  }
}

function canSee(a, b) {
  const ox = a.x, oy = a.y + 1.55, oz = a.z;
  const tx = b.x - ox, ty = b.y + 1.25 - oy, tz = b.z - oz;
  const dist = Math.hypot(tx, ty, tz);
  if (dist > 100) return false;
  if (raycastWorld(ox, oy, oz, tx / dist, ty / dist, tz / dist, dist - 0.4, COLLIDERS)) return false;
  return !raycastTerrain(ox, oy, oz, tx / dist, ty / dist, tz / dist, dist - 0.4);
}

function updateBot(e, dt, t) {
  if (!e.alive) return;
  botThink(e, t);
  const tgt = e.target && e.target.alive && e.target.team !== e.team ? e.target : null;
  const distTgt = tgt ? Math.hypot(tgt.x - e.x, tgt.z - e.z) : Infinity;

  let mx = 0, mz = 0;
  if (t < e.evadeUntil) {
    mx = Math.cos(e.evadeDir); mz = Math.sin(e.evadeDir);
  } else if (tgt && distTgt < 70) {
    const dx = (tgt.x - e.x) / distTgt, dz = (tgt.z - e.z) / distTgt;
    // keep a comfortable range
    let advance = distTgt > 28 ? 1 : distTgt < 13 ? -0.9 : 0;
    if (t > e.strafeUntil) { e.strafeDir = Math.random() < 0.5 ? -1 : 1; e.strafeUntil = t + 900 + Math.random() * 1200; }
    const strafe = e.strafeDir * 0.75;
    mx = dx * advance - dz * strafe;
    mz = dz * advance + dx * strafe;
  } else if (e.goal) {
    const dx = e.goal.x - e.x, dz = e.goal.z - e.z;
    const d = Math.hypot(dx, dz) || 1;
    mx = dx / d; mz = dz / d;
  }
  const ml = Math.hypot(mx, mz);
  const speed = (tgt && distTgt < 55 ? 4.0 : 5.3) * (1 + 0.08 * e.skill);
  if (ml > 0.01) { mx /= ml; mz /= ml; }
  e.vx = mx * speed; e.vz = mz * speed;

  // aiming
  let desiredYaw = e.yaw, desiredPitch = 0;
  let aimed = false;
  if (tgt) {
    const ex = e.x, ey = e.y + 1.5, ez = e.z;
    const tx = tgt.x - ex, ty = tgt.y + 1.05 - ey, tz = tgt.z - ez;
    const hd = Math.hypot(tx, tz) || 1;
    let err = (0.03 + (1 - e.skill) * 0.075) * (1 + (ml > 0.1 && distTgt > 18 ? 0.5 : 0));
    if (e.weapon === 'marksman') err *= 0.55;
    if (e.weapon === 'tempest' && distTgt > 25) err *= 1.25;
    const ay = Math.atan2(ty, hd) + (Math.random() - 0.5) * err;
    const yawTo = Math.atan2(-tx, -tz) + (Math.random() - 0.5) * err * (1.2 / Math.max(0.5, Math.cos(Math.atan2(ty, hd))));
    const diff = wrapAngle(yawTo - e.yaw);
    const step = clamp(diff, -5.5 * dt, 5.5 * dt);
    e.yaw = wrapAngle(e.yaw + step);
    e.pitch += clamp(ay - e.pitch, -4 * dt, 4 * dt);
    desiredYaw = yawTo; desiredPitch = ay;
    aimed = Math.abs(wrapAngle(desiredYaw - e.yaw)) < 0.16 && Math.abs(desiredPitch - e.pitch) < 0.16 && distTgt < 85 && canSee(e, tgt);
  } else {
    const gl = Math.hypot(mx, mz);
    if (gl > 0.1) {
      const yawTo = Math.atan2(-mx, -mz);
      e.yaw = wrapAngle(e.yaw + clamp(wrapAngle(yawTo - e.yaw), -3.2 * dt, 3.2 * dt));
    }
    e.pitch += clamp(0 - e.pitch, -2 * dt, 2 * dt);
  }

  // move
  const prevX = e.x, prevZ = e.z;
  const res = stepBody(e, dt, COLLIDERS, groundAt);
  clampToWorld(e, WORLD.playable);
  if (res.blocked) {
    const moved = Math.hypot(e.x - prevX, e.z - prevZ);
    if (moved < speed * dt * 0.35) {
      if (t < e.stuckUntil) {
        e.evadeDir = Math.atan2(mz, mx) + (Math.random() < 0.5 ? 1 : -1) * (Math.PI / 2 + Math.random() * 0.7);
        e.evadeUntil = t + 900 + Math.random() * 700;
        e.goalUntil = 0;
      }
      e.stuckUntil = t + 650;
    }
  }
  const moving = Math.hypot(e.vx, e.vz) > 0.5;
  e.anim = moving ? (tgt && distTgt < 55 ? 1 : 2) : 0;

  // firing
  if (aimed && tgt) {
    if (e.burstLeft <= 0) {
      if (t >= e.nextBurstAt) {
        const w = WEAPONS[e.weapon];
        e.burstLeft = w.botBurst[0] + Math.floor(Math.random() * (w.botBurst[1] - w.botBurst[0] + 1));
        e.burstLeftAt = t;
      }
    }
    if (e.burstLeft > 0 && t - e.lastShot >= fireInterval(e.weapon) * 1000 * 1.15) {
      if ((e.ammo[e.weapon] ?? 0) <= 0) {
        e.ammo[e.weapon] = WEAPONS[e.weapon].mag;
      }
      const w = WEAPONS[e.weapon];
      const dir = forwardFromAngles(e.yaw, e.pitch);
      // small extra ballistic scatter
      const scatter = (0.006 + (1 - e.skill) * 0.02) * (e.weapon === 'marksman' ? 0.4 : 1);
      dir[0] += (Math.random() - 0.5) * scatter;
      dir[1] += (Math.random() - 0.5) * scatter * 0.6;
      dir[2] += (Math.random() - 0.5) * scatter;
      fireShot(e, [e.x, e.y + 1.5, e.z], dir, e.weapon);
      e.burstLeft--;
      if (e.burstLeft <= 0) {
        e.nextBurstAt = t + (w.botPause[0] + Math.random() * (w.botPause[1] - w.botPause[0])) * 1000 * (1.25 - e.skill * 0.5);
      }
    }
  } else {
    e.burstLeft = 0;
    if (t > e.nextBurstAt + 5000) e.nextBurstAt = t;
  }
  // reload when empty
  if ((e.ammo[e.weapon] ?? 0) <= 0) e.ammo[e.weapon] = WEAPONS[e.weapon].mag;
}

// ------------------------------------------------------------------ main loop
let loopCount = 0;
let lastTick = now();

function tick() {
  const t = now();
  const dt = Math.min(0.1, (t - lastTick) / 1000);
  lastTick = t;

  // match timer
  if (match.phase === 'live' && t >= match.endsAt) {
    if (match.scores[0] === match.scores[1]) {
      // sudden death: extend briefly
      match.endsAt = t + 60000;
      emit({ t: 'notice', msg: 'SUDDEN DEATH — NEXT ELIMINATION WINS' });
    } else endMatch();
  }
  if (match.phase === 'ended' && t >= match.resetAt) resetMatch();

  // bots respawn
  for (const b of bots.values()) {
    if (!b.alive && t >= b.respawnAt) {
      respawnEntity(b, pickSpawn(b.team));
    }
  }
  // regen + sim
  for (const e of entities.values()) {
    if (!e.alive) continue;
    if (!e.bot) {
      // human regeneration
      if (e.hp > 0 && e.hp < PLAYER.maxHp && t - e.lastDamagedAt > PLAYER.regenDelay * 1000) {
        e.hp = Math.min(PLAYER.maxHp, e.hp + PLAYER.regenRate * dt);
      }
      continue;
    }
    if (e.hp < PLAYER.maxHp && t - e.lastDamagedAt > PLAYER.regenDelay * 1000) {
      e.hp = Math.min(PLAYER.maxHp, e.hp + PLAYER.regenRate * dt);
    }
    updateBot(e, dt, t);
  }

  loopCount++;
  if (loopCount % SNAP_EVERY === 0) sendSnapshot(t);
  events = [];
}

function sendSnapshot(t) {
  const players = [];
  for (const e of entities.values()) players.push(publicEntity(e));
  const msg = {
    t: 'state', ts: t,
    players,
    sc: match.scores,
    m: { phase: match.phase, left: Math.max(0, match.endsAt - t), winner: match.winner, no: match.matchNo, target: MATCH.target },
  };
  broadcast(msg);
}

setInterval(tick, TICK);

// ------------------------------------------------------------------ websocket handling
wss.on('connection', (ws) => {
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.send(JSON.stringify({ t: 'hello', serverTime: now(), teams: TEAMS, online: humans.size, bots: bots.size }));
  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data.toString()); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;
    const e = humans.get(ws);
    if (msg.t === 'ping') { ws.send(JSON.stringify({ t: 'pong', c: msg.c, s: now() })); return; }
    if (msg.t === 'join') { handleJoin(ws, msg); return; }
    if (!e) return;
    e.lastSeen = now();
    switch (msg.t) {
      case 'move': handleMove(e, msg); break;
      case 'shoot': handleShoot(e, msg); break;
      case 'reload': handleReload(e, msg); break;
      case 'respawn': handleRespawn(e, msg); break;
      case 'chat': handleChat(e, msg); break;
      case 'switch': if (WEAPONS[msg.w]) e.weapon = msg.w; break;
      case 'leave': ws.close(); break;
    }
  });
  ws.on('close', () => {
    const e = humans.get(ws);
    if (!e) return;
    humans.delete(ws);
    entities.delete(e.id);
    broadcast({ t: 'leave', id: e.id, name: e.name });
  });
  ws.on('error', () => {});
});

function handleJoin(ws, msg) {
  if (humans.has(ws)) return;
  if (humans.size >= MATCH.maxPlayers) {
    ws.send(JSON.stringify({ t: 'error', msg: 'The server is full. Try again soon.' }));
    return;
  }
  const counts = teamCounts();
  let team = Number(msg.team);
  if (team !== 0 && team !== 1) {
    team = counts.humans[0] <= counts.humans[1] ? 0 : 1;
    if (counts.humans[0] === counts.humans[1]) team = Math.random() < 0.5 ? 0 : 1;
  } else {
    // keep teams loosely balanced when picking a side
    const other = 1 - team;
    if (counts.humans[team] - counts.humans[other] >= 2) team = other;
  }
  const id = `p${nextId++}`;
  const skin = SKIN_BY_ID[msg.skin] ? msg.skin : DEFAULT_SKIN;
  const e = {
    id, name: sanitizeName(msg.name), team, bot: false, skin, ws, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0,
    hp: 100, alive: false, respawnAt: 0, weapon: 'rifle', ammo: {}, kills: 0, deaths: 0, anim: 0,
    radius: PLAYER.radius, height: PLAYER.height, step: PLAYER.step, onGround: true, crouch: false,
    lastDamagedAt: 0, lastShot: 0, ping: 0, lastSeen: now(), moveAt: now(), spawnGroup: 0, joinedAt: now(), protectedUntil: 0,
  };
  const spawn = pickSpawn(team);
  respawnEntity(e, spawn);
  humans.set(ws, e);
  entities.set(id, e);

  ws.send(JSON.stringify({
    t: 'joined', id, name: e.name, team, skin: e.skin, x: e.x, y: e.y, z: e.z, yaw: e.yaw,
    spawn: spawn.index, spawnGroup: spawn.group, serverTime: now(),
    match: { phase: match.phase, left: Math.max(0, match.endsAt - now()), winner: match.winner, no: match.matchNo, target: MATCH.target, endsAt: match.endsAt },
    scores: match.scores,
    players: [...entities.values()].map(publicEntity),
    chat: chatLog.slice(-8),
  }));
  emit({ t: 'join', id, name: e.name, team });
}

function handleMove(e, msg) {
  const t = now();
  if (!e.alive) return;
  const nums = [msg.x, msg.y, msg.z, msg.yaw, msg.pitch];
  if (!nums.every((v) => typeof v === 'number' && Number.isFinite(v))) return;
  // light sanity checks (anti-teleport)
  const dt = Math.max(0.016, (t - e.moveAt) / 1000);
  const dx = msg.x - e.x, dz = msg.z - e.z;
  const dist = Math.hypot(dx, dz);
  const maxDist = dt * 12 + 2.5;
  if (dist > maxDist) {
    // ignore teleport
  } else {
    e.x = clamp(msg.x, -WORLD.playable, WORLD.playable);
    e.z = clamp(msg.z, -WORLD.playable, WORLD.playable);
    const g = groundAt(e.x, e.z);
    e.y = clamp(msg.y, g - 1.2, Math.max(g, -2.8) + 3.2);
  }
  e.yaw = wrapAngle(msg.yaw);
  e.pitch = clamp(msg.pitch, -1.45, 1.45);
  e.anim = clamp(Math.round(msg.anim || 0), 0, 4);
  e.crouch = e.anim === 3;
  if (msg.crouch) e.crouch = true;
  if (msg.w && WEAPONS[msg.w]) e.weapon = msg.w;
  e.moveAt = t;
}

function handleShoot(e, msg) {
  if (!e.alive) return;
  const w = WEAPONS[msg.w];
  if (!w || !Array.isArray(msg.d) || msg.d.length !== 3 || !msg.d.every(Number.isFinite)) return;
  if (!e.ammo[msg.w] && e.ammo[msg.w] !== 0) e.ammo[msg.w] = w.mag;
  if (e.ammo[msg.w] <= 0) return;
  // Start the shot at the camera position the client sees. Accept it only when it is
  // near the server position (covers the gap between the 15 Hz move updates).
  let ox = e.x, oz = e.z, oy = e.y + (e.crouch ? PLAYER.eyeCrouch : PLAYER.eye);
  if (Array.isArray(msg.o) && msg.o.length === 3 && msg.o.every(Number.isFinite)) {
    const [cx, cy, cz] = msg.o;
    if (Math.hypot(cx - e.x, cz - e.z) <= 1.25 && cy >= e.y + 0.3 && cy <= e.y + PLAYER.height + 0.8) {
      ox = cx; oy = cy; oz = cz;
    }
  }
  fireShot(e, [ox, oy, oz], msg.d, msg.w);
}

function handleReload(e, msg) {
  if (!e.alive) return;
  const w = WEAPONS[msg.w];
  if (w) e.ammo[msg.w] = w.mag;
}

function handleRespawn(e, msg) {
  if (e.alive) return;
  const t = now();
  if (t < e.respawnAt - 700) return; // still on the respawn timer
  let spawn;
  const group = Number(msg.spawn);
  if (Number.isInteger(group) && group >= 0 && group <= 2) spawn = pickSpawn(e.team, group);
  else spawn = pickSpawn(e.team);
  respawnEntity(e, spawn);
  emit({ t: 'respawn', id: e.id, x: e.x, y: e.y, z: e.z, yaw: e.yaw, spawnGroup: spawn.group, spawn: spawn.index });
}

const lastChatAt = new Map();
function handleChat(e, msg) {
  const text = String(msg.text || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 140);
  if (!text) return;
  const t = now();
  if (t - (lastChatAt.get(e.id) || 0) < 700) return;
  lastChatAt.set(e.id, t);
  const ev = { t: 'chat', id: e.id, name: e.name, team: e.team, text, ts: t };
  chatLog.push(ev);
  if (chatLog.length > 30) chatLog.shift();
  broadcast(ev);
}

// heartbeat to drop dead sockets
setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.alive === false) { ws.terminate(); continue; }
    ws.alive = false;
    try { ws.ping(); } catch { /* ignore */ }
  }
}, 30000);

// ------------------------------------------------------------------ boot
seedBots();
server.listen(PORT, '0.0.0.0', () => {
  console.log(`ASHFALL server running at http://localhost:${PORT} (${bots.size} bots, ${MATCH.maxPlayers} player slots)`);
});

export { server, entities, bots, humans, match };
