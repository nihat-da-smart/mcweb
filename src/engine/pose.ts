// PoseStack and the two diffuse lights of the entity shader, shared by everything that draws models outside the chunk meshes.
const DEG = Math.PI / 180;
const nrm = (x: number, y: number, z: number): [number, number, number] => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
// Lighting.DIFFUSE_LIGHT_0 / 1 (overworld)
export const L0 = nrm(0.2, 1.0, -0.7), L1 = nrm(-0.2, 1.0, 0.7);
/** Lighting.ENTITY_IN_UI: the lights of an entity drawn in a screen (the player in the inventory) */
export const UI_L0 = nrm(0.2, -1.0, 1.0), UI_L1 = nrm(-0.2, -1.0, 0.0);
/** Lighting.setupFor: draws in between light the models from these directions; returns what to restore */
export function setLights(a: readonly number[], b: readonly number[]): [number[], number[]] {
  const old: [number[], number[]] = [L0.slice(), L1.slice()];
  for (let i = 0; i < 3; i++) { L0[i] = a[i]; L1[i] = b[i]; }
  return old;
}
/** minecraft_mix_light: brightness of a surface with a world space normal */
export const diffuse = (nx: number, ny: number, nz: number) => Math.min(1, (Math.max(0, L0[0] * nx + L0[1] * ny + L0[2] * nz) + Math.max(0, L1[0] * nx + L1[1] * ny + L1[2] * nz)) * 0.6 + 0.4);

/** PoseStack: column major 4x4, every operation multiplies from the right */
export class Pose {
  m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; private saved: number[][] = [];
  reset() { this.m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; this.saved.length = 0; }
  push() { this.saved.push(this.m.slice()); }
  pop() { this.m = this.saved.pop()!; }
  translate(x: number, y: number, z: number) { const m = this.m; for (let r = 0; r < 3; r++) m[12 + r] += m[r] * x + m[4 + r] * y + m[8 + r] * z; }
  scale(x: number, y: number, z: number) { const m = this.m; for (let r = 0; r < 3; r++) { m[r] *= x; m[4 + r] *= y; m[8 + r] *= z; } }
  /** rotation about a coordinate axis (0 x, 1 y, 2 z), angle in degrees */
  rotate(axis: number, deg: number) {
    if (deg === 0) return;
    const a = deg * DEG, c = Math.cos(a), s = Math.sin(a), m = this.m, i = ((axis + 1) % 3) * 4, j = ((axis + 2) % 3) * 4;
    for (let r = 0; r < 3; r++) { const p = m[i + r], q = m[j + r]; m[i + r] = p * c + q * s; m[j + r] = q * c - p * s; }
  }
  /** rotation in radians */
  rotateRad(axis: number, rad: number) { this.rotate(axis, rad / DEG); }
  /** PoseStack.rotateAround: rotation about an axis through a point */
  rotateAround(axis: number, deg: number, x: number, y: number, z: number) { this.translate(x, y, z); this.rotate(axis, deg); this.translate(-x, -y, -z); }
  mul(b: ArrayLike<number>) {
    const a = this.m, o = new Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    this.m = o;
  }
  /** direction transformed by the normal matrix (inverse transpose of the upper 3x3), normalised */
  normal(x: number, y: number, z: number): [number, number, number] {
    const m = this.m, a0 = [m[0], m[1], m[2]], a1 = [m[4], m[5], m[6]], a2 = [m[8], m[9], m[10]];
    const cr = (p: number[], q: number[]) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    const c0 = cr(a1, a2), c1 = cr(a2, a0), c2 = cr(a0, a1), det = a0[0] * c0[0] + a0[1] * c0[1] + a0[2] * c0[2], sg = det < 0 ? -1 : 1;
    return nrm((c0[0] * x + c1[0] * y + c2[0] * z) * sg, (c0[1] * x + c1[1] * y + c2[1] * z) * sg, (c0[2] * x + c1[2] * y + c2[2] * z) * sg);
  }
}
