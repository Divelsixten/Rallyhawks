// When the game cannot go on it says so, in words, and offers to load the page again. What a programmer needs stands
// folded up below.
let shown = false;

/** The game has stopped for good: nothing more is worked out, drawn or heard. */
export const stopped = (): boolean => shown;

const WHY = {
  load: ['Das Spiel konnte nicht geladen werden', 'Ein Teil des Spiels fehlt. Prüfe deine Internetverbindung und lade die Seite neu.'],
  graphics: ['Die Grafik wurde unterbrochen', 'Der Browser hat dem Spiel die Grafikkarte entzogen, oft weil der Speicher knapp ist. Schliesse andere Tabs und lade die Seite neu.'],
  broken: ['Das Spiel ist stehen geblieben', 'Es ist ein Fehler aufgetreten. Lade die Seite neu, um weiterzufahren.'],
  unable: ['Dein Browser kann das Spiel nicht zeichnen', 'Es braucht WebGL 2 oder WebGPU. Aktualisiere den Browser oder schalte die Hardwarebeschleunigung ein.'],
} as const;

/** Show it, once: what follows from the first trouble is no news. */
export function stop(why: keyof typeof WHY, cause?: unknown): void {
  if (shown) return;
  shown = true;
  const box = document.createElement('dialog'), [title, text] = WHY[why], head = document.createElement('h1'), line = document.createElement('p'), again = document.createElement('button');
  box.id = 'fatal';
  box.setAttribute('role', 'alertdialog');
  box.setAttribute('aria-labelledby', (head.id = 'fatal-title'));
  box.setAttribute('aria-describedby', (line.id = 'fatal-text'));
  head.textContent = title;
  line.textContent = text;
  again.type = 'button';
  again.textContent = 'Seite neu laden';
  again.addEventListener('click', () => location.reload());
  box.append(head, line, again);
  if (cause) {
    const more = document.createElement('details'), name = document.createElement('summary'), pre = document.createElement('pre');
    name.textContent = 'Technische Einzelheiten';
    pre.textContent = cause instanceof Error ? cause.stack ?? String(cause) : String(cause);
    more.append(name, pre);
    box.append(more);
  }
  box.addEventListener('cancel', (e) => e.preventDefault());
  for (const open of document.querySelectorAll('dialog[open]')) (open as HTMLDialogElement).close();
  if (document.pointerLockElement) document.exitPointerLock();
  document.body.append(box);
  box.showModal();
  again.focus();
}
