// Pictures and models for the forest floor, made by tools/convert/woods.mjs from scans of Poly Haven.
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { imagePixels, loadGlb } from '../data';
import { mipChain, pictureTexture } from './foliage';

/** Needles and dead leaves, 1.5 m to a side. Brown until the picture is there; everything built before shows it then. */
export const needles = new THREE.DataTexture(new Uint8Array([120, 84, 52, 255]), 1, 1, THREE.RGBAFormat);
needles.wrapS = needles.wrapT = THREE.RepeatWrapping;
needles.magFilter = THREE.LinearFilter;
needles.minFilter = THREE.LinearMipmapLinearFilter;
needles.generateMipmaps = true;
needles.anisotropy = 8;
needles.colorSpace = THREE.SRGBColorSpace;
needles.needsUpdate = true;

/** Two fronds of a fern below each other. Nothing to see until the picture is there. */
export let fronds = pictureTexture([{ data: new Uint8Array(8), width: 1, height: 2 }]);

export interface WoodsArt { shapes: Map<string, { geometry: THREE.BufferGeometry; layer: number }>; colour: THREE.DataArrayTexture; relief: THREE.DataArrayTexture }

/** Before the first plant is built and the first picture is drawn. */
export async function loadWoodFloor(): Promise<void> {
  const [floor, frond] = await Promise.all(['needles', 'frond'].map((k) => imagePixels(`assets/${k}.webp`)));
  needles.image = floor as never;
  needles.needsUpdate = true;
  fronds = pictureTexture(mipChain(frond, 1, 2));
  fronds.colorSpace = THREE.SRGBColorSpace;
}

export async function loadWoods(): Promise<WoodsArt> {
  const layers = async (path: string, colour: boolean) => {
    const { data, width, height } = await imagePixels(path), map = new THREE.DataArrayTexture(data, width, width, height / width);
    map.magFilter = THREE.LinearFilter;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.generateMipmaps = true;
    map.anisotropy = 4;
    map.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    map.needsUpdate = true;
    return map;
  };
  const [gltf, colour, relief] = await Promise.all([loadGlb(new GLTFLoader().setMeshoptDecoder(MeshoptDecoder), 'assets/woods.glb'), layers('assets/woods.webp', true), layers('assets/woodsRelief.webp', false)]);
  const shapes: WoodsArt['shapes'] = new Map();
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.applyMatrix4(o.matrixWorld); shapes.set(o.name, { geometry: o.geometry, layer: o.userData.layer as number }); } });
  return { shapes, colour, relief };
}
