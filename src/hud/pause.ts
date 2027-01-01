// The pause: P, Esc, Start on the gamepad or the button at the top left stop the game, and the same start it again.
// The last picture stays on the screen under a veil; nothing is worked out or drawn meanwhile.

/** Keys that would work switches of the car or hand the camera to the mouse. */
const DEAF = /^(KeyV|KeyH|Digit\d|Comma|Period)$/;

export class Pause {
  on = false;
  /** Called with every change. */
  changed: (on: boolean) => void = () => {};
  private asked = false;
  private readonly button = document.createElement('button');
  private readonly veil = document.createElement('div');

  constructor(parent: HTMLElement, corner: Element) {
    this.button.className = 'pg-pause';
    this.button.title = 'Pause (P)';
    this.button.setAttribute('aria-label', 'Pause');
    this.button.textContent = 'PAUSE';
    this.veil.id = 'pause';
    this.veil.hidden = true;
    this.veil.innerHTML = '<div class="pause-title">PAUSED</div><button>RESUME</button><div class="pause-sub"><kbd>P</kbd> or <kbd>Esc</kbd></div>';
    const resume = this.veil.querySelector('button')!;
    for (const b of [this.button, resume]) {
      b.tabIndex = -1;
      b.addEventListener('click', () => { this.asked = true; });
    }
    // no focus, or Space (the handbrake) would press it; and no click on a switch behind it
    for (const e of [this.button, this.veil]) e.addEventListener('mousedown', (m) => { m.preventDefault(); m.stopPropagation(); });
    addEventListener('keydown', (e) => { if (this.on && DEAF.test(e.code)) e.stopImmediatePropagation(); }, true);
    corner.appendChild(this.button);
    parent.appendChild(this.veil);
  }

  /** Once a frame, `pressed`: the key or Start was. Returns whether the game stands still. */
  poll(pressed: boolean): boolean {
    const turn = pressed || this.asked;
    this.asked = false;
    if (turn) {
      this.on = !this.on;
      this.veil.hidden = !this.on;
      this.changed(this.on);
    }
    return this.on;
  }
}
