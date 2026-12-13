// Clouds (CloudRenderer): the cloud texture is a map of 12 x 4 x 12 block cells drifting west to east; "fancy" clouds are boxes.
import { program, uniforms, Mat } from './gl';

const VS = `#version 300 es
layout(location=0) in vec4 aData; // x (cells), y (0 or 1), z (cells), face shade * 10
uniform mat4 uPV; uniform vec3 uOffset; uniform vec4 uColor;
out float vDist; out vec4 vColor;
void main() {
  vec3 pos = vec3(aData.x * 12.0, aData.y * 4.0, aData.z * 12.0) + uOffset;
  gl_Position = uPV * vec4(pos, 1.0);
  vDist = length(pos);
  vColor = vec4(uColor.rgb * (aData.w / 10.0), uColor.a);
}`;
const FS = `#version 300 es
precision highp float;
uniform float uEnd; in float vDist; in vec4 vColor; out vec4 o;
void main() { float a = vColor.a * (1.0 - clamp(vDist / uEnd, 0.0, 1.0)); if (a < 0.004) discard; o = vec4(vColor.rgb, a); }`;
// vertices of each face in the game's order (down, up, north, south, west, east), counter clockwise seen from outside
const FACES = [
  [1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 0], [0, 1, 0, 0, 1, 1, 1, 1, 1, 1, 1, 0], [0, 0, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0],
  [1, 0, 1, 1, 1, 1, 0, 1, 1, 0, 0, 1], [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 0, 0], [1, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1],
];
const SHADE = [7, 10, 8, 8, 9, 9];

export class Clouds {
  private prog: WebGLProgram; private u: Record<string, WebGLUniformLocation | null>;
  private vao: WebGLVertexArrayObject; private vbo: WebGLBuffer; private ibo: WebGLBuffer;
  private cells: Uint8Array | null = null; private w = 0; private h = 0;
  private prevX = -1e9; private prevZ = -1e9; private prevRel = -9; private prevRadius = -1; private indexCount = 0;
  /** cloud render distance in chunks (the cloud range option) */
  range = 128;
  /** CloudStatus: fancy clouds are boxes; fast ones are flat, the bottom of each cell in the colour of the tops, seen from both sides */
  fancy = true; private prevFancy = true;
  constructor(private gl: WebGL2RenderingContext, img: HTMLImageElement | null) {
    this.prog = program(gl, VS, FS); this.u = uniforms(gl, this.prog, ['uPV', 'uOffset', 'uColor', 'uEnd']);
    this.vao = gl.createVertexArray()!; this.vbo = gl.createBuffer()!; this.ibo = gl.createBuffer()!;
    gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.SHORT, false, 8, 0);
    gl.bindVertexArray(null);
    if (img) {
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, img.width, img.height).data, w = (this.w = img.width), h = (this.h = img.height);
      const full = (x: number, y: number) => d[(((y % h) + h) % h * w + (((x % w) + w) % w)) * 4 + 3] >= 10;
      // bit 0 west empty, 1 south, 2 east, 3 north, bit 4 = cell present
      this.cells = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (full(x, y)) this.cells[x + y * w] = 16 | (full(x, y - 1) ? 0 : 8) | (full(x + 1, y) ? 0 : 4) | (full(x, y + 1) ? 0 : 2) | (full(x - 1, y) ? 0 : 1);
    }
  }
  private build(cellX: number, cellZ: number, rel: number, radius: number) {
    const cells = this.cells!, w = this.w, h = this.h, verts: number[] = [], fancy = this.fancy;
    const face = (x: number, z: number, dir: number, inside: boolean, shade = SHADE[dir]) => {
      const f = FACES[dir];
      for (let i = 0; i < 4; i++) { const k = (inside ? 3 - i : i) * 3; verts.push(x + f[k], f[k + 1], z + f[k + 2], shade); }
    };
    const cell = (x: number, z: number) => {
      const data = cells[((((cellX + x) % w) + w) % w) + ((((cellZ + z) % h) + h) % h) * w];
      if (!data) return;
      // (CloudRenderer.buildFlatCell: FLAG_USE_TOP_COLOR)
      if (!fancy) { face(x, z, 0, false, SHADE[1]); return; }
      // the top unless the camera is below the clouds, the bottom unless it is above them
      if (rel !== 1) face(x, z, 1, false);
      if (rel !== -1) face(x, z, 0, false);
      if (data & 8 && z > 0) face(x, z, 2, false);
      if (data & 2 && z < 0) face(x, z, 3, false);
      if (data & 1 && x > 0) face(x, z, 4, false);
      if (data & 4 && x < 0) face(x, z, 5, false);
      if (Math.abs(x) <= 1 && Math.abs(z) <= 1) for (let d = 0; d < 6; d++) face(x, z, d, true);
    };
    for (let ring = 0; ring <= 2 * radius; ring++) for (let x = -ring; x <= ring; x++) {
      const z = ring - Math.abs(x);
      if (z < 0 || z > radius || x * x + z * z > radius * radius) continue;
      if (z !== 0) cell(x, -z);
      cell(x, z);
    }
    const gl = this.gl, quads = verts.length / 16, idx = new Uint32Array(quads * 6);
    for (let q = 0; q < quads; q++) { const b = q * 4, o = q * 6; idx[o] = b; idx[o + 1] = b + 1; idx[o + 2] = b + 2; idx[o + 3] = b + 2; idx[o + 4] = b + 3; idx[o + 5] = b; }
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo); gl.bufferData(gl.ARRAY_BUFFER, Int16Array.from(verts), gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.DYNAMIC_DRAW);
    gl.bindVertexArray(null);
    this.indexCount = idx.length;
  }
  /** color: r, g, b, a (0..1); bottomY: cloud height; fogEnd: attribute cloud_fog_end_distance; time: game time in ticks + partial */
  render(pv: Mat, color: number[], bottomY: number, fogEnd: number, camX: number, camY: number, camZ: number, time: number) {
    if (!this.cells || color[3] <= 0) return;
    const gl = this.gl, radius = Math.ceil((this.range * 16) / 12.0);
    const relBottom = bottomY - camY, relTop = relBottom + 4.0, rel = relTop < 0 ? -1 : relBottom > 0 ? 1 : 0; // -1 above the clouds, 1 below, 0 inside
    const wBlocks = this.w * 12.0, hBlocks = this.h * 12.0;
    let cloudX = camX + (time % (this.w * 400)) * 0.030000001, cloudZ = camZ + 3.96;
    cloudX -= Math.floor(cloudX / wBlocks) * wBlocks; cloudZ -= Math.floor(cloudZ / hBlocks) * hBlocks;
    const cellX = Math.floor(cloudX / 12.0), cellZ = Math.floor(cloudZ / 12.0), xIn = cloudX - cellX * 12.0, zIn = cloudZ - cellZ * 12.0;
    if (cellX !== this.prevX || cellZ !== this.prevZ || rel !== this.prevRel || radius !== this.prevRadius || this.fancy !== this.prevFancy) { this.prevX = cellX; this.prevZ = cellZ; this.prevRel = rel; this.prevRadius = radius; this.prevFancy = this.fancy; this.build(cellX, cellZ, rel, radius); }
    if (!this.indexCount) return;
    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(this.u.uPV, false, pv); gl.uniform3f(this.u.uOffset, -xIn, relBottom, -zIn); gl.uniform4f(this.u.uColor, color[0], color[1], color[2], color[3]);
    gl.uniform1f(this.u.uEnd, Math.min(this.range * 16, fogEnd));
    // (RenderPipelines.FLAT_CLOUDS: not culled)
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); if (this.fancy) gl.enable(gl.CULL_FACE); else gl.disable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(gl.CCW);
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.vao); gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_INT, 0); gl.bindVertexArray(null);
    gl.disable(gl.BLEND); gl.enable(gl.CULL_FACE);
  }
}
