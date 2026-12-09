// Small matrix and GL helpers (column-major 4x4 matrices).
export type Mat = Float32Array;
export const ident = (): Mat => { const o = new Float32Array(16); o[0] = o[5] = o[10] = o[15] = 1; return o; };
export function perspective(fovY: number, aspect: number, near: number, far: number): Mat {
  const f = 1 / Math.tan(fovY / 2), o = new Float32Array(16);
  o[0] = f / aspect; o[5] = f; o[10] = (far + near) / (near - far); o[11] = -1; o[14] = (2 * far * near) / (near - far); return o;
}
export function mul(a: Mat, b: Mat): Mat {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; }
  return o;
}
export function rotX(a: number): Mat { const c = Math.cos(a), s = Math.sin(a), o = ident(); o[5] = c; o[6] = s; o[9] = -s; o[10] = c; return o; }
export function rotY(a: number): Mat { const c = Math.cos(a), s = Math.sin(a), o = ident(); o[0] = c; o[2] = -s; o[8] = s; o[10] = c; return o; }
export function rotZ(a: number): Mat { const c = Math.cos(a), s = Math.sin(a), o = ident(); o[0] = c; o[1] = s; o[4] = -s; o[5] = c; return o; }
export function translate(x: number, y: number, z: number): Mat { const o = ident(); o[12] = x; o[13] = y; o[14] = z; return o; }
/** a rotation by angle (radians, right-handed) about the unit axis (x, y, z) */
export function rotAxis(a: number, x: number, y: number, z: number): Mat {
  const c = Math.cos(a), s = Math.sin(a), t = 1 - c, o = ident();
  o[0] = c + x * x * t; o[1] = y * x * t + z * s; o[2] = z * x * t - y * s;
  o[4] = x * y * t - z * s; o[5] = c + y * y * t; o[6] = z * y * t + x * s;
  o[8] = x * z * t + y * s; o[9] = y * z * t - x * s; o[10] = c + z * z * t;
  return o;
}
export function scale(x: number, y: number, z: number): Mat { const o = ident(); o[0] = x; o[5] = y; o[10] = z; return o; }
/** camera rotation: Rx(pitch) * Ry(yaw + 180), angles in degrees (game convention) */
export function viewRot(yawDeg: number, pitchDeg: number): Mat { return mul(rotX((pitchDeg * Math.PI) / 180), rotY(((yawDeg + 180) * Math.PI) / 180)); }
export function frustumPlanes(m: Mat): number[][] {
  const row = (i: number) => [m[i], m[4 + i], m[8 + i], m[12 + i]];
  const r0 = row(0), r1 = row(1), r2 = row(2), r3 = row(3);
  const add = (a: number[], b: number[], s: number) => a.map((v, i) => v + s * b[i]);
  return [add(r3, r0, 1), add(r3, r0, -1), add(r3, r1, 1), add(r3, r1, -1), add(r3, r2, 1), add(r3, r2, -1)];
}
export function aabbVisible(planes: number[][], x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
  for (const p of planes) {
    const x = p[0] >= 0 ? x1 : x0, y = p[1] >= 0 ? y1 : y0, z = p[2] >= 0 ? z1 : z0;
    if (p[0] * x + p[1] * y + p[2] * z + p[3] < 0) return false;
  }
  return true;
}
export function program(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const mk = (t: number, s: string) => { const sh = gl.createShader(t)!; gl.shaderSource(sh, s); gl.compileShader(sh); if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || 'shader'); return sh; };
  const p = gl.createProgram()!; gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link'); return p;
}
export function uniforms(gl: WebGL2RenderingContext, p: WebGLProgram, names: string[]): Record<string, WebGLUniformLocation | null> {
  const o: Record<string, WebGLUniformLocation | null> = {}; for (const n of names) o[n] = gl.getUniformLocation(p, n); return o;
}
