// Makes tiles of soil beside the game. In: a road, then tile numbers. Out: the tiles.
import { LAYERS, SoilMaker } from './soilMaker';
import { Track, type TrackData } from './soilTrack';

let maker: SoilMaker;
self.onmessage = ({ data }: MessageEvent<TrackData | number>) => {
  if (typeof data !== 'number') {
    maker = new SoilMaker(new Track(data));
    return;
  }
  const tile = maker.make(data);
  (self as unknown as Worker).postMessage(tile, [...LAYERS.map((k) => tile[k].buffer), ...Object.values(tile.lots).map((a) => a.buffer)] as Transferable[]);
};
