// What a car has knocked over, told in a few numbers, so that it lies there for everybody in a race (net/common.ts).
export type Breakable = 'tree' | 'fence' | 'stone';
type Three = [number, number, number];

export interface Broken {
  what: Breakable;
  /** Where it stood whole: that is its name, the same in every browser. */
  x: number; z: number;
  /** Tree: nothing, and the way it falls with the speed it was struck at. Fence: the car, and its speed.
   * Stone: where it is now, and its speed; 0 = there it lies. */
  at: Three; v: Three;
}

/** Trees, fences or stones of this world. */
export interface Breaks {
  /** Nothing gets up again: a race has several players, and somebody is always near. */
  stay: boolean;
  /** My car did this. */
  onBroken: ((b: Broken) => void) | null;
  /** Another car did this. */
  breakAt(b: Broken): void;
}
