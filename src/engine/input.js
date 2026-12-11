// Keyboard, mouse (virtual aim cursor) and touch input, read once per frame.

export class Input {
  constructor(target) {
    this.target = target;
    this.keys = new Set();
    this.pressed = new Set(); // keys that went down since the last frame
    this.mouse = { x: 0, y: 0, down: [false, false, false] };
    this.clicked = [false, false, false];
    // Virtual aim cursor, -1..1 on each axis relative to the screen centre.
    this.aim = { x: 0, y: 0 };
    this.pointerLocked = false;
    this.touch = { active: false, stick: { x: 0, y: 0 }, fire: false, missile: false, boost: false };
    this.enabled = true;
    this.mouseAim = true;
    this.sensitivity = 1;

    addEventListener('keydown', (e) => {
      if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code) && this.enabled) e.preventDefault();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); this.mouse.down = [false, false, false]; });

    target.addEventListener('mousedown', (e) => {
      this.mouse.down[e.button] = true;
      this.clicked[e.button] = true;
    });
    addEventListener('mouseup', (e) => { this.mouse.down[e.button] = false; });
    target.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('mousemove', (e) => {
      if (this.pointerLocked) {
        const k = 0.0016 * this.sensitivity;
        this.aim.x = clampDisc(this.aim.x + e.movementX * k, this.aim.y);
        this.aim.y = clampDisc(this.aim.y + e.movementY * k * (innerWidth / innerHeight), this.aim.x, true);
      } else {
        this.mouse.x = (e.clientX / innerWidth) * 2 - 1;
        this.mouse.y = (e.clientY / innerHeight) * 2 - 1;
      }
    });
    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === target;
    });
  }

  requestLock() {
    if (this.pointerLocked || !this.target.requestPointerLock) return;
    try {
      const p = this.target.requestPointerLock({ unadjustedMovement: true });
      if (p && p.catch) p.catch(() => {
        // Some browsers refuse unadjustedMovement; others refuse any lock without a click. Both are fine:
        // the next click on the canvas asks again.
        try { const q = this.target.requestPointerLock(); if (q && q.catch) q.catch(() => {}); } catch { /* ignore */ }
      });
    } catch { /* not allowed right now */ }
  }

  releaseLock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  /** Without pointer lock the aim follows the cursor directly. */
  update() {
    if (!this.pointerLocked && this.mouseAim && !this.touch.active) {
      this.aim.x = this.mouse.x;
      this.aim.y = this.mouse.y;
    }
  }

  down(code) { return this.enabled && this.keys.has(code); }
  hit(code) { return this.enabled && this.pressed.has(code); }

  endFrame() {
    this.pressed.clear();
    this.clicked[0] = this.clicked[1] = this.clicked[2] = false;
  }
}

function clampDisc(v) { return Math.max(-1, Math.min(1, v)); }
