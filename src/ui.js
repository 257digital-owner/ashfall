// HUD + menu controller. All DOM interaction and 2D tactical canvas drawing lives here.
import { WEAPONS, PLAYER, MATCH, clamp } from '../shared/config.js';
import { SKINS, SKIN_RARITIES, SKIN_BY_ID, DEFAULT_SKIN, getSkin } from '../shared/skins.js';
import {
  POIS, ROADS, SPAWN_GROUPS, STRUCTURES, LAKE, terrainHeight, findZone, footprint, sampleRoad,
} from '../shared/world.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const wrapDeg = (d) => { while (d > 180) d -= 360; while (d < -180) d += 360; return d; };
const pad2 = (n) => String(n).padStart(2, '0');
const fmtClock = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${pad2(Math.floor(s / 60))}:${pad2(s % 60)}`; };
const WEAPON_TYPES = { rifle: '5.56 ASSAULT CARBINE', marksman: '.308 PRECISION RIFLE', tempest: '9MM COMPACT SMG' };
const fmtSens = (v) => Number(v).toFixed(2).replace(/0$/, '');
const SLIDERS = [
  { id: 'set-sens', out: 'sens-val', key: 'sens', fmt: fmtSens },
  { id: 'set-touch-sens', out: 'touch-sens-val', key: 'touchSens', fmt: fmtSens },
  { id: 'set-fov', out: 'fov-val', key: 'fov', fmt: (v) => `${v}°` },
  { id: 'set-vol', out: 'vol-val', key: 'vol', fmt: (v) => `${v}%` },
];
const markPicker = (id, attr, val) => { for (const b of $(id).querySelectorAll('button')) b.classList.toggle('active', b.dataset[attr] === val); };
const rarityOf = (skin) => SKIN_RARITIES[skin.rarity] || SKIN_RARITIES.common;

const CALLSIGNS = [
  'DustRider', 'NightHawk', 'IronWolf', 'RedDrift', 'SilentFox', 'GoldRush', 'LostEcho', 'WildCard',
  'StormLine', 'JadeFalcon', 'Vanta', 'Coyote', 'Rook', 'Nomad', 'Kestrel', 'Flint', 'Sable', 'Ranger',
];

const SPAWN_DESC = {
  westwatch: 'Faction HQ. Ample cover and vehicle bays near the western ridge.',
  ruins: 'Crumbling stone stronghold. Tight lanes and flank routes to Crossroads.',
  docks: 'Lakeside warehouse and pier. Long sightlines across the water.',
  eastgate: 'Faction HQ. Open staging ground facing the eastern road.',
  relay: 'Hilltop signals station. Elevated ground with radar cover.',
  northridge: 'Mountain pass depot. Close-quarters bunker fighting.',
};

export class UI {
  constructor(cb, defaultQuality = 'high') {
    this.cb = cb;
    this.teamPref = 'auto';
    this.selectedGroup = 0;
    this.deathBusy = false;
    this.settings = { sens: 1, touchSens: 1, fov: 78, vol: 70, quality: defaultQuality, haptics: true, skin: DEFAULT_SKIN };
    this.lockerOpen = false;
    this.lockerFilter = 'all';
    this.mapBg = null;
    this.lastZoneId = '__none__';
    this.zoneTimer = null;
    this.hitTimer = null; this.killBannerTimer = null; this.streakTimer = null; this.damageTimer = null; this.dmgFlashTimer = null;
    this.toastTimer = null;
    this.lastVitals = {}; this.lastWeapon = {};
    this.scoreboardVisible = false;
    this.deathMax = PLAYER.respawnDelay * 1000;
    this.cache = {};
    this.bind();
    this.buildSkinUI();
    this.loadSettings();
    this.buildMapBg();
    $('callsign').value = this.randomName();
    $('match-mode').textContent = `FIRST TO ${MATCH.target}`;
    $('sb-target').textContent = `FIRST TO ${MATCH.target}`;
  }

  randomName() { return CALLSIGNS[Math.floor(Math.random() * CALLSIGNS.length)] + Math.floor(10 + Math.random() * 89); }

  bind() {
    $('random-name').addEventListener('click', () => { $('callsign').value = this.randomName(); this.cb.onUiSound?.('click'); $('callsign').focus(); });
    for (const btn of $('team-picker').querySelectorAll('.team-opt')) {
      btn.addEventListener('click', () => {
        this.teamPref = btn.dataset.team;
        for (const b of $('team-picker').querySelectorAll('.team-opt')) b.classList.toggle('active', b === btn);
        this.cb.onUiSound?.('click');
      });
    }
    const lockerTabs = $('locker-tabs');
    lockerTabs.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-filter]');
      if (!b) return;
      this.lockerFilter = b.dataset.filter;
      this.updateSkinUI();
      this.cb.onUiSound?.('click');
    });
    $('skin-grid').addEventListener('click', (e) => {
      const card = e.target.closest('.skin-card');
      if (card) this.selectSkin(card.dataset.skin);
    });
    $('skin-open').addEventListener('click', () => this.openLocker());
    $('locker-close').addEventListener('click', () => this.closeLocker());
    $('locker').addEventListener('click', (e) => { if (e.target === $('locker')) this.closeLocker(); });
    $('deploy-btn').addEventListener('click', () => this.triggerDeploy());
    $('callsign').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); this.triggerDeploy(); } e.stopPropagation(); });
    $('resume-btn').addEventListener('click', () => this.cb.onResume?.());
    $('leave-btn').addEventListener('click', () => this.cb.onLeave?.());
    $('reconnect-btn').addEventListener('click', () => this.cb.onReconnect?.());
    $('conn-menu-btn').addEventListener('click', () => this.cb.onReturnMenu?.());
    // fullscreen buttons (PC and phone) + home-screen install (phone only)
    const fsBtns = [...document.querySelectorAll('.fs-btn')];
    const canFs = document.fullscreenEnabled && document.documentElement.requestFullscreen;
    const installed = window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: fullscreen)').matches || navigator.standalone === true;
    const installBtn = $('install-btn');
    if (!canFs) for (const b of fsBtns) b.classList.add('hidden');
    if (installed) installBtn.classList.add('hidden');
    if (!canFs && installed) $('menu-extras').classList.add('hidden');
    // Keep button labels in sync, and release the landscape lock on any fullscreen exit (button, Esc or Back).
    const onFsChange = () => {
      const on = !!document.fullscreenElement;
      for (const b of fsBtns) b.textContent = on ? 'EXIT FULLSCREEN' : 'FULLSCREEN';
      if (!on) { try { screen.orientation?.unlock?.(); } catch { /* not supported here */ } }
    };
    onFsChange();
    document.addEventListener('fullscreenchange', onFsChange);
    for (const b of fsBtns) b.addEventListener('click', async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else {
          await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
          try { await screen.orientation?.lock?.('landscape'); } catch { /* not supported here */ }
        }
      } catch { /* fullscreen blocked */ }
    });
    let installPrompt = null;
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; });
    window.addEventListener('appinstalled', () => { installPrompt = null; installBtn.classList.add('hidden'); });
    installBtn.addEventListener('click', async () => {
      if (installPrompt) {
        const p = installPrompt; installPrompt = null;
        try { await p.prompt(); await p.userChoice; return; } catch { /* prompt refused: show guidance below */ }
      }
      const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      this.toast(ios ? 'TAP SHARE, THEN “ADD TO HOME SCREEN”' : 'OPEN THE BROWSER MENU, THEN CHOOSE “ADD TO HOME SCREEN”', 5200);
    });
    $('respawn-btn').addEventListener('click', () => {
      if (this.deathBusy || $('respawn-btn').disabled) return;
      this.deathBusy = true;
      $('respawn-btn').disabled = true;
      $('respawn-btn').querySelector('.btn-label').textContent = 'DEPLOYING…';
      this.cb.onDeploySpawn?.(this.selectedGroup);
    });
    // settings
    for (const { id, out, key, fmt } of SLIDERS) {
      const el = $(id);
      el.addEventListener('input', () => {
        this.settings[key] = Number(el.value);
        $(out).textContent = fmt(el.value);
        this.saveSettings(); this.cb.onSetting?.(this.settings);
      });
    }
    const picker = (id, attr, apply) => {
      for (const b of $(id).querySelectorAll('button')) b.addEventListener('click', () => { markPicker(id, attr, b.dataset[attr]); apply(b.dataset[attr]); });
    };
    picker('quality-picker', 'q', (q) => { this.settings.quality = q; this.saveSettings(); this.cb.onQuality?.(q); this.cb.onUiSound?.('click'); });
    if (typeof navigator.vibrate !== 'function') $('haptic-setting').classList.add('unsupported');
    picker('haptic-picker', 'h', (h) => { this.settings.haptics = h === 'on'; this.saveSettings(); this.cb.onSetting?.(this.settings); this.cb.onUiSound?.('click'); });
    // chat
    const chat = $('chat-input');
    chat.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); const text = chat.value.trim(); chat.value = ''; this.closeChat(); if (text) this.cb.onChat?.(text); }
      else if (e.key === 'Escape') { e.preventDefault(); chat.value = ''; this.closeChat(); }
    });
    chat.addEventListener('blur', () => { if (this.chatOpen) this.closeChat(); });
    // prevent clicks inside overlays from reaching the canvas
    for (const id of ['pause', 'death', 'match-end', 'scoreboard', 'connection', 'menu', 'locker']) {
      $(id).addEventListener('mousedown', (e) => e.stopPropagation());
    }
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.lockerOpen) { e.preventDefault(); this.closeLocker(); return; }
      // Enter deploys only from the page itself: focused buttons and fields keep their own Enter action.
      if (e.code === 'Enter' && !this.lockerOpen && !$('menu').classList.contains('hidden') && document.activeElement !== $('callsign') && !e.target.closest?.('button, a, input')) {
        if (!e.repeat) { e.preventDefault(); this.triggerDeploy(); }
      }
    });
  }

  // ---------------- skins / locker ----------------
  buildSkinUI() {
    $('skin-grid').innerHTML = SKINS.map((s, i) => {
      const r = rarityOf(s);
      const vars = `--c1:${s.primary};--c2:${s.secondary};--c3:${s.accent};--c4:${s.glow};--c5:${s.helmet};--c6:${s.skin}`;
      return `<button type="button" class="skin-card" data-skin="${s.id}" data-rarity="${s.rarity}" style="${vars}" title="${esc(s.name)} · ${r.label}">
        <span class="sc-rar">${r.label}</span>
        <span class="sc-fig" aria-hidden="true">
          <i class="f-leg l"></i><i class="f-leg r"></i><i class="f-arm l"></i><i class="f-arm r"></i>
          <i class="f-torso"></i><i class="f-belt"></i><i class="f-pads"></i>
          <i class="f-head"></i><i class="f-helmet"></i><i class="f-visor"></i>
        </span>
        <span class="sc-name">${esc(s.name)}</span>
        <span class="sc-idx">${pad2(i + 1)} / ${SKINS.length}</span>
        <span class="sc-check">✓</span>
      </button>`;
    }).join('');
    for (const b of $('locker-tabs').querySelectorAll('button[data-filter]')) {
      const f = b.dataset.filter;
      const n = f === 'all' ? SKINS.length : SKINS.filter((s) => s.rarity === f).length;
      const badge = b.querySelector('b');
      if (badge) badge.textContent = n;
    }
  }

  updateSkinUI() {
    const cur = getSkin(this.settings.skin);
    const idx = SKINS.indexOf(cur);
    const r = rarityOf(cur);
    const sw = $('skin-swatch');
    sw.style.setProperty('--s1', cur.primary); sw.style.setProperty('--s2', cur.secondary);
    sw.style.setProperty('--s3', cur.accent); sw.style.setProperty('--s4', cur.glow);
    $('skin-chip-name').textContent = cur.name.toUpperCase();
    const rarity = $('skin-chip-rarity');
    rarity.textContent = `${r.label} · ${pad2(idx + 1)} / ${SKINS.length}`;
    rarity.style.color = r.color;
    const sel = $('locker-selected');
    sel.textContent = `${cur.name.toUpperCase()} · ${r.label} · ${pad2(idx + 1)} / ${SKINS.length}`;
    sel.style.color = r.color;
    for (const c of $('skin-grid').querySelectorAll('.skin-card')) {
      const s = SKIN_BY_ID[c.dataset.skin];
      c.classList.toggle('hidden', !(this.lockerFilter === 'all' || s.rarity === this.lockerFilter));
      c.classList.toggle('active', s.id === cur.id);
    }
    for (const b of $('locker-tabs').querySelectorAll('button[data-filter]')) {
      b.classList.toggle('active', b.dataset.filter === this.lockerFilter);
    }
  }

  openLocker() {
    this.lockerOpen = true;
    this.lockerFilter = 'all';
    $('locker').classList.remove('hidden');
    this.updateSkinUI();
    this.cb.onUiSound?.('click');
    $('locker-close').focus({ preventScroll: true });
  }

  closeLocker() {
    if (!this.lockerOpen) return;
    this.lockerOpen = false;
    $('locker').classList.add('hidden');
    this.cb.onUiSound?.('click');
  }

  selectSkin(id) {
    if (!SKIN_BY_ID[id] || id === this.settings.skin) return;
    this.settings.skin = id;
    this.saveSettings();
    this.updateSkinUI();
    this.cb.onSkin?.(id);
    this.cb.onUiSound?.('click');
  }

  loadSettings() {
    try {
      const raw = localStorage.getItem('ashfall-settings');
      if (raw) Object.assign(this.settings, JSON.parse(raw));
    } catch { /* ignore */ }
    const s = this.settings;
    s.touchSens = clamp(Number(s.touchSens) || 1, 0.3, 2.5);
    s.haptics = s.haptics !== false;
    if (!SKIN_BY_ID[s.skin]) s.skin = DEFAULT_SKIN;
    this.updateSkinUI();
    for (const { id, out, key, fmt } of SLIDERS) { $(id).value = s[key]; $(out).textContent = fmt(s[key]); }
    markPicker('quality-picker', 'q', s.quality);
    markPicker('haptic-picker', 'h', s.haptics ? 'on' : 'off');
  }
  saveSettings() { try { localStorage.setItem('ashfall-settings', JSON.stringify(this.settings)); } catch { /* ignore */ } }
  setQuality(q) { this.settings.quality = q; markPicker('quality-picker', 'q', q); this.saveSettings(); }
  getSettings() { return { ...this.settings }; }

  triggerDeploy() {
    const btn = $('deploy-btn');
    if (btn.classList.contains('busy') || this.lockerOpen) return;
    const name = $('callsign').value.trim();
    if (name.length < 2) { this.setMenuError('Enter a callsign with at least 2 characters.'); $('callsign').focus(); return; }
    if (!/^[A-Za-z0-9 _.-]+$/.test(name)) { this.setMenuError('Use letters, numbers, spaces, dots, dashes or underscores.'); return; }
    this.setMenuError('');
    this.setMenuBusy(true);
    this.cb.onDeploy?.(name, this.teamPref);
  }
  setMenuBusy(busy) {
    const btn = $('deploy-btn');
    btn.classList.toggle('busy', busy);
    btn.querySelector('.btn-label').textContent = busy ? 'ESTABLISHING LINK…' : 'DEPLOY TO FRONTIER';
  }
  setMenuError(text) { $('menu-error').textContent = text || ''; if (text) this.setMenuBusy(false); }
  showMenu() { $('menu').classList.remove('hidden'); $('hud').classList.add('hidden'); $('loading-screen').classList.add('hidden'); }
  hideMenu() { this.closeLocker(); $('menu').classList.add('hidden'); $('hud').classList.remove('hidden'); }
  setOnline(count) { if ($('online-count')) $('online-count').textContent = `${count} OPERATOR${count === 1 ? '' : 'S'} ONLINE`; }
  showPause() { $('pause').classList.remove('hidden'); }
  hidePause() { $('pause').classList.add('hidden'); }
  showConnection() { $('connection').classList.remove('hidden'); $('pause').classList.add('hidden'); $('death').classList.add('hidden'); }
  hideConnection() { $('connection').classList.add('hidden'); }
  isMatchEndVisible() { return !$('match-end').classList.contains('hidden'); }

  // ---------------- HUD updates ----------------
  setScores(van, emb, target, leftMs, phase) {
    const key = `${van}|${emb}|${target}|${Math.ceil(leftMs / 1000)}`;
    if (this.cache.scoreKey === key) return;
    this.cache.scoreKey = key;
    $('score-van').textContent = van; $('score-emb').textContent = emb;
    $('bar-van').style.width = `${clamp((van / target) * 100, 0, 100)}%`;
    $('bar-emb').style.width = `${clamp((emb / target) * 100, 0, 100)}%`;
    const clk = fmtClock(leftMs);
    $('clock').textContent = clk; $('sb-clock').textContent = clk;
    $('match-mode').textContent = phase === 'ended' ? 'OPERATION COMPLETE' : `FIRST TO ${target}`;
  }

  setVitals(hp, stateText, regen, stance, shielded = false) {
    const ihp = Math.round(hp);
    const key = `${ihp}|${stateText}|${regen}|${stance}|${shielded}`;
    if (this.cache.vitalKey === key) return;
    this.cache.vitalKey = key;
    $('hp-num').textContent = Math.max(0, ihp);
    $('hp-bar').style.width = `${clamp(hp, 0, 100)}%`;
    $('hp-state').textContent = stateText;
    $('hp-state').classList.toggle('regen', !!regen);
    $('hp-state').classList.toggle('shielded', !!shielded);
    $('stance-state').textContent = stance;
    $('vitals').classList.toggle('low', !shielded && hp > 0 && hp <= 32);
    $('vitals').classList.toggle('shielded', !!shielded);
    $('fx-damage').classList.toggle('low', !shielded && hp > 0 && hp <= 32);
  }

  setWeapon(id, mag, reserve, reloading, reloadProgress) {
    const w = WEAPONS[id];
    if (!w) return;
    const key = `${id}|${mag}|${reserve}|${reloading}|${Math.round(reloadProgress * 40)}`;
    if (this.cache.weaponKey === key) return;
    this.cache.weaponKey = key;
    for (const el of $('weapon-slots').querySelectorAll('.wslot')) el.classList.toggle('active', el.dataset.slot === id);
    $('weapon-name').textContent = w.name;
    $('fire-mode').textContent = w.type === 'auto' ? 'AUTO' : 'SEMI';
    $('ammo-mag').textContent = pad2(Math.max(0, mag));
    $('ammo-mag').classList.toggle('low', mag <= Math.ceil(w.mag * 0.2));
    $('ammo-reserve').textContent = reserve;
    $('weapon-type').textContent = WEAPON_TYPES[id];
    $('reload-hint').textContent = reloading ? 'RELOADING' : 'R · RELOAD';
    $('weapon-panel').classList.toggle('reloading', reloading && reloadProgress > 0);
    $('reload-bar').style.width = `${clamp(reloadProgress, 0, 1) * 100}%`;
    $('reload-notice').classList.toggle('show', reloading);
    $('reload-notice').textContent = reloading && reloadProgress > 0.55 ? 'CHAMBERING' : 'RELOADING';
  }

  setCrosshair(gapPx, ads, scoped, alive) {
    const ch = $('crosshair');
    ch.style.setProperty('--gap', `${gapPx.toFixed(1)}px`);
    ch.classList.toggle('ads', ads);
    ch.classList.toggle('scoped', scoped);
    ch.classList.toggle('hidden-ch', !alive);
  }

  setScope(on, zoom) {
    $('scope-overlay').classList.toggle('active', on);
    if (on && zoom) $('scope-zoom').textContent = zoom;
  }

  setPing(ms, online) {
    const key = `${ms}|${online}`;
    if (this.cache.pingKey === key) return;
    this.cache.pingKey = key;
    $('ping').textContent = `${ms} MS`;
    $('online-hud').textContent = `${online} ONLINE`;
  }

  hitmarker(kind) {
    const el = $('hitmarker');
    el.classList.remove('head', 'kill', 'shield', 'show');
    if (kind === 'kill') el.classList.add('kill'); else if (kind === 'head') el.classList.add('head'); else if (kind === 'shield') el.classList.add('shield');
    void el.offsetWidth;
    el.classList.add('show');
    clearTimeout(this.hitTimer);
    this.hitTimer = setTimeout(() => el.classList.remove('show'), kind === 'kill' ? 260 : 150);
  }

  killBanner(victim, weaponName, headshot) {
    const el = $('kill-banner');
    el.innerHTML = `<small>${headshot ? 'HEADSHOT · ' : ''}+1 ELIMINATION</small>${esc(victim.toUpperCase())}`;
    el.classList.add('show');
    clearTimeout(this.killBannerTimer);
    this.killBannerTimer = setTimeout(() => el.classList.remove('show'), 1700);
  }

  streakBanner(title, sub, tier = 2) {
    const el = $('streak-banner');
    el.innerHTML = `<small>${esc(sub)}</small>${esc(title)}`;
    el.classList.remove('tier-2', 'tier-3', 'show');
    el.classList.add(tier >= 3 ? 'tier-3' : 'tier-2');
    void el.offsetWidth;
    el.classList.add('show');
    clearTimeout(this.streakTimer);
    this.streakTimer = setTimeout(() => el.classList.remove('show'), 1900);
  }

  damageNumber(dmg, head, killed, shielded = false) {
    const host = $('dmg-nums');
    const el = document.createElement('div');
    if (shielded) { el.className = 'dn shield'; el.textContent = 'SHIELD'; }
    else {
      el.className = `dn${killed ? ' kill' : head ? ' head' : ''}`;
      el.innerHTML = `${Math.max(1, Math.round(dmg))}${head ? '<i>HEAD</i>' : ''}`;
    }
    el.style.left = `${Math.round((Math.random() - 0.5) * 92)}px`;
    el.style.top = `${Math.round(-18 + (Math.random() - 0.5) * 26)}px`;
    host.appendChild(el);
    while (host.children.length > 10) host.removeChild(host.firstChild);
    setTimeout(() => el.remove(), 760);
  }

  clearCombatCallouts() {
    $('kill-banner').classList.remove('show');
    $('streak-banner').classList.remove('show');
    $('dmg-nums').innerHTML = '';
    clearTimeout(this.killBannerTimer);
    clearTimeout(this.streakTimer);
  }

  damageFrom(relAngleRad) {
    const arc = $('damage-arc');
    arc.style.transform = `rotate(${relAngleRad}rad)`;
    arc.classList.remove('show'); void arc.offsetWidth; arc.classList.add('show');
    clearTimeout(this.damageTimer);
    this.damageTimer = setTimeout(() => arc.classList.remove('show'), 900);
    const fx = $('fx-damage');
    fx.classList.add('hit');
    clearTimeout(this.dmgFlashTimer);
    this.dmgFlashTimer = setTimeout(() => fx.classList.remove('hit'), 150);
  }

  resetDamageFx() {
    $('fx-damage').classList.remove('hit', 'low');
    $('damage-arc').classList.remove('show');
    $('hitmarker').classList.remove('show');
  }

  toast(text, ms = 2200) {
    const el = $('toast');
    el.textContent = text; el.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  // ---------------- feed ----------------
  addKill(ev, selfId) {
    const feed = $('killfeed');
    const mine = ev.k === selfId || ev.v === selfId;
    const el = document.createElement('div');
    el.className = `kf${mine ? ' mine' : ''}`;
    const wname = WEAPONS[ev.w]?.short || 'RIFLE';
    const kTeam = ev.kt === 1 ? ' emb' : '';
    const killer = ev.k ? `<span class="k${kTeam}${ev.k === selfId ? ' me' : ''}">${esc(ev.kn.toUpperCase())}</span>` : '';
    const gun = `<span class="gun${ev.hs ? ' hs' : ''}">${ev.hs ? 'HEADSHOT' : esc(wname)}</span>`;
    const victim = `<span class="v${ev.v === selfId ? ' me' : ''}">${esc(ev.vn.toUpperCase())}</span>`;
    el.innerHTML = `${killer}${gun}${victim}`;
    feed.prepend(el);
    while (feed.children.length > 5) feed.removeChild(feed.lastChild);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 520); }, 5600);
  }

  addChat(ev, selfId) {
    const log = $('chat-log');
    const el = document.createElement('div');
    el.className = `chat-line${ev.team === 1 ? ' emb' : ''}`;
    el.innerHTML = `<b>${esc(ev.name)}</b>${esc(ev.text)}`;
    log.appendChild(el);
    while (log.children.length > 6) log.removeChild(log.firstChild);
    setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 650); }, 14000);
  }

  addSystemChat(text) {
    const log = $('chat-log');
    const el = document.createElement('div');
    el.className = 'chat-line sys';
    el.textContent = text;
    log.appendChild(el);
    while (log.children.length > 6) log.removeChild(log.firstChild);
    setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 650); }, 12000);
  }

  clearFeeds() {
    $('killfeed').innerHTML = '';
    $('chat-log').innerHTML = '';
  }

  openChat() {
    if (this.chatOpen) return;
    this.chatOpen = true;
    $('chat-box').classList.remove('hidden');
    $('chat-input').value = '';
    $('chat-input').focus();
    this.cb.onChatOpen?.(true);
  }
  closeChat() {
    if (!this.chatOpen) return;
    this.chatOpen = false;
    $('chat-box').classList.add('hidden');
    $('chat-input').blur();
    this.cb.onChatOpen?.(false);
  }

  // ---------------- scoreboard ----------------
  setScoreboard(show, data) {
    this.scoreboardVisible = show;
    $('scoreboard').classList.toggle('hidden', !show);
    if (show && data) this.renderScoreboard(data);
  }
  renderScoreboard(data) {
    const { roster, selfId, scores } = data;
    $('sb-score-van').textContent = scores[0]; $('sb-score-emb').textContent = scores[1];
    for (const team of [0, 1]) {
      const list = roster.filter((p) => p.team === team).sort((a, b) => (b.kills - a.kills) || (a.deaths - b.deaths) || a.name.localeCompare(b.name));
      const host = $(team === 0 ? 'sb-list-van' : 'sb-list-emb');
      host.innerHTML = list.map((p) => `<div class="sb-row${p.id === selfId ? ' me' : ''}">
        <span class="nm"><i></i>${esc(p.name)}${p.id === selfId ? ' <span class="tag">YOU</span>' : p.bot ? ' <span class="tag">BOT</span>' : ''}</span>
        <span class="k">${p.kills}</span><span class="d">${p.deaths}</span><span class="lat">${p.bot ? 'AI' : (p.ping || 0) + 'ms'}</span>
      </div>`).join('');
    }
  }

  // ---------------- death / respawn ----------------
  showDeath({ killerName, weaponName, headshot, team, preferredGroup }) {
    const overlay = $('death');
    overlay.classList.remove('hidden');
    overlay.classList.toggle('team-0', team === 0);
    overlay.classList.toggle('team-1', team === 1);
    $('death-by').innerHTML = `ELIMINATED BY <b>${esc(String(killerName || 'Unknown').toUpperCase())}</b>${weaponName ? ` · ${esc(weaponName)}` : ''}${headshot ? ' · HEADSHOT' : ''}`;
    $('fx-damage').classList.remove('hit', 'low');
    this.deathBusy = false;
    this.selectedGroup = Number.isInteger(preferredGroup) ? preferredGroup : 0;
    this.renderSpawnCards(team);
    $('respawn-btn').disabled = true;
    $('respawn-btn').querySelector('.btn-label').textContent = 'REDEPLOY';
    $('death-status').textContent = 'PREPARE TO REDEPLOY';
    $('death-count').textContent = Math.ceil(this.deathMax / 1000);
    $('death-ring').style.strokeDashoffset = '0';
    const tips = [
      'TIP · Aim for the head. A marksman round ends a fight in one shot.',
      'TIP · Hold RMB to aim down sights. Spread shrinks and recoil softens.',
      'TIP · Pick a spawn close to the fight, then flank through Cover.',
      'TIP · Health regenerates after five seconds out of enemy fire.',
      'TIP · You spawn with a 3 second shield. It drops when you fire, so pick your shot.',
      'TIP · Press 1, 2 or 3 to switch weapons without leaving the fight.',
    ];
    $('death-tip').textContent = tips[Math.floor(Math.random() * tips.length)];
    this.setScoreboard(false);
    this.updateDeathTimer(this.deathMax);
  }

  renderSpawnCards(team) {
    const host = $('spawn-options');
    host.innerHTML = '';
    const groups = SPAWN_GROUPS[team];
    groups.forEach((g, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'spawn-card' + (idx === this.selectedGroup ? ' selected' : '');
      btn.innerHTML = `<div class="sc-top"><span class="sc-idx">DEPLOY 0${idx + 1}</span><span class="sc-status">OPEN</span></div>
        <b>${esc(g.label)}</b><small>${esc(g.sub)}</small><span class="sc-desc">${esc(SPAWN_DESC[g.poiId] || '')}</span>`;
      btn.addEventListener('click', () => {
        if (this.deathBusy) return;
        this.selectedGroup = idx;
        for (const c of host.querySelectorAll('.spawn-card')) c.classList.toggle('selected', c === btn);
        this.cb.onUiSound?.('click');
      });
      host.appendChild(btn);
    });
  }

  updateDeathTimer(remainingMs) {
    if ($('death').classList.contains('hidden')) return;
    const total = this.deathMax;
    const rem = clamp(remainingMs, 0, total);
    const frac = 1 - rem / total;
    $('death-ring').style.strokeDashoffset = String(169.65 * frac);
    $('death-count').textContent = rem <= 0 ? 'GO' : String(Math.ceil(rem / 1000));
    const ready = rem <= 0;
    if (ready) $('death-status').textContent = this.deathBusy ? 'DEPLOYING…' : 'READY TO REDEPLOY';
    else $('death-status').textContent = 'PREPARE TO REDEPLOY';
    if (!this.deathBusy) $('respawn-btn').disabled = !ready;
  }
  setDeathBusy(busy) {
    this.deathBusy = busy;
    $('respawn-btn').querySelector('.btn-label').textContent = busy ? 'DEPLOYING…' : 'REDEPLOY';
    if (busy) $('respawn-btn').disabled = true;
  }
  hideDeath() {
    $('death').classList.add('hidden');
    this.deathBusy = false;
  }

  // ---------------- match end ----------------
  showMatchEnd({ title, cls, van, emb, sub }) {
    $('match-end').classList.remove('hidden');
    const t = $('me-title'); t.textContent = title; t.className = cls || '';
    $('me-van').textContent = van; $('me-emb').textContent = emb; $('me-sub').textContent = sub;
  }
  updateMatchEndNext(sec) { $('me-next').textContent = Math.max(0, Math.ceil(sec)); }
  hideMatchEnd() { $('match-end').classList.add('hidden'); }

  // ---------------- tactical canvases ----------------
  buildMapBg() {
    const SIZE = 512, half = 185;
    const c = document.createElement('canvas'); c.width = SIZE; c.height = SIZE; const ctx = c.getContext('2d');
    // terrain raster
    const R = 256; const small = document.createElement('canvas'); small.width = R; small.height = R;
    const sctx = small.getContext('2d'); const img = sctx.createImageData(R, R);
    const water = [36, 86, 94], sand = [156, 134, 96], grass = [86, 98, 62], grass2 = [110, 108, 68], rock = [108, 96, 84], snow = [208, 198, 184], dark = [42, 46, 40];
    const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    for (let py = 0; py < R; py++) for (let px = 0; px < R; px++) {
      const wx = (px / R * 2 - 1) * half, wz = (py / R * 2 - 1) * half;
      const h = terrainHeight(wx, wz);
      let col;
      if (h < LAKE.y + 0.25) col = mix3(water, dark, clamp((LAKE.y - h) * 0.06, 0, 0.4));
      else if (h < LAKE.y + 1.9) col = mix3(sand, water, clamp((h - LAKE.y) / 1.9, 0, 1) * 0.45);
      else {
        const n = 0.5 + 0.5 * Math.sin(wx * 0.045) * Math.cos(wz * 0.04);
        col = mix3(grass, grass2, n);
        let pad = 0;
        for (const p of POIS) pad = Math.max(pad, 1 - clamp((Math.hypot(wx - p.x, wz - p.z) - p.r * 0.7) / (p.r * 0.5 + 8), 0, 1));
        col = mix3(col, sand, pad * 0.8);
        if (h > 16) col = mix3(col, rock, clamp((h - 16) / 16, 0, 1));
        if (h > 46) col = mix3(col, snow, clamp((h - 46) / 16, 0, 1) * 0.9);
      }
      const shade = 0.86 + 0.14 * clamp((h + 6) / 30, 0, 1);
      const i = (py * R + px) * 4;
      img.data[i] = col[0] * shade; img.data[i + 1] = col[1] * shade; img.data[i + 2] = col[2] * shade; img.data[i + 3] = 255;
    }
    sctx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(small, 0, 0, SIZE, SIZE);
    const P = (x, z) => [((x + half) / (2 * half)) * SIZE, ((z + half) / (2 * half)) * SIZE];

    // roads
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const r of ROADS) {
      const line = sampleRoad(r.pts, 6);
      ctx.beginPath();
      line.forEach(([x, z], i) => { const [px, py] = P(x, z); if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); });
      ctx.strokeStyle = 'rgba(34,30,26,0.55)'; ctx.lineWidth = 9; ctx.stroke();
    }
    for (const r of ROADS) {
      const line = sampleRoad(r.pts, 6);
      ctx.beginPath();
      line.forEach(([x, z], i) => { const [px, py] = P(x, z); if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); });
      ctx.strokeStyle = 'rgba(212,185,136,0.9)'; ctx.lineWidth = 5; ctx.stroke();
    }
    // structures
    for (const s of STRUCTURES) {
      if (s.kind === 'boat') continue;
      const { wx, wz } = footprint(s);
      const [px, py] = P(s.x - wx / 2, s.z - wz / 2);
      const w = (wx / (2 * half)) * SIZE, h = (wz / (2 * half)) * SIZE;
      ctx.fillStyle = s.kind === 'pier' ? 'rgba(130,102,68,0.9)' : 'rgba(28,26,25,0.78)';
      ctx.fillRect(px, py, Math.max(2, w), Math.max(2, h));
    }
    // POI areas + labels
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const p of POIS) {
      const [px, py] = P(p.x, p.z);
      const rr = (p.r / (2 * half)) * SIZE;
      const col = p.team === 0 ? '79,220,255' : p.team === 1 ? '255,122,69' : '255,180,84';
      ctx.beginPath(); ctx.arc(px, py, rr, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${col},0.10)`; ctx.fill();
      ctx.strokeStyle = `rgba(${col},0.55)`; ctx.lineWidth = 2; ctx.setLineDash([6, 5]); ctx.stroke(); ctx.setLineDash([]);
      ctx.font = '700 19px "Barlow Condensed", "Arial Narrow", sans-serif';
      ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(7,10,13,0.85)';
      const label = p.name.toUpperCase();
      ctx.strokeText(label, px, py - rr - 12); ctx.fillStyle = '#f4eee2'; ctx.fillText(label, px, py - rr - 12);
      ctx.beginPath(); ctx.arc(px, py, 4, 0, Math.PI * 2); ctx.fillStyle = `rgb(${col})`; ctx.fill();
    }
    // soft vignette edges
    const vg = ctx.createRadialGradient(SIZE / 2, SIZE / 2, SIZE * 0.3, SIZE / 2, SIZE / 2, SIZE * 0.72);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, SIZE, SIZE);
    this.mapBg = c;
    this.mapHalf = half;
  }

  drawTactical({ x, z, yaw, players, selfId, team, time, adWall }) {
    // ---- zone detection
    const zone = findZone(x, z);
    const zoneId = zone ? zone.id : null;
    if (zoneId !== this.lastZoneId && adWall) {
      this.lastZoneId = zoneId;
      if (zone) {
        const toast = $('zone-toast');
        toast.querySelector('span').textContent = zone.name.toUpperCase();
        toast.querySelector('small').textContent = zone.sub;
        toast.classList.add('show');
        clearTimeout(this.zoneTimer);
        this.zoneTimer = setTimeout(() => toast.classList.remove('show'), 3200);
      }
    }
    $('zone-name').textContent = zone ? zone.name.toUpperCase() : 'OPEN WILDS';
    $('zone-sub').textContent = zone ? zone.sub : 'SECTOR 07 · NO MAN’S LAND';

    // ---- minimap
    const mm = $('minimap'), mctx = mm.getContext('2d');
    const W = mm.width, half = this.mapHalf;
    const M = (wx, wz) => [((wx + half) / (2 * half)) * W, ((wz + half) / (2 * half)) * W];
    mctx.clearRect(0, 0, W, W);
    mctx.save();
    mctx.beginPath(); mctx.arc(W / 2, W / 2, W / 2, 0, Math.PI * 2); mctx.clip();
    mctx.drawImage(this.mapBg, 0, 0, W, W);
    const [sx, sy] = M(x, z);
    // view cone
    mctx.save(); mctx.translate(sx, sy); mctx.rotate(-yaw);
    const grad = mctx.createLinearGradient(0, 0, 0, -74);
    grad.addColorStop(0, 'rgba(255,255,255,0.34)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
    mctx.fillStyle = grad; mctx.beginPath(); mctx.moveTo(0, 0); mctx.lineTo(-40, -72); mctx.lineTo(40, -72); mctx.closePath(); mctx.fill();
    mctx.restore();
    // entity dots
    for (const p of players) {
      if (p.id === selfId || !p.alive) continue;
      const [px, py] = M(p.x, p.z);
      const ally = p.team === team;
      mctx.beginPath(); mctx.arc(px, py, ally ? 4.5 : 5, 0, Math.PI * 2);
      mctx.fillStyle = ally ? '#5fe3ff' : '#ff6a45';
      mctx.fill();
      mctx.lineWidth = 2; mctx.strokeStyle = 'rgba(5,8,11,0.85)'; mctx.stroke();
      if (!ally) { mctx.beginPath(); mctx.arc(px, py, 8.5, 0, Math.PI * 2); mctx.strokeStyle = 'rgba(255,106,69,0.35)'; mctx.lineWidth = 1.5; mctx.stroke(); }
    }
    // self arrow
    mctx.save(); mctx.translate(sx, sy); mctx.rotate(-yaw);
    mctx.beginPath(); mctx.moveTo(0, -11); mctx.lineTo(7.5, 8); mctx.lineTo(0, 4); mctx.lineTo(-7.5, 8); mctx.closePath();
    mctx.fillStyle = '#ffffff'; mctx.fill();
    mctx.strokeStyle = 'rgba(5,8,11,0.9)'; mctx.lineWidth = 2.5; mctx.stroke();
    mctx.restore();
    // sweep ring
    const sweep = (time * 0.35) % (Math.PI * 2);
    mctx.beginPath(); mctx.arc(W / 2, W / 2, W * 0.46, sweep, sweep + 0.5);
    mctx.strokeStyle = 'rgba(255,180,84,0.30)'; mctx.lineWidth = 2; mctx.stroke();
    mctx.restore();

    // ---- compass
    const cvs = $('compass'), ctx = cvs.getContext('2d');
    const CW = cvs.width, CH = cvs.height, cx = CW / 2, ppd = 5.0;
    ctx.clearRect(0, 0, CW, CH);
    const bearing = ((-yaw * 180 / Math.PI) % 360 + 360) % 360;
    const bg = ctx.createLinearGradient(0, 0, CW, 0);
    bg.addColorStop(0, 'rgba(6,9,12,0)'); bg.addColorStop(0.16, 'rgba(6,9,12,0.5)'); bg.addColorStop(0.84, 'rgba(6,9,12,0.5)'); bg.addColorStop(1, 'rgba(6,9,12,0)');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, CW, CH);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const start = Math.floor((bearing - 64) / 5) * 5;
    for (let d = start; d <= bearing + 64; d += 5) {
      const diff = d - bearing, px = cx + diff * ppd;
      if (Math.abs(diff) > 62) continue;
      const dd = ((d % 360) + 360) % 360;
      const fade = 1 - Math.pow(Math.abs(diff) / 64, 2.2);
      const major = dd % 45 === 0, mid = dd % 15 === 0;
      ctx.globalAlpha = fade;
      ctx.strokeStyle = major ? '#ffd9a0' : mid ? 'rgba(243,237,226,0.85)' : 'rgba(243,237,226,0.42)';
      ctx.lineWidth = major ? 3 : mid ? 2 : 1.4;
      ctx.beginPath(); ctx.moveTo(px, major ? 34 : mid ? 38 : 42); ctx.lineTo(px, 47); ctx.stroke();
      if (major) {
        const card = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' }[Math.round(dd) % 360];
        ctx.font = `${card.length === 1 ? '800 25px' : '700 18px'} "Barlow Condensed", sans-serif`;
        ctx.fillStyle = card === 'N' ? '#ffb454' : '#f4eee2';
        ctx.fillText(card || '', px, card.length === 1 ? 19 : 21);
      } else if (dd % 30 === 0) {
        ctx.font = '600 13px "Rajdhani", sans-serif'; ctx.fillStyle = 'rgba(243,237,226,0.55)';
        ctx.fillText(String(dd), px, 19);
      }
    }
    // POI markers
    for (const p of POIS) {
      const dx = p.x - x, dz = p.z - z;
      const dist = Math.hypot(dx, dz);
      if (dist > 260) continue;
      const pb = ((Math.atan2(dx, -dz) * 180 / Math.PI) + 360) % 360;
      const rel = wrapDeg(pb - bearing);
      if (Math.abs(rel) > 50) continue;
      const px = cx + rel * ppd;
      const col = p.team === 0 ? '#4fdcff' : p.team === 1 ? '#ff7a45' : '#ffb454';
      ctx.globalAlpha = clamp(1 - Math.abs(rel) / 56, 0.15, 1);
      ctx.save(); ctx.translate(px, 33); ctx.rotate(Math.PI / 4);
      ctx.fillStyle = col; ctx.fillRect(-4.5, -4.5, 9, 9);
      ctx.strokeStyle = 'rgba(6,9,12,0.8)'; ctx.lineWidth = 1.5; ctx.strokeRect(-4.5, -4.5, 9, 9);
      ctx.restore();
      ctx.font = '700 11.5px "Barlow Condensed", sans-serif'; ctx.fillStyle = col;
      ctx.fillText(`${p.name.toUpperCase()} ${Math.round(dist)}m`, px, 52);
    }
    // center caret
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#ffb454'; ctx.beginPath(); ctx.moveTo(cx, 30); ctx.lineTo(cx - 5, 24); ctx.lineTo(cx + 5, 24); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,180,84,0.5)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(cx, 4); ctx.lineTo(cx, 22); ctx.stroke();
    ctx.globalAlpha = 1;
  }
}
