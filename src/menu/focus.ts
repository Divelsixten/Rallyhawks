/**
 * Runs `draw`, which writes a part of a menu anew. The button that had the keyboard is replaced by that; the one that
 * stands for the same thing afterwards gets it back, so that one can go on from there with Tab, arrows and Enter.
 */
export function keepFocus(root: HTMLElement, draw: () => void): void {
  const had = document.activeElement as HTMLElement | null, mark = had && root.contains(had) ? { ...had.dataset } : null;
  draw();
  if (!mark?.act || root.contains(document.activeElement) && document.activeElement !== root) return;
  const all = [...root.querySelectorAll<HTMLElement>(`[data-act="${mark.act}"]`)];
  all.find((e) => Object.entries(mark).every(([k, v]) => e.dataset[k] === v))?.focus({ preventScroll: true });
}
