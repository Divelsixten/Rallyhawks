// The menus over a stage run (the original's ARallyHUD panels): the loading curtain and card, the pause menu
// (resume, restart, recover +5 s, settings, quit), the settings and the results (time, penalties, total, best,
// new best; restart / choose another stage / main menu). Esc or the gamepad's Start pauses; while a panel is open
// the menu reads the keys and the car doesn't.
import { formatTime } from '../game/stageRun';
import { formatGap, ordinal, type TableRow } from '../game/career';
import { MenuController, Row, controlsHint, el, firstPad, label, panel, setScale, spacer, table, u, type Screen } from './ui';
import { settingsScreen, type SettingsHost } from './settingsPanel';
import { busy, handOff, setBusyText, takeBoot } from './busy';

/** The longest the curtain waits for auto quality to settle (s). */
const HOLD_MAX_S = 14;

export interface CurtainCfg {
  warmup_min_s: number;
  warmup_max_s: number;
  warmup_frame_ms: number;
  warmup_stable_frames: number;
  curtain_fade_s: number;
}

export interface ResultsInfo {
  /** "finland · harjunkulma · forward" */
  sub: string;
  dnf: boolean;
  reason: string;
  clock: number;
  penalties: number;
  recovers: number;
  total: number;
  /** Quick stage / time attack, not a retirement: the best-time line. */
  best: { prev: number; newBest: boolean } | null;
  /** Career: the stage's classification with the rivals, the rally's so far, which stage of how many. */
  career?: { stageRows: TableRow[]; rallyRows: TableRow[]; index: number; count: number; rallyOver: boolean } | null;
  /** Quick stage / time attack: the rival ghosts that raced, with the player (names, times, dnf, driver index). */
  rivals?: { name: string; time: number; dnf: boolean; driver: number }[] | null;
  /** Multiplayer: live/final room standings with colors and finish state. */
  mpStandings?: { id: string; name: string; color: string; position: number; progress: number; finished: boolean; finishTime: number | null; dnf: boolean; gap: number; isMe: boolean }[] | null;
}

export interface StageMenuHooks {
  /** "harjunkulma · finland · forward" for the pause panel. */
  sub: string;
  controls: [string, string, string][];
  /** quick / attack get "choose another stage"; multiplayer returns to lobby; career continues. */
  mode: 'quick' | 'attack' | 'career' | 'multiplayer' | 'dev';
  /** Career: restarts left this season (a restart uses one; none left = the row is locked). */
  restartsLeft?: () => number;
  restartsTotal?: number;
  /** Career: the next stage, or the rally's results. */
  careerContinue?: () => void;
  /** Multiplayer: host can return room to lobby. */
  mpReturnToLobby?: () => void;
  canPause(): boolean;
  onPause(paused: boolean): void;
  restart(): void;
  recover(): void;
  quit(screen: 'title' | 'stageselect' | 'career' | 'multiplayer'): void;
  settings: SettingsHost;
}

export class StageMenus {
  readonly root: HTMLElement;
  readonly ctl: MenuController;
  private curtainEl: HTMLElement;
  private loadingEl: HTMLElement;
  /** The loading indicator: in the card, else alone on the curtain (src/menu/busy.ts). */
  private busyEl: HTMLElement;
  /** The last page handed its indicator over: show this page's at once. */
  private busyNow: boolean;
  /** Leaving for another page: the curtain stays up. */
  private leaving = false;
  /** 'pause' and 'settings' pause the run; 'results' doesn't (the run has ended). */
  open: 'pause' | 'settings' | 'results' | null = null;
  /** The curtain: 1 while the stage warms up, then fading; ready once it is gone. */
  curtain = 1;
  ready = false;
  private warm = 0;
  private stable = 0;
  private fadingNow = false;
  private startPrev = false;

  constructor(private h: StageMenuHooks, private cfg: CurtainCfg) {
    // keys first, before the menu controller's listener: Esc opens the pause menu without the controller
    // taking the same press as "back"
    addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && !e.repeat && !this.open && this.ready && this.h.canPause()) {
        this.pause();
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    });
    this.root = el('div', 'menu-root centred', document.body);
    const content = el('div', 'content', this.root);
    this.curtainEl = el('div', 'curtain', this.root);
    this.loadingEl = el('div', 'loading', this.root);
    this.busyNow = takeBoot();
    this.busyEl = busy(this.loadingEl, 'loading', this.busyNow);
    this.ctl = new MenuController(content);
    setScale(this.root);
    addEventListener('resize', () => setScale(this.root));
  }

  /** The curtain has started to lift (the stage shows through from here). */
  get fading(): boolean {
    return this.fadingNow;
  }

  get paused(): boolean {
    return this.open === 'pause' || this.open === 'settings';
  }

  showCard(card: HTMLElement): void {
    this.loadingEl.replaceChildren(card);
    const b = card.querySelector<HTMLElement>('.busy');
    if (b) {
      this.busyEl = b;
      if (this.busyNow) b.classList.add('now');
    }
  }

  /** What the indicator says ("loading stage", or the GETTING_READY phrases). */
  setBusy(text: string | readonly string[]): void {
    setBusyText(this.busyEl, text);
  }

  /**
   * Leaving for another page (quit, the career's next stage): the curtain comes down at once over the run, with the
   * card if given and the indicator showing, and the next page starts with them (src/menu/busy.ts handOff).
   */
  leave(card?: HTMLElement): void {
    this.leaving = true;
    this.ready = false;
    this.ctl.active = false;
    this.loadingEl.replaceChildren(...(card ? [card] : []));
    this.busyEl = card?.querySelector<HTMLElement>('.busy') ?? busy(this.loadingEl, 'loading');
    this.busyEl.classList.add('now');
    this.curtain = 1;
    this.curtainEl.style.opacity = this.loadingEl.style.opacity = '1';
    this.curtainEl.style.display = this.loadingEl.style.display = '';
    handOff(this.root);
  }

  /**
   * Once a frame: the curtain stays until warmup_stable_frames frames in a row are under warmup_frame_ms (at
   * least warmup_min_s, at most warmup_max_s; longer while `hold`), then fades over curtain_fade_s. Returns true once
   * the run may go.
   */
  frame(dt: number, frameMs: number, hold = false): boolean {
    if (this.leaving) return false;
    const c = this.cfg;
    if (!this.fadingNow) {
      this.warm += dt;
      this.stable = frameMs < c.warmup_frame_ms ? this.stable + 1 : 0;
      // `hold`: auto quality is still choosing the tier (each step builds shaders), up to HOLD_MAX_S
      const max = hold ? Math.max(c.warmup_max_s, HOLD_MAX_S) : c.warmup_max_s;
      if ((this.warm >= c.warmup_min_s && this.stable >= c.warmup_stable_frames && !hold) || this.warm >= max) this.fadingNow = true;
    } else if (this.curtain > 0) {
      this.curtain = Math.max(0, this.curtain - dt / Math.max(c.curtain_fade_s, 0.01));
      if (this.curtain === 0) this.ready = true;
    }
    const a = this.curtain.toFixed(3);
    if (this.curtainEl.style.opacity !== a) {
      this.curtainEl.style.opacity = this.loadingEl.style.opacity = a;
      const show = this.curtain > 0 ? '' : 'none';
      this.curtainEl.style.display = this.loadingEl.style.display = show;
    }
    // the gamepad's Start pauses (and resumes: the menu's own Start)
    const pad = firstPad();
    const start = !!pad?.buttons[9]?.pressed;
    if (start && !this.startPrev && !this.open && this.ready && this.h.canPause()) {
      this.pause();
      this.ctl.syncPad();
    }
    this.startPrev = start;
    this.ctl.frame();
    return this.ready;
  }

  // ------------------------------------------------------------------ pause

  pause(): void {
    this.open = 'pause';
    document.body.dataset.state = 'paused';
    this.h.onPause(true);
    this.ctl.active = true;
    this.ctl.onStart = () => this.resume();
    this.ctl.show(this.pauseScreen());
  }

  resume(): void {
    this.close();
    document.body.dataset.state = 'playing';
    this.h.onPause(false);
  }

  private close(): void {
    this.open = null;
    this.ctl.active = false;
    this.ctl.onStart = null;
    this.ctl.clear();
    this.startPrev = !!firstPad()?.buttons[9]?.pressed;
  }

  private pauseScreen(): Screen {
    const p = panel('pause', [32, 38], 0.94);
    const head = el('div', 'panel-head', p);
    label(head, this.h.mode === 'multiplayer' ? 'MULTIPLAYER PAUSED' : 'STAGE PAUSED', 12, 600, true, 'eyebrow');
    label(head, 'Paused', 38, 700, false, 'display-title');
    label(head, this.h.sub, 15, 400, true).style.paddingTop = u(2);
    const career = this.h.mode === 'career';
    const mp = this.h.mode === 'multiplayer';
    if (career) label(head, `Career  ·  restarts left ${this.restartsLeft()} of ${this.h.restartsTotal ?? 3}`, 15, 400, true).style.paddingTop = u(2);
    spacer(p, 18);
    const rows: Row[] = [];
    const add = (text: string, fn: () => void, locked?: () => boolean) => {
      const w = el('div', '', p);
      w.style.padding = `${u(2)} 0`;
      rows.push(new Row(this.ctl, w, { text, onPress: fn, minWidth: 440, locked }));
    };
    add('Resume', () => this.resume());
    if (!mp) {
      add(career ? `Restart Stage  (${this.restartsLeft()} left)` : 'Restart Stage', () => {
        this.resume();
        this.h.restart();
      }, career ? () => this.restartsLeft() <= 0 : undefined);
    }
    add('Recover Car  (+5 s)', () => {
      this.resume();
      this.h.recover();
    });
    add('Settings', () => {
      this.open = 'settings';
      this.ctl.show(settingsScreen(this.ctl, this.h.settings, () => {
        this.open = 'pause';
        this.ctl.show({ ...this.pauseScreen(), focus: mp ? 2 : 3 });
      }));
    });
    if (mp) {
      add('Back to Lobby', () => {
        this.h.mpReturnToLobby?.();
        this.h.quit('multiplayer');
      });
    }
    add(career ? 'Quit to Career' : 'Quit to Menu', () => this.h.quit(career ? 'career' : 'title'));
    if (career) label(p, 'Quitting keeps the career at this stage', 13, 400, true).style.padding = `${u(12)} 0 0 ${u(4)}`;
    const c = controlsHint(p, this.h.controls, 13);
    c.style.paddingTop = u(18);
    return { el: p, rows, onBack: () => this.resume() };
  }

  private restartsLeft(): number {
    return this.h.restartsLeft?.() ?? 99;
  }

  // ------------------------------------------------------------------ results

  showResults(r: ResultsInfo): void {
    this.open = 'results';
    document.body.dataset.state = 'gameover';
    this.ctl.active = true;
    this.ctl.onStart = null;
    const p = panel('results', [32, 38], 0.95);
    const head = el('div', 'panel-head', p);
    label(head, r.sub, 13, 600, true, 'eyebrow');
    const title = label(head, r.dnf ? `DNF  ·  ${r.reason || 'retired'}` : 'Stage Complete', 38, 700, false, 'display-title');
    if (r.dnf) title.classList.add('accent');

    // Crisp stat tiles for time / penalties / total
    const stats = el('div', 'result-stats', p);
    const tile = (k: string, val: string, hi = false) => {
      const box = el('div', `result-stat${hi ? ' accent-box' : ''}`, stats);
      el('div', 'stat-k', box, k);
      el('div', 'stat-v tnum', box, val);
    };
    tile('STAGE TIME', r.dnf ? 'DNF' : formatTime(r.clock));
    tile('PENALTIES', `+${r.penalties.toFixed(1)} s (${r.recovers})`);
    tile('TOTAL', r.dnf ? 'DNF' : formatTime(r.total), !r.dnf);

    const C = r.career;
    if (C) {
      const pos = C.stageRows.findIndex((x) => x.driver === 0) + 1;
      const rpos = C.rallyRows.findIndex((x) => x.driver === 0) + 1;
      label(p, `Stage ${C.index + 1} of ${C.count}  ·  Stage ${ordinal(pos)}  ·  Rally ${ordinal(rpos)}`, 15, 500, true).style.padding = `0 0 ${u(12)}`;
      const multi = C.index > 0;
      const cols = [{ title: 'pos', width: 52 }, { title: 'driver', width: 210 }, { title: 'stage', width: 120, right: true }, { title: 'gap', width: 110, right: true }];
      if (multi) cols.push({ title: 'rally total', width: 140, right: true });
      cols.push({ title: '', width: 140 });
      const cells = C.stageRows.map((x) => {
        const rr = C.rallyRows.find((y) => y.driver === x.driver);
        const row = [String(x.position), x.name, x.dnf ? 'dnf' : formatTime(x.time), x.dnf || x.position === 1 ? '' : formatGap(x.gap)];
        if (multi) row.push(rr ? (rr.dnf ? 'dnf' : formatTime(rr.time)) : '');
        row.push(x.crash > 0 ? `\u00a0\u00a0\u00a0crash +${Math.round(x.crash)} s` : '');
        return row;
      });
      const t = el('div', '', p);
      t.style.padding = `0 0 ${u(16)}`;
      table(t, cols, cells, C.stageRows.map((x) => x.driver === 0), 16);
    } else if (this.h.mode === 'multiplayer' && r.mpStandings?.length) {
      const t = el('div', '', p);
      t.style.padding = `0 0 ${u(16)}`;
      table(
        t,
        [{ title: 'pos', width: 52 }, { title: 'driver', width: 220 }, { title: 'result', width: 130, right: true }, { title: 'gap', width: 110, right: true }],
        r.mpStandings.map((x) => [
          String(x.position),
          x.name,
          x.dnf ? 'dnf' : x.finished && x.finishTime !== null ? formatTime(x.finishTime) : `${Math.round(x.progress * 100)}%`,
          x.finished && !x.dnf && x.position > 1 ? formatGap(x.gap) : '',
        ]),
        r.mpStandings.map((x) => x.isMe),
        16,
      );
    } else if (r.best && !r.dnf) {
      const b = r.best;
      const faster = b.prev > 0 ? formatTime(b.prev - r.total).replace(/^0:/, '') : '';
      const line = b.newBest ? (b.prev > 0 ? `New best time  ·  ${faster} faster` : 'New best time')
        : `Best ${formatTime(b.prev)}  ·  +${formatTime(r.total - b.prev).replace(/^0:/, '')} off`;
      const l = label(p, line, 17, 600, false, 'tnum');
      l.style.padding = `0 0 ${u(r.rivals?.length ? 10 : 14)}`;
      if (b.newBest) l.classList.add('accent');
    } else spacer(p, 10);
    if (!C && this.h.mode !== 'multiplayer' && r.rivals?.length) {
      const order = [...r.rivals].sort((a, b) => (a.dnf !== b.dnf ? (a.dnf ? 1 : -1) : a.time !== b.time ? a.time - b.time : b.driver - a.driver));
      const lead = order.length && !order[0].dnf ? order[0].time : 0;
      const t = el('div', '', p);
      t.style.padding = `0 0 ${u(14)}`;
      table(t, [{ title: 'pos', width: 52 }, { title: 'driver', width: 210 }, { title: 'stage', width: 120, right: true }, { title: 'gap', width: 110, right: true }],
        order.map((x, k) => [String(k + 1), x.name, x.dnf ? 'dnf' : formatTime(x.time), x.dnf || k === 0 ? '' : formatGap(x.time - lead)]),
        order.map((x) => x.driver === 0), order.length > 6 ? 15 : 16);
    }
    const rows: Row[] = [];
    const add = (text: string, fn: () => void, locked?: () => boolean) => {
      const w = el('div', '', p);
      w.style.padding = `${u(2)} 0`;
      rows.push(new Row(this.ctl, w, { text, onPress: fn, minWidth: 440, locked }));
    };
    const restart = () => {
      this.close();
      this.h.restart();
    };
    if (this.h.mode === 'career') {
      add(C?.rallyOver ? 'Continue  ·  Rally Results' : 'Continue  ·  Next Stage', () => this.h.careerContinue?.());
      add(`Restart Stage  (${this.restartsLeft()} left)`, restart, () => this.restartsLeft() <= 0);
      add('Quit to Career', () => this.h.quit('career'));
    } else if (this.h.mode === 'multiplayer') {
      add('Back to Lobby', () => {
        this.h.mpReturnToLobby?.();
        this.h.quit('multiplayer');
      });
      add('Main Menu', () => this.h.quit('title'));
    } else {
      add('Restart Stage', restart);
      if (this.h.mode !== 'dev') add('Choose Another Stage', () => this.h.quit('stageselect'));
      add('Main Menu', () => this.h.quit('title'));
    }
    this.ctl.show({ el: p, rows });
    this.ctl.syncPad();
  }

  /** The results went away (a restart from a key). */
  hideResults(): void {
    if (this.open === 'results') this.close();
  }
}
