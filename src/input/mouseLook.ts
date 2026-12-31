// Looking round with the mouse. A click into the game catches the pointer (Esc lets it go); while the car drives and the
// mouse rests, the eyes drift back to the road.
const PER_PIXEL = .0024, REST = 1.4, DRIVING_KMH = 12;
const clamp = (v: number, a: number) => Math.min(a, Math.max(-a, v));

export class MouseLook {
  /** Radians away from the normal view: + = right, + = up. */
  yaw = 0;
  pitch = 0;
  private idle = 0;

  /** Listen to a page's mouse: caught by a click, or simply dragged where the browser won't let go of it. */
  attach(target: HTMLElement): this {
    target.addEventListener('click', () => {
      if (document.pointerLockElement !== target) void Promise.resolve(target.requestPointerLock?.()).catch(() => {});
    });
    addEventListener('mousemove', (e) => {
      if (document.pointerLockElement === target || (e.buttons & 1)) this.move(e.movementX, e.movementY);
    });
    return this;
  }

  move(x: number, y: number): void {
    // a browser now and then reports one huge jump while it catches the pointer
    this.yaw = clamp(this.yaw + clamp(x, 200) * PER_PIXEL, 2.6);
    this.pitch = clamp(this.pitch - clamp(y, 200) * PER_PIXEL, .8);
    this.idle = 0;
  }

  update(dt: number, speedKmh: number): void {
    this.idle += dt;
    if (this.idle < REST || Math.abs(speedKmh) < DRIVING_KMH) return;
    const keep = Math.exp(-dt * 3.2);
    this.yaw *= keep;
    this.pitch *= keep;
  }
}
