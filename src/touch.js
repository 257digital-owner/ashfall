// Touch controls for phones and tablets. They feed the same input state as the mouse and keyboard.

const $ = (id) => document.getElementById(id);
const forced = new URLSearchParams(location.search).get('touch');
function isTouchScreen() {
  try {
    return window.matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0 && !window.matchMedia('(pointer: fine)').matches);
  } catch { return false; }
}
// True when controls should use touch: forced by URL, or a touch-first device.
export const touchWanted = () => forced === '1' || (forced !== '0' && isTouchScreen());

export class TouchControls {
  constructor(cb) {
    this.cb = cb;
    this.root = $('touch-ui');
    this.joy = $('touch-joy');
    this.knob = $('touch-knob');
    this.lookEl = $('touch-look');
    this.enabled = false;
    this.visible = false;
    this.joyState = { id: null, cx: 0, cy: 0, max: 40 };
    this.lookState = { id: null, x: 0, y: 0 };
    this.crouchOn = false;
    this.aimOn = false;
    this.scoresOn = false;
    this.holds = [];

    if (touchWanted()) this.enable();
    if (forced !== '0') {
      // Hybrid devices: switch on as soon as a finger touches the screen.
      window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') this.enable(); }, { capture: true, passive: true });
    }
    this.bind();
  }

  get active() { return this.enabled; }

  enable() {
    if (this.enabled) return;
    this.enabled = true;
    document.body.classList.add('touch');
  }

  bind() {
    // ---- movement stick
    const joyStart = (e) => {
      if (!this.enabled || this.joyState.id !== null) return;
      e.preventDefault(); e.stopPropagation();
      const r = this.joy.getBoundingClientRect();
      this.joyState.id = e.pointerId;
      this.joyState.cx = r.left + r.width / 2;
      this.joyState.cy = r.top + r.height / 2;
      this.joyState.max = r.width * 0.3;
      try { this.joy.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      this.joy.classList.add('active');
      this.moveJoy(e.clientX, e.clientY);
    };
    this.joy.addEventListener('pointerdown', joyStart);
    this.joy.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.joyState.id) return;
      e.preventDefault();
      this.moveJoy(e.clientX, e.clientY);
    });
    const joyEnd = (e) => {
      if (e.pointerId !== this.joyState.id) return;
      this.joyState.id = null;
      this.joy.classList.remove('active');
      this.knob.style.transform = '';
      this.cb.onMove?.({ f: 0, s: 0, sprint: false });
    };
    this.joy.addEventListener('pointerup', joyEnd);
    this.joy.addEventListener('pointercancel', joyEnd);
    this.joy.addEventListener('lostpointercapture', joyEnd);

    // ---- look area (right side of the screen)
    this.lookEl.addEventListener('pointerdown', (e) => {
      if (!this.enabled || this.lookState.id !== null) return;
      e.preventDefault();
      this.lookState.id = e.pointerId;
      this.lookState.x = e.clientX; this.lookState.y = e.clientY;
      try { this.lookEl.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    });
    this.lookEl.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.lookState.id) return;
      e.preventDefault();
      const dx = e.clientX - this.lookState.x, dy = e.clientY - this.lookState.y;
      this.lookState.x = e.clientX; this.lookState.y = e.clientY;
      this.cb.onLook?.(dx, dy);
    });
    const lookEnd = (e) => { if (e.pointerId === this.lookState.id) this.lookState.id = null; };
    this.lookEl.addEventListener('pointerup', lookEnd);
    this.lookEl.addEventListener('pointercancel', lookEnd);
    this.lookEl.addEventListener('lostpointercapture', lookEnd);

    // ---- press-and-hold buttons
    const hold = (el, onDown, onUp) => {
      let id = null;
      el.addEventListener('pointerdown', (e) => {
        if (!this.enabled || id !== null) return;
        e.preventDefault(); e.stopPropagation();
        id = e.pointerId;
        try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        el.classList.add('down');
        onDown();
      });
      const end = (e) => {
        if (e.pointerId !== id) return;
        id = null;
        el.classList.remove('down');
        onUp();
      };
      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
      el.addEventListener('lostpointercapture', end);
      el.addEventListener('contextmenu', (e) => e.preventDefault());
      this.holds.push({ el, clear: () => { if (id !== null) { id = null; el.classList.remove('down'); onUp(); } } });
    };
    hold($('touch-fire'), () => this.cb.onFire?.(true), () => this.cb.onFire?.(false));

    // ---- tap buttons
    const tap = (el, fn) => {
      el.addEventListener('pointerdown', (e) => {
        if (!this.enabled) return;
        e.preventDefault(); e.stopPropagation();
        el.classList.add('down');
        fn(el);
      });
      const up = () => el.classList.remove('down');
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('pointerleave', up);
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    };
    this.aimEl = $('touch-aim');
    tap(this.aimEl, (el) => {
      this.aimOn = !this.aimOn;
      el.classList.toggle('active', this.aimOn);
      this.cb.onAim?.(this.aimOn);
    });
    tap($('touch-jump'), () => this.cb.onJump?.());
    tap($('touch-reload'), () => this.cb.onReload?.());
    this.crouchEl = $('touch-crouch');
    tap(this.crouchEl, (el) => {
      this.crouchOn = !this.crouchOn;
      el.classList.toggle('active', this.crouchOn);
      el.querySelector('b').textContent = this.crouchOn ? 'STAND' : 'CROUCH';
      this.cb.onCrouch?.(this.crouchOn);
    });
    for (const b of document.querySelectorAll('#touch-weapons [data-w]')) {
      tap(b, () => { this.setWeapon(b.dataset.w); this.cb.onWeapon?.(b.dataset.w); });
    }
    this.scoresEl = $('touch-scores');
    tap(this.scoresEl, () => this.setScores(this.cb.onScores?.()));
    tap($('touch-chat'), () => this.cb.onChat?.());
    tap($('touch-pause'), () => this.cb.onPause?.());

    document.addEventListener('contextmenu', (e) => { if (this.enabled && this.visible) e.preventDefault(); });
  }

  moveJoy(x, y) {
    const dx = x - this.joyState.cx, dy = y - this.joyState.cy;
    const dist = Math.hypot(dx, dy), max = this.joyState.max;
    const cl = Math.min(1, dist / max);
    const nx = dist > 0 ? dx / dist : 0, ny = dist > 0 ? dy / dist : 0;
    this.knob.style.transform = `translate(${(nx * cl * max).toFixed(1)}px, ${(ny * cl * max).toFixed(1)}px)`;
    if (cl < 0.2) { this.cb.onMove?.({ f: 0, s: 0, sprint: false }); return; }
    this.cb.onMove?.({ f: -ny * cl, s: nx * cl, sprint: cl > 0.86 && -ny > 0.55 });
  }

  setVisible(on) {
    on = !!on;
    if (on === this.visible) return;
    this.visible = on;
    this.root.classList.toggle('hidden', !on);
    if (!on) this.reset();
  }

  setWeapon(id) {
    for (const b of document.querySelectorAll('#touch-weapons [data-w]')) b.classList.toggle('active', b.dataset.w === id);
  }

  setScores(on) {
    this.scoresOn = !!on;
    this.scoresEl.classList.toggle('active', this.scoresOn);
  }

  reset() {
    if (this.joyState.id !== null) {
      this.joyState.id = null;
      this.joy.classList.remove('active');
      this.knob.style.transform = '';
    }
    this.lookState.id = null;
    for (const h of this.holds) h.clear();
    this.aimOn = false;
    this.aimEl.classList.remove('active');
    this.crouchOn = false;
    this.crouchEl.classList.remove('active');
    this.crouchEl.querySelector('b').textContent = 'CROUCH';
    this.cb.onMove?.({ f: 0, s: 0, sprint: false });
    this.cb.onAim?.(false);
    this.cb.onCrouch?.(false);
    this.cb.onClearInput?.();
  }
}
