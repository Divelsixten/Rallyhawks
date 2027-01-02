// Renderer setup, DOF options, URL look overrides, and frame-rate limiter.
import * as THREE from 'three/webgpu';
import { shareBuilds, shareInstancing } from './look/ahead';
import { easeRenderer } from './look/steady';

export async function createRenderer(params: URLSearchParams, trackTimestamp: boolean): Promise<{ renderer: THREE.WebGPURenderer; backend: 'webgpu' | 'webgl2' }> {
  const gpuAdapter = !params.has('webgl') && 'gpu' in navigator
    ? await (navigator as unknown as { gpu: { requestAdapter(o: object): Promise<unknown> } }).gpu.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null)
    : null;
  const info = (gpuAdapter as { info?: { vendor?: string; architecture?: string; description?: string; isFallbackAdapter?: boolean }; isFallbackAdapter?: boolean } | null);
  const software = !!info && (!!info.isFallbackAdapter || !!info.info?.isFallbackAdapter
    || /swiftshader|llvmpipe|software/i.test(`${info.info?.vendor ?? ''} ${info.info?.architecture ?? ''} ${info.info?.description ?? ''}`));
  const forceWebGL = !gpuAdapter || software;
  // the post-processing smooths the edges itself (MSAA in its scene pass, or FXAA) and only lays a finished picture on
  // the canvas: samples there would cost memory and bandwidth for nothing
  const antialias = params.get('post') === '0';
  const canvas = document.createElement('canvas');
  const context = forceWebGL
    ? canvas.getContext('webgl2', { powerPreference: 'high-performance', antialias, alpha: true, depth: true, stencil: false }) ?? undefined
    : undefined;
  const renderer = new THREE.WebGPURenderer({ canvas, context, antialias, forceWebGL, powerPreference: 'high-performance', trackTimestamp });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  await renderer.init();
  easeRenderer(renderer);
  shareInstancing(renderer);
  shareBuilds(renderer);
  document.getElementById('app')!.appendChild(renderer.domElement);
  const backend = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'webgpu' : 'webgl2';
  return { renderer, backend };
}

export function gpuName(renderer: THREE.WebGPURenderer): string {
  type Info = { vendor?: string; architecture?: string; device?: string; description?: string };
  const b = renderer.backend as { gl?: WebGL2RenderingContext; adapter?: { info?: Info }; device?: { adapterInfo?: Info } };
  if (b.gl) {
    const ext = b.gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? String(b.gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'webgl2';
  }
  const i = b.adapter?.info ?? b.device?.adapterInfo;
  const name = i ? [i.vendor, i.architecture, i.device, i.description].filter(Boolean).join(' ') : '';
  return name ? `webgpu ${name}` : 'webgpu';
}

export interface DofJson {
  fstop: number;
  ref_distance_cm: number;
  focus_offset_cm: number;
  post?: { DepthOfFieldSensorWidth?: number };
  by_weather?: Record<string, { fstop_scale?: number; focus_offset_cm?: number }>;
}

export function dofOptions(dof: DofJson, params: URLSearchParams) {
  return {
    fstop: dof.fstop, refDistance: dof.ref_distance_cm / 100, focusOffset: dof.focus_offset_cm / 100,
    clearFocusOffset: (dof.by_weather?.clear?.focus_offset_cm ?? dof.focus_offset_cm) / 100,
    clearFstopScale: dof.by_weather?.clear?.fstop_scale ?? 1, sensorWidth: (dof.post?.DepthOfFieldSensorWidth ?? 36) / 1000,
    scale: Number(params.get('dofscale') ?? 1) || 1,
  };
}

export function lookOverrides(params: URLSearchParams) {
  return Object.fromEntries(([['ao', 'ao'], ['aosamples', 'aoSamples'], ['dof', 'dofTaps'], ['msaa', 'msaa'], ['bloom', 'bloom'], ['cascades', 'cascades'], ['shadowmap', 'shadowMap'], ['shadowfar', 'shadowFar']] as const)
    .filter(([k]) => params.has(k)).map(([k, key]) => [key, key === 'bloom' ? params.get(k) !== '0' : Number(params.get(k))]));
}

export class FrameLimiter {
  private next = 0;
  constructor(public fps = 0) {}

  due(now: number): boolean {
    if (!(this.fps > 0)) return true;
    const iv = 1000 / this.fps;
    if (this.next === 0 || now - this.next > iv * 2) this.next = now;
    if (now < this.next - 2) return false;
    this.next += iv;
    return true;
  }
}
