// Makes tiles of soil beside the game. In: a road, then tile numbers. Out: the tiles.
import { encode, LAYERS, SoilMaker } from './soilMaker';
import { toHalf } from './numbers';
import { Track, type TrackData } from './soilTrack';

let maker: SoilMaker;
self.onmessage = ({ data }: MessageEvent<TrackData | number>) => {
  if (typeof data !== 'number') {
    maker = new SoilMaker(new Track(data));
    return;
  }
  const tile = maker.make(data), count = tile.h.length, texels = tile.texels = new Uint16Array(4 * count);
  encode(texels, tile, 0, count, toHalf);
  (self as unknown as Worker).postMessage(tile, [texels.buffer, ...LAYERS.map((k) => tile[k].buffer), ...Object.values(tile.lots).map((a) => a.buffer)] as Transferable[]);
};
