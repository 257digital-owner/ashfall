// ASHFALL — main client: renderer, input, player controller, netcode glue.
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/barlow-condensed/800.css';
import '@fontsource/rajdhani/500.css';
import '@fontsource/rajdhani/600.css';
import '@fontsource/rajdhani/700.css';
import './style.css';
import * as THREE from 'three';
import {
  TEAMS, PLAYER, MATCH, WEAPONS, WEAPON_ORDER, clamp, lerp, damp, wrapAngle, TAU,
} from '../shared/config.js';
import { WORLD, COLLIDERS, groundAt, raycastTerrain } from '../shared/world.js';
import { raycastWorld, raycastSoldier, stepBody } from '../shared/physics.js';
import { createWorld, QUALITY_PRESETS } from './world.js';
import { Avatar, ViewModel } from './entities.js';
import { Effects } from './effects.js';
import { GameAudio } from './audio.js';
import { Net } from './net.js';
import { UI } from './ui.js';
import { TouchControls, touchWanted } from './touch.js';
import { getSkin, DEFAULT_SKIN } from '../shared/skins.js';

const canvas = document.getElementById('game-canvas');
const V3 = THREE.Vector3;

let renderer, scene, camera, world, vmodel, fx, audio, net, ui;
let mode = 'menu';
let joined = false;
let selfId = null;
let team = 0;
let selfName = '';
let pendingJoin = null;
let previewAvatar = null;
let lobbyPad = null;
const LOBBY = { x: 83, z: 79, y: 15 }; // hilltop stage at Relay Ridge

const self = {
  x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, recoilPitch: 0, recoilYaw: 0,
  onGround: true, radius: PLAYER.radius, height: PLAYER.height, step: PLAYER.step,
  hp: 100, alive: false, weapon: 'rifle', lastWeapon: 'tempest', crouch: false, crouchT: 0,
  anim: 0, moving: false, sprinting: false,
};
const selfMeta = { kills: 0, deaths: 0, ping: 0 };
let killStreak = 0;
const killTimes = [];
const MULTI_LABELS = { 2: 'DOUBLE ELIMINATION', 3: 'TRIPLE ELIMINATION', 4: 'QUAD ELIMINATION' };
const STREAK_LABELS = { 3: 'KILLING SPREE', 5: 'RAMPAGE', 7: 'UNSTOPPABLE', 10: 'VALLEY LEGEND', 15: 'ASHFALL IMMORTAL' };
let selfShieldMs = 0, selfShieldAt = 0;
let ammo = { rifle: { mag: 30, reserve: 180 }, marksman: { mag: 8, reserve: 48 }, tempest: { mag: 36, reserve: 216 } };
const reload = { active: false, start: 0, dur: 2, endAt: 0 };
let fireBloom = 0;
let nextShotAt = 0;
let semiLatch = true;
let fireTapAt = 0; // time of a press not yet used; keeps quick clicks from falling between frames
const FIRE_TAP_BUFFER_MS = 170;
let stepAccum = 0;
let bobT = 0;
let lastMoveSend = 0;
let lastEmptySound = 0;
let muzzleLight = null;

const players = new Map(); // id -> Avatar
const roster = new Map();  // id -> {id,name,team,bot,kills,deaths,ping,alive,miss}
let onlineCount = 0;
const scores = [0, 0];
const matchInfo = { phase: 'live', target: MATCH.target, endsAtPerf: 0, winner: null, no: 1 };
let matchEndAtPerf = 0;

let locked = false;
let paused = false;
let dead = false;
let respawning = false;
let respawnGroup = 0;
let respawnAtPerf = 0;
let deathCamT = 0;
let deathYaw = 0;
let chatOpen = false;
let scoreboardVisible = false;
let rotateDismissed = false;
const keys = new Set();
const mouse = { left: false, right: false };
let jumpQueued = false;
let time = 0;
let lastFrame = performance.now();
let mapAcc = 0, sbAcc = 0, statusAt = 0;
let settings = { sens: 1, fov: 78, vol: 70, quality: 'high', skin: DEFAULT_SKIN };
const chosenSkin = () => getSkin(settings.skin).id;
const QUALITY_STEPS = ['high', 'balanced', 'performance'];
const QUALITY_MIN_FPS = 40;
const QUALITY_WINDOW = 2.5; // seconds of frames per check
const QUALITY_GRACE = 3000; // ms to wait after the page loads or the quality changes
let qAcc = 0, qFrames = 0, qGraceUntil = 0;
let pingTimer = null;
let lastPingSent = 0;
let softwareGPU = false;
// Interruptions: a hidden page pauses the match, and a dropped link is restored on return.
let hiddenPause = false;      // paused because the page was hidden; kept until the player resumes
let autoReconnecting = false; // an automatic reconnect is running
let autoReconnectTries = 0;
let autoReconnectTimer = null;
let rejoinPending = false;    // a join request was sent and awaits 'joined'
const RECONNECT_RETRY_MS = [1500, 3500]; // waits before the 2nd and 3rd automatic attempt
let touch = null;
let touchMove = { f: 0, s: 0, sprint: false };
let touchCrouch = false;
let touchFire = false;

const tmpV1 = new V3(), tmpV2 = new V3(), tmpV3 = new V3(), tmpV4 = new V3();

// ------------------------------------------------------------------ init
async function boot() {
  try {
    await Promise.all([document.fonts.ready, new Promise((r) => setTimeout(r, 420))]);
  } catch { /* ignore */ }

  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false });
  } catch (err) {
    const sub = document.querySelector('.load-sub'); if (sub) sub.textContent = 'WEBGL IS NOT AVAILABLE IN THIS BROWSER';
    console.error(err); return;
  }
  renderer.debug.onShaderError = (gl, program, vs, fs) => {
    console.error('SHADER_ERROR', gl.getProgramInfoLog(program), '|| VS:', gl.getShaderInfoLog(vs), '|| FS:', gl.getShaderInfoLog(fs));
  };
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, QUALITY_PRESETS.high.pixelRatio));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.14;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(78, window.innerWidth / window.innerHeight, 0.06, 1000);
  camera.rotation.order = 'YXZ';
  scene.add(camera);

  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
    softwareGPU = /swiftshader|llvmpipe|software|swangle|basic render/i.test(gpu);
  } catch { /* ignore */ }
  const defaultQuality = softwareGPU ? 'performance' : touchWanted() ? 'balanced' : 'high';

  ui = new UI({
    onDeploy: handleDeploy,
    onResume: handleResume,
    onLeave: () => { try { net?.close(); } catch { /* ignore */ } location.reload(); },
    onSetting: (s) => { settings = s; audio?.setVolume((s.vol / 100) * 0.9 + 0.05); },
    onQuality: (q) => setQuality(q),
    onDeploySpawn: handleDeploySpawn,
    onChat: (text) => { if (joined) net?.send({ t: 'chat', text }); },
    onChatOpen: (open) => {
      chatOpen = open;
      clearInputs();
      scoreboardVisible = false;
      ui.setScoreboard(false);
      touch?.setScores(false);
      updateRotate();
    },
    onReconnect: handleReconnect,
    onReturnMenu: () => location.reload(),
    onSkin: applySkin,
    onUiSound: (k) => audio?.playUi(k),
  }, defaultQuality);
  settings = ui.getSettings();
  if (!QUALITY_STEPS.includes(settings.quality)) settings.quality = defaultQuality;

  world = createWorld(scene, renderer, camera);
  vmodel = new ViewModel(camera);
  vmodel.setSkin(chosenSkin());
  vmodel.root.visible = false;
  buildLobby();
  fx = new Effects(scene);
  audio = new GameAudio();
  audio.setVolume((settings.vol / 100) * 0.9 + 0.05);
  setQuality(settings.quality);
  muzzleLight = new THREE.PointLight(0xffb266, 0, 10, 2);
  muzzleLight.position.set(0.2, -0.1, -0.9);
  camera.add(muzzleLight);

  touch = new TouchControls({
    onLook: (dx, dy) => {
      if (mode !== 'match' || paused || dead || chatOpen) return;
      const w = WEAPONS[self.weapon];
      const adsMul = mouse.right ? (w.scope ? 0.3 : 0.72) : 1;
      const sens = 0.0042 * settings.touchSens * adsMul;
      self.yaw = wrapAngle(self.yaw - dx * sens);
      self.pitch = clamp(self.pitch - dy * sens, -1.48, 1.48);
      vmodel.addLook(dx, dy);
    },
    onFire: (on) => { mouse.left = on; touchFire = on; if (on) fireTapAt = performance.now(); },
    onAim: (on) => { mouse.right = on; },
    onMove: (m) => { touchMove = m; },
    onCrouch: (on) => { touchCrouch = on; },
    onJump: () => { if (mode === 'match' && joined && !paused && !dead && !chatOpen) jumpQueued = true; },
    onReload: () => { if (mode === 'match' && joined && !paused && !dead) startReload(); },
    onWeapon: (id) => { if (mode === 'match' && joined && !paused && !dead && !chatOpen) switchWeapon(id); },
    onScores: () => {
      if (mode !== 'match' || !joined || dead || paused || chatOpen) return false;
      scoreboardVisible = !scoreboardVisible;
      ui.setScoreboard(scoreboardVisible, scoreboardData());
      updateRotate();
      return scoreboardVisible;
    },
    onChat: () => { if (mode === 'match' && joined && !paused && !dead) ui.openChat(); },
    onPause: () => { setPaused(true); },
    onClearInput: () => { keys.clear(); jumpQueued = false; },
  });

  window.addEventListener('resize', onResize);
  document.getElementById('rotate-continue').addEventListener('click', () => { rotateDismissed = true; updateRotate(); });
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('pageshow', (e) => { if (e.persisted) onVisibilityChange(); });
  bindInput();
  updateCinematic(0);
  ui.showMenu();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => { /* install support is optional */ });
  fetchStatus();
  setInterval(fetchStatus, 12000);
  requestAnimationFrame(loop);
}

function setQuality(q, persist = false) {
  if (!QUALITY_STEPS.includes(q)) return;
  settings.quality = q;
  applyQuality(q);
  if (persist) ui.setQuality(q);
  qAcc = 0; qFrames = 0; qGraceUntil = performance.now() + QUALITY_GRACE;
}

// Step quality down when the average frame rate stays under the target.
function autoQuality(now, raw) {
  if (settings.quality === 'performance' || now < qGraceUntil) return;
  if (document.hidden || raw > 1.5) { qAcc = 0; qFrames = 0; return; }
  qAcc += raw; qFrames++;
  if (qAcc < QUALITY_WINDOW) return;
  const fps = qFrames / qAcc;
  qAcc = 0; qFrames = 0;
  if (fps >= QUALITY_MIN_FPS) return;
  const next = QUALITY_STEPS[QUALITY_STEPS.indexOf(settings.quality) + 1];
  if (!next) return;
  setQuality(next, true);
  ui.toast(`LOW FRAME RATE · GRAPHICS SET TO ${next === 'performance' ? 'SPEED' : 'BALANCED'}`, 2600);
}

function applyQuality(q) {
  const p = QUALITY_PRESETS[q];
  const ratio = softwareGPU && q === 'performance' ? 0.78 : p.pixelRatio;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, ratio));
  renderer.shadowMap.enabled = p.shadow > 0;
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  world.applyQuality(q);
}

function onResize() {
  if (!renderer) return;
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  world.resize(window.innerWidth, window.innerHeight);
  updateRotate();
}

async function fetchStatus() {
  try {
    const r = await fetch('/api/status');
    if (!r.ok) return;
    const j = await r.json();
    ui.setOnline(j.total ?? ((j.online || 0) + (j.bots || 0)));
  } catch { /* ignore */ }
}

// ------------------------------------------------------------------ networking
function attachNet() {
  net = new Net({
    joined: onJoined,
    state: onState,
    shot: onShot,
    death: onDeath,
    respawn: onRespawn,
    matchEnd: onMatchEnd,
    matchStart: onMatchStart,
    chat: onChat,
    join: (m) => { if (joined && m.id !== selfId) ui.addSystemChat(`${m.name} joined the operation`); },
    leave: (m) => {
      const a = players.get(m.id);
      if (a) { a.dispose(); players.delete(m.id); }
      roster.delete(m.id);
      if (joined) ui.addSystemChat(`${m.name} left the operation`);
    },
    notice: (m) => ui.toast(m.msg),
    error: (m) => {
      ui.setMenuBusy(false);
      if (mode === 'menu') { ui.setMenuError(m.msg || 'Server error'); return; }
      ui.toast(m.msg || 'Server error');
      if (rejoinPending) { stopAutoReconnect(); ui.showConnection(); updateRotate(); }
    },
    pong: (m) => {
      selfMeta.ping = Math.max(0, Math.round(performance.now() - m.c));
      lastPingSent = 0;
    },
    close: onConnectionLost,
  });
}

function startPing() {
  clearInterval(pingTimer);
  pingTimer = setInterval(() => {
    if (net?.connected) { lastPingSent = performance.now(); net.send({ t: 'ping', c: lastPingSent }); }
  }, 2000);
}

async function handleDeploy(name, teamPref) {
  audio.init();
  audio.playUi('deploy');
  pendingJoin = { name, team: teamPref === 'auto' ? 'auto' : Number(teamPref), skin: chosenSkin() };
  requestLock();
  try {
    if (!net || !net.connected) { attachNet(); await net.connect(); startPing(); }
    net.send({ t: 'join', ...pendingJoin });
  } catch (err) {
    ui.setMenuError(err?.message || 'Could not reach the game server. Try again.');
    document.exitPointerLock?.();
  }
}

async function handleReconnect() {
  audio.init();
  ui.hideConnection();
  stopAutoReconnect();
  hiddenPause = false;
  try {
    if (!net || !net.connected) { attachNet(); await net.connect(); startPing(); }
    rejoinPending = true;
    net.send({ t: 'join', ...(pendingJoin || { name: selfName || ui.randomName(), team: 'auto' }) });
  } catch {
    rejoinPending = false;
    ui.showConnection();
    updateRotate();
  }
}

function onConnectionLost() {
  clearInterval(pingTimer);
  rejoinPending = false;
  if (mode === 'match' || joined) {
    clearInputs();
    try { document.exitPointerLock?.(); } catch { /* ignore */ }
    // A drop during an automatic reconnect only means another attempt.
    if (autoReconnecting) { onAutoReconnectFail(); return; }
    // A drop right after returning from a hidden page belongs to the same interruption.
    if (hiddenPause && !document.hidden) { startAutoReconnect(); return; }
    ui.showConnection();
    updateRotate();
  } else if (mode === 'menu') {
    ui.setMenuError('Connection lost. Deploy again to reconnect.');
  }
}

// Phone interruptions: hide the page -> pause. Return -> pause screen stays up and a dropped
// link is restored automatically, then held on the pause screen until the player resumes.
function onVisibilityChange() {
  qAcc = 0; qFrames = 0; qGraceUntil = performance.now() + QUALITY_GRACE;
  if (document.hidden) {
    // Stop an automatic reconnect while away; the return below starts a fresh one.
    if (mode === 'match' && joined) {
      if (autoReconnecting) { stopAutoReconnect(); try { net?.close(); } catch { /* ignore */ } }
      if (!dead && matchInfo.phase !== 'ended') { hiddenPause = true; setPaused(true); }
    }
    return;
  }
  if (mode !== 'match' || !joined) return;
  // Back from a hidden page: show the pause screen, then restore the link if it dropped.
  if (!dead && matchInfo.phase !== 'ended') { hiddenPause = true; setPaused(true); }
  if (!net?.connected) startAutoReconnect();
}

function startAutoReconnect() {
  if (autoReconnecting || document.hidden || mode !== 'match' || !joined || net?.connected) return;
  autoReconnecting = true;
  autoReconnectTries = 0;
  hiddenPause = true;
  if (!dead && matchInfo.phase !== 'ended') {
    // Keep the pause screen up while the link comes back.
    setPaused(true);
    ui.hideConnection();
    ui.toast('LINK LOST · RECONNECTING', 2600);
  }
  attemptAutoReconnect();
}

async function attemptAutoReconnect() {
  autoReconnectTimer = null;
  if (!autoReconnecting) return;
  if (document.hidden || mode !== 'match' || !joined) { stopAutoReconnect(); return; }
  autoReconnectTries++;
  audio.init();
  attachNet();
  const current = net;
  try {
    await current.connect();
    if (current !== net || !autoReconnecting) return;
    startPing();
    rejoinPending = true;
    current.send({ t: 'join', ...(pendingJoin || { name: selfName || ui.randomName(), team: 'auto' }) });
  } catch {
    if (current === net) onAutoReconnectFail();
  }
}

function onAutoReconnectFail() {
  rejoinPending = false;
  if (!autoReconnecting) return;
  if (document.hidden) { stopAutoReconnect(); return; }
  const wait = RECONNECT_RETRY_MS[autoReconnectTries - 1];
  if (wait) { autoReconnectTimer = setTimeout(attemptAutoReconnect, wait); return; }
  stopAutoReconnect();
  ui.showConnection();
  updateRotate();
}

function stopAutoReconnect() {
  clearTimeout(autoReconnectTimer); autoReconnectTimer = null;
  autoReconnecting = false;
  autoReconnectTries = 0;
  rejoinPending = false;
}

function resetLocalPlayer(spawn, keepWeapon = false) {
  self.x = spawn.x; self.y = spawn.y; self.z = spawn.z; self.vx = self.vy = self.vz = 0;
  self.yaw = spawn.yaw ?? 0; self.pitch = 0; self.recoilPitch = self.recoilYaw = 0;
  self.onGround = true; self.height = PLAYER.height; self.hp = PLAYER.maxHp; self.alive = true;
  self.crouch = false; self.crouchT = 0; self.anim = 0; self.moving = false; self.sprinting = false;
  if (!keepWeapon) { self.weapon = 'rifle'; self.lastWeapon = 'tempest'; }
  ammo = {};
  for (const id of WEAPON_ORDER) ammo[id] = { mag: WEAPONS[id].mag, reserve: WEAPONS[id].reserve };
  reload.active = false; fireBloom = 0; nextShotAt = 0; semiLatch = true; fireTapAt = 0; stepAccum = 0; jumpQueued = false;
}

function onJoined(msg) {
  joined = true; mode = 'match';
  const holdPause = hiddenPause || document.hidden;
  stopAutoReconnect();
  selfId = msg.id; team = msg.team; selfName = msg.name; pendingJoin = { name: msg.name, team, skin: msg.skin || chosenSkin() };
  if (previewAvatar) previewAvatar.group.visible = false;
  if (lobbyPad) lobbyPad.visible = false;
  resetLocalPlayer({ x: msg.x, y: msg.y, z: msg.z, yaw: msg.yaw }, false);
  selfShieldMs = 0; selfShieldAt = performance.now(); killStreak = 0; killTimes.length = 0;
  respawnGroup = msg.spawnGroup ?? 0;
  vmodel.setWeapon('rifle', true); vmodel.root.visible = true;
  touch?.setWeapon('rifle'); touch?.setScores(false);
  for (const s of vmodel.shells) s.mesh.visible = false;
  players.forEach((a) => a.dispose()); players.clear(); roster.clear();
  for (const p of msg.players) {
    updateRoster(p);
    if (p.id !== selfId) createAvatar(p);
    else { selfShieldMs = p.sh || 0; selfShieldAt = performance.now(); }
  }
  onlineCount = msg.players.length;
  scores[0] = msg.scores?.[0] ?? 0; scores[1] = msg.scores?.[1] ?? 0;
  applyMatch(msg.match);
  dead = false; paused = false; respawning = false; chatOpen = false; scoreboardVisible = false; rotateDismissed = false;
  clearInputs();
  ui.closeChat(); ui.hideConnection(); ui.hidePause(); ui.hideDeath(); ui.hideMatchEnd(); ui.setScoreboard(false);
  ui.setScope(false, '');
  ui.resetDamageFx(); ui.clearFeeds(); ui.clearCombatCallouts(); ui.setMenuBusy(false); ui.hideMenu();
  ui.addSystemChat(`Welcome to the frontier, ${msg.name}.`);
  ui.lastZoneId = '__none__';
  if (Array.isArray(msg.chat)) for (const c of msg.chat) ui.addChat(c, selfId);
  camera.fov = settings.fov; camera.updateProjectionMatrix();
  camera.position.set(self.x, self.y + PLAYER.eye, self.z);
  lastFrame = performance.now();
  let welcome = locked ? 'LIVE · GOOD HUNTING, OPERATOR' : 'CLICK THE VIEW TO CAPTURE YOUR MOUSE';
  if (touch?.active) welcome = window.innerHeight > window.innerWidth ? 'LIVE · ROTATE YOUR PHONE FOR A WIDER VIEW' : 'LIVE · GOOD HUNTING, OPERATOR';
  ui.toast(welcome, 3200);
  audio.init(); audio.playSpawn();
  if (holdPause && !dead && matchInfo.phase !== 'ended') {
    // Rejoin after an interruption lands on the pause screen so the player can resume when ready.
    hiddenPause = true;
    setPaused(true);
    ui.toast('RECONNECTED · PAUSED', 2800);
  } else {
    hiddenPause = false;
  }
  updateRotate();
}

function applyMatch(m) {
  if (!m) return;
  matchInfo.phase = m.phase || 'live';
  matchInfo.target = m.target || MATCH.target;
  matchInfo.winner = m.winner ?? null;
  matchInfo.no = m.no || 1;
  const left = m.left ?? (m.endsAt ? m.endsAt - Date.now() : MATCH.duration * 1000);
  matchInfo.endsAtPerf = performance.now() + Math.max(0, left);
}

function updateRoster(p) {
  let r = roster.get(p.id);
  if (!r) { r = { id: p.id, name: p.name, team: p.team, bot: !!p.bot }; roster.set(p.id, r); }
  r.name = p.name; r.team = p.team; r.bot = !!p.bot;
  r.kills = p.k; r.deaths = p.d; r.ping = p.ping || 0; r.alive = !!p.alive; r.miss = 0;
  return r;
}

function createAvatar(p) {
  const a = new Avatar(scene, p);
  players.set(p.id, a);
  return a;
}

function onState(msg) {
  if (!joined) return;
  onlineCount = msg.players.length;
  for (const r of roster.values()) r.miss = (r.miss || 0) + 1;
  for (const p of msg.players) {
    updateRoster(p);
    if (p.id === selfId) {
      selfMeta.kills = p.k; selfMeta.deaths = p.d;
      selfShieldMs = p.sh || 0; selfShieldAt = performance.now();
      if (self.alive && p.alive) self.hp = p.hp;
      continue;
    }
    let a = players.get(p.id);
    if (!a) a = createAvatar(p);
    a.applyState(p);
  }
  for (const [id, r] of [...roster.entries()]) {
    if (r.miss >= 3 && id !== selfId) {
      const a = players.get(id); if (a) { a.dispose(); players.delete(id); }
      roster.delete(id);
      ui.addSystemChat(`${r.name} left the operation`);
    }
  }
  scores[0] = msg.sc[0]; scores[1] = msg.sc[1];
  applyMatch(msg.m);
}

function onShot(ev) {
  if (!joined) return;
  const w = WEAPONS[ev.w];
  if (!w) return;
  if (ev.id === selfId) {
    // server-confirmed hit feedback for our own shots
    if (ev.hit) {
      if (ev.hit.protected) {
        // Our round hit a spawn shield: it deals no damage, but the hit still shows.
        ui.hitmarker('shield');
        ui.damageNumber(0, false, false, true);
        audio.playShieldHit();
        haptic(10);
      } else {
        const kind = ev.hit.killed ? 'kill' : ev.hit.head ? 'head' : 'body';
        ui.hitmarker(kind);
        ui.damageNumber(ev.hit.dmg, !!ev.hit.head, !!ev.hit.killed);
        audio.playHit(!!ev.hit.head);
        haptic(kind === 'kill' ? [15, 30, 55] : kind === 'head' ? 24 : 15);
      }
    }
    return;
  }
  const a = players.get(ev.id);
  const origin = tmpV1.set(ev.o[0], ev.o[1], ev.o[2]);
  const dist = camera.position.distanceTo(origin);
  // stereo pan from camera right vector
  const right = tmpV2.set(1, 0, 0).applyQuaternion(camera.quaternion);
  const toX = origin.x - camera.position.x, toZ = origin.z - camera.position.z;
  const dl = Math.hypot(toX, toZ) || 1;
  const pan = clamp((right.x * toX + right.z * toZ) / dl, -1, 1) * 0.8;
  audio.playShot(ev.w, { own: false, dist, pan });
  if (a) a.flash();
  // tracer start: from the muzzle if we know the shooter avatar
  const end = tmpV4.set(ev.e[0], ev.e[1], ev.e[2]);
  if (a) {
    const f = [-Math.sin(a.yaw) * Math.cos(a.pitch), Math.sin(a.pitch), -Math.cos(a.yaw) * Math.cos(a.pitch)];
    const r = [Math.cos(a.yaw), 0, -Math.sin(a.yaw)];
    const start = tmpV3.set(a.x + f[0] * 0.85 + r[0] * 0.2, a.y + 1.3 + f[1] * 0.85, a.z + f[2] * 0.85 + r[2] * 0.2);
    fx.tracer(start, end, w.tracer, ev.bot ? 0.017 : 0.018);
  } else {
    fx.tracer(tmpV3.copy(origin).addScaledVector(tmpV2.set(ev.d[0], ev.d[1], ev.d[2]), 1.2), end, w.tracer, 0.018);
  }
  if (ev.wh) {
    fx.impact(tmpV3.set(ev.wh.p[0], ev.wh.p[1], ev.wh.p[2]), tmpV2.set(ev.wh.n[0], ev.wh.n[1], ev.wh.n[2]), {});
  } else if (ev.hit) {
    const d = tmpV3.set(ev.d[0], ev.d[1], ev.d[2]);
    fx.impact(tmpV3.copy(end), tmpV2.copy(d).negate(), { spark: true, dust: false, scale: 0.75 });
  }
  if (ev.hit && ev.hit.id === selfId && self.alive && !ev.hit.protected) {
    self.hp = ev.hit.hp;
    audio.playHurt();
    const bx = ev.o[0] - self.x, bz = ev.o[2] - self.z;
    const bearing = Math.atan2(bx, -bz);
    const rel = wrapAngle(bearing - (-self.yaw));
    ui.damageFrom(rel);
  }
}

function onDeath(ev) {
  if (ev.sc) { scores[0] = ev.sc[0]; scores[1] = ev.sc[1]; }
  const kr = ev.k ? roster.get(ev.k) : null; const vr = roster.get(ev.v);
  if (kr) kr.kills = (kr.kills || 0) + 1;
  if (vr) { vr.deaths = (vr.deaths || 0) + 1; vr.alive = false; }
  ui.addKill(ev, selfId);
  if (ev.k === selfId && ev.v !== selfId) {
    ui.killBanner(ev.vn, WEAPONS[ev.w]?.short, ev.hs);
    audio.playKill(!!ev.hs);
    // multi-kill window (4.5 s) and streaks without dying
    const nowPerf = performance.now();
    killStreak++;
    killTimes.push(nowPerf);
    while (killTimes.length && nowPerf - killTimes[0] > 4500) killTimes.shift();
    const multi = killTimes.length;
    const multiLabel = multi >= 5 ? 'MASSACRE' : MULTI_LABELS[multi] || '';
    const streakLabel = STREAK_LABELS[killStreak] || '';
    if (streakLabel) {
      ui.streakBanner(streakLabel, multiLabel ? `${multiLabel} · ${killStreak} KILL STREAK` : `${killStreak} KILL STREAK`, 3);
      audio.playStreak(3);
    } else if (multiLabel) {
      ui.streakBanner(multiLabel, 'MULTI-KILL', 2);
      audio.playStreak(2);
    }
  } else if (ev.v === selfId) {
    killStreak = 0;
    killTimes.length = 0;
  }
  if (ev.v === selfId) onLocalDeath(ev);
  const va = players.get(ev.v);
  if (va) { va.alive = false; va.hp = 0; }
}

function onLocalDeath(ev) {
  if (!self.alive) return;
  self.alive = false; self.hp = 0; dead = true; respawning = false;
  selfShieldMs = 0; killStreak = 0; killTimes.length = 0;
  clearInputs();
  ui.clearCombatCallouts();
  touch?.setScores(false);
  reload.active = false;
  deathCamT = 0; deathYaw = self.yaw;
  respawnAtPerf = performance.now() + PLAYER.respawnDelay * 1000;
  if (chatOpen) ui.closeChat();
  hiddenPause = false;
  paused = false; ui.hidePause(); ui.setScope(false, '');
  vmodel.root.visible = false;
  ui.showDeath({ killerName: ev.kn, weaponName: WEAPONS[ev.w]?.name, headshot: !!ev.hs, team, preferredGroup: respawnGroup });
  updateRotate();
  try { document.exitPointerLock?.(); } catch { /* ignore */ }
}

function handleDeploySpawn(group) {
  if (!dead || !joined) return;
  if (respawning) return;
  respawning = true;
  respawnGroup = group;
  ui.setDeathBusy(true);
  net.send({ t: 'respawn', spawn: group });
  requestLock();
  setTimeout(() => {
    if (respawning) {
      respawning = false;
      ui.setDeathBusy(false);
      ui.updateDeathTimer(Math.max(0, respawnAtPerf - performance.now()));
    }
  }, 2200);
}

function onRespawn(ev) {
  if (ev.id !== selfId) return;
  const keepWeapon = true;
  // keep the current weapon, refill every magazine
  const w = self.weapon;
  resetLocalPlayer({ x: ev.x, y: ev.y, z: ev.z, yaw: ev.yaw }, keepWeapon);
  self.weapon = w;
  if (!ammo[self.weapon]) ammo[self.weapon] = { mag: WEAPONS[self.weapon].mag, reserve: WEAPONS[self.weapon].reserve };
  vmodel.setWeapon(self.weapon, true); vmodel.root.visible = true;
  touch?.setWeapon(self.weapon); touch?.setScores(false);
  respawnGroup = ev.spawnGroup ?? respawnGroup;
  dead = false; respawning = false; respawnAtPerf = 0; paused = false;
  selfShieldMs = PLAYER.spawnShield * 1000; selfShieldAt = performance.now();
  ui.setDeathBusy(false); ui.hideDeath(); ui.resetDamageFx(); if (matchInfo.phase !== 'ended') ui.hideMatchEnd(); ui.setScope(false, '');
  camera.position.set(self.x, self.y + PLAYER.eye, self.z);
  camera.fov = settings.fov; camera.updateProjectionMatrix();
  lastFrame = performance.now();
  audio.playSpawn();
  ui.toast(locked || touch?.active ? 'REDEPLOYED · SPAWN SHIELD ACTIVE' : 'REDEPLOYED · CLICK THE VIEW TO CAPTURE YOUR MOUSE', 2200);
  updateRotate();
}

function onMatchEnd(ev) {
  matchInfo.phase = 'ended'; matchInfo.winner = ev.winner;
  scores[0] = ev.sc[0]; scores[1] = ev.sc[1];
  matchEndAtPerf = performance.now();
  const win = ev.winner === team;
  const draw = ev.winner === null;
  const title = draw ? 'DRAW' : win ? 'VICTORY' : 'DEFEAT';
  const cls = draw ? 'draw' : win ? 'win' : 'lose';
  let sub;
  if (draw) sub = 'Both factions stand at a stalemate. The valley waits.';
  else if (win) sub = `${TEAMS[ev.winner].name} holds the valley. Outstanding work, operator.`;
  else sub = `${TEAMS[ev.winner].name} takes the valley this time. Regroup and hit them back.`;
  ui.showMatchEnd({ title, cls, van: ev.sc[0], emb: ev.sc[1], sub });
  ui.hideDeath();
  if (chatOpen) ui.closeChat();
  audio.playMatch(win);
  updateRotate();
}

function onMatchStart(ev) {
  matchInfo.phase = 'live'; matchInfo.winner = null; matchInfo.no = ev.no;
  scores[0] = 0; scores[1] = 0;
  killStreak = 0; killTimes.length = 0;
  matchInfo.endsAtPerf = performance.now() + MATCH.duration * 1000;
  ui.hideMatchEnd();
  ui.hideDeath();
  if (ev.no > 1) {
    ui.addSystemChat(`Operation ${ev.no} has begun. First to ${MATCH.target} eliminations.`);
    ui.toast(`OPERATION ${ev.no} · FIRST TO ${MATCH.target}`, 2600);
    audio.playUi('deploy');
  }
  rotateDismissed = false;
  updateRotate();
}

function onChat(ev) {
  if (!joined) return;
  ui.addChat(ev, selfId);
}

// ------------------------------------------------------------------ input
function clearInputs() {
  keys.clear(); mouse.left = false; mouse.right = false; fireTapAt = 0; jumpQueued = false;
  touchMove = { f: 0, s: 0, sprint: false };
  touchCrouch = false; touchFire = false;
  touch?.reset();
}

function haptic(pattern) {
  if (!touch?.active || !settings.haptics) return;
  try { navigator.vibrate?.(pattern); } catch { /* ignore */ }
}

function requestLock() {
  if (touch?.active || !canvas.requestPointerLock) return;
  try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch { /* ignore */ }
}

function setPaused(v, alreadyUnlocked = false) {
  if (mode !== 'match' || !joined) return;
  if (v) {
    if (dead) return;
    if (!paused) {
      paused = true; clearInputs();
      if (chatOpen) ui.closeChat();
      touch?.setScores(false);
      ui.setScoreboard(false); scoreboardVisible = false;
      if (!alreadyUnlocked && document.pointerLockElement) { try { document.exitPointerLock?.(); } catch { /* ignore */ } }
    }
    ui.showPause();
  } else {
    paused = false; hiddenPause = false;
    ui.hidePause(); requestLock();
  }
  updateRotate();
}

function handleResume() {
  audio.init(); audio.playUi('click');
  paused = false; hiddenPause = false;
  ui.hidePause();
  requestLock();
  updateRotate();
}

// Portrait phones see a rotate prompt during live play. CONTINUE ANYWAY hides it for this run;
// it comes back after the phone is held in landscape or a new match starts.
function updateRotate() {
  const portrait = window.innerHeight > window.innerWidth;
  if (!portrait) rotateDismissed = false;
  const connectionOpen = !document.getElementById('connection').classList.contains('hidden');
  const show = !!(touch?.active && mode === 'match' && joined && portrait && !rotateDismissed && !paused && !dead && !chatOpen && !scoreboardVisible && matchInfo.phase !== 'ended' && !connectionOpen);
  const el = document.getElementById('rotate');
  const wasHidden = el.classList.contains('hidden');
  el.classList.toggle('hidden', !show);
  if (show && wasHidden) clearInputs();
}

function bindInput() {
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('mousedown', (e) => {
    if (mode !== 'match' || !joined) return;
    if (e.button !== 0 && e.button !== 2) return;
    if (chatOpen) return;
    if (!locked) {
      if (!dead && !paused) requestLock();
      return;
    }
    if (paused || dead) return;
    if (e.button === 0) { mouse.left = true; fireTapAt = performance.now(); } else { mouse.right = true; e.preventDefault(); }
  });
  window.addEventListener('mouseup', (e) => {
    if (e.button === 0) mouse.left = false;
    else if (e.button === 2) mouse.right = false;
  });
  document.addEventListener('mousemove', (e) => {
    if (!locked || mode !== 'match' || paused || dead || chatOpen) return;
    const dx = e.movementX || 0, dy = e.movementY || 0;
    if (Math.abs(dx) > 450 || Math.abs(dy) > 450) return;
    const w = WEAPONS[self.weapon];
    const adsMul = mouse.right ? (w.scope ? 0.28 : 0.72) : 1;
    const sens = 0.0021 * settings.sens * adsMul;
    self.yaw = wrapAngle(self.yaw - dx * sens);
    self.pitch = clamp(self.pitch - dy * sens, -1.48, 1.48);
    vmodel.addLook(dx, dy);
  });

  document.addEventListener('pointerlockchange', () => {
    const nowLocked = document.pointerLockElement === canvas;
    const was = locked;
    locked = nowLocked;
    if (locked) {
      if (paused) { paused = false; hiddenPause = false; ui.hidePause(); }
      return;
    }
    mouse.left = false; mouse.right = false;
    if (mode === 'match' && joined && !dead && !respawning && !paused && was) setPaused(true, true);
  });

  document.addEventListener('pointerlockerror', () => { /* fall back to click-to-lock */ });

  window.addEventListener('blur', () => { clearInputs(); });

  window.addEventListener('keydown', (e) => {
    if (mode !== 'match' || !joined) return;
    if (chatOpen) return;
    if (e.code === 'Tab') { e.preventDefault(); if (!scoreboardVisible) { scoreboardVisible = true; ui.setScoreboard(true, scoreboardData()); } return; }
    if (dead || paused) {
      if (e.code === 'Escape' && paused && !locked) setPaused(false);
      return;
    }
    if (e.code === 'Enter') { e.preventDefault(); ui.openChat(); return; }
    if (e.code === 'Escape') { if (!locked) setPaused(true); return; }
    const moveKeys = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'KeyC', 'Space'];
    if (moveKeys.includes(e.code)) {
      if (e.code === 'Space' && !e.repeat) jumpQueued = true;
      keys.add(e.code); e.preventDefault(); return;
    }
    if (e.repeat) return;
    if (e.code === 'KeyR') startReload();
    else if (e.code === 'Digit1') switchWeapon('rifle');
    else if (e.code === 'Digit2') switchWeapon('marksman');
    else if (e.code === 'Digit3') switchWeapon('tempest');
    else if (e.code === 'KeyQ') switchWeapon(self.lastWeapon);
  });
  window.addEventListener('keyup', (e) => {
    keys.delete(e.code);
    if (e.code === 'Tab' && mode === 'match') { e.preventDefault(); scoreboardVisible = false; ui.setScoreboard(false); }
  });
  window.addEventListener('wheel', (e) => {
    if (!locked || mode !== 'match' || paused || dead || chatOpen) return;
    const idx = WEAPON_ORDER.indexOf(self.weapon);
    const next = WEAPON_ORDER[(idx + (e.deltaY > 0 ? 1 : -1) + WEAPON_ORDER.length) % WEAPON_ORDER.length];
    switchWeapon(next);
  }, { passive: true });
}

function scoreboardData() {
  const rows = [...roster.values()].map((r) => (r.id === selfId ? { ...r, ping: Math.round(selfMeta.ping || 0) } : r));
  return { roster: rows, selfId, scores };
}

// ------------------------------------------------------------------ weapons
function switchWeapon(id, instant = false) {
  if (!WEAPONS[id]) return;
  if (id === self.weapon && !instant) return;
  if (reload.active) { reload.active = false; }
  if (!instant) { self.lastWeapon = self.weapon; audio.playUi('click'); }
  self.weapon = id;
  vmodel.setWeapon(id, instant);
  touch?.setWeapon(id);
  semiLatch = true; fireTapAt = 0;
  nextShotAt = performance.now() + (instant ? 0 : 260);
  fireBloom = 0;
  if (!instant) net?.send({ t: 'switch', w: id });
}

function startReload() {
  if (!self.alive || reload.active) return;
  const w = WEAPONS[self.weapon]; const a = ammo[self.weapon];
  if (a.mag >= w.mag) return;
  reload.active = true; reload.start = performance.now(); reload.dur = w.reload;
  reload.endAt = reload.start + w.reload * 1000;
  vmodel.startReload(w.reload);
  audio.playReload(self.weapon);
}

function finishReload() {
  const id = self.weapon; const w = WEAPONS[id]; const a = ammo[id];
  const need = w.mag - a.mag;
  if (a.reserve < need) a.reserve = w.reserve; // field resupply keeps the fight going
  const take = Math.min(need, a.reserve);
  a.mag += take; a.reserve -= take;
  reload.active = false;
  audio.playUi('click');
  net?.send({ t: 'reload', w: id });
}

function localRaycast(origin, dir, range) {
  const wh = raycastWorld(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, range, COLLIDERS);
  let bestT = wh ? wh.dist : range;
  let res = wh ? { t: wh.dist, point: new V3(wh.point[0], wh.point[1], wh.point[2]), normal: new V3(wh.normal[0], wh.normal[1], wh.normal[2]), opts: { dust: true }, avatar: false } : null;
  for (const a of players.values()) {
    if (!a.alive || a.team === team) continue;
    const h = raycastSoldier(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, a.x, a.y, a.z, bestT + 0.25);
    if (h && h.dist < bestT) {
      bestT = h.dist;
      res = { t: h.dist, point: origin.clone().addScaledVector(dir, h.dist), normal: dir.clone().negate(), opts: { dust: false, scale: 0.75, spark: true }, avatar: true };
    }
  }
  if (!res || !res.avatar) {
    const th = raycastTerrain(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, range);
    if (th && th.dist < bestT) {
      res = {
        t: th.dist, point: new V3(th.point[0], th.point[1], th.point[2]), normal: new V3(th.normal[0], th.normal[1], th.normal[2]),
        opts: { dust: true, scale: th.water ? 1.3 : 1, spark: !th.water }, avatar: false,
      };
    }
  }
  return res;
}

function tryFire(nowPerf, dt, adsActive, hSpeed) {
  const w = WEAPONS[self.weapon]; const a = ammo[self.weapon];
  // A quick click or tap can start and end between two frames, so it stays valid for a short time.
  const tapBuffered = fireTapAt > 0 && nowPerf - fireTapAt <= FIRE_TAP_BUFFER_MS;
  if (!tapBuffered) fireTapAt = 0;
  const held = mouse.left;
  if (reload.active) { if (!held) semiLatch = false; return; }
  if (!held && !tapBuffered) { semiLatch = false; fireBloom = damp(fireBloom, 0, 7, dt); return; }
  const pressed = held || tapBuffered;
  const trigger = w.type === 'auto' ? pressed : (pressed && !semiLatch);
  if (!trigger) { fireBloom = damp(fireBloom, 0, 7, dt); return; }
  if (nowPerf < nextShotAt) return;
  if (w.type !== 'auto') semiLatch = true;
  fireTapAt = 0;
  if (a.mag <= 0) {
    if (nowPerf - lastEmptySound > 350) { audio.playEmpty(); lastEmptySound = nowPerf; }
    startReload();
    return;
  }
  a.mag--;
  nextShotAt = nowPerf + 60000 / w.rpm;
  const moveFactor = clamp(hSpeed / PLAYER.sprint, 0, 1);
  let spread = adsActive ? w.adsSpread : w.hipSpread;
  spread += w.moveSpread * moveFactor * (self.crouch ? 0.55 : 1) * (adsActive ? 0.6 : 1);
  if (!self.onGround) spread += 0.024;
  spread += fireBloom;

  // camera recoil
  const rec = adsActive ? w.adsRecoil : w.recoil;
  self.pitch = clamp(self.pitch + rec * 0.3 * (0.85 + Math.random() * 0.3), -1.47, 1.47);
  self.recoilPitch += rec * 0.72;
  self.recoilYaw += (Math.random() - 0.5) * rec * 1.15;
  fireBloom = Math.min(0.045, fireBloom + (w.type === 'auto' ? 0.0026 : 0.016));

  vmodel.fire();
  audio.playShot(self.weapon, { own: true });
  if (touchFire) haptic(8);
  muzzleLight.intensity = 26;

  // ballistic direction from the rendered camera orientation (includes recoil)
  const fwd = tmpV1.set(0, 0, -1).applyQuaternion(camera.quaternion);
  const right = tmpV2.set(1, 0, 0).applyQuaternion(camera.quaternion);
  const up = tmpV3.set(0, 1, 0).applyQuaternion(camera.quaternion);
  const ang = Math.random() * TAU, rad = Math.sqrt(Math.random()) * spread;
  const dir = fwd.clone().addScaledVector(right, Math.cos(ang) * rad).addScaledVector(up, Math.sin(ang) * rad).normalize();
  const origin = camera.position.clone();

  const hit = localRaycast(origin, dir, w.range);
  const end = hit ? hit.point.clone() : origin.clone().addScaledVector(dir, Math.min(w.range, 180));
  const muzzle = vmodel.muzzleWorld(new V3());
  fx.tracer(muzzle, end, w.tracer, self.weapon === 'marksman' ? 0.025 : self.weapon === 'tempest' ? 0.014 : 0.018);
  if (hit) fx.impact(hit.point, hit.normal, hit.opts);
  net?.send({
    t: 'shoot', w: self.weapon, d: [+dir.x.toFixed(5), +dir.y.toFixed(5), +dir.z.toFixed(5)],
    o: [+origin.x.toFixed(2), +origin.y.toFixed(2), +origin.z.toFixed(2)],
  });
  // The server drops our own spawn shield when this shot fires, so the HUD drops it now too.
  selfShieldMs = 0;
}

// ------------------------------------------------------------------ per-frame match update
function updatePlayer(dt, nowPerf) {
  const w = WEAPONS[self.weapon]; const a = ammo[self.weapon];
  const f = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0) + touchMove.f;
  const s = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0) + touchMove.s;
  const wantAds = mouse.right && !reload.active;
  const crouch = keys.has('ControlLeft') || keys.has('ControlRight') || keys.has('KeyC') || touchCrouch;
  const sprint = ((keys.has('ShiftLeft') && f > 0) || (touchMove.sprint && f > 0.5)) && !wantAds && !crouch && self.onGround;
  const ads = wantAds;
  const speed = crouch ? PLAYER.crouch : ads ? PLAYER.ads : sprint ? PLAYER.sprint : PLAYER.walk;

  const sy = Math.sin(self.yaw), cy = Math.cos(self.yaw);
  let wx = -sy * f + cy * s, wz = -cy * f - sy * s;
  const wl = Math.hypot(wx, wz);
  if (wl > 1) { wx /= wl; wz /= wl; }
  const acc = self.onGround ? 13 : 3.2;
  self.vx = damp(self.vx, wx * speed, acc, dt);
  self.vz = damp(self.vz, wz * speed, acc, dt);

  if (jumpQueued) {
    if (self.onGround && !crouch) { self.vy = PLAYER.jump; self.onGround = false; audio.playJump(); }
    jumpQueued = false;
  }
  self.height = crouch ? PLAYER.crouchHeight : PLAYER.height;
  self.radius = PLAYER.radius; self.step = PLAYER.step;
  const vyBefore = self.vy, wasGround = self.onGround;
  stepBody(self, dt, COLLIDERS, groundAt);
  self.x = clamp(self.x, -WORLD.playable, WORLD.playable);
  self.z = clamp(self.z, -WORLD.playable, WORLD.playable);
  if (!wasGround && self.onGround && vyBefore < -4.5) audio.playLand();

  self.crouch = crouch;
  self.crouchT = damp(self.crouchT, crouch ? 1 : 0, 12, dt);
  const hSpeed = Math.hypot(self.vx, self.vz);
  self.moving = hSpeed > 0.6;
  self.sprinting = sprint && hSpeed > 4;
  self.anim = !self.onGround ? 4 : crouch ? 3 : self.sprinting ? 2 : self.moving ? 1 : 0;

  // footsteps
  if (self.onGround && hSpeed > 1.4) {
    stepAccum += dt * (hSpeed / 5.2);
    if (stepAccum > (self.sprinting ? 0.3 : 0.43)) { stepAccum = 0; audio.playStep(self.sprinting); }
  } else stepAccum = 0;

  // reload tick
  if (reload.active && nowPerf >= reload.endAt) finishReload();
  const reloading = reload.active;
  const adsActive = ads && !reloading;

  // viewmodel pose
  vmodel.update(dt, { ads: adsActive, moveSpeed: hSpeed, grounded: self.onGround, sprinting: self.sprinting, crouch, time });
  vmodel.root.visible = true;

  // camera placement + feel: set before firing so each shot uses this frame's aim and eye position
  const sp = clamp(hSpeed / PLAYER.sprint, 0, 1);
  if (self.onGround && hSpeed > 0.5) bobT += dt * (6.4 + hSpeed * 0.9);
  const adsMul = 1 - vmodel.adsT * 0.82;
  const bobY = self.onGround ? Math.sin(bobT * 2) * 0.022 * sp * adsMul : 0;
  const bobX = self.onGround ? Math.cos(bobT) * 0.017 * sp * adsMul : 0;
  self.recoilPitch = damp(self.recoilPitch, 0, 9, dt);
  self.recoilYaw = damp(self.recoilYaw, 0, 9, dt);
  const eye = lerp(PLAYER.eye, PLAYER.eyeCrouch, self.crouchT);
  camera.position.set(self.x + cy * bobX, self.y + eye + bobY, self.z - sy * bobX);
  const strafeLean = -s * 0.012 * (self.sprinting ? 2.2 : 1);
  camera.rotation.set(self.pitch + self.recoilPitch, self.yaw + self.recoilYaw, damp(camera.rotation.z, strafeLean, 8, dt));

  // firing (uses the camera transform that is on screen this frame)
  if (self.alive) tryFire(nowPerf, dt, adsActive, hSpeed);

  // show this shot's recoil kick on the rendered camera at once
  camera.rotation.x = self.pitch + self.recoilPitch;
  camera.rotation.y = self.yaw + self.recoilYaw;

  // FOV
  let targetFov = settings.fov;
  if (adsActive) targetFov = w.adsFov;
  else if (self.sprinting) targetFov = settings.fov + 4;
  if (Math.abs(camera.fov - targetFov) > 0.01) {
    camera.fov = damp(camera.fov, targetFov, 13, dt);
    camera.updateProjectionMatrix();
  }

  // muzzle light decay
  muzzleLight.intensity = damp(muzzleLight.intensity, 0, 26, dt);

  // network move update (15 Hz)
  if (nowPerf - lastMoveSend > 66) {
    lastMoveSend = nowPerf;
    net?.send({
      t: 'move', x: +self.x.toFixed(2), y: +self.y.toFixed(2), z: +self.z.toFixed(2),
      yaw: +self.yaw.toFixed(3), pitch: +self.pitch.toFixed(3), anim: self.anim, w: self.weapon,
    });
  }
}

function updateDeathCam(dt) {
  deathCamT += dt;
  deathYaw += dt * 0.18;
  const rise = Math.min(1.25, 0.35 + deathCamT * 0.75);
  camera.position.set(self.x, self.y + rise, self.z);
  camera.rotation.set(-0.13, deathYaw, 0.12);
  camera.fov = damp(camera.fov, 68, 4, dt);
  camera.updateProjectionMatrix();
  muzzleLight.intensity = 0;
  for (const s of vmodel.shells) s.mesh.visible = false;
}

function updateMatch(dt, nowPerf) {
  if (self.alive && !paused) updatePlayer(dt, nowPerf);
  else if (!self.alive) updateDeathCam(dt);
  players.forEach((a) => a.update(dt, time, camera.position));

  const w = WEAPONS[self.weapon]; const a = ammo[self.weapon];
  const leftMs = Math.max(0, matchInfo.endsAtPerf - nowPerf);
  ui.setScores(scores[0], scores[1], matchInfo.target, leftMs, matchInfo.phase);
  if (ui.isMatchEndVisible()) ui.updateMatchEndNext(MATCH.endHold - (nowPerf - matchEndAtPerf) / 1000);

  // vitals + weapon HUD
  const hp = Math.max(0, Math.round(self.hp));
  const sinceHit = nowPerf - lastHitPerf;
  // selfShieldMs must be positive: the frame timestamp can be older than the snapshot time.
  const shieldMs = self.alive && !paused && selfShieldMs > 0 ? Math.max(0, selfShieldMs - (nowPerf - selfShieldAt)) : 0;
  const shielded = shieldMs > 0;
  const regen = !shielded && hp > 0 && hp < 100 && sinceHit > PLAYER.regenDelay * 1000;
  const hpState = !self.alive ? 'DOWN' : shielded ? `SPAWN SHIELD ${(shieldMs / 1000).toFixed(1)}s` : regen ? 'REGENERATING' : hp <= 32 ? 'CRITICAL' : 'COMBAT READY';
  const stance = !self.alive ? 'DOWN' : !self.onGround ? 'AIRBORNE' : self.crouch ? 'CROUCHED' : self.sprinting ? 'SPRINTING' : self.moving ? 'MOVING' : 'STANDING';
  ui.setVitals(hp, hpState, regen, stance, shielded);
  const prog = reload.active ? clamp((nowPerf - reload.start) / (reload.dur * 1000), 0, 1) : 0;
  ui.setWeapon(self.weapon, a.mag, a.reserve, reload.active, prog);

  // crosshair + scope
  const adsNow = mouse.right && !reload.active && self.alive;
  const scoped = vmodel.hiddenForScope && self.alive && !paused;
  const zoom = (settings.fov / w.adsFov).toFixed(1) + 'x';
  ui.setScope(scoped, zoom);
  let spread = adsNow ? w.adsSpread : w.hipSpread;
  if (self.alive) {
    const mv = clamp(Math.hypot(self.vx, self.vz) / PLAYER.sprint, 0, 1);
    spread += w.moveSpread * mv * (self.crouch ? 0.55 : 1) * (adsNow ? 0.6 : 1);
    if (!self.onGround) spread += 0.024;
    spread += fireBloom;
  }
  const pxPerRad = window.innerHeight / (2 * Math.tan((camera.fov * Math.PI / 180) / 2));
  const gap = 2.5 + spread * pxPerRad * 0.95;
  ui.setCrosshair(clamp(gap, 2, 46), vmodel.adsT > 0.55 || adsNow, scoped, self.alive && !paused);
  ui.setPing(selfMeta.ping, onlineCount);

  // death timer
  if (dead) ui.updateDeathTimer(Math.max(0, respawnAtPerf - nowPerf));

  // tactical canvases at ~18 fps
  if (nowPerf - mapAcc > 55) {
    mapAcc = nowPerf;
    const list = [];
    for (const [id, av] of players.entries()) list.push({ id, x: av.x, z: av.z, alive: av.alive, team: av.team });
    ui.drawTactical({ x: self.x, z: self.z, yaw: self.yaw, players: list, selfId, team, time, adWall: joined && !paused });
  }
  if (scoreboardVisible && nowPerf - sbAcc > 250) {
    sbAcc = nowPerf;
    ui.renderScoreboard(scoreboardData());
  }
}

let lastHitPerf = -10000;
// Wrap damage timestamp handling: hook into UI.damageFrom via periodic check of hp drop
let prevHpForHit = 100;

// ------------------------------------------------------------------ menu lobby stage
// A glowing stage on the Relay Ridge hilltop with the operator on it. The camera drifts
// around the stage and looks past the operator into the bright valley.
function buildLobby() {
  LOBBY.y = groundAt(LOBBY.x, LOBBY.z) + 0.02;
  const g = new THREE.Group();
  const baseMat = new THREE.MeshStandardMaterial({ color: 0x27457a, roughness: 0.32, metalness: 0.5 });
  const glowMat = new THREE.MeshStandardMaterial({ color: 0xaef0ff, emissive: 0x35c4ff, emissiveIntensity: 1.2, roughness: 0.3 });
  const topMat = new THREE.MeshStandardMaterial({ color: 0x2a70c8, emissive: 0x2a9cff, emissiveIntensity: 0.55, roughness: 0.25, metalness: 0.3 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xffcf4a, emissive: 0x8a5a00, emissiveIntensity: 0.4, roughness: 0.28, metalness: 0.8 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.7, 0.3, 48), baseMat);
  base.position.y = 0.15; g.add(base);
  const top = new THREE.Mesh(new THREE.CylinderGeometry(1.44, 1.44, 0.05, 48), topMat);
  top.position.y = 0.31; g.add(top);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.52, 0.05, 12, 64), goldMat);
  rim.rotation.x = Math.PI / 2; rim.position.y = 0.32; g.add(rim);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.62, 0.025, 8, 64), glowMat);
  ring.rotation.x = Math.PI / 2; ring.position.y = 0.34; g.add(ring);
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + i * Math.PI / 2;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.075, 0.6, 10), baseMat);
    post.position.set(Math.cos(a) * 1.86, 0.3, Math.sin(a) * 1.86); g.add(post);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 10), goldMat);
    tip.position.set(Math.cos(a) * 1.86, 0.64, Math.sin(a) * 1.86); g.add(tip);
  }
  g.position.set(LOBBY.x, LOBBY.y, LOBBY.z);
  scene.add(g);
  lobbyPad = g;
  spawnPreviewAvatar();
}

function spawnPreviewAvatar() {
  if (previewAvatar) previewAvatar.dispose();
  previewAvatar = new Avatar(scene, {
    id: '__preview', name: 'Operator', team: 0, skin: chosenSkin(),
    x: LOBBY.x, y: LOBBY.y + 0.33, z: LOBBY.z, alive: 1, noPlate: true,
  });
  previewAvatar.group.scale.setScalar(1.14);
  previewAvatar.group.visible = mode === 'menu' && !joined;
}

function applySkin(id) {
  const skin = getSkin(id);
  settings.skin = skin.id;
  vmodel?.setSkin(skin.id);
  if (mode === 'menu' && !joined) spawnPreviewAvatar();
}

function updateCinematic(t) {
  const stageY = LOBBY.y;
  const ang = Math.atan2(LOBBY.z, LOBBY.x) + Math.sin(t * 0.11) * 0.3;
  const rad = 4.9;
  const cx = LOBBY.x + Math.cos(ang) * rad;
  const cz = LOBBY.z + Math.sin(ang) * rad;
  camera.position.set(cx, stageY + 1.55 + Math.sin(t * 0.07) * 0.07, cz);
  // keep the operator right of centre so the hero text has room on the left
  let fx = LOBBY.x - cx, fz = LOBBY.z - cz; const fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;
  const rx = -fz, rz = fx;
  camera.lookAt(LOBBY.x - rx * 0.66, stageY + 1.3, LOBBY.z - rz * 0.66);
  camera.fov = 40;
  camera.updateProjectionMatrix();
  if (previewAvatar) {
    previewAvatar.tyaw = Math.atan2(-(cx - LOBBY.x), -(cz - LOBBY.z)) + 0.2;
  }
}

// ------------------------------------------------------------------ main loop
function loop(now) {
  requestAnimationFrame(loop);
  const raw = (now - lastFrame) / 1000;
  const dt = Math.min(0.05, Math.max(0.001, raw));
  lastFrame = now; time += dt;
  autoQuality(now, raw);

  if (mode === 'menu' || !joined) {
    updateCinematic(time);
    const inMenu = mode === 'menu' && !joined;
    if (previewAvatar) {
      previewAvatar.update(dt, time, camera.position);
      previewAvatar.group.visible = inMenu;
    }
    if (lobbyPad) lobbyPad.visible = inMenu;
    world.update(dt, time, camera);
    fx.update(dt);
    world.render(dt, time);
    return;
  }

  // detect hp drop for hit timestamp used by regen label
  if (self.hp < prevHpForHit - 0.5) lastHitPerf = now;
  prevHpForHit = self.hp;

  touch?.setVisible(joined && !dead && !paused && !chatOpen);
  updateMatch(dt, now);
  world.update(dt, time, camera);
  fx.update(dt);
  world.render(dt, time);
}

boot();
