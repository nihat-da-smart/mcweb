// Chunk block arrays live in shared memory when the page is cross-origin isolated (the dev server sends the headers for
// it): the workers then read them in place, and a mesh job no longer copies nine chunks (1.7 MB) for every request.
// Without isolation everything falls back to plain arrays that are copied or transferred.
const HAS = typeof SharedArrayBuffer !== 'undefined';
/** whether this context may hand shared memory to its workers */
export const canShare = (): boolean => HAS && (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated === true;
let shared = false;
/** switched on by the world for itself and (through the init message) for its workers */
export function setShared(v: boolean) { shared = v && HAS; }
export function isShared(): boolean { return shared; }
/** the block states of a chunk */
export function blockArray(n: number): Uint16Array { return shared ? new Uint16Array(new SharedArrayBuffer(n * 2)) : new Uint16Array(n); }
/** a transfer list without the shared buffers (those are shared by posting them and cannot be transferred) */
export function transferable(list: ArrayBufferLike[]): Transferable[] { return list.filter((b) => !(HAS && b instanceof SharedArrayBuffer)) as ArrayBuffer[]; }
