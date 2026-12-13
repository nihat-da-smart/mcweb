import { translateGlsl } from './glsl';
// PostChain and PostPass: the post effects (post_effect/*.json, bundled by the setup with the shaders of their passes) run
// over the picture of the world. Each pass draws one full screen triangle with a vertex and a fragment shader into a target
// (a texture the size of the screen unless it gives its own size), reading earlier targets and minecraft:main, the world as
// drawn. The game's shaders are GLSL 3.30 with std140 uniform blocks; they are turned into GLSL ES 3.00 with plain uniforms
// as they load (SamplerInfo: the size of the output, then the size of each input in order).

interface Uniform { name: string; type: string; value: number | number[] }
interface Input { sampler_name: string; target?: string; location?: string; bilinear?: boolean; use_depth_buffer?: boolean }
interface Pass { vertex_shader: string; fragment_shader: string; inputs: Input[]; output: string; uniforms?: Record<string, Uniform[]> }
interface TargetDef { width?: number; height?: number; persistent?: boolean; clear_color?: number[] }
interface Effect { targets?: Record<string, TargetDef>; passes: Pass[] }
export interface PostBundle { effects: Record<string, Effect>; shaders: Record<string, string>; includes: Record<string, string>; /** the shaders a resource pack gave (by their keys) */ fromPacks?: string[] }
interface Target { fb: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number }
interface Prog { p: WebGLProgram; loc: Map<string, WebGLUniformLocation | null>; blocks: Map<string, string[]> }
/** what every pass may read of the frame (the Globals block) */
export interface PostGlobals { gameTime: number; menuBlurRadius: number; glintAlpha: number; camera: [number, number, number] }

/** core/screenquad: one triangle over the screen, texCoord from 0 to 1 across it */
const SCREENQUAD = 'out vec2 texCoord;\nvoid main() { vec2 uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0); texCoord = uv; }\n';
const ns = (id: string) => (id.includes(':') ? id : 'minecraft:' + id);

export class PostEffects {
  private progs = new Map<string, Prog | null>();
  private targets = new Map<string, Map<string, Target>>();
  private main: Target | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  /** the effects that would not load (GameRenderer.failedPostEffects: left out from then on) */
  readonly failed = new Set<string>();
  constructor(private gl: WebGL2RenderingContext, private bundle: PostBundle) {}
  has(id: string): boolean { return !!this.bundle.effects[ns(id)]; }
  ids(): string[] { return Object.keys(this.bundle.effects); }

  /** GLSL 3.30 to GLSL ES 3.00 (glsl.ts): includes in place, uniform blocks as plain uniforms, no layout locations */
  private translate(src: string, blocks: Map<string, string[]>): string {
    const t = translateGlsl(src, this.bundle.includes);
    for (const [k, v] of t.blocks) blocks.set(k, v);
    return t.src;
  }
  private program(vs: string, fs: string): Prog | null {
    const key = vs + '|' + fs;
    if (this.progs.has(key)) return this.progs.get(key)!;
    const gl = this.gl, blocks = new Map<string, string[]>();
    // (the screen's triangle the port's own, unless a resource pack gave the shader)
    const own = vs === 'minecraft:core/screenquad' && !this.bundle.fromPacks?.includes(vs + '.vsh');
    const vsrc = own ? '#version 300 es\nprecision highp float;\n' + SCREENQUAD : this.bundle.shaders[vs + '.vsh'] !== undefined ? this.translate(this.bundle.shaders[vs + '.vsh'], blocks) : null;
    const fsrc = this.bundle.shaders[fs + '.fsh'] !== undefined ? this.translate(this.bundle.shaders[fs + '.fsh'], blocks) : null;
    let prog: Prog | null = null;
    if (vsrc && fsrc) {
      const sh = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.warn('post shader', vs, fs, gl.getShaderInfoLog(s)); gl.deleteShader(s); return null; } return s; };
      const v = sh(gl.VERTEX_SHADER, vsrc), f = sh(gl.FRAGMENT_SHADER, fsrc);
      if (v && f) {
        const p = gl.createProgram()!; gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
        if (gl.getProgramParameter(p, gl.LINK_STATUS)) prog = { p, loc: new Map(), blocks };
        else console.warn('post program', vs, fs, gl.getProgramInfoLog(p));
      }
    }
    this.progs.set(key, prog);
    return prog;
  }
  private loc(p: Prog, name: string): WebGLUniformLocation | null {
    let l = p.loc.get(name);
    if (l === undefined) { l = this.gl.getUniformLocation(p.p, name); p.loc.set(name, l); }
    return l;
  }
  private target(w: number, h: number, old?: Target): Target {
    const gl = this.gl;
    if (old && old.w === w && old.h === h) return old;
    if (old) { gl.deleteFramebuffer(old.fb); gl.deleteTexture(old.tex); }
    const tex = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const fb = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { fb, tex, w, h };
  }
  private setUniform(l: WebGLUniformLocation | null, type: string, v: number | number[]) {
    if (!l) return;
    const gl = this.gl, a = Array.isArray(v) ? v : [v];
    switch (type) {
      case 'int': gl.uniform1i(l, a[0]); break;
      case 'ivec2': gl.uniform2iv(l, a); break;
      case 'ivec3': gl.uniform3iv(l, a); break;
      case 'ivec4': gl.uniform4iv(l, a); break;
      case 'vec2': gl.uniform2fv(l, a); break;
      case 'vec3': gl.uniform3fv(l, a); break;
      case 'vec4': gl.uniform4fv(l, a); break;
      case 'matrix4x4': gl.uniformMatrix4fv(l, false, a); break;
      default: gl.uniform1f(l, a[0]);
    }
  }
  /**
   * GameRenderer.applyPostEffects: the effects in turn over the picture in the drawing buffer, which ends up with the
   * result. Effects that are not there or will not compile are skipped (and left out after).
   */
  /** the GL things the effects made, let go (the effects of a reload take their place) */
  dispose() {
    const gl = this.gl;
    for (const p of this.progs.values()) if (p) gl.deleteProgram(p.p);
    for (const ts of this.targets.values()) for (const t of ts.values()) { gl.deleteFramebuffer(t.fb); gl.deleteTexture(t.tex); }
    if (this.main) { gl.deleteFramebuffer(this.main.fb); gl.deleteTexture(this.main.tex); }
    if (this.vao) gl.deleteVertexArray(this.vao);
    this.progs.clear(); this.targets.clear(); this.main = null; this.vao = null;
  }
  /**
   * one effect over targets of the caller's (LevelRenderer's minecraft:entity_outline, say), named as the effect names
   * them; whether it ran
   */
  applyTo(id: string, external: Record<string, { fb: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number }>, w: number, h: number, g: PostGlobals): boolean {
    const gl = this.gl; id = ns(id);
    if (this.failed.has(id) || !this.bundle.effects[id]) return false;
    if (!this.vao) this.vao = gl.createVertexArray();
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.depthMask(false);
    gl.bindVertexArray(this.vao);
    const ok = this.run(id, w, h, g, external);
    if (!ok) this.failed.add(id);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h);
    gl.bindVertexArray(null); gl.activeTexture(gl.TEXTURE0); gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE);
    return ok;
  }
  apply(ids: string[], w: number, h: number, g: PostGlobals) {
    const list = ids.map(ns).filter((id) => !this.failed.has(id));
    if (!list.length || w <= 0 || h <= 0) return;
    const gl = this.gl;
    if (!this.vao) this.vao = gl.createVertexArray();
    // minecraft:main: the world as drawn, copied out of the drawing buffer
    this.main = this.target(w, h, this.main ?? undefined);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.main.fb);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.depthMask(false);
    gl.bindVertexArray(this.vao);
    let ran = false;
    for (const id of list) if (this.run(id, w, h, g)) ran = true; else this.failed.add(id);
    // back into the drawing buffer
    if (ran) { gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.main.fb); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null); gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h);
    gl.bindVertexArray(null); gl.activeTexture(gl.TEXTURE0); gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE);
  }
  private run(id: string, w: number, h: number, g: PostGlobals, external: Record<string, Target> = {}): boolean {
    const e = this.bundle.effects[id]; if (!e || !Array.isArray(e.passes)) return false;
    const gl = this.gl, main = this.main ?? external['minecraft:main'];
    // its targets, the size of the screen unless they say otherwise (a target that is new or resized starts in its clear colour)
    let ts = this.targets.get(id); if (!ts) this.targets.set(id, (ts = new Map()));
    for (const [name, d] of Object.entries(e.targets ?? {})) {
      const tw = d.width ?? w, th = d.height ?? h, old = ts.get(name), t = this.target(tw, th, old);
      if (t !== old || !d.persistent) { gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb); const c = d.clear_color ?? [0, 0, 0, 0]; gl.clearColor(c[0] ?? 0, c[1] ?? 0, c[2] ?? 0, c[3] ?? 0); gl.clear(gl.COLOR_BUFFER_BIT); }
      ts.set(name, t);
    }
    const find = (name: string | undefined): Target | null => (!name ? null : external[ns(name)] ?? (ns(name) === 'minecraft:main' ? main : ts!.get(name) ?? null));
    for (const pass of e.passes) {
      const p = this.program(ns(pass.vertex_shader), ns(pass.fragment_shader)), out = find(pass.output);
      if (!p || !out) return false;
      const ins: Target[] = [];
      for (const inp of pass.inputs ?? []) { const t = find(inp.target); if (!t) return false; ins.push(t); }
      gl.bindFramebuffer(gl.FRAMEBUFFER, out.fb); gl.viewport(0, 0, out.w, out.h);
      gl.useProgram(p.p);
      (pass.inputs ?? []).forEach((inp, i) => {
        gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, ins[i].tex);
        const f = inp.bilinear ? gl.LINEAR : gl.NEAREST; gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
        const l = this.loc(p, inp.sampler_name + 'Sampler'); if (l) gl.uniform1i(l, i);
      });
      // SamplerInfo: the output's size, then each input's
      const si = p.blocks.get('SamplerInfo');
      if (si) si.forEach((m, k) => { const t = k === 0 ? out : ins[k - 1]; const l = this.loc(p, m); if (l && t) gl.uniform2f(l, t.w, t.h); });
      // Globals
      const set = (n: string, type: string, v: number | number[]) => this.setUniform(this.loc(p, n), type, v);
      set('GameTime', 'float', g.gameTime); set('ScreenSize', 'vec2', [w, h]); set('MenuBlurRadius', 'int', g.menuBlurRadius); set('GlintAlpha', 'float', g.glintAlpha);
      set('CameraBlockPos', 'ivec3', g.camera.map(Math.floor)); set('CameraOffset', 'vec3', g.camera.map((v) => v - Math.floor(v))); set('UseRgss', 'int', 0);
      for (const list of Object.values(pass.uniforms ?? {})) for (const u of list) set(u.name, u.type, u.value);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    for (let i = 0; i < 4; i++) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, null); }
    return true;
  }
}
