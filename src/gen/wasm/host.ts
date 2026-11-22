// The WebAssembly build of the noise loops (noise.c). It is optional: where it is not loaded, the TypeScript loops in
// noise.ts run, and both give the same bits (test/t_wasm.ts).
import { NOISE_WASM } from './noise.wasm';

export interface NoiseExports {
  memory: WebAssembly.Memory;
  alloc(bytes: number): number;
  reserve(floats: number): number;
  stack_get(stack: number, x: number, y: number, z: number): number;
  stack_add(stack: number, buf: number, clear: number, sx: number, sy: number, sz: number, minX: number, minY: number, minZ: number,
            stepX: number, stepY: number, stepZ: number, xzScale: number, yScale: number, amplitude: number): void;
}
export let wasm: NoiseExports | null = null;
/**
 * Compiles and starts the module. Synchronous, so for workers and Node (a page may not compile on its main thread);
 * returns false where WebAssembly is not available.
 */
export function initWasm(): boolean {
  if (wasm) return true;
  try {
    const text = atob(NOISE_WASM), bin = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) bin[i] = text.charCodeAt(i);
    wasm = new WebAssembly.Instance(new WebAssembly.Module(bin), {}).exports as unknown as NoiseExports;
  } catch { wasm = null; }
  return wasm !== null;
}
export function disableWasm() { wasm = null; }
let f32: Float32Array | null = null;
/** the module's memory as floats (a new view after the memory has grown) */
export function heapF32(w: NoiseExports): Float32Array {
  if (!f32 || f32.buffer !== w.memory.buffer) f32 = new Float32Array(w.memory.buffer);
  return f32;
}
