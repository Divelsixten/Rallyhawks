// The multiplayer page of the menu: open a room or join one by its code, see who is there, and start together.
import { cleanCode, codeComplete, joinRoom, NetError, openRoom, type Room } from '../net/peer';
import { cleanName, MOST_PLAYERS } from '../net/wire';
import { WEATHER_NAMES, WEATHERS, type WeatherKind } from '../world/weather';

const NAME_KEY = 'rallyhawks.name';
const TROUBLE: Record<string, string> = {
  broker: 'Der Vermittlungsdienst antwortet nicht. Prüfe deine Internetverbindung und versuche es noch einmal.',
  stale: 'Es fehlt ein Teil des Spiels, vermutlich gibt es eine neue Version. Lade die Seite neu und versuche es noch einmal.',
  nobody: 'Unter diesem Code gibt es keinen Raum. Prüfe den Code oder lass dir einen neuen geben.',
  blocked: 'Keine direkte Verbindung möglich. Ein Netzwerk oder Browser blockiert sie.',
  full: `Der Raum ist voll (höchstens ${MOST_PLAYERS} Spieler).`,
  version: 'Ihr habt verschiedene Spielversionen. Ladet beide die Seite neu.',
  lost: 'Die Verbindung zum Raum ist abgebrochen.',
};
const safe = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export interface LobbyParts {
  me(): { car: string; livery: number };
  weather(): WeatherKind;
  carName(id: string): string;
  /** Draw the page and the strip below it again. */
  changed(): void;
  launch(room: Room): void;
}

export class Lobby {
  room: Room | null = null;
  private busy = '';
  private trouble = '';
  private note = '';
  private name: string;
  private code: string;

  private attempt = 0;

  constructor(private readonly o: LobbyParts, invited: string | null) {
    this.code = cleanCode(invited ?? '');
    try { this.name = localStorage.getItem(NAME_KEY) ?? ''; } catch { this.name = ''; }
    addEventListener('pagehide', () => this.room?.leave());
  }

  get starts(): boolean { return !!this.room?.session.hosting; }

  html(): string {
    const { room } = this;
    return `
      <section class="rh-panel rh-panel-left" aria-label="Mehrspieler">
        <span class="rh-kicker">MEHRSPIELER · RENNEN BIS ${MOST_PLAYERS} SPIELER</span>
        <h1 class="rh-heading">${room ? 'Raum' : 'Lobby'}</h1>
        ${room ? this.inside(room) : this.outside()}
        <p class="rh-trouble" role="alert">${this.trouble}</p>
      </section>
    `;
  }

  private outside(): string {
    const off = this.busy ? 'disabled' : '';
    return `
      <p class="rh-copy">Öffne einen Raum und gib den Code weiter, oder tritt mit einem Code bei.</p>
      <div class="rh-block">
        <label class="rh-label" for="rh-name">Dein Name</label>
        <input id="rh-name" class="rh-input" data-act="mp-name" maxlength="16" autocomplete="nickname" spellcheck="false" placeholder="Fahrer" value="${safe(this.name)}" ${off} />
      </div>
      <div class="rh-block">
        <span class="rh-label">Neuer Raum</span>
        <div class="rh-choice-row"><button type="button" class="rh-choice rh-do" data-act="mp-open" ${off}>${this.busy === 'open' ? 'Raum wird erstellt …' : 'Raum erstellen'}</button></div>
      </div>
      <form class="rh-block" data-form="join">
        <label class="rh-label" for="rh-code">Per Code beitreten</label>
        <div class="rh-choice-row">
          <input id="rh-code" class="rh-input rh-code-input" data-act="mp-code" maxlength="5" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="CODE" value="${this.code}" ${off} />
          <button type="submit" class="rh-choice rh-do" ${off || (codeComplete(this.code) ? '' : 'disabled')}>${this.busy === 'join' ? 'Verbinde …' : 'Beitreten'}</button>
        </div>
      </form>
      <p class="rh-footnote">Die Spieler sind direkt verbunden und können dabei gegenseitig ihre Netzwerkadresse sehen.</p>
    `;
  }

  private inside({ code, session }: Room): string {
    const { players, me, weather, hosting } = session;
    return `
      <div class="rh-block">
        <span class="rh-label">Code zum Beitreten</span>
        <div class="rh-choice-row rh-code-row"><strong class="rh-code">${code}</strong><button type="button" class="rh-choice rh-do" data-act="mp-copy">${this.note || 'Link kopieren'}</button></div>
      </div>
      <div class="rh-block">
        <span class="rh-label">Spieler ${players.length} / ${MOST_PLAYERS}</span>
        <ul class="rh-players">
          ${players.map((p) => `<li><strong>${safe(p.name)}${p.id === me ? ' (du)' : ''}</strong><span>${safe(this.o.carName(p.car))}${p.id === 0 ? ' · Gastgeber' : ''}</span></li>`).join('') || '<li><span>Verbinde …</span></li>'}
        </ul>
      </div>
      <div class="rh-block">
        <span class="rh-label">Wetter</span>
        ${hosting ? `<div class="rh-choice-row" role="group" aria-label="Wetter wählen">${WEATHERS.map((w) => `<button type="button" class="rh-choice" data-act="weather" data-kind="${w}" aria-pressed="${w === weather}">${WEATHER_NAMES[w]}</button>`).join('')}</div>` : `<p class="rh-lead">${WEATHER_NAMES[weather]}</p>`}
      </div>
      <div class="rh-choice-row"><button type="button" class="rh-choice" data-act="mp-leave">Raum verlassen</button></div>
      <p class="rh-footnote">${hosting ? 'Du startest das Rennen für alle.' : 'Der Gastgeber startet das Rennen.'} Das Auto wählst du in der Garage.</p>
    `;
  }

  /** A word was typed. True if it was one of this page. */
  typed(el: HTMLInputElement): boolean {
    if (el.dataset.act === 'mp-name') {
      this.name = el.value;
      try { localStorage.setItem(NAME_KEY, this.name); } catch { /* private window */ }
      return true;
    }
    if (el.dataset.act !== 'mp-code') return false;
    const at = el.selectionStart, clean = cleanCode(el.value);
    if (clean !== el.value) { el.value = clean; el.setSelectionRange(at, at); }
    this.code = clean;
    el.form!.querySelector('button')!.disabled = !codeComplete(clean);
    return true;
  }

  act(what: string): void {
    if (what === 'mp-open') void this.enter('open');
    if (what === 'mp-join' && codeComplete(this.code)) void this.enter('join');
    if (what === 'mp-leave') this.leave('');
    if (what === 'mp-copy' && this.room) {
      const say = (s: string) => { this.note = s; this.o.changed(); setTimeout(() => { if (this.note === s) { this.note = ''; this.o.changed(); } }, 2500); };
      const url = new URL(location.href);
      url.searchParams.set('room', this.room.code);
      navigator.clipboard?.writeText(url.href).then(() => say('Link kopiert'), () => say('Kopieren nicht erlaubt'));
    }
  }

  /** The player has gone driving alone: nobody may wait for them in a room that answers only now. */
  giveUp(): void { this.attempt++; this.busy = ''; }

  private async enter(how: 'open' | 'join'): Promise<void> {
    if (this.busy || this.room) return;
    const attempt = ++this.attempt;
    this.busy = how;
    this.trouble = '';
    this.o.changed();
    const me = { name: cleanName(this.name), ...this.o.me() };
    try {
      const room = how === 'open' ? await openRoom(me, this.o.weather()) : await joinRoom(this.code, me), { session } = room;
      if (attempt !== this.attempt) return room.leave();
      this.room = room;
      session.onRoom = () => this.o.changed();
      session.onWeather = () => this.o.changed();
      session.onEnd = (why) => this.leave(TROUBLE[why]);
      session.onLaunch = () => this.go(room);
      session.setCar(this.o.me().car, this.o.me().livery); // it may have been changed meanwhile
      if (session.racing) this.go(room);
    } catch (e) {
      console.warn('room', e);
      if (attempt !== this.attempt) return;
      this.trouble = TROUBLE[e instanceof NetError ? e.why : 'blocked'];
    }
    this.busy = '';
    if (this.room || this.trouble) this.o.changed();
  }

  private go(room: Room): void {
    const { session } = room;
    session.onRoom = session.onLaunch = session.onEnd = session.onWeather = null;
    this.o.launch(room);
  }

  private leave(why: string): void {
    this.room?.leave();
    this.room = null;
    this.trouble = why;
    this.o.changed();
  }
}
