// Shared game rules used by both the browser client and the game server.

export const TEAMS = [
  { id: 0, name: 'VANGUARD', short: 'VAN', color: '#4fdcff', css: '79,220,255', dark: '#0d3a4b', hex: 0x4fdcff, spawn: 'westwatch' },
  { id: 1, name: 'EMBER', short: 'EMB', color: '#ff7a45', css: '255,122,69', dark: '#4b2011', hex: 0xff7a45, spawn: 'eastgate' },
];

export const PLAYER = {
  radius: 0.42,
  height: 1.8,
  crouchHeight: 1.2,
  eye: 1.62,
  eyeCrouch: 1.04,
  walk: 5.2,
  sprint: 7.5,
  crouch: 2.8,
  ads: 3.6,
  jump: 7.3,
  gravity: 21,
  step: 0.46,
  respawnDelay: 4.2,
  spawnShield: 3.0, // seconds of spawn protection; firing drops the shield
  regenDelay: 5.0,
  regenRate: 9,
  maxHp: 100,
};

export const MATCH = {
  target: 75,
  duration: 12 * 60,
  endHold: 9,
  maxPlayers: 24,
  botsPerTeam: 6,
};

export const WEAPONS = {
  rifle: {
    id: 'rifle', slot: 1, name: 'VK-7 CARBINE', short: 'VK-7', type: 'auto',
    damage: 23, headMult: 1.6, rpm: 620, mag: 30, reserve: 180, reload: 2.0, range: 260,
    hipSpread: 0.008, adsSpread: 0.0022, moveSpread: 0.014, recoil: 0.011, adsRecoil: 0.006,
    falloffStart: 40, falloffEnd: 130, falloffMin: 0.62, adsFov: 52, scope: false,
    tracer: 0xffd27a, botRate: 0.12, botBurst: [3, 6], botPause: [0.5, 1.1],
  },
  marksman: {
    id: 'marksman', slot: 2, name: 'LONGSHOT .308', short: 'LONGSHOT', type: 'semi',
    damage: 68, headMult: 2.0, rpm: 150, mag: 8, reserve: 48, reload: 2.4, range: 420,
    hipSpread: 0.014, adsSpread: 0.0004, moveSpread: 0.022, recoil: 0.03, adsRecoil: 0.019,
    falloffStart: 110, falloffEnd: 380, falloffMin: 0.82, adsFov: 20, scope: true,
    tracer: 0xfff1c2, botRate: 0.78, botBurst: [1, 1], botPause: [1.1, 2.2],
  },
  tempest: {
    id: 'tempest', slot: 3, name: 'TEMPEST SMG', short: 'TEMPEST', type: 'auto',
    damage: 15, headMult: 1.4, rpm: 840, mag: 36, reserve: 216, reload: 1.75, range: 150,
    hipSpread: 0.012, adsSpread: 0.006, moveSpread: 0.01, recoil: 0.0072, adsRecoil: 0.0048,
    falloffStart: 18, falloffEnd: 62, falloffMin: 0.5, adsFov: 58, scope: false,
    tracer: 0xffe3a0, botRate: 0.085, botBurst: [4, 9], botPause: [0.45, 1.0],
  },
};

export const WEAPON_ORDER = ['rifle', 'marksman', 'tempest'];
export const fireInterval = (w) => 60 / WEAPONS[w].rpm;

export const BOT_NAMES = [
  'Viper', 'Ghost', 'Mako', 'Atlas', 'Rook', 'Onyx', 'Cinder', 'Havoc', 'Kestrel', 'Dune',
  'Marrow', 'Talon', 'Bishop', 'Flint', 'Sable', 'Ranger', 'Torque', 'Echo', 'Juno', 'Wraith',
  'Brick', 'Lynx', 'Nova', 'Grit', 'Osprey', 'Static', 'Warden', 'Fable',
];

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const damp = (cur, target, lambda, dt) => cur + (target - cur) * (1 - Math.exp(-lambda * dt));
export const TAU = Math.PI * 2;

export function wrapAngle(a) {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
}

// Forward direction for a camera-style yaw/pitch (yaw=0 looks toward -Z / north).
export function forwardFromAngles(yaw, pitch) {
  const cp = Math.cos(pitch);
  return [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
}
