// Looking round with the mouse. V hands the camera to the mouse, V again (or Esc) hands it back, and the view swings
// home to the road.
const PER_PIXEL = .0024;
const clamp = (v: number, a: number) => Math.min(a, Math.max(-a, v));

export class MouseLook {
  /** Radians away from the normal view: + = right, + = up. */
  yaw = 0;
  pitch = 0;
  /** The mouse steers the camera. */
  on = false;

  attach(target: HTMLElement): this {
    addEventListener('keydown', (e) => {
      if (e.code !== 'KeyV' || e.repeat) return;
      this.on = !this.on;
      // the pointer is only hidden and held so that it cannot run into the edge; where a browser refuses, looking works all the same
      if (this.on) void Promise.resolve(target.requestPointerLock?.()).catch(() => {});
      else if (document.pointerLockElement) document.exitPointerLock();
    });
    document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement) this.on = false; });
    addEventListener('mousemove', (e) => this.move(e.movementX, e.movementY));
    return this;
  }

  move(x: number, y: number): void {
    if (!this.on) return;
    // a browser now and then reports one huge jump while it catches the pointer
    this.yaw = clamp(this.yaw + clamp(x, 200) * PER_PIXEL, 2.6);
    this.pitch = clamp(this.pitch - clamp(y, 200) * PER_PIXEL, .8);
  }

  update(dt: number): void {
    if (this.on) return;
    const keep = Math.exp(-dt * 7);
    this.yaw *= keep;
    this.pitch *= keep;
  }
}
