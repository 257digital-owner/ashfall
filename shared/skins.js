// Operator skins shared by the menu, the 3D avatars and the game server.
// Each skin has six colours: primary jacket, secondary undersuit, accent trim,
// glowing visor/light, helmet and face tone.
export const SKIN_RARITIES = {
  common: { label: 'COMMON', color: '#a9c2d4' },
  rare: { label: 'RARE', color: '#4fdcff' },
  epic: { label: 'EPIC', color: '#c98bff' },
  legendary: { label: 'LEGENDARY', color: '#ffcf4a' },
};

export const SKINS = [
  // ---------------------------------------------------------------- common (18)
  { id: 'ranger', name: 'Trail Ranger', rarity: 'common', primary: '#4c9a54', secondary: '#33463a', accent: '#f0d27a', glow: '#9fe870', helmet: '#3d6b45', skin: '#d9a47e' },
  { id: 'sky-cadet', name: 'Sky Cadet', rarity: 'common', primary: '#3f8fd6', secondary: '#2c3e57', accent: '#f2f5f8', glow: '#8fe0ff', helmet: '#dfe8f0', skin: '#f0c9a4' },
  { id: 'ember-scout', name: 'Ember Scout', rarity: 'common', primary: '#e0662f', secondary: '#4a2f24', accent: '#ffd166', glow: '#ffd27a', helmet: '#b34a22', skin: '#c98b62' },
  { id: 'mint-medic', name: 'Mint Medic', rarity: 'common', primary: '#3fc9a8', secondary: '#2f4a47', accent: '#ffffff', glow: '#a6ffe6', helmet: '#eef5f2', skin: '#8f6042' },
  { id: 'sunset-runner', name: 'Sunset Runner', rarity: 'common', primary: '#ff8a5c', secondary: '#5a3a52', accent: '#ffd66b', glow: '#ffd9a0', helmet: '#ffb08a', skin: '#e0b08a' },
  { id: 'fern-stalker', name: 'Fern Stalker', rarity: 'common', primary: '#5b8c3a', secondary: '#33452a', accent: '#9fc95a', glow: '#c8ff7a', helmet: '#476b30', skin: '#b47f58' },
  { id: 'storm-sailor', name: 'Storm Sailor', rarity: 'common', primary: '#2e6fa8', secondary: '#22354f', accent: '#e8edf2', glow: '#7fd6ff', helmet: '#24476b', skin: '#d9a47e' },
  { id: 'desert-drifter', name: 'Desert Drifter', rarity: 'common', primary: '#d8a75a', secondary: '#58452c', accent: '#f5e6c8', glow: '#ffe2a0', helmet: '#b58a45', skin: '#c98b62' },
  { id: 'coal-courier', name: 'Coal Courier', rarity: 'common', primary: '#4a4f57', secondary: '#2a2d33', accent: '#ff9d3d', glow: '#ffb85c', helmet: '#383d45', skin: '#8f6042' },
  { id: 'coral-diver', name: 'Coral Diver', rarity: 'common', primary: '#ff6f7d', secondary: '#3f2c45', accent: '#5fe0e8', glow: '#7ff0ff', helmet: '#ff96a2', skin: '#dfb18c' },
  { id: 'arctic-scout', name: 'Arctic Scout', rarity: 'common', primary: '#dfe9f2', secondary: '#4a5f73', accent: '#57c7ff', glow: '#9ee8ff', helmet: '#f4f9fd', skin: '#f0c9a4' },
  { id: 'berry-brigade', name: 'Berry Brigade', rarity: 'common', primary: '#b04ad6', secondary: '#40264f', accent: '#ffd166', glow: '#e6a0ff', helmet: '#8a35ad', skin: '#6f4a34' },
  { id: 'olive-ordnance', name: 'Olive Ordnance', rarity: 'common', primary: '#7a8a46', secondary: '#3a4028', accent: '#d9d2a8', glow: '#d8ff8a', helmet: '#5c6b35', skin: '#b47f58' },
  { id: 'cobalt-courier', name: 'Cobalt Courier', rarity: 'common', primary: '#3d5fd9', secondary: '#232f5c', accent: '#ffd166', glow: '#8fb2ff', helmet: '#2f4bb0', skin: '#d9a47e' },
  { id: 'rust-raider', name: 'Rust Raider', rarity: 'common', primary: '#b5562f', secondary: '#432a22', accent: '#d9a066', glow: '#ff9d5c', helmet: '#8a3f22', skin: '#b47f58' },
  { id: 'meadow-marksman', name: 'Meadow Marksman', rarity: 'common', primary: '#7ec850', secondary: '#3f5230', accent: '#f6f0d8', glow: '#d6ff96', helmet: '#5c9c3d', skin: '#e0b08a' },
  { id: 'midnight-watch', name: 'Midnight Watch', rarity: 'common', primary: '#2b3550', secondary: '#1c2236', accent: '#7f9dff', glow: '#8fb0ff', helmet: '#232b44', skin: '#8f6042' },
  { id: 'peach-patrol', name: 'Peach Patrol', rarity: 'common', primary: '#ffb38a', secondary: '#5c403c', accent: '#6fe0c0', glow: '#a8ffe6', helmet: '#ffc9a8', skin: '#8f6042' },

  // ---------------------------------------------------------------- rare (16)
  { id: 'neon-drifter', name: 'Neon Drifter', rarity: 'rare', primary: '#1f2a44', secondary: '#141a2c', accent: '#ff3d9a', glow: '#4df0ff', helmet: '#263354', skin: '#d9a47e' },
  { id: 'cactus-kid', name: 'Cactus Kid', rarity: 'rare', primary: '#3fae6a', secondary: '#2f5a3f', accent: '#ffd24d', glow: '#d8ff7a', helmet: '#2f8f55', skin: '#c98b62' },
  { id: 'frost-byte', name: 'Frost Byte', rarity: 'rare', primary: '#a8e4ff', secondary: '#35567a', accent: '#ffffff', glow: '#5ff0ff', helmet: '#d9f4ff', skin: '#f0c9a4' },
  { id: 'solar-flare', name: 'Solar Flare', rarity: 'rare', primary: '#ffb21f', secondary: '#5a3d16', accent: '#ff5a2a', glow: '#fff09a', helmet: '#f09a12', skin: '#b47f58' },
  { id: 'wave-breaker', name: 'Wave Breaker', rarity: 'rare', primary: '#1f9bb8', secondary: '#1f3f52', accent: '#ff8a5c', glow: '#8ff6ff', helmet: '#17839e', skin: '#e0b08a' },
  { id: 'hot-rod', name: 'Hot Rod', rarity: 'rare', primary: '#d93a3a', secondary: '#3f2222', accent: '#f2f2f2', glow: '#ffb04a', helmet: '#b02f2f', skin: '#d9a47e' },
  { id: 'jade-jaguar', name: 'Jade Jaguar', rarity: 'rare', primary: '#20996f', secondary: '#1f4437', accent: '#ffd166', glow: '#9fffd0', helmet: '#1a7a59', skin: '#8f6042' },
  { id: 'purple-pulse', name: 'Purple Pulse', rarity: 'rare', primary: '#8b3fd9', secondary: '#35224f', accent: '#5ff0e0', glow: '#ff9df0', helmet: '#6f2fb8', skin: '#6f4a34' },
  { id: 'tangerine-tactician', name: 'Tangerine Tactician', rarity: 'rare', primary: '#ff8a1f', secondary: '#4f3218', accent: '#fff0d0', glow: '#ffe08a', helmet: '#e07412', skin: '#c98b62' },
  { id: 'deep-sea', name: 'Deep Sea', rarity: 'rare', primary: '#1f4f8f', secondary: '#16283f', accent: '#4ff0c8', glow: '#7affff', helmet: '#193f75', skin: '#b47f58' },
  { id: 'rose-recon', name: 'Rose Recon', rarity: 'rare', primary: '#e85a9a', secondary: '#4a2a44', accent: '#ffe0f0', glow: '#ffb8e8', helmet: '#c9427f', skin: '#f0c9a4' },
  { id: 'lime-lightning', name: 'Lime Lightning', rarity: 'rare', primary: '#a8d92f', secondary: '#3f4a1c', accent: '#1f2a44', glow: '#e8ff7a', helmet: '#8cba22', skin: '#8f6042' },
  { id: 'copper-coyote', name: 'Copper Coyote', rarity: 'rare', primary: '#c97a3d', secondary: '#4a3220', accent: '#7fd6c8', glow: '#ffc27a', helmet: '#a8622f', skin: '#c98b62' },
  { id: 'violet-vandal', name: 'Violet Vandal', rarity: 'rare', primary: '#5c3fd9', secondary: '#29204f', accent: '#ffd166', glow: '#9fa0ff', helmet: '#4a30b0', skin: '#dfb18c' },
  { id: 'glacier-gunner', name: 'Glacier Gunner', rarity: 'rare', primary: '#6fb8d9', secondary: '#2f3f52', accent: '#ffffff', glow: '#d6f8ff', helmet: '#8ed0ec', skin: '#f0c9a4' },
  { id: 'redwood-runner', name: 'Redwood Runner', rarity: 'rare', primary: '#8a5a3a', secondary: '#3d2c20', accent: '#ffb454', glow: '#ffcf8a', helmet: '#6f4630', skin: '#b47f58' },

  // ---------------------------------------------------------------- epic (11)
  { id: 'cyber-striker', name: 'Cyber Striker', rarity: 'epic', primary: '#2a2f6b', secondary: '#151a3a', accent: '#4df0ff', glow: '#ff4fd8', helmet: '#23285c', skin: '#d9a47e' },
  { id: 'dragon-soul', name: 'Dragon Soul', rarity: 'epic', primary: '#b81f2f', secondary: '#3f1418', accent: '#ffc93d', glow: '#ffb02e', helmet: '#8f1824', skin: '#b47f58' },
  { id: 'galaxy-guard', name: 'Galaxy Guard', rarity: 'epic', primary: '#3a2a7a', secondary: '#1c163f', accent: '#d05ff0', glow: '#8fe8ff', helmet: '#2e2266', skin: '#6f4a34' },
  { id: 'emerald-enforcer', name: 'Emerald Enforcer', rarity: 'epic', primary: '#148a58', secondary: '#0f3f30', accent: '#e8ffb0', glow: '#7affc8', helmet: '#0f6640', skin: '#8f6042' },
  { id: 'phoenix-flame', name: 'Phoenix Flame', rarity: 'epic', primary: '#ff6a1f', secondary: '#5c2412', accent: '#ffe066', glow: '#ffd24d', helmet: '#e04f12', skin: '#c98b62' },
  { id: 'shadow-stalker', name: 'Shadow Stalker', rarity: 'epic', primary: '#23262f', secondary: '#111318', accent: '#ff3d5c', glow: '#ff5c78', helmet: '#2c303b', skin: '#dfb18c' },
  { id: 'storm-royal', name: 'Storm Royal', rarity: 'epic', primary: '#2947b8', secondary: '#17245c', accent: '#ffd24d', glow: '#8fd0ff', helmet: '#20389c', skin: '#e0b08a' },
  { id: 'candy-crusher', name: 'Candy Crusher', rarity: 'epic', primary: '#ff5fa8', secondary: '#4f2a4a', accent: '#5fe8ff', glow: '#a8f6ff', helmet: '#e84796', skin: '#f0c9a4' },
  { id: 'toxic-bloom', name: 'Toxic Bloom', rarity: 'epic', primary: '#7ad61f', secondary: '#2c4a16', accent: '#d43dff', glow: '#d8ff5c', helmet: '#62b518', skin: '#b47f58' },
  { id: 'bubblegum-bruiser', name: 'Bubblegum Bruiser', rarity: 'epic', primary: '#ff8fc8', secondary: '#55325a', accent: '#ffe066', glow: '#ffe8a0', helmet: '#f06fb8', skin: '#8f6042' },
  { id: 'royal-flush', name: 'Royal Flush', rarity: 'epic', primary: '#6a2fb8', secondary: '#2f1f4f', accent: '#ffd166', glow: '#ffb0ff', helmet: '#52248f', skin: '#d9a47e' },

  // ---------------------------------------------------------------- legendary (5)
  { id: 'golden-guardian', name: 'Golden Guardian', rarity: 'legendary', primary: '#ffc93d', secondary: '#5c4512', accent: '#fff6d8', glow: '#fff2a8', helmet: '#f0b21f', skin: '#f0c9a4' },
  { id: 'cosmic-warden', name: 'Cosmic Warden', rarity: 'legendary', primary: '#211f4f', secondary: '#0f0e2e', accent: '#7f5fff', glow: '#4dfff0', helmet: '#2c2a66', skin: '#6f4a34' },
  { id: 'blood-moon', name: 'Blood Moon', rarity: 'legendary', primary: '#8a1728', secondary: '#2f0d14', accent: '#ff3d2e', glow: '#ff5c3d', helmet: '#5c0f1c', skin: '#dfb18c' },
  { id: 'aurora-ace', name: 'Aurora Ace', rarity: 'legendary', primary: '#1f8f9c', secondary: '#163f4f', accent: '#b8ff5c', glow: '#d0ff9a', helmet: '#187a85', skin: '#f0c9a4' },
  { id: 'thunder-monarch', name: 'Thunder Monarch', rarity: 'legendary', primary: '#3d3fff', secondary: '#1c1f5c', accent: '#ffe066', glow: '#fff08a', helmet: '#2f32d9', skin: '#c98b62' },
];

export const DEFAULT_SKIN = 'ranger';
// Null-prototype map, so keys like "__proto__" or "constructor" never resolve to Object.prototype.
export const SKIN_BY_ID = Object.assign(Object.create(null), Object.fromEntries(SKINS.map((s) => [s.id, s])));

export function getSkin(id) {
  return SKIN_BY_ID[id] || SKIN_BY_ID[DEFAULT_SKIN];
}

// Stable skin pick for bots and any player without a valid choice.
export function skinForName(name) {
  let h = 0;
  const text = String(name || '');
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return SKINS[Math.abs(h) % SKINS.length];
}
