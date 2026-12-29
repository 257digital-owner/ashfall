// Fully synthesized WebAudio soundscape: gunfire, impacts, footsteps, wind, UI cues.
export class GameAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.volume = 0.7;
    this.noise = null;
    this.ambientStarted = false;
    this.lastStep = 0;
  }

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 20; comp.ratio.value = 5; comp.attack.value = 0.003; comp.release.value = 0.22;
    this.master.connect(comp).connect(this.ctx.destination);
    // 2 second noise buffer
    const len = this.ctx.sampleRate * 2;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noise = buf;
    this.startAmbient();
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.03);
  }

  get t() { return this.ctx ? this.ctx.currentTime : 0; }

  startAmbient() {
    if (this.ambientStarted || !this.ctx) return;
    this.ambientStarted = true;
    // desert wind = filtered noise with a slow moving filter
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise; src.loop = true;
    const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420; lp.Q.value = 0.5;
    const bp = this.ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 780; bp.Q.value = 0.7;
    const g1 = this.ctx.createGain(); g1.gain.value = 0.055;
    const g2 = this.ctx.createGain(); g2.gain.value = 0.012;
    src.connect(lp).connect(g1).connect(this.master);
    src.connect(bp).connect(g2).connect(this.master);
    src.start();
    const lfo = this.ctx.createOscillator(); lfo.frequency.value = 0.08;
    const lg = this.ctx.createGain(); lg.gain.value = 140;
    lfo.connect(lg).connect(lp.frequency); lfo.start();
    const lfo2 = this.ctx.createOscillator(); lfo2.frequency.value = 0.13;
    const lg2 = this.ctx.createGain(); lg2.gain.value = 0.02;
    lfo2.connect(lg2).connect(g1.gain); lfo2.start();
  }

  out(pan = 0, gain = 1) {
    const g = this.ctx.createGain(); g.gain.value = gain;
    if (pan && this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan));
      g.connect(p).connect(this.master);
    } else g.connect(this.master);
    return g;
  }

  noiseHit(dest, time, dur, { type = 'bandpass', freq = 1200, q = 0.7, gain = 0.4, freqEnd = null, attack = 0.002 }) {
    const src = this.ctx.createBufferSource(); src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = this.ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, time); f.Q.value = q;
    if (freqEnd) f.frequency.exponentialRampToValueAtTime(freqEnd, time + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.exponentialRampToValueAtTime(gain, time + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    src.connect(f).connect(g).connect(dest);
    src.start(time, Math.random() * 1.5); src.stop(time + dur + 0.05);
  }

  tone(dest, time, f0, f1, dur, gain = 0.2, type = 'sine', attack = 0.003) {
    const o = this.ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, time);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), time + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.exponentialRampToValueAtTime(gain, time + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    o.connect(g).connect(dest);
    o.start(time); o.stop(time + dur + 0.03);
  }

  playShot(weapon, { own = false, dist = 0, pan = 0 } = {}) {
    if (!this.ctx) return;
    const t = this.t;
    const atten = own ? 1 : Math.max(0.1, 1 / (1 + dist * 0.032));
    const dest = this.out(own ? 0 : pan, own ? 0.85 : atten * 0.8);
    if (weapon === 'rifle') {
      this.noiseHit(dest, t, 0.14, { type: 'bandpass', freq: 1500, q: 0.65, gain: 0.55, freqEnd: 500 });
      this.tone(dest, t, 150, 48, 0.15, 0.5, 'triangle');
      this.noiseHit(dest, t, 0.035, { type: 'highpass', freq: 2800, q: 0.8, gain: 0.26 });
    } else if (weapon === 'marksman') {
      this.noiseHit(dest, t, 0.3, { type: 'lowpass', freq: 2100, q: 0.7, gain: 0.85, freqEnd: 260 });
      this.tone(dest, t, 110, 32, 0.34, 0.75, 'triangle');
      this.noiseHit(dest, t, 0.045, { type: 'highpass', freq: 3200, q: 0.8, gain: 0.35 });
      // rolling echo
      this.noiseHit(this.out(own ? 0.15 : -pan * 0.4, atten * 0.35), t + 0.16, 0.4, { type: 'bandpass', freq: 420, q: 0.4, gain: 0.22, freqEnd: 140, attack: 0.03 });
    } else {
      this.noiseHit(dest, t, 0.09, { type: 'bandpass', freq: 2100, q: 0.7, gain: 0.42, freqEnd: 800 });
      this.tone(dest, t, 190, 70, 0.075, 0.32, 'triangle');
      this.noiseHit(dest, t, 0.018, { type: 'highpass', freq: 3500, q: 0.6, gain: 0.16 });
    }
  }

  playEmpty() {
    if (!this.ctx) return; const t = this.t; const d = this.out(0, 0.5);
    this.noiseHit(d, t, 0.025, { type: 'highpass', freq: 2400, gain: 0.3 });
  }

  playReload(weapon) {
    if (!this.ctx) return; const t = this.t; const d = this.out(0, 0.6);
    const long = weapon === 'marksman';
    this.noiseHit(d, t + 0.08, 0.04, { type: 'bandpass', freq: 1900, q: 2, gain: 0.35 });
    this.tone(d, t + 0.08, 420, 180, 0.05, 0.12, 'square');
    this.noiseHit(d, t + (long ? 1.25 : 1.0), 0.05, { type: 'bandpass', freq: 1300, q: 2, gain: 0.4 });
    this.noiseHit(d, t + (long ? 1.9 : 1.45), 0.045, { type: 'bandpass', freq: 2300, q: 2.4, gain: 0.5 });
    this.tone(d, t + (long ? 1.9 : 1.45), 660, 320, 0.05, 0.14, 'square');
    this.noiseHit(d, t + (long ? 2.2 : 1.75), 0.035, { type: 'highpass', freq: 2800, gain: 0.32 });
  }

  playHit(head = false) {
    if (!this.ctx) return; const t = this.t; const d = this.out(0, 0.75);
    this.tone(d, t, head ? 1750 : 1150, head ? 1200 : 760, 0.06, 0.22, 'triangle');
    if (head) this.noiseHit(d, t, 0.03, { type: 'highpass', freq: 4200, gain: 0.14 });
  }

  playShieldHit() {
    if (!this.ctx) return; const t = this.t; const d = this.out(0, 0.6);
    this.tone(d, t, 1320, 980, 0.07, 0.16, 'sine');
    this.noiseHit(d, t, 0.035, { type: 'highpass', freq: 3600, gain: 0.12 });
  }

  playKill(head = false) {
    if (!this.ctx) return; const t = this.t; const d = this.out(0, 0.8);
    this.tone(d, t, 520, 520, 0.07, 0.2, 'triangle');
    this.tone(d, t + 0.075, head ? 980 : 780, head ? 980 : 780, 0.14, 0.22, 'triangle');
  }

  playStreak(tier = 2) {
    if (!this.ctx) return; const t = this.t; const d = this.out(0, 0.75);
    const notes = tier >= 3 ? [523, 659, 784, 1047] : [660, 880];
    notes.forEach((f, i) => {
      this.tone(d, t + i * 0.07, f, f * 1.01, 0.24, 0.2, 'triangle', 0.008);
      this.tone(d, t + i * 0.07, f / 2, f / 2, 0.22, 0.09, 'sine', 0.008);
    });
  }

  playHurt() {
    if (!this.ctx) return; const t = this.t; const d = this.out(0, 0.9);
    this.noiseHit(d, t, 0.14, { type: 'lowpass', freq: 520, q: 0.6, gain: 0.45, freqEnd: 180 });
    this.tone(d, t, 85, 48, 0.18, 0.32, 'sine');
  }

  playStep(run = false) {
    if (!this.ctx) return; const t = this.t;
    if (t - this.lastStep < 0.24) return; this.lastStep = t;
    const d = this.out((Math.random() - 0.5) * 0.25, run ? 0.4 : 0.28);
    this.noiseHit(d, t, 0.07, { type: 'lowpass', freq: 560 + Math.random() * 240, q: 0.8, gain: 0.26, freqEnd: 160 });
    this.tone(d, t, 95, 55, 0.06, 0.1, 'sine');
  }

  playJump() {
    if (!this.ctx) return; const t = this.t; const d = this.out(0, 0.35);
    this.noiseHit(d, t, 0.09, { type: 'bandpass', freq: 480, gain: 0.22, freqEnd: 900 });
  }

  playLand() {
    if (!this.ctx) return; const t = this.t; const d = this.out(0, 0.5);
    this.noiseHit(d, t, 0.1, { type: 'lowpass', freq: 320, gain: 0.34, freqEnd: 120 });
    this.tone(d, t, 80, 42, 0.1, 0.2, 'sine');
  }

  playUi(kind = 'click') {
    if (!this.ctx) return; const t = this.t; const d = this.out(0, 0.45);
    if (kind === 'deploy') {
      this.tone(d, t, 190, 420, 0.16, 0.2, 'triangle');
      this.noiseHit(d, t, 0.25, { type: 'bandpass', freq: 500, q: 0.6, gain: 0.22, freqEnd: 1800, attack: 0.06 });
      this.tone(d, t + 0.18, 520, 780, 0.18, 0.12, 'triangle');
    } else {
      this.tone(d, t, 760, 560, 0.045, 0.12, 'triangle');
    }
  }

  playSpawn() {
    if (!this.ctx) return; const t = this.t; const d = this.out(0, 0.6);
    this.noiseHit(d, t, 0.35, { type: 'bandpass', freq: 300, q: 0.6, gain: 0.28, freqEnd: 1600, attack: 0.08 });
    this.tone(d, t, 240, 480, 0.3, 0.13, 'sine');
  }

  playMatch(win) {
    if (!this.ctx) return; const t = this.t; const d = this.out(0, 0.7);
    const notes = win ? [392, 523, 659, 784] : [392, 349, 294, 220];
    notes.forEach((f, i) => {
      this.tone(d, t + i * 0.16, f, f, 0.5, 0.16, 'triangle', 0.02);
      this.tone(d, t + i * 0.16, f / 2, f / 2, 0.5, 0.08, 'sine', 0.02);
    });
  }
}
