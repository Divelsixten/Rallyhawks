// Where water stands on the ground after rain. The picture and the wheels must agree, so both ask here.

/** Depth of standing water (m) at a place right now; 0 = none. It grows and shrinks with `weather.puddles`. */
export let puddleAt: (x: number, z: number) => number = () => 0;
/** The ground tells where its puddles are. */
export const setPuddles = (at: (x: number, z: number) => number): void => { puddleAt = at; };
